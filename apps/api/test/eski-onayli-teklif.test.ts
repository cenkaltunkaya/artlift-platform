import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, workOrderOf, type Client } from './helpers.js';
import { WorkOrderService } from '../src/work-orders/work-order.service.js';

/**
 * Eski onaylı teklifler (24.12.2026 Cenk onayı, docs/01 "Aktif şantiyeler"): kendiliğinden açılma kuralından önce
 * onaylanmış, iş emri açılmamış revizyon/montaj teklifleri açılış görevinde bir kerelik "Planlanacak" iş emrine döner.
 */
let app: INestApplication;
let owner: Client;
let other: Client;
beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  await resetData();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
});
afterAll(async () => {
  await app.close();
});

async function sql(text: string, params: unknown[] = []) {
  const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await db.connect();
  try {
    return (await db.query(text, params)).rows;
  } finally {
    await db.end();
  }
}

async function site(c: Client, name: string, status?: 'PROSPECT') {
  const cu = (await c.post('/customers', { name, phone: `0532 ${String(Math.floor(Math.random() * 1e7)).padStart(7, '0').replace(/(\d{3})(\d{2})(\d{2})/, '$1 $2 $3')}`, ...(status ? { status } : {}) })).body;
  const b = (await c.post('/buildings', { customerId: cu.id, name: `${name} Blok` })).body;
  const e = (await c.post('/elevators', { buildingId: b.id, name: `${name} Asansör` })).body;
  return { c: cu as { id: string }, b: b as { id: string }, e: e as { id: string } };
}

/**
 * Kural yayına girmeden önce onaylanmış gibi: gönderilir, onay doğrudan veritabanına yazılır (kanca çalışmaz).
 * `source` PORTAL ise karar veren personel yoktur.
 */
async function oldApproved(c: Client, body: object, source: 'OFFICE' | 'PORTAL' = 'OFFICE') {
  const q = await c.post('/quotes', body);
  if (q.status !== 201) throw new Error(JSON.stringify(q.body));
  expect((await c.post(`/quotes/${q.body.id}/send`)).status).toBe(201);
  await sql(
    `UPDATE quote SET status = 'APPROVED', decided_at = now() - interval '20 day', decision_source = $2,
       decided_by_id = CASE WHEN $2 = 'OFFICE' THEN created_by_id END WHERE id = $1`,
    [q.body.id, source],
  );
  return q.body as { id: string; number: string };
}

const backfill = () => app.get(WorkOrderService).backfillApprovedQuotes();
const rev = (s: Awaited<ReturnType<typeof site>>, extra: object = {}) => ({
  type: 'REVISION',
  customerId: s.c.id,
  buildingId: s.b.id,
  elevatorIds: [s.e.id],
  title: 'Eski revizyon',
  lines: [{ name: 'İşçilik', unitPrice: '1000' }],
  ...extra,
});

