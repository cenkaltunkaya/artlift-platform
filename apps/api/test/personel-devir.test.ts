import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, DEFAULT_WORK_HOURS, istanbulDate, weekStartOf } from '@artlift/shared';
import { createStaff, loginAs, OWNER, resetData, sentSms, sms, startApp, type Client } from './helpers.js';

/**
 * Denetim 24.12.2026, backend-saha-03: işten ayrılan personelin açık arızaları, iş emirleri, asansör kartlarındaki
 * sorumluluğu ve nöbeti üzerinde kalıyordu; nöbet değiştirilmezse gece arızası ayrılan kişiye atanıyor, SMS çıkmıyordu.
 */
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };
const ALWAYS_OPEN = { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map(() => ({ open: true, start: '00:00', end: '23:59' })) };
const ALWAYS_CLOSED = { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map((d) => ({ ...d, open: false })) };
const TODAY = istanbulDate();
const NEXT_WEEK = addDays(weekStartOf(TODAY), 7);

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
const notes = async (c: Client, type: string) => (await c.get('/notifications')).body.items.filter((n: { type: string }) => n.type === type);
const outbox = () => sentSms(app);

async function setup(hours = ALWAYS_OPEN) {
  await owner.put('/settings/work-hours', hours);
  const t1 = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
  const c = (await owner.post('/customers', { name: 'Gençsa Sitesi' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'B Blok', managerName: 'Ceren', managerPhone: '0532 999 88 77', latitude: HERE.latitude, longitude: HERE.longitude })).body;
  const e = (await owner.post('/elevators', { buildingId: b.id, name: 'B Blok Asansör' })).body;
  return { t1, t2, c, b, e };
}

/** Kişinin üstüne: 1 atanmış arıza, 1 sahada arıza, 1 planlı iş emri (sorumlu), 2 asansör sorumluluğu, 2 nöbet haftası. */
async function loadWork(s: Awaited<ReturnType<typeof setup>>) {
  const e2 = (await owner.post('/elevators', { buildingId: s.b.id, name: 'Yük Asansörü', maintenanceTechnicianId: s.t1.id, faultTechnicianId: s.t1.id })).body;
  const e3 = (await owner.post('/elevators', { buildingId: s.b.id, name: 'Servis Asansörü', maintenanceTechnicianId: s.t1.id })).body;
  const f1 = (await owner.post('/faults', { elevatorId: s.e.id, description: 'Kapı kapanmıyor', assigneeId: s.t1.id })).body;
  const f2 = (await owner.post('/faults', { elevatorId: e2.id, description: 'Ses yapıyor', assigneeId: s.t1.id })).body;
  const arrive = await s.t1.client.post('/faults/arrive', { code: e2.code, method: 'QR', location: HERE, faultId: f2.id });
  if (arrive.status !== 201) throw new Error(JSON.stringify(arrive.body));
  const w = (await owner.post('/work-orders', { type: 'REVISION', customerId: s.c.id, buildingId: s.b.id, elevatorIds: [s.e.id], title: 'Kapı revizyonu', reason: 'Garanti kapsamında' })).body;
  const planned = await owner.put(`/work-orders/${w.id}/plan`, { responsibleId: s.t1.id, helperIds: [s.t2.id], plannedStart: TODAY, plannedEnd: addDays(TODAY, 5), version: w.version });
  if (planned.status !== 200) throw new Error(JSON.stringify(planned.body));
  const week = (await owner.get('/on-call/now')).body.weekStart as string;
  await owner.put(`/on-call/${weekStartOf(TODAY)}`, { userId: s.t1.id });
  await owner.put(`/on-call/${NEXT_WEEK}`, { userId: s.t1.id });
  return { e2, e3, f1, f2, w, week };
}

