import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_WORK_HOURS } from '@artlift/shared';
import { FaultService } from '../src/faults/fault.service.js';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, sentSms, sms, startApp, pdfPaper, type Client } from './helpers.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };
const ALWAYS_OPEN = { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map(() => ({ open: true, start: '00:00', end: '23:59' })) };
const ALWAYS_CLOSED = { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map((d) => ({ ...d, open: false })) };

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

async function setup(hours = ALWAYS_OPEN) {
  await owner.put('/settings/work-hours', hours);
  const t1 = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
  const c = await owner.post('/customers', { name: 'Gençsa Sitesi' });
  const b = await owner.post('/buildings', { customerId: c.body.id, name: 'B Blok', managerName: 'Ceren', managerPhone: '0532 999 88 77', latitude: HERE.latitude, longitude: HERE.longitude });
  const e = await owner.post('/elevators', { buildingId: b.body.id, name: 'B Blok Asansör' });
  return { t1, t2, elevator: e.body, building: b.body };
}

function complete(c: Client, id: string, data: object, signature = false) {
  let req = c.agent
    .post(`/api/v1/faults/${id}/complete`)
    .set({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' })
    .field('data', JSON.stringify({ completedAt: new Date().toISOString(), runState: 'WORKING', cause: 'ORDINARY', managerInformed: true, ...data }));
  if (signature) req = req.attach('signature', PNG, { filename: 'imza.png', contentType: 'image/png' });
  return req;
}

const outbox = () => sentSms(app);

describe('Arıza: havuz, üstlenme, saha, kapatma', () => {
  it('mesai içinde havuza düşer; ilk üstlenen alır; sahada kapatılır; asansör durumu ve imzasız SMS', async () => {
    const { t1, t2, elevator } = await setup();
    const f = await owner.post('/faults', { elevatorId: elevator.id, description: 'Kapı kapanmıyor', reporterName: 'Kapıcı', reporterPhone: '0532 444 55 66' });
    expect(f.status).toBe(201);
    expect(f.body).toMatchObject({ status: 'OPEN', assigneeId: null, outOfHours: false });
    expect(f.body.number).toMatch(/^AR-\d{4}-0001$/);
    expect((await owner.get(`/elevators/${elevator.id}`)).body.runState).toBe('NOT_WORKING');

    // Havuz ve bildirim
    expect((await t2.client.get('/faults/mine')).body.pool).toHaveLength(1);
    const notes = await t2.client.get('/notifications');
    expect(notes.body.items[0]).toMatchObject({ type: 'fault.new', title: 'notifications.fault.new' });

    expect((await t1.client.post(`/faults/${f.body.id}/claim`)).status).toBe(201);
    const taken = await t2.client.post(`/faults/${f.body.id}/claim`);
    expect(taken.body.code).toBe('FAULT_ALREADY_TAKEN');
    expect((await t2.client.get(`/faults/${f.body.id}`)).status).toBe(404);

    // Sahaya varış (QR + konum) ve kapatma
    const arrive = await t1.client.post('/faults/arrive', { code: elevator.code, method: 'QR', location: HERE, faultId: f.body.id });
    expect(arrive.body).toMatchObject({ id: f.body.id, created: false, locationStatus: 'VERIFIED' });
    expect((await complete(t1.client, f.body.id, { managerInformed: false })).body.fields.managerInformed).toBe('errors.manager_informed_required');
    const done = await complete(t1.client, f.body.id, { runState: 'WAITING_PARTS', cause: 'ORDINARY', faultyItems: ['f-1', 'yok'], note: 'Kilit değişecek' });
    expect(done.status).toBe(201);

    const got = await owner.get(`/faults/${f.body.id}`);
    expect(got.body).toMatchObject({ status: 'RESOLVED', runState: 'WAITING_PARTS', faultyItems: ['f-1'], managerInformed: true });
    expect((await owner.get(`/elevators/${elevator.id}`)).body.runState).toBe('WAITING_PARTS');

    // İmza alınamadı: yöneticiye forma bağlantıyla SMS; bağlantı oturumsuz PDF açar.
    // (Yöneticiye önce ofisin açtığı arıza için "arızanız alındı" SMS'i gitmişti; 18.12.2026.)
    const msg = (await outbox()).find((m) => m.phone === '+905329998877' && !/arıza kaydınız alındı/.test(m.text));
    expect(msg?.text).toMatch(/İmza alınamadı/);
    const token = /\/f\/([\w-]+)/.exec(msg!.text)![1]!;
    const pub = await request(app.getHttpServer()).get(`/api/v1/public/forms/${token}/pdf`).set('x-tenant', 'artlift');
    expect(pub.status).toBe(200);
    expect(pub.headers['content-type']).toBe('application/pdf');
    // Kısa bağlantı telefonda okunur sayfaya yönlendirir; sayfanın verisinde iç bilgi yok (Cenk 23.12.2026).
    const open = await request(app.getHttpServer()).get(`/api/v1/public/forms/${token}`).set('x-tenant', 'artlift');
    expect(open.status).toBe(302);
    expect(open.headers.location).toBe(`/belge/${token}`);
    const view = await request(app.getHttpServer()).get(`/api/v1/public/forms/${token}/view`).set('x-tenant', 'artlift');
    expect(view.status).toBe(200);
    expect(view.body).toMatchObject({ kind: 'fault', number: f.body.number, title: 'Arıza Formu' });
    expect(JSON.stringify(view.body)).not.toMatch(/internalNote|openedBy|\+90/);
    // Bilinmeyen anahtar ve mesaj şablonu denemesindeki örnek bağlantı.
    expect((await request(app.getHttpServer()).get('/api/v1/public/forms/abcdefghijklmnop/view').set('x-tenant', 'artlift')).status).toBe(404);
    const sample = await request(app.getHttpServer()).get('/api/v1/public/forms/ornek-bakim-formu/view').set('x-tenant', 'artlift');
    expect(sample.body).toMatchObject({ kind: 'maintenance', sample: true });
    expect((await owner.get(`/faults/${f.body.id}/pdf`)).status).toBe(200);
    expect(await pdfPaper(owner, `/faults/${f.body.id}/pdf`)).toBe('A4');
  });

  it('mesai dışında nöbetçiye düşer ve SMS gider; nöbetçi yoksa yetkililere SMS gider', async () => {
    const { t1, elevator } = await setup(ALWAYS_CLOSED);
    const f1 = await owner.post('/faults', { elevatorId: elevator.id, description: 'Gece arızası' });
    expect(f1.body).toMatchObject({ status: 'OPEN', outOfHours: true });
    expect((await outbox()).some((m) => m.phone === OWNER.phone && /nöbetçi atanmamış/.test(m.text))).toBe(true);

    const now = (await owner.get('/on-call/now')).body;
    await owner.put(`/on-call/${now.weekStart}`, { userId: t1.id });
    const f2 = await owner.post('/faults', { elevatorId: elevator.id, description: 'Gece arızası 2' });
    expect(f2.body).toMatchObject({ status: 'ASSIGNED', assigneeId: t1.id });
    expect((await outbox()).some((m) => m.phone === '+905331111111' && /Nöbet arızası/.test(m.text))).toBe(true);
    expect((await t1.client.get('/faults/mine')).body.mine).toHaveLength(1);
  });

  it('mahsur kalma (mesai dışı): nöbetçi/yetkililere BİR KEZ SMS, tekrarlar uygulama bildirimi, üstlenilince yöneticiye "ekip yolda"', async () => {
    const { t1, elevator } = await setup(ALWAYS_CLOSED);
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const cfg = (await owner.get('/settings/faults')).body;
    expect(cfg.checklist[0].items).toHaveLength(15);
    await owner.put('/settings/faults', { ...cfg, alertUserIds: [office.id] });

    const f = await owner.post('/faults', { elevatorId: elevator.id, description: 'Kabinde kişi var', trapped: true });
    expect((await outbox()).filter((m) => m.phone === '+905334444444' && /MAHSUR/.test(m.text))).toHaveLength(1);
    expect((await t1.client.get('/notifications')).body.items[0].type).toBe('fault.trapped');

    const svc = app.get(FaultService);
    expect(await svc.escalate(new Date(Date.now() + 2 * 60_000))).toBe(0);
    const before = (await office.client.get('/notifications')).body.items.filter((n: { type: string }) => n.type === 'fault.trapped').length;
    expect(await svc.escalate(new Date(Date.now() + 6 * 60_000))).toBe(1);
    // 18.12.2026 (Cenk): SMS tekrarlanmaz; yetkiliye yeniden uygulama bildirimi gider.
    expect((await outbox()).filter((m) => m.phone === '+905334444444' && /MAHSUR/.test(m.text))).toHaveLength(1);
    expect((await office.client.get('/notifications')).body.items.filter((n: { type: string }) => n.type === 'fault.trapped').length).toBe(before + 1);

    await t1.client.post(`/faults/${f.body.id}/claim`);
    expect((await outbox()).some((m) => m.phone === '+905329998877' && /yola çıktı/.test(m.text))).toBe(true);
    expect(await svc.escalate(new Date(Date.now() + 20 * 60_000))).toBe(0);
    expect((await owner.get('/faults?trapped=true')).body.items[0].assignee.id).toBe(t1.id);
  });

  it('mahsur kalma (mesai içi): personele SMS gitmez; acil uygulama bildirimi tekrarlanır', async () => {
    const { t1, t2, elevator } = await setup(ALWAYS_OPEN);
    const f = await owner.post('/faults', { elevatorId: elevator.id, description: 'Kabinde kişi var', trapped: true });
    expect(f.body.status).toBe('OPEN');
    // Üst bant sayısı (tasarım 27. tur): açık mahsur arızalar ayrıca sayılır.
    expect((await owner.get('/faults')).body.counts).toMatchObject({ OPEN: 1, TRAPPED: 1, AWAITING_PARTS: 0 });
    expect((await outbox()).filter((m) => /MAHSUR/.test(m.text))).toHaveLength(0);
    const before = (await t2.client.get('/notifications')).body.items.filter((n: { type: string }) => n.type === 'fault.trapped').length;
    expect(before).toBe(1);
    expect(await app.get(FaultService).escalate(new Date(Date.now() + 6 * 60_000))).toBe(1);
    expect((await outbox()).filter((m) => /MAHSUR/.test(m.text))).toHaveLength(0);
    expect((await t1.client.get('/notifications')).body.items.filter((n: { type: string }) => n.type === 'fault.trapped')).toHaveLength(2);
  });

  it('sahada telefonla gelen bildirim: QR ile yeni arıza açılır; varış geri alınınca iptal olur; tekrarlayan sayılır', async () => {
    const { t1, elevator } = await setup();
    const a = await t1.client.post('/faults/arrive', { code: elevator.code, method: 'QR', location: HERE, description: 'Yönetici aradı' });
    expect(a.body).toMatchObject({ created: true, resumed: false });
    expect((await t1.client.get(`/faults/${a.body.id}`)).body).toMatchObject({ source: 'FIELD', status: 'IN_PROGRESS', assignMethod: 'FIELD' });
    expect((await t1.client.post(`/faults/${a.body.id}/undo-arrive`)).body).toEqual({ ok: true, cancelled: true });

    const b = await t1.client.post('/faults/arrive', { code: elevator.code, method: 'QR', location: HERE });
    await complete(t1.client, b.body.id, {}, true);
    await owner.post('/faults', { elevatorId: elevator.id, description: 'Yine bozuldu' });
    const list = await owner.get('/faults');
    expect(list.body.items[0].recentCount).toBe(1);
    expect(list.body.counts.OPEN).toBe(1);
  });

  it('yetki: teknisyen ofis listesini görmez ve atayamaz; ofis atar/iptal eder ama sahaya varamaz; firmalar ayrı', async () => {
    const { t1, t2, elevator } = await setup();
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const f = await office.client.post('/faults', { elevatorId: elevator.id, description: 'Ses yapıyor' });
    expect(f.status).toBe(201);
    expect((await t1.client.get('/faults')).status).toBe(403);
    expect((await t1.client.post(`/faults/${f.body.id}/assign`, { userId: t2.id })).status).toBe(403);
    expect((await t1.client.post('/faults', { elevatorId: elevator.id, description: 'Teknisyen de açabilir' })).status).toBe(201);
    expect((await t1.client.post('/faults', { elevatorId: elevator.id, description: 'Atamalı açma', assigneeId: t2.id })).status).toBe(403);

    expect((await office.client.post(`/faults/${f.body.id}/assign`, { userId: t2.id })).status).toBe(201);
    expect((await t2.client.get('/notifications')).body.items.some((n: { type: string }) => n.type === 'fault.assigned')).toBe(true);
    expect((await office.client.post('/faults/arrive', { code: elevator.code, method: 'QR', location: HERE })).status).toBe(403);
    expect((await office.client.post(`/faults/${f.body.id}/cancel`, { reason: 'Mükerrer kayıt' })).status).toBe(201);
    expect((await office.client.get(`/faults/${f.body.id}`)).body.status).toBe('CANCELLED');

    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get(`/faults/${f.body.id}`)).status).toBe(404);
    expect((await other.post('/faults', { elevatorId: elevator.id, description: 'Başka firmadan' })).body.code).toBe('ELEVATOR_NOT_FOUND');
  });

  it('saha 19.12 (hata 12): teknisyenin açtığı arıza kendine atanır (mesai dışında da); başkasına atayamaz; ofis açınca havuz', async () => {
    const { t1, t2, elevator } = await setup(ALWAYS_CLOSED);
    const f = await t1.client.post('/faults', { elevatorId: elevator.id, description: 'Bakımda fark ettim: kapı sürtüyor' });
    expect(f.status).toBe(201);
    expect(f.body).toMatchObject({ status: 'ASSIGNED', assigneeId: t1.id });
    const got = await t1.client.get(`/faults/${f.body.id}`);
    expect(got.status).toBe(200);
    expect(got.body).toMatchObject({ assignMethod: 'CLAIM', assignee: { id: t1.id } });
    expect((await t1.client.get('/faults/mine')).body.mine.map((x: { id: string }) => x.id)).toContain(f.body.id);
    // Kendine bildirim ve SMS gitmez; havuza düşmediği için diğer teknisyene de "yeni arıza" gitmez.
    expect((await t1.client.get('/notifications')).body.items.filter((n: { type: string }) => n.type.startsWith('fault.'))).toHaveLength(0);
    expect((await t2.client.get('/notifications')).body.items.filter((n: { type: string }) => n.type === 'fault.new')).toHaveLength(0);
    expect((await outbox()).filter((m) => m.phone === '+905331111111')).toHaveLength(0);
    // Atama yetkisi olmadan başkasına atayamaz; ofis listesi yine kapalı.
    expect((await t1.client.post('/faults', { elevatorId: elevator.id, description: 'Deneme', assigneeId: t2.id })).status).toBe(403);
    expect((await t1.client.get('/faults')).status).toBe(403);
    // Ofisin açtığı arıza (atama yetkisi var) kendine atanmaz: mesai dışında nöbetçi yoksa havuza düşer.
    const office = await owner.post('/faults', { elevatorId: elevator.id, description: 'Telefonla geldi' });
    expect(office.body.assigneeId).toBeNull();
  });

  it('ofisten arızayı gider (18.12): çalışıyor / servis dışı / parça bekleniyor; teknisyen yapamaz; cari geçmişi ve parça bekleyen asansörler', async () => {
    const { t1, elevator, building } = await setup();
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const e2 = (await owner.post('/elevators', { buildingId: building.id, name: 'B Blok Yük' })).body;
    const a = await office.client.post('/faults', { elevatorId: elevator.id, description: 'Kapı kapanmıyor' });
    const b = await office.client.post('/faults', { elevatorId: e2.id, description: 'Motor sesi' });

    expect((await t1.client.post(`/faults/${a.body.id}/office-resolve`, { runState: 'WORKING', cause: 'ORDINARY', note: 'Telefonda çözüldü' })).status).toBe(403);
    expect((await office.client.post(`/faults/${a.body.id}/office-resolve`, { runState: 'WORKING', cause: 'ORDINARY', note: '' })).status).toBe(422);
    const r = await office.client.post(`/faults/${a.body.id}/office-resolve`, { runState: 'WORKING', cause: 'ORDINARY', note: 'Ayar yapıldı', technicianId: t1.id });
    expect(r.status).toBe(201);
    const done = (await office.client.get(`/faults/${a.body.id}`)).body;
    expect(done).toMatchObject({ status: 'RESOLVED', runState: 'WORKING', note: 'Ayar yapıldı', officeClosedBy: { id: office.id } });
    expect(done.assignee.id).toBe(t1.id);
    expect((await owner.get(`/elevators/${elevator.id}`)).body.runState).toBe('WORKING');
    expect((await office.client.post(`/faults/${a.body.id}/office-resolve`, { runState: 'WORKING', cause: 'ORDINARY', note: 'tekrar' })).body.code).toBe('FAULT_CLOSED');

    await office.client.post(`/faults/${b.body.id}/office-resolve`, { runState: 'WAITING_PARTS', cause: 'ORDINARY', note: 'Kontaktör siparişte' });
    const waiting = (await owner.get('/elevators?runState=WAITING_PARTS')).body.items.map((x: { id: string }) => x.id);
    expect(waiting).toEqual([e2.id]);

    const hist = (await owner.get(`/faults?tab=resolved&customerId=${building.customerId}`)).body.items.map((x: { id: string }) => x.id);
    expect(hist.sort()).toEqual([a.body.id, b.body.id].sort());
    const otherCustomer = (await owner.post('/customers', { name: 'Başka Cari' })).body;
    expect((await owner.get(`/faults?tab=resolved&customerId=${otherCustomer.id}`)).body.items).toHaveLength(0);
  });

  it('öncelik (tasarım 34. tur): mahsur > acil > normal sırası; ofis değiştirir, teknisyen değiştiremez; mahsurda acil olmaz', async () => {
    const { t1, elevator } = await setup();
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const normal = await office.client.post('/faults', { elevatorId: elevator.id, description: 'Normal arıza' });
    const urgent = await office.client.post('/faults', { elevatorId: elevator.id, description: 'Acil arıza', urgent: true });
    const trapped = await office.client.post('/faults', { elevatorId: elevator.id, description: 'Mahsur', trapped: true, urgent: true });
    expect(urgent.status).toBe(201);
    const order = (await office.client.get('/faults?tab=open')).body;
    expect(order.items.map((f: { description: string }) => f.description)).toEqual(['Mahsur', 'Acil arıza', 'Normal arıza']);
    expect(order.items[0]).toMatchObject({ trapped: true, urgent: false });
    expect(order.counts).toMatchObject({ TRAPPED: 1, URGENT: 1 });
    expect((await office.client.get('/faults?tab=open&urgent=true')).body.items.map((f: { id: string }) => f.id)).toEqual([urgent.body.id]);
    // Teknisyenin listesinde de acil önce gelir
    expect((await t1.client.get('/faults/mine')).body.pool.map((f: { description: string }) => f.description)).toEqual(['Mahsur', 'Acil arıza', 'Normal arıza']);

    expect((await t1.client.post(`/faults/${normal.body.id}/priority`, { urgent: true })).status).toBe(403);
    expect((await office.client.post(`/faults/${normal.body.id}/priority`, { urgent: true })).status).toBe(201);
    expect((await office.client.get(`/faults/${normal.body.id}`)).body.urgent).toBe(true);
    expect((await office.client.post(`/faults/${trapped.body.id}/priority`, { urgent: true })).body.code).toBe('FAULT_TRAPPED');
    expect((await office.client.post(`/faults/${urgent.body.id}/priority`, { urgent: false })).status).toBe(201);
    expect((await office.client.get(`/faults/${urgent.body.id}`)).body.urgent).toBe(false);
    await office.client.post(`/faults/${normal.body.id}/cancel`, { reason: 'Mükerrer kayıt' });
    expect((await office.client.post(`/faults/${normal.body.id}/priority`, { urgent: false })).body.code).toBe('FAULT_CLOSED');
  });
});

