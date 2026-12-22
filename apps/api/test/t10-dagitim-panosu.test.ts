import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, DEFAULT_WORK_HOURS, istanbulDate, onCallWeekAt } from '@artlift/shared';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';

/**
 * Ar-Ge tur 10 — ofisin dağıtım panosu (salt okunur). Kurallar docs/01 "Ar-Ge tur 10 (dağıtım panosu)"; teknik
 * ayrıntı docs/02 aynı başlık.
 */

const HERE = { latitude: 40.1903, longitude: 29.0601, accuracy: 10 };
const BUILDING = { latitude: 40.19, longitude: 29.06 };
const ALWAYS_OPEN = { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map(() => ({ open: true, start: '00:00', end: '23:59' })) };

let app: INestApplication;
let owner: Client;
beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  await resetData();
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

async function elevator(c: Client, name = 'A Blok') {
  const cu = await c.post('/customers', { name: `${name} Sitesi` });
  const b = await c.post('/buildings', { customerId: cu.body.id, name, ...BUILDING });
  const e = await c.post('/elevators', { buildingId: b.body.id, name: `${name} Asansör` });
  return e.body as { id: string; code: string; version: number };
}

type Board = {
  date: string;
  faults: { id: string; number: string; stage: string; priority: string; targetMinutes: number; assignee: { id: string } | null; building: { latitude: number | null; longitude: number | null } }[];
  maintenances: { id: string; state: string; technician: { id: string } | null }[] | null;
  overdueMaintenances: number | null;
  technicians: {
    id: string;
    onCall: boolean;
    onLeave: boolean;
    attendance: { checkedIn: boolean } | null;
    openFaults: number;
    maintenances: number;
    faultIds: string[];
    lastLocation: { latitude: number; longitude: number; source: string; at: string } | null;
  }[];
};
const board = async (c: Client, date?: string) => {
  const r = await c.get(`/dispatch/board${date ? `?date=${date}` : ''}`);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as Board;
};

describe('Ar-Ge tur 10: dağıtım panosu yetkisi', () => {
  it('ofis ve yetkili görür; teknisyen 403; başka firmanın verisi gelmez; geçersiz tarih 422', async () => {
    const e = await elevator(owner);
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const mine = (await owner.post('/faults', { elevatorId: e.id, description: 'Kapı' })).body;

    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    const oe = await elevator(other, 'Başka Blok');
    const theirs = (await other.post('/faults', { elevatorId: oe.id, description: 'Başka firma', trapped: true })).body;

    const b = await board(office.client);
    expect(b.date).toBe(istanbulDate());
    expect(b.faults.map((f) => f.id)).toEqual([mine.id]);
    expect(b.technicians.map((t) => t.id)).toContain(tech.id);
    expect((await board(owner)).faults.map((f) => f.id)).toEqual([mine.id]);
    const ob = await board(other);
    expect(ob.faults.map((f) => f.id)).toEqual([theirs.id]);
    expect(ob.technicians.map((t) => t.id)).not.toContain(tech.id);

    expect((await tech.client.get('/dispatch/board')).status).toBe(403);
    expect((await owner.get('/dispatch/board?date=2026-02-30')).status).toBe(422);
    expect((await owner.get('/dispatch/board?date=bugun')).status).toBe(422);
  });
});

describe('Ar-Ge tur 10: panodaki arızalar', () => {
  it('mahsur en üstte, sonra acil, sonra normal (aynı öncelikte havuzdaki önce); kapalı, iptal ve silinen gelmez; aşamalar', async () => {
    await owner.put('/settings/work-hours', ALWAYS_OPEN);
    const e = await elevator(owner);
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const mk = async (extra: object) => (await owner.post('/faults', { elevatorId: e.id, description: 'Arıza', ...extra })).body as { id: string };
    const normalAssigned = await mk({ assigneeId: tech.id });
    const normalPool = await mk({});
    const urgent = await mk({ urgent: true });
    const enRoute = await mk({ urgent: true, assigneeId: tech.id });
    const trapped = await mk({ trapped: true });
    const cancelled = await mk({ trapped: true });
    const resolved = await mk({ trapped: true });
    const deleted = await mk({ trapped: true });
    expect((await owner.post(`/faults/${cancelled.id}/cancel`, { reason: 'Hatalı ihbar' })).status).toBe(201);
    await sql(`UPDATE fault SET status = 'RESOLVED', resolved_at = now() WHERE id = $1`, [resolved.id]);
    await sql(`UPDATE fault SET deleted_at = now() WHERE id = $1`, [deleted.id]);
    expect((await tech.client.post(`/faults/${enRoute.id}/depart`)).status).toBe(201);

    const b = await board(owner);
    expect(b.faults.map((f) => f.id)).toEqual([trapped.id, urgent.id, enRoute.id, normalPool.id, normalAssigned.id]);
    const by = Object.fromEntries(b.faults.map((f) => [f.id, f]));
    expect(by[trapped.id]).toMatchObject({ priority: 'TRAPPED', stage: 'POOL', targetMinutes: 30, assignee: null });
    expect(by[enRoute.id]).toMatchObject({ priority: 'URGENT', stage: 'EN_ROUTE', targetMinutes: 120 });
    expect(by[normalAssigned.id]).toMatchObject({ priority: 'NORMAL', stage: 'ASSIGNED', targetMinutes: 480 });
    expect(by[trapped.id]!.building).toMatchObject(BUILDING);

    // Sahaya varınca "sahada"; teknisyen satırında elindeki açık arızalar.
    expect((await tech.client.post('/faults/arrive', { code: e.code, method: 'QR', location: HERE, faultId: normalAssigned.id })).status).toBe(201);
    const after = await board(owner);
    expect(after.faults.find((f) => f.id === normalAssigned.id)!.stage).toBe('ON_SITE');
    const row = after.technicians.find((t) => t.id === tech.id)!;
    expect(row.openFaults).toBe(2);
    expect(row.faultIds.sort()).toEqual([normalAssigned.id, enRoute.id].sort());
    expect(row.lastLocation).toMatchObject({ latitude: HERE.latitude, longitude: HERE.longitude, source: 'FAULT_ARRIVAL' });
  });
});

