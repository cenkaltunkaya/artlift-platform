import type { INestApplication } from '@nestjs/common';
import { istanbulDate } from '@artlift/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createStaff, loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';

/** Ofis gün sonu özeti (20.12.2026): bugün açılan/kapanan arızalar, tahsilat; bölümler yetkiye göre. */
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

describe('gün sonu özeti', () => {
  it('bugünün arızaları, açık arızalar ve tahsilat; geçmiş gün boş; gelecek gün bugüne döner', async () => {
    const c = (await owner.post('/customers', { name: 'TEST Gün Sitesi' })).body;
    const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok' })).body;
    const e = (await owner.post('/elevators', { buildingId: b.id, name: 'Yolcu' })).body;
    const f1 = await owner.post('/faults', { elevatorId: e.id, description: 'Kapı kapanmıyor' });
    expect(f1.status).toBe(201);
    await owner.post('/faults', { elevatorId: e.id, description: 'Kabin sarsıyor', trapped: true });
    expect((await owner.post('/payments', { customerId: c.id, amount: '250', method: 'CASH', payerName: 'Ceren' })).status).toBe(201);

    const res = await owner.get('/reports/day-summary');
    expect(res.status).toBe(200);
    expect(res.body.date).toBe(istanbulDate());
    expect(res.body.today).toBe(true);
    expect(res.body.faults).toMatchObject({ opened: 2, openedTrapped: 1, resolved: 0, openNow: 2, openTrapped: 1, unassigned: 2 });
    expect(res.body.faults.list).toHaveLength(2);
    expect(res.body.faults.list[0]).toMatchObject({ number: f1.body.number, buildingName: 'A Blok' });
    expect(res.body.payments).toMatchObject({ count: 1, total: '250.00', byMethod: { CASH: { count: 1, total: '250.00' } } });
    expect(res.body.maintenance).not.toBeNull();
    expect(res.body.quotes).toMatchObject({ sent: 0, approved: 0 });
    expect(res.body.calls).toMatchObject({ logged: 0, callbackOpen: 0, callbackDone: 0 });
    const n1 = (await owner.post('/calls', { callerName: 'Ayşe', callerPhone: '0544 000 00 01', note: 'Teklif istiyor', topic: 'QUOTE', callback: true })).body;
    await owner.post('/calls', { callerName: 'Ali', callerPhone: '0544 000 00 02', note: 'Geri arasın', topic: 'OTHER', callback: true });
    await owner.post('/calls', { callerName: 'Can', note: 'Bilgi verildi', topic: 'OTHER' });
    expect((await owner.post(`/calls/${n1.id}/done`, {})).status).toBeLessThan(300);
    expect((await owner.get('/reports/day-summary')).body.calls).toEqual({ logged: 3, callbackOpen: 1, callbackDone: 1 });

    const past = await owner.get('/reports/day-summary?date=2026-01-05');
    expect(past.body).toMatchObject({ date: '2026-01-05', today: false });
    expect(past.body.faults).toMatchObject({ opened: 0, openNow: 2 });
    expect(past.body.payments.count).toBe(0);
    expect(past.body.calls).toMatchObject({ logged: 0, callbackOpen: 1, callbackDone: 0 });
    expect((await owner.get('/reports/day-summary?date=2999-01-01')).body.date).toBe(istanbulDate());
    expect((await owner.get('/reports/day-summary?date=yarin')).status).toBe(422);
  });

  it('yetki: teknisyen göremez; depo yalnız stok bölümünü görür', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 333 33 33');
    expect((await tech.client.get('/reports/day-summary')).status).toBe(403);
    const wh = await createStaff(app, owner, 'Depo / Satın alma', '0533 555 55 55');
    const r = await wh.client.get('/reports/day-summary');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ faults: null, maintenance: null, quotes: null, payments: null, calls: null });
    expect(r.body.stock).toMatchObject({ movements: 0 });
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const o = (await office.client.get('/reports/day-summary')).body;
    expect(o.faults).not.toBeNull();
    expect(o.payments).not.toBeNull();
    expect(o.calls).not.toBeNull();
  });
});
