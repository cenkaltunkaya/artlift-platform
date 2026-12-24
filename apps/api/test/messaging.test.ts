import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CHECKLIST, DEFAULT_WORK_HOURS, localParts } from '@artlift/shared';
import { FaultService } from '../src/faults/fault.service.js';
import { ManagerNotifyService } from '../src/field/manager-notify.service.js';
import { PrismaService } from '../src/db/prisma.service.js';
import { enqueue, notifyUsers } from '../src/messaging/outbox.js';
import { client, createStaff, emails, flush, loginAs, OTHER_OWNER, OWNER, pushes, resetData, sms, startApp, STRONG, type Client } from './helpers.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };
const ALWAYS_OPEN = { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map(() => ({ open: true, start: '00:00', end: '23:59' })) };
const ALWAYS_CLOSED = { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map((d) => ({ ...d, open: false })) };
const ALL_OK = Object.fromEntries(DEFAULT_CHECKLIST.flatMap((g) => g.items.map((i) => [i.id, 'OK'])));
const PASS = 'Portal2026x';
const MANAGER = '+905329998877';
const RESIDENT = '+905327000001';
const SECRET = process.env.EMAIL_WEBHOOK_SECRET!;
const MIN = 60_000;

let app: INestApplication;
let owner: Client;
let tenantId: string;

async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await c.connect();
  try {
    return (await c.query(text, params)).rows as T[];
  } finally {
    await c.end();
  }
}

beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  await resetData();
  sms(app).outbox.length = 0;
  sms(app).failNext.length = 0;
  emails(app).outbox.length = 0;
  emails(app).failNext.length = 0;
  emails(app).configured = true;
  pushes(app).outbox.length = 0;
  pushes(app).failNext.length = 0;
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  tenantId = (await sql<{ id: string }>(`SELECT id FROM tenant WHERE slug = 'artlift'`))[0]!.id;
});
afterAll(async () => {
  await app.close();
});

async function setup(hours = ALWAYS_OPEN) {
  await owner.put('/settings/work-hours', hours);
  const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  const tech2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
  const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
  const c = (await owner.post('/customers', { name: 'Gençsa Sitesi', email: 'cari@example.com' })).body;
  const b = (
    await owner.post('/buildings', {
      customerId: c.id,
      name: 'B Blok',
      managerName: 'Ceren',
      managerPhone: '0532 999 88 77',
      managerEmail: 'Yonetici@Example.com',
      latitude: HERE.latitude,
      longitude: HERE.longitude,
    })
  ).body;
  expect(b.managerEmail).toBe('yonetici@example.com');
  const e = (await owner.post('/elevators', { buildingId: b.id, name: 'B Blok Asansör' })).body;
  await owner.patch(`/elevators/${e.id}`, { version: e.version, maintenanceTechnicianId: tech.id });
  return { tech, tech2, office, customer: c, building: b, elevator: e };
}

async function maintenance(tech: Client, code: string, signed: boolean) {
  const start = await tech.post('/maintenance/start', { code, method: 'QR', location: HERE });
  expect(start.status).toBe(201);
  let req = tech.agent
    .post(`/api/v1/maintenance/${start.body.id}/complete`)
    .set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' })
    .field('data', JSON.stringify({ completedAt: new Date().toISOString(), answers: ALL_OK, managerInformed: true, ...(signed ? { signerName: 'Ceren Yönetici' } : { signatureMissingReason: 'Yönetici yoktu' }) }));
  if (signed) req = req.attach('signature', PNG, { filename: 'imza.png', contentType: 'image/png' });
  const done = await req;
  expect(done.status).toBe(201);
  return start.body.id as string;
}

async function resident(e: { code: string }, phone = '0532 700 00 01', email?: string) {
  const r = await client(app).post('/public/portal/register', { firstName: 'Ayşe', lastName: 'Sakin', password: PASS, kvkk: true, code: e.code, phone, roleKey: 'resident', ...(email ? { email } : {}) });
  expect(r.status).toBe(201);
  const list = await owner.get(`/customer-users?q=${encodeURIComponent(phone.replace(/\D/g, '').slice(-7))}`);
  const id = list.body[0].id as string;
  return id;
}

async function approvedResident(e: { code: string }, phone = '0532 700 00 01', email?: string) {
  const id = await resident(e, phone, email);
  expect((await owner.post(`/portal/approvals/${id}/approve`)).status).toBe(201);
  const c = client(app);
  expect((await c.post('/auth/login', { phone, password: PASS })).status).toBe(200);
  return { id, client: c };
}

const subscribe = (c: Client, n: string) => c.post('/me/push/subscriptions', { endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, keys: { p256dh: 'BPublicKeyForTests000000000', auth: 'authsecret000' } });
const messages = async (q = '') => (await owner.get(`/messages${q}`)).body.items as Record<string, unknown>[];

