import type { INestApplication } from '@nestjs/common';
import { randomUUID as uuid } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_WORK_HOURS } from '@artlift/shared';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, STRONG, type Client, workOrderOf } from './helpers.js';

/**
 * Bağlı kayıtlar ve "Zincirle iptal et / sil" (docs/01 "Bağlı kayıtlar ve zincirle iptal", Cenk 20.12.2026):
 * önizleme, tümü ya da hiçbiri, stok/borç ters kaydı tutarları, geri alınamaz halka, eksik izin, firma izolasyonu,
 * test verisi toplu temizliği ve parça talebiyle birlikte gizlenen teklif.
 */
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };
const ALWAYS_OPEN = { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map(() => ({ open: true, start: '00:00', end: '23:59' })) };

let app: INestApplication;
let owner: Client;
beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  await resetData();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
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

async function central() {
  return ((await owner.get('/depots')).body as { id: string; isDefault: boolean }[]).find((d) => d.isDefault)!.id;
}
async function stockOf(materialId: string, depotId: string): Promise<number> {
  const m = (await owner.get(`/materials/${materialId}`)).body as { balances: { depot: { id: string }; quantity: number }[] };
  return Number(m.balances.find((b) => b.depot.id === depotId)?.quantity ?? 0);
}
const balance = async (customerId: string) => (await owner.get(`/account/customers/${customerId}`)).body.balance as string;

