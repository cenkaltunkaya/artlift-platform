import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, DEFAULT_WORK_HOURS, istanbulDate, previousPeriod, periodOf, weekStartOf } from '@artlift/shared';
import { createStaff, loginAs, OWNER, resetData, sms, startApp, type Client } from './helpers.js';
import { AttendanceService } from '../src/staff/attendance.service.js';

const ALWAYS_CLOSED = { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map((d) => ({ ...d, open: false })) };
const TODAY = istanbulDate();
const YESTERDAY = addDays(TODAY, -1);
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 12 };
/** Türkiye saatiyle an (testler günün saatinden bağımsız). */
const local = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+03:00`);
const iso = (date: string, hhmm: string) => local(date, hhmm).toISOString();
const uuid = () => crypto.randomUUID();

let app: INestApplication;
let owner: Client;
let tenantId: string;
beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  await resetData();
  sms(app).outbox.length = 0;
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  tenantId = (await sql(`SELECT id FROM tenant WHERE slug = 'artlift'`))[0].id;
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

const notes = async (c: Client, type: string) => (await c.get('/notifications')).body.items.filter((n: { type: string }) => n.type === type);

async function elevatorFor(techId: string | null = null) {
  const c = await owner.post('/customers', { name: 'Gençsa Sitesi' });
  const b = await owner.post('/buildings', { customerId: c.body.id, name: 'B Blok', managerName: 'Ceren', managerPhone: '0532 999 88 77', latitude: HERE.latitude, longitude: HERE.longitude });
  return (await owner.post('/elevators', { buildingId: b.body.id, name: 'B Blok Asansör', ...(techId ? { maintenanceTechnicianId: techId } : {}) })).body;
}

describe('Giriş-çıkış', () => {
  it('kabul 7: çekimsiz bekleyen kayıt bir kez yazılır; telefon saati 10 dakikadan fazla farklıysa işaretlenir; konum yalnızca o an', async () => {
    const t = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const tapped = new Date(Date.now() - 40 * 60_000).toISOString();
    // 40 dk önce dokunuldu, şimdi gönderiliyor; telefon saati doğru → işaret yok.
    const body = { kind: 'CHECK_IN', at: tapped, sentAt: new Date().toISOString(), clientId: uuid(), location: HERE };
    const a = await t.client.post('/attendance/events', body);
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ kind: 'CHECK_IN', clockSkew: false, duplicate: false, locationMissing: false, source: 'BUTTON' });
    const again = await t.client.post('/attendance/events', body);
    expect(again.body).toMatchObject({ id: a.body.id, duplicate: true });
    expect((await sql(`SELECT count(*)::int AS n FROM attendance_event WHERE user_id = $1`, [t.id]))[0].n).toBe(1);

    // Telefon saati 25 dk ileri: kayıt işaretlenir, an sunucu saatine göre düzeltilir; konumsuz kayıt da kabul edilir.
    const skew = 25 * 60_000;
    const b = await t.client.post('/attendance/events', { kind: 'CHECK_OUT', at: new Date(Date.now() + skew).toISOString(), sentAt: new Date(Date.now() + skew).toISOString(), clientId: uuid(), location: null });
    expect(b.body).toMatchObject({ clockSkew: true, locationMissing: true });
    expect(Math.abs(new Date(b.body.at).getTime() - Date.now())).toBeLessThan(60_000);
    const today = (await t.client.get('/attendance/today')).body;
    expect(today.checkedIn).toBe(false);
    // Başka personelin clientId'si yeniden kullanılamaz.
    const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    expect((await t2.client.post('/attendance/events', body)).body.code).toBe('CLIENT_ID_REUSED');
    // Konum kayıtta tutulur ama hiçbir yanıtta koordinat dönmez (sürekli takip yok).
    expect(JSON.stringify((await owner.get(`/attendance/day?userId=${t.id}&date=${istanbulDate(new Date(tapped))}`)).body)).not.toContain('latitude');
  });

  it('kabul 8: "Günü bitir" unutulduysa gece taraması son işin bitişini tahmini çıkış yazar ve ofis onayına düşer', async () => {
    const t = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    await t.client.post('/attendance/events', { kind: 'CHECK_IN', at: iso(YESTERDAY, '08:05'), sentAt: new Date().toISOString(), clientId: uuid(), location: HERE });
    const e = await elevatorFor(t.id);
    await owner.get('/maintenance');
    await sql(`UPDATE maintenance SET status = 'COMPLETED', performed_by_id = $1, started_at = $2, completed_at = $3 WHERE elevator_id = $4`, [t.id, local(YESTERDAY, '18:00'), local(YESTERDAY, '18:40'), e.id]);

    const svc = app.get(AttendanceService);
    expect(await svc.autoClose(tenantId)).toBe(1);
    expect(await svc.autoClose(tenantId)).toBe(0);
    const day = (await owner.get(`/attendance/day?userId=${t.id}&date=${YESTERDAY}`)).body as { id: string; kind: string; at: string; estimated: boolean; source: string; approvedAt: string | null }[];
    const out = day.find((x) => x.kind === 'CHECK_OUT')!;
    expect(out).toMatchObject({ estimated: true, source: 'AUTO', approvedAt: null });
    expect(new Date(out.at).getTime()).toBe(local(YESTERDAY, '18:40').getTime());
    expect(await notes(owner, 'attendance.estimated_pending')).toHaveLength(1);
    const ts = (await owner.get(`/attendance/timesheet?userId=${t.id}&month=${YESTERDAY.slice(0, 7)}`)).body;
    expect(ts.days.find((d: { date: string }) => d.date === YESTERDAY)).toMatchObject({ checkIn: '08:05', checkOut: '18:40', estimated: true });
    // Ofis onaylar; teknisyen onaylayamaz.
    expect((await t.client.post(`/attendance/events/${out.id}/approve`)).status).toBe(403);
    expect((await owner.post(`/attendance/events/${out.id}/approve`)).body.approvedAt).toBeTruthy();
    expect((await owner.post(`/attendance/events/${out.id}/approve`)).body.code).toBe('ATTENDANCE_NOT_PENDING');
  });

  it('kabul 9: ofis düzeltmesi gerekçe ister, eski ve yeni değer kalır; teknisyen kendi kaydını değiştiremez, düzeltme isteyebilir', async () => {
    const t = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const a = (await t.client.post('/attendance/events', { kind: 'CHECK_IN', at: iso(YESTERDAY, '08:30'), sentAt: new Date().toISOString(), clientId: uuid(), location: HERE })).body;
    expect((await owner.post(`/attendance/events/${a.id}/correct`, { at: iso(YESTERDAY, '08:00') })).status).toBe(422);
    expect((await t.client.post(`/attendance/events/${a.id}/correct`, { at: iso(YESTERDAY, '07:00'), reason: 'Erken geldim' })).status).toBe(403);
    expect((await office.client.post(`/attendance/events/${a.id}/correct`, { at: iso(YESTERDAY, '07:00'), reason: 'Erken geldim' })).status).toBe(403);
    const c = await owner.post(`/attendance/events/${a.id}/correct`, { at: iso(YESTERDAY, '08:00'), reason: 'Servis aracı gecikmesi' });
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ source: 'OFFICE', supersedesId: a.id, reason: 'Servis aracı gecikmesi' });
    expect((await owner.post(`/attendance/events/${a.id}/correct`, { at: iso(YESTERDAY, '08:10'), reason: 'İkinci düzeltme' })).body.code).toBe('ATTENDANCE_ALREADY_CORRECTED');
    const day = (await t.client.get(`/attendance/day?userId=${t.id}&date=${YESTERDAY}`)).body;
    expect(day).toHaveLength(2);
    const ts = (await t.client.get(`/attendance/timesheet?month=${YESTERDAY.slice(0, 7)}`)).body;
    expect(ts.days.find((d: { date: string }) => d.date === YESTERDAY).checkIn).toBe('08:00');
    const audit = await sql(`SELECT before, after FROM audit_log WHERE action = 'attendance.correct'`);
    expect(new Date(audit[0].before.at).getTime()).toBe(local(YESTERDAY, '08:30').getTime());
    expect(new Date(audit[0].after.at).getTime()).toBe(local(YESTERDAY, '08:00').getTime());
    // Eski satır veritabanında da değiştirilemez.
    await expect(sql(`UPDATE attendance_event SET at = now() WHERE id = $1`, [a.id])).rejects.toThrow();
    expect((await t.client.post('/attendance/correction-requests', { workDate: YESTERDAY, note: 'Çıkışım 18:00 olacaktı' })).status).toBe(201);
    expect(await notes(owner, 'attendance.correction_requested')).toHaveLength(1);
  });

  it('kabul 10: nöbet çağrı süresi "Yola çıktım"dan kapanışa; yoksa varıştan 30 dk önce başlar ve tahmini işaretlenir', async () => {
    await owner.put('/settings/work-hours', ALWAYS_CLOSED);
    const t = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const e = await elevatorFor();
    const now = (await owner.get('/on-call/now')).body;
    await owner.put(`/on-call/${now.weekStart}`, { userId: t.id });
    const f1 = (await owner.post('/faults', { elevatorId: e.id, description: 'Gece arızası' })).body;
    expect(f1).toMatchObject({ status: 'ASSIGNED', assigneeId: t.id, outOfHours: true });
    // "Yola çıktım": yalnızca atanan kişi; tekrar basmak ilk anı korur.
    expect((await t2.client.post(`/faults/${f1.id}/depart`)).status).toBe(404);
    const d1 = await t.client.post(`/faults/${f1.id}/depart`);
    expect(d1.status).toBe(201);
    expect((await t.client.post(`/faults/${f1.id}/depart`)).body.departedAt).toBe(d1.body.departedAt);
    expect((await t.client.get(`/faults/${f1.id}`)).body.departedAt).toBe(d1.body.departedAt);

    const f2 = (await owner.post('/faults', { elevatorId: e.id, description: 'Gece arızası 2' })).body;
    // Saatler sabitlenir: dün 02:10 açıldı, 02:25 yola çıktı, 04:05 kapandı.
    await sql(`UPDATE fault SET status = 'RESOLVED', created_at = $2, departed_at = $3, arrived_at = $4, resolved_at = $5 WHERE id = $1`, [f1.id, local(YESTERDAY, '02:10'), local(YESTERDAY, '02:25'), local(YESTERDAY, '02:50'), local(YESTERDAY, '04:05')]);
    // İkincisinde "Yola çıktım" yok: 05:00 varış → 04:30 başlangıç (tahmini), 05:45 kapanış → 75 dk.
    await sql(`UPDATE fault SET status = 'RESOLVED', created_at = $2, arrived_at = $3, resolved_at = $4 WHERE id = $1`, [f2.id, local(YESTERDAY, '04:20'), local(YESTERDAY, '05:00'), local(YESTERDAY, '05:45')]);
    const ts = (await t.client.get(`/attendance/timesheet?month=${YESTERDAY.slice(0, 7)}`)).body;
    const calls = ts.callouts as { faultId: string; minutes: number; estimated: boolean }[];
    expect(calls.find((c) => c.faultId === f1.id)).toMatchObject({ minutes: 100, estimated: false });
    expect(calls.find((c) => c.faultId === f2.id)).toMatchObject({ minutes: 75, estimated: true });
    expect(ts.days.find((d: { date: string }) => d.date === YESTERDAY)).toMatchObject({ calloutMinutes: 175, calloutEstimated: true });
  });

  it('kabul 11: haftada 49 saat → 4 saat fazla çalışma; kilitli ay sonradan değiştirilemez', async () => {
    await owner.put('/settings/work-hours', DEFAULT_WORK_HOURS);
    const t = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const month = previousPeriod(periodOf(new Date()));
    const mon = weekStartOf(`${month}-07`); // ayın ilk 7 gününe düşen pazartesi; hafta ay içinde kalır
    const monday = mon < `${month}-01` ? addDays(mon, 7) : mon;
    for (let i = 0; i < 5; i++) {
      const d = addDays(monday, i);
      expect((await owner.post('/attendance/manual', { userId: t.id, kind: 'CHECK_IN', at: iso(d, '08:00'), reason: 'Geçmiş kayıt' })).status).toBe(201);
      expect((await owner.post('/attendance/manual', { userId: t.id, kind: 'CHECK_OUT', at: iso(d, '18:48'), reason: 'Geçmiş kayıt' })).status).toBe(201);
    }
    const ts = (await owner.get(`/attendance/timesheet?userId=${t.id}&month=${month}`)).body;
    expect(ts.summary).toMatchObject({ workedMinutes: 49 * 60, overtimeMinutes: 4 * 60, normalMinutes: 45 * 60 });
    expect(ts.days.find((d: { date: string }) => d.date === addDays(monday, 4)).overtimeMinutes).toBe(240);

    // Kilit: açık ay kilitlenemez; ofis (attendance.read) kilitleyemez.
    expect((await owner.post('/attendance/lock', { month: periodOf(new Date()) })).body.code).toBe('TIMESHEET_MONTH_OPEN');
    expect((await office.client.post('/attendance/lock', { month })).status).toBe(403);
    expect((await office.client.get(`/attendance/summary?month=${month}`)).status).toBe(200);
    expect((await owner.post('/attendance/lock', { month, userIds: [t.id] })).body).toEqual({ month, locked: 1 });
    const first = (await owner.get(`/attendance/day?userId=${t.id}&date=${monday}`)).body[0];
    expect((await owner.post(`/attendance/events/${first.id}/correct`, { at: iso(monday, '09:00'), reason: 'Kilit sonrası' })).body.code).toBe('TIMESHEET_LOCKED');
    expect((await owner.post('/attendance/manual', { userId: t.id, kind: 'CHECK_IN', at: iso(addDays(monday, 5), '09:00'), reason: 'Kilit sonrası' })).body.code).toBe('TIMESHEET_LOCKED');
    // Veritabanı da kilitli aya ofis kaydını reddeder.
    await expect(
      sql(`INSERT INTO attendance_event (id, tenant_id, user_id, kind, at, received_at, work_date, source, reason) VALUES (gen_random_uuid(), $1, $2, 'CHECK_IN', now(), now(), $3, 'OFFICE', 'x')`, [tenantId, t.id, monday]),
    ).rejects.toThrow(/TIMESHEET_LOCKED/);
    const locked = (await t.client.get(`/attendance/timesheet?month=${month}`)).body;
    expect(locked).toMatchObject({ locked: true });
    expect(locked.summary.overtimeMinutes).toBe(240);
  });

  it('yetki: teknisyen başkasının puantajını ve gününü göremez (404), özet ve elle kayıt 403', async () => {
    const t1 = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const month = TODAY.slice(0, 7);
    expect((await t2.client.get(`/attendance/timesheet?userId=${t1.id}&month=${month}`)).status).toBe(404);
    expect((await t2.client.get(`/attendance/day?userId=${t1.id}&date=${TODAY}`)).status).toBe(404);
    expect((await t2.client.get(`/attendance/summary?month=${month}`)).status).toBe(403);
    expect((await t2.client.post('/attendance/manual', { userId: t1.id, kind: 'CHECK_IN', at: new Date().toISOString(), reason: 'deneme' })).status).toBe(403);
    expect((await t2.client.get(`/me/timesheet?month=${month}`)).status).toBe(200);
  });
});
