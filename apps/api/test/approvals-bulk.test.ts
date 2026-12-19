import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, istanbulDate, weekStartOf } from '@artlift/shared';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, sms, startApp, type Client } from './helpers.js';

/**
 * Onaylar: satırdan ve seçip toplu onay (19.12.2026, ofisin günlük hızı). Kurallar: her kalem kendi türünün izniyle,
 * kendi talebi atlanır (firma sahibi dahil), uyarılı izin "açıp karar verin" ile atlanır, başka firmanın kaydı bulunmaz.
 */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const TODAY = istanbulDate();
/** Bugünden en az `min` gün sonraki haftanın verilen günü (0 = pazartesi). */
const weekday = (min: number, d: number) => addDays(weekStartOf(addDays(TODAY, min + 7)), d);

let app: INestApplication;
let owner: Client;
beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  await resetData();
  sms(app).outbox.length = 0;
  owner = await loginAs(app, OWNER.phone, OWNER.password);
});
afterAll(async () => {
  await app.close();
});

async function leave(c: Client, body: Record<string, unknown>) {
  const r = await c.post('/leave', body);
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  return r.body as { id: string };
}

async function expense(c: Client, amount: string) {
  const r = await c.agent
    .post('/api/v1/expenses')
    .set({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' })
    .field('data', JSON.stringify({ spentOn: TODAY, category: 'FUEL', clientId: crypto.randomUUID(), amount, paymentSource: 'OWN' }))
    .attach('photos', PNG, { filename: 'fis.png', contentType: 'image/png' });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  return r.body as { id: string };
}

describe('Onaylar: toplu onay', () => {
  it('izin, avans ve harcama tek istekte onaylanır; uyarılı izin ve kendi talebi atlanır, sonuç kalem kalem döner', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const tech2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const me = (await owner.get('/me')).body.user.id as string;
    expect((await owner.put(`/staff/${me}/profile`, { hireDate: addDays(TODAY, -800) })).status).toBe(200);

    const clean = await leave(tech.client, { type: 'EXCUSE', startDate: weekday(20, 1), endDate: weekday(20, 1) });
    // Yıllık izin hakkı yok: bakiye eksiye düşer → satırdan onaylanmaz, talep sayfasında karar verilir.
    const negative = await leave(tech2.client, { type: 'ANNUAL', startDate: weekday(40, 2), endDate: weekday(40, 2) });
    const advance = (await tech.client.post('/advances', { amount: '1500', reason: 'Kira', clientId: crypto.randomUUID() })).body as { id: string };
    const exp = await expense(tech.client, '320');
    const own = (await owner.post('/advances', { amount: '900', reason: 'Kendi avansım', clientId: crypto.randomUUID() })).body as { id: string };

    const r = await owner.post('/staff/approvals/bulk', {
      items: [
        { kind: 'leave', id: clean.id },
        { kind: 'leave', id: negative.id },
        { kind: 'advance', id: advance.id },
        { kind: 'expense', id: exp.id },
        { kind: 'advance', id: own.id },
        { kind: 'expense', id: exp.id }, // tekrar: bir kez işlenir
      ],
    });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ approved: 3, skippedOwn: 1, skipped: 1 });
    expect(r.body.results).toHaveLength(5);
    const byId = Object.fromEntries((r.body.results as { id: string; ok: boolean; code?: string; meta?: { warnings?: string[] } }[]).map((x) => [x.id, x]));
    expect(byId[clean.id]).toMatchObject({ ok: true });
    expect(byId[negative.id]).toMatchObject({ ok: false, code: 'LEAVE_NEEDS_REVIEW' });
    expect(byId[negative.id]!.meta?.warnings).toContain('BALANCE_NEGATIVE');
    expect(byId[own.id]).toMatchObject({ ok: false, code: 'SELF_APPROVAL_FORBIDDEN' });

    expect((await owner.get(`/leave/${clean.id}`)).body.status).toBe('APPROVED');
    expect((await owner.get(`/leave/${negative.id}`)).body.status).toBe('REQUESTED');
    expect((await owner.get(`/advances/${advance.id}`)).body.status).toBe('APPROVED');
    expect((await owner.get(`/expenses/${exp.id}`)).body.status).toBe('APPROVED');
    expect((await owner.get(`/advances/${own.id}`)).body.status).toBe('REQUESTED');

    // Onaylananlar kutudan düşer; uyarılı izin kalır. İşlem geçmişine mevcut eylemlerle yazılır.
    const box = (await owner.get('/staff/approvals')).body;
    expect(box.leaves.map((l: { id: string }) => l.id)).toEqual([negative.id]);
    expect(box.expenses).toHaveLength(0);
    const audit = JSON.stringify([(await owner.get(`/audit-logs?entityType=leave_request&entityId=${clean.id}`)).body, (await owner.get(`/audit-logs?entityType=expense&entityId=${exp.id}`)).body]);
    expect(audit).toContain('leave.approve');
    expect(audit).toContain('expense.approve');

    // Uyarılı izin talep sayfasındaki onayla (strict olmadan) onaylanabilir; ikinci toplu onay "beklemiyor" der.
    expect((await owner.post(`/leave/${negative.id}/approve`, {})).status).toBe(201);
    const again = await owner.post('/staff/approvals/bulk', { items: [{ kind: 'leave', id: clean.id }] });
    expect(again.body).toMatchObject({ approved: 0, skipped: 1, results: [{ ok: false, code: 'LEAVE_NOT_PENDING' }] });
  });

  it('yetki: her tür kendi izniyle; onay izni olmayan 403; müşteri tarafı 403; başka firmanın kaydı bulunmaz', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const l = await leave(tech.client, { type: 'EXCUSE', startDate: weekday(20, 3), endDate: weekday(20, 3) });
    const exp = await expense(tech.client, '75');

    // Teknisyende hiçbir onay izni yok.
    const denied = await tech.client.post('/staff/approvals/bulk', { items: [{ kind: 'expense', id: exp.id }] });
    expect(denied.status).toBe(403);
    // Ofis harcama onaylar ama izin onaylayamaz (leave.approve yok): izin FORBIDDEN, harcama onaylanır.
    const mixed = await office.client.post('/staff/approvals/bulk', {
      items: [
        { kind: 'leave', id: l.id },
        { kind: 'expense', id: exp.id },
      ],
    });
    expect(mixed.status).toBe(201);
    expect(mixed.body).toMatchObject({ approved: 1, skipped: 1 });
    expect(mixed.body.results).toEqual([
      { kind: 'leave', id: l.id, ok: false, code: 'FORBIDDEN' },
      { kind: 'expense', id: exp.id, ok: true },
    ]);
    expect((await owner.get(`/leave/${l.id}`)).body.status).toBe('REQUESTED');

    // Başka firmanın sahibi bu firmanın kaydını bulamaz (kiracı ayrımı).
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    const cross = await other.post('/staff/approvals/bulk', { items: [{ kind: 'leave', id: l.id }] });
    expect(cross.status).toBe(201);
    expect(cross.body.results).toEqual([{ kind: 'leave', id: l.id, ok: false, code: 'NOT_FOUND' }]);
    expect((await owner.get(`/leave/${l.id}`)).body.status).toBe('REQUESTED');

    // Gövde denetimi: boş liste ve 50'den fazla kalem reddedilir.
    expect((await owner.post('/staff/approvals/bulk', { items: [] })).status).toBe(422);
    const many = Array.from({ length: 51 }, () => ({ kind: 'leave', id: crypto.randomUUID() }));
    expect((await owner.post('/staff/approvals/bulk', { items: many })).status).toBe(422);
  });
});