describe('Ar-Ge tur 10: teknisyen satırları', () => {
  it('izindeki işaretli ve en sonda; nöbetçi işaretli; Günü başlat ile mesaide ve konumu; konum yoksa son çalıştığı bina', async () => {
    await owner.put('/settings/work-hours', ALWAYS_OPEN);
    const e = await elevator(owner);
    const onLeave = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const working = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const past = await createStaff(app, owner, 'Teknisyen', '0533 333 33 33');
    const today = istanbulDate();
    const [{ tenant_id: tenantId }] = await sql(`SELECT tenant_id FROM app_user WHERE id = $1`, [onLeave.id]);
    await sql(
      `INSERT INTO leave_request (id, tenant_id, number, user_id, type, start_date, end_date, days, status, requested_by_id, updated_at)
       VALUES ($1, $2, 'IZN-T10-1', $3, 'ANNUAL', $4, $4, 1, 'APPROVED', $3, now())`,
      [randomUUID(), tenantId, onLeave.id, today],
    );
    const week = onCallWeekAt(new Date(), DEFAULT_WORK_HOURS);
    expect((await owner.put(`/on-call/${week}`, { userId: working.id })).status).toBe(200);

    // Günü başlat (konumlu).
    const at = new Date().toISOString();
    expect((await working.client.post('/attendance/events', { kind: 'CHECK_IN', at, clientId: randomUUID(), location: { latitude: 40.3, longitude: 29.1, accuracy: 15 } })).status).toBe(201);

    // Geçmiş: 2 gün önce sahaya varmış (o günün konumu panonun gününe girmez) → yedek: binanın konumu.
    const f = (await owner.post('/faults', { elevatorId: e.id, description: 'Eski', assigneeId: past.id })).body;
    const arr = await past.client.post('/faults/arrive', { code: e.code, method: 'QR', location: HERE, faultId: f.id });
    expect(arr.status, JSON.stringify(arr.body)).toBe(201);
    await sql(`UPDATE fault SET status = 'RESOLVED', arrived_at = now() - interval '2 days', location_captured_at = NULL, resolved_at = now() - interval '2 days' WHERE id = $1`, [f.id]);

    const b = await board(owner);
    const by = Object.fromEntries(b.technicians.map((t) => [t.id, t]));
    expect(by[onLeave.id]).toMatchObject({ onLeave: true, onCall: false, lastLocation: null });
    expect(b.technicians.at(-1)!.id).toBe(onLeave.id);
    expect(by[working.id]).toMatchObject({ onLeave: false, onCall: true, attendance: { checkedIn: true }, lastLocation: { latitude: 40.3, longitude: 29.1, source: 'CHECK_IN' } });
    expect(b.technicians[0]!.id).toBe(working.id);
    expect(by[past.id]).toMatchObject({ onLeave: false, attendance: { checkedIn: false }, openFaults: 0, lastLocation: { ...BUILDING, source: 'LAST_BUILDING' } });

    // Yarın: izin bitmiş, mesai bilgisi yok.
    const tomorrow = await board(owner, addDays(today, 1));
    const t2 = Object.fromEntries(tomorrow.technicians.map((t) => [t.id, t]));
    expect(t2[onLeave.id]!.onLeave).toBe(false);
    expect(t2[working.id]!.attendance).toBeNull();
  });
});

describe('Ar-Ge tur 10: günün bakımları', () => {
  it('planlanan günü seçilen gün olan bakımlar teknisyeniyle; dün yapılmamış olan "gecikti"; teknisyen sayısı', async () => {
    const e = await elevator(owner);
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    expect((await owner.patch(`/elevators/${e.id}`, { version: e.version, maintenanceTechnicianId: tech.id })).status).toBe(200);
    const today = istanbulDate();
    await board(owner); // ayın bakım listesi açılır
    await sql(`UPDATE maintenance SET planned_date = $1, assigned_technician_id = $3 WHERE elevator_id = $2`, [today, e.id, tech.id]);

    const b = await board(owner);
    expect(b.maintenances).toHaveLength(1);
    expect(b.maintenances![0]).toMatchObject({ state: 'PLANNED', technician: { id: tech.id } });
    expect(b.overdueMaintenances).toBe(0);
    expect(b.technicians.find((t) => t.id === tech.id)!.maintenances).toBe(1);

    await sql(`UPDATE maintenance SET planned_date = $1 WHERE elevator_id = $2`, [addDays(today, -1), e.id]);
    const y = await board(owner, addDays(today, -1));
    expect(y.maintenances![0]!.state).toBe('OVERDUE');
    expect(y.overdueMaintenances).toBeNull();
    expect((await board(owner)).maintenances).toHaveLength(0);
    expect((await board(owner)).overdueMaintenances).toBe(1);
  });
});
