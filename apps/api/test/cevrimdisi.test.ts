import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { randomUUID as uuid } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, DEFAULT_CHECKLIST, DEFAULT_EN81_ITEMS, DEFAULT_WORK_HOURS, istanbulDate } from '@artlift/shared';
import { createStaff, flush, loginAs, OTHER_OWNER, OWNER, resetData, sms, startApp, workOrderOf, type Client } from './helpers.js';

/**
 * 24.12.2026 (Cenk: "internetsiz kullanabilme") — çevrimdışı kuyruktan tekrar gelen istek (mimari M.3 "Tekrar güvenli
 * uçlar"). Her uç için: aynı istek iki kez → tek kayıt, ikinci yanıt başarı ve aynı kimlik; yan etki (bildirim, SMS,
 * borç, denetim kaydı) tek; yetki bozulmaz; başka firma aynı `clientId` ile etkilenmez.
 */

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };
const ALWAYS_OPEN = { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map(() => ({ open: true, start: '00:00', end: '23:59' })) };
const TODAY = istanbulDate();
const ALL_OK = Object.fromEntries(DEFAULT_CHECKLIST.flatMap((sec) => sec.items.map((i) => [i.id, 'OK'])));
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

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
const count = async (text: string, params: unknown[] = []) => Number((await sql(`SELECT count(*)::int AS n FROM ${text}`, params))[0].n);
const audits = (entityId: string, action: string) => count(`audit_log WHERE entity_id = $1 AND action = $2`, [entityId, action]);
const notes = async (c: Client, type: string) => (await c.get('/notifications')).body.items.filter((n: { type: string }) => n.type === type);
async function smsCount() {
  await flush(app);
  return sms(app).outbox.length;
}

async function setup(opts: { located?: boolean } = {}) {
  await owner.put('/settings/work-hours', ALWAYS_OPEN);
  const t1 = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
  const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
  const c = (await owner.post('/customers', { name: 'Gençsa Sitesi', phone: '0532 111 00 00' })).body;
  const b = (
    await owner.post('/buildings', {
      customerId: c.id,
      name: 'A Blok',
      managerName: 'Ceren',
      managerPhone: '0532 999 88 77',
      ...(opts.located === false ? {} : { latitude: HERE.latitude, longitude: HERE.longitude }),
    })
  ).body;
  const e = (await owner.post('/elevators', { buildingId: b.id, name: 'A Asansör', maintenanceTechnicianId: t1.id })).body;
  const e2 = (await owner.post('/elevators', { buildingId: b.id, name: 'B Asansör', maintenanceTechnicianId: t1.id })).body;
  const motor = (await owner.post('/materials', { name: 'Kapı motoru', unit: 'PIECE', salePrice: 5000, vatRate: 20, purchasePrice: 3000 })).body;
  return { t1, t2, office, c, b, e, e2, motor };
}
type S = Awaited<ReturnType<typeof setup>>;

