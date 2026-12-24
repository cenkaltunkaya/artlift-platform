import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createStaff, loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';

/**
 * Denetim 24.12.2026 — "aynı düğmeye aynı anda iki kez basma" senaryoları (backend-para-10, -19, -23):
 * eşzamanlı istekler para hareketini iki kez yazmamalı.
 */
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

type Cash = { id: string; type: string; isDefault: boolean; balance: string };
const cash = async () => (await owner.get('/cash-accounts')).body as Cash[];

async function fieldPayment(amount = '300') {
  const tech = await createStaff(app, owner, 'Teknisyen', '+905330000001');
  const c = (await owner.post('/customers', { name: 'Teslim Sitesi' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok' })).body;
  await owner.post('/elevators', { buildingId: b.id, name: 'As 1', maintenanceTechnicianId: tech.id });
  const p = await tech.client.post('/payments', { customerId: c.id, amount, method: 'CASH', payerName: 'Ödeyen' });
  expect(p.status).toBe(201);
  return { tech, c, p: p.body as { id: string } };
}

describe('"Teslim aldım" eşzamanlı (backend-para-10)', () => {
  it('aynı tahsilat için 4 eşzamanlı teslim alma: yalnız biri işler, para merkez kasaya bir kez geçer', async () => {
    const { p } = await fieldPayment('300');
    const rs = await Promise.all([1, 2, 3, 4].map(() => owner.post('/cash-accounts/handover', { paymentIds: [p.id] })));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    const rest = rs.filter((r) => r.status !== 201);
    expect(rest).toHaveLength(3);
    for (const r of rest) expect(r.body.code).toBe('PAYMENT_ALREADY_HANDED_OVER');
    const after = await cash();
    expect(after.find((a) => a.isDefault)!.balance).toBe('300.00');
    expect(after.find((a) => a.type === 'STAFF')!.balance).toBe('0.00');
  });

  it('iki tahsilat ters sırayla aynı anda teslim alınırsa kilitlenme olmaz, her biri bir kez geçer', async () => {
    const { tech, c, p } = await fieldPayment('300');
    const p2 = (await tech.client.post('/payments', { customerId: c.id, amount: '200', method: 'CASH', payerName: 'Ödeyen' })).body as { id: string };
    const rs = await Promise.all([owner.post('/cash-accounts/handover', { paymentIds: [p.id, p2.id] }), owner.post('/cash-accounts/handover', { paymentIds: [p2.id, p.id] })]);
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
    const after = await cash();
    expect(after.find((a) => a.isDefault)!.balance).toBe('500.00');
    expect(after.find((a) => a.type === 'STAFF')!.balance).toBe('0.00');
  });
});

/**
 * backend-para-23: "aynı düğmeye aynı anda iki kez basma" için kalıcı testler. Diğer dört senaryonun kalıcı testleri:
 * yıl döndükten sonra yenileme teklifi → yenileme-donemi.test.ts; ters kayıttan sonra yeniden faturalama →
 * quote-deliver.test.ts ve account.test.ts (charge-remaining); ödeme sayfasından geri dönülmemesi →
 * online-odeme-sorgu.test.ts; sözleşmesi biten asansöre bakım → bakim-borc-zinciri.test.ts.
 */
describe('Aynı düğmeye aynı anda birden çok kez basma (backend-para-23)', () => {
  const customerBalance = async (id: string) => (await owner.get(`/account/customers/${id}`)).body.balance as string;

  it('aynı çevrimdışı kimlikle (clientId) 3 eşzamanlı tahsilat: tek tahsilat yazılır', async () => {
    const c = (await owner.post('/customers', { name: 'Çift Tık Sitesi' })).body;
    const body = { clientId: crypto.randomUUID(), customerId: c.id, amount: '250', method: 'CASH', payerName: 'Ödeyen' };
    const rs = await Promise.all([1, 2, 3].map(() => owner.post('/payments', body)));
    for (const r of rs) expect([200, 201]).toContain(r.status);
    expect(new Set(rs.map((r) => r.body.id)).size).toBe(1);
    expect(await customerBalance(c.id)).toBe('-250.00');
    expect((await cash()).find((a) => a.isDefault)!.balance).toBe('250.00');
  });

  it('tahsilat ters kaydı 3 kez aynı anda: bir kez geri alınır, kasa ve cari bir kez düzelir', async () => {
    const c = (await owner.post('/customers', { name: 'Ters Kayıt Sitesi' })).body;
    const p = await owner.post('/payments', { customerId: c.id, amount: '400', method: 'CASH', payerName: 'Ödeyen' });
    expect(p.status).toBe(201);
    const rs = await Promise.all([1, 2, 3].map(() => owner.post(`/payments/${p.body.id}/reverse`, { reason: 'Yanlış cari' })));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await customerBalance(c.id)).toBe('0.00');
    expect((await cash()).find((a) => a.isDefault)!.balance).toBe('0.00');
  });

  it('borç ters kaydı 3 kez aynı anda: tek ters kayıt', async () => {
    const c = (await owner.post('/customers', { name: 'Borç Ters Sitesi' })).body;
    const d = await owner.post('/account/entries', { customerId: c.id, direction: 'DEBIT', amount: '1000', vatRate: '0', description: 'Elle borç', reason: 'Eşzamanlı test' });
    expect(d.status).toBe(201);
    const rs = await Promise.all([1, 2, 3].map(() => owner.post(`/account/entries/${d.body.id}/reverse`, { reason: 'Yanlış cari' })));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await customerBalance(c.id)).toBe('0.00');
  });

  it('parça teklifi 3 kez aynı anda "Teslim edildi": stok bir kez düşer, borç bir kez yazılır', async () => {
    const c = (await owner.post('/customers', { name: 'Parça Sitesi' })).body;
    const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok' })).body;
    const m = (await owner.post('/materials', { name: 'Kapı kontağı', unit: 'PIECE', salePrice: 150, vatRate: 20, purchasePrice: 100 })).body;
    const depot = ((await owner.get('/depots')).body as { id: string; isDefault: boolean }[]).find((x) => x.isDefault)!.id;
    expect((await owner.post('/stock/movements', { type: 'IN', targetDepotId: depot, lines: [{ materialId: m.id, quantity: 5 }] })).status).toBe(201);
    const q = (await owner.post('/quotes', { type: 'PARTS', customerId: c.id, buildingId: b.id, title: 'Parça', lines: [{ materialId: m.id, quantity: 2, unitPrice: '150', vatRate: '20' }] })).body;
    await owner.post(`/quotes/${q.id}/send`);
    expect((await owner.post(`/quotes/${q.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' })).status).toBe(201);
    const version = (await owner.get(`/quotes/${q.id}`)).body.version as number;
    const rs = await Promise.all([1, 2, 3].map(() => owner.post(`/quotes/${q.id}/deliver`, { depotId: depot, version })));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    for (const r of rs.filter((x) => x.status !== 201)) expect(r.status).toBe(409);
    const left = ((await owner.get(`/materials/${m.id}`)).body.balances as { depot: { id: string }; quantity: number }[]).find((x) => x.depot.id === depot)!.quantity;
    expect(left).toBe(3);
    expect(await customerBalance(c.id)).toBe('360.00');
  });
});
