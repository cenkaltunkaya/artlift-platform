import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_WORK_HOURS } from '@artlift/shared';
import { PartRequestService } from '../src/faults/part-request.service.js';
import { createStaff, loginAs, OWNER, resetData, sentSms, sms, startApp, type Client } from './helpers.js';
import { portalUser } from './portal-kit.js';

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

describe('backend-saha-09: aynı asansör için ikinci arıza kaydı', () => {
  it('asansörde açık arıza varken portaldan gelen bildirim yeni arıza açmaz; mevcut arızaya not olarak eklenir, personele yeni bildirim/SMS gitmez', async () => {
    const s = await setup(ALWAYS_CLOSED);
    const now = (await owner.get('/on-call/now')).body;
    await owner.put(`/on-call/${now.weekStart}`, { userId: s.t1.id });
    const r1 = await portalUser(app, owner, 'BUILDING', s.b.id, 'resident', '0532 700 00 01', 'Ayşe');
    const r2 = await portalUser(app, owner, 'BUILDING', s.b.id, 'resident', '0532 700 00 02', 'Fatma');

    const first = await r1.web.post('/portal/faults', { elevatorId: s.e.id, description: 'Asansör katta kaldı', working: false });
    expect(first.status).toBe(201);
    expect(first.body.merged).toBe(false);
    const smsBefore = (await sentSms(app)).length;
    const noteBefore = (await notes(s.t1.client, 'fault.assigned')).length;
    expect(noteBefore).toBe(1);

    const second = await r2.web.post('/portal/faults', { elevatorId: s.e.id, description: 'Kapı açılmıyor', working: false });
    expect(second.status).toBe(201);
    expect(second.body).toMatchObject({ id: first.body.id, number: first.body.number, merged: true });
    expect(await sql(`SELECT id FROM fault`)).toHaveLength(1);
    expect((await sentSms(app)).length).toBe(smsBefore);
    expect((await notes(s.t1.client, 'fault.assigned')).length).toBe(noteBefore);

    // Ofis notu görür; müşteri tarafı başka sakinin adını/telefonunu görmez.
    const office = (await owner.get(`/faults/${first.body.id}`)).body;
    expect(office.repeatReports).toHaveLength(1);
    expect(office.repeatReports[0]).toMatchObject({ name: 'Fatma resident', description: 'Kapı açılmıyor', phone: '+905327000002' });
    const portal = await r1.web.get(`/portal/elevators/${s.e.id}`);
    expect(portal.status).toBe(200);
    expect(JSON.stringify(portal.body)).not.toContain('repeatReports');
    expect(JSON.stringify(portal.body)).not.toContain('5327000002');
    expect((await sql(`SELECT action FROM audit_log WHERE action = 'fault.repeat_report'`)).length).toBe(1);

    // Başka asansör ayrı arızadır.
    const other = await r2.web.post('/portal/faults', { elevatorId: s.e2.id, description: 'Ses var', working: true });
    expect(other.body.id).not.toBe(first.body.id);
    // Arıza kapandıktan sonra gelen bildirim yeni arıza açar.
    await owner.post(`/faults/${first.body.id}/cancel`, { reason: 'Telefonda çözüldü' });
    const third = await r2.web.post('/portal/faults', { elevatorId: s.e.id, description: 'Yine kaldı', working: false });
    expect(third.body).toMatchObject({ merged: false });
    expect(third.body.id).not.toBe(first.body.id);
  });

  it('mevcut arıza mahsur değilken gelen MAHSUR bildirimi birleştirilmez: yeni arıza açılır, uyarılar çıkar', async () => {
    const s = await setup(ALWAYS_OPEN);
    const r1 = await portalUser(app, owner, 'BUILDING', s.b.id, 'resident', '0532 700 00 01', 'Ayşe');
    const first = await r1.web.post('/portal/faults', { elevatorId: s.e.id, description: 'Ses var', working: true });
    const trapped = await r1.web.post('/portal/faults', { elevatorId: s.e.id, description: 'İçeride kaldım', trapped: true });
    expect(trapped.body.id).not.toBe(first.body.id);
    expect((await notes(s.t1.client, 'fault.trapped')).length).toBe(1);
    // İkinci mahsur bildirimi mahsur arızaya eklenir.
    const again = await r1.web.post('/portal/faults', { elevatorId: s.e.id, description: 'Hâlâ içerideyim', trapped: true });
    expect(again.body).toMatchObject({ id: trapped.body.id, merged: true });
    expect((await notes(s.t1.client, 'fault.trapped')).length).toBe(1);
  });

  it('teknisyen başkasına atanmış arızası olan asansörde QR okutunca yeni arıza sessizce açılmaz; onaylarsa açılır', async () => {
    const s = await setup();
    const f = (await owner.post('/faults', { elevatorId: s.e.id, description: 'Kapı kapanmıyor', assigneeId: s.t1.id })).body;
    const warn = await arrive(s.t2.client, s.e.code);
    expect(warn.status).toBe(409);
    expect(warn.body).toMatchObject({ code: 'ELEVATOR_HAS_OPEN_FAULT', meta: { number: f.number, assignee: 'Test Teknisyen' } });
    expect(await sql(`SELECT id FROM fault`)).toHaveLength(1);
    const ok = await arrive(s.t2.client, s.e.code, { confirmNew: true, description: 'Başka sorun: kabin lambası' });
    expect(ok.status).toBe(201);
    expect(ok.body.created).toBe(true);
    // Atanan teknisyenin kendi varışı ve açık arızası olmayan asansör etkilenmez.
    expect((await arrive(s.t1.client, s.e.code)).body).toMatchObject({ id: f.id, created: false });
  });
});

