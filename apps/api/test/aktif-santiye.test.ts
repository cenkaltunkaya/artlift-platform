import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, istanbulDate } from '@artlift/shared';
import { client, createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, workOrderOf, type Client } from './helpers.js';

/** Aktif şantiyeler (24.12.2026, docs/01 "Aktif şantiyeler"): onayda kendiliğinden iş emri, öncelik, bölümler, ertele. */
const TODAY = istanbulDate();
const PASS = 'Portal2026x';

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

async function setup() {
  const t1 = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
  const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
  const c = (await owner.post('/customers', { name: 'Gençsa Sitesi', phone: '0532 111 00 00' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok', managerName: 'Ceren', managerPhone: '0532 999 88 77' })).body;
  const e = (await owner.post('/elevators', { buildingId: b.id, name: 'A Asansör' })).body;
  return { t1, t2, office, c, b, e };
}
type S = Awaited<ReturnType<typeof setup>>;

async function sent(body: object) {
  const q = await owner.post('/quotes', body);
  if (q.status !== 201) throw new Error(JSON.stringify(q.body));
  expect((await owner.post(`/quotes/${q.body.id}/send`)).status).toBe(201);
  return q.body as { id: string };
}
async function approved(body: object) {
  const q = await sent(body);
  expect((await owner.post(`/quotes/${q.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' })).status).toBe(201);
  return q;
}
const revision = (s: S, extra: object = {}) =>
  approved({ type: 'REVISION', customerId: s.c.id, buildingId: s.b.id, elevatorIds: [s.e.id], title: 'Kabin revizyonu', lines: [{ name: 'İşçilik', unitPrice: '1000' }], ...extra });

async function plan(c: Client, id: string, body: object) {
  const w = (await owner.get(`/work-orders/${id}`)).body;
  return c.put(`/work-orders/${id}/plan`, { helperIds: [], version: w.version, ...body });
}

async function portalManager(buildingId: string, phone: string) {
  const inv = await owner.post('/invite-codes', { scopeType: 'BUILDING', scopeId: buildingId, roleKey: 'building_manager' });
  const r = await client(app).post('/public/portal/register', { code: inv.body.code, firstName: 'Portal', lastName: 'Yönetici', phone, password: PASS, kvkk: true });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  const list = await owner.get(`/customer-users?q=${phone.replace(/\D/g, '').slice(-7)}`);
  await owner.post(`/portal/approvals/${list.body[0].id}/approve`);
  const c = client(app);
  await c.post('/auth/login', { phone, password: PASS });
  return c;
}

describe('Onayda kendiliğinden şantiye', () => {
  it('ofis müşteri adına onaylayınca revizyon teklifi "Planlanacak" iş emri açar, teklif işe dönüşür; öncelik Normal', async () => {
    const s = await setup();
    const q = await revision(s);
    const quote = (await owner.get(`/quotes/${q.id}`)).body;
    expect(quote.status).toBe('CONVERTED');
    const w = (await workOrderOf(owner, q.id)).body;
    expect(w).toMatchObject({ status: 'TO_PLAN', priority: 'NORMAL', type: 'REVISION', quote: { id: q.id }, customer: { id: s.c.id } });
    expect((await owner.get('/quotes?view=work_order_pending')).body.items).toHaveLength(0);
    // Elle açma ikinci kez açmaz.
    expect((await owner.post(`/work-orders/from-quote/${q.id}`, {})).body.code).toBe('QUOTE_ALREADY_CONVERTED');
    expect((await owner.get('/work-orders?section=to_plan')).body).toMatchObject({ items: [{ id: w.id }], total: 1 });
  });

  it('bina yöneticisi portaldan onaylayınca da açılır; açan teklifi hazırlayan personel, yanıtta iç alan yok', async () => {
    const s = await setup();
    const q = await sent({ type: 'INSTALLATION', customerId: s.c.id, buildingId: s.b.id, title: 'B Blok asansörü', lines: [{ name: 'Montaj', unitPrice: '500000' }] });
    const manager = await portalManager(s.b.id, '0532 700 00 01');
    const r = await manager.post(`/portal/quotes/${q.id}/approve`);
    expect(r.status).toBe(201);
    expect(JSON.stringify(r.body)).not.toContain('workOrder');
    const w = (await workOrderOf(owner, q.id)).body;
    expect(w).toMatchObject({ status: 'TO_PLAN', type: 'INSTALLATION', number: expect.stringMatching(/^MNT-/) });
    const [row] = await sql(`SELECT created_by_id FROM work_order WHERE id = $1`, [w.id]);
    const [qrow] = await sql(`SELECT created_by_id FROM quote WHERE id = $1`, [q.id]);
    expect(row.created_by_id).toBe(qrow.created_by_id);
    const audit = await sql(`SELECT after FROM audit_log WHERE entity_id = $1 AND action = 'workorder.create'`, [w.id]);
    expect(audit[0].after).toMatchObject({ autoOnApproval: 'PORTAL' });
    // Montajda asansör "Montajda" açılır (adı teklifin konusundan).
    const el = (await owner.get(`/elevators/${w.createdElevatorId}`)).body;
    expect(el).toMatchObject({ name: 'B Blok asansörü', lifecycle: 'INSTALLING' });
  });

  it('açılamıyorsa onay yine kaydedilir ve teklif "İş emri bekliyor"da kalır (aday cari; aktif asansörü olmayan binada revizyon)', async () => {
    const s = await setup();
    const p = (await owner.post('/customers', { name: 'Aday Apartman', status: 'PROSPECT', phone: '0532 555 00 11' })).body;
    const pb = (await owner.post('/buildings', { customerId: p.id, name: 'Aday Blok' })).body;
    const q1 = await approved({ type: 'INSTALLATION', customerId: p.id, buildingId: pb.id, lines: [{ name: 'Montaj', unitPrice: '1000' }] });
    const empty = (await owner.post('/buildings', { customerId: s.c.id, name: 'Boş Blok' })).body;
    const q2 = await approved({ type: 'REVISION', customerId: s.c.id, buildingId: empty.id, lines: [{ name: 'İşçilik', unitPrice: '1000' }] });
    for (const q of [q1, q2]) expect((await owner.get(`/quotes/${q.id}`)).body.status).toBe('APPROVED');
    const pending = (await owner.get('/quotes?view=work_order_pending')).body.items.map((i: { id: string }) => i.id);
    expect(pending.sort()).toEqual([q1.id, q2.id].sort());
    expect((await owner.get('/work-orders?view=all')).body.items).toHaveLength(0);
    // Kayıt noktası geri alındı: asansör, belge numarası veya işlem kaydı yarım kalmadı.
    expect(await sql(`SELECT 1 FROM work_order`)).toHaveLength(0);
    // Aday cari müşteriye dönüştürülünce bugünkü gibi elle açılır.
    expect((await owner.post(`/customers/${p.id}/convert`)).status).toBe(201);
    expect((await owner.post(`/work-orders/from-quote/${q1.id}`, {})).status).toBe(201);
  });

  it('tamirat/parça teklifi iş emrine dönüşmez; arızaya bağlı olmayanlar "unplanned_work" görünümünde; arıza açılınca kalkar; teknisyen göremez', async () => {
    const s = await setup();
    const r = await approved({ type: 'REPAIR', customerId: s.c.id, buildingId: s.b.id, elevatorIds: [s.e.id], title: 'Kapı tamiri', lines: [{ name: 'Tamir', unitPrice: '100' }] });
    const p = await approved({ type: 'PARTS', customerId: s.c.id, buildingId: s.b.id, title: 'Parça', lines: [{ name: 'Buton', unitPrice: '50' }] });
    expect((await owner.get(`/quotes/${r.id}`)).body.status).toBe('APPROVED');
    expect((await owner.get('/work-orders?view=all')).body.items).toHaveLength(0);
    const ids = async (q = '') => (await owner.get(`/quotes?view=unplanned_work${q}`)).body.items.map((i: { id: string }) => i.id).sort();
    expect(await ids()).toEqual([r.id, p.id].sort());
    expect(await ids('&type=PARTS')).toEqual([p.id]);
    expect((await owner.post(`/quotes/${r.id}/schedule-fault`, { assigneeId: s.t1.id })).status).toBe(201);
    expect(await ids()).toEqual([p.id]);
    expect((await s.t1.client.get('/quotes?view=unplanned_work')).status).toBe(403);
  });
});

describe('Öncelik ve planlama', () => {
  it('planla penceresi önceliği kaydeder; geçersiz öncelik 422; öncelik verilmezse korunur; teknisyen planlayamaz', async () => {
    const s = await setup();
    const w = (await workOrderOf(owner, (await revision(s)).id)).body;
    expect((await plan(owner, w.id, { responsibleId: s.t1.id, plannedStart: TODAY, priority: 'ÇOK_ACİL' })).status).toBe(422);
    expect((await plan(s.t1.client, w.id, { responsibleId: s.t1.id, plannedStart: TODAY, priority: 'URGENT' })).status).toBe(403);
    const r = await plan(owner, w.id, { responsibleId: s.t1.id, plannedStart: TODAY, plannedEnd: addDays(TODAY, 5), priority: 'URGENT' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'PLANNED', priority: 'URGENT' });
    const again = await plan(owner, w.id, { responsibleId: s.t1.id, plannedStart: TODAY, plannedEnd: addDays(TODAY, 6) });
    expect(again.body.priority).toBe('URGENT');
    const audit = await sql(`SELECT before, after FROM audit_log WHERE entity_id = $1 AND action = 'workorder.plan' ORDER BY created_at`, [w.id]);
    expect(audit[0]).toMatchObject({ before: { priority: 'NORMAL' }, after: { priority: 'URGENT' } });
    // Teknisyen önceliği görür ama fiyat görmez.
    const seen = (await s.t1.client.get(`/work-orders/${w.id}`)).body;
    expect(seen.priority).toBe('URGENT');
    expect(seen.costs).toBeUndefined();
  });

  it('bölümler: bitişi yaklaşanlar (10 günden az + geçmiş), başlamış, planlanacak, ileri tarihli; öncelik sırası; teknisyen yalnız kendi ekibini görür', async () => {
    const s = await setup();
    const mk = async () => (await workOrderOf(owner, (await revision(s, { elevatorIds: [s.e.id] })).id)).body as { id: string };
    const [a, b, c, d, e] = [await mk(), await mk(), await mk(), await mk(), await mk()];
    // a: bitişe 5 gün (Normal), b: bitişe 9 gün (Acil), c: bitişe 10 gün (yaklaşan değil), d: ileri tarihli (Önemli), e: planlanmadı.
    await plan(owner, a.id, { responsibleId: s.t1.id, plannedStart: TODAY, plannedEnd: addDays(TODAY, 5) });
    await plan(owner, b.id, { responsibleId: s.t2.id, plannedStart: addDays(TODAY, -2), plannedEnd: addDays(TODAY, 9), priority: 'URGENT' });
    await plan(owner, c.id, { responsibleId: s.t1.id, plannedStart: TODAY, plannedEnd: addDays(TODAY, 10) });
    await plan(owner, d.id, { responsibleId: s.t1.id, plannedStart: addDays(TODAY, 3), plannedEnd: addDays(TODAY, 20), priority: 'IMPORTANT' });
    const ids = async (cl: Client, q: string) => (await cl.get(`/work-orders?${q}`)).body.items.map((i: { id: string }) => i.id);

    const ending = (await owner.get('/work-orders?section=ending')).body;
    expect(ending.items.map((i: { id: string }) => i.id)).toEqual([a.id, b.id]);
    expect(ending.total).toBe(2);
    expect(ending.items[0]).toMatchObject({ daysLeft: 5, priority: 'NORMAL' });
    // Bitişi geçmiş iş de yaklaşanlardadır (eksi gün).
    await sql(`UPDATE work_order SET planned_start = $2, planned_end = $3 WHERE id = $1`, [c.id, addDays(TODAY, -3), addDays(TODAY, -1)]);
    expect(await ids(owner, 'section=ending')).toEqual([c.id, a.id, b.id]);
    expect((await owner.get('/work-orders?section=ending&limit=1')).body).toMatchObject({ total: 3, items: [{ id: c.id, daysLeft: -1 }] });

    // Bir iş tek bölümde: bitişi yaklaşanlar "başlamış"ta tekrar edilmez.
    expect(await ids(owner, 'section=started')).toEqual([]);
    await sql(`UPDATE work_order SET planned_end = $2 WHERE id = ANY($1::uuid[])`, [[a.id, b.id, c.id], addDays(TODAY, 30)]);
    expect(await ids(owner, 'section=started')).toEqual([b.id, c.id, a.id]); // önce Acil, sonra başlangıca göre
    expect(await ids(owner, 'section=ending')).toEqual([]);
    expect(await ids(owner, 'section=to_plan')).toEqual([e.id]);
    expect(await ids(owner, 'section=upcoming')).toEqual([d.id]);
    expect(await ids(owner, 'priority=URGENT')).toEqual([b.id]);
    expect((await owner.get('/work-orders?section=yakın')).status).toBe(422);

    // Teknisyen: yalnız ekibinde olduğu işler; toplam da kapsamlıdır.
    await sql(`UPDATE work_order SET planned_end = $2 WHERE id = ANY($1::uuid[])`, [[a.id, b.id], addDays(TODAY, 4)]);
    expect(await ids(s.t2.client, 'section=ending')).toEqual([b.id]);
    expect((await s.t2.client.get('/work-orders?section=ending')).body.total).toBe(1);
    expect((await owner.get('/work-orders?section=ending')).body.total).toBe(2);
    expect(await ids(s.t2.client, 'section=to_plan')).toEqual([]);

    // Cari kartı: aktif ve tamamlanan şantiyeler.
    expect((await ids(owner, `customerId=${s.c.id}&view=active`)).sort()).toEqual([a.id, b.id, c.id, d.id, e.id].sort());
    expect(await ids(owner, `customerId=${s.c.id}&view=done`)).toEqual([]);
  });
});

describe('Şantiyeyi ertele', () => {
  it('başlangıç seçilen güne, bitiş aynı gün sayısı kadar kayar; ekibe bildirim ve işlem geçmişi; kurallar ve yetki', async () => {
    const s = await setup();
    const w = (await workOrderOf(owner, (await revision(s)).id)).body;
    const post = async (c: Client, start: string, reason = '') => {
      const cur = (await owner.get(`/work-orders/${w.id}`)).body;
      return c.post(`/work-orders/${w.id}/postpone`, { start, reason, version: cur.version });
    };
    // Planlanmamış iş ertelenmez.
    expect((await post(owner, addDays(TODAY, 3))).body.code).toBe('WORK_ORDER_INVALID_STATUS');
    await plan(owner, w.id, { responsibleId: s.t1.id, helperIds: [s.t2.id], plannedStart: addDays(TODAY, 1), plannedEnd: addDays(TODAY, 4) });

    expect((await post(s.t1.client, addDays(TODAY, 5))).status).toBe(403);
    expect((await post(owner, TODAY)).body.code).toBe('WORK_ORDER_POSTPONE_RANGE');
    expect((await post(owner, addDays(TODAY, 91))).body.code).toBe('WORK_ORDER_POSTPONE_RANGE');
    expect((await post(owner, addDays(TODAY, 1))).body.code).toBe('WORK_ORDER_POSTPONE_NOT_LATER');
    expect((await owner.post(`/work-orders/${w.id}/postpone`, { start: addDays(TODAY, 6), version: 1 })).status).toBe(409);
    expect((await owner.post(`/work-orders/${w.id}/postpone`, { start: 'yarın', version: 1 })).status).toBe(422);

    const r = await post(owner, addDays(TODAY, 6), 'Malzeme gecikti');
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: 'PLANNED', plannedStart: addDays(TODAY, 6), plannedEnd: addDays(TODAY, 9) });
    const audit = await sql(`SELECT before, after FROM audit_log WHERE entity_id = $1 AND action = 'workorder.postpone'`, [w.id]);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ before: { plannedStart: addDays(TODAY, 1), plannedEnd: addDays(TODAY, 4) }, after: { plannedStart: addDays(TODAY, 6), days: 5, reason: 'Malzeme gecikti' } });
    for (const c of [s.t1.client, s.t2.client]) {
      const n = (await c.get('/notifications')).body.items.filter((x: { type: string }) => x.type === 'workorder.rescheduled');
      expect(n).toHaveLength(1);
    }

    // Başlamış iş ertelenmez (bitişi "Tarihi değiştir" ile uzatılır).
    await sql(`UPDATE work_order SET started_at = now(), status = 'IN_PROGRESS' WHERE id = $1`, [w.id]);
    expect((await post(owner, addDays(TODAY, 20))).body.code).toBe('WORK_ORDER_INVALID_STATUS');
    await sql(`UPDATE work_order SET status = 'ON_HOLD', hold_reason = 'MATERIAL' WHERE id = $1`, [w.id]);
    expect((await post(owner, addDays(TODAY, 20))).body.code).toBe('WORK_ORDER_POSTPONE_STARTED');
  });

  it('başka firmanın şantiyesi ertelenemez ve görünmez', async () => {
    const s = await setup();
    const w = (await workOrderOf(owner, (await revision(s)).id)).body;
    await plan(owner, w.id, { responsibleId: s.t1.id, plannedStart: addDays(TODAY, 1) });
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.post(`/work-orders/${w.id}/postpone`, { start: addDays(TODAY, 3), version: 99 })).status).toBe(404);
    expect((await other.get('/work-orders?section=started')).body.items).toHaveLength(0);
  });
});
