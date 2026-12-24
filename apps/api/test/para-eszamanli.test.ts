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
