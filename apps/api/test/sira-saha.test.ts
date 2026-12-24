import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_WORK_HOURS } from '@artlift/shared';
import { PartRequestService } from '../src/faults/part-request.service.js';
import { createStaff, loginAs, OWNER, resetData, sentSms, sms, startApp, type Client } from './helpers.js';

/**
 * Denetim 24.12.2026, saha grubu (backend-saha-08 … -21): arıza, bakım, nöbet, görev, duyuru ve müşteri mesajı
 * düzeltmeleri. Mesai saatleri testte açıkça ayarlanır: sonuç Türkiye saatine bağlı değildir.
 */
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };
const ALWAYS_OPEN = { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map(() => ({ open: true, start: '00:00', end: '23:59' })) };
const ALWAYS_CLOSED = { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map((d) => ({ ...d, open: false })) };
const MIN = 60_000;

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

async function sql(text: string, params: unknown[] = []) {
  const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await db.connect();
  try {
    return (await db.query(text, params)).rows;
  } finally {
    await db.end();
  }
}

async function setup(hours = ALWAYS_OPEN) {
  await owner.put('/settings/work-hours', hours);
  const t1 = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
  const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
  const c = (await owner.post('/customers', { name: 'Gençsa Sitesi' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'B Blok', managerName: 'Ceren', managerPhone: '0532 999 88 77', latitude: HERE.latitude, longitude: HERE.longitude })).body;
  const e = (await owner.post('/elevators', { buildingId: b.id, name: 'B Blok Asansör' })).body;
  const e2 = (await owner.post('/elevators', { buildingId: b.id, name: 'B Blok Yük' })).body;
  return { t1, t2, office, c, b, e, e2 };
}
type S = Awaited<ReturnType<typeof setup>>;

const notes = async (c: Client, type: string) =>
  ((await c.get('/notifications')).body.items as { type: string; urgent: boolean; data: Record<string, unknown> }[]).filter((n) => n.type === type);
const smsTo = async (phone: string, re: RegExp) => (await sentSms(app)).filter((m) => m.phone === phone && re.test(m.text));
const arrive = (c: Client, code: string, extra: object = {}) => c.post('/faults/arrive', { code, method: 'QR', location: HERE, ...extra });

function requestParts(c: Client, faultId: string, lines: object[]) {
  return c.agent
    .post(`/api/v1/faults/${faultId}/part-requests`)
    .set({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' })
    .field('data', JSON.stringify({ clientId: randomUUID(), lines }));
}

/** Arıza açılır, teknisyene atanır, teknisyen sahaya varır. */
async function onSite(s: S, tech = s.t1, elevator = s.e) {
  const f = (await owner.post('/faults', { elevatorId: elevator.id, description: 'Kapı kapanmıyor', assigneeId: tech.id })).body;
  expect((await arrive(tech.client, elevator.code, { faultId: f.id })).status).toBe(201);
  return f as { id: string; number: string };
}

describe('backend-saha-08: ofisten kapatılan arızanın açık parça talepleri', () => {
  const RESOLVE = { runState: 'WORKING', cause: 'ORDINARY', note: 'Telefonda çözüldü' };

  it('açık parça talebi varken ofis kapatamaz; "iptal et" seçilince talepler ve teklifleri iptal olur, şerit ve uyarı susar', async () => {
    const s = await setup();
    const f = await onSite(s);
    const r1 = (await requestParts(s.t1.client, f.id, [{ name: 'Kapı dedektörü', quantity: 1 }])).body;
    const r2 = (await requestParts(s.t1.client, f.id, [{ name: 'Fan rölesi', quantity: 1 }])).body;
    const q2 = (await owner.post(`/fault-part-requests/${r2.id}/quote`)).body;
    expect((await owner.get('/fault-part-requests/strip')).body.count).toBe(2);

    // Sessizce kapanmaz: sunucu kaç talep olduğunu söyler, arıza açık kalır.
    const blocked = await owner.post(`/faults/${f.id}/office-resolve`, RESOLVE);
    expect(blocked.status).toBe(409);
    expect(blocked.body).toMatchObject({ code: 'FAULT_HAS_OPEN_PART_REQUESTS', meta: { count: 2 } });
    expect((await owner.get(`/faults/${f.id}`)).body.status).toBe('IN_PROGRESS');

    const ok = await owner.post(`/faults/${f.id}/office-resolve`, { ...RESOLVE, openPartRequests: 'CANCEL' });
    expect(ok.status).toBe(201);
    const after = (await owner.get(`/faults/${f.id}`)).body;
    expect(after).toMatchObject({ status: 'RESOLVED', awaitingParts: false });
    expect((await owner.get(`/fault-part-requests/${r1.id}`)).body).toMatchObject({ status: 'CANCELLED', cancelReason: 'FAULT_OFFICE_RESOLVED' });
    expect((await owner.get(`/quotes/${q2.id}`)).body.status).toBe('CANCELLED');
    expect((await owner.get('/fault-part-requests/strip')).body.count).toBe(0);
    // "15 dakikadır fiyatlanmadı" taraması kapalı arızanın talebi için uyarı üretmez.
    expect((await app.get(PartRequestService).scan(new Date(Date.now() + 60 * MIN))).escalated).toBe(0);
    const audit = await sql(`SELECT after FROM audit_log WHERE action = 'fault.office_resolve'`);
    expect(audit[0].after).toMatchObject({ partRequestsCancelled: 2 });
  });

  it('açık parça talebi yoksa eskisi gibi tek adımda kapanır; arıza yönetme yetkisi olmayan kapatamaz', async () => {
    const s = await setup();
    const f = await onSite(s);
    expect((await s.t1.client.post(`/faults/${f.id}/office-resolve`, { ...RESOLVE, openPartRequests: 'CANCEL' })).status).toBe(403);
    expect((await owner.post(`/faults/${f.id}/office-resolve`, RESOLVE)).status).toBe(201);
  });
});