function multipart(c: Client, url: string, data: object, files: { field: string; count: number } | null = null) {
  let req = c.agent.post(`/api/v1${url}`).set({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' }).field('data', JSON.stringify(data));
  for (let i = 0; i < (files?.count ?? 0); i++) req = req.attach(files!.field, PNG, { filename: `f${i}.png`, contentType: 'image/png' });
  return req;
}

// ---------------------------------------------------------------- 1. Arıza açma

describe('Çevrimdışı tekrar: arıza açma (POST /faults)', () => {
  it('aynı clientId iki kez → tek arıza, ikinci yanıt 201 ve aynı kimlik/numara; bildirim, SMS, denetim kaydı ve numara sırası tek', async () => {
    const s = await setup();
    const clientId = uuid();
    const body = { elevatorId: s.e.id, description: 'Kapı kapanmıyor', assigneeId: s.t1.id, clientId };

    const a = await s.office.client.post('/faults', body);
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(a.body).toMatchObject({ status: 'ASSIGNED', assigneeId: s.t1.id, duplicate: false });
    const smsAfterFirst = await smsCount();
    expect(smsAfterFirst).toBeGreaterThan(0); // yöneticiye "arızanız alındı"

    const b = await s.office.client.post('/faults', body);
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    expect(b.body).toEqual({ ...a.body, duplicate: true });

    expect(await count(`fault WHERE client_id = $1`, [clientId])).toBe(1);
    expect(await count(`fault`)).toBe(1);
    expect(await notes(s.t1.client, 'fault.assigned')).toHaveLength(1);
    expect(await audits(a.body.id, 'fault.create')).toBe(1);
    expect(await smsCount()).toBe(smsAfterFirst);
    // Numara sırası ikinci istekte ilerlemedi: sıradaki arıza bir sonraki numarayı alır.
    const next = await s.office.client.post('/faults', { elevatorId: s.e2.id, description: 'Ses yapıyor', clientId: uuid() });
    expect(Number(next.body.number.slice(-4))).toBe(Number(a.body.number.slice(-4)) + 1);
    // clientId göndermeyen eski istemci bugünkü gibi çalışır (her istek ayrı arıza).
    const old1 = await s.office.client.post('/faults', { elevatorId: s.e2.id, description: 'Düğme basmıyor' });
    const old2 = await s.office.client.post('/faults', { elevatorId: s.e2.id, description: 'Düğme basmıyor' });
    expect(old1.body.id).not.toBe(old2.body.id);
    expect(old1.body.duplicate).toBe(false);
  });

  it('teknisyenin "Arıza aç"ı: tekrar gönderimde ikinci arıza açılmaz; mahsur arızada ofise giden bildirim tek', async () => {
    const s = await setup();
    const clientId = uuid();
    const body = { elevatorId: s.e.id, description: 'Kabinde biri kaldı', trapped: true, clientId };
    const a = await s.t1.client.post('/faults', body);
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(a.body).toMatchObject({ status: 'ASSIGNED', assigneeId: s.t1.id, duplicate: false });
    const b = await s.t1.client.post('/faults', body);
    expect(b.status).toBe(201);
    expect(b.body).toMatchObject({ id: a.body.id, number: a.body.number, duplicate: true });
    expect(await count(`fault`)).toBe(1);
    expect(await notes(s.office.client, 'fault.trapped')).toHaveLength(1);
    expect(await notes(s.t2.client, 'fault.trapped')).toHaveLength(1);
    // Arıza sonradan ilerlediyse tekrar yanıtı kaydın bugünkü durumunu verir (yine yeni kayıt yok).
    expect((await s.t1.client.post('/faults/arrive', { faultId: a.body.id, method: 'QR', code: s.e.code, location: HERE })).status).toBe(201);
    expect((await s.t1.client.post('/faults', body)).body).toMatchObject({ id: a.body.id, status: 'IN_PROGRESS', duplicate: true });
  });

  it('occurredAt: telefondaki an açılış anı olur; gelecekteki an sunucu anına çekilir; 7 günden eskisi yok sayılır', async () => {
    const s = await setup();
    const createdAt = async (id: string) => new Date((await sql(`SELECT created_at FROM fault WHERE id = $1`, [id]))[0].created_at).getTime();
    const twoHoursAgo = ago(120);
    const past = await s.t1.client.post('/faults', { elevatorId: s.e.id, description: 'Kapı kapanmıyor', clientId: uuid(), occurredAt: twoHoursAgo });
    expect(past.status, JSON.stringify(past.body)).toBe(201);
    expect(await createdAt(past.body.id)).toBe(new Date(twoHoursAgo).getTime());
    const log = await sql(`SELECT after FROM audit_log WHERE entity_id = $1 AND action = 'fault.create'`, [past.body.id]);
    expect(log[0].after).toMatchObject({ occurredAt: twoHoursAgo });
    expect(log[0].after.receivedAt).toBeTruthy();

    const before = Date.now();
    const future = await s.t1.client.post('/faults', { elevatorId: s.e2.id, description: 'Ses yapıyor', occurredAt: new Date(Date.now() + 3_600_000).toISOString() });
    expect(future.status).toBe(201);
    expect(await createdAt(future.body.id)).toBeGreaterThanOrEqual(before - 1000);
    expect(await createdAt(future.body.id)).toBeLessThanOrEqual(Date.now() + 1000);

    const old = await s.office.client.post('/faults', { elevatorId: s.e2.id, description: 'Eski kayıt', occurredAt: ago(8 * 24 * 60) });
    expect(old.status).toBe(201);
    expect(await createdAt(old.body.id)).toBeGreaterThanOrEqual(before - 1000);

    // Saat biçimi bozuksa doğrulama hatası.
    expect((await s.office.client.post('/faults', { elevatorId: s.e2.id, description: 'Bozuk saat', occurredAt: 'dün' })).status).toBe(422);
    expect((await s.office.client.post('/faults', { elevatorId: s.e2.id, description: 'Bozuk kimlik', clientId: 'abc' })).status).toBe(422);
  });

  it('aynı clientId ile eşzamanlı iki istek: ikisi de 201 ve aynı arıza (500 yok), tek kayıt', async () => {
    const s = await setup();
    const body = { elevatorId: s.e.id, description: 'Kapı kapanmıyor', clientId: uuid() };
    const [a, b] = await Promise.all([s.office.client.post('/faults', body), s.office.client.post('/faults', body)]);
    expect([a.status, b.status], JSON.stringify([a.body, b.body])).toEqual([201, 201]);
    expect(a.body.id).toBe(b.body.id);
    expect([a.body.duplicate, b.body.duplicate].sort()).toEqual([false, true]);
    expect(await count(`fault`)).toBe(1);
    expect(await audits(a.body.id, 'fault.create')).toBe(1);
  });

  it('yetki ve yalıtım: izinsiz kişi 403; kimlik başkasının arızasına aitse 409 (içerik sızmaz); başka firma aynı clientId ile kendi arızasını açar', async () => {
    const s = await setup();
    const clientId = uuid();
    const a = await s.office.client.post('/faults', { elevatorId: s.e.id, description: 'Kapı kapanmıyor', clientId });
    expect(a.status).toBe(201);

    await owner.post('/roles', { name: 'Sadece cari', side: 'COMPANY', permissions: ['customer.read'] });
    const plain = await createStaff(app, owner, 'Sadece cari', '0533 666 66 66');
    expect((await plain.client.post('/faults', { elevatorId: s.e.id, description: 'Kapı kapanmıyor', clientId })).status).toBe(403);
    expect((await plain.client.post('/faults', { elevatorId: s.e.id, description: 'Kapı kapanmıyor', clientId: uuid() })).status).toBe(403);
    // Atama yetkisi olmayan kişi tekrar yoluyla da atama yapamaz.
    expect((await s.t1.client.post('/faults', { elevatorId: s.e.id, description: 'Kapı kapanmıyor', assigneeId: s.t2.id, clientId: uuid() })).status).toBe(403);

    // Aynı firmada başka kişi aynı kimliği gönderirse ilk kaydın bilgisi dönmez.
    const stolen = await s.t1.client.post('/faults', { elevatorId: s.e2.id, description: 'Başka arıza', clientId });
    expect(stolen.status).toBe(409);
    expect(stolen.body.code).toBe('DUPLICATE_CLIENT_ID');
    expect(stolen.body).not.toHaveProperty('number');

    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    const oc = (await other.post('/customers', { name: 'Başka Cari' })).body;
    const ob = (await other.post('/buildings', { customerId: oc.id, name: 'Başka Bina' })).body;
    const oe = (await other.post('/elevators', { buildingId: ob.id, name: 'Başka Asansör' })).body;
    const o = await other.post('/faults', { elevatorId: oe.id, description: 'Başka firmanın arızası', clientId });
    expect(o.status, JSON.stringify(o.body)).toBe(201);
    expect(o.body.duplicate).toBe(false);
    expect(o.body.id).not.toBe(a.body.id);
    expect(await count(`fault WHERE client_id = $1`, [clientId])).toBe(2);
    // İlk firmanın arızası değişmedi; başka firma onu göremez.
    expect((await other.get(`/faults/${a.body.id}`)).status).toBe(404);
    expect((await s.office.client.post('/faults', { elevatorId: s.e.id, description: 'Kapı kapanmıyor', clientId })).body).toMatchObject({ id: a.body.id, duplicate: true });
  });
});

// ---------------------------------------------------------------- 2. Yolcular kurtarıldı

describe('Çevrimdışı tekrar: yolcular kurtarıldı (POST /faults/:id/rescued)', () => {
  it('clientId + basıldığı an: ikinci istek ilk anı döner; ofise bildirim ve denetim kaydı tek; başkasının arızası 404', async () => {
    const s = await setup();
    const f = (await s.office.client.post('/faults', { elevatorId: s.e.id, description: 'Kabinde 2 kişi', trapped: true, assigneeId: s.t1.id, occurredAt: ago(30) })).body;
    await s.t1.client.post('/faults/arrive', { faultId: f.id, method: 'QR', code: s.e.code, location: HERE });
    const body = { at: ago(5), clientId: uuid() };
    const a = await s.t1.client.post(`/faults/${f.id}/rescued`, body);
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(a.body.rescuedAt).toBe(body.at);
    const b = await s.t1.client.post(`/faults/${f.id}/rescued`, { ...body, at: ago(1) });
    expect(b.status).toBe(201);
    expect(b.body).toEqual(a.body);
    expect(await audits(f.id, 'fault.rescued')).toBe(1);
    expect(await notes(s.office.client, 'fault.rescued')).toHaveLength(1);
    expect((await s.t2.client.post(`/faults/${f.id}/rescued`, body)).status).toBe(404);
  });
});

// ---------------------------------------------------------------- 3. Bakım başlatma ve arıza varış

describe('Çevrimdışı tekrar: bakım başlatma ve arıza varış (doğal olarak güvenli)', () => {
  it('bakım: ikinci başlatma aynı bakımı "resumed" döner, denetim kaydı tek; başlangıç anı telefondaki an, süre korunur', async () => {
    const s = await setup();
    const base = Date.now();
    const at = new Date(base - 40 * 60_000).toISOString();
    const body = { code: s.e.code, method: 'QR', location: HERE, at, clientId: uuid() };
    const a = await s.t1.client.post('/maintenance/start', body);
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(a.body).toMatchObject({ resumed: false });
    const b = await s.t1.client.post('/maintenance/start', body);
    expect(b.status).toBe(201);
    expect(b.body).toMatchObject({ id: a.body.id, resumed: true, locationStatus: a.body.locationStatus });
    expect(await audits(a.body.id, 'maintenance.start')).toBe(1);
    const row = async () => (await sql(`SELECT started_at, completed_at, version FROM maintenance WHERE id = $1`, [a.body.id]))[0];
    expect(new Date((await row()).started_at).toISOString()).toBe(at);
    // Başkası aynı bakımı başlatamaz (yetki/kapsam tekrar yolunda da geçerli).
    expect((await s.t2.client.post('/maintenance/start', body)).body.code).toBe('MAINTENANCE_IN_PROGRESS_BY_OTHER');

    // Çekimsizken yapılıp sonradan gelen bakım: başlatma 40 dk önce, bitiş 10 dk önce → süre 30 dk kalır.
    const completedAt = new Date(base - 10 * 60_000).toISOString();
    const done = await multipart(s.t1.client, `/maintenance/${a.body.id}/complete`, { completedAt, managerInformed: true, answers: ALL_OK, parts: [], signatureMissingReason: 'Kimse yok' });
    expect(done.status, JSON.stringify(done.body)).toBe(201);
    const r = await row();
    expect(new Date(r.completed_at).getTime() - new Date(r.started_at).getTime()).toBe(30 * 60_000);
  });

  it('bakım: gelecekteki "at" sunucu anına çekilir; 7 günden eski "at" yok sayılır', async () => {
    const s = await setup();
    const before = Date.now();
    const a = await s.t1.client.post('/maintenance/start', { code: s.e.code, method: 'QR', location: HERE, at: new Date(Date.now() + 3_600_000).toISOString() });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    const started = new Date((await sql(`SELECT started_at FROM maintenance WHERE id = $1`, [a.body.id]))[0].started_at).getTime();
    expect(started).toBeGreaterThanOrEqual(before - 1000);
    expect(started).toBeLessThanOrEqual(Date.now() + 1000);
    await s.t1.client.post(`/maintenance/${a.body.id}/cancel`);
    // 8 gün önceki "at": konum CANLI olduğundan tazelik sorunu yok; başlangıç sunucu anıdır.
    const c = await s.t2.client.post('/maintenance/start', { code: s.e2.code, method: 'QR', location: HERE, at: ago(8 * 24 * 60) });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const started2 = new Date((await sql(`SELECT started_at FROM maintenance WHERE id = $1`, [c.body.id]))[0].started_at).getTime();
    expect(started2).toBeGreaterThanOrEqual(before - 1000);
  });

  it('bakım: tek seferlik QR izniyle başlatma tekrar gönderilince izin "kullanılmış" diye reddedilmez', async () => {
    const s = await setup();
    const p = await s.t1.client.post('/field/qr-permissions', { kind: 'MAINTENANCE', code: s.e.code, reason: 'DAMAGED', clientId: uuid() });
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    expect((await s.office.client.post(`/field/qr-permissions/${p.body.id}/approve`, {})).status).toBe(201);
    const body = { code: s.e.code, method: 'MANUAL', location: HERE, qrPermissionId: p.body.id };
    const a = await s.t1.client.post('/maintenance/start', body);
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    const b = await s.t1.client.post('/maintenance/start', body);
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    expect(b.body).toMatchObject({ id: a.body.id, resumed: true });
  });

  it('arıza varış: ikinci varış aynı arızayı "resumed" döner, denetim kaydı tek; varış anı telefondaki an ([açılış, şimdi])', async () => {
    const s = await setup();
    const f = (await s.office.client.post('/faults', { elevatorId: s.e.id, description: 'Kapı kapanmıyor', assigneeId: s.t1.id, occurredAt: ago(60) })).body;
    const at = ago(20);
    const body = { faultId: f.id, method: 'QR', code: s.e.code, location: HERE, at, clientId: uuid() };
    const a = await s.t1.client.post('/faults/arrive', body);
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(a.body).toMatchObject({ id: f.id, resumed: false });
    const b = await s.t1.client.post('/faults/arrive', body);
    expect(b.status).toBe(201);
    expect(b.body).toMatchObject({ id: f.id, number: f.number, resumed: true });
    expect(await audits(f.id, 'fault.arrive')).toBe(1);
    expect(new Date((await sql(`SELECT arrived_at FROM fault WHERE id = $1`, [f.id]))[0].arrived_at).toISOString()).toBe(at);
    expect((await s.t2.client.post('/faults/arrive', body)).body.code).toBe('FAULT_ALREADY_TAKEN');

    // Açılıştan önceki "at" açılış anına çekilir.
    const f2 = (await s.office.client.post('/faults', { elevatorId: s.e2.id, description: 'Ses yapıyor', assigneeId: s.t2.id })).body;
    expect((await s.t2.client.post('/faults/arrive', { faultId: f2.id, method: 'QR', code: s.e2.code, location: HERE, at: ago(90) })).status).toBe(201);
    const r = (await sql(`SELECT arrived_at, created_at FROM fault WHERE id = $1`, [f2.id]))[0];
    expect(new Date(r.arrived_at).getTime()).toBe(new Date(r.created_at).getTime());
  });

  it('arıza varış (arızasız asansörde sahada açma): tekrar gönderimde ikinci arıza açılmaz', async () => {
    const s = await setup();
    const at = ago(15);
    const body = { method: 'QR', code: s.e.code, location: HERE, description: 'Telefonla bildirildi', at };
    const a = await s.t1.client.post('/faults/arrive', body);
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(a.body).toMatchObject({ created: true, resumed: false });
    const b = await s.t1.client.post('/faults/arrive', body);
    expect(b.status).toBe(201);
    expect(b.body).toMatchObject({ id: a.body.id, resumed: true, created: false });
    expect(await count(`fault`)).toBe(1);
    const r = (await sql(`SELECT arrived_at, created_at FROM fault WHERE id = $1`, [a.body.id]))[0];
    expect(new Date(r.created_at).toISOString()).toBe(at);
    expect(new Date(r.arrived_at).toISOString()).toBe(at);
  });
});

// ---------------------------------------------------------------- 4. Diğer saha uçları

describe('Çevrimdışı tekrar: konum kaydı, QR izni, araç ikmal talebi', () => {
  it('ilk işlemde konum kaydı: aynı konum tekrar gönderilince 409 yerine kayıtlı konum döner, denetim kaydı tek; farklı konum 409', async () => {
    const s = await setup({ located: false });
    const mId = (await s.t1.client.get(`/maintenance/scan/${s.e.code}`)).body.maintenance.id as string;
    const body = { ...HERE, at: ago(3), ref: { type: 'maintenance', id: mId }, clientId: uuid() };
    const a = await s.t1.client.post(`/field/buildings/${s.b.id}/location`, body);
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    const b = await s.t1.client.post(`/field/buildings/${s.b.id}/location`, body);
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    expect(b.body).toEqual({ ...a.body, duplicate: true });
    expect(await audits(s.b.id, 'building.location_set')).toBe(1);
    // Başka konum (başkası kaydetmiş sayılır): bugünkü gibi 409.
    const diff = await s.t1.client.post(`/field/buildings/${s.b.id}/location`, { ...body, latitude: HERE.latitude + 0.001, clientId: uuid() });
    expect(diff.status).toBe(409);
    expect(diff.body.code).toBe('LOCATION_ALREADY_SET');
    // İzinsiz kişi tekrar yoluyla konumu öğrenemez.
    await owner.post('/roles', { name: 'Sadece cari', side: 'COMPANY', permissions: ['customer.read'] });
    const plain = await createStaff(app, owner, 'Sadece cari', '0533 666 66 66');
    expect((await plain.client.post(`/field/buildings/${s.b.id}/location`, body)).status).toBe(403);
  });

  it('QR izni talebi: aynı iş için ikinci istek aynı kaydı döner; ofise bildirim ve denetim kaydı tek', async () => {
    const s = await setup();
    const body = { kind: 'MAINTENANCE', code: s.e.code, reason: 'DAMAGED', note: 'Etiket çizilmiş', clientId: uuid() };
    const a = await s.t1.client.post('/field/qr-permissions', body);
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    const b = await s.t1.client.post('/field/qr-permissions', body);
    expect(b.status).toBe(201);
    expect(b.body).toMatchObject({ id: a.body.id, status: 'PENDING', duplicate: true });
    expect(await count(`qr_permission_request`)).toBe(1);
    expect(await notes(s.office.client, 'field.qr_permission_requested')).toHaveLength(1);
    expect(await audits(a.body.id, 'field.qr_permission_request')).toBe(1);
    // Onaylandıktan sonra gelen tekrar da aynı (kullanılabilir) izni döner.
    await s.office.client.post(`/field/qr-permissions/${a.body.id}/approve`, {});
    expect((await s.t1.client.post('/field/qr-permissions', body)).body).toMatchObject({ id: a.body.id, status: 'APPROVED', duplicate: true });
  });

  it('araç ikmal talebi: aynı clientId ile ikinci istek 409 almaz, ilk yanıtı döner; stok sorumlusuna bildirim tek; başka kimlik 30 dk kuralına takılır', async () => {
    const s = await setup();
    const vehicle = (await owner.post('/depots', { type: 'VEHICLE', name: '16 ABC 123 Araç', userId: s.t1.id, plate: '16 ABC 123' })).body;
    await owner.put(`/depots/${vehicle.id}/targets`, { version: (await owner.get(`/depots/${vehicle.id}`)).body.version, items: [{ materialId: s.motor.id, target: 2 }] });
    const restock = async (c: Client) => (await notes(c, 'stock.restock_requested')).length;
    const clientId = uuid();

    const a = await s.t1.client.post('/stock/my/restock-request', { note: 'Yarın uğrarım', clientId });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(a.body).toMatchObject({ count: 1, duplicate: false });
    const b = await s.t1.client.post('/stock/my/restock-request', { note: 'Yarın uğrarım', clientId });
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    expect(b.body).toEqual({ ...a.body, duplicate: true });
    expect(await restock(owner)).toBe(1);
    expect(await audits(vehicle.id, 'stock.restock_request')).toBe(1);
    // Yeni bir talep (başka kimlik ya da kimliksiz) 30 dakika kuralına takılır.
    expect((await s.t1.client.post('/stock/my/restock-request', { clientId: uuid() })).body.code).toBe('RESTOCK_ALREADY_REQUESTED');
    expect((await s.t1.client.post('/stock/my/restock-request', {})).body.code).toBe('RESTOCK_ALREADY_REQUESTED');
    // Başkası aynı kimlikle ilk yanıtı alamaz (kendi aracı yok); izinsiz kişi 403.
    expect((await s.office.client.post('/stock/my/restock-request', { clientId })).body.code).toBe('RESTOCK_NO_VEHICLE');
    await owner.post('/roles', { name: 'Sadece cari', side: 'COMPANY', permissions: ['customer.read'] });
    const plain = await createStaff(app, owner, 'Sadece cari', '0533 666 66 66');
    expect((await plain.client.post('/stock/my/restock-request', { clientId })).status).toBe(403);
    expect(await restock(owner)).toBe(1);

    // urun-25: talep "Bekleyen araç talepleri"nde izlenir; teknisyen durumunu görür; transferle eksik kapanınca kendiliğinden kapanır.
    const open = (await owner.get('/stock/restock-requests')).body.items;
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ depot: { id: vehicle.id }, technician: { id: s.t1.id }, note: 'Yarın uğrarım', open: true, items: [{ materialId: s.motor.id, requested: 2, stillMissing: 2 }] });
    expect(JSON.stringify(open)).not.toMatch(/purchasePrice|unitCost|salePrice/);
    expect((await s.t1.client.get('/stock/my')).body.restockRequest).toMatchObject({ open: true, remaining: 1, count: 1 });
    // Yetki: teknisyen ve izinsiz kişi listeyi göremez
    expect((await s.t1.client.get('/stock/restock-requests')).status).toBe(403);
    expect((await plain.client.get('/stock/restock-requests')).status).toBe(403);
    // Kısmi transfer: hâlâ açık, kalan 1
    const central = ((await owner.get('/depots')).body as { id: string; isDefault: boolean }[]).find((d) => d.isDefault)!;
    await owner.post('/stock/movements', { type: 'IN', targetDepotId: central.id, supplier: 'T', documentNo: 'F-9', lines: [{ materialId: s.motor.id, quantity: 5 }] });
    const tr1 = await owner.post('/stock/movements', { type: 'TRANSFER', sourceDepotId: central.id, targetDepotId: vehicle.id, lines: [{ materialId: s.motor.id, quantity: 1 }] });
    expect(tr1.status, JSON.stringify(tr1.body)).toBe(201);
    expect((await owner.get('/stock/restock-requests')).body.items[0].items[0]).toMatchObject({ requested: 2, stillMissing: 1 });
    await owner.post('/stock/movements', { type: 'TRANSFER', sourceDepotId: central.id, targetDepotId: vehicle.id, lines: [{ materialId: s.motor.id, quantity: 1 }] });
    expect((await owner.get('/stock/restock-requests')).body.items).toEqual([]);
    expect((await s.t1.client.get('/stock/my')).body.restockRequest).toMatchObject({ open: false, remaining: 0 });
  });
});

