import type { INestApplication } from '@nestjs/common';
import { randomUUID as uuid } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { istanbulDate } from '@artlift/shared';
import { client, createStaff, loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 12 };
const PASS = 'Portal2026x';
const TODAY = istanbulDate();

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

async function setup() {
  const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
  const c = (await owner.post('/customers', { name: 'Gençsa Sitesi', phone: '0532 111 00 00' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok', managerName: 'Ceren', managerPhone: '0532 999 88 77', latitude: HERE.latitude, longitude: HERE.longitude })).body;
  const e = (await owner.post('/elevators', { buildingId: b.id, name: 'A Asansör', maintenanceTechnicianId: tech.id })).body;
  const m = (await owner.post('/materials', { name: 'Kapı kontağı', unit: 'PIECE', salePrice: 150, vatRate: 20, purchasePrice: 100 })).body;
  return { tech, c, b, e, m };
}
type S = Awaited<ReturnType<typeof setup>>;

function quote(s: S, extra: object = {}) {
  return owner.post('/quotes', {
    type: 'REPAIR',
    customerId: s.c.id,
    buildingId: s.b.id,
    title: 'Kapı tamiri',
    lines: [{ name: 'İşçilik', unit: 'HOUR', quantity: '1', unitPrice: '400' }],
    ...extra,
  });
}

async function portalUser(scopeType: 'BUILDING' | 'CUSTOMER', scopeId: string, roleKey: string, phone: string) {
  const inv = await owner.post('/invite-codes', { scopeType, scopeId, roleKey });
  if (inv.status !== 201) throw new Error(JSON.stringify(inv.body));
  const r = await client(app).post('/public/portal/register', { code: inv.body.code, firstName: 'Portal', lastName: roleKey, phone, password: PASS, kvkk: true });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  const list = await owner.get(`/customer-users?q=${phone.replace(/\D/g, '').slice(-7)}`);
  await owner.post(`/portal/approvals/${list.body[0].id}/approve`);
  const c = client(app);
  await c.post('/auth/login', { phone, password: PASS });
  return c;
}

const ids = (body: { items: { id: string }[] } | { id: string }[]) => (Array.isArray(body) ? body : body.items).map((i) => i.id);
const balance = async (customerId: string) => (await owner.get(`/account/customers/${customerId}`)).body.balance as string;

async function centralDepot() {
  const list = (await owner.get('/depots')).body as { id: string; isDefault: boolean }[];
  return list.find((d) => d.isDefault)!.id;
}
async function stockOf(materialId: string, depotId: string) {
  const m = (await owner.get(`/materials/${materialId}`)).body as { balances: { depot: { id: string }; quantity: string }[] };
  return Number(m.balances.find((b) => b.depot.id === depotId)?.quantity ?? 0);
}

describe('Sil: teklif', () => {
  it('bağsız taslak tamamen silinir, geri getirilemez; gönderilmiş teklif iptal edilip gizlenir, geri gelir', async () => {
    const s = await setup();
    const draft = (await quote(s)).body;
    const d = await owner.post(`/quotes/${draft.id}/delete`, {});
    expect(d.status).toBe(201);
    expect(d.body).toMatchObject({ ok: true, hard: true });
    expect((await owner.get(`/quotes/${draft.id}`)).status).toBe(404);
    expect((await sql('select count(*)::int as n from quote where id = $1', [draft.id]))[0].n).toBe(0);

    const q = (await quote(s)).body;
    expect((await owner.post(`/quotes/${q.id}/send`)).status).toBe(201);
    const stats0 = (await owner.get('/quotes/stats')).body;
    // Yetkisiz rol silemez.
    expect((await s.tech.client.post(`/quotes/${q.id}/delete`, {})).status).toBe(403);
    const r = await owner.post(`/quotes/${q.id}/delete`, { reason: 'Yanlış teklif' });
    expect(r.status).toBe(201);
    expect(r.body.hard).toBeFalsy();
    expect(ids((await owner.get('/quotes')).body)).not.toContain(q.id);
    expect(JSON.stringify((await owner.get('/quotes/stats')).body)).not.toBe(JSON.stringify(stats0));
    const det = (await owner.get(`/quotes/${q.id}`)).body;
    expect(det.status).toBe('CANCELLED');
    expect(det.deletedAt).toBeTruthy();
    expect(det.deletedBy).toMatchObject({ firstName: OWNER.firstName });
    expect((await owner.post(`/quotes/${q.id}/delete`, {})).body.code).toBe('RECORD_ALREADY_DELETED');

    const audit = await sql(`select action from audit_log where entity_id = $1 and action = 'quote.delete'`, [q.id]);
    expect(audit).toHaveLength(1);

    const del = (await owner.get('/deleted-records?type=quote')).body;
    expect(del.items).toEqual([expect.objectContaining({ type: 'quote', id: q.id, number: q.number, canRestore: true })]);
    expect((await s.tech.client.get('/deleted-records')).status).toBe(403);

    expect((await s.tech.client.post(`/quotes/${q.id}/restore`)).status).toBe(403);
    expect((await owner.post(`/quotes/${q.id}/restore`)).status).toBe(201);
    const back = (await owner.get(`/quotes/${q.id}`)).body;
    expect(back).toMatchObject({ status: 'CANCELLED', deletedAt: null });
    expect(ids((await owner.get('/quotes')).body)).toContain(q.id);
    expect((await owner.get('/deleted-records?type=quote')).body.items).toHaveLength(0);
    expect((await owner.post(`/quotes/${q.id}/restore`)).body.code).toBe('RECORD_NOT_DELETED');
  });

  it('portal silinen teklifi görmez', async () => {
    const s = await setup();
    const q = (await quote(s)).body;
    await owner.post(`/quotes/${q.id}/send`);
    const portal = await portalUser('BUILDING', s.b.id, 'building_manager', '0532 999 88 77');
    expect((await portal.get(`/portal/quotes/${q.id}`)).status).toBe(200);
    await owner.post(`/quotes/${q.id}/delete`, {});
    expect((await portal.get(`/portal/quotes/${q.id}`)).status).toBe(404);
    const list = (await portal.get('/portal/quotes')).body;
    expect(JSON.stringify(list)).not.toContain(q.id);
  });
});

describe('Sil: arıza', () => {
  it('açık arıza iptal edilip gizlenir; çözülmüş arıza silinemez (409)', async () => {
    const s = await setup();
    const f = (await owner.post('/faults', { elevatorId: s.e.id, description: 'Kapı kapanmıyor' })).body;
    expect((await s.tech.client.post(`/faults/${f.id}/delete`, {})).status).toBe(403);
    expect((await owner.post(`/faults/${f.id}/delete`, { reason: 'Mükerrer' })).status).toBe(201);
    expect(ids((await owner.get('/faults')).body)).not.toContain(f.id);
    const det = (await owner.get(`/faults/${f.id}`)).body;
    expect(det.status).toBe('CANCELLED');
    expect(det.deletedAt).toBeTruthy();
    expect(ids((await owner.get('/faults?tab=all')).body)).not.toContain(f.id);
    expect((await owner.post(`/faults/${f.id}/restore`)).status).toBe(201);
    expect(ids((await owner.get('/faults?tab=all')).body)).toContain(f.id);

    const f2 = (await owner.post('/faults', { elevatorId: s.e.id, description: 'Ses var' })).body;
    await sql(`update fault set status = 'RESOLVED' where id = $1`, [f2.id]);
    expect((await owner.post(`/faults/${f2.id}/delete`, {})).body.code).toBe('RECORD_NOT_DELETABLE');
  });
});

describe('Sil: stok hareketi', () => {
  it('silme stoku geri alır, ters kayıtla birlikte gizlenir; geri getirince ikisi de görünür', async () => {
    const s = await setup();
    const depot = await centralDepot();
    const mv = await owner.post('/stock/movements', { type: 'IN', targetDepotId: depot, supplier: 'Tedarikçi', documentNo: 'F-1', lines: [{ materialId: s.m.id, quantity: 5 }] });
    expect(mv.status).toBe(201);
    expect(await stockOf(s.m.id, depot)).toBe(5);
    expect((await s.tech.client.post(`/stock/movements/${mv.body.id}/delete`, {})).status).toBe(403);
    expect((await owner.post(`/stock/movements/${mv.body.id}/delete`, { reason: 'Yanlış giriş' })).status).toBe(201);
    expect(await stockOf(s.m.id, depot)).toBe(0);
    const list = (await owner.get('/stock/movements')).body;
    expect(list.items).toHaveLength(0);
    const det = (await owner.get(`/stock/movements/${mv.body.id}`)).body;
    expect(det.deletedAt).toBeTruthy();
    const rev = await sql(`select id, deleted_at from stock_movement where reversal_of_id = $1`, [mv.body.id]);
    expect(rev).toHaveLength(1);
    expect(rev[0].deleted_at).not.toBeNull();
    expect((await owner.post(`/stock/movements/${rev[0].id}/delete`, {})).body.code).toBe('RECORD_ALREADY_DELETED');

    expect((await owner.post(`/stock/movements/${mv.body.id}/restore`)).status).toBe(201);
    expect((await owner.get('/stock/movements')).body.items).toHaveLength(2);
    expect(await stockOf(s.m.id, depot)).toBe(0);
  });
});

describe('Sil: cari hareket ve tahsilat', () => {
  it('elle borç silinince bakiye geri alınır; tahsilat silinince ters kaydı ile gizlenir', async () => {
    const s = await setup();
    const e = (await owner.post('/account/entries', { customerId: s.c.id, direction: 'DEBIT', amount: '1000', vatRate: '0', entryDate: TODAY, description: 'Nakliye', reason: 'Test' })).body;
    expect(await balance(s.c.id)).toBe('1000.00');
    const p = await owner.post('/payments', { clientId: uuid(), customerId: s.c.id, amount: '400', method: 'CASH', payerName: 'Ceren' });
    expect(p.status).toBe(201);
    expect(await balance(s.c.id)).toBe('600.00');

    expect((await s.tech.client.post(`/payments/${p.body.id}/delete`, {})).status).toBe(403);
    expect((await owner.post(`/payments/${p.body.id}/delete`, { reason: 'Yanlış tahsilat' })).status).toBe(201);
    expect(await balance(s.c.id)).toBe('1000.00');
    expect(ids((await owner.get(`/payments?customerId=${s.c.id}`)).body)).not.toContain(p.body.id);
    expect((await owner.get(`/payments/${p.body.id}`)).body.deletedAt).toBeTruthy();
    const pe = await sql(`select kind, deleted_at from account_entry where customer_id = $1 and kind in ('PAYMENT','REVERSAL')`, [s.c.id]);
    expect(pe.length).toBeGreaterThanOrEqual(2);
    expect(pe.every((r) => r.deleted_at !== null)).toBe(true);

    const entry = (await sql(`select id from account_entry where customer_id = $1 and kind = 'MANUAL_DEBIT'`, [s.c.id]))[0].id;
    expect((await s.tech.client.post(`/account/entries/${entry}/delete`, {})).status).toBe(403);
    expect((await owner.post(`/account/entries/${entry}/delete`, {})).status).toBe(201);
    expect(await balance(s.c.id)).toBe('0.00');
    const st = (await owner.get(`/account/entries?customerId=${s.c.id}`)).body;
    expect(JSON.stringify(st)).not.toContain(entry);
    void e;

    // Tahsilat kaydı ayrı silinemez; tahsilatın kendisi silinir.
    const p2 = (await owner.post('/payments', { clientId: uuid(), customerId: s.c.id, amount: '50', method: 'CASH', payerName: 'Ceren' })).body;
    const pEntry = (await sql(`select entry_id from payment where id = $1`, [p2.id]))[0].entry_id;
    expect((await owner.post(`/account/entries/${pEntry}/delete`, {})).body.code).toBe('RECORD_NOT_DELETABLE');

    expect((await owner.post(`/payments/${p.body.id}/restore`)).status).toBe(201);
    expect(ids((await owner.get(`/payments?customerId=${s.c.id}`)).body)).toContain(p.body.id);
    expect((await owner.get(`/payments/${p.body.id}`)).body.status).toBe('REVERSED');
  });
});

describe('Sil: avans, masraf, muayene randevusu, iş emri, bakım', () => {
  it('avans: talep iptal edilip gizlenir; onaylanmış avans silinemez', async () => {
    const s = await setup();
    const a = (await s.tech.client.post('/advances', { amount: '1500', reason: 'Kira', clientId: uuid() })).body;
    const other = await createStaff(app, owner, 'Teknisyen', '0533 333 33 33');
    expect([403, 404]).toContain((await other.client.post(`/advances/${a.id}/delete`, {})).status);
    expect((await s.tech.client.post(`/advances/${a.id}/delete`, {})).status).toBe(201);
    expect(ids((await owner.get('/advances')).body)).not.toContain(a.id);
    expect([403, 404]).toContain((await other.client.post(`/advances/${a.id}/restore`)).status);
    expect((await owner.post(`/advances/${a.id}/restore`)).status).toBe(201);
    expect((await owner.get(`/advances/${a.id}`)).body).toMatchObject({ status: 'CANCELLED', deletedAt: null });

    const b = (await s.tech.client.post('/advances', { amount: '500', reason: 'Yol', clientId: uuid() })).body;
    await sql(`update advance set status = 'APPROVED' where id = $1`, [b.id]);
    expect((await owner.post(`/advances/${b.id}/delete`, {})).body.code).toBe('RECORD_NOT_DELETABLE');
  });

  it('masraf: bekleyen masraf reddedilip gizlenir; onaylı masraf silinemez', async () => {
    const s = await setup();
    const send = () =>
      s.tech.client.agent
        .post('/api/v1/expenses')
        .set({ 'x-tenant': s.tech.client.tenant, 'x-requested-with': 'artlift' })
        .field('data', JSON.stringify({ spentOn: TODAY, category: 'FUEL', clientId: uuid(), amount: '300', paymentSource: 'COLLECTION_CASH', description: 'Yakıt' }))
        .attach('photos', PNG, { filename: 'fis.png', contentType: 'image/png' });
    const x = await send();
    expect(x.status).toBe(201);
    expect((await s.tech.client.post(`/expenses/${x.body.id}/delete`, {})).status).toBe(403);
    expect((await owner.post(`/expenses/${x.body.id}/delete`, {})).status).toBe(201);
    expect(ids((await owner.get('/expenses')).body)).not.toContain(x.body.id);
    expect((await owner.get(`/expenses/${x.body.id}`)).body).toMatchObject({ status: 'REJECTED' });
    const y = (await send()).body;
    await sql(`update expense set status = 'APPROVED' where id = $1`, [y.id]);
    expect((await owner.post(`/expenses/${y.id}/delete`, {})).body.code).toBe('RECORD_NOT_DELETABLE');
  });

  it('muayene randevusu: planlı randevu iptal edilip gizlenir', async () => {
    const s = await setup();
    const a = await owner.post('/inspections/appointments', { elevatorId: s.e.id, plannedOn: TODAY });
    expect(a.status).toBe(201);
    expect((await s.tech.client.post(`/inspections/appointments/${a.body.id}/delete`, {})).status).toBe(403);
    expect((await owner.post(`/inspections/appointments/${a.body.id}/delete`, {})).status).toBe(201);
    expect(JSON.stringify((await owner.get('/inspections/appointments')).body)).not.toContain(a.body.id);
    expect((await owner.post(`/inspections/appointments/${a.body.id}/restore`)).status).toBe(201);
    expect(JSON.stringify((await owner.get('/inspections/appointments')).body)).toContain(a.body.id);
  });

  it('iş emri: açık iş emri iptal edilip gizlenir; teslim edilmiş silinemez', async () => {
    const s = await setup();
    const w = await owner.post('/work-orders', { type: 'REVISION', customerId: s.c.id, buildingId: s.b.id, elevatorIds: [s.e.id], title: 'Garanti işi', reason: 'Garanti kapsamında kapı değişimi' });
    expect(w.status).toBe(201);
    expect((await s.tech.client.post(`/work-orders/${w.body.id}/delete`, {})).status).toBe(403);
    expect((await owner.post(`/work-orders/${w.body.id}/delete`, { reason: 'Yanlış' })).status).toBe(201);
    expect(ids((await owner.get('/work-orders')).body)).not.toContain(w.body.id);
    expect((await owner.get(`/work-orders/${w.body.id}`)).body).toMatchObject({ status: 'CANCELLED' });
    expect((await owner.get(`/work-orders/${w.body.id}`)).body.deletedAt).toBeTruthy();

    const w2 = (await owner.post('/work-orders', { type: 'REVISION', customerId: s.c.id, buildingId: s.b.id, elevatorIds: [s.e.id], title: 'İş 2', reason: 'Garanti kapsamında' })).body;
    await sql(`alter table work_order disable trigger user`);
    try {
      await sql(`update work_order set status = 'DELIVERED' where id = $1`, [w2.id]);
    } finally {
      await sql(`alter table work_order enable trigger user`);
    }
    expect((await owner.post(`/work-orders/${w2.id}/delete`, {})).body.code).toBe('RECORD_NOT_DELETABLE');
  });

  it('bakım: planlı bakım gizlenir, yeniden üretilmez; tamamlanmış silinemez', async () => {
    const s = await setup();
    const list = (await owner.get('/maintenance')).body;
    const row = list.items.find((i: { elevator?: { id: string }; elevatorId?: string }) => (i.elevator?.id ?? i.elevatorId) === s.e.id);
    expect(row).toBeTruthy();
    expect((await s.tech.client.post(`/maintenance/${row.id}/restore`)).status).toBe(403);
    expect((await owner.post(`/maintenance/${row.id}/delete`, { reason: 'Bu ay yapılmayacak' })).status).toBe(201);
    expect(ids((await owner.get('/maintenance')).body)).not.toContain(row.id);
    expect((await owner.get('/maintenance')).body.items.filter((i: { elevator?: { id: string }; elevatorId?: string }) => (i.elevator?.id ?? i.elevatorId) === s.e.id)).toHaveLength(0);
    expect((await owner.get(`/maintenance/${row.id}`)).body.deletedAt).toBeTruthy();
    expect((await owner.post(`/maintenance/${row.id}/restore`)).status).toBe(201);
    expect(ids((await owner.get('/maintenance')).body)).toContain(row.id);
    await sql(`update maintenance set status = 'COMPLETED' where id = $1`, [row.id]);
    expect((await owner.post(`/maintenance/${row.id}/delete`, {})).body.code).toBe('RECORD_NOT_DELETABLE');
  });
});

describe('Silinenler listesi', () => {
  it('türler karışık listelenir, sayfalanır, tür süzgeci çalışır', async () => {
    const s = await setup();
    for (let i = 0; i < 3; i++) {
      const f = (await owner.post('/faults', { elevatorId: s.e.id, description: `Arıza ${i}` })).body;
      await owner.post(`/faults/${f.id}/delete`, {});
    }
    const q = (await quote(s)).body;
    await owner.post(`/quotes/${q.id}/send`);
    await owner.post(`/quotes/${q.id}/delete`, {});
    const all = (await owner.get('/deleted-records')).body;
    expect(all.items).toHaveLength(4);
    expect(all.items[0]).toMatchObject({ type: 'quote', id: q.id });
    const p1 = (await owner.get('/deleted-records?type=fault&limit=2')).body;
    expect(p1.items).toHaveLength(2);
    expect(p1.nextCursor).toBeTruthy();
    const p2 = (await owner.get(`/deleted-records?type=fault&limit=2&cursor=${encodeURIComponent(p1.nextCursor)}`)).body;
    expect(p2.items).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();
    expect((await owner.get('/deleted-records?cursor=bozuk')).body.code).toBe('INVALID_CURSOR');
  });
});