describe('Nöbet koruması: pasif / ayrılmış kişi nöbetçi sayılmaz', () => {
  it('nöbet haftası ayrılan kişide kaldıysa gece arızası ona atanmaz; yetkililere "nöbetçi yok" SMS\'i gider', async () => {
    const s = await setup(ALWAYS_CLOSED);
    const now = (await owner.get('/on-call/now')).body;
    await owner.put(`/on-call/${now.weekStart}`, { userId: s.t1.id });
    // Eski kayıtlar: nöbet devredilmeden pasife alınmış kişi (devir adımından önce arşivlenenler).
    await sql(`UPDATE app_user SET status = 'INACTIVE', archived_at = now() WHERE id = $1`, [s.t1.id]);

    expect((await owner.get('/on-call/now')).body.user).toBeNull();
    const f = await owner.post('/faults', { elevatorId: s.e.id, description: 'Gece arızası' });
    expect(f.status).toBe(201);
    expect(f.body).toMatchObject({ status: 'OPEN', assigneeId: null, outOfHours: true });
    const out = await outbox();
    expect(out.some((m) => m.phone === OWNER.phone && /nöbetçi atanmamış/.test(m.text))).toBe(true);
    expect(out.some((m) => m.phone === '+905331111111')).toBe(false);
    // Nöbet listesi kaydı gizlemez: ofis haftanın kimde kaldığını görür ve değiştirir.
    const list = (await owner.get(`/on-call?from=${now.weekStart}&weeks=1`)).body.weeks[0];
    expect(list.user).toMatchObject({ id: s.t1.id, inactive: true });
  });

  it('yalnız pasif olan kişi (arşivsiz) de nöbetçi sayılmaz', async () => {
    const s = await setup(ALWAYS_CLOSED);
    const now = (await owner.get('/on-call/now')).body;
    await owner.put(`/on-call/${now.weekStart}`, { userId: s.t1.id });
    await sql(`UPDATE app_user SET status = 'INACTIVE' WHERE id = $1`, [s.t1.id]);
    const f = await owner.post('/faults', { elevatorId: s.e.id, description: 'Gece arızası' });
    expect(f.body).toMatchObject({ status: 'OPEN', assigneeId: null });
  });

  it('mahsur uyarısı alacaklar listesinde yalnız ayrılanlar kaldıysa uyarı firma yetkilisine döner', async () => {
    const s = await setup(ALWAYS_CLOSED);
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const cfg = (await owner.get('/settings/faults')).body;
    await owner.put('/settings/faults', { ...cfg, alertUserIds: [office.id] });
    await sql(`UPDATE app_user SET status = 'INACTIVE', archived_at = now() WHERE id = $1`, [office.id]);

    await owner.post('/faults', { elevatorId: s.e.id, description: 'Kabinde kişi var', trapped: true });
    const out = await outbox();
    expect(out.filter((m) => m.phone === OWNER.phone && /MAHSUR/.test(m.text))).toHaveLength(1);
    expect(out.some((m) => m.phone === '+905334444444')).toBe(false);
  });
});

