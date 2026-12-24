import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_WORK_HOURS } from '@artlift/shared';
import { FaultService } from '../src/faults/fault.service.js';
import { createStaff, loginAs, OWNER, resetData, sentSms, sms, startApp, type Client } from './helpers.js';

/**
 * Denetim 24.12.2026 (backend-saha-01, -02, -07): nöbetçi yanıt vermezse tekrar uyarısı ve "yanıt vermedi" SMS'i;
 * mesai dışında elle atanan teknisyene SMS; işi üzerinden alınan teknisyene bildirim.
 */
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };
const ALWAYS_OPEN = { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map(() => ({ open: true, start: '00:00', end: '23:59' })) };
const ALWAYS_CLOSED = { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map((d) => ({ ...d, open: false })) };
const MIN = 60_000;
const T1 = '+905331111111';
const T2 = '+905332222222';
const OFFICE = '+905334444444';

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
  const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
  const cfg = (await owner.get('/settings/faults')).body;
  await owner.put('/settings/faults', { ...cfg, alertUserIds: [office.id] });
  const c = await owner.post('/customers', { name: 'Gençsa Sitesi' });
  const b = await owner.post('/buildings', { customerId: c.body.id, name: 'B Blok', managerName: 'Ceren', managerPhone: '0532 999 88 77', latitude: HERE.latitude, longitude: HERE.longitude });
  const e = await owner.post('/elevators', { buildingId: b.body.id, name: 'B Blok Asansör' });
  return { t1, t2, office, elevator: e.body };
}

async function onCall(userId: string) {
  const now = (await owner.get('/on-call/now')).body;
  expect((await owner.put(`/on-call/${now.weekStart}`, { userId })).status).toBe(200);
}

const notes = async (c: Client, type: string) => (await c.get('/notifications')).body.items.filter((n: { type: string }) => n.type === type);
const smsTo = async (phone: string, re: RegExp) => (await sentSms(app)).filter((m) => m.phone === phone && re.test(m.text));

