import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, DEFAULT_WORK_HOURS, istanbulDate, weekdayOf, weekStartOf } from '@artlift/shared';
import { createStaff, loginAs, OWNER, resetData, sentSms, sms, startApp, type Client } from './helpers.js';
import { StaffScanService } from '../src/staff/staff-scan.service.js';

const ALWAYS_OPEN = { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map(() => ({ open: true, start: '00:00', end: '23:59' })) };
const ALWAYS_CLOSED = { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map((d) => ({ ...d, open: false })) };
const TODAY = istanbulDate();
/** Türkiye saatiyle verilen günün saati (testler günün saatinden bağımsız). */
const at = (date: string, hhmm = '10:00') => new Date(`${date}T${hhmm}:00+03:00`);
const uuid = () => crypto.randomUUID();
const yearsAgo = (date: string, n: number) => `${Number(date.slice(0, 4)) - n}${date.slice(4)}`;
/** Bugünden en az `min` gün sonraki ilk haftanın verilen günü (0 = pazartesi … 4 = cuma). */
const nextWeekday = (min: number, weekday: number) => addDays(weekStartOf(addDays(TODAY, min + 7)), weekday);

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

async function profile(userId: string, body: Record<string, unknown>) {
  const r = await owner.put(`/staff/${userId}/profile`, body);
  if (r.status !== 200) throw new Error(JSON.stringify(r.body));
  return r.body;
}

async function leave(c: Client, body: Record<string, unknown>) {
  const r = await c.post('/leave', { type: 'ANNUAL', ...body });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  return r.body;
}

describe('İzin hakkı ve bakiye', () => {
  it('kabul 1–2: yıl dönümünde hak bir kez yazılır; 50 yaş üstü en az 20 gün', async () => {
    const t1 = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const day = addDays(TODAY, 60);
    // t1: kıdem 6 yıl, 36 yaşında → 20 gün. t2: kıdem 2 yıl, 52 yaşında → 14 değil 20 gün.
    await profile(t1.id, { hireDate: yearsAgo(day, 6), birthDate: yearsAgo(day, 36) });
    await profile(t2.id, { hireDate: yearsAgo(day, 2), birthDate: yearsAgo(addDays(day, -30), 52) });
    const scan = app.get(StaffScanService);
    const r1 = await scan.scan(at(day));
    expect(r1.accruals).toBe(2);
    expect((await scan.scan(at(day, '14:00'))).accruals).toBe(0);
    const b1 = (await t1.client.get(`/leave/balance/${t1.id}`)).body;
    expect(b1.balance).toBe('20.0');
    expect(b1.entries).toMatchObject([{ kind: 'ACCRUAL', days: '20.0', effectiveOn: day }]);
    expect((await owner.get(`/leave/balance/${t2.id}`)).body.balance).toBe('20.0');
    expect(await notes(t1.client, 'leave.accrued')).toHaveLength(1);
    // Kişi kartı açılmadan önceki yıl dönümleri geriye dönük yazılmaz (açılış bakiyesi elle girilir).
    expect((await sql(`SELECT count(*)::int AS n FROM leave_ledger WHERE user_id = $1`, [t1.id]))[0].n).toBe(1);
  });

  it('kabul 3: 1 yılı dolmayan personele hak yazılmaz; talepte "bakiye eksiye düşecek" uyarısı, talep yine gider', async () => {
    const t = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    await profile(t.id, { hireDate: addDays(TODAY, -90) });
    expect((await app.get(StaffScanService).scan(at(addDays(TODAY, 30)))).accruals).toBe(0);
    const start = nextWeekday(7, 1);
    const p = await t.client.post('/leave/preview', { type: 'ANNUAL', startDate: start, endDate: start });
    expect(p.status).toBe(201);
    expect(p.body).toMatchObject({ days: '1.0', balance: '0.0', remainingAfter: '-1.0' });
    expect(p.body.warnings).toContain('BALANCE_NEGATIVE');
    const l = await leave(t.client, { startDate: start, endDate: start, clientId: uuid() });
    expect(l).toMatchObject({ status: 'REQUESTED', days: '1.0' });
    expect(l.number).toMatch(/^IZN-\d{4}-0001$/);
    expect(l.evaluation.warnings).toContain('BALANCE_NEGATIVE');
    // Onaylayana bildirim gider.
    expect(await notes(owner, 'leave.requested')).toHaveLength(1);
  });

  it('kabul 4: cuma–salı arası, pazartesi resmi tatil → 2 iş günü; kalan bakiye talep ekranında', async () => {
    const t = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const fri = nextWeekday(7, 4);
    const mon = addDays(fri, 3);
    const tue = addDays(fri, 4);
    expect((await owner.put('/settings/work-hours', { ...DEFAULT_WORK_HOURS, holidays: [{ date: mon, name: 'Resmi tatil' }] })).status).toBe(200);
    await profile(t.id, { hireDate: addDays(TODAY, -800) });
    expect((await owner.post(`/leave/ledger/${t.id}`, { kind: 'OPENING', days: '10.0', effectiveOn: TODAY })).status).toBe(201);
    // Açılış bir kez girilir.
    expect((await owner.post(`/leave/ledger/${t.id}`, { kind: 'OPENING', days: '3.0', effectiveOn: TODAY })).body.code).toBe('LEAVE_OPENING_EXISTS');
    const p = (await t.client.post('/leave/preview', { type: 'ANNUAL', startDate: fri, endDate: tue })).body;
    expect(p).toMatchObject({ days: '2.0', balance: '10.0', remainingAfter: '8.0', warnings: [] });
    // Bekleyen talep kalan bakiyeden düşülür; onayda kullanım satırı yazılır.
    const l = await leave(t.client, { startDate: fri, endDate: tue });
    expect((await owner.post(`/leave/${l.id}/approve`, {})).status).toBe(201);
    const b = (await t.client.get(`/leave/balance/${t.id}`)).body;
    expect(b.balance).toBe('8.0');
    expect(b.entries.map((e: { kind: string }) => e.kind)).toEqual(['OPENING', 'USAGE']);
    expect(await notes(t.client, 'leave.approved')).toHaveLength(1);
    // Onaylı izin iptali (başlamadan): gerekçe zorunlu, iade satırı yazılır.
    expect((await owner.post(`/leave/${l.id}/cancel`, {})).status).toBe(422);
    expect((await owner.post(`/leave/${l.id}/cancel`, { reason: 'İş yoğunluğu' })).status).toBe(201);
    expect((await t.client.get(`/leave/balance/${t.id}`)).body.balance).toBe('10.0');
    // Bakiye satırları değiştirilemez / silinemez (veritabanı).
    await expect(sql(`UPDATE leave_ledger SET days = 99 WHERE user_id = $1`, [t.id])).rejects.toThrow();
  });

  it('düzeltme gerekçe ister; teknisyen kendi talebini çevrimdışı tekrar gönderse bir kez yazılır', async () => {
    const t = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    await profile(t.id, { hireDate: addDays(TODAY, -800) });
    expect((await owner.post(`/leave/ledger/${t.id}`, { kind: 'ADJUSTMENT', days: '-1.0', effectiveOn: TODAY })).status).toBe(422);
    expect((await owner.post(`/leave/ledger/${t.id}`, { kind: 'ADJUSTMENT', days: '-1.0', effectiveOn: TODAY, reason: 'Hatalı açılış' })).status).toBe(201);
    const start = nextWeekday(7, 2);
    const clientId = uuid();
    const a = await leave(t.client, { startDate: start, endDate: start, clientId });
    const b = await leave(t.client, { startDate: start, endDate: start, clientId });
    expect(b.id).toBe(a.id);
    expect((await owner.get(`/leave?userId=${t.id}`)).body).toHaveLength(1);
  });
});

