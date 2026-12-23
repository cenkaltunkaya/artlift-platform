import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, DEFAULT_WORK_HOURS, istanbulDate, weekStartOf } from '@artlift/shared';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';

/**
 * Ar-Ge tur 11 — tek takvim (salt okunur). Kurallar docs/01 "Ar-Ge tur 11" (Takvim: maddeleri); teknik ayrıntı
 * docs/02 aynı başlık.
 */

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
  const b = await c.post('/buildings', { customerId: cu.body.id, name });
  const e = await c.post('/elevators', { buildingId: b.body.id, name: `${name} Asansör` });
  return e.body as { id: string; code: string; version: number };
}

async function leave(userId: string, start: string, end: string, status = 'APPROVED') {
  const [{ tenant_id: tenantId }] = await sql(`SELECT tenant_id FROM app_user WHERE id = $1`, [userId]);
  const id = randomUUID();
  await sql(
    `INSERT INTO leave_request (id, tenant_id, number, user_id, type, start_date, end_date, days, status, requested_by_id, updated_at)
     VALUES ($1, $2, $3, $4, 'ANNUAL', $5, $6, 1, $7, $4, now())`,
    [id, tenantId, `IZN-T11-${id.slice(0, 6)}`, userId, start, end, status],
  );
  return id;
}

type Cal = {
  mode: 'ALL' | 'SELF';
  technicianId: string | null;
  maintenances: { id: string; date: string; state: string; technician: { id: string } | null; leave: { leaveId: string | null } | null }[];
  inspections: { id: string; date: string; technician: { id: string } | null; leave: { leaveId: string | null } | null }[] | null;
  leaves: { id: string; user: { id: string } | null; status: string; startDate: string; endDate: string }[] | null;
  onCall: { weekStart: string; user: { id: string }; onLeave: boolean }[] | null;
  holidays: { date: string; name: string }[];
  technicians: { id: string }[];
  canReassign: boolean;
};
const cal = async (c: Client, from: string, to: string, technicianId?: string) => {
  const r = await c.get(`/calendar?from=${from}&to=${to}${technicianId ? `&technicianId=${technicianId}` : ''}`);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as Cal;
};

const today = istanbulDate();
const tomorrow = addDays(today, 1);

/** Bugüne planlı bakım + denetim randevusu + onaylı izin + nöbet + tatil (tech), ayrıca tech2'nin bakımı. */
async function scene() {
  const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
  const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  const tech2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
  const e = await elevator(owner, 'A Blok');
  const e2 = await elevator(owner, 'B Blok');
  expect((await owner.patch(`/elevators/${e.id}`, { version: e.version, maintenanceTechnicianId: tech.id })).status).toBe(200);
  expect((await owner.patch(`/elevators/${e2.id}`, { version: e2.version, maintenanceTechnicianId: tech2.id })).status).toBe(200);
  await cal(owner, today, today); // ayın bakım listesi açılır
  await sql(`UPDATE maintenance SET planned_date = $1 WHERE elevator_id = $2`, [today, e.id]);
  await sql(`UPDATE maintenance SET planned_date = $1 WHERE elevator_id = $2`, [tomorrow, e2.id]);
  const appt = await owner.post('/inspections/appointments', { elevatorId: e.id, plannedOn: today, technicianId: tech.id });
  expect(appt.status, JSON.stringify(appt.body)).toBe(201);
  const leaveId = await leave(tech.id, today, today);
  const pending = await leave(tech2.id, tomorrow, tomorrow, 'REQUESTED');
  const week = weekStartOf(today);
  expect((await owner.put(`/on-call/${week}`, { userId: tech.id })).status).toBe(200);
  expect((await owner.put('/settings/work-hours', { ...DEFAULT_WORK_HOURS, holidays: [{ date: tomorrow, name: 'Deneme tatili' }] })).status).toBe(200);
  return { office, tech, tech2, e, e2, appt: appt.body as { id: string }, leaveId, pending, week };
}

describe('Ar-Ge tur 11: takvim yetkisi ve sınırlar', () => {
  it('ofis ve yetkili görür; depo personeli 403; tarih aralığı 62 günü geçerse, ters ya da eksikse 422', async () => {
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const depot = await createStaff(app, owner, 'Depo / Satın alma', '0533 555 55 55');
    expect((await cal(office.client, today, today)).mode).toBe('ALL');
    expect((await cal(owner, today, today)).mode).toBe('ALL');
    expect((await depot.client.get(`/calendar?from=${today}&to=${today}`)).status).toBe(403);

    expect((await owner.get(`/calendar?from=2026-12-01&to=2027-01-31`)).status).toBe(200); // tam 62 gün
    expect((await owner.get(`/calendar?from=2026-12-01&to=2027-02-01`)).status).toBe(422);
    expect((await owner.get(`/calendar?from=2026-12-10&to=2026-12-09`)).status).toBe(422);
    expect((await owner.get(`/calendar?to=2026-12-09`)).status).toBe(422);
    expect((await owner.get(`/calendar?from=2026-02-30&to=2026-03-01`)).status).toBe(422);
    expect((await owner.get(`/calendar?from=${today}&to=${today}&technicianId=abc`)).status).toBe(422);
  });

  it('başka firmanın bakımı, randevusu, izni, nöbeti ve personeli gelmez', async () => {
    const s = await scene();
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    const c = await cal(other, today, tomorrow);
    expect(c.maintenances).toEqual([]);
    expect(c.inspections).toEqual([]);
    expect(c.leaves).toEqual([]);
    expect(c.onCall).toEqual([]);
    expect(c.holidays).toEqual([]);
    expect(c.technicians.map((t) => t.id)).not.toContain(s.tech.id);
    // Başka firmanın teknisyeniyle süzmek de veri getirmez.
    const f = await cal(other, today, tomorrow, s.tech.id);
    expect([f.maintenances.length, f.inspections!.length, f.leaves!.length, f.onCall!.length]).toEqual([0, 0, 0, 0]);
  });
});