describe('Çevrimdışı tekrar: sahadan ayrılma ve parça talebini geri çekme', () => {
  async function onSiteWithRequest(s: S) {
    const f = (await s.office.client.post('/faults', { elevatorId: s.e.id, description: 'Kapı kapanmıyor', assigneeId: s.t1.id, occurredAt: ago(60) })).body;
    expect((await s.t1.client.post('/faults/arrive', { faultId: f.id, method: 'QR', code: s.e.code, location: HERE, at: ago(30) })).status).toBe(201);
    const r = await multipart(s.t1.client, `/faults/${f.id}/part-requests`, { clientId: uuid(), lines: [{ materialId: s.motor.id, name: 'Kapı motoru', quantity: 1 }] });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return { f, requestId: r.body.id as string };
  }

  it('"Sonra döneceğim": ikinci istek 409 yerine aynı ayrılış anını döner, denetim kaydı tek; basıldığı an kullanılır', async () => {
    const s = await setup();
    const { f } = await onSiteWithRequest(s);
    const at = ago(5);
    const a = await s.t1.client.post(`/faults/${f.id}/leave-site`, { at, clientId: uuid() });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(a.body).toMatchObject({ ok: true, status: 'ASSIGNED', leftSiteAt: at, duplicate: false });
    const b = await s.t1.client.post(`/faults/${f.id}/leave-site`, { at: ago(1), clientId: uuid() });
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    expect(b.body).toEqual({ ...a.body, duplicate: true });
    expect(await audits(f.id, 'fault.leave_site')).toBe(1);
    // Gövdesiz eski istemci de aynı yanıtı alır.
    expect((await s.t1.client.post(`/faults/${f.id}/leave-site`)).body).toMatchObject({ leftSiteAt: at, duplicate: true });
    // Başkasının arızası 404; hiç varılmamış arızada bugünkü gibi 409.
    expect((await s.t2.client.post(`/faults/${f.id}/leave-site`, {})).status).toBe(404);
    const f2 = (await s.office.client.post('/faults', { elevatorId: s.e2.id, description: 'Ses yapıyor', assigneeId: s.t2.id })).body;
    expect((await s.t2.client.post(`/faults/${f2.id}/leave-site`, {})).body.code).toBe('FAULT_NOT_IN_PROGRESS');
  });

  it('parça talebini geri çekme: ikinci istek 409 yerine aynı talebi döner, denetim kaydı tek; başkası 404; fiyat alanı yok', async () => {
    const s = await setup();
    const { requestId } = await onSiteWithRequest(s);
    const a = await s.t1.client.post(`/fault-part-requests/${requestId}/withdraw`, { reason: 'Yanlış parça', clientId: uuid() });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(a.body).toMatchObject({ id: requestId, status: 'WITHDRAWN', duplicate: false });
    const b = await s.t1.client.post(`/fault-part-requests/${requestId}/withdraw`, { reason: 'Yanlış parça', clientId: uuid() });
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    expect(b.body).toEqual({ ...a.body, duplicate: true });
    expect(await audits(requestId, 'fault_part_request.withdraw')).toBe(1);
    expect(JSON.stringify(b.body)).not.toMatch(/unitPrice|salePrice|purchasePrice|unitCost/);
    expect((await s.t2.client.post(`/fault-part-requests/${requestId}/withdraw`, {})).status).toBe(404);
  });

  it('fiyatlanmış talebi geri çekme bugünkü gibi reddedilir (tekrar yolu yalnız kendi geri çektiği talepte)', async () => {
    const s = await setup();
    const { requestId } = await onSiteWithRequest(s);
    expect((await owner.post(`/fault-part-requests/${requestId}/send`, {})).status).toBe(201);
    expect((await s.t1.client.post(`/fault-part-requests/${requestId}/withdraw`, { clientId: uuid() })).body.code).toBe('PART_REQUEST_ALREADY_PRICED');
  });
});

