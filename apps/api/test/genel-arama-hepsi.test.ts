import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { v7 as uuid } from 'uuid';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, istanbulDate } from '@artlift/shared';
import { createStaff, loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';

/**
 * 26.12.2026 (Cenk): genel arama programdaki bütün kayıtları bulur. Her yeni tür kendi izni ve kapsamıyla aranır,
 * silinen kayıt gelmez, arşivdekiler ayrı listededir, Türkçe harf farkı gözetilmez.
 */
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
type Row = { id: string } & Record<string, unknown>;
type Result = Record<string, Row[]>;
const find = async (c: Client, q: string, kind?: string) => {
  const r = await c.get(`/search?q=${encodeURIComponent(q)}${kind ? `&kind=${kind}` : ''}`);
  expect(r.status).toBe(200);
  return r.body as Result;
};
const ids = (rows: Row[]) => rows.map((x) => x.id);
const ok = <T extends { status: number; body: Row }>(r: T) => {
  expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
  return r.body;
};

async function setup() {
  const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
  const customer = ok(await owner.post('/customers', { name: 'Çınar Sitesi', phone: '0532 111 00 00' }));
  const building = ok(await owner.post('/buildings', { customerId: customer.id, name: 'Çınar A Blok' }));
  const elevator = ok(await owner.post('/elevators', { buildingId: building.id, name: 'A1' }));
  const meId = (await sql<{ id: string }>(`SELECT id FROM app_user WHERE phone = $1 AND tenant_id = $2`, [OWNER.phone, tenantId]))[0]!.id;
  return { tech, office, customer, building, elevator, meId };
}

describe('genel arama: programdaki bütün kayıtlar', () => {
  it('yetkili görev, görüşme, mesaj, ortak, sipariş, demirbaş, harcama, avans, duyuru, belge, çek, depo ve randevuyu bulur', async () => {
    const s = await setup();
    const task = ok(await owner.post('/tasks', { title: 'Işıklı buton siparişi', assigneeId: s.meId, dueAt: null }));
    // Harf farkı: "ISIKLI" / "isikli" / "Işıklı" aynı.
    for (const q of ['ışıklı', 'isikli', 'IŞIKLI']) expect(ids((await find(owner, q)).tasks!), q).toEqual([task.id]);

    const call = ok(await owner.post('/calls', { callerName: 'Nermin', note: 'Kabin gürültüsü', topic: 'COMPLAINT' }));
    expect(ids((await find(owner, 'kabin gürültü')).calls!)).toEqual([call.id]);
    // Konu adıyla: "şikayet" yazınca şikâyet görüşmeleri gelir.
    expect(ids((await find(owner, 'şikayet')).calls!)).toEqual([call.id]);

    const conv = uuid();
    await sql(`INSERT INTO conversation (id, tenant_id, number, subject, recipient, customer_id, building_id, created_by_id) VALUES ($1, $2, 'MSJ-2026-0009', 'Aidat makbuzu', 'OFFICE', $3, $4, $5)`, [conv, tenantId, s.customer.id, s.building.id, s.meId]);
    await sql(`INSERT INTO conversation_message (id, tenant_id, conversation_id, author_id, side, body) VALUES ($1, $2, $3, $4, 'CUSTOMER', 'Zangırdayan kapı için teşekkürler')`, [uuid(), tenantId, conv, s.meId]);
    expect(ids((await find(owner, 'aidat makbuz')).conversations!)).toEqual([conv]);
    expect(ids((await find(owner, 'zangırdayan')).conversations!)).toEqual([conv]);

    const partner = ok(await owner.post('/stock/suppliers', { name: 'Yükseliş Taşeron', kind: 'SUBCONTRACTOR', phone: '0532 640 10 20' }));
    expect(ids((await find(owner, 'yukselis')).partners!)).toEqual([partner.id]);
    expect(ids((await find(owner, '0532 640 10 20')).partners!)).toEqual([partner.id]);

    const depot = uuid();
    await sql(`INSERT INTO depot (id, tenant_id, name, type, plate, updated_at, user_id) VALUES ($1, $2, 'Transit araç', 'VEHICLE', '16 ABC 42', now(), $3)`, [depot, tenantId, s.tech.id]);
    expect(ids((await find(owner, '16abc42')).depots!)).toEqual([depot]);
    const order = uuid();
    await sql(`INSERT INTO purchase_order (id, tenant_id, number, supplier, depot_id, created_by_id) VALUES ($1, $2, 'SAS-2026-0007', 'Ametal', $3, $4)`, [order, tenantId, depot, s.meId]);
    expect(ids((await find(owner, 'SAS-2026-0007')).purchaseOrders!)).toEqual([order]);

    const asset = ok(await owner.post('/assets', { name: 'Multimetre', type: 'MEASURING', serial: 'IM-778' }));
    expect(ids((await find(owner, 'im-778')).assets!)).toEqual([asset.id]);
    const notice = uuid();
    await sql(`INSERT INTO announcement (id, tenant_id, title, body, level, created_by_id) VALUES ($1, $2, 'Bayram çalışma düzeni', 'Nöbetçi ekip açık', 'IMPORTANT', $3)`, [notice, tenantId, s.meId]);
    expect(ids((await find(owner, 'bayram')).announcements!)).toEqual([notice]);
    ok(await owner.post('/company-documents', { name: 'Hizmet yeterlilik belgesi', docNo: 'HYB-16-55' }));
    expect((await find(owner, 'yeterlilik')).documents).toHaveLength(1);

    const advance = ok(await s.tech.client.post('/advances', { amount: '1500', reason: 'Taşınma', clientId: uuid() }));
    expect((await find(owner, 'taşınma')).advances).toEqual([expect.objectContaining({ id: advance.id, number: advance.number })]);
    // Tutar arama yanıtında yer almaz.
    expect(JSON.stringify(await find(owner, 'taşınma'))).not.toContain('1500');

    const spend = uuid();
    await sql(`INSERT INTO expense (id, tenant_id, number, user_id, spent_on, category, amount, payment_source, note, created_by_id, updated_at) VALUES ($1, $2, 'HRC-2026-0004', $3, $4, 'FUEL', 987, 'OWN', 'Otoyol geçişi', $3, now())`, [spend, tenantId, s.meId, TODAY]);
    expect(ids((await find(owner, 'otoyol')).expenses!)).toEqual([spend]);
    expect(ids((await find(owner, 'HRC-2026-0004')).expenses!)).toEqual([spend]);

    const pay = ok(await owner.post('/payments', { customerId: s.customer.id, amount: '1500', method: 'CHEQUE', payerName: 'Ceren', cheque: { bank: 'Ziraat', chequeNo: 'ZK-4410', dueOn: addDays(TODAY, 30) } }));
    expect((await find(owner, 'zk-4410')).cheques).toEqual([expect.objectContaining({ paymentId: pay.id, customer: 'Çınar Sitesi' })]);

    const fault = ok(await owner.post('/faults', { elevatorId: s.elevator.id, description: 'Kapı kapanmıyor' }));
    const req = uuid();
    await sql(`INSERT INTO fault_part_request (id, tenant_id, fault_id, requested_by_id, requested_at, client_request_id, updated_at) VALUES ($1, $2, $3, $4, now(), $1, now())`, [req, tenantId, fault.id, s.tech.id]);
    await sql(`INSERT INTO fault_part_request_line (id, tenant_id, request_id, position, name, quantity) VALUES ($1, $2, $3, 1, 'Fermator sarkacı', 1)`, [uuid(), tenantId, req]);
    expect((await find(owner, 'fermator')).partRequests).toEqual([expect.objectContaining({ id: req, building: 'Çınar A Blok', parts: 'Fermator sarkacı' })]);

    const appt = uuid();
    await sql(`INSERT INTO inspection_appointment (id, tenant_id, elevator_id, planned_on, body_name) VALUES ($1, $2, $3, $4, 'Royalcert')`, [appt, tenantId, s.elevator.id, addDays(TODAY, 5)]);
    expect(ids((await find(owner, 'royalcert')).appointments!)).toEqual([appt]);
    // İptal edilen randevu gelmez.
    await sql(`UPDATE inspection_appointment SET status = 'CANCELLED' WHERE id = $1`, [appt]);
    expect((await find(owner, 'royalcert')).appointments).toEqual([]);
  });

  it('silinen kayıt gelmez; arşivdeki cari ayrı listede gelir; ad eşleşmesi nottakinden önce', async () => {
    const s = await setup();
    const gone = ok(await owner.post('/tasks', { title: 'Zımpara al', assigneeId: s.meId, dueAt: null }));
    await sql(`UPDATE task SET deleted_at = now() WHERE id = $1`, [gone.id]);
    expect((await find(owner, 'zımpara')).tasks).toEqual([]);

    const byTitle = ok(await owner.post('/tasks', { title: 'Kompresör bakımı', assigneeId: s.meId, dueAt: null }));
    const byNote = ok(await owner.post('/tasks', { title: 'Depo düzeni', note: 'kompresör yanına', assigneeId: s.meId, dueAt: null }));
    expect(ids((await find(owner, 'kompresör')).tasks!)).toEqual([byTitle.id, byNote.id]);

    expect((await find(owner, 'çınar')).archived).toEqual([]);
    await sql(`UPDATE customer SET archived_at = now() WHERE id = $1`, [s.customer.id]);
    expect((await find(owner, 'çınar')).archived).toContainEqual(expect.objectContaining({ kind: 'customers', id: s.customer.id, title: 'Çınar Sitesi' }));
  });

  it('tür adıyla yazmadan bakma: kind verilince boş yazıyla o türün yenileri gelir, diğerleri aranmaz', async () => {
    const s = await setup();
    const t = ok(await owner.post('/tasks', { title: 'İlk iş', assigneeId: s.meId, dueAt: null }));
    const r = await find(owner, '', 'tasks');
    expect(ids(r.tasks!)).toEqual([t.id]);
    expect(r.buildings).toEqual([]);
    expect((await owner.get('/search?q=')).status).toBe(422);
    expect((await owner.get('/search?q=&kind=audit')).status).toBe(422);
  });

  it('teknisyen yalnız kendi görev, avans ve harcamasını bulur; ofis kayıtları ve arşiv ona hiç gelmez', async () => {
    const s = await setup();
    const mine = ok(await owner.post('/tasks', { title: 'Regülatör halatı', assigneeId: s.tech.id, dueAt: null }));
    ok(await owner.post('/tasks', { title: 'Regülatör teklifi', assigneeId: s.office.id, dueAt: null }));
    expect(ids((await find(s.tech.client, 'regülatör')).tasks!)).toEqual([mine.id]);
    expect((await find(owner, 'regülatör')).tasks).toHaveLength(2);

    ok(await owner.post('/calls', { callerName: 'Nermin', note: 'Regülatör sordu', topic: 'OTHER' }));
    ok(await owner.post('/stock/suppliers', { name: 'Regülatör Ltd', kind: 'SUPPLIER' }));
    ok(await owner.post('/assets', { name: 'Regülatör anahtarı', type: 'TOOL' }));
    ok(await owner.post('/company-documents', { name: 'Regülatör belgesi' }));
    await sql(`INSERT INTO announcement (id, tenant_id, title, body, level, created_by_id) VALUES ($1, $2, 'Regülatör', '-', 'IMPORTANT', $3)`, [uuid(), tenantId, s.meId]);
    await sql(`INSERT INTO conversation (id, tenant_id, number, subject, recipient, customer_id, building_id, created_by_id) VALUES ($1, $2, 'MSJ-1', 'Regülatör', 'OFFICE', $3, $4, $5)`, [uuid(), tenantId, s.customer.id, s.building.id, s.meId]);
    await sql(`UPDATE material SET archived_at = now()`);
    await sql(`UPDATE customer SET archived_at = now(), name = 'Regülatör', search = 'regulator'`);
    const own = await find(owner, 'regülatör');
    for (const k of ['calls', 'partners', 'assets', 'documents', 'announcements', 'conversations', 'archived']) expect(own[k]!.length, k).toBeGreaterThan(0);
    const t = await find(s.tech.client, 'regülatör');
    for (const k of ['calls', 'partners', 'assets', 'documents', 'announcements', 'conversations', 'archived', 'depots', 'cheques', 'purchaseOrders', 'partRequests', 'appointments']) expect(t[k], k).toEqual([]);

    // Başkasının avansı: teknisyen kendisininkini bulur, ofistekini bulmaz.
    const a1 = ok(await s.tech.client.post('/advances', { amount: '1500', reason: 'Düğün', clientId: uuid() }));
    await sql(`INSERT INTO advance (id, tenant_id, number, user_id, amount, reason, requested_by_id, updated_at) VALUES ($1, $2, 'AVN-X', $3, 10, 'Düğün', $3, now())`, [uuid(), tenantId, s.office.id]);
    expect(ids((await find(s.tech.client, 'düğün')).advances!)).toEqual([a1.id]);
    expect((await find(owner, 'düğün')).advances).toHaveLength(2);
  });

  it('başka firmanın kayıtları yeni türlerde de görünmez', async () => {
    const s = await setup();
    ok(await owner.post('/tasks', { title: 'Gizli görev', assigneeId: s.meId, dueAt: null }));
    ok(await owner.post('/stock/suppliers', { name: 'Gizli Ltd', kind: 'SUPPLIER' }));
    const other = await loginAs(app, '+905329999999', 'Baslangic123', 'baska');
    const r = await find(other, 'gizli');
    for (const [k, rows] of Object.entries(r)) expect(rows, k).toEqual([]);
  });
});
