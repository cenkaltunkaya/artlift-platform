import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { istanbulDate, periodOf } from '@artlift/shared';
import { createStaff, loginAs, OWNER, resetData, sms, startApp, type Client } from './helpers.js';
import { StaffAccountService } from '../src/staff/staff-account.service.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const TODAY = istanbulDate();
const uuid = () => crypto.randomUUID();
const addMonths = (month: string, n: number) => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};

let app: INestApplication;
let owner: Client;
let tenantId: string;
beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  await resetData();
  sms(app).outbox.length = 0;
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  tenantId = (await sql(`SELECT id FROM tenant WHERE slug = 'artlift'`))[0].id;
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

const notes = async (c: Client, type: string) => (await c.get('/notifications')).body.items.filter((n: { type: string }) => n.type === type);

function expense(c: Client, data: Record<string, unknown>, receipt = true) {
  let req = c.agent
    .post('/api/v1/expenses')
    .set({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' })
    .field('data', JSON.stringify({ spentOn: TODAY, category: 'FUEL', clientId: uuid(), ...data }));
  if (receipt) req = req.attach('photos', PNG, { filename: 'fis.png', contentType: 'image/png' });
  return req;
}

async function central() {
  const list = (await owner.get('/cash-accounts')).body as { id: string; type: string; isDefault: boolean; balance: string }[];
  return list.find((a) => a.isDefault)!;
}

/** Teknisyenin carisi + borç; tahsilat teknisyenin personel kasasına girer. */
async function setup() {
  const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
  const c = (await owner.post('/customers', { name: 'Gençsa Sitesi', phone: '0532 111 00 00' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok', managerName: 'Ceren', managerPhone: '0532 999 88 77' })).body;
  await owner.post('/elevators', { buildingId: b.id, name: 'A Asansör', maintenanceTechnicianId: tech.id });
  const r = await owner.post('/account/entries', { customerId: c.id, direction: 'DEBIT', amount: '20000', vatRate: '0', entryDate: TODAY, description: 'Bakım', reason: 'Test borcu' });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  return { tech, customer: c };
}

async function collect(tech: Client, customerId: string, amount: string) {
  const p = await tech.post('/payments', { clientId: uuid(), customerId, amount, method: 'CASH', payerName: 'Ceren Yılmaz' });
  if (p.status !== 201) throw new Error(JSON.stringify(p.body));
  return p.body;
}

async function fundCentral(customerId: string, amount: string) {
  const r = await owner.post('/payments', { customerId, amount, method: 'CASH', payerName: 'Ceren', cashAccountId: (await central()).id });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
}

describe('Avans', () => {
  it('kabul 12: 6.000 TL avans 3 ayda; merkez kasadan çıkış + personel borcu; sonraki 3 ay 2.000 TL kesinti listesi, işlendikçe borç azalır', async () => {
    const { tech, customer } = await setup();
    await fundCentral(customer.id, '6000');
    const a = await tech.client.post('/advances', { amount: '6000', reason: 'Ev kirası', installments: 3, clientId: uuid() });
    expect(a.status).toBe(201);
    expect(await notes(owner, 'advance.requested')).toHaveLength(1);
    expect((await tech.client.post(`/advances/${a.body.id}/approve`, {})).status).toBe(403);
    const ap = await owner.post(`/advances/${a.body.id}/approve`, {});
    expect(ap.body).toMatchObject({ status: 'APPROVED', amount: '6000.00', installments: 3 });
    expect(ap.body.number).toMatch(/^AVN-\d{4}-0001$/);
    // Personel kasası ödeme kaynağı olamaz.
    const staffCash = ((await owner.get('/cash-accounts')).body as { id: string; type: string }[]).find((x) => x.type === 'STAFF');
    if (staffCash) expect((await owner.post(`/advances/${a.body.id}/pay`, { cashAccountId: staffCash.id })).body.code).toBe('CASH_ACCOUNT_INVALID_TARGET');
    const paid = await owner.post(`/advances/${a.body.id}/pay`, { cashAccountId: (await central()).id });
    expect(paid.status).toBe(201);
    expect(paid.body.status).toBe('PAID');
    expect((await central()).balance).toBe('0.00');
    const mv = await sql(`SELECT amount::text, kind FROM cash_movement WHERE ref_type = 'ADVANCE' AND ref_id = $1`, [a.body.id]);
    expect(mv).toEqual([{ amount: '-6000.00', kind: 'ADVANCE_OUT' }]);
    expect((await tech.client.get('/me/account')).body).toMatchObject({ advanceDebt: '6000.00', balance: '6000.00' });

    const m0 = periodOf(new Date());
    const [m1, m2, m3, m4] = [1, 2, 3, 4].map((n) => addMonths(m0, n)) as [string, string, string, string];
    expect((await owner.get(`/advances/deductions?month=${m0}`)).body.items).toHaveLength(0);
    const due = async (m: string) => (await owner.get(`/advances/deductions?month=${m}`)).body.items as { due: string; installment: string; status: string; outstanding: string }[];
    expect(await due(m1)).toMatchObject([{ due: '2000.00', installment: '2000.00', status: 'PENDING' }]);
    const k1 = await owner.post(`/advances/${a.body.id}/deduct`, { month: m1 });
    expect(k1.status).toBe(201);
    expect((await owner.post(`/advances/${a.body.id}/deduct`, { month: m1 })).body.code).toBe('DEDUCTION_EXISTS');
    expect((await tech.client.get('/me/account')).body.advanceDebt).toBe('4000.00');
    expect(await due(m1)).toMatchObject([{ status: 'DONE', outstanding: '4000.00' }]);

    // Yanlış işaretlenen kesinti ters kaydedilir (satır silinmez); borç geri gelir, ay yeniden işlenebilir.
    const entry = (await owner.get(`/staff-accounts/${tech.id}`)).body.entries.find((e: { kind: string }) => e.kind === 'DEDUCTION');
    expect((await owner.post(`/staff-ledger/${entry.id}/reverse`, {})).status).toBe(422);
    expect((await owner.post(`/staff-ledger/${entry.id}/reverse`, { reason: 'Yanlış tutar' })).status).toBe(201);
    expect((await owner.post(`/staff-ledger/${entry.id}/reverse`, { reason: 'Yanlış tutar' })).body.code).toBe('STAFF_LEDGER_REVERSED');
    expect((await tech.client.get('/me/account')).body.advanceDebt).toBe('6000.00');
    await expect(sql(`UPDATE staff_ledger SET amount = 1 WHERE id = $1`, [entry.id])).rejects.toThrow();
    expect((await owner.post(`/advances/${a.body.id}/deduct`, { month: m1 })).status).toBe(201);

    // Sonraki aylar: her ay 2.000 TL; işlendikçe borç azalır, bitince avans kapanır.
    expect(await due(m2)).toMatchObject([{ due: '2000.00', installment: '2000.00' }]);
    expect((await owner.post(`/advances/${a.body.id}/deduct`, { month: m2 })).status).toBe(201);
    expect((await tech.client.get('/me/account')).body.advanceDebt).toBe('2000.00');
    expect(await due(m3)).toMatchObject([{ due: '2000.00', installment: '2000.00' }]);
    expect((await owner.post(`/advances/${a.body.id}/deduct`, { month: m3 })).status).toBe(201);
    expect((await owner.get(`/advances/${a.body.id}`)).body.status).toBe('CLOSED');
    expect((await tech.client.get('/me/account')).body.advanceDebt).toBe('0.00');
    expect((await owner.post(`/advances/${a.body.id}/deduct`, { month: m4 })).body.code).toBe('ADVANCE_NOT_PAID');

    // Ayın son iş günü hatırlatması bir kez.
    const svc = app.get(StaffAccountService);
    const n1 = await svc.deductionReminder(tenantId);
    expect(await svc.deductionReminder(tenantId)).toBe(0);
    expect(n1).toBeLessThanOrEqual(1);
  });

  it('açık avansı olan personelin yeni talebinde uyarı; başkasının avansı 404', async () => {
    const { tech } = await setup();
    const t2 = await createStaff(app, owner, 'Teknisyen', '0533 333 33 33');
    const a = (await tech.client.post('/advances', { amount: '1000', reason: 'Acil ihtiyaç' })).body;
    const b = await tech.client.post('/advances', { amount: '500', reason: 'İkinci talep' });
    expect(b.body.warnings).toContain('OPEN_ADVANCE');
    expect((await t2.client.get(`/advances/${a.id}`)).status).toBe(404);
    expect((await t2.client.post(`/advances/${a.id}/cancel`)).status).toBe(404);
    expect((await t2.client.get('/advances')).body.items ?? (await t2.client.get('/advances')).body).toHaveLength(0);
    expect((await t2.client.post('/advances', { amount: '100', reason: 'Başkası adına', userId: tech.id })).status).toBe(403);
    expect((await tech.client.post(`/advances/${a.id}/cancel`)).body.status).toBe('CANCELLED');
  });
});

describe('Harcama ve personel kasası', () => {
  it('kabul 13: kasada 3.000 TL, tahsilat parasından 800 TL harcama; red → 3.000 kalır, onay → teslim edilecek 2.200', async () => {
    const { tech, customer } = await setup();
    const p = await collect(tech.client, customer.id, '3000');
    // Fiş yoksa gerekçe zorunlu.
    const noReceipt = await expense(tech.client, { amount: '800', paymentSource: 'COLLECTION_CASH' }, false);
    expect(noReceipt.status).toBe(422);
    expect(noReceipt.body.fields.noReceiptReason).toBe('errors.receipt_or_reason');

    const clientId = uuid();
    const e1 = await expense(tech.client, { amount: '800', paymentSource: 'COLLECTION_CASH', clientId });
    expect(e1.status).toBe(201);
    expect(e1.body.number).toMatch(/^MSR-\d{4}-0001$/);
    // Çevrimdışı tekrar: aynı kayıt.
    expect((await expense(tech.client, { amount: '800', paymentSource: 'COLLECTION_CASH', clientId })).body).toMatchObject({ id: e1.body.id, duplicate: true });
    expect((await owner.post(`/expenses/${e1.body.id}/reject`, { note: 'Fiş okunmuyor' })).body.status).toBe('REJECTED');
    expect(await notes(tech.client, 'expense.rejected')).toHaveLength(1);
    expect((await tech.client.get('/payments/mine')).body.undelivered).toEqual({ count: 1, total: '3000.00' });

    const e2 = (await expense(tech.client, { amount: '800', paymentSource: 'COLLECTION_CASH' })).body;
    expect((await tech.client.post(`/expenses/${e2.id}/approve`, {})).status).toBe(403);
    const ok = await owner.post(`/expenses/${e2.id}/approve`, {});
    expect(ok.body).toMatchObject({ status: 'APPROVED', cashPart: '800.00', ownPart: '0.00' });
    const mine = (await tech.client.get('/payments/mine')).body;
    expect(mine.undelivered).toEqual({ count: 1, total: '2200.00' });
    expect(mine.account.balance).toBe('2200.00');
    expect((await tech.client.get('/me/account')).body).toMatchObject({ staffCash: '2200.00', owedToStaff: '0.00' });
    expect((await owner.post(`/expenses/${e2.id}/approve`, {})).body.code).toBe('EXPENSE_NOT_PENDING');

    // Teslim: kalan 2.200 merkez kasaya geçer; personel kasası sıfırlanır.
    const h = await owner.post('/cash-accounts/handover', { paymentIds: [p.id] });
    expect(h.status).toBe(201);
    expect((await central()).balance).toBe('2200.00');
    expect((await tech.client.get('/payments/mine')).body.account.balance).toBe('0.00');
    // Fiş dosyası: sahibi ve onaylayan görür.
    const fileId = e2.fileIds[0];
    expect((await tech.client.get(`/expenses/${e2.id}/files/${fileId}`)).status).toBe(200);
  });

  it('kabul 14: kasada 500 TL, 800 TL harcama reddedilmez: 500 kasadan, 300 kendi cebinden; ofise uyarı; firma borcunu öder', async () => {
    const { tech, customer } = await setup();
    await collect(tech.client, customer.id, '500');
    const e = (await expense(tech.client, { amount: '800', paymentSource: 'COLLECTION_CASH' })).body;
    expect(e.status).toBe('SUBMITTED');
    const ok = await owner.post(`/expenses/${e.id}/approve`, {});
    expect(ok.body).toMatchObject({ cashPart: '500.00', ownPart: '300.00' });
    const warn = await notes(owner, 'expense.over_cash');
    expect(warn).toHaveLength(1);
    expect(warn[0].data).toMatchObject({ cashPart: '500.00', ownPart: '300.00' });
    const acc = (await tech.client.get('/me/account')).body;
    expect(acc).toMatchObject({ staffCash: '0.00', owedToStaff: '300.00', balance: '-300.00' });
    // Personel kasası eksiye düşmez.
    expect((await tech.client.get('/payments/mine')).body.account.balance).toBe('0.00');

    await fundCentral(customer.id, '1000');
    const r = await owner.post(`/staff-accounts/${tech.id}/reimburse`, { amount: '300', cashAccountId: (await central()).id });
    expect(r.status).toBe(201);
    expect((await tech.client.get('/me/account')).body).toMatchObject({ owedToStaff: '0.00', balance: '0.00' });
    expect((await central()).balance).toBe('700.00');
  });

  it('kabul 15: teknisyen yalnızca kendi harcamasını görür; başkasının harcama/avans/hesap/izin bakiyesi 404', async () => {
    const { tech } = await setup();
    const t2 = await createStaff(app, owner, 'Teknisyen', '0533 333 33 33');
    const e = (await expense(tech.client, { amount: '120', paymentSource: 'OWN', category: 'MEAL' })).body;
    await expense(t2.client, { amount: '50', paymentSource: 'COMPANY_CARD', category: 'TOLL_PARKING' });
    const a = (await tech.client.post('/advances', { amount: '1000', reason: 'Acil ihtiyaç' })).body;
    const list = (await t2.client.get('/expenses')).body;
    const items = (list.items ?? list) as { user: { id: string } }[];
    expect(items).toHaveLength(1);
    expect(items[0]!.user.id).toBe(t2.id);
    expect((await owner.get('/expenses')).body.items ?? (await owner.get('/expenses')).body).toHaveLength(2);
    expect((await t2.client.get(`/expenses/${e.id}`)).status).toBe(404);
    expect((await t2.client.get(`/expenses/${e.id}/files/${e.fileIds[0]}`)).status).toBe(404);
    expect((await t2.client.get(`/advances/${a.id}`)).status).toBe(404);
    expect((await t2.client.get(`/staff-accounts/${tech.id}`)).status).toBe(404);
    expect((await t2.client.get(`/leave/balance/${tech.id}`)).status).toBe(404);
    expect((await t2.client.get(`/attendance/timesheet?userId=${tech.id}&month=${TODAY.slice(0, 7)}`)).status).toBe(404);
    expect((await t2.client.get('/staff-accounts')).status).toBe(403);
    // Teknisyen başkası adına harcama giremez.
    expect((await expense(t2.client, { amount: '10', paymentSource: 'OWN', userId: tech.id })).status).toBe(403);
    // Ayarda olmayan kategori reddedilir.
    expect((await expense(t2.client, { amount: '10', paymentSource: 'OWN', category: 'TATIL' })).status).toBe(422);
    // Kendi cebinden onaylı harcama firmanın personele borcudur.
    await owner.post(`/expenses/${e.id}/approve`, {});
    expect((await tech.client.get('/me/account')).body.owedToStaff).toBe('120.00');
  });

  it('backend-para-17: harcama listesi toplamı süzgece uyan TÜM kayıtlardan; reddedilen ayrı, liste sınırı toplamı kesmez', async () => {
    const { tech } = await setup();
    const t2 = await createStaff(app, owner, 'Teknisyen', '0533 333 33 33');
    const e1 = (await expense(tech.client, { amount: '100', paymentSource: 'COMPANY_CARD' })).body;
    const e2 = (await expense(tech.client, { amount: '40', paymentSource: 'COMPANY_CARD' })).body;
    await expense(tech.client, { amount: '25', paymentSource: 'COMPANY_CARD' });
    await expense(t2.client, { amount: '7', paymentSource: 'COMPANY_CARD' });
    expect((await owner.post(`/expenses/${e1.id}/approve`, {})).status).toBe(201);
    expect((await owner.post(`/expenses/${e2.id}/reject`, { note: 'Fiş okunmuyor' })).status).toBe(201);

    // Sınır 1 olsa da toplamlar dört kaydın tamamından gelir; reddedilen 40 "Toplam"a girmez.
    const all = (await owner.get('/expenses?limit=1')).body;
    expect(all.items).toHaveLength(1);
    expect(all).toMatchObject({ count: 4, hasMore: true, total: '132.00', totals: { approved: '100.00', submitted: '32.00', rejected: '40.00' } });
    // Sayfalama: ikinci sayfa başka kayıt getirir, son sayfada "devamı var" kapanır.
    const p2 = (await owner.get('/expenses?limit=3&offset=3')).body;
    expect(p2.items).toHaveLength(1);
    expect(p2.hasMore).toBe(false);
    const ids = new Set([...(await owner.get('/expenses?limit=3')).body.items, ...p2.items].map((x: { id: string }) => x.id));
    expect(ids.size).toBe(4);
    // Durum süzgeci toplamı da süzer.
    expect((await owner.get('/expenses?status=REJECTED')).body).toMatchObject({ count: 1, total: '0.00', totals: { approved: '0.00', submitted: '0.00', rejected: '40.00' } });
    // Yetki: teknisyenin toplamı yalnız kendi harcamalarından (başkasınınki sayılmaz).
    expect((await t2.client.get('/expenses')).body).toMatchObject({ count: 1, total: '7.00', totals: { approved: '0.00', submitted: '7.00', rejected: '0.00' } });
    expect((await t2.client.get(`/expenses?userId=${tech.id}`)).body.count).toBe(1);
  });
});
