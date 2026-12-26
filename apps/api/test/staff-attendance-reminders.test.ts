import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, DEFAULT_STAFF_SETTINGS, DEFAULT_WORK_HOURS, istanbulDate, notificationCategory, weekStartOf } from '@artlift/shared';
import { createStaff, loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';
import { AttendanceService } from '../src/staff/attendance.service.js';
import { StaffScanService } from '../src/staff/staff-scan.service.js';

/**
 * Mesai hatırlatmaları (19.12.2026, sahip isteği): sabah "mesaini başlatmayı unutma", akşam "mesaini bitirmeyi unutma".
 * Günler geçen haftadan sabit seçilir (testin çalıştığı güne/saate bağlı değil): MON pazartesi, SAT cumartesi.
 */
const MON = weekStartOf(addDays(istanbulDate(), -7));
const TUE = addDays(MON, 1);
const WED = addDays(MON, 2);
const SAT = addDays(MON, 5);
const local = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+03:00`);
const iso = (date: string, hhmm: string) => local(date, hhmm).toISOString();
const uuid = () => crypto.randomUUID();
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 12 };

let app: INestApplication;
let owner: Client;
let tenantId: string;
let svc: AttendanceService;
beforeAll(async () => {
  app = await startApp();
  svc = app.get(AttendanceService);
});
beforeEach(async () => {
  await resetData();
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

type Note = { type: string; data: Record<string, unknown> };
const notes = async (c: Client, type: string) => ((await c.get('/notifications')).body.items as Note[]).filter((n) => n.type === type);
const event = (c: Client, kind: 'CHECK_IN' | 'CHECK_OUT', date: string, hhmm: string) =>
  c.post('/attendance/events', { kind, at: iso(date, hhmm), sentAt: new Date().toISOString(), clientId: uuid(), location: HERE });

async function approvedLeave(userId: string, startDate: string, endDate: string, startHalf = false) {
  await sql(
    `INSERT INTO leave_request (id, tenant_id, number, user_id, type, start_date, end_date, start_half, days, status, requested_by_id, updated_at)
     VALUES (gen_random_uuid(), $1, $2, $3, 'ANNUAL', $4, $5, $6, 1, 'APPROVED', $3, now())`,
    [tenantId, `IZN-T-${uuid().slice(0, 8)}`, userId, startDate, endDate, startHalf],
  );
}

describe('Mesai hatırlatmaları', () => {
  it('sabah: iş gününde başlangıç + 5 dk; giriş yapmış, izinli ve yetkisiz kişiye gitmez; günde bir kez; tatil ve hafta sonu yok', async () => {
    const t1 = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const t3 = await createStaff(app, owner, 'Teknisyen', '0533 333 33 33');
    const t4 = await createStaff(app, owner, 'Teknisyen', '0533 444 44 44');
    // "Günü başlat" yetkisi olmayan şirket personeli
    expect((await owner.post('/roles', { name: 'Sadece cari', side: 'COMPANY', permissions: ['customer.read'] })).status).toBe(201);
    const noRecord = await createStaff(app, owner, 'Sadece cari', '0533 555 55 55');
    expect((await owner.put('/settings/work-hours', { ...DEFAULT_WORK_HOURS, holidays: [{ date: WED, name: 'Resmi tatil' }] })).status).toBe(200);

    expect((await event(t2.client, 'CHECK_IN', MON, '08:50')).status).toBe(201);
    await approvedLeave(t3.id, MON, TUE); // tam gün izinli
    await approvedLeave(t4.id, MON, MON, true); // öğleden sonra izinli → sabah çalışıyor

    // 09:04 henüz erken
    expect(await svc.startReminders(tenantId, local(MON, '09:04'))).toBe(0);
    // 09:05: t1 ve t4. Yetkiliye (firma sahibi) gitmez: yetkililerin mesaisi tutulmaz (19.12.2026 Cenk).
    expect(await svc.startReminders(tenantId, local(MON, '09:05'))).toBe(2);
    expect(await notes(owner, 'attendance.start_reminder')).toHaveLength(0);
    const n1 = await notes(t1.client, 'attendance.start_reminder');
    expect(n1).toHaveLength(1);
    expect(n1[0]!.data).toMatchObject({ date: MON, name: 'Test', url: '/me' });
    expect(await notes(t4.client, 'attendance.start_reminder')).toHaveLength(1);
    expect(await notes(t2.client, 'attendance.start_reminder')).toHaveLength(0);
    expect(await notes(t3.client, 'attendance.start_reminder')).toHaveLength(0);
    expect(await notes(noRecord.client, 'attendance.start_reminder')).toHaveLength(0);
    // Aynı gün ikinci kez gitmez (5 dakikalık tarama tekrar çalışsa da).
    expect(await svc.startReminders(tenantId, local(MON, '09:10'))).toBe(0);
    expect(await svc.startReminders(tenantId, local(MON, '11:00'))).toBe(0);
    expect(await notes(t1.client, 'attendance.start_reminder')).toHaveLength(1);

    // Mesai bittikten sonra "Günaydın" gönderilmez (sunucu gün içinde geç açıldıysa).
    expect(await svc.startReminders(tenantId, local(TUE, '19:00'))).toBe(0);
    // Tatil ve hafta sonu: hiçbir şey.
    expect(await svc.startReminders(tenantId, local(WED, '09:30'))).toBe(0);
    expect(await svc.startReminders(tenantId, local(SAT, '09:30'))).toBe(0);
    expect(await svc.startReminders(tenantId, local(addDays(SAT, 1), '09:30'))).toBe(0);
    // Tarama sonucu da sayar (aynı kurallar).
    expect((await app.get(StaffScanService).attendanceReminders(local(SAT, '10:00'))).startReminders).toBe(0);
  });

  it('sabah: hatırlatmayı kapatan kişiye gitmez; ayardan kapatılınca kimseye gitmez; dakika ayarı uygulanır; push metninde ad yok', async () => {
    const t1 = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    // Kişi kendi tercihinden kapatır (kategori yalnız "Günü başlat" yetkisi olanda listelenir).
    const prefs = (await t1.client.get('/me/notification-preferences')).body.items as { category: string; enabled: boolean }[];
    expect(prefs.find((i) => i.category === 'ATTENDANCE_REMINDERS')).toMatchObject({ enabled: true });
    expect((await t1.client.put('/me/notification-preferences', { items: [{ category: 'ATTENDANCE_REMINDERS', channel: 'PUSH', enabled: false }] })).status).toBe(200);
    // Push aboneliği olan t2'ye anlık bildirim adsız metinle, /me adresiyle gider.
    expect((await t2.client.post('/me/push/subscriptions', { endpoint: 'https://fcm.googleapis.com/fcm/send/t2', keys: { p256dh: 'BPublicKeyForTests000000000', auth: 'authsecret000' } })).status).toBe(201);

    // Ayar: 15 dk sonra
    const settings = { ...DEFAULT_STAFF_SETTINGS, attendance: { ...DEFAULT_STAFF_SETTINGS.attendance, startReminderMinutes: 15 } };
    expect((await owner.put('/settings/staff', settings)).status).toBe(200);
    expect(await svc.startReminders(tenantId, local(MON, '09:10'))).toBe(0);
    expect(await svc.startReminders(tenantId, local(MON, '09:15'))).toBe(1); // yalnız t2 (yetkiliye gitmez, 19.12.2026)
    expect(await notes(t1.client, 'attendance.start_reminder')).toHaveLength(0);
    const push = await sql(`SELECT body, data FROM message WHERE recipient_user_id = $1 AND channel = 'PUSH'`, [t2.id]);
    expect(push).toHaveLength(1);
    expect(push[0].body).toBe('Günaydın, mesaini başlatmayı unutma.');
    expect(push[0].data.payload.url).toBe('/me');

    // Ayardan kapatılınca kimseye gitmez.
    expect((await owner.put('/settings/staff', { ...settings, attendance: { ...settings.attendance, startReminder: false } })).status).toBe(200);
    expect(await svc.startReminders(tenantId, local(TUE, '09:30'))).toBe(0);
  });

  it('yetki: teknisyen mesai ayarlarını değiştiremez; yetkisiz personelin tercihlerinde mesai hatırlatması yok', async () => {
    const t1 = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    expect((await t1.client.put('/settings/staff', { ...DEFAULT_STAFF_SETTINGS, attendance: { ...DEFAULT_STAFF_SETTINGS.attendance, startReminder: false } })).status).toBe(403);
    expect((await owner.post('/roles', { name: 'Sadece cari', side: 'COMPANY', permissions: ['customer.read'] })).status).toBe(201);
    const other = await createStaff(app, owner, 'Sadece cari', '0533 555 55 55');
    const cats = ((await other.client.get('/me/notification-preferences')).body.items as { category: string }[]).map((i) => i.category);
    expect(cats).not.toContain('ATTENDANCE_REMINDERS');
    // Ayar sınırları: 0–120 dk
    const bad = await owner.put('/settings/staff', { ...DEFAULT_STAFF_SETTINGS, attendance: { ...DEFAULT_STAFF_SETTINGS.attendance, endReminderMinutes: 500 } });
    expect(bad.status).toBe(422);
    expect(notificationCategory('attendance.start_reminder')).toBe('ATTENDANCE_REMINDERS');
    expect(notificationCategory('attendance.forgot_checkout')).toBe('ATTENDANCE_REMINDERS');
  });

  it('akşam: mesai bitişinde günü başlatıp bitirmeyene bir kez; çıkış yapmışa gitmez; geç "unuttun" son uyarı olarak kalır', async () => {
    const t1 = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const t3 = await createStaff(app, owner, 'Teknisyen', '0533 333 33 33');
    expect((await event(t1.client, 'CHECK_IN', MON, '08:55')).status).toBe(201);
    expect((await event(t2.client, 'CHECK_IN', MON, '08:58')).status).toBe(201);
    expect((await event(t2.client, 'CHECK_OUT', MON, '18:40')).status).toBe(201);

    expect(await svc.endReminders(tenantId, local(MON, '18:59'))).toBe(0);
    expect(await svc.endReminders(tenantId, local(MON, '19:00'))).toBe(1);
    const n1 = await notes(t1.client, 'attendance.end_reminder');
    expect(n1).toHaveLength(1);
    expect(n1[0]!.data).toMatchObject({ date: MON, name: 'Test', url: '/me' });
    expect(await notes(t2.client, 'attendance.end_reminder')).toHaveLength(0);
    expect(await notes(t3.client, 'attendance.end_reminder')).toHaveLength(0);
    expect(await notes(owner, 'attendance.end_reminder')).toHaveLength(0);
    expect(await svc.endReminders(tenantId, local(MON, '19:30'))).toBe(0);
    // Mesai bitişi + 2 saat: eski "Günü bitirmeyi unuttun" yine bir kez gider.
    expect(await svc.forgotReminders(tenantId, local(MON, '21:00'))).toBe(1);
    expect(await notes(t1.client, 'attendance.forgot_checkout')).toHaveLength(1);

    // "Unuttun" saati geldiyse akşam hatırlatması artık gönderilmez (arka arkaya iki bildirim olmasın).
    expect((await event(t3.client, 'CHECK_IN', TUE, '09:00')).status).toBe(201);
    expect(await svc.endReminders(tenantId, local(TUE, '21:00'))).toBe(0);
    // Hafta sonu çalışması: akşam hatırlatması yok (kapalı gün).
    expect((await event(t3.client, 'CHECK_IN', SAT, '10:00')).status).toBe(201);
    expect(await svc.endReminders(tenantId, local(SAT, '19:00'))).toBe(0);
  });

  it('kişiye özel mesai saati (24.12.2026): hatırlatmalar kişinin saatine göre; yalnız staff.manage değiştirir; kayıt denetime yazılır', async () => {
    const early = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11'); // 08:00–17:00
    const normal = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22'); // firma: 09:00–19:00
    // Teknisyen kendi saatini veya başkasınınkini değiştiremez.
    expect((await early.client.put(`/staff/${early.id}/work-hours`, { start: '06:00', end: '07:00' })).status).toBe(403);
    // Geçersiz: başlangıç bitişten sonra, biri boş.
    expect((await owner.put(`/staff/${early.id}/work-hours`, { start: '17:00', end: '08:00' })).status).toBe(422);
    expect((await owner.put(`/staff/${early.id}/work-hours`, { start: '08:00', end: null })).status).toBe(422);
    const ok = await owner.put(`/staff/${early.id}/work-hours`, { start: '8.00', end: '17:00' });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ workStart: '08:00', workEnd: '17:00' });
    expect((await owner.get(`/staff/${early.id}`)).body.user).toMatchObject({ workStart: '08:00', workEnd: '17:00' });
    const audit = await sql(`SELECT after FROM audit_log WHERE action = 'staff.work_hours' AND entity_id = $1`, [early.id]);
    expect(audit[0].after).toEqual({ workStart: '08:00', workEnd: '17:00' });

    // Sabah: 08:05'te yalnız erken başlayan; 09:05'te diğeri.
    expect(await svc.startReminders(tenantId, local(MON, '08:05'))).toBe(1);
    expect(await notes(early.client, 'attendance.start_reminder')).toHaveLength(1);
    expect(await notes(normal.client, 'attendance.start_reminder')).toHaveLength(0);
    expect(await svc.startReminders(tenantId, local(MON, '09:05'))).toBe(1);
    expect(await notes(normal.client, 'attendance.start_reminder')).toHaveLength(1);

    // Akşam: erken başlayan 17:00'de, diğeri 19:00'da.
    expect((await event(early.client, 'CHECK_IN', MON, '08:00')).status).toBe(201);
    expect((await event(normal.client, 'CHECK_IN', MON, '09:00')).status).toBe(201);
    expect(await svc.endReminders(tenantId, local(MON, '17:00'))).toBe(1);
    expect(await notes(early.client, 'attendance.end_reminder')).toHaveLength(1);
    expect(await svc.endReminders(tenantId, local(MON, '19:00'))).toBe(1);
    // "Unuttun": erken başlayan 19:00'da (17:00 + 2 saat), diğeri 21:00'de.
    expect(await svc.forgotReminders(tenantId, local(MON, '19:00'))).toBe(1);
    expect(await notes(early.client, 'attendance.forgot_checkout')).toHaveLength(1);
    expect(await notes(normal.client, 'attendance.forgot_checkout')).toHaveLength(0);

    // Firmanın saatine dön: ikisi boş.
    expect((await owner.put(`/staff/${early.id}/work-hours`, { start: null, end: null })).body).toEqual({ workStart: null, workEnd: null });
  });

  it('ana sayfa hatırlatması: /attendance/today kişinin bugünkü mesai saatini ve durumunu döner', async () => {
    const t1 = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const open = await owner.put('/settings/work-hours', { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map(() => ({ open: true, start: '09:00', end: '19:00' })) });
    expect(open.status).toBe(200);
    expect((await owner.put(`/staff/${t1.id}/work-hours`, { start: '08:00', end: '17:00' })).status).toBe(200);
    const before = (await t1.client.get('/attendance/today')).body;
    expect(before.prompt).toEqual({ shift: { start: '08:00', end: '17:00' }, endTime: '17:00', onLeave: false, startedToday: false, carriedOver: false });
    expect((await t1.client.post('/attendance/events', { kind: 'CHECK_IN', at: new Date().toISOString(), clientId: uuid(), location: HERE })).status).toBe(201);
    const after = (await t1.client.get('/attendance/today')).body;
    expect(after).toMatchObject({ checkedIn: true, prompt: { startedToday: true, carriedOver: false } });
    // Bugün tam gün izinli: sabah hatırlatması çıkmasın.
    const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    await approvedLeave(t2.id, istanbulDate(), istanbulDate());
    expect((await t2.client.get('/attendance/today')).body.prompt).toMatchObject({ onLeave: true, shift: { start: '09:00', end: '19:00' } });
  });
});

describe('Mesai takip (ana sayfa, 26.12.2026)', () => {
  type Board = Awaited<ReturnType<AttendanceService['board']>>;

  it('kim mesaide, kim başlatmadı; uyarı kişinin kendi saatine göre başlangıç + 5 dk ile mesai bitişi arasında', async () => {
    const t1 = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const t3 = await createStaff(app, owner, 'Teknisyen', '0533 333 33 33');
    const t4 = await createStaff(app, owner, 'Teknisyen', '0533 444 44 44');
    const t5 = await createStaff(app, owner, 'Teknisyen', '0533 555 55 55');
    await sql(`UPDATE app_user SET work_start = '10:00', work_end = '20:00' WHERE id = $1`, [t5.id]);
    expect((await event(t2.client, 'CHECK_IN', MON, '08:50')).status).toBe(201);
    expect((await event(t4.client, 'CHECK_IN', MON, '08:40')).status).toBe(201);
    expect((await event(t4.client, 'CHECK_OUT', MON, '08:58')).status).toBe(201);
    await approvedLeave(t3.id, MON, MON);

    const auth = { tenantId, userId: t1.id, permissions: new Set(['attendance.read']) } as unknown as Parameters<AttendanceService['board']>[0];
    const at = async (date: string, hhmm: string, a = auth) => {
      const b: Board = await svc.board(a, local(date, hhmm));
      return new Map(b.items.map((i) => [i.user.id, i]));
    };
    const early = await at(MON, '09:04');
    expect(early.size).toBe(5); // firma sahibi listede yok: yetkililerin mesaisi tutulmaz
    expect(early.get(t1.id)).toMatchObject({ state: 'NOT_STARTED', late: false, startedAt: null });

    const b = await at(MON, '09:05');
    expect([...b.keys()][0]).toBe(t1.id); // uyarı isteyen en üstte
    expect(b.get(t1.id)).toMatchObject({ state: 'NOT_STARTED', late: true, phone: null });
    expect(b.get(t2.id)).toMatchObject({ state: 'WORKING', late: false, startedAt: local(MON, '08:50') });
    expect(b.get(t3.id)).toMatchObject({ state: 'LEAVE', late: false });
    expect(b.get(t4.id)).toMatchObject({ state: 'DONE', late: false, endedAt: local(MON, '08:58') });
    expect(b.get(t5.id)).toMatchObject({ state: 'NOT_STARTED', late: false }); // kendi mesaisi 10:00'da
    expect((await at(MON, '10:05')).get(t5.id)!.late).toBe(true);
    // Mesai bitince uyarı düşer, satır kırmızı kalır.
    expect((await at(MON, '19:00')).get(t1.id)).toMatchObject({ state: 'NOT_STARTED', late: false });
    // Hafta sonu kimse uyarıya girmez.
    expect((await at(SAT, '11:00')).get(t1.id)).toMatchObject({ state: 'OFF', late: false });
    // Telefon yalnız personel kartını görebilene.
    const withPhone = await at(MON, '09:05', { ...auth, permissions: new Set(['attendance.read', 'staff.read']) });
    expect(withPhone.get(t1.id)!.phone).toBe('+905331111111');
  });

  it('yetki: puantajı görme izni olmayan teknisyen göremez; konum yanıtta yok', async () => {
    const t1 = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    expect((await t1.client.get('/attendance/board')).status).toBe(403);
    const r = await owner.get('/attendance/board');
    expect(r.status).toBe(200);
    expect(r.body.items.map((i: { user: { id: string } }) => i.user.id)).toContain(t1.id);
    expect(JSON.stringify(r.body)).not.toMatch(/latitude|longitude/);
  });
});
