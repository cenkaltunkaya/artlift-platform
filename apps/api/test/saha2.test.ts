import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, DEFAULT_EN81_ITEMS, istanbulDate } from '@artlift/shared';
import { createStaff, loginAs, OWNER, resetData, sms, startApp, type Client } from './helpers.js';

/**
 * 19.12.2026 "ofisin günlük hızı" (Ar-Ge hızlı kazanımlar 4-7): teknisyen "Gördüm", tek teknisyen seçicinin iş yükü/izin
 * bilgisi, iş emri planında izin uyarısı, ofisten "kalan adımları yapıldı say", teklif listesinde iptallerin gizlenmesi.
 */

const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };
const TODAY = istanbulDate();
const uuid = () => crypto.randomUUID();

let app: INestApplication;
let owner: Client;
let tenantId: string;
beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  tenantId = (await resetData()).a.tenantId;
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

async function approvedLeave(userId: string, startDate: string, endDate: string) {
  await sql(
    `INSERT INTO leave_request (id, tenant_id, number, user_id, type, start_date, end_date, start_half, days, status, requested_by_id, updated_at)
     VALUES (gen_random_uuid(), $1, $2, $3, 'ANNUAL', $4, $5, false, 1, 'APPROVED', $3, now())`,
    [tenantId, `IZN-T-${uuid().slice(0, 8)}`, userId, startDate, endDate],
  );
}

const audits = (action: string, entityId: string) => sql(`SELECT user_id, after FROM audit_log WHERE action = $1 AND entity_id = $2 ORDER BY created_at`, [action, entityId]);