describe('backend-saha-01: nöbetçiye kendiliğinden atanan mahsur arıza "üstlenildi" sayılmaz', () => {
  it('nöbetçi yanıt vermezse uyarı tekrarlanır ve yetkililere bir kez "yanıt vermedi" SMS\'i gider', async () => {
    const { t1, office, elevator } = await setup(ALWAYS_CLOSED);
    await onCall(t1.id);
    const f = await owner.post('/faults', { elevatorId: elevator.id, description: 'Kabinde kişi var', trapped: true });
    expect(f.body).toMatchObject({ status: 'ASSIGNED', assigneeId: t1.id, outOfHours: true });
    expect(await smsTo(T1, /MAHSUR/)).toHaveLength(1);
    expect(await smsTo(OFFICE, /MAHSUR/)).toHaveLength(1);
    expect(await notes(t1.client, 'fault.trapped')).toHaveLength(1);
    const officeBefore = (await notes(office.client, 'fault.trapped')).length;

    const svc = app.get(FaultService);
    // Süre dolmadan tekrar yok.
    expect(await svc.escalate(new Date(Date.now() + 2 * MIN))).toBe(0);
    expect(await smsTo(OFFICE, /YANIT VERMEDİ/)).toHaveLength(0);

    // 5 dakika geçti, nöbetçi "Gördüm" demedi: nöbetçiye ve yetkiliye yeniden uygulama bildirimi + yetkiliye ikinci SMS.
    expect(await svc.escalate(new Date(Date.now() + 6 * MIN))).toBe(1);
    expect(await notes(t1.client, 'fault.trapped')).toHaveLength(2);
    expect(await notes(office.client, 'fault.trapped')).toHaveLength(officeBefore + 1);
    const second = await smsTo(OFFICE, /YANIT VERMEDİ/);
    expect(second).toHaveLength(1);
    expect(second[0]!.text).toContain(f.body.number);
    // İkinci SMS nöbetçiye gitmez (o ilk SMS'i aldı; tekrar uygulama bildirimidir).
    expect(await smsTo(T1, /YANIT VERMEDİ/)).toHaveLength(0);

    // Sonraki tekrarlarda bildirim sürer, SMS bir daha gitmez.
    expect(await svc.escalate(new Date(Date.now() + 12 * MIN))).toBe(1);
    expect(await notes(t1.client, 'fault.trapped')).toHaveLength(3);
    expect(await smsTo(OFFICE, /YANIT VERMEDİ/)).toHaveLength(1);
    const log = await owner.get(`/audit-logs?entityType=fault&entityId=${f.body.id}`);
    expect(log.body.items.filter((i: { action: string }) => i.action === 'fault.unseen_sms')).toHaveLength(1);
  });

  it('nöbetçi "Gördüm" deyince tekrar uyarıları ve ikinci SMS durur', async () => {
    const { t1, elevator } = await setup(ALWAYS_CLOSED);
    await onCall(t1.id);
    const f = await owner.post('/faults', { elevatorId: elevator.id, description: 'Kabinde kişi var', trapped: true });
    expect((await t1.client.post(`/faults/${f.body.id}/seen`)).status).toBe(201);
    const svc = app.get(FaultService);
    expect(await svc.escalate(new Date(Date.now() + 6 * MIN))).toBe(0);
    expect(await notes(t1.client, 'fault.trapped')).toHaveLength(1);
    expect(await smsTo(OFFICE, /YANIT VERMEDİ/)).toHaveLength(0);
  });

  it('"Yola çıktım" ve sahaya varış da yanıt sayılır', async () => {
    const { t1, elevator } = await setup(ALWAYS_CLOSED);
    await onCall(t1.id);
    const svc = app.get(FaultService);
    const f1 = await owner.post('/faults', { elevatorId: elevator.id, description: 'Mahsur 1', trapped: true });
    expect((await t1.client.post(`/faults/${f1.body.id}/depart`)).status).toBe(201);
    expect(await svc.escalate(new Date(Date.now() + 6 * MIN))).toBe(0);
    expect((await owner.post(`/faults/${f1.body.id}/cancel`, { reason: 'Deneme' })).status).toBe(201);

    const f2 = await owner.post('/faults', { elevatorId: elevator.id, description: 'Mahsur 2', trapped: true });
    const a = await t1.client.post('/faults/arrive', { code: elevator.code, method: 'QR', location: HERE, faultId: f2.body.id });
    expect(a.status).toBe(201);
    expect(await svc.escalate(new Date(Date.now() + 6 * MIN))).toBe(0);
    expect(await smsTo(OFFICE, /YANIT VERMEDİ/)).toHaveLength(0);
  });

  it('yolcular kurtarılınca ve arıza iptal edilince tekrar durur; mahsur olmayan nöbet arızası tekrarlanmaz', async () => {
    const { t1, elevator } = await setup(ALWAYS_CLOSED);
    await onCall(t1.id);
    const svc = app.get(FaultService);
    const normal = await owner.post('/faults', { elevatorId: elevator.id, description: 'Gece arızası' });
    expect(normal.body.status).toBe('ASSIGNED');
    expect(await svc.escalate(new Date(Date.now() + 6 * MIN))).toBe(0);

    const f = await owner.post('/faults', { elevatorId: elevator.id, description: 'Kabinde kişi var', trapped: true });
    expect((await owner.post(`/faults/${f.body.id}/rescued`, {})).status).toBe(201);
    expect(await svc.escalate(new Date(Date.now() + 6 * MIN))).toBe(0);
    expect(await smsTo(OFFICE, /YANIT VERMEDİ/)).toHaveLength(0);
  });

  it('ofisin elle atadığı mahsur arızada da teknisyen görene kadar uyarı tekrarlanır; devirde sayaç yeniden başlar', async () => {
    const { t1, t2, elevator } = await setup(ALWAYS_CLOSED);
    const svc = app.get(FaultService);
    const f = await owner.post('/faults', { elevatorId: elevator.id, description: 'Kabinde kişi var', trapped: true, assigneeId: t1.id });
    expect(f.body).toMatchObject({ status: 'ASSIGNED', assigneeId: t1.id });
    expect(await svc.escalate(new Date(Date.now() + 6 * MIN))).toBe(1);
    expect(await notes(t1.client, 'fault.trapped')).toHaveLength(2);
    // Başka teknisyene devredildi: yeni kişi görene kadar ona tekrarlanır, eskisine gitmez.
    expect((await owner.post(`/faults/${f.body.id}/assign`, { userId: t2.id })).status).toBe(201);
    const t2Before = (await notes(t2.client, 'fault.trapped')).length;
    expect(await svc.escalate(new Date(Date.now() + 2 * MIN))).toBe(0);
    expect(await svc.escalate(new Date(Date.now() + 6 * MIN))).toBe(1);
    expect(await notes(t2.client, 'fault.trapped')).toHaveLength(t2Before + 1);
    expect(await notes(t1.client, 'fault.trapped')).toHaveLength(2);
  });

  it('mesai içi: elle atanan mahsur arızada yetkililere "yanıt vermedi" SMS\'i gitmez (mesai içi SMS kuralı değişmedi)', async () => {
    const { t1, elevator } = await setup(ALWAYS_OPEN);
    const svc = app.get(FaultService);
    await owner.post('/faults', { elevatorId: elevator.id, description: 'Kabinde kişi var', trapped: true, assigneeId: t1.id });
    expect(await svc.escalate(new Date(Date.now() + 6 * MIN))).toBe(1);
    expect(await svc.escalate(new Date(Date.now() + 12 * MIN))).toBe(1);
    expect((await sentSms(app)).filter((m) => /YANIT VERMEDİ|ÜSTLENİLMEDİ/.test(m.text))).toHaveLength(0);
  });
});