describe('Bakımda imzasız kayıt', () => {
  it('imza yoksa yöneticiye bakım formu bağlantısı SMS ile gider; cari SMS kapattıysa gitmez', async () => {
    const { t1, elevator, building } = await setup();
    await owner.patch(`/elevators/${elevator.id}`, { version: elevator.version, maintenanceTechnicianId: t1.id });
    const start = await t1.client.post('/maintenance/start', { code: elevator.code, method: 'QR', location: HERE });
    const detail = await t1.client.get(`/maintenance/${start.body.id}`);
    const answers = Object.fromEntries((detail.body.checklist as { items: { id: string }[] }[]).flatMap((g) => g.items.map((i) => [i.id, 'OK'])));
    const r = await t1.client.agent
      .post(`/api/v1/maintenance/${start.body.id}/complete`)
      .set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' })
      .field('data', JSON.stringify({ completedAt: new Date().toISOString(), answers, managerInformed: true }));
    expect(r.status).toBe(201);
    const msg = (await outbox()).find((m) => m.phone === '+905329998877');
    expect(msg?.text).toMatch(/bakımı .* yapıldı/);
    expect((await owner.get(`/maintenance/${start.body.id}`)).body.managerSmsAt).not.toBeNull();

    // Cari SMS istemiyorsa gönderilmez.
    const cust = await owner.get(`/customers/${building.customerId}`);
    await owner.patch(`/customers/${building.customerId}`, { version: cust.body.version, smsEnabled: false });
    sms(app).outbox.length = 0;
    const f = await owner.post('/faults', { elevatorId: elevator.id, description: 'SMS kapalı cari' });
    await t1.client.post('/faults/arrive', { code: elevator.code, method: 'QR', location: HERE, faultId: f.body.id });
    await complete(t1.client, f.body.id, {});
    expect((await outbox()).filter((m) => m.phone === '+905329998877')).toHaveLength(0);
  });
});