async function setup(name = 'TEST Parça Sitesi') {
  const c = (await owner.post('/customers', { name, defaultWithholdingTenths: 5 })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok', managerName: 'Ceren', managerPhone: '0532 999 88 77' })).body;
  const e = (await owner.post('/elevators', { buildingId: b.id, name: 'A Asansör' })).body;
  const m = (await owner.post('/materials', { name: 'Kapı kontağı', unit: 'PIECE', salePrice: 150, vatRate: 20, purchasePrice: 100 })).body;
  const depot = await central();
  expect((await owner.post('/stock/movements', { type: 'IN', targetDepotId: depot, supplier: 'Tedarikçi A', documentNo: 'F-1', lines: [{ materialId: m.id, quantity: 5, unitCost: 100 }] })).status).toBe(201);
  return { c, b, e, m, depot };
}
type S = Awaited<ReturnType<typeof setup>>;

async function approve(body: object) {
  const q = await owner.post('/quotes', body);
  if (q.status !== 201) throw new Error(JSON.stringify(q.body));
  expect((await owner.post(`/quotes/${q.body.id}/send`)).status).toBe(201);
  expect((await owner.post(`/quotes/${q.body.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' })).status).toBe(201);
  return (await owner.get(`/quotes/${q.body.id}`)).body as { id: string; number: string; version: number };
}

/** Teslim edilmiş yedek parça teklifi (TKL-2026-0012 örneği): 2 adet depodan düştü, 440,00 TL borç yazıldı. */
async function deliveredParts(s: S) {
  const q = await approve({
    type: 'PARTS',
    customerId: s.c.id,
    buildingId: s.b.id,
    title: 'Parça satışı',
    lines: [
      { materialId: s.m.id, quantity: 2, unitPrice: '150' },
      { name: 'Kargo', unit: 'PIECE', quantity: '1', unitPrice: '100', vatRate: '20' },
    ],
  });
  const r = await owner.post(`/quotes/${q.id}/deliver`, { depotId: s.depot, version: q.version });
  expect(r.status).toBe(201);
  return { q, movement: r.body.movement as { id: string; number: string }, entry: r.body.entry as { id: string; number: string } };
}

type Plan = { steps: { type: string; id: string; number: string; action: string; permitted: boolean; stock?: { quantity: number; depotId: string }[]; money?: { amount: string; direction: string } | null }[]; blockers: { type: string; code: string; ref?: { type: string; number: string } | null }[]; missingPermissions: string[]; canRun: boolean; planHash: string };

describe('Bağlı kayıtlar: teslim edilmiş yedek parça teklifi', () => {
  it('önizleme sırayı, depoya geri girecek stoğu ve borç ters kaydını gösterir; çalıştırınca tek işlemde geri alınır', async () => {
    const s = await setup();
    const { q, movement, entry } = await deliveredParts(s);
    expect(await stockOf(s.m.id, s.depot)).toBe(3);
    expect(await balance(s.c.id)).toBe('440.00');
    // Tek başına iptal/silme edilemez (işe dönüştü).
    expect((await owner.post(`/quotes/${q.id}/delete`, {})).body.code).toBe('RECORD_NOT_DELETABLE');

    const v = await owner.get(`/chain/quote/${q.id}`);
    expect(v.status).toBe(200);
    expect(v.body.root).toMatchObject({ type: 'quote', id: q.id, number: q.number, status: 'CONVERTED', deleted: false });
    expect(v.body.links).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'stock_movement', id: movement.id, number: movement.number, relation: 'dependent' }),
        expect.objectContaining({ type: 'account_entry', id: entry.id, number: entry.number, amount: '440.00', currency: 'TRY' }),
      ]),
    );
    const plan = v.body.plan as Plan;
    expect(plan.steps.map((x) => [x.type, x.action])).toEqual([
      ['stock_movement', 'REVERSE_HIDE'],
      ['account_entry', 'REVERSE_HIDE'],
      ['quote', 'CANCEL_HIDE'],
    ]);
    expect(plan.steps[0]!.stock).toEqual([expect.objectContaining({ depotId: s.depot, quantity: 2, name: 'Kapı kontağı' })]);
    expect(plan.steps[1]!.money).toMatchObject({ customerId: s.c.id, direction: 'CREDIT', amount: '440.00', currency: 'TRY' });
    expect(plan).toMatchObject({ blockers: [], missingPermissions: [], canRun: true });

    // Önizleme hiçbir şeyi değiştirmez.
    expect(await stockOf(s.m.id, s.depot)).toBe(3);
    expect((await owner.get(`/quotes/${q.id}`)).body.status).toBe('CONVERTED');

    const r = await owner.post(`/chain/quote/${q.id}/run`, { planHash: plan.planHash, reason: 'Deneme kaydı' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ ok: true, steps: 3 });

    // Stok depoya geri girdi, bakiye kuruşuna kadar sıfır; ters kayıtlar yazıldı ve gizlendi.
    expect(await stockOf(s.m.id, s.depot)).toBe(5);
    expect(await balance(s.c.id)).toBe('0.00');
    const det = (await owner.get(`/quotes/${q.id}`)).body;
    expect(det).toMatchObject({ status: 'CANCELLED' });
    expect(det.deletedAt).toBeTruthy();
    const rows = await sql(`select number, kind, direction, total_amount::text as t, deleted_at is not null as hidden from account_entry where customer_id = $1 order by created_at`, [s.c.id]);
    expect(rows).toEqual([
      { number: entry.number, kind: 'REPAIR', direction: 'DEBIT', t: '440.00', hidden: true },
      expect.objectContaining({ kind: 'REVERSAL', direction: 'CREDIT', t: '440.00', hidden: true }),
    ]);
    const mv = await sql(`select type, deleted_at is not null as hidden from stock_movement where id = $1 or reversal_of_id = $1 order by created_at`, [movement.id]);
    expect(mv).toEqual([{ type: 'OUT', hidden: true }, { type: 'REVERSAL', hidden: true }]);

    // Her adım işlem geçmişinde.
    const audit = (await sql(`select action from audit_log where action in ('chain.run','stock.reverse','stock.delete','account.reverse','account.delete','quote.cancel','quote.delete') order by created_at`)).map((a) => a.action);
    expect(audit).toEqual(['stock.reverse', 'stock.delete', 'account.reverse', 'account.delete', 'quote.cancel', 'quote.delete', 'chain.run']);

    // Zincir bittikten sonra yapılacak bir şey kalmaz.
    const after = (await owner.get(`/chain/quote/${q.id}`)).body;
    expect(after.root.deleted).toBe(true);
    expect(after.plan.steps).toHaveLength(0);
    expect((await owner.post(`/chain/quote/${q.id}/run`, { planHash: after.plan.planHash })).body.code).toBe('CHAIN_NOTHING_TO_DO');

    // Geri getir: teklif iptal edilmiş haliyle listeye döner, stok/para yeniden değişmez.
    expect((await owner.post(`/quotes/${q.id}/restore`)).status).toBe(201);
    expect(await stockOf(s.m.id, s.depot)).toBe(5);
    expect(await balance(s.c.id)).toBe('0.00');
  });

  it('önizlemeden sonra zincir değiştiyse çalışmaz (CHAIN_PLAN_CHANGED); hata olursa hiçbir halka değişmez', async () => {
    const s = await setup();
    const { q } = await deliveredParts(s);
    const plan = (await owner.get(`/chain/quote/${q.id}`)).body.plan as Plan;
    expect((await owner.post(`/chain/quote/${q.id}/run`, { planHash: 'a'.repeat(64) })).body.code).toBe('CHAIN_PLAN_CHANGED');
    expect((await owner.post(`/chain/quote/${q.id}/run`, { planHash: 'kisa' })).status).toBe(422);

    // Son adımda (teklif gizlenirken) veritabanı hatası: önceki adımların stok ve borç ters kayıtları da geri alınır.
    await sql(`CREATE OR REPLACE FUNCTION test_fail_quote_hide() RETURNS trigger AS $$ BEGIN IF NEW.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'TEST_FAIL'; END IF; RETURN NEW; END; $$ LANGUAGE plpgsql`);
    await sql(`CREATE TRIGGER test_fail_quote_hide BEFORE UPDATE ON quote FOR EACH ROW EXECUTE FUNCTION test_fail_quote_hide()`);
    try {
      const r = await owner.post(`/chain/quote/${q.id}/run`, { planHash: plan.planHash });
      expect(r.status).toBe(500);
    } finally {
      await sql(`DROP TRIGGER test_fail_quote_hide ON quote`);
      await sql(`DROP FUNCTION test_fail_quote_hide()`);
    }
    expect(await stockOf(s.m.id, s.depot)).toBe(3);
    expect(await balance(s.c.id)).toBe('440.00');
    expect((await owner.get(`/quotes/${q.id}`)).body).toMatchObject({ status: 'CONVERTED', deletedAt: null });
    expect((await sql(`select count(*)::int as n from account_entry where kind = 'REVERSAL'`))[0].n).toBe(0);
    expect((await sql(`select count(*)::int as n from stock_movement where type = 'REVERSAL'`))[0].n).toBe(0);
    expect((await sql(`select count(*)::int as n from audit_log where action = 'chain.run'`))[0].n).toBe(0);

    // Aynı plan hata giderilince çalışır.
    expect((await owner.post(`/chain/quote/${q.id}/run`, { planHash: plan.planHash })).status).toBe(201);
  });

  it('tahsilat alınmış borç geri alınamaz halkadır: akış tahsilatı söyleyip durur', async () => {
    const s = await setup();
    const { q, entry } = await deliveredParts(s);
    const p = await owner.post('/payments', { clientId: uuid(), customerId: s.c.id, amount: '100', method: 'CASH', payerName: 'Ceren' });
    expect(p.status).toBe(201);
    const plan = (await owner.get(`/chain/quote/${q.id}`)).body.plan as Plan;
    expect(plan.canRun).toBe(false);
    expect(plan.blockers).toEqual([expect.objectContaining({ type: 'account_entry', code: 'ENTRY_PAID', ref: expect.objectContaining({ type: 'payment', number: p.body.number }) })]);
    const r = await owner.post(`/chain/quote/${q.id}/run`, { planHash: plan.planHash });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('CHAIN_BLOCKED');
    expect(r.body.meta.blockers).toEqual([{ type: 'account_entry', number: entry.number, code: 'ENTRY_PAID' }]);
    expect(await stockOf(s.m.id, s.depot)).toBe(3);

    // Faturası kesilmiş (BAYT'a aktarılmış) borç da durdurur.
    await sql(`update account_entry set invoice_status = 'INVOICED', invoice_no = 'F-1' where id = $1`, [entry.id]);
    const plan2 = (await owner.get(`/chain/quote/${q.id}`)).body.plan as Plan;
    expect(plan2.blockers.map((b) => b.code).sort()).toEqual(['ENTRY_INVOICED', 'ENTRY_PAID']);
  });
});

describe('Bağlı kayıtlar: teklif → iş emri (TKL-2026-0004 → RVZ-2026-0001)', () => {
  it('iş emri (sevk edilen malzemeyle) önce iptal edilir, sonra teklif; teslim edilmiş iş emri durdurur', async () => {
    const s = await setup('Gerçek Sitesi');
    const q = await approve({ type: 'REVISION', customerId: s.c.id, buildingId: s.b.id, elevatorIds: [s.e.id], title: 'Kabin revizyonu', lines: [{ materialId: s.m.id, quantity: 2 }, { name: 'İşçilik', unit: 'HOUR', quantity: '10', unitPrice: '1000' }] });
    const w = (await workOrderOf(owner, q.id)).body;
    expect(w.number).toMatch(/^RVZ-/);
    expect((await owner.post(`/work-orders/${w.id}/dispatch`, { lines: [{ materialId: s.m.id, quantity: '2' }] })).status).toBe(201);
    expect(await stockOf(s.m.id, s.depot)).toBe(3);

    // İş emri ayrıntısında kaynak teklif görünür.
    const wv = (await owner.get(`/chain/work_order/${w.id}`)).body;
    expect(wv.links).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'quote', id: q.id, relation: 'source' })]));

    const v = (await owner.get(`/chain/quote/${q.id}`)).body;
    expect(v.links).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'work_order', id: w.id, number: w.number, relation: 'dependent' })]));
    const plan = v.plan as Plan;
    expect(plan.steps.map((x) => [x.type, x.action])).toEqual([
      ['stock_movement', 'REVERSE_HIDE'],
      ['work_order', 'CANCEL_HIDE'],
      ['quote', 'CANCEL_HIDE'],
    ]);
    expect(plan.steps[0]!.stock![0]!.quantity).toBe(2);
    const r = await owner.post(`/chain/quote/${q.id}/run`, { planHash: plan.planHash });
    expect(r.status).toBe(201);
    expect(await stockOf(s.m.id, s.depot)).toBe(5);
    const wd = (await owner.get(`/work-orders/${w.id}`)).body;
    expect(wd.status).toBe('CANCELLED');
    expect(wd.deletedAt).toBeTruthy();
    expect((await owner.get(`/quotes/${q.id}`)).body.status).toBe('CANCELLED');
    expect((await owner.get('/work-orders')).body.items.map((x: { id: string }) => x.id)).not.toContain(w.id);
  });

  it('teslim edilmiş iş emri: WORK_ORDER_DELIVERED ile durur', async () => {
    const s = await setup('Gerçek Sitesi');
    const q = await approve({ type: 'REVISION', customerId: s.c.id, buildingId: s.b.id, elevatorIds: [s.e.id], lines: [{ name: 'İşçilik', unit: 'HOUR', quantity: '1', unitPrice: '1000' }] });
    const w = (await workOrderOf(owner, q.id)).body;
    await sql(`update work_order set status = 'DELIVERED', delivered_at = now() where id = $1`, [w.id]);
    const plan = (await owner.get(`/chain/quote/${q.id}`)).body.plan as Plan;
    expect(plan.blockers).toEqual([expect.objectContaining({ type: 'work_order', code: 'WORK_ORDER_DELIVERED' })]);
    expect((await owner.post(`/chain/quote/${q.id}/run`, { planHash: plan.planHash })).body.code).toBe('CHAIN_BLOCKED');
  });

  it('onaylı bakım teklifi → sözleşme: sözleşme feshedilir, teklif iptal edilip gizlenir', async () => {
    const s = await setup('Gerçek Sitesi');
    const q = await approve({ type: 'MAINTENANCE', customerId: s.c.id, buildingId: s.b.id, lines: [{ elevatorId: s.e.id, name: 'Aylık bakım', unit: 'MONTH', quantity: '12', unitPrice: '1000' }] });
    const conv = await owner.post(`/quotes/${q.id}/convert`, {});
    expect(conv.status).toBe(201);
    const plan = (await owner.get(`/chain/quote/${q.id}`)).body.plan as Plan;
    expect(plan.steps.map((x) => [x.type, x.action])).toEqual([
      ['contract', 'TERMINATE'],
      ['quote', 'CANCEL_HIDE'],
    ]);
    // Sözleşme ayrıntısında kaynak teklif.
    const cv = (await owner.get(`/chain/contract/${conv.body.contract.id}`)).body;
    expect(cv.links).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'quote', id: q.id, relation: 'source' })]));
    expect((await owner.post(`/chain/quote/${q.id}/run`, { planHash: plan.planHash })).status).toBe(201);
    expect((await owner.get(`/contracts/${conv.body.contract.id}`)).body.status).toBe('TERMINATED');
  });
});

describe('Bağlı kayıtlar: yetki ve firma izolasyonu', () => {
  it('her halkanın izni gerekir; eksik izin adıyla söylenir. Teknisyen ve başka firma göremez', async () => {
    const s = await setup();
    const { q } = await deliveredParts(s);
    // Teklif ve cari yetkisi var, stok hareketi yetkisi yok.
    const role = await owner.post('/roles', { name: 'Satış', side: 'COMPANY', permissions: ['quote.read', 'quote.create', 'account.read', 'account.manage'] });
    expect(role.status).toBe(201);
    const u = await owner.post('/users', { firstName: 'Satış', lastName: 'Kişi', phone: '0533 444 44 44', roleAssignments: [{ roleId: role.body.id }] });
    const sales = await loginAs(app, '0533 444 44 44', u.body.tempPassword);
    const v = await sales.get(`/chain/quote/${q.id}`);
    expect(v.status).toBe(200);
    expect(v.body.plan.missingPermissions).toEqual(['stock.move']);
    expect(v.body.plan.canRun).toBe(false);
    expect(v.body.plan.steps.find((x: { type: string }) => x.type === 'stock_movement').permitted).toBe(false);
    const r = await sales.post(`/chain/quote/${q.id}/run`, { planHash: v.body.plan.planHash });
    expect(r.status).toBe(403);
    expect(r.body).toMatchObject({ code: 'CHAIN_PERMISSION_MISSING', meta: { permissions: ['stock.move'] } });
    expect(await stockOf(s.m.id, s.depot)).toBe(3);

    // Cari görme izni olmayan tutarı görmez.
    const role2 = await owner.post('/roles', { name: 'Teklifçi', side: 'COMPANY', permissions: ['quote.read'] });
    const u2 = await owner.post('/users', { firstName: 'Teklif', lastName: 'Kişi', phone: '0533 555 55 55', roleAssignments: [{ roleId: role2.body.id }] });
    const q2 = await loginAs(app, '0533 555 55 55', u2.body.tempPassword);
    const v2 = (await q2.get(`/chain/quote/${q.id}`)).body;
    expect(v2.plan.steps.find((x: { type: string }) => x.type === 'account_entry').money).toBeNull();
    expect(JSON.stringify(v2)).not.toContain('440.00');
    expect(v2.plan.missingPermissions).toEqual(['account.manage', 'quote.create', 'stock.move']);

    const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    expect((await tech.client.get(`/chain/quote/${q.id}`)).status).toBe(403);
    expect((await tech.client.post(`/chain/quote/${q.id}/run`, { planHash: v.body.plan.planHash })).status).toBe(403);

    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get(`/chain/quote/${q.id}`)).status).toBe(404);
    expect((await other.post(`/chain/quote/${q.id}/run`, { planHash: v.body.plan.planHash })).status).toBe(404);
    expect((await owner.get(`/chain/nope/${q.id}`)).status).toBe(422);
  });
});

describe('Sil: parça talebi bağlı teklifiyle birlikte gizlenir', () => {
  it('talep silinince iptal edilen teklif de gizlenir; geri getirince ikisi birlikte döner', async () => {
    await owner.put('/settings/work-hours', ALWAYS_OPEN);
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const c = (await owner.post('/customers', { name: 'Gül Apartmanı' })).body;
    const b = (await owner.post('/buildings', { customerId: c.id, name: 'Gül Apt.', managerName: 'Mehmet', managerPhone: '0532 999 88 12', latitude: HERE.latitude, longitude: HERE.longitude })).body;
    const e = (await owner.post('/elevators', { buildingId: b.id, name: 'A asansörü' })).body;
    const mat = (await owner.post('/materials', { name: 'Kapı kartı', unit: 'PIECE', salePrice: 1200, vatRate: 20, purchasePrice: 700 })).body;
    const f = (await owner.post('/faults', { elevatorId: e.id, description: 'Kapı kapanmıyor', assigneeId: tech.id })).body;
    expect((await tech.client.post('/faults/arrive', { code: e.code, method: 'QR', location: HERE, faultId: f.id })).status).toBe(201);
    const pr = await tech.client.agent
      .post(`/api/v1/faults/${f.id}/part-requests`)
      .set({ 'x-tenant': tech.client.tenant, 'x-requested-with': 'artlift' })
      .field('data', JSON.stringify({ clientId: uuid(), lines: [{ materialId: mat.id, name: 'Kapı kartı', quantity: 1 }] }));
    expect(pr.status).toBe(201);
    const sent = await owner.post(`/fault-part-requests/${pr.body.id}/send`, {});
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    const quoteId = sent.body.quote.id as string;

    // Bağlı kayıtlar: talebin teklifi bağlı halka, arıza kaynak.
    const v = (await owner.get(`/chain/part_request/${pr.body.id}`)).body;
    expect(v.links).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'quote', id: quoteId, relation: 'dependent' }), expect.objectContaining({ type: 'fault', id: f.id, relation: 'source' })]));
    expect((v.plan as Plan).steps.map((x) => x.type)).toEqual(['quote', 'part_request']);

    expect((await owner.post(`/fault-part-requests/${pr.body.id}/delete`, { reason: 'Yanlış talep' })).status).toBe(201);
    const q = (await owner.get(`/quotes/${quoteId}`)).body;
    expect(q.status).toBe('CANCELLED');
    expect(q.deletedAt).toBeTruthy();
    expect((await owner.get('/quotes')).body.items.map((x: { id: string }) => x.id)).not.toContain(quoteId);

    expect((await owner.post(`/fault-part-requests/${pr.body.id}/restore`)).status).toBe(201);
    expect((await owner.get(`/quotes/${quoteId}`)).body.deletedAt).toBeNull();
    expect((await owner.get(`/fault-part-requests/${pr.body.id}`)).body.deletedAt).toBeNull();
  });
});

describe('Veri temizliği: test verisi toplu temizliği', () => {
  it('seçilen test carisi önizlenir, tek işlemde zincirleme iptal + gizle + arşiv; gerçek cari etkilenmez', async () => {
    const s = await setup('TEST Cari 1119');
    const real = await setup('Gerçek Apartmanı');
    const { q } = await deliveredParts(s);
    const realParts = await deliveredParts(real);
    const p = await owner.post('/payments', { clientId: uuid(), customerId: s.c.id, amount: '100', method: 'CASH', payerName: 'Ceren' });
    expect(p.status).toBe(201);
    const manual = await owner.post('/account/entries', { customerId: s.c.id, direction: 'DEBIT', amount: '250.50', description: 'Elle borç', reason: 'Deneme borcu', clientId: uuid() });
    expect([201, 200]).toContain(manual.status);
    const stockBefore = await stockOf(s.m.id, s.depot);
    const realBalance = await balance(real.c.id);

    const scan = (await owner.get('/system/data-cleanup/scan')).body;
    expect(scan.customers.map((c: { id: string }) => c.id)).toContain(s.c.id);

    const sel = { customerIds: [s.c.id], quoteIds: [], workOrderIds: [], faultIds: [] };
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 666 66 66');
    expect((await office.client.post('/system/data-cleanup/preview', { selection: sel })).status).toBe(403);
    expect((await owner.post('/system/data-cleanup/preview', { selection: { customerIds: [] } })).status).toBe(422);

    const pv = await owner.post('/system/data-cleanup/preview', { selection: sel });
    expect(pv.status).toBe(201);
    const types = (pv.body.steps as Plan['steps']).map((x) => x.type);
    expect(types[0]).toBe('payment');
    expect(types[types.length - 1]).toBe('customer');
    expect(types).toEqual(expect.arrayContaining(['stock_movement', 'account_entry', 'quote']));
    expect(pv.body.summary.byType).toMatchObject({ payment: 1, quote: 1, customer: 1 });
    expect(pv.body.canRun).toBe(true);
    // Önizleme hiçbir şeyi değiştirmez.
    expect(await stockOf(s.m.id, s.depot)).toBe(stockBefore);

    expect((await office.client.post('/system/data-cleanup/run', { selection: sel, planHash: pv.body.planHash })).status).toBe(403);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.post('/system/data-cleanup/preview', { selection: sel })).status).not.toBe(201);

    // guvenlik-24 (24.12.2026 denetimi): toplu temizlik şifre ister; şifresiz ya da yanlış şifreyle hiçbir şey değişmez.
    expect((await owner.post('/system/data-cleanup/run', { selection: sel, planHash: pv.body.planHash, reason: 'Canlıya geçiş' })).status).toBe(422);
    const wrong = await owner.post('/system/data-cleanup/run', { selection: sel, planHash: pv.body.planHash, reason: 'Canlıya geçiş', password: 'yanlis-sifre' });
    expect(wrong.status).toBe(422);
    expect(wrong.body.fields).toEqual({ password: 'errors.wrong_password' });
    expect(await stockOf(s.m.id, s.depot)).toBe(stockBefore);
    expect((await sql(`select count(*)::int as n from audit_log where action = 'data_cleanup.run'`))[0].n).toBe(0);
    const r = await owner.post('/system/data-cleanup/run', { selection: sel, planHash: pv.body.planHash, reason: 'Canlıya geçiş', password: STRONG });
    expect(r.status).toBe(201);
    expect(await balance(s.c.id)).toBe('0.00');
    expect(await stockOf(s.m.id, s.depot)).toBe(stockBefore + 2);
    expect((await owner.get(`/quotes/${q.id}`)).body.deletedAt).toBeTruthy();
    const cust = (await owner.get(`/customers/${s.c.id}`)).body;
    expect(cust.archivedAt).toBeTruthy();
    expect((await sql(`select count(*)::int as n from payment where id = $1 and deleted_at is not null and reversed_at is not null`, [p.body.id]))[0].n).toBe(1);
    expect((await sql(`select count(*)::int as n from audit_log where action = 'data_cleanup.run'`))[0].n).toBe(1);

    // Gerçek cari aynen duruyor.
    expect(await balance(real.c.id)).toBe(realBalance);
    expect((await owner.get(`/quotes/${realParts.q.id}`)).body).toMatchObject({ status: 'CONVERTED', deletedAt: null });
  });
});
