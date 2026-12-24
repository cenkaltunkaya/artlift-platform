import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, DEFAULT_EN81_ITEMS, istanbulDate } from '@artlift/shared';
import { createStaff, loginAs, OWNER, resetData, startApp, workOrderOf, type Client } from './helpers.js';

/**
 * Denetim 24.12.2026, test-18 — Aşama 9 kabul kriteri K8: denetim kusurundan açılan teklifin iş emri teslim edilince
 * bağlı kusurlar kendiliğinden "Giderildi" olur ve ofise "takip denetimi randevusu alın" bildirimi gider.
 * Teklife bağlanmayan kusur açık kalır; teslimden önce hiçbir kusur kapanmaz.
 */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const TODAY = istanbulDate();
const uuid = () => crypto.randomUUID();

let app: INestApplication;
let owner: Client;
beforeAll(async () => {
  app = await startApp();
  await resetData();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
}, 120_000);
afterAll(async () => {
  await app.close();
});

async function sql(text: string, params: unknown[] = []) {
  const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await db.connect();
  try {
    return (await db.query(text, params)).rows as Record<string, unknown>[];
  } finally {
    await db.end();
  }
}
const H = (c: Client) => ({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' });
const followUps = async (c: Client) => ((await c.get('/notifications')).body.items as { type: string; data: Record<string, unknown> }[]).filter((n) => n.type === 'inspection.follow_up_suggested');

describe('test-18 Aşama 9 K8: revizyon teslim edilince denetim kusurları "Giderildi" olur', () => {
  it('K8: kusurdan teklif → iş emri → teslim; bağlı kusurlar Giderildi, bağlı olmayan açık kalır; ofise takip denetimi bildirimi gider, teknisyene gitmez', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const c = (await owner.post('/customers', { name: 'Gençsa Sitesi', phone: '0532 111 00 00' })).body;
    const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok', managerName: 'Ceren', managerPhone: '0532 999 88 77' })).body;
    const e = (await owner.post('/elevators', { buildingId: b.id, name: 'A Asansör', maintenanceTechnicianId: tech.id })).body;

    // Sarı etiketli denetim + üç kusur; ikisi revizyon teklifine bağlanır.
    const insp = await office.client.agent
      .post('/api/v1/inspections')
      .set(H(office.client))
      .field('data', JSON.stringify({ elevatorId: e.id, inspectedOn: addDays(TODAY, -5), labelColor: 'YELLOW' }))
      .attach('files', PNG, { filename: 'rapor.png', contentType: 'image/png' });
    expect(insp.status, JSON.stringify(insp.body)).toBe(201);
    const d = await office.client.post(`/inspections/${insp.body.id}/defects`, {
      defects: [{ en81ItemId: DEFAULT_EN81_ITEMS[0]!.id, color: 'RED' }, { en81ItemId: DEFAULT_EN81_ITEMS[1]!.id }, { title: 'Kuyu aydınlatması', responsibility: 'CUSTOMER', color: 'BLUE' }],
    });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    const ids = (d.body.defects as { id: string }[]).map((x) => x.id);
    const q = await office.client.post(`/inspections/${insp.body.id}/revision-quote`, { defectIds: ids.slice(0, 2) });
    expect(q.status, JSON.stringify(q.body)).toBe(201);
    const quoteId = q.body.quoteId as string;

    // Teklife bir kalem eklenir, gönderilir, onaylanır: iş emri kendiliğinden açılır.
    const draft = (await owner.get(`/quotes/${quoteId}`)).body;
    const upd = await owner.patch(`/quotes/${quoteId}`, { version: draft.version, lines: [{ name: 'İşçilik', unit: 'HOUR', quantity: '4', unitPrice: '1000', laborCost: '400' }] });
    expect(upd.status, JSON.stringify(upd.body)).toBe(200);
    expect((await owner.post(`/quotes/${quoteId}/send`)).status).toBe(201);
    expect((await owner.post(`/quotes/${quoteId}/decision`, { decision: 'APPROVED', channel: 'EMAIL' })).status).toBe(201);
    const w = (await workOrderOf(owner, quoteId)).body as { id: string; version: number; number: string };
    const plan = await owner.put(`/work-orders/${w.id}/plan`, { responsibleId: tech.id, helperIds: [], plannedStart: TODAY, plannedEnd: addDays(TODAY, 10), version: w.version });
    expect(plan.status, JSON.stringify(plan.body)).toBe(200);

    const statuses = async () => ((await office.client.get(`/inspections/${insp.body.id}`)).body.defects as { id: string; status: string }[]).map((x) => x.status);
    // Teslimden önce hiçbir kusur kapanmaz; bildirim de gitmez.
    expect(await statuses()).not.toContain('FIXED');
    expect(await followUps(office.client)).toHaveLength(0);

    // Sahada: zorunlu adımlar, tamamlama, teslim.
    const steps = ((await tech.client.get(`/work-orders/${w.id}`)).body.steps as { id: string; required: boolean; status: string }[]).filter((s) => s.required && s.status === 'TODO');
    for (const s of steps) {
      const m = await tech.client.agent.post(`/api/v1/work-orders/${w.id}/steps/${s.id}/mark`).set(H(tech.client)).field('data', JSON.stringify({ clientId: uuid(), status: 'DONE' }));
      expect(m.status, JSON.stringify(m.body)).toBe(201);
    }
    const done = await tech.client.post(`/work-orders/${w.id}/complete`);
    expect(done.status, JSON.stringify(done.body)).toBe(201);
    expect(await statuses()).not.toContain('FIXED');
    const del = await tech.client.agent
      .post(`/api/v1/work-orders/${w.id}/deliver`)
      .set(H(tech.client))
      .field('data', JSON.stringify({ receiverName: 'Ceren Yılmaz', managerInformed: true, signatureMissingReason: 'Binada imza verecek kimse yok' }));
    expect(del.status, JSON.stringify(del.body)).toBe(201);
    expect(del.body.status).toBe('DELIVERED');

    // Bağlı iki kusur "Giderildi"; teklife bağlanmayan (müşteri sorumluluğundaki) kusur açık kalır.
    const after = (await office.client.get(`/inspections/${insp.body.id}`)).body.defects as { id: string; status: string }[];
    expect(after.filter((x) => ids.slice(0, 2).includes(x.id)).map((x) => x.status)).toEqual(['FIXED', 'FIXED']);
    expect(after.find((x) => x.id === ids[2])!.status).toBe('OPEN');
    expect(await sql(`SELECT count(*)::int AS n FROM inspection_defect WHERE status = 'FIXED' AND fixed_at IS NOT NULL`)).toEqual([{ n: 2 }]);

    // Ofise (denetim yetkilisi) tek bildirim; teknisyene gitmez. İşlem geçmişine yazılır.
    for (const who of [office.client, owner]) {
      const n = await followUps(who);
      expect(n).toHaveLength(1);
      expect(n[0]!.data).toMatchObject({ workOrderId: w.id, number: w.number, defects: 2 });
    }
    expect(await followUps(tech.client)).toHaveLength(0);
    const audit = await sql(`SELECT after FROM audit_log WHERE action = 'inspection.defects_fixed' AND entity_id = $1`, [w.id]);
    expect(audit).toHaveLength(1);
    expect(audit[0]!.after).toMatchObject({ quoteId, count: 2 });
  });
});