describe('Arıza iptali: asansör durumu (19.12.2026)', () => {
  it('"Hatalı ihbar" iptali asansörü önceki durumuna döndürür; başka açık arıza varsa dokunmaz', async () => {
    const { elevator } = await setup();
    const get = async () => (await owner.get(`/elevators/${elevator.id}`)).body.runState;
    const a = await owner.post('/faults', { elevatorId: elevator.id, description: 'Asansör durdu', reporterName: 'Kapıcı' });
    expect(await get()).toBe('NOT_WORKING');
    const b = await owner.post('/faults', { elevatorId: elevator.id, description: 'Aynı arıza tekrar', reporterName: 'Sakin' });
    // İkinci arıza açıkken ilki iptal: asansör çalışmıyor kalır.
    expect((await owner.post(`/faults/${b.body.id}/cancel`, { reason: 'Hatalı ihbar' })).status).toBe(201);
    expect(await get()).toBe('NOT_WORKING');
    // Son açık arıza da iptal: asansör çalışıyor olur, işlem geçmişine yazılır.
    expect((await owner.post(`/faults/${a.body.id}/cancel`, { reason: 'Asansör çalıştı' })).status).toBe(201);
    expect(await get()).toBe('WORKING');
    const log = await owner.get(`/audit-logs?entityType=elevator&entityId=${elevator.id}`);
    expect(JSON.stringify(log.body)).toContain('elevator.run_state_restored');
  });

  it('"Çalışıyor" işaretlenmeden açılan arızanın iptali ve başka arızayla "Servis dışı" kalan asansör değişmez', async () => {
    const { elevator } = await setup();
    const get = async () => (await owner.get(`/elevators/${elevator.id}`)).body.runState;
    const w = await owner.post('/faults', { elevatorId: elevator.id, description: 'Ses yapıyor', reporterName: 'Kapıcı', notWorking: false });
    expect(await get()).toBe('WORKING');
    await owner.post(`/faults/${w.body.id}/cancel`, { reason: 'Hatalı ihbar' });
    expect(await get()).toBe('WORKING');

    const a = await owner.post('/faults', { elevatorId: elevator.id, description: 'Durdu', reporterName: 'Kapıcı' });
    const b = await owner.post('/faults', { elevatorId: elevator.id, description: 'Durdu (mükerrer)', reporterName: 'Sakin' });
    await owner.post(`/faults/${b.body.id}/office-resolve`, { runState: 'NOT_WORKING', cause: 'ORDINARY', note: 'Motor yandı' });
    await owner.post(`/faults/${a.body.id}/cancel`, { reason: 'Mükerrer kayıt' });
    expect(await get()).toBe('NOT_WORKING');
  });
});

/** Denetim 24.12.2026, mimari-10: ana sayfa yalnız ilk 5 arızayı ister; mahsur sayısı sayfadaki satırlardan değil sayımdan gelir. */
describe('mimari-10: açık arıza sayıları sayfa boyundan bağımsız', () => {
  it('limit küçük olsa da mahsur ve açık sayıları tümünü sayar', async () => {
    const { building } = await setup();
    for (let i = 0; i < 4; i++) {
      const e = await owner.post('/elevators', { buildingId: building.id, name: `Asansör ${i}` });
      expect((await owner.post('/faults', { elevatorId: e.body.id, description: `Mahsur ${i}`, trapped: i < 3 })).status).toBe(201);
    }
    const page = (await owner.get('/faults?tab=open&limit=2')).body;
    expect(page.items).toHaveLength(2);
    expect(page.nextCursor).toBeTruthy();
    expect(page.counts.TRAPPED).toBe(3);
    expect(page.counts.OPEN + page.counts.ASSIGNED + page.counts.IN_PROGRESS).toBe(4);
  });
});