describe('Aşama 11: giden kutusu ve SMS', () => {
  it('kabul 4: Verimor geçici olarak cevap vermezse bakım kaydı bozulmaz; mesaj sırada kalır, 4. denemede "Hata" olur', async () => {
    const { tech, elevator } = await setup();
    sms(app).failNext.push('transient', 'transient', 'transient', 'transient');
    const id = await maintenance(tech.client, elevator.code, false);
    expect((await owner.get(`/maintenance/${id}`)).body.status).toBe('COMPLETED');

    const now = Date.now();
    const find = async () => (await messages(`?refId=${id}&channel=SMS`))[0]!;
    // İstek SMS'i beklemedi: mesaj sırada.
    expect(await find()).toMatchObject({ kind: 'MAINTENANCE_UNSIGNED', status: 'QUEUED', attempts: 0, to: MANAGER });
    await flush(app, new Date(now));
    expect(await find()).toMatchObject({ status: 'QUEUED', attempts: 1 });
    await flush(app, new Date(now + 30_000)); // bekleme süresi dolmadan tekrar denenmez
    expect((await find()).attempts).toBe(1);
    await flush(app, new Date(now + 2 * MIN));
    await flush(app, new Date(now + 8 * MIN));
    expect(await find()).toMatchObject({ status: 'QUEUED', attempts: 3 });
    await flush(app, new Date(now + 40 * MIN));
    const failed = await find();
    expect(failed).toMatchObject({ status: 'FAILED', attempts: 4 });
    expect(sms(app).outbox).toHaveLength(0);
    expect((await owner.get('/messages?status=FAILED')).body.items.map((m: { id: string }) => m.id)).toContain(failed.id);

    // Elle yeniden gönder: ikinci basış uyarı verir; onayla gönderilir.
    const office = await loginAs(app, '+905334444444', 'YeniSifre456');
    const again = await office.post(`/messages/${failed.id}/resend`, {});
    expect(again.status).toBe(201);
    const twice = await office.post(`/messages/${failed.id}/resend`, {});
    expect(twice.status).toBe(409);
    expect(twice.body.code).toBe('MESSAGE_RECENTLY_SENT');
    expect((await office.post(`/messages/${failed.id}/resend`, { confirm: true })).status).toBe(201);
    await flush(app);
    expect(sms(app).outbox.filter((m) => m.phone === MANAGER && /bakımı/.test(m.text))).toHaveLength(2);
    expect((await owner.get(`/messages/${again.body.id}`)).body).toMatchObject({ status: 'SENT', resendOfId: failed.id });
    // Teknisyen yeniden gönderemez.
    expect((await tech.client.post(`/messages/${failed.id}/resend`, { confirm: true })).status).toBe(403);
  });

  it('geçici hatadan sonra tekrar denemede gider; kalıcı hata (numara hatalı) tekrar denenmez', async () => {
    const { tech, elevator } = await setup();
    sms(app).failNext.push('transient');
    const id = await maintenance(tech.client, elevator.code, false);
    const now = Date.now();
    await flush(app, new Date(now));
    await flush(app, new Date(now + 2 * MIN));
    expect((await messages(`?refId=${id}&channel=SMS`))[0]).toMatchObject({ status: 'SENT', attempts: 2 });
    expect(sms(app).outbox.filter((m) => m.phone === MANAGER)).toHaveLength(1);

    // Kalıcı hata: arıza formu SMS'i ilk denemede "Hata".
    const f = await owner.post('/faults', { elevatorId: elevator.id, description: 'Kapı' });
    await flush(app); // ofisin açtığı arızada yöneticiye "arızanız alındı" SMS'i (18.12.2026) önce gider
    sms(app).failNext.push('permanent');
    await tech.client.post('/faults/arrive', { code: elevator.code, method: 'QR', location: HERE, faultId: f.body.id });
    await tech.client.agent
      .post(`/api/v1/faults/${f.body.id}/complete`)
      .set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' })
      .field('data', JSON.stringify({ completedAt: new Date().toISOString(), runState: 'WORKING', cause: 'ORDINARY', managerInformed: true }));
    await flush(app);
    expect((await messages(`?refId=${f.body.id}&channel=SMS`))[0]).toMatchObject({ kind: 'FAULT_UNSIGNED', status: 'FAILED', attempts: 1 });
  });

  it('kabul 7: sessiz saatte müşteri SMS\'i bekletilir ve saat bitince gider; "ekip yolda" (acil) hemen gider', async () => {
    const { tech, elevator } = await setup();
    const m = localParts(new Date()).minutes;
    const hhmm = (x: number) => `${String(Math.floor((((x % 1440) + 1440) % 1440) / 60)).padStart(2, '0')}:${String((((x % 1440) + 1440) % 1440) % 60).padStart(2, '0')}`;
    const cur = (await owner.get('/settings/messaging')).body;
    expect((await owner.put('/settings/messaging', { ...cur, quietHours: { enabled: true, start: hhmm(m - 60), end: hhmm(m + 60) } })).status).toBe(200);

    const id = await maintenance(tech.client, elevator.code, false);
    const held = (await messages(`?refId=${id}&channel=SMS`))[0]!;
    expect(held).toMatchObject({ status: 'QUEUED', holdReason: 'QUIET_HOURS' });
    const notBefore = new Date(held.notBefore as string).getTime();
    expect(notBefore - Date.now()).toBeGreaterThan(55 * MIN);
    expect(notBefore - Date.now()).toBeLessThan(61 * MIN);

    // Aynı saatte mahsur kalma "ekip yolda": hemen.
    const f = await owner.post('/faults', { elevatorId: elevator.id, description: 'Kabinde kişi var', trapped: true });
    await tech.client.post(`/faults/${f.body.id}/claim`);
    await flush(app);
    expect(sms(app).outbox.filter((x) => x.phone === MANAGER).map((x) => x.text).join('\n')).toMatch(/yola çıktı/);
    expect(sms(app).outbox.some((x) => /bakımı/.test(x.text))).toBe(false);
    // Sessiz saat bitince (sabah ilk gönderim) gider.
    await flush(app, new Date(notBefore + 1000));
    expect(sms(app).outbox.some((x) => x.phone === MANAGER && /bakımı/.test(x.text))).toBe(true);
  });

  it('şifre kodu SMS\'i 5 dakikadan sonra gönderilmez; acil SMS gidemezse yetkiliye zil uyarısı', async () => {
    const { office } = await setup(ALWAYS_CLOSED);
    await client(app).post('/auth/password-reset/request', { phone: OWNER.phone });
    await flush(app, new Date(Date.now() + 6 * MIN));
    expect(sms(app).outbox).toHaveLength(0);
    expect((await messages('?kind=PASSWORD_RESET'))[0]).toMatchObject({ status: 'CANCELLED', skipReason: 'EXPIRED' });

    const cfg = (await owner.get('/settings/faults')).body;
    await owner.put('/settings/faults', { ...cfg, alertUserIds: [office.id] });
    const c = (await owner.post('/customers', { name: 'Gece Sitesi' })).body;
    const b = (await owner.post('/buildings', { customerId: c.id, name: 'Gece Blok' })).body;
    const e = (await owner.post('/elevators', { buildingId: b.id, name: 'Gece Asansör' })).body;
    sms(app).failNext.push('permanent');
    await owner.post('/faults', { elevatorId: e.id, description: 'Kabinde kişi var', trapped: true });
    await flush(app);
    const notes = (await owner.get('/notifications')).body.items as { type: string; data: Record<string, unknown> }[];
    const alert = notes.find((n) => n.type === 'message.urgent_failed');
    expect(alert?.data).toMatchObject({ kind: 'FAULT_TRAPPED', channel: 'SMS' });
  });

  it('kabul 8: aylık SMS sınırının %80\'inde yetkiliye bir kez uyarı; "uyarı" seçiliyse sınırdan sonra da gönderim sürer', async () => {
    await setup();
    const cur = (await owner.get('/settings/messaging')).body;
    expect((await owner.put('/settings/messaging', { ...cur, smsMonthlyLimit: 1000, smsLimitAction: 'WARN' })).status).toBe(200);
    await sql(`INSERT INTO message (id, tenant_id, channel, kind, body, status, segments, sent_at, recipient) VALUES (gen_random_uuid(), $1, 'SMS', 'QUOTE_SENT', 'x', 'SENT', 799, now(), '+905320000000')`, [tenantId]);
    const prisma = app.get(PrismaService);
    const send = (phone: string) => prisma.tx(tenantId, (tx) => enqueue(tx, tenantId, { kind: 'PORTAL_APPROVED', channels: ['SMS'], target: { type: 'PHONE', phone }, params: { link: 'https://x/login' } }));
    await send('+905320000001');
    await flush(app);
    await send('+905320000002');
    await flush(app);
    const warns = () => owner.get('/notifications').then((r) => (r.body.items as { type: string; data: { percent: number } }[]).filter((n) => n.type === 'message.sms_limit'));
    expect((await warns()).map((n) => n.data.percent)).toEqual([80]);

    await sql(`INSERT INTO message (id, tenant_id, channel, kind, body, status, segments, sent_at, recipient) VALUES (gen_random_uuid(), $1, 'SMS', 'QUOTE_SENT', 'x', 'SENT', 300, now(), '+905320000000')`, [tenantId]);
    await send('+905320000003');
    await flush(app);
    expect(sms(app).outbox.some((m) => m.phone === '+905320000003')).toBe(true);
    expect((await warns()).map((n) => n.data.percent).sort()).toEqual([100, 80]);

    const usage = (await owner.get('/messages/usage')).body;
    expect(usage.sms).toMatchObject({ segments: 1102, limit: 1000, limitAction: 'WARN', percent: 110 });
    expect(usage.sms.byKind[0]).toMatchObject({ kind: 'QUOTE_SENT', segments: 1099 });

    // "Durdur" seçilirse acil olmayan SMS atlanır, acil olan gider.
    await owner.put('/settings/messaging', { ...cur, smsMonthlyLimit: 1000, smsLimitAction: 'STOP' });
    const [stopped] = await send('+905320000004');
    expect(stopped).toMatchObject({ status: 'SKIPPED', skipReason: 'SMS_LIMIT' });
    const [urgent] = await prisma.tx(tenantId, (tx) => enqueue(tx, tenantId, { kind: 'FAULT_ON_THE_WAY', channels: ['SMS'], target: { type: 'PHONE', phone: '+905320000005' }, params: { building: 'X', number: 'AR-1' } }));
    expect(urgent!.status).toBe('QUEUED');
  });
});