describe('backend-saha-10: aynı anda iki başlatma / çift gönderim', () => {
  const sendForm = (c: Client, url: string, data: object) =>
    c.agent.post(`/api/v1${url}`).set({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' }).field('data', JSON.stringify({ completedAt: new Date().toISOString(), managerInformed: true, ...data }));

  it('iki teknisyen havuzdaki arızaya aynı anda varırsa yalnız biri başlar', async () => {
    const s = await setup();
    const f = (await owner.post('/faults', { elevatorId: s.e.id, description: 'Kapı kapanmıyor' })).body;
    const [a, b] = await Promise.all([arrive(s.t1.client, s.e.code, { faultId: f.id }), arrive(s.t2.client, s.e.code, { faultId: f.id })]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect([a, b].find((r) => r.status === 409)!.body.code).toBe('FAULT_ALREADY_TAKEN');
    const winner = a.status === 201 ? s.t1.id : s.t2.id;
    expect((await owner.get(`/faults/${f.id}`)).body).toMatchObject({ status: 'IN_PROGRESS', assignee: { id: winner } });
    expect(await sql(`SELECT id FROM audit_log WHERE action = 'fault.arrive'`)).toHaveLength(1);
  });

  it('iki teknisyen aynı bakımı aynı anda başlatırsa yalnız biri başlar', async () => {
    const s = await setup();
    const start = (c: Client) => c.post('/maintenance/start', { code: s.e.code, method: 'QR', location: HERE });
    const [a, b] = await Promise.all([start(s.t1.client), start(s.t2.client)]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect([a, b].find((r) => r.status === 409)!.body.code).toBe('MAINTENANCE_IN_PROGRESS_BY_OTHER');
    expect(await sql(`SELECT id FROM audit_log WHERE action = 'maintenance.start'`)).toHaveLength(1);
  });

  it('aynı formun çift gönderiminde arıza bir kez kapanır, bakıma tek belge numarası verilir', async () => {
    const s = await setup();
    const f = await onSite(s);
    const close = () => sendForm(s.t1.client, `/faults/${f.id}/complete`, { runState: 'WORKING', cause: 'ORDINARY', note: 'Kontak ayarlandı' });
    const [a, b] = await Promise.all([close(), close()]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(await sql(`SELECT id FROM audit_log WHERE action = 'fault.resolve'`)).toHaveLength(1);

    const m = await s.t1.client.post('/maintenance/start', { code: s.e2.code, method: 'QR', location: HERE });
    expect(m.status).toBe(201);
    const detail = (await s.t1.client.get(`/maintenance/${m.body.id}`)).body;
    const answers = Object.fromEntries((detail.checklist as { items: { id: string }[] }[]).flatMap((g) => g.items.map((i) => [i.id, 'OK'])));
    const done = () => sendForm(s.t1.client, `/maintenance/${m.body.id}/complete`, { answers, signatureMissingReason: 'Yönetici yok' });
    const [c, d] = await Promise.all([done(), done()]);
    expect([c.status, d.status].sort()).toEqual([201, 409]);
    expect(await sql(`SELECT id FROM audit_log WHERE action = 'maintenance.complete'`)).toHaveLength(1);
    // Boşa giden numara yok: sıradaki numara 1'de kaldı.
    const seq = await sql(`SELECT last_value FROM document_sequence WHERE type = 'MAINTENANCE'`).catch(() => []);
    if (seq.length) expect(Number(seq[0].last_value)).toBe(1);
  });
});

describe('backend-saha-11: hatırlatma taraması gece çalışmaz', () => {
  it('iş emri hatırlatma taraması 08:30 öncesi ve 21:00 sonrası atlanır, gündüz çalışır', async () => {
    const { WorkOrderService } = await import('../src/work-orders/work-order.service.js');
    const svc = app.get(WorkOrderService);
    expect(await svc.scheduledScan(new Date('2026-12-24T00:10:00+03:00'))).toBeNull();
    expect(await svc.scheduledScan(new Date('2026-12-24T22:10:00+03:00'))).toBeNull();
    expect(await svc.scheduledScan(new Date('2026-12-24T08:40:00+03:00'))).toMatchObject({ startReminders: 0, overdue: 0 });
  });
});

describe('backend-saha-12: resmi tatiller', () => {
  it('aralık ayında ayar yöneticisine bir kez "gelecek yılın tatillerini kontrol edin" bildirimi gider; başka ayda gitmez', async () => {
    const { StaffScanService } = await import('../src/staff/staff-scan.service.js');
    const s = await setup();
    const svc = app.get(StaffScanService);
    const tenant = (await sql(`SELECT id FROM tenant WHERE slug = 'artlift'`))[0].id as string;
    expect(await svc.holidayCheck(tenant, new Date('2026-11-30T10:00:00+03:00'))).toBe(0);
    expect(await svc.holidayCheck(tenant, new Date('2026-12-24T10:00:00+03:00'))).toBe(1);
    expect(await svc.holidayCheck(tenant, new Date('2026-12-25T10:00:00+03:00'))).toBe(0);
    const got = await notes(owner, 'settings.holidays_check');
    expect(got).toHaveLength(1);
    expect(got[0]!.data).toMatchObject({ year: 2027, missing: 7, first: '01.01.2027', url: '/settings#work-hours' });
    // Ayarları yönetemeyen personele gitmez; SMS yok.
    expect(await notes(s.t1.client, 'settings.holidays_check')).toHaveLength(0);
    expect(await sentSms(app)).toHaveLength(0);
  });

  it('"kendiliğinden tatil say" ayarı varsayılan kapalıdır; yalnız ayar yöneticisi açar', async () => {
    const s = await setup();
    expect((await owner.get('/settings/work-hours')).body.autoNationalHolidays).toBe(false);
    expect((await s.t1.client.put('/settings/work-hours', { ...ALWAYS_OPEN, autoNationalHolidays: true })).status).toBe(403);
    const saved = await owner.put('/settings/work-hours', { ...ALWAYS_OPEN, autoNationalHolidays: true });
    expect(saved.status).toBe(200);
    expect(saved.body.autoNationalHolidays).toBe(true);
    expect((await sql(`SELECT 1 FROM audit_log WHERE action LIKE 'settings.%' AND after::text LIKE '%autoNationalHolidays%'`)).length).toBeGreaterThan(0);
  });
});

describe('backend-saha-13: nöbet bildirimi ve boş nöbet haftası uyarısı', () => {
  /** Bugünden sonraki n. pazartesi (YYYY-MM-DD). */
  const monday = async (n: number) => {
    const { weekStart } = (await owner.get('/on-call/now')).body as { weekStart: string };
    const d = new Date(`${weekStart}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 7 * n);
    return d.toISOString().slice(0, 10);
  };

  it('nöbet verilen kişiye ve nöbeti alınan kişiye uygulama bildirimi gider; SMS gitmez', async () => {
    const s = await setup();
    const week = await monday(2);
    expect((await owner.put(`/on-call/${week}`, { userId: s.t1.id })).status).toBe(200);
    const got = await notes(s.t1.client, 'oncall.assigned');
    expect(got).toHaveLength(1);
    expect(got[0]!.data).toMatchObject({ weekStart: week });
    // Aynı kişi yeniden kaydedilirse (not değişikliği) yeni bildirim yok.
    await owner.put(`/on-call/${week}`, { userId: s.t1.id, note: 'Yılbaşı' });
    expect(await notes(s.t1.client, 'oncall.assigned')).toHaveLength(1);
    // Nöbet başkasına geçer: eski kişiye "alındı", yeni kişiye "verildi".
    await owner.put(`/on-call/${week}`, { userId: s.t2.id });
    expect(await notes(s.t1.client, 'oncall.removed')).toHaveLength(1);
    expect(await notes(s.t2.client, 'oncall.assigned')).toHaveLength(1);
    expect(await notes(s.office.client, 'oncall.assigned')).toHaveLength(0);
    expect(await sentSms(app)).toHaveLength(0);
    // Geçmiş hafta düzeltmesi bildirim üretmez.
    await owner.put('/on-call/2026-01-05', { userId: s.t1.id });
    expect(await notes(s.t1.client, 'oncall.assigned')).toHaveLength(1);
    // Nöbeti yönetme yetkisi olmayan atayamaz.
    expect((await s.t1.client.put(`/on-call/${week}`, { userId: s.t1.id })).status).toBe(403);
  });

  it('dönüşümlü planda kişi başına tek özet bildirim gider', async () => {
    const s = await setup();
    const r = await owner.post('/on-call/rotate', { startWeek: await monday(1), weeks: 4, userIds: [s.t1.id, s.t2.id], overwrite: true });
    expect(r.status).toBe(201);
    const many = await notes(s.t1.client, 'oncall.assigned_many');
    expect(many).toHaveLength(1);
    expect(many[0]!.data).toMatchObject({ count: 2 });
    expect(await notes(s.t2.client, 'oncall.assigned_many')).toHaveLength(1);
  });

  it('cuma günü gelecek haftanın nöbetçisi yoksa nöbeti yönetenlere bir kez uyarı gider; nöbetçi varsa gitmez', async () => {
    const { StaffScanService } = await import('../src/staff/staff-scan.service.js');
    const s = await setup();
    const svc = app.get(StaffScanService);
    const tenant = (await sql(`SELECT id FROM tenant WHERE slug = 'artlift'`))[0].id as string;
    // 24.12.2026 Perşembe: henüz değil. 25.12.2026 Cuma: gelecek hafta 28 Aralık – 3 Ocak (yılbaşı haftası).
    expect(await svc.onCallNextWeekEmpty(tenant, new Date('2026-12-24T10:00:00+03:00'))).toBe(0);
    expect(await svc.onCallNextWeekEmpty(tenant, new Date('2026-12-25T10:00:00+03:00'))).toBe(1);
    expect(await svc.onCallNextWeekEmpty(tenant, new Date('2026-12-26T10:00:00+03:00'))).toBe(0);
    const got = await notes(owner, 'oncall.next_week_empty');
    expect(got).toHaveLength(1);
    expect(got[0]!.data).toMatchObject({ weekStart: '2026-12-28', weekEnd: '2027-01-03' });
    expect(await notes(s.t1.client, 'oncall.next_week_empty')).toHaveLength(0);
    // Sonraki hafta dolu: uyarı yok.
    await owner.put('/on-call/2027-01-04', { userId: s.t1.id });
    expect(await svc.onCallNextWeekEmpty(tenant, new Date('2027-01-01T10:00:00+03:00'))).toBe(0);
    expect(await sentSms(app)).toHaveLength(0);
  });
});

describe('backend-saha-14 ve -15: yapılmayan eski bakımlar, devir', () => {
  const shift = (p: string, n: number) => {
    const d = new Date(`${p}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + n);
    return d.toISOString().slice(0, 7);
  };
  const thisMonth = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);
  async function oldMaintenance(elevatorId: string, monthsAgo: number, status = 'PLANNED') {
    const tenant = (await sql(`SELECT id FROM tenant WHERE slug = 'artlift'`))[0].id as string;
    const id = randomUUID();
    await sql(`INSERT INTO maintenance (id, tenant_id, elevator_id, period, status, updated_at) VALUES ($1, $2, $3, $4::date, $5::"MaintenanceStatus", now())`, [id, tenant, elevatorId, `${shift(thisMonth(), -monthsAgo)}-01`, status]);
    return id;
  }

  it('ofis eski ay bakımlarını gerekçeyle toplu "yapılmadı" kapatır: borç yazılmaz, teknisyen bu ayın bakımına başlar', async () => {
    const s = await setup();
    await owner.patch(`/elevators/${s.e.id}`, { version: s.e.version, maintenanceTechnicianId: s.t1.id });
    const old2 = await oldMaintenance(s.e.id, 2);
    const old1 = await oldMaintenance(s.e.id, 1);
    const list = (await owner.get('/maintenance?limit=100')).body.items as { id: string; period: string; elevator: { id: string } }[];
    const current = list.find((m) => m.elevator.id === s.e.id && m.period === thisMonth())!;
    expect(list.map((m) => m.id)).toEqual(expect.arrayContaining([old1, old2, current.id]));

    // Yetki ve doğrulama: teknisyen kapatamaz; gerekçesiz olmaz.
    expect((await s.t1.client.post('/maintenance/skip', { ids: [old1], reason: 'Bina tadilattaydı' })).status).toBe(403);
    expect((await owner.post('/maintenance/skip', { ids: [old1], reason: '' })).status).toBe(422);

    // Bu ayın bakımı seçilse de kapanmaz.
    const r = await owner.post('/maintenance/skip', { ids: [old1, old2, current.id], reason: 'Bina tadilattaydı' });
    expect(r.status).toBe(201);
    expect(r.body).toEqual({ skipped: 2, ignored: 1 });
    const rows = await sql(`SELECT id, deleted_at, skipped_at, skip_reason, status, price FROM maintenance WHERE id = ANY($1::uuid[])`, [[old1, old2]]);
    for (const row of rows) expect(row).toMatchObject({ status: 'PLANNED', skip_reason: 'Bina tadilattaydı', price: null });
    expect(rows.every((x) => x.deleted_at && x.skipped_at)).toBe(true);
    expect(await sql(`SELECT id FROM account_entry`)).toHaveLength(0);
    expect(await sql(`SELECT id FROM audit_log WHERE action = 'maintenance.skip'`)).toHaveLength(2);
    // Ofis kaydı açınca "yapılmadı" işaretini ve gerekçeyi görür.
    expect((await owner.get(`/maintenance/${old1}`)).body).toMatchObject({ skipReason: 'Bina tadilattaydı', skippedAt: expect.any(String), deletedAt: expect.any(String) });
    // Kalan (24.12): asansörün bakım geçmişinde "Yapılmadı" satırı; normal listede yok, "Yapılmadı" süzgecinde var.
    const history = (await owner.get(`/maintenance?elevatorId=${s.e.id}&includeSkipped=true`)).body.items as { id: string; skippedAt: string | null; skipReason: string; overdue: boolean }[];
    expect(history.filter((m) => m.skippedAt).map((m) => m.id)).toEqual([old1, old2]);
    expect(history.find((m) => m.id === old1)).toMatchObject({ skipReason: 'Bina tadilattaydı', overdue: false });
    expect((await owner.get(`/maintenance?elevatorId=${s.e.id}`)).body.items.map((m: { id: string }) => m.id)).toEqual([current.id]);
    const filtered = (await owner.get(`/maintenance?period=${shift(thisMonth(), -1)}&flag=SKIPPED`)).body;
    expect(filtered.items.map((m: { id: string }) => m.id)).toEqual([old1]);
    expect(filtered.counts.PLANNED).toBe(0);
    // Ay özeti: geçen ayda 1 "yapılmadı", geciken 0.
    expect((await owner.get(`/reports/month-overview?month=${shift(thisMonth(), -1)}`)).body.work.maintenance).toMatchObject({ skipped: { value: 1 }, overdue: { value: 0 }, planned: { value: 0 } });
    // İkinci basış bir şey kapatmaz.
    expect((await owner.post('/maintenance/skip', { ids: [old1, old2], reason: 'Bina tadilattaydı' })).body).toEqual({ skipped: 0, ignored: 2 });

    // Teknisyen QR okutunca artık bu ayın bakımı başlar (eskiden en eski ay başlıyordu).
    const start = await s.t1.client.post('/maintenance/start', { code: s.e.code, method: 'QR', location: HERE });
    expect(start.status).toBe(201);
    expect(start.body.id).toBe(current.id);

    // Geri getirilirse "yapılmadı" işareti de kalkar.
    expect((await owner.post(`/maintenance/${old1}/restore`)).status).toBe(201);
    expect((await sql(`SELECT skipped_at, skip_reason, deleted_at FROM maintenance WHERE id = $1`, [old1]))[0]).toMatchObject({ skipped_at: null, skip_reason: '', deleted_at: null });
  });

  it('başka firmanın bakımı kapatılamaz; başlanmış eski bakım kapanmaz', async () => {
    const { OTHER_OWNER } = await import('./helpers.js');
    const s = await setup();
    const old = await oldMaintenance(s.e.id, 1);
    const started = await oldMaintenance(s.e2.id, 1, 'IN_PROGRESS');
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.post('/maintenance/skip', { ids: [old], reason: 'Deneme' })).body).toEqual({ skipped: 0, ignored: 1 });
    expect((await owner.post('/maintenance/skip', { ids: [started], reason: 'Deneme' })).body).toEqual({ skipped: 0, ignored: 1 });
    expect((await sql(`SELECT deleted_at FROM maintenance WHERE id = $1`, [old]))[0].deleted_at).toBeNull();
  });

  it('backend-saha-15: devir yalnız bu ay ve gelecek ay için çalışır; başka ay kayıt açmaz', async () => {
    const s = await setup();
    await owner.patch(`/elevators/${s.e.id}`, { version: s.e.version, maintenanceTechnicianId: s.t1.id });
    const before = (await sql(`SELECT count(*)::int AS n FROM maintenance`))[0].n as number;
    for (const period of [shift(thisMonth(), 3), shift(thisMonth(), -2)]) {
      const r = await owner.post('/maintenance/reassign', { fromUserId: s.t1.id, toUserId: s.t2.id, period });
      expect(r.status).toBe(400);
      expect(r.body.code).toBe('MAINTENANCE_PERIOD_NOT_PLANNABLE');
    }
    expect((await sql(`SELECT count(*)::int AS n FROM maintenance`))[0].n).toBe(before);
    expect((await sql(`SELECT count(*)::int AS n FROM maintenance WHERE period > $1::date`, [`${shift(thisMonth(), 1)}-01`]))[0].n).toBe(0);
    // Bu ay ve gelecek ay eskisi gibi çalışır.
    const ok = await owner.post('/maintenance/reassign', { fromUserId: s.t1.id, toUserId: s.t2.id, period: thisMonth() });
    expect(ok.status).toBe(201);
    expect(ok.body.moved).toBe(1);
    expect((await owner.post('/maintenance/reassign', { fromUserId: s.t2.id, toUserId: s.t1.id, period: shift(thisMonth(), 1) })).status).toBe(201);
  });
});

describe('backend-saha-16: kalabalık duyuru, çift gönderim, geri çekme', () => {
  const BODY = { title: 'Elektrik kesintisi', body: 'Yarın 09:00-12:00 arası asansörü kullanmayın.', level: 'IMPORTANT', target: { mode: 'ALL' } };
  async function people(n: number) {
    const s = await setup();
    const users = [];
    for (let i = 0; i < n; i++) users.push(await portalUser(app, owner, 'BUILDING', s.b.id, 'resident', `0532 700 00 ${String(10 + i)}`, `Sakin${i}`));
    return { ...s, users };
  }

  it('duyuru önce kaydedilir, alıcılara parça parça gider; kimseye iki kez gitmez; yarıda kalan gönderimi tarama tamamlar', async () => {
    const { AnnouncementService } = await import('../src/announcements/announcement.service.js');
    const svc = app.get(AnnouncementService);
    const s = await people(5);
    const sent = await owner.post('/announcements', BODY);
    expect(sent.status).toBe(201);
    expect(sent.body).toMatchObject({ recipients: 5, duplicate: false, pending: 0 });
    for (const u of s.users) expect(await notes(u.web, 'portal.announcement_important')).toHaveLength(1);
    expect((await sql(`SELECT count(*)::int AS n FROM announcement_recipient WHERE delivered_at IS NULL`))[0].n).toBe(0);

    // Yarıda kalmış gönderim (2'şerli parçalarla, 3 alıcı bekliyor): tarama kalanını tamamlar, gönderilmiş olana yeniden gitmez.
    await sql(`UPDATE announcement SET created_at = now() - interval '10 minutes'`);
    const again = await owner.post('/announcements', { ...BODY, title: 'Su kesintisi' });
    await sql(`UPDATE notification SET read_at = now()`);
    await sql(`UPDATE announcement_recipient SET delivered_at = NULL WHERE announcement_id = $1 AND user_id = ANY($2::uuid[])`, [again.body.id, s.users.slice(0, 3).map((u) => u.id)]);
    // İstek içindeki gönderimle yarışmasın diye yeni duyuruya 3 dakika dokunulmaz.
    expect(await svc.resumePending()).toBe(0);
    expect(await svc.deliver((await sql(`SELECT id FROM tenant WHERE slug = 'artlift'`))[0].id, again.body.id, 2)).toBe(3);
    expect((await sql(`SELECT count(*)::int AS n FROM notification WHERE read_at IS NULL`))[0].n).toBe(3);
    expect(await svc.resumePending(new Date(Date.now() + 5 * MIN))).toBe(0);
    const detail = (await owner.get(`/announcements/${again.body.id}`)).body;
    expect(detail).toMatchObject({ recipientCount: 5, pending: 0 });
  });

  it('çift tıklama: aynı duyuru 2 dakika içinde ikinci kez gönderilmez', async () => {
    const s = await people(2);
    const [a, b] = await Promise.all([owner.post('/announcements', BODY), owner.post('/announcements', BODY)]);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(a.body.id).toBe(b.body.id);
    expect([a.body.duplicate, b.body.duplicate].sort()).toEqual([false, true]);
    expect(await sql(`SELECT id FROM announcement`)).toHaveLength(1);
    expect(await notes(s.users[0]!.web, 'portal.announcement_important')).toHaveLength(1);
    // Metni farklı duyuru ayrı duyurudur.
    const other = await owner.post('/announcements', { ...BODY, body: 'Kesinti ertelendi.' });
    expect(other.body).toMatchObject({ duplicate: false });
    expect(other.body.id).not.toBe(a.body.id);
  });

  it('geri çek: müşteri artık görmez, sıradaki SMS iptal olur, geçmişte "geri çekildi" kalır; yetkisiz geri çekemez', async () => {
    const s = await people(2);
    // Sessiz saat açık: SMS sabaha kadar sırada bekler.
    await sql(`UPDATE tenant SET settings = settings || '{"messaging":{"quietHours":{"enabled":true,"start":"00:00","end":"23:59"}}}'::jsonb WHERE slug = 'artlift'`);
    const sent = await owner.post('/announcements', { ...BODY, sms: true });
    expect(sent.status).toBe(201);
    const me = s.users[0]!.web;
    expect((await me.get('/portal/announcements')).body.items).toHaveLength(1);
    expect((await me.get('/portal/inbox')).body.announcements).toBe(1);

    expect((await s.t1.client.post(`/announcements/${sent.body.id}/withdraw`, {})).status).toBe(403);
    expect((await me.post(`/announcements/${sent.body.id}/withdraw`, {})).status).toBe(403);
    const w = await owner.post(`/announcements/${sent.body.id}/withdraw`, { reason: 'Yanlış bölgeye gitti' });
    expect(w.status).toBe(200);
    expect(w.body.withdrawnAt).toBeTruthy();
    // Tekrar basış bir şey değiştirmez.
    expect((await owner.post(`/announcements/${sent.body.id}/withdraw`, {})).status).toBe(200);
    expect(await sql(`SELECT id FROM audit_log WHERE action = 'announcement.withdraw'`)).toHaveLength(1);

    expect((await me.get('/portal/announcements')).body.items).toHaveLength(0);
    expect((await me.get('/portal/inbox')).body.announcements).toBe(0);
    expect((await me.post(`/portal/announcements/${sent.body.id}/read`)).status).toBe(404);
    const queued = await sql(`SELECT status FROM message WHERE ref_type = 'announcement' AND ref_id = $1 AND channel = 'SMS'`, [sent.body.id]);
    expect(queued.length).toBe(sent.body.smsCount);
    expect(queued.every((m) => m.status === 'CANCELLED')).toBe(true);
    expect((await sentSms(app)).filter((m) => /Elektrik kesintisi/.test(m.text))).toHaveLength(0);
    // Gönderim geçmişinde kalır.
    const row = (await owner.get('/announcements')).body.items.find((x: { id: string }) => x.id === sent.body.id);
    expect(row.withdrawnAt).toBeTruthy();
    expect((await owner.get(`/announcements/${sent.body.id}`)).body).toMatchObject({ withdrawReason: 'Yanlış bölgeye gitti' });
  });
});

describe('backend-saha-17: cevapsız müşteri mesajı hatırlatması', () => {
  it('"bir iş günü" hafta sonunu ve tatili atlar', async () => {
    const { unansweredDueAt } = await import('../src/conversations/conversation.service.js');
    const iso = (d: Date) => d.toISOString();
    // Çarşamba 10:00 → perşembe 10:00.
    expect(iso(unansweredDueAt(new Date('2026-12-16T10:00:00+03:00'), DEFAULT_WORK_HOURS))).toBe(iso(new Date('2026-12-17T10:00:00+03:00')));
    // Cuma 15:00 → pazartesi 15:00 (hafta sonu kapalı).
    expect(iso(unansweredDueAt(new Date('2026-12-18T15:00:00+03:00'), DEFAULT_WORK_HOURS))).toBe(iso(new Date('2026-12-21T15:00:00+03:00')));
    // Perşembe 31.12 → cuma 1 Ocak tatil listesinde → pazartesi 4 Ocak.
    const holiday = { ...DEFAULT_WORK_HOURS, holidays: [{ date: '2027-01-01', name: 'Yılbaşı' }] };
    expect(iso(unansweredDueAt(new Date('2026-12-31T11:00:00+03:00'), holiday))).toBe(iso(new Date('2027-01-04T11:00:00+03:00')));
  });

  it('bir iş günü cevapsız kalan mesaj için ofise ve yetkiliye bir kez bildirim gider; yanıtlanan için gitmez', async () => {
    const { ConversationService } = await import('../src/conversations/conversation.service.js');
    const svc = app.get(ConversationService);
    const s = await setup(ALWAYS_OPEN);
    const r = await portalUser(app, owner, 'BUILDING', s.b.id, 'resident', '0532 700 00 01', 'Ayşe');
    const c1 = (await r.web.post('/portal/conversations', { subject: 'Fatura', body: 'Fatura adresimiz değişti', recipient: 'OFFICE' })).body;
    const c2 = (await r.web.post('/portal/conversations', { subject: 'Kapı', body: 'Kapı sesli kapanıyor', recipient: 'OFFICE' })).body;
    expect((await s.office.client.post(`/conversations/${c2.id}/messages`, { body: 'Yarın bakacağız', internal: false })).status).toBe(201);

    // Süre dolmadan hatırlatma yok.
    expect(await svc.unansweredReminders(new Date(Date.now() + 23 * 60 * MIN))).toBe(0);
    const later = new Date(Date.now() + 25 * 60 * MIN);
    expect(await svc.unansweredReminders(later)).toBe(1);
    expect(await svc.unansweredReminders(new Date(later.getTime() + 60 * MIN))).toBe(0);
    const office = await notes(s.office.client, 'conversation.unanswered');
    expect(office).toHaveLength(1);
    expect(office[0]!.data).toMatchObject({ conversationId: c1.id, number: c1.number, days: 1 });
    expect(await notes(owner, 'conversation.unanswered')).toHaveLength(1);
    // Mesajları göremeyen teknisyene ve müşteriye gitmez; SMS yok.
    expect(await notes(s.t1.client, 'conversation.unanswered')).toHaveLength(0);
    expect(await notes(r.web, 'conversation.unanswered')).toHaveLength(0);
    expect((await sentSms(app)).filter((m) => /mesaj/i.test(m.text))).toHaveLength(0);

    // Müşteri yeniden yazarsa süre baştan sayılır ve yeni mesaj için bir kez daha hatırlatılır.
    expect((await r.web.post(`/portal/conversations/${c1.id}/messages`, { body: 'Bir haber var mı?' })).status).toBe(201);
    expect(await svc.unansweredReminders(new Date(Date.now() + 2 * 60 * MIN))).toBe(0);
    await sql(`UPDATE conversation SET last_customer_message_at = now() - interval '26 hours', unanswered_reminded_at = now() - interval '30 hours' WHERE id = $1`, [c1.id]);
    expect(await svc.unansweredReminders()).toBe(1);
    // Çözüldü işaretlenen konuşma için gitmez.
    await sql(`UPDATE conversation SET unanswered_reminded_at = NULL WHERE id = $1`, [c1.id]);
    await owner.post(`/conversations/${c1.id}/resolve`, {});
    expect(await svc.unansweredReminders()).toBe(0);
  });
});

describe('backend-saha-21: mahsur uyarısı alacak yetkililer listesi', () => {
  const OFFICE_PHONE = '+905334444444';
  async function onLeaveToday(userId: string) {
    const tenant = (await sql(`SELECT id FROM tenant WHERE slug = 'artlift'`))[0].id as string;
    await sql(
      `INSERT INTO leave_request (id, tenant_id, number, user_id, type, start_date, end_date, start_half, days, status, requested_by_id, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, 'ANNUAL', (now() AT TIME ZONE 'Europe/Istanbul')::date - 1, (now() AT TIME ZONE 'Europe/Istanbul')::date + 1, false, 3, 'APPROVED', $3, now())`,
      [tenant, `IZ-T-${randomUUID().slice(0, 8)}`, userId],
    );
  }
  async function alertOffice(s: S) {
    const cfg = (await owner.get('/settings/faults')).body;
    expect((await owner.put('/settings/faults', { ...cfg, alertUserIds: [s.office.id] })).status).toBe(200);
  }
  const trapped = (s: S) => owner.post('/faults', { elevatorId: s.e.id, description: 'Kabinde kişi var', trapped: true });

  it('listedeki kişi izindeyse mesai dışı mahsur SMS\'i ona değil firma yetkilisine gider', async () => {
    const s = await setup(ALWAYS_CLOSED);
    await alertOffice(s);
    await onLeaveToday(s.office.id);
    expect((await trapped(s)).status).toBe(201);
    expect(await smsTo(OFFICE_PHONE, /MAHSUR/)).toHaveLength(0);
    expect(await smsTo(OWNER.phone, /MAHSUR/)).toHaveLength(1);
  });

  it('listedeki kişi ulaşılabilirse eskisi gibi yalnız ona gider; pasife alınınca firma yetkilisine döner', async () => {
    const s = await setup(ALWAYS_CLOSED);
    await alertOffice(s);
    expect((await trapped(s)).status).toBe(201);
    expect(await smsTo(OFFICE_PHONE, /MAHSUR/)).toHaveLength(1);
    expect(await smsTo(OWNER.phone, /MAHSUR/)).toHaveLength(0);

    await sql(`UPDATE app_user SET status = 'INACTIVE' WHERE id = $1`, [s.office.id]);
    sms(app).outbox.length = 0;
    expect((await owner.post('/faults', { elevatorId: s.e2.id, description: 'Kabinde kişi var', trapped: true })).status).toBe(201);
    expect(await smsTo(OFFICE_PHONE, /MAHSUR/)).toHaveLength(0);
    expect(await smsTo(OWNER.phone, /MAHSUR/)).toHaveLength(1);
  });

  it('firma yetkilisi de izindeyse uyarı sahipsiz kalmaz: yine ona gider', async () => {
    const s = await setup(ALWAYS_CLOSED);
    await alertOffice(s);
    await onLeaveToday(s.office.id);
    const me = (await owner.get('/me')).body;
    await onLeaveToday(me.id ?? me.user.id);
    expect((await trapped(s)).status).toBe(201);
    expect(await smsTo(OWNER.phone, /MAHSUR/)).toHaveLength(1);
  });
});

describe('backend-saha-18: görev verildi / devredildi bildirimi ve bağlı kaydın iptali', () => {
  it('görev verilen ve devralan kişiye bildirim gider; kendine açana ve devredenin kendisine gitmez', async () => {
    const s = await setup();
    const t = await owner.post('/tasks', { title: 'Müşteriyi ara', assigneeId: s.office.id });
    expect(t.status).toBe(201);
    const first = await notes(s.office.client, 'task.assigned');
    expect(first).toHaveLength(1);
    expect(first[0]!.data).toMatchObject({ taskId: t.body.id, title: 'Müşteriyi ara' });
    // Kendine açtığı görev için bildirim yok.
    const me = (await owner.get('/me')).body;
    const mine = await owner.post('/tasks', { title: 'Kendi işim', assigneeId: me.id ?? me.user.id });
    expect(mine.status).toBe(201);
    expect(await notes(owner, 'task.assigned')).toHaveLength(0);

    // Süresi gelmiş, bildirimi gitmiş görev devredilir: yeni kişi haberdar olur.
    await sql(`UPDATE task SET due_at = now() - interval '1 hour', notified_at = now() WHERE id = $1`, [t.body.id]);
    const cur = (await owner.get(`/tasks/${t.body.id}`)).body;
    const moved = await owner.patch(`/tasks/${t.body.id}`, { version: cur.version, assigneeId: s.t1.id });
    expect(moved.status).toBe(200);
    expect(await notes(s.t1.client, 'task.assigned')).toHaveLength(1);
    expect(await notes(s.office.client, 'task.assigned')).toHaveLength(1);
    // Kişi değişmeden yapılan düzenleme bildirim üretmez.
    await owner.patch(`/tasks/${t.body.id}`, { version: moved.body.version, title: 'Müşteriyi yarın ara' });
    expect(await notes(s.t1.client, 'task.assigned')).toHaveLength(1);
    expect(await sentSms(app)).toHaveLength(0);
  });

  it('arıza iptal edilince bağlı açık görevin sahibine haber gider; görev açık kalır', async () => {
    const s = await setup();
    const f = (await owner.post('/faults', { elevatorId: s.e.id, description: 'Kapı kapanmıyor' })).body;
    const t = await owner.post('/tasks', { title: 'Yöneticiye bilgi ver', assigneeId: s.office.id, ref: { type: 'FAULT', id: f.id } });
    expect(t.status).toBe(201);
    expect((await owner.post(`/faults/${f.id}/cancel`, { reason: 'Mükerrer kayıt' })).status).toBe(201);
    const got = await notes(s.office.client, 'task.ref_cancelled');
    expect(got).toHaveLength(1);
    expect(got[0]!.data).toMatchObject({ taskId: t.body.id, number: f.number, title: 'Yöneticiye bilgi ver' });
    expect((await owner.get(`/tasks/${t.body.id}`)).body.status).toBe('OPEN');
    // Görevi göremeyen teknisyene gitmez.
    expect(await notes(s.t1.client, 'task.ref_cancelled')).toHaveLength(0);
  });
});