describe('backend-saha-02: mesai dışında elle atanan teknisyene SMS', () => {
  it('arıza açılırken elle atanan kişiye SMS gider; mesai içinde gitmez', async () => {
    const { t1, elevator } = await setup(ALWAYS_CLOSED);
    const f = await owner.post('/faults', { elevatorId: elevator.id, description: 'Gece arızası', assigneeId: t1.id });
    expect(f.body).toMatchObject({ status: 'ASSIGNED', assigneeId: t1.id, outOfHours: true });
    const got = await smsTo(T1, /Size arıza atandı/);
    expect(got).toHaveLength(1);
    expect(got[0]!.text).toContain(f.body.number);

    await owner.put('/settings/work-hours', ALWAYS_OPEN);
    sms(app).outbox.length = 0;
    await owner.post('/faults', { elevatorId: elevator.id, description: 'Gündüz arızası', assigneeId: t1.id });
    expect((await sentSms(app)).filter((m) => m.phone === T1)).toHaveLength(0);
  });

  it('mahsur kalmada elle atanan kişi SMS listesine eklenir (yetkililerle birlikte)', async () => {
    const { t1, t2, elevator } = await setup(ALWAYS_CLOSED);
    await onCall(t2.id);
    await owner.post('/faults', { elevatorId: elevator.id, description: 'Kabinde kişi var', trapped: true, assigneeId: t1.id });
    expect(await smsTo(T1, /MAHSUR/)).toHaveLength(1);
    expect(await smsTo(OFFICE, /MAHSUR/)).toHaveLength(1);
  });

  it('sonradan "Ata / Devret" ile atanan kişiye mesai dışında SMS gider; mesai içinde gitmez', async () => {
    const { t1, t2, elevator } = await setup(ALWAYS_CLOSED);
    const f = await owner.post('/faults', { elevatorId: elevator.id, description: 'Gece arızası' });
    expect(f.body.status).toBe('OPEN');
    expect((await owner.post(`/faults/${f.body.id}/assign`, { userId: t1.id })).status).toBe(201);
    expect(await smsTo(T1, /Size arıza atandı/)).toHaveLength(1);
    // Devir: yeni kişiye de gider.
    expect((await owner.post(`/faults/${f.body.id}/assign`, { userId: t2.id })).status).toBe(201);
    expect(await smsTo(T2, /Size arıza atandı/)).toHaveLength(1);
    expect(await smsTo(T1, /Size arıza atandı/)).toHaveLength(1);

    // Mahsur arızanın devrinde mahsur SMS'i.
    const tr = await owner.post('/faults', { elevatorId: elevator.id, description: 'Kabinde kişi var', trapped: true });
    sms(app).outbox.length = 0;
    await sentSms(app);
    sms(app).outbox.length = 0;
    expect((await owner.post(`/faults/${tr.body.id}/assign`, { userId: t2.id })).status).toBe(201);
    expect(await smsTo(T2, /MAHSUR/)).toHaveLength(1);

    await owner.put('/settings/work-hours', ALWAYS_OPEN);
    const g = await owner.post('/faults', { elevatorId: elevator.id, description: 'Gündüz arızası' });
    sms(app).outbox.length = 0;
    await sentSms(app);
    sms(app).outbox.length = 0;
    expect((await owner.post(`/faults/${g.body.id}/assign`, { userId: t1.id })).status).toBe(201);
    expect((await sentSms(app)).filter((m) => m.phone === T1)).toHaveLength(0);
  });

  it('teknisyenin kendine açtığı arızada kendisine SMS gitmez', async () => {
    const { t1, elevator } = await setup(ALWAYS_CLOSED);
    const f = await t1.client.post('/faults', { elevatorId: elevator.id, description: 'Kendi açtığım' });
    expect(f.body).toMatchObject({ status: 'ASSIGNED', assigneeId: t1.id });
    expect((await sentSms(app)).filter((m) => m.phone === T1)).toHaveLength(0);
  });
});