describe('Aşama 11: mahsur kalma, anlık bildirim, "ekip yolda"', () => {
  it('kabul 1: mesai içinde portaldan mahsur arıza açılınca anlık bildirimi açık her teknisyene acil push gider (kişi adı yok)', async () => {
    const { tech, tech2, elevator } = await setup();
    expect((await subscribe(tech.client, 'a')).status).toBe(201);
    expect((await subscribe(tech2.client, 'b')).status).toBe(201);
    expect((await tech.client.get('/me/push')).body).toMatchObject({ configured: true, subscriptions: 1 });
    const r = await approvedResident(elevator);
    const f = await r.client.post('/portal/faults', { elevatorId: elevator.id, description: 'Kabinde kişi var', trapped: true });
    expect(f.status).toBe(201);
    await flush(app);
    const sent = pushes(app).outbox.filter((p) => p.payload.type === 'fault.trapped');
    expect(sent.map((p) => p.endpoint).sort()).toEqual(['https://fcm.googleapis.com/fcm/send/a', 'https://fcm.googleapis.com/fcm/send/b']);
    for (const p of sent) {
      expect(p.urgent).toBe(true);
      expect(p.payload).toMatchObject({ url: `/field/faults/${f.body.id}`, urgent: true, title: 'Artlift Asansör' });
      expect(p.payload.body).toMatch(/B Blok/);
      expect(JSON.stringify(p.payload)).not.toMatch(/Ayşe|Sakin|905327000001/);
    }
    // Mesai içinde personele SMS yok.
    expect(sms(app).outbox.filter((m) => /MAHSUR/.test(m.text))).toHaveLength(0);
    // Ofis kimin anlık bildiriminin açık olduğunu görür.
    const status = (await owner.get('/push-subscriptions/summary')).body as { userId: string }[];
    expect(status.map((s) => s.userId).sort()).toEqual([tech.id, tech2.id].sort());
  });

  it('kabul 2: mesai içi mahsur arıza 10 dakikada üstlenilmezse seçili yetkililere bir kez SMS; üstlenilmişse gitmez', async () => {
    const { tech, office, elevator } = await setup();
    const cfg = (await owner.get('/settings/faults')).body;
    await owner.put('/settings/faults', { ...cfg, alertUserIds: [office.id] });
    const f1 = await owner.post('/faults', { elevatorId: elevator.id, description: 'Kabinde kişi var', trapped: true });
    const f2 = await owner.post('/faults', { elevatorId: elevator.id, description: 'Kabinde kişi var 2', trapped: true });
    await tech.client.post(`/faults/${f2.body.id}/claim`);
    const svc = app.get(FaultService);
    await svc.escalate(new Date(Date.now() + 9 * MIN));
    await flush(app);
    const unclaimed = () => sms(app).outbox.filter((m) => m.phone === '+905334444444' && /ÜSTLENİLMEDİ/.test(m.text));
    expect(unclaimed()).toHaveLength(0);
    expect(await svc.unclaimedInHours(new Date(Date.now() + 11 * MIN))).toBe(1);
    await svc.escalate(new Date(Date.now() + 12 * MIN));
    await flush(app);
    expect(unclaimed()).toHaveLength(1);
    expect(unclaimed()[0]!.text).toContain(f1.body.number);
    expect(unclaimed()[0]!.text).not.toContain(f2.body.number);
  });

  it('kabul 3: portaldan bildirilen mahsur arıza üstlenilince "ekip yolda" yöneticiye ve bildirene; aynı numaraya iki kez gitmez', async () => {
    const { tech, tech2, elevator, building } = await setup();
    const r = await approvedResident(elevator, '0532 700 00 01', 'ayse@example.com');
    const f = await r.client.post('/portal/faults', { elevatorId: elevator.id, description: 'Kabinde kişi var', trapped: true });
    await flush(app);
    // Bildirene "arızanız alındı" e-postası.
    expect(emails(app).outbox.find((m) => m.to === 'ayse@example.com')?.subject).toContain(f.body.number);
    await tech.client.post(`/faults/${f.body.id}/claim`);
    await flush(app);
    const onWay = () => sms(app).outbox.filter((m) => /yola çıktı/.test(m.text));
    expect(onWay().map((m) => m.phone).sort()).toEqual([RESIDENT, MANAGER].sort());

    // Yöneticinin numarası bildirenle aynıysa tek SMS.
    sms(app).outbox.length = 0;
    await owner.patch(`/buildings/${building.id}`, { version: building.version, managerPhone: '0532 700 00 01' });
    // İlk arıza kapanır: açık arıza varken gelen bildirim yeni arıza açmaz (denetim 24.12.2026, backend-saha-09).
    await owner.post(`/faults/${f.body.id}/cancel`, { reason: 'İlk arıza kapandı' });
    const f2 = await r.client.post('/portal/faults', { elevatorId: elevator.id, description: 'Yine kişi var', trapped: true });
    expect(f2.body.id).not.toBe(f.body.id);
    await tech2.client.post(`/faults/${f2.body.id}/claim`);
    await flush(app);
    expect(onWay().filter((m) => m.phone === RESIDENT)).toHaveLength(1);
  });

  it('kabul 12: teknisyen "Ofis uyarıları"nı kapatınca push gelmez ama zilde görünür; acil olanlar kapatılamaz', async () => {
    const { tech, office, elevator } = await setup();
    await subscribe(tech.client, 'tech');
    const prefs = (await tech.client.get('/me/notification-preferences')).body;
    expect(prefs.side).toBe('COMPANY');
    expect(prefs.items.find((i: { category: string }) => i.category === 'URGENT_FAULTS')).toMatchObject({ locked: true, enabled: true });
    expect((await tech.client.put('/me/notification-preferences', { items: [{ category: 'OFFICE_ALERTS', channel: 'PUSH', enabled: false }] })).status).toBe(200);
    const locked = await tech.client.put('/me/notification-preferences', { items: [{ category: 'URGENT_FAULTS', channel: 'PUSH', enabled: false }] });
    expect(locked.status).toBe(400);
    expect(locked.body.code).toBe('PREFERENCE_LOCKED');
    expect((await tech.client.put('/me/notification-preferences', { items: [{ category: 'PORTAL_EMAILS', channel: 'EMAIL', enabled: false }] })).status).toBe(400);

    await app.get(PrismaService).tx(tenantId, (tx) => notifyUsers(tx, tenantId, [tech.id], 'stock.negative', { material: 'Halat', depot: 'Araç' }));
    const f = await owner.post('/faults', { elevatorId: elevator.id, description: 'Ses var' });
    await office.client.post(`/faults/${f.body.id}/assign`, { userId: tech.id });
    await flush(app);
    const types = pushes(app).outbox.map((p) => p.payload.type);
    expect(types).not.toContain('stock.negative');
    expect(types).toContain('fault.assigned');
    expect((await tech.client.get('/notifications')).body.items.map((n: { type: string }) => n.type)).toContain('stock.negative');
  });

  it('push aboneliği: süresi dolan abonelik iptal edilir; portal kullanıcısı abone olamaz; kişi aboneliğini kaldırır', async () => {
    const { tech, tech2, elevator } = await setup();
    await subscribe(tech.client, 'gone');
    await subscribe(tech2.client, 'ok');
    pushes(app).failNext.push('gone');
    await owner.post('/faults', { elevatorId: elevator.id, description: 'Havuz arızası' });
    await flush(app);
    const subs = (await sql<{ endpoint: string; revoked_at: Date | null; revoke_reason: string | null }>(`SELECT endpoint, revoked_at, revoke_reason FROM push_subscription ORDER BY endpoint`));
    const gone = subs.find((s) => s.endpoint.endsWith('/gone'));
    const ok = subs.find((s) => s.endpoint.endsWith('/ok'));
    // Hangi aboneliğin önce denendiği önemli değil: biri GONE ile iptal, diğeri açık.
    expect([gone?.revoke_reason, ok?.revoke_reason].filter(Boolean)).toEqual(['GONE']);

    const r = await approvedResident(elevator);
    const portal = await subscribe(r.client, 'portal');
    expect(portal.status).toBe(403);
    expect(portal.body.code).toBe('PUSH_NOT_AVAILABLE');
    expect((await r.client.get('/me/notification-preferences')).body.items.map((i: { category: string }) => i.category)).toEqual(['PORTAL_EMAILS', 'CUSTOMER_UPDATES', 'CUSTOMER_URGENT']);

    await subscribe(tech2.client, 'ok');
    expect((await tech2.client.post('/me/push/subscriptions/remove', { endpoint: 'https://fcm.googleapis.com/fcm/send/ok' })).status).toBe(204);
    expect((await tech2.client.get('/me/push')).body.subscriptions).toBe(0);
  });
});