describe('Ayrılışta işlerin devri', () => {
  it('kontrol listesi açık arıza, iş emri, asansör sorumluluğu ve nöbeti gösterir', async () => {
    const s = await setup();
    const k = await loadWork(s);
    const items = (await owner.get(`/staff/${s.t1.id}/offboarding`)).body.items as { key: string; count?: number; items?: { id: string; number: string }[]; weeks?: string[] }[];
    const by = (key: string) => items.find((i) => i.key === key);
    expect(by('OPEN_FAULTS')).toMatchObject({ count: 2 });
    expect(by('OPEN_FAULTS')!.items!.map((i) => i.id).sort()).toEqual([k.f1.id, k.f2.id].sort());
    expect(by('OPEN_WORK_ORDERS')).toMatchObject({ count: 1, items: [{ id: k.w.id, number: k.w.number }] });
    expect(by('ELEVATOR_RESPONSIBILITY')).toMatchObject({ count: 2 });
    expect(by('FUTURE_ON_CALL')!.weeks).toEqual([weekStartOf(TODAY), NEXT_WEEK]);
    // Listeyi yalnız personel yöneten görür.
    expect((await s.t2.client.get(`/staff/${s.t1.id}/offboarding`)).status).toBe(403);
  });

  it('devralan seçilmezse: arızalar havuza döner, iş emri/asansör/nöbet boşalır, ofise "sahipsiz kalanlar" bildirimi gider', async () => {
    const s = await setup();
    const k = await loadWork(s);
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');

    const res = await owner.post(`/staff/${s.t1.id}/archive`, { reason: 'İstifa etti' });
    expect(res.status).toBe(201);
    expect(res.body.handover).toMatchObject({ successorId: null, faults: 2, workOrders: 1, elevators: 2, onCallWeeks: 2 });

    for (const id of [k.f1.id, k.f2.id]) expect((await owner.get(`/faults/${id}`)).body).toMatchObject({ status: 'OPEN', assigneeId: null });
    expect((await s.t2.client.get('/faults/mine')).body.pool).toHaveLength(2);
    const w = (await owner.get(`/work-orders/${k.w.id}`)).body;
    expect(w.status).toBe('TO_PLAN');
    expect(w.responsible ?? null).toBeNull();
    const members = await sql(`SELECT user_id, role FROM work_order_member WHERE work_order_id = $1 AND removed_at IS NULL`, [k.w.id]);
    expect(members).toEqual([{ user_id: s.t2.id, role: 'HELPER' }]);
    const elevators = await sql(`SELECT maintenance_technician_id, fault_technician_id FROM elevator WHERE id = ANY($1::uuid[])`, [[k.e2.id, k.e3.id]]);
    expect(elevators).toEqual([
      { maintenance_technician_id: null, fault_technician_id: null },
      { maintenance_technician_id: null, fault_technician_id: null },
    ]);
    expect(await sql(`SELECT 1 FROM on_call_week WHERE user_id = $1`, [s.t1.id])).toHaveLength(0);

    // Ofis (arıza dağıtan) ve yetkili haberdar olur; teknisyene gitmez.
    const n = await notes(office.client, 'staff.handover_unowned');
    expect(n).toHaveLength(1);
    expect(n[0].data).toMatchObject({ faults: 2, workOrders: 1, elevators: 2, onCallWeeks: 2 });
    expect(await notes(owner, 'staff.handover_unowned')).toHaveLength(1);
    expect(await notes(s.t2.client, 'staff.handover_unowned')).toHaveLength(0);

    // İşlem geçmişi: ayrılış kaydında devir özeti, her arıza ve iş emrinde ayrı satır.
    const audit = await sql(`SELECT after FROM audit_log WHERE action = 'staff.archive' AND entity_id = $1`, [s.t1.id]);
    expect(audit[0].after.handover).toMatchObject({ successorId: null, faults: 2, workOrders: 1, elevators: 2, onCallWeeks: 2 });
    expect(await sql(`SELECT 1 FROM audit_log WHERE action = 'fault.handover' AND entity_id = ANY($1::text[])`, [[k.f1.id, k.f2.id]])).toHaveLength(2);
    expect(await sql(`SELECT 1 FROM audit_log WHERE action = 'workorder.handover' AND entity_id = $1`, [k.w.id])).toHaveLength(1);
  });

  it('devralan seçilirse: arızalar, iş emri, asansörler ve nöbet ona geçer; kendisine bildirim gider, "sahipsiz" bildirimi gitmez', async () => {
    const s = await setup();
    const k = await loadWork(s);

    const res = await owner.post(`/staff/${s.t1.id}/archive`, { reason: 'İstifa etti', successorId: s.t2.id });
    expect(res.status).toBe(201);
    expect(res.body.handover).toMatchObject({ successorId: s.t2.id, faults: 2, workOrders: 1, elevators: 2, onCallWeeks: 2 });

    // Sahadaki arıza da "atandı"ya döner: devralan sahaya kendi varışını yapar.
    for (const id of [k.f1.id, k.f2.id]) expect((await owner.get(`/faults/${id}`)).body).toMatchObject({ status: 'ASSIGNED', assigneeId: s.t2.id });
    expect((await s.t2.client.get('/faults/mine')).body.mine).toHaveLength(2);
    const w = (await owner.get(`/work-orders/${k.w.id}`)).body;
    expect(w.status).toBe('PLANNED');
    expect(w.responsible).toMatchObject({ id: s.t2.id });
    const members = await sql(`SELECT user_id, role FROM work_order_member WHERE work_order_id = $1 AND removed_at IS NULL`, [k.w.id]);
    expect(members).toEqual([{ user_id: s.t2.id, role: 'RESPONSIBLE' }]);
    const elevators = await sql(`SELECT maintenance_technician_id, fault_technician_id FROM elevator WHERE id = $1`, [k.e2.id]);
    expect(elevators[0]).toEqual({ maintenance_technician_id: s.t2.id, fault_technician_id: s.t2.id });
    expect(await sql(`SELECT 1 FROM on_call_week WHERE user_id = $1`, [s.t2.id])).toHaveLength(2);

    expect(await notes(s.t2.client, 'staff.handover_received')).toHaveLength(1);
    expect(await notes(s.t2.client, 'fault.assigned')).toHaveLength(2);
    expect(await notes(owner, 'staff.handover_unowned')).toHaveLength(0);
    const audit = await sql(`SELECT after FROM audit_log WHERE action = 'staff.archive' AND entity_id = $1`, [s.t1.id]);
    expect(audit[0].after.handover.successorId).toBe(s.t2.id);
  });

  it('devralan geçersizse (kendisi, pasif, müşteri tarafı, başka firma) işlem yapılmaz', async () => {
    const s = await setup();
    const k = await loadWork(s);
    const gone = await createStaff(app, owner, 'Teknisyen', '0533 555 55 55');
    expect((await owner.post(`/users/${gone.id}/archive`, {})).status).toBe(201);

    for (const successorId of [s.t1.id, gone.id, crypto.randomUUID()]) {
      const r = await owner.post(`/staff/${s.t1.id}/archive`, { reason: 'İstifa etti', successorId });
      expect(r.status).toBe(400);
      expect(r.body.code).toBe('STAFF_NOT_FOUND');
    }
    expect((await owner.post(`/staff/${s.t1.id}/archive`, { reason: 'İstifa etti', successorId: 'x' })).status).toBe(422);
    // Geri alındı: kişi hâlâ aktif, işi üzerinde.
    expect((await s.t1.client.get('/me')).status).toBe(200);
    expect((await owner.get(`/faults/${k.f1.id}`)).body).toMatchObject({ status: 'ASSIGNED', assigneeId: s.t1.id });
  });

  it('Kullanıcılar ekranındaki pasife alma da aynı devri yapar; yetkisi olmayan pasife alamaz', async () => {
    const s = await setup();
    const k = await loadWork(s);
    expect((await s.t2.client.post(`/users/${s.t1.id}/archive`, { reason: 'deneme', successorId: s.t2.id })).status).toBe(403);
    expect((await s.t2.client.post(`/staff/${s.t1.id}/archive`, { reason: 'deneme', successorId: s.t2.id })).status).toBe(403);
    expect((await owner.get(`/faults/${k.f1.id}`)).body.assigneeId).toBe(s.t1.id);

    // Açık iş varken gerekçe zorunlu (mevcut kural yeni maddeleri de kapsar).
    const no = await owner.post(`/users/${s.t1.id}/archive`, {});
    expect(no.status).toBe(409);
    expect(no.body.meta.items).toEqual(expect.arrayContaining(['OPEN_FAULTS', 'OPEN_WORK_ORDERS', 'ELEVATOR_RESPONSIBILITY', 'FUTURE_ON_CALL']));
    const ok = await owner.post(`/users/${s.t1.id}/archive`, { reason: 'İşten çıkarıldı', successorId: s.t2.id });
    expect(ok.status).toBe(201);
    expect((await owner.get(`/faults/${k.f1.id}`)).body.assigneeId).toBe(s.t2.id);
    const audit = await sql(`SELECT after FROM audit_log WHERE action = 'user.archive' AND entity_id = $1`, [s.t1.id]);
    expect(audit[0].after.handover).toMatchObject({ successorId: s.t2.id, faults: 2, workOrders: 1 });
  });
});
