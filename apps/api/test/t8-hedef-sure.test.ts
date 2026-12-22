import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_WORK_HOURS } from '@artlift/shared';
import { FaultService } from '../src/faults/fault.service.js';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, sms, startApp, type Client } from './helpers.js';

/**
 * Ar-Ge tur 8 — arızada hedef süre (sahaya varış) ve "hedef süreyi aştı" uyarısı. Kurallar docs/01 "Ar-Ge tur 8
 * (satış tamamlama)" → "Hedef süre:" maddeleri; teknik ayrıntı docs/02 aynı başlık.
 */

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

async function sql(text: string, params: unknown[] = []) {
  const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await db.connect();
  try {
    return (await db.query(text, params)).rows;
  } finally {
    await db.end();
  }
}

/** Arızanın açılış anını geriye çeker (gerçek zamanı beklememek için). */
const openedAgo = (id: string, minutes: number) => sql(`UPDATE fault SET created_at = now() - ($2 || ' minutes')::interval WHERE id = $1`, [id, String(minutes)]);

async function setup(c: Client, hours = ALWAYS_OPEN) {
  await c.put('/settings/work-hours', hours);
  const cu = await c.post('/customers', { name: 'Gençsa Sitesi' });
  const b = await c.post('/buildings', { customerId: cu.body.id, name: 'B Blok', latitude: HERE.latitude, longitude: HERE.longitude });
  const e = await c.post('/elevators', { buildingId: b.body.id, name: 'B Blok Asansör' });
  return e.body as { id: string; code: string };
}

const overdueNotes = async (c: Client) => ((await c.get('/notifications')).body.items as { type: string; title: string; data: Record<string, unknown> }[]).filter((n) => n.type === 'fault.overdue');

describe('Ar-Ge tur 8: hedef süre ayarı', () => {
  it('varsayılanlar 30 / 120 / 480 dk; yalnız ayar yetkisi olan değiştirir', async () => {
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const cfg = (await owner.get('/settings/faults')).body;
    expect(cfg.targets).toEqual({ trappedMinutes: 30, urgentMinutes: 120, normalMinutes: 480 });

    const next = { ...cfg, targets: { trappedMinutes: 20, urgentMinutes: 90, normalMinutes: 600 } };
    // Ofis (settings.read var, settings.manage yok) ve teknisyen değiştiremez.
    expect((await office.client.put('/settings/faults', next)).status).toBe(403);
    expect((await tech.client.put('/settings/faults', next)).status).toBe(403);
    expect((await owner.get('/settings/faults')).body.targets.trappedMinutes).toBe(30);

    expect((await owner.put('/settings/faults', { ...cfg, targets: { ...cfg.targets, trappedMinutes: 1 } })).status).toBe(422);
    const saved = await owner.put('/settings/faults', next);
    expect(saved.status).toBe(200);
    expect(saved.body.targets).toEqual(next.targets);
    expect((await office.client.get('/settings/faults')).body.targets).toEqual(next.targets);
    const audit = await sql(`SELECT after FROM audit_log WHERE action = 'settings.fault' ORDER BY created_at DESC LIMIT 1`);
    expect(audit[0].after.targets).toEqual(next.targets);
  });
});

describe('Ar-Ge tur 8: listede hedef ve "Gecikenler" süzgeci', () => {
  it('her arızada öncelik hedefi döner; süzgeç yalnız varılmamış ve hedefi geçmiş açık arızaları getirir', async () => {
    const elevator = await setup(owner);
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const mk = async (extra: object) => (await owner.post('/faults', { elevatorId: elevator.id, description: 'Arıza', ...extra })).body as { id: string; number: string };
    const trappedLate = await mk({ trapped: true });
    const urgentOk = await mk({ urgent: true });
    const normalLate = await mk({});
    const arrived = await mk({ assigneeId: tech.id });
    await openedAgo(trappedLate.id, 31);
    await openedAgo(urgentOk.id, 100);
    await openedAgo(normalLate.id, 481);
    await openedAgo(arrived.id, 600);
    expect((await tech.client.post('/faults/arrive', { code: elevator.code, method: 'QR', location: HERE, faultId: arrived.id })).status).toBe(201);

    const all = (await owner.get('/faults')).body.items as { id: string; targetMinutes: number }[];
    const tm = Object.fromEntries(all.map((f) => [f.id, f.targetMinutes]));
    expect(tm).toMatchObject({ [trappedLate.id]: 30, [urgentOk.id]: 120, [normalLate.id]: 480, [arrived.id]: 480 });
    expect((await owner.get(`/faults/${trappedLate.id}`)).body.targetMinutes).toBe(30);

    const overdue = (await owner.get('/faults?overdue=true')).body.items as { id: string }[];
    expect(overdue.map((f) => f.id).sort()).toEqual([trappedLate.id, normalLate.id].sort());

    // Teknisyenin listesi ve saha paketi de hedefi taşır (telefon rozeti).
    const mine = (await tech.client.get('/faults/mine')).body;
    expect(mine.active.targetMinutes).toBe(480);
    const pkg = (await tech.client.get('/field/sync')).body;
    expect(pkg.faults.find((f: { id: string }) => f.id === arrived.id)).toMatchObject({ targetMinutes: 480, urgent: false });

    // Teknisyen ofis listesini (ve süzgeci) göremez.
    expect((await tech.client.get('/faults?overdue=true')).status).toBe(403);
  });
});