describe('Eski onaylı teklifler bir kerelik iş emrine', () => {
  it('eski onaylı revizyon/montaj "Planlanacak" iş emri açar; iptal, silinen, arşivli cari, tamirat atlanır; aday cari "İş emri bekliyor"da kalır', async () => {
    const s = await site(owner, 'Gençsa');
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const q1 = await oldApproved(owner, rev(s));
    // Portaldan onaylanmış montaj: açan teklifi hazırlayan (ofis personeli).
    const q2 = await oldApproved(office.client, { type: 'INSTALLATION', customerId: s.c.id, buildingId: s.b.id, title: 'Yeni asansör', lines: [{ name: 'Montaj', unitPrice: '5000' }] }, 'PORTAL');
    // Atlananlar.
    const cancelled = await oldApproved(owner, rev(s));
    await sql(`UPDATE quote SET status = 'CANCELLED', cancelled_at = now() WHERE id = $1`, [cancelled.id]);
    const deleted = await oldApproved(owner, rev(s));
    await sql(`UPDATE quote SET deleted_at = now() WHERE id = $1`, [deleted.id]);
    const arch = await site(owner, 'Arşiv');
    const archived = await oldApproved(owner, rev(arch));
    await sql(`UPDATE customer SET archived_at = now() WHERE id = $1`, [arch.c.id]);
    const repair = await oldApproved(owner, { type: 'REPAIR', customerId: s.c.id, buildingId: s.b.id, elevatorIds: [s.e.id], lines: [{ name: 'Tamir', unitPrice: '100' }] });
    const pros = await site(owner, 'Aday', 'PROSPECT');
    const prospect = await oldApproved(owner, { type: 'INSTALLATION', customerId: pros.c.id, buildingId: pros.b.id, lines: [{ name: 'Montaj', unitPrice: '100' }] });

    const r = await backfill();
    const [tenant] = await sql(`SELECT id FROM tenant WHERE slug = 'artlift'`);
    expect(r.find((x) => x.tenantId === tenant.id)).toEqual({ tenantId: tenant.id, opened: 2, skipped: 1 });

    const w1 = (await workOrderOf(owner, q1.id)).body;
    expect(w1).toMatchObject({ status: 'TO_PLAN', priority: 'NORMAL', type: 'REVISION', number: expect.stringMatching(/^RVZ-/), quote: { id: q1.id } });
    const w2 = (await workOrderOf(owner, q2.id)).body;
    expect(w2).toMatchObject({ status: 'TO_PLAN', type: 'INSTALLATION', number: expect.stringMatching(/^MNT-/) });
    for (const q of [q1, q2]) expect((await owner.get(`/quotes/${q.id}`)).body.status).toBe('CONVERTED');
    // Açan: ofis onayında onaylayan, portal onayında teklifi hazırlayan; işlem geçmişinde toplu açılış notu.
    const rows = await sql(`SELECT w.id, w.created_by_id, q.created_by_id AS quote_by FROM work_order w JOIN quote q ON q.id = w.quote_id ORDER BY w.number`);
    for (const row of rows) expect(row.created_by_id).toBe(row.quote_by);
    const audit = await sql(`SELECT after FROM audit_log WHERE action = 'workorder.create' AND entity_id = ANY($1::text[])`, [[w1.id, w2.id]]);
    expect(audit).toHaveLength(2);
    for (const a of audit) expect(a.after).toMatchObject({ backfill: true });
    expect(audit.map((a) => a.after.autoOnApproval).sort()).toEqual(['OFFICE', 'PORTAL']);
    const marker = await sql(`SELECT after FROM audit_log WHERE action = 'workorder.backfill_approved' AND tenant_id = $1`, [tenant.id]);
    expect(marker).toHaveLength(1);
    expect(marker[0].after).toMatchObject({ opened: 2, skipped: 1 });

    // Atlananlar dokunulmadan kalır.
    const st = async (id: string) => (await sql(`SELECT status FROM quote WHERE id = $1`, [id]))[0].status;
    expect(await st(cancelled.id)).toBe('CANCELLED');
    expect(await st(deleted.id)).toBe('APPROVED');
    expect(await st(archived.id)).toBe('APPROVED');
    expect(await st(repair.id)).toBe('APPROVED');
    expect(await st(prospect.id)).toBe('APPROVED');
    expect((await owner.get('/quotes?view=work_order_pending')).body.items.map((i: { id: string }) => i.id)).toContain(prospect.id);
    expect(await sql(`SELECT 1 FROM work_order`)).toHaveLength(2);
  });

  it('ikinci çalıştırmada yeni kayıt yok (firma işaretli, bir kerelik); başka firma etkilenmez, kendi numarasıyla açılır', async () => {
    const a = await site(owner, 'Gençsa');
    const b = await site(other, 'Komşu');
    const qa = await oldApproved(owner, rev(a));
    const qb = await oldApproved(other, rev(b));
    const [ta] = await sql(`SELECT id FROM tenant WHERE slug = 'artlift'`);
    const [tb] = await sql(`SELECT id FROM tenant WHERE slug = 'baska'`);

    const first = await backfill();
    expect(first.find((x) => x.tenantId === ta.id)).toMatchObject({ opened: 1 });
    expect(first.find((x) => x.tenantId === tb.id)).toMatchObject({ opened: 1 });
    const wa = (await workOrderOf(owner, qa.id)).body;
    const wb = (await workOrderOf(other, qb.id)).body;
    // Her firma kendi kaydını kendi sırasıyla görür; diğerininkine erişemez.
    expect(wa.number).toBe(wb.number);
    expect((await sql(`SELECT tenant_id FROM work_order WHERE id = $1`, [wb.id]))[0].tenant_id).toBe(tb.id);
    expect((await owner.get(`/work-orders/${wb.id}`)).status).toBe(404);
    expect((await other.get(`/work-orders/${wa.id}`)).status).toBe(404);

    // İkinci çalıştırma: hiçbir şey açmaz, işaret tekrar yazılmaz.
    const later = await oldApproved(owner, rev(a, { title: 'İşaretten sonra' }));
    const second = await backfill();
    expect(second).toEqual([]);
    expect(await sql(`SELECT 1 FROM work_order`)).toHaveLength(2);
    expect(await sql(`SELECT 1 FROM audit_log WHERE action = 'workorder.backfill_approved'`)).toHaveLength(2);
    expect((await sql(`SELECT status FROM quote WHERE id = $1`, [later.id]))[0].status).toBe('APPROVED');

    // İşaret silinse bile aynı teklif ikinci kez iş emrine dönmez (teklif artık "İşe dönüştü").
    await sql(`DELETE FROM audit_log WHERE action = 'workorder.backfill_approved' AND tenant_id = $1`, [tb.id]);
    expect(await backfill()).toEqual([{ tenantId: tb.id, opened: 0, skipped: 0 }]);
    expect(await sql(`SELECT 1 FROM work_order WHERE tenant_id = $1`, [tb.id])).toHaveLength(1);
  });

  it('başka bir örnek kilidi tutarken atlanır (aynı anda iki sunucu açılışı çift kayıt açmaz)', async () => {
    const a = await site(owner, 'Gençsa');
    await oldApproved(owner, rev(a));
    const [ta] = await sql(`SELECT id FROM tenant WHERE slug = 'artlift'`);
    const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
    await db.connect();
    try {
      await db.query('BEGIN');
      await db.query(`SELECT pg_advisory_xact_lock(hashtext('workorder_backfill'), hashtext($1))`, [ta.id]);
      const r = await backfill();
      expect(r.find((x) => x.tenantId === ta.id)).toBeUndefined();
      expect(await sql(`SELECT 1 FROM work_order WHERE tenant_id = $1`, [ta.id])).toHaveLength(0);
      await db.query('COMMIT');
    } finally {
      await db.end();
    }
    expect(await backfill()).toEqual([{ tenantId: ta.id, opened: 1, skipped: 0 }]);
  });
});