describe('Aşama 11: e-posta', () => {
  it('kabul 5: imzalı bakımda yöneticiye formun PDF\'i ekli tek e-posta; ikinci gönderimde ikinci e-posta yok; fiyat/iç bilgi yok', async () => {
    const { tech, elevator } = await setup();
    const id = await maintenance(tech.client, elevator.code, true);
    await sql(`UPDATE maintenance SET price = 4321.99 WHERE id = $1`, [id]);
    // Çekimsiz telefondan form ikinci kez gelir: kayıt reddedilir, yine de mesaj tekrarına karşı doğrudan da denenir.
    await app.get(PrismaService).tx(tenantId, (tx) => app.get(ManagerNotifyService).formCompleted(tx, tenantId, 'maintenance', id, true));
    await flush(app);
    const mails = emails(app).outbox.filter((m) => m.to === 'yonetici@example.com');
    expect(mails).toHaveLength(1);
    const mail = mails[0]!;
    expect(mail.attachments).toHaveLength(1);
    expect(mail.attachments[0]).toMatchObject({ contentType: 'application/pdf' });
    expect(mail.attachments[0]!.filename).toMatch(/^BK-\d{4}-\d{4}\.pdf$/);
    expect(mail.attachments[0]!.content.subarray(0, 4).toString()).toBe('%PDF');
    expect(mail.subject).toMatch(/bakım formu/);
    for (const text of [mail.text, mail.html, mail.subject]) {
      // Bağlantılardaki rastgele belirteç (ör. "...ZTRY8s...") yanlış alarm vermesin.
      expect(text.replace(/https?:\/\/\S+/g, '')).not.toMatch(/4321|4\.321|₺|TRY/);
    }
    expect(mail.html).toContain('/unsubscribe/');
    expect(mail.headers['List-Unsubscribe']).toMatch(/\/api\/v1\/public\/email\/unsubscribe\//);
    expect(mail.from.name).toBe('Artlift Asansör');
    // İmzalı bakımda SMS yok.
    expect(sms(app).outbox).toHaveLength(0);
  });

  it('kabul 6: carinin e-posta ayarı kapalıysa otomatik e-posta gitmez, mesaj geçmişinde "Atlandı: cari e-postayı kapattı"', async () => {
    const { tech, elevator, customer } = await setup();
    const c = (await owner.get(`/customers/${customer.id}`)).body;
    await owner.patch(`/customers/${customer.id}`, { version: c.version, emailEnabled: false });
    const id = await maintenance(tech.client, elevator.code, true);
    await flush(app);
    expect(emails(app).outbox).toHaveLength(0);
    expect((await messages(`?refId=${id}&channel=EMAIL`))[0]).toMatchObject({ status: 'SKIPPED', skipReason: 'CUSTOMER_EMAIL_OFF', kind: 'MAINTENANCE_FORM' });
  });

  it('e-posta sağlayıcısı ayarlı değilse sistem çalışır, kayıtta "sağlayıcı ayarlı değil" görünür', async () => {
    const { tech, elevator } = await setup();
    emails(app).configured = false;
    const id = await maintenance(tech.client, elevator.code, true);
    await flush(app);
    expect((await messages(`?refId=${id}&channel=EMAIL`))[0]).toMatchObject({ status: 'SKIPPED', skipReason: 'PROVIDER_NOT_CONFIGURED' });
  });

  it('kabul 10: ekstre "E-postayla gönder": PDF ekli e-posta carinin e-postasına gider, geçmişte ve cari süzgecinde görünür', async () => {
    const { customer, tech } = await setup();
    const r = await owner.post(`/account/customers/${customer.id}/statement/email`, {});
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: 'QUEUED', to: 'cari@example.com' });
    await flush(app);
    const mail = emails(app).outbox.find((m) => m.to === 'cari@example.com')!;
    expect(mail.attachments[0]!.filename).toMatch(/^ekstre-/);
    expect(mail.subject).toMatch(/ekstre/);
    expect((await messages(`?customerId=${customer.id}&kind=STATEMENT`))[0]).toMatchObject({ status: 'SENT', customer: { id: customer.id, name: 'Gençsa Sitesi' } });
    // Teknisyen ekstre gönderemez.
    expect((await tech.client.post(`/account/customers/${customer.id}/statement/email`, {})).status).toBe(403);
    // E-postası olmayan cari.
    const noMail = (await owner.post('/customers', { name: 'E-postasız' })).body;
    expect((await owner.post(`/account/customers/${noMail.id}/statement/email`, {})).body.code).toBe('CUSTOMER_NO_EMAIL');
  });

  it('kabul 14: servis adresin hatalı olduğunu bildirince cari kartında uyarı çıkar ve o adrese yeni otomatik e-posta denenmez', async () => {
    const { tech, elevator, customer } = await setup();
    const id = await maintenance(tech.client, elevator.code, true);
    await flush(app);
    const mail = emails(app).outbox.find((m) => m.to === 'yonetici@example.com')!;
    const hook = (key: string) =>
      request(app.getHttpServer())
        .post(`/api/v1/public/email-events/${key}`)
        .set('x-tenant', 'artlift')
        .send({ events: [{ messageId: mail.id, email: 'yonetici@example.com', type: 'BOUNCE', detail: '550 mailbox unavailable' }] });
    expect((await hook('wrong-key-wrong-key-wrong')).status).toBe(404);
    const ok = await hook(SECRET);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ received: 1, applied: 1 });
    expect((await messages(`?refId=${id}&channel=EMAIL`))[0]).toMatchObject({ status: 'UNDELIVERED' });
    const status = (await owner.get(`/customers/${customer.id}/email-status`)).body;
    expect(status.issues).toHaveLength(1);
    expect(status.issues[0]).toMatchObject({ email: 'yonetici@example.com', reason: 'BOUNCE', source: { type: 'building' } });

    // Sonraki otomatik e-posta denenmez.
    const f = await owner.post('/faults', { elevatorId: elevator.id, description: 'Kapı' });
    await tech.client.post('/faults/arrive', { code: elevator.code, method: 'QR', location: HERE, faultId: f.body.id });
    await tech.client.agent
      .post(`/api/v1/faults/${f.body.id}/complete`)
      .set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' })
      .field('data', JSON.stringify({ completedAt: new Date().toISOString(), runState: 'WORKING', cause: 'ORDINARY', managerInformed: true, signerName: 'Ceren' }))
      .attach('signature', PNG, { filename: 'imza.png', contentType: 'image/png' });
    await flush(app);
    expect((await messages(`?refId=${f.body.id}&channel=EMAIL`))[0]).toMatchObject({ status: 'SKIPPED', skipReason: 'EMAIL_SUPPRESSED' });
    expect(emails(app).outbox.filter((m) => m.to === 'yonetici@example.com')).toHaveLength(1);

    // Engel kaldırılınca (adres düzeltildi) tekrar gider; kayıt silinmez.
    expect((await owner.post(`/email-suppressions/${status.issues[0].id}/lift`, {})).status).toBe(200);
    expect((await owner.get(`/customers/${customer.id}/email-status`)).body.issues).toHaveLength(0);
    expect((await sql(`SELECT lifted_at FROM email_suppression`))[0]!.lifted_at).not.toBeNull();
  });

  it('tek tıkla abonelikten çıkış: bağlantı imzalı; o adrese otomatik e-posta gitmez', async () => {
    const { tech, elevator, customer } = await setup();
    await maintenance(tech.client, elevator.code, true);
    await flush(app);
    const mail = emails(app).outbox[0]!;
    const token = /\/unsubscribe\/([\w.-]+)/.exec(mail.text)![1]!;
    const pub = () => request(app.getHttpServer());
    expect((await pub().get(`/api/v1/public/email/unsubscribe/${token}x`).set('x-tenant', 'artlift')).status).toBe(400);
    const info = await pub().get(`/api/v1/public/email/unsubscribe/${token}`).set('x-tenant', 'artlift');
    expect(info.body).toMatchObject({ email: 'yo***@example.com', unsubscribed: false });
    // E-posta programının tek tıkla isteği (X-Requested-With başlığı yok).
    expect((await pub().post(`/api/v1/public/email/unsubscribe/${token}`).set('x-tenant', 'artlift')).status).toBe(200);
    expect((await owner.get(`/customers/${customer.id}/email-status`)).body.issues[0]).toMatchObject({ reason: 'UNSUBSCRIBE' });
    // Başka firmanın bağlamında aynı anahtar geçersiz.
    expect((await pub().get(`/api/v1/public/email/unsubscribe/${token}`).set('x-tenant', 'baska')).status).toBe(400);
  });

  it('kabul 15: e-postası kayıtlı personel e-postayla da sıfırlayabilir; bağlantı tek kullanımlık', async () => {
    expect((await owner.patch('/me', { email: 'owner@example.com', currentPassword: STRONG })).status).toBe(200);
    const c = client(app);
    expect((await c.post('/auth/password-reset/email', { phone: OWNER.phone })).status).toBe(202);
    expect((await c.post('/auth/password-reset/email', { phone: '+905550001122' })).status).toBe(202);
    await flush(app);
    expect(emails(app).outbox).toHaveLength(1);
    const mail = emails(app).outbox[0]!;
    expect(mail.to).toBe('owner@example.com');
    expect(mail.headers['List-Unsubscribe']).toBeUndefined();
    const token = /token=([\w-]+)/.exec(mail.text)![1]!;
    expect((await c.post('/auth/password-reset/email/confirm', { token, newPassword: 'Baska789x' })).status).toBe(204);
    const again = await c.post('/auth/password-reset/email/confirm', { token, newPassword: 'Ucuncu789x' });
    expect(again.status).toBe(400);
    expect(again.body.code).toBe('INVALID_LINK');
    expect((await c.post('/auth/login', { phone: OWNER.phone, password: 'Baska789x' })).status).toBe(200);
    // SMS koduyla sıfırlama da sürüyor.
    await c.post('/auth/password-reset/request', { phone: OWNER.phone });
    await flush(app);
    expect(sms(app).outbox.at(-1)!.text).toMatch(/\d{6}/);
  });
});