describe('backend-saha-07: işi üzerinden alınan teknisyene bildirim', () => {
  it('iptal: atanmış teknisyene "iptal edildi" bildirimi; havuzdaki arızada kimseye gitmez', async () => {
    const { t1, t2, elevator } = await setup();
    const f = await owner.post('/faults', { elevatorId: elevator.id, description: 'Kapı', assigneeId: t1.id });
    expect((await owner.post(`/faults/${f.body.id}/cancel`, { reason: 'Mükerrer' })).status).toBe(201);
    const n = await notes(t1.client, 'fault.cancelled');
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ title: 'notifications.fault.cancelled', data: { faultId: f.body.id, number: f.body.number } });
    expect(await notes(t2.client, 'fault.cancelled')).toHaveLength(0);
    // SMS yok: yalnız uygulama bildirimi.
    expect((await sentSms(app)).filter((m) => m.phone === T1)).toHaveLength(0);

    const pool = await owner.post('/faults', { elevatorId: elevator.id, description: 'Havuz' });
    await owner.post(`/faults/${pool.body.id}/cancel`, { reason: 'Mükerrer' });
    expect(await notes(t1.client, 'fault.cancelled')).toHaveLength(1);
    expect(await notes(t2.client, 'fault.cancelled')).toHaveLength(0);
  });

  it('silme (iptal ederek gizler) de atanana haber verir', async () => {
    const { t1, elevator } = await setup();
    const f = await owner.post('/faults', { elevatorId: elevator.id, description: 'Kapı', assigneeId: t1.id });
    expect((await owner.post(`/faults/${f.body.id}/delete`, { reason: 'Yanlış kayıt' })).status).toBe(201);
    expect(await notes(t1.client, 'fault.cancelled')).toHaveLength(1);
  });

  it('devir: eski teknisyene "başka teknisyene verildi", yenisine atama bildirimi; aynı kişiye yeniden atamada gitmez', async () => {
    const { t1, t2, elevator } = await setup();
    const f = await owner.post('/faults', { elevatorId: elevator.id, description: 'Kapı', assigneeId: t1.id });
    expect((await owner.post(`/faults/${f.body.id}/assign`, { userId: t1.id })).status).toBe(201);
    expect(await notes(t1.client, 'fault.reassigned')).toHaveLength(0);
    expect((await owner.post(`/faults/${f.body.id}/assign`, { userId: t2.id })).status).toBe(201);
    const n = await notes(t1.client, 'fault.reassigned');
    expect(n).toHaveLength(1);
    expect(n[0].data).toMatchObject({ number: f.body.number });
    // Eski teknisyen arızayı artık açamaz: bildirim arıza sayfasına bağlanmaz.
    expect(n[0].data.faultId).toBeUndefined();
    expect((await t1.client.get(`/faults/${f.body.id}`)).status).toBe(404);
    expect(await notes(t2.client, 'fault.reassigned')).toHaveLength(0);
    expect(await notes(t2.client, 'fault.assigned')).toHaveLength(1);
  });

  it('ofisten "Arızayı gider": işi taşıyan teknisyene bildirim; kapatan kişinin kendisine gitmez', async () => {
    const { t1, t2, elevator } = await setup();
    const f = await owner.post('/faults', { elevatorId: elevator.id, description: 'Kapı', assigneeId: t1.id });
    expect((await owner.post(`/faults/${f.body.id}/office-resolve`, { runState: 'WORKING', cause: 'ORDINARY', note: 'Telefonda çözüldü' })).status).toBe(201);
    expect(await notes(t1.client, 'fault.office_resolved')).toHaveLength(1);

    // Kapatırken başka teknisyen seçilirse eski atanana yine haber gider; seçilen kişiye gitmez.
    const g = await owner.post('/faults', { elevatorId: elevator.id, description: 'Kapı 2', assigneeId: t1.id });
    expect((await owner.post(`/faults/${g.body.id}/office-resolve`, { runState: 'WORKING', cause: 'ORDINARY', note: 'Yerinde çözüldü', technicianId: t2.id })).status).toBe(201);
    expect(await notes(t1.client, 'fault.office_resolved')).toHaveLength(2);
    expect(await notes(t2.client, 'fault.office_resolved')).toHaveLength(0);
  });

  it('başka firmaya ve ilgisiz personele bildirim sızmaz', async () => {
    const { t1, office, elevator } = await setup();
    const f = await owner.post('/faults', { elevatorId: elevator.id, description: 'Kapı', assigneeId: t1.id });
    await owner.post(`/faults/${f.body.id}/cancel`, { reason: 'Mükerrer' });
    expect(await notes(office.client, 'fault.cancelled')).toHaveLength(0);
    expect(await notes(owner, 'fault.cancelled')).toHaveLength(0);
  });
});