// ---------------------------------------------------------------- İş emri

describe('Çevrimdışı tekrar: iş emri (adım / müşteri işi ekleme, muayene başlatma, teslim)', () => {
  async function workOrder(s: S) {
    const q = await owner.post('/quotes', {
      type: 'REVISION',
      customerId: s.c.id,
      buildingId: s.b.id,
      elevatorIds: [s.e.id],
      title: 'Kabin revizyonu',
      lines: [{ name: 'İşçilik', unit: 'HOUR', quantity: '10', unitPrice: '1000', laborCost: '500' }],
      en81Items: [{ itemId: DEFAULT_EN81_ITEMS[0]!.id, elevatorId: s.e.id, color: 'RED' }],
      customerTasks: [{ templateId: 'mt-1' }],
    });
    if (q.status !== 201) throw new Error(JSON.stringify(q.body));
    expect((await owner.post(`/quotes/${q.body.id}/send`)).status).toBe(201);
    expect((await owner.post(`/quotes/${q.body.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' })).status).toBe(201);
    const w = (await workOrderOf(owner, q.body.id)).body;
    const p = await owner.put(`/work-orders/${w.id}/plan`, { responsibleId: s.t1.id, helperIds: [], plannedStart: TODAY, plannedEnd: addDays(TODAY, 10), version: w.version });
    if (p.status !== 200) throw new Error(JSON.stringify(p.body));
    return p.body as { id: string; number: string; steps: { id: string; required: boolean; status: string }[]; customerTasks: { id: string }[] };
  }

  it('adım ekleme ve müşteri işi ekleme: aynı clientId iki kez → tek satır; başka iş emrinde aynı kimlik 409; teknisyen 403', async () => {
    const s = await setup();
    const w = await workOrder(s);
    const w2 = await workOrder(s);
    const stepId = uuid();
    const a = await s.office.client.post(`/work-orders/${w.id}/steps`, { title: 'Kuyu dibi temizliği', clientId: stepId });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(a.body.steps).toHaveLength(w.steps.length + 1);
    const b = await s.office.client.post(`/work-orders/${w.id}/steps`, { title: 'Kuyu dibi temizliği', clientId: stepId });
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    expect(b.body.id).toBe(w.id);
    expect(b.body.steps).toHaveLength(w.steps.length + 1);
    expect(b.body.steps.map((x: { id: string }) => x.id)).toEqual(a.body.steps.map((x: { id: string }) => x.id));
    expect(await audits(w.id, 'workorder.step_add')).toBe(1);
    expect((await s.office.client.post(`/work-orders/${w2.id}/steps`, { title: 'Kuyu dibi temizliği', clientId: stepId })).body.code).toBe('DUPLICATE_CLIENT_ID');
    expect((await s.t1.client.post(`/work-orders/${w.id}/steps`, { title: 'Kuyu dibi temizliği', clientId: stepId })).status).toBe(403);
    // Kimliksiz istek bugünkü gibi her seferinde ekler.
    expect((await s.office.client.post(`/work-orders/${w.id}/steps`, { title: 'Kimliksiz' })).body.steps).toHaveLength(w.steps.length + 2);

    const taskId = uuid();
    const c = await s.office.client.post(`/work-orders/${w.id}/customer-tasks`, { title: 'Makine dairesine priz', clientId: taskId });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const d = await s.office.client.post(`/work-orders/${w.id}/customer-tasks`, { title: 'Makine dairesine priz', clientId: taskId });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    expect(d.body.customerTasks).toHaveLength(w.customerTasks.length + 1);
    expect(d.body.customerTasks).toEqual(c.body.customerTasks);
    expect(await audits(w.id, 'workorder.customer_task_add')).toBe(1);
    expect((await s.office.client.post(`/work-orders/${w2.id}/customer-tasks`, { title: 'Makine dairesine priz', clientId: taskId })).body.code).toBe('DUPLICATE_CLIENT_ID');
    expect((await s.t1.client.post(`/work-orders/${w.id}/customer-tasks`, { title: 'Makine dairesine priz', clientId: taskId })).status).toBe(403);

    // Eşzamanlı iki istek: tek satır, 500 yok.
    const raceId = uuid();
    const [r1, r2] = await Promise.all([
      s.office.client.post(`/work-orders/${w2.id}/steps`, { title: 'Yarış adımı', clientId: raceId }),
      owner.post(`/work-orders/${w2.id}/steps`, { title: 'Yarış adımı', clientId: raceId }),
    ]);
    expect([r1.status, r2.status], JSON.stringify([r1.body.code, r2.body.code])).toEqual([201, 201]);
    expect(await count(`work_order_step WHERE client_id = $1`, [raceId])).toBe(1);

    // Başka firma aynı kimlikten etkilenmez (satır yalnız ilk firmada).
    expect(await count(`work_order_step WHERE client_id = $1 AND tenant_id <> (SELECT tenant_id FROM work_order WHERE id = $2)`, [stepId, w.id])).toBe(0);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.post(`/work-orders/${w.id}/steps`, { title: 'Sızma', clientId: stepId })).status).toBe(404);
  });

  it('muayene başlatma: ikinci istek aynı formu döner (tek form, tek denetim kaydı)', async () => {
    const s = await setup();
    const w = await workOrder(s);
    const a = await s.t1.client.post(`/work-orders/${w.id}/inspection/start`, { driveType: 'HYDRAULIC', clientId: uuid() });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    const b = await s.t1.client.post(`/work-orders/${w.id}/inspection/start`, { driveType: 'HYDRAULIC', clientId: uuid() });
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    expect(b.body.inspection).toEqual(a.body.inspection);
    expect(await count(`work_order_inspection WHERE work_order_id = $1`, [w.id])).toBe(1);
    expect(await audits(w.id, 'workorder.inspection_start')).toBe(1);
    expect((await s.t2.client.post(`/work-orders/${w.id}/inspection/start`, { driveType: 'HYDRAULIC' })).status).toBe(404);
  });

  it('teslim: aynı clientId ile ikinci istek 409 yerine teslim edilmiş iş emrini döner; yöneticiye SMS, cariye borç ve denetim kaydı tek', async () => {
    const s = await setup();
    const w = await workOrder(s);
    for (const st of w.steps.filter((x) => x.required && x.status === 'TODO')) {
      expect((await multipart(s.t1.client, `/work-orders/${w.id}/steps/${st.id}/mark`, { clientId: uuid(), status: 'DONE' })).status).toBe(201);
    }
    const done = await s.t1.client.post(`/work-orders/${w.id}/complete`);
    expect(done.status, JSON.stringify(done.body)).toBe(201);
    await smsCount();
    const smsBefore = sms(app).outbox.length;
    const entriesBefore = await count(`account_entry`);
    const clientId = uuid();
    const body = { receiverName: 'Ceren Yılmaz', managerInformed: true, deliveredAt: ago(2), clientId };

    const a = await multipart(s.t1.client, `/work-orders/${w.id}/deliver`, body, { field: 'signature', count: 1 });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(a.body).toMatchObject({ status: 'DELIVERED', smsSent: true, duplicate: false });
    const smsAfter = await smsCount();
    const entriesAfter = await count(`account_entry`);
    expect(smsAfter).toBe(smsBefore + 1);
    expect(entriesAfter).toBe(entriesBefore + 1);

    const b = await multipart(s.t1.client, `/work-orders/${w.id}/deliver`, body, { field: 'signature', count: 1 });
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    expect(b.body).toMatchObject({ id: w.id, status: 'DELIVERED', smsSent: true, duplicate: true, delivery: a.body.delivery });
    expect(await smsCount()).toBe(smsAfter);
    expect(await count(`account_entry`)).toBe(entriesAfter);
    expect(await audits(w.id, 'workorder.deliver')).toBe(1);
    // Teknisyen yanıtında maliyet/fiyat yok (tekrar yanıtı da aynı görünümden geçer).
    expect(JSON.stringify(b.body)).not.toMatch(/"(unitCost|laborCost|costTotal|profit|netTotal|grandTotal|unitPrice)"/);

    // Kimliksiz ya da başka kimlikli ikinci teslim bugünkü gibi reddedilir; ekipte olmayan 404.
    expect((await multipart(s.t1.client, `/work-orders/${w.id}/deliver`, { ...body, clientId: undefined }, { field: 'signature', count: 1 })).body.code).toBe('WORK_ORDER_DELIVERED');
    expect((await multipart(s.t1.client, `/work-orders/${w.id}/deliver`, { ...body, clientId: uuid() }, { field: 'signature', count: 1 })).body.code).toBe('WORK_ORDER_DELIVERED');
    expect((await multipart(s.t2.client, `/work-orders/${w.id}/deliver`, body, { field: 'signature', count: 1 })).status).toBe(404);
  });
});

// ---------------------------------------------------------------- 5. İzin ve avans

describe('Çevrimdışı tekrar: izin ve avans talebi (mevcut davranışın doğrulaması)', () => {
  it('avans talebi: aynı clientId iki kez → tek avans, ikinci yanıt aynı kimlik', async () => {
    const s = await setup();
    const clientId = uuid();
    const a = await s.t1.client.post('/advances', { amount: '6000', reason: 'Ev kirası', installments: 3, clientId });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    const b = await s.t1.client.post('/advances', { amount: '6000', reason: 'Ev kirası', installments: 3, clientId });
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    expect(b.body.id).toBe(a.body.id);
    expect(await count(`advance`)).toBe(1);
  });

  it('izin talebi: aynı clientId iki kez → tek talep, ikinci yanıt aynı kimlik', async () => {
    const s = await setup();
    const clientId = uuid();
    const day = addDays(TODAY, 30);
    const body = { type: 'ANNUAL', startDate: day, endDate: day, clientId };
    const a = await s.t1.client.post('/leave', body);
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    const b = await s.t1.client.post('/leave', body);
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    expect(b.body.id).toBe(a.body.id);
    expect(await count(`leave_request`)).toBe(1);
  });
});