async function setup() {
  const t1 = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
  const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
  const c = (await owner.post('/customers', { name: 'Gençsa Sitesi', phone: '0532 111 00 00' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok', managerName: 'Ceren', managerPhone: '0532 999 88 77', latitude: HERE.latitude, longitude: HERE.longitude })).body;
  const e = (await owner.post('/elevators', { buildingId: b.id, name: 'A Asansör' })).body;
  return { t1, t2, office, c, b, e };
}

describe('Arıza: teknisyen "Gördüm"', () => {
  it('atanan teknisyen Gördüm der; ilk an korunur, ofis ayrıntıda görür, işlem geçmişine yazılır', async () => {
    const s = await setup();
    const f = (await s.office.client.post('/faults', { elevatorId: s.e.id, description: 'Kabinde mahsur', trapped: true, reporterName: 'Ceren', assigneeId: s.t1.id })).body;
    expect((await s.office.client.get(`/faults/${f.id}`)).body.seenAt).toBeNull();

    const r = await s.t1.client.post(`/faults/${f.id}/seen`);
    expect(r.status).toBe(201);
    const first = r.body.seenAt as string;
    expect(first).toBeTruthy();
    // Tekrar basılırsa ilk an korunur
    expect((await s.t1.client.post(`/faults/${f.id}/seen`)).body.seenAt).toBe(first);
    const d = (await s.office.client.get(`/faults/${f.id}`)).body;
    expect(d.seenAt).toBe(first);
    expect(d.departedAt).toBeNull();
    // Liste de taşır (ofis listesinde "gördü" bilgisi)
    const row = (await s.office.client.get('/faults?tab=open')).body.items.find((x: { id: string }) => x.id === f.id);
    expect(row.seenAt).toBe(first);
    const a = await audits('fault.seen', f.id);
    expect(a).toHaveLength(1);
    expect(a[0].user_id).toBe(s.t1.id);

    // Yola çıktım "gördü" anını değiştirmez; varış akışı bozulmaz
    expect((await s.t1.client.post(`/faults/${f.id}/depart`)).status).toBe(201);
    const d2 = (await s.office.client.get(`/faults/${f.id}`)).body;
    expect(d2.seenAt).toBe(first);
    expect(d2.departedAt).toBeTruthy();
    const arrive = await s.t1.client.post('/faults/arrive', { faultId: f.id, method: 'QR', code: s.e.code, location: HERE });
    expect(arrive.status).toBe(201);
    expect((await s.office.client.get(`/faults/${f.id}`)).body.status).toBe('IN_PROGRESS');
  });

  it('Gördüm demeden yola çıkınca gördü anı da yazılır; devretmede ikisi sıfırlanır', async () => {
    const s = await setup();
    const f = (await s.office.client.post('/faults', { elevatorId: s.e.id, description: 'Kapı açılmıyor', reporterName: 'Ceren', assigneeId: s.t1.id })).body;
    const dep = await s.t1.client.post(`/faults/${f.id}/depart`);
    expect(dep.status).toBe(201);
    const d = (await s.office.client.get(`/faults/${f.id}`)).body;
    expect(d.seenAt).toBe(d.departedAt);

    expect((await s.office.client.post(`/faults/${f.id}/assign`, { userId: s.t2.id })).status).toBe(201);
    const d2 = (await s.office.client.get(`/faults/${f.id}`)).body;
    expect(d2.seenAt).toBeNull();
    expect(d2.departedAt).toBeNull();
  });

  it('havuzdan üstlenen işi görmüş sayılır', async () => {
    const s = await setup();
    const f = (await s.office.client.post('/faults', { elevatorId: s.e.id, description: 'Ses var', reporterName: 'Ceren' })).body;
    expect((await s.t1.client.post(`/faults/${f.id}/claim`)).status).toBe(201);
    expect((await s.office.client.get(`/faults/${f.id}`)).body.seenAt).toBeTruthy();
  });

  it('yetki: başka teknisyen ve ofis Gördüm diyemez; havuzdaki arızada 404, sahadakinde 409', async () => {
    const s = await setup();
    const f = (await s.office.client.post('/faults', { elevatorId: s.e.id, description: 'Mahsur', trapped: true, reporterName: 'Ceren', assigneeId: s.t1.id })).body;
    // Başkasına atanmış arıza: kaydın varlığı bile söylenmez
    expect((await s.t2.client.post(`/faults/${f.id}/seen`)).status).toBe(404);
    // Ofis (atayan; arıza üstlenme izni yok) teknisyen yerine "gördü" diyemez
    expect((await s.office.client.post(`/faults/${f.id}/seen`)).status).toBe(403);
    expect((await s.office.client.get(`/faults/${f.id}`)).body.seenAt).toBeNull();
    // Havuzdaki (atanmamış) arıza
    const pool = (await s.office.client.post('/faults', { elevatorId: s.e.id, description: 'Havuz', reporterName: 'Ceren' })).body;
    expect((await s.t1.client.post(`/faults/${pool.id}/seen`)).status).toBe(404);
    // Sahadaki arıza: Gördüm artık anlamsız (varış zaten gördü sayar)
    const g = (await s.office.client.post('/faults', { elevatorId: s.e.id, description: 'Sahada', reporterName: 'Ceren', assigneeId: s.t2.id })).body;
    expect((await s.t2.client.post('/faults/arrive', { faultId: g.id, method: 'QR', code: s.e.code, location: HERE })).status).toBe(201);
    const arrived = (await s.office.client.get(`/faults/${g.id}`)).body;
    expect(arrived.seenAt).toBeTruthy();
    expect((await s.t2.client.post(`/faults/${g.id}/seen`)).body.seenAt).toBe(arrived.seenAt);
  });
});

describe('Tek teknisyen seçici: staff-options iş yükü ve izin', () => {
  it('açık arıza, süren iş emri ve bugünkü bakım sayılır; izindeki işaretlenir', async () => {
    const s = await setup();
    await s.office.client.post('/faults', { elevatorId: s.e.id, description: 'Bir', reporterName: 'Ceren', assigneeId: s.t1.id });
    await s.office.client.post('/faults', { elevatorId: s.e.id, description: 'İki', reporterName: 'Ceren', assigneeId: s.t1.id });
    const done = (await s.office.client.post('/faults', { elevatorId: s.e.id, description: 'İptal', reporterName: 'Ceren', assigneeId: s.t1.id })).body;
    await s.office.client.post(`/faults/${done.id}/cancel`, { reason: 'Yanlış kayıt' });
    await approvedLeave(s.t2.id, addDays(TODAY, 3), addDays(TODAY, 5));

    const r = await s.office.client.get('/elevators/staff-options?workload=true');
    expect(r.status).toBe(200);
    const t1 = r.body.find((u: { id: string }) => u.id === s.t1.id);
    expect(t1).toMatchObject({ field: true, onLeave: false, leave: null, openFaults: 2, openWorkOrders: 0 });
    expect(r.body.find((u: { id: string }) => u.id === s.office.id).field).toBe(false);
    // Bugün izinde değil; izin günlerini kapsayan aralıkta izinde
    expect(r.body.find((u: { id: string }) => u.id === s.t2.id).onLeave).toBe(false);
    const ranged = await s.office.client.get(`/elevators/staff-options?workload=true&from=${addDays(TODAY, 4)}&to=${addDays(TODAY, 10)}`);
    expect(ranged.body.find((u: { id: string }) => u.id === s.t2.id)).toMatchObject({ onLeave: true, leave: { startDate: addDays(TODAY, 3), endDate: addDays(TODAY, 5) } });

    // workload olmadan yanıt eskisi gibi (süzgeçler kullanır)
    const plain = (await s.office.client.get('/elevators/staff-options')).body.find((u: { id: string }) => u.id === s.t1.id);
    expect(plain).toEqual({ id: s.t1.id, firstName: 'Test', lastName: 'Teknisyen', field: true, photoFileId: null });
  });

  it('bugün planlı bakım sorumlu teknisyene sayılır', async () => {
    const s = await setup();
    await owner.patch(`/elevators/${s.e.id}`, { maintenanceTechnicianId: s.t1.id, version: (await owner.get(`/elevators/${s.e.id}`)).body.version });
    const m = (await owner.get(`/maintenance?period=${TODAY.slice(0, 7)}`)).body.items.find((x: { elevator: { id: string } }) => x.elevator.id === s.e.id);
    expect(m).toBeTruthy();
    expect((await owner.post('/maintenance/plan', { ids: [m.id], plannedDate: TODAY })).status).toBe(201);
    const r = (await owner.get('/elevators/staff-options?workload=true')).body;
    expect(r.find((u: { id: string }) => u.id === s.t1.id).todayMaintenance).toBe(1);
    expect(r.find((u: { id: string }) => u.id === s.t2.id).todayMaintenance).toBe(0);
  });

  it('yetki: atama/planlama izni olmayan (teknisyen) iş yükünü göremez; geçersiz aralık 422', async () => {
    const s = await setup();
    expect((await s.t1.client.get('/elevators/staff-options?workload=true')).status).toBe(403);
    expect((await s.t1.client.get('/elevators/staff-options')).status).toBe(200);
    expect((await s.office.client.get(`/elevators/staff-options?workload=true&from=${TODAY}&to=${addDays(TODAY, -1)}`)).status).toBe(422);
    expect((await s.office.client.get(`/elevators/staff-options?workload=true&from=${TODAY}&to=${addDays(TODAY, 200)}`)).status).toBe(422);
  });
});

async function revisionWorkOrder(s: Awaited<ReturnType<typeof setup>>) {
  const q = await owner.post('/quotes', {
    type: 'REVISION',
    customerId: s.c.id,
    buildingId: s.b.id,
    elevatorIds: [s.e.id],
    title: 'Kabin revizyonu',
    lines: [{ name: 'İşçilik', unit: 'HOUR', quantity: '10', unitPrice: '1000', laborCost: '500' }],
    en81Items: [{ itemId: DEFAULT_EN81_ITEMS[0]!.id, elevatorId: s.e.id, color: 'RED' }],
  });
  if (q.status !== 201) throw new Error(JSON.stringify(q.body));
  await owner.post(`/quotes/${q.body.id}/send`);
  await owner.post(`/quotes/${q.body.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' });
  const w = (await owner.post(`/work-orders/from-quote/${q.body.id}`, {})).body;
  return w as { id: string; version: number };
}

describe('İş emri: planda izin uyarısı, ofisten "kalan adımları yapıldı say"', () => {
  it('planlanan günlerde izni olan ekip üyesi uyarı olarak döner ve işlem geçmişine yazılır (engellemez)', async () => {
    const s = await setup();
    const w = await revisionWorkOrder(s);
    await approvedLeave(s.t2.id, addDays(TODAY, 2), addDays(TODAY, 4));
    const r = await s.office.client.put(`/work-orders/${w.id}/plan`, { responsibleId: s.t1.id, helperIds: [s.t2.id], plannedStart: TODAY, plannedEnd: addDays(TODAY, 3), version: w.version });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('PLANNED');
    expect(r.body.leaveConflicts).toEqual([{ userId: s.t2.id, startDate: addDays(TODAY, 2), endDate: addDays(TODAY, 4) }]);
    const a = await audits('workorder.plan', w.id);
    expect(a.at(-1).after.leaveConflicts).toHaveLength(1);

    // Bitiş yoksa yalnız başlangıç günü bakılır
    const r2 = await s.office.client.put(`/work-orders/${w.id}/plan`, { responsibleId: s.t1.id, helperIds: [s.t2.id], plannedStart: TODAY, plannedEnd: null, version: r.body.version });
    expect(r2.body.leaveConflicts).toEqual([]);
  });

  it('ofis planlanmış işi kalan zorunlu adımları kendi adıyla yapıldı sayarak tek seferde kapatır', async () => {
    const s = await setup();
    const w = await revisionWorkOrder(s);
    const p = (await owner.put(`/work-orders/${w.id}/plan`, { responsibleId: s.t1.id, helperIds: [], plannedStart: TODAY, plannedEnd: null, version: w.version })).body;
    const required = p.steps.filter((x: { required: boolean }) => x.required);
    expect(required.length).toBeGreaterThan(0);

    // Seçeneksiz: kalan adım varken kapanmaz (eski kural)
    expect((await s.office.client.post(`/work-orders/${w.id}/complete`, {})).status).toBe(409);

    const r = await s.office.client.post(`/work-orders/${w.id}/complete`, { markRemainingDone: true });
    expect(r.status).toBe(201);
    expect(r.body.status).toBe('COMPLETED');
    for (const st of r.body.steps.filter((x: { required: boolean }) => x.required)) {
      expect(st.status).toBe('DONE');
      expect(st.doneBy?.id ?? st.doneById).toBe(s.office.id);
      expect(st.doneAt).toBeTruthy();
    }
    const a = await audits('workorder.steps_office_done', w.id);
    expect(a).toHaveLength(1);
    expect(a[0].user_id).toBe(s.office.id);
    expect(a[0].after.count).toBe(required.length);
    expect((await audits('workorder.start', w.id))).toHaveLength(1);
    expect((await audits('workorder.complete', w.id)).at(-1).after.markRemainingDone).toBe(true);
  });

  it('yetki: sorumlu teknisyen "yapıldı say" kullanamaz; tamamlanmış işte 409', async () => {
    const s = await setup();
    const w = await revisionWorkOrder(s);
    await owner.put(`/work-orders/${w.id}/plan`, { responsibleId: s.t1.id, helperIds: [], plannedStart: TODAY, plannedEnd: null, version: w.version });
    expect((await s.t1.client.post(`/work-orders/${w.id}/complete`, { markRemainingDone: true })).status).toBe(403);
    const after = (await owner.get(`/work-orders/${w.id}`)).body;
    expect(after.status).toBe('PLANNED');
    expect(after.steps.every((x: { status: string }) => x.status === 'TODO')).toBe(true);
    expect((await s.office.client.post(`/work-orders/${w.id}/complete`, { markRemainingDone: true })).status).toBe(201);
    expect((await s.office.client.post(`/work-orders/${w.id}/complete`, { markRemainingDone: true })).status).toBe(409);
    // Gövde doğrulaması
    expect((await s.office.client.post(`/work-orders/${w.id}/complete`, { markRemainingDone: 'evet' })).status).toBe(422);
  });
});

describe('Teklif listesi: arşiv (19.12.2026 Cenk)', () => {
  it('iptal, red ve 30 günü geçmiş süresi dolanlar arşivde; süresi yeni dolan listede kalır ve onay işlenebilir', async () => {
    const s = await setup();
    const mk = () => owner.post('/quotes', { type: 'REPAIR', customerId: s.c.id, buildingId: s.b.id, elevatorIds: [s.e.id], title: 'Tamir', lines: [{ name: 'İşçilik', unit: 'HOUR', quantity: '1', unitPrice: '1000' }] });
    const open = (await mk()).body;
    const cancelled = (await mk()).body;
    const rejected = (await mk()).body;
    const fresh = (await mk()).body;
    const old = (await mk()).body;
    expect((await owner.post(`/quotes/${cancelled.id}/cancel`, { reason: 'Müşteri vazgeçti' })).status).toBe(201);
    for (const q of [rejected, fresh, old]) expect((await owner.post(`/quotes/${q.id}/send`)).status).toBe(201);
    expect((await owner.post(`/quotes/${rejected.id}/decision`, { decision: 'REJECTED', channel: 'EMAIL' })).status).toBe(201);
    await sql(`UPDATE quote SET status = 'EXPIRED', valid_until = CURRENT_DATE - 10 WHERE id = $1`, [fresh.id]);
    await sql(`UPDATE quote SET status = 'EXPIRED', valid_until = CURRENT_DATE - 31 WHERE id = $1`, [old.id]);
    const ids = (r: { body: { items: { id: string }[] } }) => r.body.items.map((x) => x.id).sort();
    const def = ids(await owner.get('/quotes?hideArchived=true'));
    expect(def).toEqual([open.id, fresh.id].sort());
    expect(ids(await owner.get('/quotes?view=archive'))).toEqual([cancelled.id, rejected.id, old.id].sort());
    // Durum süzgeci seçilince arşivdekiler de görünür; parametresiz (kartlar) değişmez.
    expect(ids(await owner.get('/quotes?hideArchived=true&status=CANCELLED'))).toEqual([cancelled.id]);
    expect(ids(await owner.get(`/quotes?customerId=${s.c.id}`))).toHaveLength(5);
    // Arşivdeki süresi dolmuş teklife geç gelen onay hâlâ işlenir (durum değişmez, yalnız görünüm).
    expect((await owner.post(`/quotes/${old.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' })).status).toBe(201);
    expect(ids(await owner.get('/quotes?view=archive'))).not.toContain(old.id);
  });
});