describe('İzin onayı ve nöbet', () => {
  it('kabul 5: nöbet haftasıyla çakışan izinde devir veya "nöbetsiz kalsın" seçimi zorunlu; seçim takvime ve geçmişe yazılır', async () => {
    const t1 = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const mon = nextWeekday(7, 0);
    const nextMon = addDays(mon, 7);
    await owner.put(`/on-call/${mon}`, { userId: t1.id });
    await owner.put(`/on-call/${nextMon}`, { userId: t1.id });
    const l = await leave(t1.client, { startDate: addDays(mon, 3), endDate: addDays(nextMon, 1) });
    expect(l.evaluation.warnings).toContain('ONCALL_CONFLICT');
    expect(l.evaluation.onCallWeeks).toEqual([mon, nextMon]);

    const missing = await owner.post(`/leave/${l.id}/approve`, { onCall: [{ weekStart: mon, userId: t2.id }] });
    expect(missing.status).toBe(409);
    expect(missing.body).toMatchObject({ code: 'LEAVE_ONCALL_DECISION_REQUIRED', meta: { weeks: [nextMon] } });
    expect((await owner.post(`/leave/${l.id}/approve`, { onCall: [{ weekStart: mon, userId: t1.id }, { weekStart: nextMon, userId: null }] })).body.code).toBe('ONCALL_SAME_USER');

    const ok = await owner.post(`/leave/${l.id}/approve`, { onCall: [{ weekStart: mon, userId: t2.id }, { weekStart: nextMon, userId: null }] });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ status: 'APPROVED', onCallDecision: 'HANDED_OVER' });
    const weeks = (await owner.get(`/on-call?from=${mon}&weeks=2`)).body.weeks;
    expect(weeks[0].user.id).toBe(t2.id);
    expect(weeks[1].user).toBeNull();
    const audit = await sql(`SELECT after FROM audit_log WHERE action = 'oncall.update' AND after->>'leave' = $1 ORDER BY created_at`, [l.number]);
    expect(audit.map((a) => a.after.decision)).toEqual(['HANDED_OVER', 'LEFT_EMPTY']);
  });

  it('kabul 6: izindeki teknisyene mahsur kalma bildirimi gitmez; ofis atarken "izinde" görür; nöbetçi izindeyse yetkiliye düşer', async () => {
    await owner.put('/settings/work-hours', ALWAYS_OPEN);
    const t1 = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const c = await owner.post('/customers', { name: 'Gençsa Sitesi' });
    const b = await owner.post('/buildings', { customerId: c.body.id, name: 'B Blok', managerName: 'Ceren', managerPhone: '0532 999 88 77' });
    const e = (await owner.post('/elevators', { buildingId: b.body.id, name: 'B Blok Asansör' })).body;
    const l = await leave(t1.client, { type: 'EXCUSE', startDate: TODAY, endDate: TODAY });
    expect((await owner.post(`/leave/${l.id}/approve`, {})).status).toBe(201);

    const f = await owner.post('/faults', { elevatorId: e.id, description: 'Mahsur', trapped: true });
    expect(f.status).toBe(201);
    expect(await notes(t1.client, 'fault.trapped')).toHaveLength(0);
    expect(await notes(t2.client, 'fault.trapped')).toHaveLength(1);
    const staff = (await owner.get('/on-call/staff')).body as { id: string; onLeave: boolean }[];
    expect(staff.find((s) => s.id === t1.id)!.onLeave).toBe(true);
    expect(staff.find((s) => s.id === t2.id)!.onLeave).toBe(false);
    const a = await owner.post(`/faults/${f.body.id}/assign`, { userId: t1.id });
    expect(a.body.warnings).toEqual(['ASSIGNEE_ON_LEAVE']);
    expect((await owner.post(`/faults/${f.body.id}/assign`, { userId: t2.id })).body.warnings).toEqual([]);

    // Mesai dışı: nöbetçi izinde → arıza nöbetçiye atanmaz, "nöbetçi yok" SMS'i yetkiliye gider.
    await owner.put('/settings/work-hours', ALWAYS_CLOSED);
    const now = (await owner.get('/on-call/now')).body;
    await owner.put(`/on-call/${now.weekStart}`, { userId: t1.id });
    sms(app).outbox.length = 0;
    const g = await owner.post('/faults', { elevatorId: e.id, description: 'Gece arızası' });
    expect(g.body).toMatchObject({ status: 'OPEN', assigneeId: null, outOfHours: true });
    const out = await sentSms(app);
    expect(out.some((m) => m.phone === OWNER.phone && /nöbetçi atanmamış/.test(m.text))).toBe(true);
    expect(out.some((m) => m.phone === '+905331111111')).toBe(false);
  });

  it('izin kısaltma (erken dönüş) artan günü iade eder; reddedilen talep bakiyeye dokunmaz', async () => {
    const t = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    await profile(t.id, { hireDate: addDays(TODAY, -800) });
    await owner.post(`/leave/ledger/${t.id}`, { kind: 'OPENING', days: '10.0', effectiveOn: TODAY });
    const mon = nextWeekday(7, 0);
    const l = await leave(t.client, { startDate: mon, endDate: addDays(mon, 4) });
    expect(l.days).toBe('5.0');
    await owner.post(`/leave/${l.id}/approve`, {});
    expect((await t.client.get('/me/leave')).body.balance).toBe('5.0');
    const s = await owner.post(`/leave/${l.id}/shorten`, { endDate: addDays(mon, 1), reason: 'Erken döndü' });
    expect(s.status).toBe(201);
    expect(s.body).toMatchObject({ endDate: addDays(mon, 1), days: '2.0' });
    expect((await t.client.get('/me/leave')).body.balance).toBe('8.0');
    const r = await leave(t.client, { startDate: addDays(mon, 14), endDate: addDays(mon, 14) });
    expect((await owner.post(`/leave/${r.id}/reject`, { note: 'Yoğunluk' })).body.status).toBe('REJECTED');
    expect(await notes(t.client, 'leave.rejected')).toHaveLength(1);
    expect((await t.client.get('/me/leave')).body.balance).toBe('8.0');
  });

  it('yetki: teknisyen başkasının iznini/bakiyesini göremez (404), onaylayamaz (403); ofis listeyi görür ama onaylayamaz', async () => {
    const t1 = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const start = nextWeekday(7, 2);
    const l = await leave(t1.client, { startDate: start, endDate: start });
    expect((await t2.client.get(`/leave/${l.id}`)).status).toBe(404);
    expect((await t2.client.get(`/leave/balance/${t1.id}`)).status).toBe(404);
    expect((await t2.client.get('/leave')).body).toHaveLength(0);
    expect((await t2.client.get(`/leave?userId=${t1.id}`)).body).toHaveLength(0);
    expect((await t2.client.post(`/leave/${l.id}/approve`, {})).status).toBe(403);
    expect((await t2.client.post(`/leave/${l.id}/cancel`, {})).status).toBe(404);
    expect((await t2.client.post('/leave', { type: 'ANNUAL', userId: t1.id, startDate: start, endDate: start })).status).toBe(403);
    expect((await t2.client.get(`/leave/calendar?month=${start.slice(0, 7)}`)).status).toBe(403);
    expect((await office.client.get('/leave')).body).toHaveLength(1);
    expect((await office.client.get(`/leave/calendar?month=${start.slice(0, 7)}`)).status).toBe(200);
    expect((await office.client.post(`/leave/${l.id}/approve`, {})).status).toBe(403);
    expect((await office.client.post(`/leave/ledger/${t1.id}`, { kind: 'OPENING', days: '5.0', effectiveOn: TODAY })).status).toBe(403);
    // Sahibi bekleyen talebini geri çekebilir.
    expect((await t1.client.post(`/leave/${l.id}/cancel`, {})).body.status).toBe('CANCELLED');
  });
});