describe('Ar-Ge tur 11: kaynakların birleşmesi', () => {
  it('bakım, denetim, izin, nöbet ve tatil tek yanıtta; izindeki teknisyenin bakımı ve randevusu işaretli', async () => {
    const s = await scene();
    const c = await cal(s.office.client, today, tomorrow);
    const m = Object.fromEntries(c.maintenances.map((x) => [x.technician?.id, x]));
    expect(m[s.tech.id]).toMatchObject({ date: today, state: 'PLANNED', leave: { leaveId: s.leaveId } });
    expect(m[s.tech2.id]).toMatchObject({ date: tomorrow, leave: null }); // onay bekleyen izin uyarı vermez
    expect(c.inspections).toHaveLength(1);
    expect(c.inspections![0]).toMatchObject({ id: s.appt.id, date: today, technician: { id: s.tech.id }, leave: { leaveId: s.leaveId } });
    expect(c.leaves!.map((l) => [l.id, l.status]).sort()).toEqual([[s.leaveId, 'APPROVED'], [s.pending, 'REQUESTED']].sort());
    expect(c.onCall).toEqual([expect.objectContaining({ weekStart: s.week, user: expect.objectContaining({ id: s.tech.id }), onLeave: s.week === today })]);
    expect(c.holidays).toEqual([{ date: tomorrow, name: 'Deneme tatili' }]);
    expect(c.technicians.map((t) => t.id)).toEqual(expect.arrayContaining([s.tech.id, s.tech2.id]));
    expect(c.canReassign).toBe(true);

    // Aralık dışı gün: bakım ve randevu gelmez; yapılan bakım yapıldığı günde görünür.
    expect((await cal(owner, addDays(today, 2), addDays(today, 2))).maintenances).toHaveLength(0);
    await sql(`UPDATE maintenance SET status = 'COMPLETED', completed_at = now() WHERE elevator_id = $1`, [s.e2.id]);
    const done = await cal(owner, today, tomorrow);
    expect(done.maintenances.find((x) => x.technician?.id === s.tech2.id)).toMatchObject({ date: today, state: 'DONE', leave: null });
    // Silinen bakım ve iptal edilen randevu gelmez.
    await sql(`UPDATE maintenance SET deleted_at = now() WHERE elevator_id = $1`, [s.e.id]);
    await sql(`UPDATE inspection_appointment SET status = 'CANCELLED' WHERE id = $1`, [s.appt.id]);
    const after = await cal(owner, today, tomorrow);
    expect(after.maintenances.map((x) => x.technician?.id)).toEqual([s.tech2.id]);
    expect(after.inspections).toEqual([]);
  });

  it('teknisyen süzgeci: yalnız o kişinin bakımı, randevusu, izni ve nöbeti', async () => {
    const s = await scene();
    const c = await cal(s.office.client, today, tomorrow, s.tech2.id);
    expect(c.technicianId).toBe(s.tech2.id);
    expect(c.maintenances.map((x) => x.technician?.id)).toEqual([s.tech2.id]);
    expect(c.inspections).toEqual([]);
    expect(c.leaves!.map((l) => l.id)).toEqual([s.pending]);
    expect(c.onCall).toEqual([]);
    expect(c.holidays).toHaveLength(1); // tatil herkesin
    const t = await cal(s.office.client, today, tomorrow, s.tech.id);
    expect(t.maintenances.map((x) => x.technician?.id)).toEqual([s.tech.id]);
    expect(t.onCall).toHaveLength(1);
  });

  it('teknisyen yalnız kendi takvimini görür; başkasıyla süzerse 403', async () => {
    const s = await scene();
    const own = await cal(s.tech.client, today, tomorrow);
    expect(own).toMatchObject({ mode: 'SELF', technicianId: s.tech.id, canReassign: false });
    expect(own.maintenances.map((x) => x.technician?.id)).toEqual([s.tech.id]);
    expect(own.inspections!.map((x) => x.id)).toEqual([s.appt.id]);
    expect(own.leaves!.map((l) => l.id)).toEqual([s.leaveId]);
    expect(own.onCall!.map((w) => w.user.id)).toEqual([s.tech.id]);
    expect(own.technicians.map((t) => t.id)).toEqual([s.tech.id]);
    expect((await cal(s.tech.client, today, tomorrow, s.tech.id)).mode).toBe('SELF');
    expect((await s.tech.client.get(`/calendar?from=${today}&to=${tomorrow}&technicianId=${s.tech2.id}`)).status).toBe(403);

    const other = await cal(s.tech2.client, today, tomorrow);
    expect(other.maintenances.map((x) => x.technician?.id)).toEqual([s.tech2.id]);
    expect(other.inspections).toEqual([]);
    expect(other.leaves!.map((l) => l.id)).toEqual([s.pending]);
    expect(other.onCall).toEqual([]);
  });
});