describe('Aşama 11: mesaj metinleri, ayarlar ve yetkiler', () => {
  it('kabul 9: bağlantı kutucuğu silinemez; 160 karakteri aşan metin "2 SMS"; kayıtlı metin kullanılır ve varsayılana dönülür', async () => {
    const list = (await owner.get('/message-templates')).body as { kind: string; channel: string; locale: string; isDefault: boolean; requiredVariables: string[]; sms: { segments: number } | null }[];
    const quoteSms = list.find((t) => t.kind === 'QUOTE_SENT' && t.channel === 'SMS' && t.locale === 'tr')!;
    expect(quoteSms).toMatchObject({ isDefault: true, requiredVariables: ['link'] });
    expect(quoteSms.sms!.segments).toBe(1);

    const bad = await owner.put('/message-templates/QUOTE_SENT/SMS/tr', { body: '{company}: teklifiniz hazır.' });
    expect(bad.status).toBe(422);
    expect(bad.body.code).toBe('TEMPLATE_INVALID');
    expect(bad.body.meta.issues).toEqual([{ code: 'MISSING_REQUIRED_VARIABLE', field: 'body', variable: 'link' }]);
    const unknown = await owner.put('/message-templates/QUOTE_SENT/SMS/tr', { body: '{company} {maliyet} {link}' });
    expect(unknown.body.meta.issues[0]).toMatchObject({ code: 'UNKNOWN_VARIABLE', variable: 'maliyet' });
    const broken = await owner.put('/message-templates/QUOTE_SENT/SMS/tr', { body: '{company} {lin {link}' });
    expect(broken.body.meta.issues[0]).toMatchObject({ code: 'BROKEN_BRACES' });

    const long = `{company}: ${'Teklifimiz hazırdır, lütfen inceleyiniz. '.repeat(3)}{link}`;
    const preview = (await owner.post('/message-templates/preview', { kind: 'QUOTE_SENT', channel: 'SMS', body: long })).body;
    expect(preview.issues).toEqual([]);
    expect(preview.sms).toMatchObject({ segments: 2, encoding: 'GSM' });
    expect(preview.sms.previewText).toContain('hazirdir'); // Türkçe harfler gönderimdeki gibi düz harf

    const saved = await owner.put('/message-templates/QUOTE_SENT/SMS/tr', { body: '{company}: {building} teklifi {number} hazır: {link}' });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ isDefault: false, version: 1 });
    const test = await owner.post('/message-templates/QUOTE_SENT/SMS/tr/test', {});
    expect(test.body).toMatchObject({ status: 'QUEUED' });
    await flush(app);
    expect(sms(app).outbox.at(-1)).toMatchObject({ phone: OWNER.phone });
    expect(sms(app).outbox.at(-1)!.text).toMatch(/^Artlift Asansör: Yıldız Apartmanı teklifi BK-2026-0123 hazır: https:/);
    const audit = (await owner.get('/audit-logs?entityType=message_template')).body;
    expect(JSON.stringify(audit)).toContain('message.template_update');

    const reset = await owner.post('/message-templates/QUOTE_SENT/SMS/tr/reset', {});
    expect(reset.body.isDefault).toBe(true);
    expect((await sql(`SELECT archived_at FROM message_template`))[0]!.archived_at).not.toBeNull();
    // Personel mesajları ve bilinmeyen türler düzenlenemez.
    expect((await owner.put('/message-templates/FAULT_TRAPPED/SMS/tr', { body: 'x {link}' })).status).toBe(404);
    expect((await owner.put('/message-templates/QUOTE_SENT/WHATSAPP/tr', { body: 'x {link}' })).status).toBe(404);
  });

  it('kabul 11: teknisyen mesaj geçmişini göremez (403); ofis görür; yetkili olmayan sessiz saat/SMS sınırını değiştiremez; firmalar ayrı', async () => {
    const { tech, office, elevator } = await setup();
    await maintenance(tech.client, elevator.code, false);
    expect((await tech.client.get('/messages')).status).toBe(403);
    expect((await tech.client.get('/messages/usage')).status).toBe(403);
    expect((await tech.client.get('/settings/messaging')).status).toBe(403);
    const list = await office.client.get('/messages');
    expect(list.status).toBe(200);
    expect(list.body.items.length).toBeGreaterThan(0);
    const one = list.body.items[0];
    expect((await office.client.get(`/messages/${one.id}`)).body).toHaveProperty('body');
    const cur = (await office.client.get('/settings/messaging')).body;
    expect(cur).toMatchObject({ smsLimitAction: 'WARN', trappedSmsInHoursMinutes: 10, whatsappEnabled: false });
    expect((await office.client.put('/settings/messaging', { ...cur, smsMonthlyLimit: 50 })).status).toBe(403);
    expect((await office.client.get('/message-templates')).status).toBe(403);
    expect((await office.client.put('/message-templates/QUOTE_SENT/SMS/tr', { body: '{link}' })).status).toBe(403);
    expect((await owner.put('/settings/messaging', { ...cur, smsMonthlyLimit: 50, quietHours: { enabled: true, start: '22:00', end: '08:00' } })).body).toMatchObject({ smsMonthlyLimit: 50, quietHours: { start: '22:00', end: '08:00' } });
    expect((await owner.put('/settings/messaging', { ...cur, quietHours: { enabled: true, start: '25:00', end: '08:00' } })).status).toBe(422);

    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get(`/messages/${one.id}`)).status).toBe(404);
    expect((await other.get('/messages')).body.items).toHaveLength(0);
    expect((await other.post(`/messages/${one.id}/resend`, { confirm: true })).status).toBe(404);
  });

  it('kabul 13: bina yöneticisi/ofis portal kaydını reddedince sakine "kaydınız onaylanmadı" SMS\'i gider, gerekçe yazılmaz', async () => {
    const { elevator } = await setup();
    const id = await resident(elevator, '0532 700 00 09');
    expect((await owner.post(`/portal/approvals/${id}/reject`, { reason: 'Sahte kayıt şüphesi' })).status).toBe(201);
    await flush(app);
    const msg = sms(app).outbox.find((m) => m.phone === '+905327000009')!;
    expect(msg.text).toMatch(/onaylanmadı/);
    expect(msg.text).not.toMatch(/Sahte|şüphe/);
  });

  it('portal kullanıcısı yalnız kendi e-posta tercihini değiştirir; kapatınca "arızanız alındı" e-postası gitmez', async () => {
    const { elevator } = await setup();
    const r = await approvedResident(elevator, '0532 700 00 01', 'ayse@example.com');
    expect((await r.client.get('/messages')).status).toBe(403);
    expect((await r.client.put('/me/notification-preferences', { items: [{ category: 'OFFICE_ALERTS', channel: 'PUSH', enabled: false }] })).status).toBe(400);
    expect((await r.client.put('/me/notification-preferences', { items: [{ category: 'PORTAL_EMAILS', channel: 'EMAIL', enabled: false }] })).status).toBe(200);
    expect((await owner.get('/me/notification-preferences')).body.items.every((i: { enabled: boolean }) => i.enabled)).toBe(true);
    const f = await r.client.post('/portal/faults', { elevatorId: elevator.id, description: 'Ses var' });
    await flush(app);
    expect(emails(app).outbox).toHaveLength(0);
    expect((await messages(`?refId=${f.body.id}&kind=FAULT_RECEIVED`))[0]).toMatchObject({ status: 'SKIPPED', skipReason: 'USER_OPTED_OUT' });
  });

  it('teklif gönderilince yöneticiye SMS + PDF ekli e-posta; aday cariye otomatik gitmez ama ofis elle e-postalayabilir', async () => {
    await setup();
    const prospect = (await owner.post('/customers', { name: 'Aday Apartman', phone: '0532 111 22 33', email: 'aday@example.com', status: 'PROSPECT' })).body;
    const q = await owner.post('/quotes', { customerId: prospect.id, type: 'REPAIR', title: 'Kapı tamiri', lines: [{ name: 'Kapı kilidi', quantity: '1', unitPrice: '1000', vatRate: 20 }] });
    expect(q.status).toBe(201);
    expect((await owner.post(`/quotes/${q.body.id}/send`, {})).status).toBe(201);
    await flush(app);
    expect(emails(app).outbox).toHaveLength(0);
    expect(sms(app).outbox).toHaveLength(0);
    const skipped = await messages(`?refId=${q.body.id}`);
    expect(skipped.map((m) => m.skipReason)).toEqual(['CUSTOMER_NOT_ACTIVE', 'CUSTOMER_NOT_ACTIVE']);
    const manual = await owner.post(`/quotes/${q.body.id}/email`, {});
    expect(manual.body).toMatchObject({ status: 'QUEUED', to: 'aday@example.com' });
    await flush(app);
    const mail = emails(app).outbox[0]!;
    expect(mail.attachments[0]!.content.subarray(0, 4).toString()).toBe('%PDF');
    expect(mail.text).toContain('/portal/quotes/');
  });
});

