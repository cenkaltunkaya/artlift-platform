import type { INestApplication } from '@nestjs/common';
import { localParts } from '@artlift/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createStaff, loginAs, OWNER, resetData, sentSms, startApp, type Client } from './helpers.js';

/** Arızadan müşteriye elle SMS (20.12.2026): alıcı seçimi, firma adı, carinin SMS ayarı, sessiz saat, yetki. */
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

async function world(smsEnabled = true) {
  const c = (await owner.post('/customers', { name: 'TEST SMS Sitesi', phone: '0532 700 00 01', smsEnabled })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'SMS Blok', managerName: 'Yönetici Bey', managerPhone: '0532 700 00 02' })).body;
  const e = (await owner.post('/elevators', { buildingId: b.id, name: 'Yolcu' })).body;
  const f = (await owner.post('/faults', { elevatorId: e.id, description: 'Kapı', reporterName: 'Sakin', reporterPhone: '0532 700 00 03' })).body;
  return { c, b, f };
}
const hh = (m: number) => `${String(Math.floor((((m % 1440) + 1440) % 1440) / 60)).padStart(2, '0')}:${String((((m % 1440) + 1440) % 1440) % 60).padStart(2, '0')}`;

describe('arızadan müşteriye SMS', () => {
  it('seçilen kişiye firma adıyla gider, arızanın mesajlarında görünür; numarasız alıcı reddedilir', async () => {
    const { f } = await world();
    await sentSms(app);
    const r = await owner.post(`/faults/${f.id}/sms`, { target: 'REPORTER', text: 'Ekibimiz yolda.' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: 'QUEUED', to: '+905327000003' });
    const out = await sentSms(app);
    expect(out).toContainEqual({ phone: '+905327000003', text: 'Artlift Asansör: Ekibimiz yolda.' });
    const other = await owner.post(`/faults/${f.id}/sms`, { target: 'OTHER', phone: '0544 111 22 33', text: 'Merhaba' });
    expect(other.body.to).toBe('+905441112233');
    expect((await owner.post(`/faults/${f.id}/sms`, { target: 'OTHER', text: 'Numarasız' })).status).toBe(422);
    expect((await owner.post(`/faults/${f.id}/sms`, { target: 'MANAGER', text: 'x'.repeat(301) })).status).toBe(422);
    const list = await owner.get(`/messages?refType=fault&refId=${f.id}`);
    expect(list.body.items.filter((m: { kind: string }) => m.kind === 'FAULT_MANUAL')).toHaveLength(2);

    const c2 = (await owner.post('/customers', { name: 'TEST Numarasız' })).body;
    const b2 = (await owner.post('/buildings', { customerId: c2.id, name: 'Numarasız Blok' })).body;
    const e2 = (await owner.post('/elevators', { buildingId: b2.id, name: 'Yolcu' })).body;
    const f2 = (await owner.post('/faults', { elevatorId: e2.id, description: 'Işık' })).body;
    const bad = await owner.post(`/faults/${f2.id}/sms`, { target: 'MANAGER', text: 'Merhaba' });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('FAULT_SMS_NO_PHONE');
  });

  it('carinin SMS ayarı kapalıysa atlanır; sessiz saatte bekler, "hemen gönder" beklemez', async () => {
    const off = await world(false);
    const skipped = await owner.post(`/faults/${off.f.id}/sms`, { target: 'MANAGER', text: 'Bilgi' });
    expect(skipped.body).toMatchObject({ status: 'SKIPPED', skipReason: 'CUSTOMER_SMS_OFF' });

    const cur = (await owner.get('/settings/messaging')).body;
    const m = localParts(new Date()).minutes;
    await owner.put('/settings/messaging', { ...cur, quietHours: { enabled: true, start: hh(m - 30), end: hh(m + 60) } });
    const c = (await owner.post('/customers', { name: 'TEST Gece', phone: '0532 700 00 09' })).body;
    const b = (await owner.post('/buildings', { customerId: c.id, name: 'Gece Blok', managerPhone: '0532 700 00 08' })).body;
    const e = (await owner.post('/elevators', { buildingId: b.id, name: 'Yolcu' })).body;
    const f = (await owner.post('/faults', { elevatorId: e.id, description: 'Gece' })).body;
    const wait = await owner.post(`/faults/${f.id}/sms`, { target: 'MANAGER', text: 'Sabah gelir' });
    expect(new Date(wait.body.notBefore).getTime()).toBeGreaterThan(Date.now() + 30 * 60_000);
    const now = await owner.post(`/faults/${f.id}/sms`, { target: 'MANAGER', text: 'Hemen', now: true });
    expect(new Date(now.body.notBefore).getTime()).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it('yetki: ofis gönderir; teknisyen gönderemez', async () => {
    const { f } = await world();
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    expect((await office.client.post(`/faults/${f.id}/sms`, { target: 'MANAGER', text: 'Ofisten' })).status).toBe(201);
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 333 33 33');
    expect((await tech.client.post(`/faults/${f.id}/sms`, { target: 'MANAGER', text: 'Teknisyen' })).status).toBe(403);
  });
});
