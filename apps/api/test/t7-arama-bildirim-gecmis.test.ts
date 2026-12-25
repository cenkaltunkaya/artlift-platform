import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { readSheet } from 'read-excel-file/node';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, istanbulDate, weekStartOf } from '@artlift/shared';
import { client, createStaff, loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';

/** Ar-Ge tur 7 (hızlı kazanımlar): Ctrl+K arama ucu, tüm bildirimler sayfalaması, işlem geçmişi süzgeci ve Excel'i. */
const PASS = 'Portal2026x';
const TODAY = istanbulDate();

let app: INestApplication;
let owner: Client;
let tenantId: string;
beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  tenantId = (await resetData()).a.tenantId;
  owner = await loginAs(app, OWNER.phone, OWNER.password);
});
afterAll(async () => {
  await app.close();
});

async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []) {
  const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await db.connect();
  try {
    return (await db.query(text, params)).rows as T[];
  } finally {
    await db.end();
  }
}

function bin(c: Client, url: string) {
  return c.agent
    .get(`/api/v1${url}`)
    .set({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' })
    .buffer(true)
    .parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (x: Buffer) => chunks.push(x));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
}

async function setup() {
  const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
  const c1 = (await owner.post('/customers', { name: 'Gençsa Sitesi', phone: '0532 111 00 00' })).body;
  const c2 = (await owner.post('/customers', { name: 'Yıldız Apartmanı', phone: '0532 222 00 00' })).body;
  const b1 = (await owner.post('/buildings', { customerId: c1.id, name: 'Gençsa A Blok' })).body;
  const b2 = (await owner.post('/buildings', { customerId: c2.id, name: 'Yıldız B Blok' })).body;
  const e1 = (await owner.post('/elevators', { buildingId: b1.id, name: 'A1' })).body;
  const e2 = (await owner.post('/elevators', { buildingId: b2.id, name: 'B1' })).body;
  // Teknisyen yalnız A Blok asansörünün bakım teknisyeni (kapsamı A Blok).
  await sql(`UPDATE elevator SET maintenance_technician_id = $1 WHERE id = $2`, [tech.id, e1.id]);
  const w1 = (await owner.post('/work-orders', { type: 'REVISION', customerId: c1.id, buildingId: b1.id, title: 'Kabin revizyonu', reason: 'Denetim', elevatorIds: [e1.id] })).body;
  const w2 = (await owner.post('/work-orders', { type: 'REVISION', customerId: c2.id, buildingId: b2.id, title: 'Kapı revizyonu', reason: 'Denetim', elevatorIds: [e2.id] })).body;
  const wv = (await owner.get(`/work-orders/${w1.id}`)).body;
  expect((await owner.put(`/work-orders/${w1.id}/plan`, { responsibleId: tech.id, helperIds: [], plannedStart: TODAY, plannedEnd: TODAY, version: wv.version })).status).toBe(200);
  const contract = await owner.post('/contracts', { customerId: c2.id, startDate: TODAY, elevators: [{ elevatorId: e2.id, monthlyPrice: '1000' }] });
  expect(contract.status).toBe(201);
  const material = (await owner.post('/materials', { name: 'Kapı kontağı', unit: 'PIECE' })).body;
  return { tech, office, c1, c2, b1, b2, e1, e2, w1, w2, contract: contract.body, material };
}

async function portalManager(buildingId: string) {
  const inv = await owner.post('/invite-codes', { scopeType: 'BUILDING', scopeId: buildingId, roleKey: 'building_manager' });
  expect((await client(app).post('/public/portal/register', { code: inv.body.code, firstName: 'Bina', lastName: 'Yönetici', phone: '0532 700 00 09', password: PASS, kvkk: true })).status).toBe(201);
  const list = await owner.get('/customer-users?q=7000009');
  await owner.post(`/portal/approvals/${list.body[0].id}/approve`);
  const manager = client(app);
  expect((await manager.post('/auth/login', { phone: '0532 700 00 09', password: PASS })).status).toBe(200);
  return manager;
}

describe('Ctrl+K arama ucu (iş emri, sözleşme, bina, personel, malzeme)', () => {
  it('yetkili beş türü de bulur: sözleşme numarası sözleşmeyi, malzeme kodu malzemeyi, telefon personeli', async () => {
    const s = await setup();
    const byNumber = (await owner.get(`/search?q=${encodeURIComponent(s.contract.number)}`)).body;
    expect(byNumber.contracts.map((x: { id: string }) => x.id)).toEqual([s.contract.id]);
    expect(byNumber.contracts[0]).toMatchObject({ number: s.contract.number, customer: 'Yıldız Apartmanı' });

    const wo = (await owner.get(`/search?q=${encodeURIComponent(s.w1.number)}`)).body;
    expect(wo.workOrders.map((x: { id: string }) => x.id)).toEqual([s.w1.id]);
    expect((await owner.get('/search?q=revizyon')).body.workOrders).toHaveLength(2);

    expect((await owner.get('/search?q=blok')).body.buildings.map((x: { name: string }) => x.name).sort()).toEqual(['Gençsa A Blok', 'Yıldız B Blok']);
    expect((await owner.get(`/search?q=${s.material.code}`)).body.materials.map((x: { id: string }) => x.id)).toEqual([s.material.id]);
    expect((await owner.get('/search?q=kapı kontak')).body.materials).toHaveLength(1);
    const staff = (await owner.get('/search?q=0533 111 11')).body.staff;
    expect(staff.map((x: { id: string }) => x.id)).toEqual([s.tech.id]);
    expect((await owner.get('/search?q=Teknisyen')).body.staff.map((x: { id: string }) => x.id)).toContain(s.tech.id);
  });

  it('teknisyen yalnız kendi kapsamını görür; sözleşme, personel ve malzeme türlerini hiç görmez', async () => {
    const s = await setup();
    const r = (await s.tech.client.get('/search?q=blok')).body;
    expect(r.buildings.map((x: { id: string }) => x.id)).toEqual([s.b1.id]);
    const w = (await s.tech.client.get('/search?q=revizyon')).body;
    expect(w.workOrders.map((x: { id: string }) => x.id)).toEqual([s.w1.id]);
    expect(w.workOrders[0].field).toBe(true);
    expect((await s.tech.client.get(`/search?q=${encodeURIComponent(s.w2.number)}`)).body.workOrders).toEqual([]);
    expect((await s.tech.client.get(`/search?q=${encodeURIComponent(s.contract.number)}`)).body.contracts).toEqual([]);
    expect((await s.tech.client.get(`/search?q=${s.material.code}`)).body.materials).toEqual([]);
    expect((await s.tech.client.get('/search?q=Teknisyen')).body.staff).toEqual([]);
  });

  it('ofis personeli firmanın tamamını görür; müşteri tarafı rol uca erişemez; kısa sorgu reddedilir', async () => {
    const s = await setup();
    const o = (await s.office.client.get('/search?q=blok')).body;
    expect(o.buildings).toHaveLength(2);
    expect((await s.office.client.get(`/search?q=${encodeURIComponent(s.contract.number)}`)).body.contracts).toHaveLength(1);
    const manager = await portalManager(s.b1.id);
    expect((await manager.get('/search?q=blok')).status).toBe(403);
    expect((await owner.get('/search?q=a')).status).toBe(422);
    expect((await client(app).get('/search?q=blok')).status).toBe(401);
  });

  it('başka firmanın kayıtları aramaya girmez', async () => {
    const s = await setup();
    const other = await loginAs(app, '+905329999999', 'Baslangic123', 'baska');
    const r = (await other.get(`/search?q=${encodeURIComponent(s.contract.number)}`)).body;
    expect(r.contracts).toEqual([]);
    expect((await other.get('/search?q=blok')).body.buildings).toEqual([]);
  });
});

describe('Tüm bildirimler: sayfalama ve okunmamış süzgeci', () => {
  it('imleçle eskilere iner, yalnız okunmamışlar süzülür, başkasının bildirimi görünmez', async () => {
    const s = await setup();
    const me = (await owner.get('/me')).body;
    const ownerId = me.id ?? me.user?.id;
    expect(ownerId).toBeTruthy();
    for (let i = 0; i < 25; i++) {
      await sql(`INSERT INTO notification (id, tenant_id, user_id, type, title, data, read_at, created_at) VALUES (gen_random_uuid(), $1, $2, 'stock.negative', $3, '{}'::jsonb, $4, now() - ($5 || ' minutes')::interval)`, [tenantId, ownerId, `N${i}`, i % 2 ? new Date() : null, String(i)]);
    }
    await sql(`INSERT INTO notification (id, tenant_id, user_id, type, title, data) VALUES (gen_random_uuid(), $1, $2, 'stock.negative', 'Teknisyenin', '{}'::jsonb)`, [tenantId, s.tech.id]);

    const first = (await owner.get('/notifications')).body;
    expect(first.items).toHaveLength(20);
    expect(first.unread).toBe(13);
    expect(first.nextCursor).toBeTruthy();
    const second = (await owner.get(`/notifications?limit=20&cursor=${first.nextCursor}`)).body;
    expect(second.items).toHaveLength(5);
    expect(second.nextCursor).toBeNull();
    const all = [...first.items, ...second.items].map((n: { title: string }) => n.title);
    expect(new Set(all).size).toBe(25);
    expect(all).not.toContain('Teknisyenin');

    const unread = (await owner.get('/notifications?unread=true&limit=10')).body;
    expect(unread.items).toHaveLength(10);
    expect(unread.items.every((n: { readAt: string | null }) => n.readAt === null)).toBe(true);
    const unread2 = (await owner.get(`/notifications?unread=true&limit=10&cursor=${unread.nextCursor}`)).body;
    expect(unread2.items).toHaveLength(3);

    expect((await owner.post('/notifications/read-all')).status).toBe(204);
    expect((await owner.get('/notifications?unread=true')).body).toMatchObject({ items: [], unread: 0 });
    expect((await owner.get('/notifications?limit=500')).status).toBe(422);
  });

  it('müşteri tarafı kişi de kendi bildirim listesini sayfalı alır', async () => {
    const s = await setup();
    const manager = await portalManager(s.b1.id);
    const meId = (await sql<{ id: string }>(`SELECT id FROM app_user WHERE phone = '+905327000009'`))[0]!.id;
    for (let i = 0; i < 3; i++) await sql(`INSERT INTO notification (id, tenant_id, user_id, type, title, data) VALUES (gen_random_uuid(), $1, $2, 'portal.maintenance_done', 'x', '{"faultId":"abc"}'::jsonb)`, [tenantId, meId]);
    const r = await manager.get('/notifications?limit=2');
    expect(r.status).toBe(200);
    expect(r.body.items).toHaveLength(2);
    expect(r.body.nextCursor).toBeTruthy();
    expect(r.body.items[0].data.faultId).toBeUndefined();
  });
});

describe('İşlem geçmişi: süzgeç ve Excel', () => {
  it('kişi, tarih aralığı ve kayıt numarasıyla süzülür', async () => {
    const s = await setup();
    const all = (await owner.get('/audit-logs?limit=100')).body.items as { action: string; userId: string | null; entityId: string | null }[];
    expect(all.length).toBeGreaterThan(5);

    const byNumber = (await owner.get(`/audit-logs?number=${encodeURIComponent(s.contract.number.toLowerCase())}`)).body.items as typeof all;
    expect(byNumber.length).toBeGreaterThan(0);
    expect(byNumber.every((r) => r.entityId === s.contract.id)).toBe(true);
    const woLogs = (await owner.get(`/audit-logs?number=${encodeURIComponent(s.w1.number)}`)).body.items as typeof all;
    expect(woLogs.map((r) => r.action)).toEqual(expect.arrayContaining(['workorder.create']));
    expect(woLogs.every((r) => r.entityId === s.w1.id)).toBe(true);
    expect((await owner.get('/audit-logs?number=YOK-0000')).body.items).toEqual([]);

    const ownerId = all.find((r) => r.action === 'workorder.create')!.userId!;
    const byUser = (await owner.get(`/audit-logs?userId=${ownerId}&limit=100`)).body.items as typeof all;
    expect(byUser.length).toBeGreaterThan(0);
    expect(byUser.every((r) => r.userId === ownerId)).toBe(true);
    // Teknisyenin girişleri yetkilinin süzgecinde yok.
    expect(byUser.some((r) => r.action === 'auth.login' && r.userId === s.tech.id)).toBe(false);

    expect((await owner.get(`/audit-logs?from=${TODAY}&to=${TODAY}&limit=100`)).body.items.length).toBe(all.length);
    expect((await owner.get('/audit-logs?from=2020-01-01&to=2020-01-31')).body.items).toEqual([]);
    expect((await owner.get('/audit-logs?from=2026-12-10&to=2026-12-01')).status).toBe(422);

    const people = (await owner.get('/audit-logs/people')).body as { id: string; name: string }[];
    expect(people.map((p) => p.id)).toContain(ownerId);
  });

  it('yetki: işlem geçmişini ve kişi listesini yalnız audit.read görür; Excel için ayrıca report.export gerekir', async () => {
    const s = await setup();
    expect((await s.office.client.get('/audit-logs')).status).toBe(403);
    expect((await s.office.client.get('/audit-logs/people')).status).toBe(403);
    expect((await s.tech.client.get('/audit-logs')).status).toBe(403);
    // Ofis Excel iznine sahip ama işlem geçmişi izni yok.
    expect((await bin(s.office.client, '/reports/exports/audit')).status).toBe(403);
    // Yalnız işlem geçmişi izni olan rol: listeyi görür, Excel'e aktaramaz.
    const role = await owner.post('/roles', { name: 'Denetçi', side: 'COMPANY', permissions: ['audit.read'] });
    expect(role.status).toBe(201);
    const res = await owner.post('/users', { firstName: 'Den', lastName: 'Etçi', phone: '0533 555 55 55', roleAssignments: [{ roleId: role.body.id }] });
    const auditor = await loginAs(app, '0533 555 55 55', res.body.tempPassword);
    expect((await auditor.get('/audit-logs')).status).toBe(200);
    expect((await bin(auditor, '/reports/exports/audit')).status).toBe(403);
    const manager = await portalManager(s.b1.id);
    expect((await manager.get('/audit-logs')).status).toBe(403);
  });

  it("Excel: ekrandaki süzgeçle aynı satırlar, Türkçe sütun adları ve eylem adları; indirme kayda yazılır", async () => {
    const s = await setup();
    const r = await bin(owner, `/reports/exports/audit?number=${encodeURIComponent(s.w1.number)}`);
    expect(r.status).toBe(200);
    expect(String(r.headers['content-disposition'])).toMatch(/xlsx/);
    const rows = (await readSheet(r.body as Buffer, 1)) as unknown[][];
    expect(rows[0]).toEqual(['Tarih ve saat', 'Kişi', 'İşlem', 'Bölüm', 'Kayıt no', 'IP adresi']);
    const listed = (await owner.get(`/audit-logs?number=${encodeURIComponent(s.w1.number)}`)).body.items;
    expect(rows.length - 1).toBe(listed.length);
    const actions = rows.slice(1).map((x) => x[2]);
    expect(actions).toContain('İş emri açıldı');
    expect(actions.every((a) => typeof a === 'string' && !/^[a-z_]+\.[a-z_]+$/.test(a))).toBe(true);
    expect(rows.slice(1).every((x) => x[3] === 'İş emri')).toBe(true);
    const info = (await readSheet(r.body as Buffer, 2)) as unknown[][];
    expect(info.flat().join(' ')).toContain('Kayıt no');
    const logged = await sql<{ n: string }>(`SELECT count(*)::text AS n FROM audit_log WHERE action = 'report.export' AND after->>'report' = 'audit'`);
    expect(Number(logged[0]!.n)).toBe(1);
  });
});

describe('24.12.2026 denetim (ekran-masaustu-saha-06) — arama: yönetici/rehber/portal telefonu ve belge numaraları', () => {
  it('telefonla bina yöneticisi, rehber kişisi ve portal kullanıcısı; numarayla tahsilat, denetim ve izin bulunur; teknisyen bunları görmez', async () => {
    const s = await setup();
    await sql(`UPDATE building SET manager_name = 'Nurten Ece', manager_phone = '+905324103001' WHERE id = $1`, [s.b1.id]);
    const contact = (await owner.post('/contacts', { name: 'Muayene Mühendisi Kemal', phone: '0532 410 30 77' })).body;
    await portalManager(s.b2.id);

    const byManager = (await owner.get(`/search?q=${encodeURIComponent('0532 410 30 01')}`)).body;
    expect(byManager.buildings).toEqual([expect.objectContaining({ id: s.b1.id, managerName: 'Nurten Ece', managerPhone: '+905324103001' })]);
    const byContact = (await owner.get(`/search?q=${encodeURIComponent('0532 410 30 77')}`)).body;
    expect(byContact.contacts.map((x: { id: string }) => x.id)).toEqual([contact.id]);
    const byPortal = (await owner.get(`/search?q=${encodeURIComponent('0532 700 00 09')}`)).body;
    expect(byPortal.portalUsers).toEqual([expect.objectContaining({ name: 'Bina Yönetici' })]);

    const pay = (await owner.post('/payments', { customerId: s.c1.id, amount: '100', method: 'CASH', payerName: 'Ceren' })).body;
    expect((await owner.get(`/search?q=${pay.number}`)).body.payments).toEqual([{ id: pay.id, number: pay.number, customer: 'Gençsa Sitesi' }]);
    // Kartla etiket girilen asansöre başlangıç denetim kaydı (DNT-) kendiliğinden açılır.
    const e3 = (await owner.post('/elevators', { buildingId: s.b1.id, name: 'A2', labelColor: 'GREEN', labelValidUntil: '2099-01-01' })).body;
    const insp = (await owner.get(`/inspections?elevatorId=${e3.id}`)).body.items[0] as { id: string; number: string };
    expect(insp.number).toMatch(/^DNT-/);
    expect((await owner.get(`/search?q=${insp.number}`)).body.inspections.map((x: { id: string }) => x.id)).toEqual([insp.id]);
    // Hafta sonu çalışınca "iş günü yok" denmesin: iki hafta sonraki pazartesi.
    const monday = addDays(weekStartOf(TODAY), 14);
    const leave = await s.tech.client.post('/leave', { type: 'ANNUAL', startDate: monday, endDate: monday });
    expect(leave.status).toBe(201);
    expect((await owner.get(`/search?q=${leave.body.number}`)).body.leaves.map((x: { id: string }) => x.id)).toEqual([leave.body.id]);

    // Yetki: teknisyen tahsilat/denetim/izin/portal/rehber sonuçlarını alamaz; kapsam dışı binayı telefonla da bulamaz.
    await sql(`UPDATE building SET manager_phone = '+905324103002' WHERE id = $1`, [s.b2.id]);
    const t1 = (await s.tech.client.get(`/search?q=${pay.number}`)).body;
    expect(t1.payments).toEqual([]);
    expect((await s.tech.client.get(`/search?q=${insp.number}`)).body.inspections).toEqual([]);
    const t2 = (await s.tech.client.get(`/search?q=${encodeURIComponent('0532 410 30 02')}`)).body;
    expect(t2.buildings).toEqual([]);
    expect(t2.portalUsers).toEqual([]);
    expect((await s.tech.client.get(`/search?q=${encodeURIComponent('0532 410 30 77')}`)).body.contacts).toEqual([]);
  });
});