describe('İzin ve bakım devri', () => {
  it('yarın izne çıkanın bekleyen bakımları ofise bildirilir; ofis o ay için başka teknisyene devreder (kart değişmez)', async () => {
    const t1 = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const c = await owner.post('/customers', { name: 'Gençsa Sitesi' });
    const b = await owner.post('/buildings', { customerId: c.body.id, name: 'B Blok', managerName: 'Ceren', managerPhone: '0532 999 88 77' });
    const e = (await owner.post('/elevators', { buildingId: b.body.id, name: 'B Blok Asansör', maintenanceTechnicianId: t1.id })).body;
    const list = (await owner.get('/maintenance')).body;
    expect(list.items).toHaveLength(1);
    const m = list.items[0];
    expect(m.assignedTechnicianId).toBe(t1.id);

    // "Yarın" hafta sonuna denk gelirse izin iş günü içermez (LEAVE_NO_WORKDAYS): bu ay içindeki bir sonraki iş günü
    // seçilir ve tarama onun bir gün öncesinin saatiyle çalıştırılır (test haftanın gününe bağlı kalmasın).
    let leaveDay = addDays(TODAY, 1);
    while (weekdayOf(leaveDay) > 4) leaveDay = addDays(leaveDay, 1);
    // Ay değişirse bakım listesi o ayın olmaz; ay sonunda (hafta içiyse) izin bugünden başlatılır.
    if (leaveDay.slice(0, 7) !== TODAY.slice(0, 7) && weekdayOf(TODAY) <= 4) leaveDay = TODAY;
    const scanAt = at(addDays(leaveDay, -1));
    const l = await leave(t1.client, { type: 'EXCUSE', startDate: leaveDay, endDate: leaveDay });
    await owner.post(`/leave/${l.id}/approve`, {});
    const scan = app.get(StaffScanService);
    expect(await scan.leaveTomorrow(tenantId, scanAt)).toBe(1);
    expect(await scan.leaveTomorrow(tenantId, scanAt)).toBe(0);
    const n = await notes(owner, 'leave.starts_tomorrow');
    expect(n).toHaveLength(1);
    expect(n[0].data).toMatchObject({ pendingMaintenance: 1 });

    expect((await t2.client.post('/maintenance/reassign', { fromUserId: t1.id, toUserId: t2.id })).status).toBe(403);
    const r = await owner.post('/maintenance/reassign', { fromUserId: t1.id, toUserId: t2.id });
    expect(r.body).toEqual({ moved: 1 });
    expect((await t2.client.get('/maintenance/mine')).body.items.map((x: { id: string }) => x.id)).toEqual([m.id]);
    expect((await t1.client.get('/maintenance/mine')).body.items).toHaveLength(0);
    expect((await t2.client.get(`/maintenance/${m.id}`)).status).toBe(200);
    expect((await t1.client.get(`/maintenance/${m.id}`)).status).toBe(404);
    expect(await notes(t2.client, 'maintenance.reassigned')).toHaveLength(1);
    // Asansör kartındaki kalıcı teknisyen değişmedi.
    expect((await owner.get(`/elevators/${e.id}`)).body.maintenanceTechnicianId).toBe(t1.id);
  });
});