describe('Kullanıcı denemesi düzeltmeleri (18.12.2026): ofisin açtığı arızada yöneticiye "arızanız alındı" SMS\'i', () => {
  const received = () => sms(app).outbox.filter((m) => /arıza kaydınız alındı/.test(m.text));

  it('ofis panelden arıza açınca yöneticiye tek SMS gider (metin: firma, bina, asansör, arıza no); tekrar yazılmaz', async () => {
    const { office, elevator, building } = await setup();
    const f = await office.client.post('/faults', { elevatorId: elevator.id, description: 'Kapı kapanmıyor', reporterName: 'Ceren' });
    expect(f.status).toBe(201);
    await flush(app);
    expect(received()).toHaveLength(1);
    expect(received()[0]).toMatchObject({ phone: MANAGER });
    expect(received()[0]!.text).toBe(`Artlift Asansör: B Blok B Blok Asansör için arıza kaydınız alındı (${f.body.number}). Ekibimiz en kısa sürede ilgilenecek.`);
    const rows = await messages(`?refId=${f.body.id}&kind=FAULT_OFFICE_RECEIVED`);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ channel: 'SMS', status: 'SENT', to: MANAGER });
    // Aynı olay ikinci kez yazılmaz (tekrar önleme).
    await app.get(PrismaService).tx(tenantId, (tx) =>
      enqueue(tx, tenantId, { kind: 'FAULT_OFFICE_RECEIVED', channels: ['SMS'], target: { type: 'BUILDING_MANAGER', buildingId: building.id, managerOnly: true }, ref: { type: 'fault', id: f.body.id }, dedupe: `FAULT_OFFICE_RECEIVED:${f.body.id}` }),
    );
    await flush(app);
    expect(received()).toHaveLength(1);
  });

  it('portaldan bildirilen arızada bu SMS gitmez (bildirene e-posta gider)', async () => {
    const { elevator } = await setup();
    const r = await approvedResident(elevator, '0532 700 00 01', 'ayse@example.com');
    const f = await r.client.post('/portal/faults', { elevatorId: elevator.id, description: 'Ses var' });
    expect(f.status).toBe(201);
    await flush(app);
    expect(received()).toHaveLength(0);
    expect(await messages(`?refId=${f.body.id}&kind=FAULT_OFFICE_RECEIVED`)).toHaveLength(0);
    expect(await messages(`?refId=${f.body.id}&kind=FAULT_RECEIVED`)).toHaveLength(1);
  });

  it('mahsur arızada "arızanız alındı" yazılmaz; yönetici üstlenmede yalnız "ekip yolda" alır (çift SMS yok)', async () => {
    const { tech, elevator } = await setup();
    const f = await owner.post('/faults', { elevatorId: elevator.id, description: 'Kabinde kişi var', trapped: true });
    expect(f.status).toBe(201);
    await tech.client.post(`/faults/${f.body.id}/claim`);
    await flush(app);
    expect(received()).toHaveLength(0);
    expect(await messages(`?refId=${f.body.id}&kind=FAULT_OFFICE_RECEIVED`)).toHaveLength(0);
    expect(sms(app).outbox.filter((m) => m.phone === MANAGER)).toHaveLength(1);
    expect(sms(app).outbox.find((m) => m.phone === MANAGER)!.text).toMatch(/yola çıktı/);
  });

  it('bina kartında yönetici telefonu yoksa gönderilmez; carinin telefonuna da düşmez ("numara yok" diye kayda geçer)', async () => {
    await owner.put('/settings/work-hours', ALWAYS_OPEN);
    const c = (await owner.post('/customers', { name: 'Telsiz Sitesi', phone: '0532 111 22 33' })).body;
    const b = (await owner.post('/buildings', { customerId: c.id, name: 'C Blok', latitude: HERE.latitude, longitude: HERE.longitude })).body;
    const e = (await owner.post('/elevators', { buildingId: b.id, name: 'C Blok Asansör' })).body;
    const f = await owner.post('/faults', { elevatorId: e.id, description: 'Çalışmıyor' });
    expect(f.status).toBe(201);
    await flush(app);
    expect(received()).toHaveLength(0);
    expect(sms(app).outbox.filter((m) => m.phone === '+905321112233')).toHaveLength(0);
    expect((await messages(`?refId=${f.body.id}&kind=FAULT_OFFICE_RECEIVED`))[0]).toMatchObject({ status: 'SKIPPED', skipReason: 'NO_PHONE' });
  });

  it('carinin SMS ayarı kapalıysa gitmez', async () => {
    const { customer, elevator } = await setup();
    const cur = (await owner.get(`/customers/${customer.id}`)).body;
    expect((await owner.patch(`/customers/${customer.id}`, { version: cur.version, smsEnabled: false })).status).toBe(200);
    const f = await owner.post('/faults', { elevatorId: elevator.id, description: 'Çalışmıyor' });
    await flush(app);
    expect(received()).toHaveLength(0);
    expect((await messages(`?refId=${f.body.id}&kind=FAULT_OFFICE_RECEIVED`))[0]).toMatchObject({ status: 'SKIPPED', skipReason: 'CUSTOMER_SMS_OFF' });
  });

  it('mesaj metinleri listesinde görünür; yetkili kapatınca gitmez ("firma kapattı" diye kayda geçer), açınca yine gider; ofis kapatamaz', async () => {
    const { office, elevator } = await setup();
    const list = (await owner.get('/message-templates')).body as { kind: string; channel: string; locale: string; optional: boolean; enabled: boolean; isDefault: boolean }[];
    const item = list.find((t) => t.kind === 'FAULT_OFFICE_RECEIVED' && t.channel === 'SMS' && t.locale === 'tr')!;
    expect(item).toMatchObject({ optional: true, enabled: true, isDefault: true });
    expect(list.find((t) => t.kind === 'QUOTE_SENT')!.optional).toBe(false);

    // Yetki: ofis (message.settings yok) kapatamaz; kapatılamaz türde 404; geçersiz gövde 422.
    expect((await office.client.put('/message-templates/FAULT_OFFICE_RECEIVED/enabled', { enabled: false })).status).toBe(403);
    expect((await owner.put('/message-templates/QUOTE_SENT/enabled', { enabled: false })).status).toBe(404);
    expect((await owner.put('/message-templates/FAULT_OFFICE_RECEIVED/enabled', { enabled: 'hayır' })).status).toBe(422);

    const off = await owner.put('/message-templates/FAULT_OFFICE_RECEIVED/enabled', { enabled: false });
    expect(off.status).toBe(200);
    expect(off.body).toEqual({ kind: 'FAULT_OFFICE_RECEIVED', enabled: false });
    expect((await owner.get('/message-templates')).body.find((t: { kind: string }) => t.kind === 'FAULT_OFFICE_RECEIVED').enabled).toBe(false);
    expect(JSON.stringify((await owner.get('/audit-logs?entityType=tenant')).body)).toContain('message.kind_toggle');
    // Mesaj ayarlarını kaydetmek kapalı türü açmaz (ayrı anahtar).
    const cur = (await owner.get('/settings/messaging')).body;
    expect((await owner.put('/settings/messaging', { ...cur, smsMonthlyLimit: 500 })).status).toBe(200);

    const f1 = await owner.post('/faults', { elevatorId: elevator.id, description: 'Çalışmıyor' });
    await flush(app);
    expect(received()).toHaveLength(0);
    expect((await messages(`?refId=${f1.body.id}&kind=FAULT_OFFICE_RECEIVED`))[0]).toMatchObject({ status: 'SKIPPED', skipReason: 'KIND_DISABLED' });
    // "Kendime deneme gönder" kapalı türde de çalışır.
    expect((await owner.post('/message-templates/FAULT_OFFICE_RECEIVED/SMS/tr/test', {})).body).toMatchObject({ status: 'QUEUED' });

    expect((await owner.put('/message-templates/FAULT_OFFICE_RECEIVED/enabled', { enabled: true })).body.enabled).toBe(true);
    const f2 = await owner.post('/faults', { elevatorId: elevator.id, description: 'Yine çalışmıyor' });
    await flush(app);
    expect(received().filter((m) => m.phone === MANAGER)).toHaveLength(1);
    expect(received().find((m) => m.phone === MANAGER)!.text).toContain(f2.body.number);

    // Başka firmanın ayarı etkilenmez.
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get('/message-templates')).body.find((t: { kind: string }) => t.kind === 'FAULT_OFFICE_RECEIVED').enabled).toBe(true);
  });

  it('sessiz saatte acil değildir: sabaha bekletilir', async () => {
    const { elevator } = await setup();
    const cur = (await owner.get('/settings/messaging')).body;
    const local = localParts(new Date());
    const hh = (m: number) => `${String(Math.floor(((m + 1440) % 1440) / 60)).padStart(2, '0')}:${String(((m + 1440) % 1440) % 60).padStart(2, '0')}`;
    await owner.put('/settings/messaging', { ...cur, quietHours: { enabled: true, start: hh(local.minutes - 30), end: hh(local.minutes + 60) } });
    const f = await owner.post('/faults', { elevatorId: elevator.id, description: 'Çalışmıyor' });
    await flush(app);
    expect(received()).toHaveLength(0);
    expect((await messages(`?refId=${f.body.id}&kind=FAULT_OFFICE_RECEIVED`))[0]).toMatchObject({ status: 'QUEUED', holdReason: 'QUIET_HOURS' });
  });
});