describe('Ar-Ge tur 8: hedef süre aşıldı bildirimi', () => {
  it('atanmış teknisyene ve arıza atayanlara BİR KEZ gider; yetkisiz personele gitmez; SMS yok', async () => {
    const elevator = await setup(owner);
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const other = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const f = (await owner.post('/faults', { elevatorId: elevator.id, description: 'Kapı açılmıyor', urgent: true, assigneeId: tech.id })).body;
    const svc = app.get(FaultService);
    const smsBefore = sms(app).outbox.length;

    expect(await svc.targetAlerts(new Date(Date.now() + 119 * 60_000))).toBe(0);
    expect(await overdueNotes(tech.client)).toHaveLength(0);
    expect(await svc.targetAlerts(new Date(Date.now() + 121 * 60_000))).toBe(1);
    expect(await svc.targetAlerts(new Date(Date.now() + 180 * 60_000))).toBe(0);

    const n = await overdueNotes(tech.client);
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ title: 'notifications.fault.overdue', data: { faultId: f.id, number: f.number, minutes: 120 } });
    expect(await overdueNotes(office.client)).toHaveLength(1);
    expect(await overdueNotes(owner)).toHaveLength(1);
    // Atanmamış teknisyen (fault.assign yok) almaz.
    expect(await overdueNotes(other.client)).toHaveLength(0);
    expect(sms(app).outbox.length).toBe(smsBefore);
    expect((await sql(`SELECT target_alert_at FROM fault WHERE id = $1`, [f.id]))[0].target_alert_at).not.toBeNull();

    // Bildirim tercihlerinde ayrı kategori: ofis görür ve kapatabilir.
    const prefs = (await office.client.get('/me/notification-preferences')).body.items as { category: string; locked: boolean }[];
    expect(prefs.find((p) => p.category === 'FAULT_OVERDUE')).toMatchObject({ locked: false });
  });

  it('mesai dışı da sayılır; varılmış, iptal edilmiş arızaya ve eski (24 saati geçmiş) arızaya gitmez', async () => {
    const elevator = await setup(owner, ALWAYS_CLOSED);
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const svc = app.get(FaultService);
    const arrived = (await owner.post('/faults', { elevatorId: elevator.id, description: 'Varıldı', trapped: true, assigneeId: tech.id })).body;
    expect((await tech.client.post('/faults/arrive', { code: elevator.code, method: 'QR', location: HERE, faultId: arrived.id })).status).toBe(201);
    const cancelled = (await owner.post('/faults', { elevatorId: elevator.id, description: 'İptal', trapped: true })).body;
    expect((await owner.post(`/faults/${cancelled.id}/cancel`, { reason: 'Yanlış kayıt' })).status).toBeLessThan(300);
    const old = (await owner.post('/faults', { elevatorId: elevator.id, description: 'Eski' })).body;
    await openedAgo(old.id, 480 + 25 * 60);
    const night = (await owner.post('/faults', { elevatorId: elevator.id, description: 'Gece', trapped: true })).body;
    expect(night.outOfHours).toBe(true);

    expect(await svc.targetAlerts(new Date(Date.now() + 31 * 60_000))).toBe(1);
    const ids = (await overdueNotes(owner)).map((x) => x.data.faultId);
    expect(ids).toEqual([night.id]);
    expect(await overdueNotes(tech.client)).toHaveLength(0);
  });

  it('başka firmanın arızası başka firmaya bildirilmez', async () => {
    const elevator = await setup(owner);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    const otherElevator = await setup(other);
    const mine = (await owner.post('/faults', { elevatorId: elevator.id, description: 'Bizim', trapped: true })).body;
    const theirs = (await other.post('/faults', { elevatorId: otherElevator.id, description: 'Onların', trapped: true })).body;
    expect(await app.get(FaultService).targetAlerts(new Date(Date.now() + 31 * 60_000))).toBe(2);
    expect((await overdueNotes(owner)).map((x) => x.data.faultId)).toEqual([mine.id]);
    expect((await overdueNotes(other)).map((x) => x.data.faultId)).toEqual([theirs.id]);
    // Liste süzgeci de yalnız kendi firmasını getirir.
    await openedAgo(mine.id, 31);
    await openedAgo(theirs.id, 31);
    expect(((await owner.get('/faults?overdue=true')).body.items as { id: string }[]).map((f) => f.id)).toEqual([mine.id]);
  });
});
