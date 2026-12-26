import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, DEFAULT_EN81_ITEMS, DEFAULT_WORK_ORDER_SETTINGS, istanbulDate, periodOf } from '@artlift/shared';
import { findForbiddenKey } from '../src/field/sync.views.js';
import { MaintenanceService } from '../src/maintenance/maintenance.service.js';
import { QuotePdfService } from '../src/quotes/quote-pdf.service.js';
import { WorkOrderPdfService } from '../src/work-orders/work-order-pdf.service.js';
import { WorkOrderService } from '../src/work-orders/work-order.service.js';
import { client, createStaff, loginAs, OTHER_OWNER, OWNER, resetData, sentSms, sms, startApp, paperOf, type Client, workOrderOf } from './helpers.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };
const PASS = 'Portal2026x';
const COST_KEYS = ['unitCost', 'laborCost', 'cost', 'costs', 'profit', 'profitRate', 'costTotal', 'netTotal', 'unitPrice', 'grandTotal', 'purchasePrice', 'quoteNetTotal', 'materialCost'];
const YEAR = istanbulDate().slice(0, 4);
const TODAY = istanbulDate();
/** 24 ay sonrası (garanti) ve bir sonraki ay (bakım dönemi). */
const IN_TWO_YEARS = `${Number(YEAR) + 2}${TODAY.slice(4)}`;
const NEXT_PERIOD = TODAY.slice(5, 7) === '12' ? `${Number(YEAR) + 1}-01` : `${YEAR}-${String(Number(TODAY.slice(5, 7)) + 1).padStart(2, '0')}`;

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

function hasKey(value: unknown, keys: string[]): string | null {
  if (Array.isArray(value)) {
    for (const v of value) {
      const k = hasKey(v, keys);
      if (k) return k;
    }
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (keys.includes(k)) return k;
      const inner = hasKey(v, keys);
      if (inner) return inner;
    }
  }
  return null;
}

const uuid = () => crypto.randomUUID();
const outbox = () => sentSms(app);
const notes = async (c: Client, type: string) => (await c.get('/notifications')).body.items.filter((n: { type: string }) => n.type === type);

async function setup() {
  const t1 = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
  const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
  const c = (await owner.post('/customers', { name: 'Gençsa Sitesi', phone: '0532 111 00 00' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok', managerName: 'Ceren', managerPhone: '0532 999 88 77', latitude: HERE.latitude, longitude: HERE.longitude })).body;
  const e = (await owner.post('/elevators', { buildingId: b.id, name: 'A Asansör' })).body;
  const motor = (await owner.post('/materials', { name: 'Kapı motoru', unit: 'PIECE', salePrice: 5000, vatRate: 20, purchasePrice: 3000 })).body;
  return { t1, t2, office, c, b, e, motor };
}

async function approve(body: object) {
  const q = await owner.post('/quotes', body);
  if (q.status !== 201) throw new Error(JSON.stringify(q.body));
  expect((await owner.post(`/quotes/${q.body.id}/send`)).status).toBe(201);
  expect((await owner.post(`/quotes/${q.body.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' })).status).toBe(201);
  return q.body;
}

function revisionQuote(s: Awaited<ReturnType<typeof setup>>, extra: object = {}) {
  return approve({
    type: 'REVISION',
    customerId: s.c.id,
    buildingId: s.b.id,
    elevatorIds: [s.e.id],
    title: 'Kabin revizyonu',
    lines: [
      { materialId: s.motor.id, quantity: 2 },
      { name: 'İşçilik', unit: 'HOUR', quantity: '10', unitPrice: '1000', laborCost: '500' },
    ],
    en81Items: [{ itemId: DEFAULT_EN81_ITEMS[0]!.id, elevatorId: s.e.id, color: 'RED' }],
    customerTasks: [{ templateId: 'mt-1' }],
    ...extra,
  });
}

async function plan(id: string, responsibleId: string, helperIds: string[] = [], plannedStart = TODAY, plannedEnd = addDays(TODAY, 10)) {
  const w = (await owner.get(`/work-orders/${id}`)).body;
  const r = await owner.put(`/work-orders/${id}/plan`, { responsibleId, helperIds, plannedStart, plannedEnd, version: w.version });
  if (r.status !== 200) throw new Error(JSON.stringify(r.body));
  return r.body;
}

function mark(c: Client, id: string, stepId: string, data: object, photos = 0) {
  let req = c.agent
    .post(`/api/v1/work-orders/${id}/steps/${stepId}/mark`)
    .set({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' })
    .field('data', JSON.stringify({ clientId: uuid(), status: 'DONE', ...data }));
  for (let i = 0; i < photos; i++) req = req.attach('photos', PNG, { filename: `f${i}.png`, contentType: 'image/png' });
  return req;
}

function multipart(c: Client, url: string, data: object, files: { field: string; count: number } | null = null) {
  let req = c.agent.post(`/api/v1${url}`).set({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' }).field('data', JSON.stringify(data));
  for (let i = 0; i < (files?.count ?? 0); i++) req = req.attach(files!.field, PNG, { filename: `f${i}.png`, contentType: 'image/png' });
  return req;
}

/** Tüm zorunlu adımları "Yapıldı" işaretler. */
async function finishSteps(c: Client, id: string) {
  const w = (await c.get(`/work-orders/${id}`)).body;
  for (const s of w.steps.filter((x: { required: boolean; status: string }) => x.required && x.status === 'TODO')) {
    expect((await mark(c, id, s.id, {})).status).toBe(201);
  }
}

async function portalUser(scopeType: 'BUILDING' | 'CUSTOMER', scopeId: string, roleKey: string, phone: string) {
  const inv = await owner.post('/invite-codes', { scopeType, scopeId, roleKey });
  if (inv.status !== 201) throw new Error(JSON.stringify(inv.body));
  const r = await client(app).post('/public/portal/register', { code: inv.body.code, firstName: 'Portal', lastName: roleKey, phone, password: PASS, kvkk: true });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  const list = await owner.get(`/customer-users?q=${phone.replace(/\D/g, '').slice(-7)}`);
  await owner.post(`/portal/approvals/${list.body[0].id}/approve`);
  const c = client(app);
  await c.post('/auth/login', { phone, password: PASS });
  return c;
}

async function getPdf(c: Client, url: string) {
  return c.agent
    .get(`/api/v1${url}`)
    .set({ 'x-tenant': c.tenant })
    .buffer(true)
    .parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (x: Buffer) => chunks.push(x));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
}

describe('Teklif ekleri: EN 81-20 maddeleri ve müşteriye ait işler', () => {
  it('revizyon teklifine maddeler (renk, kalem bağlantısı) ve müşteri işleri eklenir; PDF ve portala gider; yalnızca taslakta değişir', async () => {
    const s = await setup();
    const settings = await owner.get('/settings/work-orders');
    expect(settings.body.en81Items).toHaveLength(DEFAULT_EN81_ITEMS.length);
    expect(settings.body.en81Items.length).toBeGreaterThanOrEqual(40);
    expect(settings.body.customerTaskTemplates[0]).toMatchObject({ id: 'mt-1' });
    expect(settings.body.warrantyMonths).toBe(24);

    const item = DEFAULT_EN81_ITEMS[0]!;
    const res = await owner.post('/quotes', {
      type: 'REVISION',
      customerId: s.c.id,
      buildingId: s.b.id,
      elevatorIds: [s.e.id],
      lines: [{ name: 'Kapı değişimi', unitPrice: '20000' }],
      en81Items: [
        { itemId: item.id, elevatorId: s.e.id, color: 'RED', linePosition: 1, note: 'Kilit tutmuyor' },
        { title: 'Kabin aydınlatması yetersiz', group: 'Kabin' },
      ],
      customerTasks: [{ templateId: 'mt-1' }, { title: 'Kuyu boyası' }],
    });
    expect(res.status).toBe(201);
    expect(res.body.en81Items).toHaveLength(2);
    expect(res.body.en81Items[0]).toMatchObject({ itemId: item.id, title: item.title, group: item.group, color: 'RED', note: 'Kilit tutmuyor', linePosition: 1, elevator: { id: s.e.id } });
    // Renk verilmezse şablon maddesi kendi varsayılan rengini, serbest madde sarıyı (kusurlu) alır.
    expect(res.body.en81Items[1]).toMatchObject({ itemId: null, title: 'Kabin aydınlatması yetersiz', color: 'YELLOW' });
    expect(res.body.customerTasks.map((t: { title: string }) => t.title)).toEqual([DEFAULT_WORK_ORDER_SETTINGS.customerTaskTemplates[0]!.title, 'Kuyu boyası']);

    // Hatalı girişler
    expect((await owner.post('/quotes', { type: 'REPAIR', customerId: s.c.id, en81Items: [{ itemId: item.id }] })).body.code).toBe('QUOTE_TYPE_NO_WORK_ITEMS');
    expect((await owner.post('/quotes', { type: 'REVISION', customerId: s.c.id, en81Items: [{ itemId: 'yok-boyle' }] })).body.code).toBe('EN81_ITEM_NOT_FOUND');
    expect((await owner.post('/quotes', { type: 'REVISION', customerId: s.c.id, en81Items: [{ itemId: item.id, linePosition: 5 }] })).body.code).toBe('QUOTE_LINE_NOT_FOUND');
    expect((await owner.post('/quotes', { type: 'REVISION', customerId: s.c.id, customerTasks: [{ templateId: 'yok' }] })).body.code).toBe('CUSTOMER_TASK_NOT_FOUND');

    // PDF verisi maddeleri ve müşteri işlerini içerir.
    const data = await app.get(QuotePdfService).data(tenantId, res.body.id);
    expect(data.en81Items.map((i) => i.color)).toEqual(['RED', 'YELLOW']);
    expect(data.customerTasks).toHaveLength(2);
    const pdf = await getPdf(owner, `/quotes/${res.body.id}/pdf`);
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');

    // Gönderildikten sonra değişmez (servis + veritabanı tetikleyicisi).
    await owner.post(`/quotes/${res.body.id}/send`);
    const sent = (await owner.get(`/quotes/${res.body.id}`)).body;
    expect((await owner.patch(`/quotes/${res.body.id}`, { version: sent.version, en81Items: [] })).status).toBe(409);
    await expect(sql(`UPDATE quote_en81_item SET color = 'BLUE' WHERE quote_id = $1`, [res.body.id])).rejects.toThrow();
    await expect(sql(`DELETE FROM quote_customer_task WHERE quote_id = $1`, [res.body.id])).rejects.toThrow();

    // Portalda bina yöneticisi maddeleri ve kendisinden beklenen işleri görür.
    const manager = await portalUser('BUILDING', s.b.id, 'building_manager', '0532 700 00 01');
    const pq = await manager.get(`/portal/quotes/${res.body.id}`);
    expect(pq.body.en81Items).toHaveLength(2);
    expect(pq.body.customerTasks).toHaveLength(2);

    // Onaylı revizyon teklifi doğrudan "dönüştür" ile değil, iş emriyle işe döner.
    // 24.12.2026: onayla birlikte iş emri kendiliğinden açılır; teklif "İşe dönüştü" olur.
    await owner.post(`/quotes/${res.body.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' });
    expect((await owner.get(`/quotes/${res.body.id}`)).body.status).toBe('CONVERTED');
    expect((await owner.post(`/quotes/${res.body.id}/convert`)).status).toBe(409);
  });

  it('iş emri ayarları: herkes okur, yalnızca settings.manage değiştirir; yeni şablon yeni iş emirlerine uygulanır', async () => {
    const s = await setup();
    expect((await s.t1.client.get('/settings/work-orders')).status).toBe(200);
    const cur = (await owner.get('/settings/work-orders')).body;
    const next = { ...cur, stepTemplates: { ...cur.stepTemplates, REVISION: [{ id: 'x-1', title: 'Tek adım', required: true }] }, warrantyMonths: 12 };
    expect((await s.office.client.put('/settings/work-orders', next)).status).toBe(403);
    expect((await owner.put('/settings/work-orders', { ...next, warrantyMonths: -1 })).status).toBe(422);
    expect((await owner.put('/settings/work-orders', next)).status).toBe(200);
    const q = await revisionQuote(s, { en81Items: [] });
    const w = (await workOrderOf(owner, q.id)).body;
    expect(w.steps.map((x: { title: string }) => x.title)).toEqual(['Tek adım']);
  });
});

describe('İş emri açma, numara, ekip ve görünürlük', () => {
  it('K1, K2, K4: onaylı revizyon teklifinden RVZ numaralı iş emri; aday cari önce dönüştürülür; ekipte olmayan teknisyen 404, fiyat görmez', async () => {
    const s = await setup();
    const q = await revisionQuote(s);
    // 24.12.2026 (Aktif şantiyeler): onayla birlikte "Planlanacak" iş emri açılır; "İş emri bekliyor" listesine düşmez.
    expect((await owner.get('/quotes?view=work_order_pending')).body.items).toHaveLength(0);

    // Teknisyen ve yetkisiz roller iş emri açamaz.
    expect((await s.t1.client.post(`/work-orders/from-quote/${q.id}`, {})).status).toBe(403);

    const res = await workOrderOf(s.office.client, q.id);
    expect(res.status).toBe(200);
    const w = res.body;
    expect(w).toMatchObject({ number: `RVZ-${YEAR}-0001`, type: 'REVISION', status: 'TO_PLAN', quote: { id: q.id }, elevators: [{ id: s.e.id }] });
    const template = DEFAULT_WORK_ORDER_SETTINGS.stepTemplates.REVISION;
    expect(w.steps).toHaveLength(template.length + 1);
    expect(w.steps.slice(0, template.length).map((x: { title: string }) => x.title)).toEqual(template.map((t) => t.title));
    expect(w.steps.at(-1)).toMatchObject({ source: 'EN81', title: DEFAULT_EN81_ITEMS[0]!.title, color: 'RED', required: true, status: 'TODO' });
    expect(w.customerTasks).toMatchObject([{ title: DEFAULT_WORK_ORDER_SETTINGS.customerTaskTemplates[0]!.title, status: 'PENDING' }]);
    expect(w.materials).toMatchObject([{ material: { id: s.motor.id }, quoted: 2, missing: 2 }]);
    expect((await owner.get(`/quotes/${q.id}`)).body).toMatchObject({ status: 'CONVERTED', sourceOfWorkOrder: { id: w.id, number: w.number } });
    expect((await owner.get('/quotes?view=work_order_pending')).body.items).toHaveLength(0);
    expect((await owner.post(`/work-orders/from-quote/${q.id}`, {})).body.code).toBe('QUOTE_ALREADY_CONVERTED');
    const audit = await sql(`SELECT action FROM audit_log WHERE entity_id = $1 ORDER BY created_at`, [w.id]);
    expect(audit.map((a) => a.action)).toContain('workorder.create');
    const created = await sql(`SELECT after FROM audit_log WHERE entity_id = $1 AND action = 'workorder.create'`, [w.id]);
    expect(created[0].after).toMatchObject({ autoOnApproval: 'OFFICE' });

    // Belge numarası değiştirilemez (veritabanı) ve ikinci revizyon ayrı sıradan devam eder.
    const q2 = await revisionQuote(s, { en81Items: [] });
    expect((await workOrderOf(owner, q2.id)).body.number).toBe(`RVZ-${YEAR}-0002`);

    // K4: ekipte olmayan teknisyen kaydı göremez; listede de yoktur.
    expect((await s.t1.client.get(`/work-orders/${w.id}`)).status).toBe(404);
    expect((await s.t1.client.get('/work-orders')).body.items).toHaveLength(0);
    expect((await s.t1.client.put(`/work-orders/${w.id}/plan`, { responsibleId: s.t1.id, helperIds: [], plannedStart: TODAY, version: w.version })).status).toBe(403);

    const planned = await plan(w.id, s.t1.id, [s.t2.id]);
    expect(planned).toMatchObject({ status: 'PLANNED', responsible: { id: s.t1.id }, plannedStart: TODAY });
    expect(planned.members.map((m: { role: string; user: { id: string } }) => [m.role, m.user.id])).toEqual([
      ['RESPONSIBLE', s.t1.id],
      ['HELPER', s.t2.id],
    ]);
    expect(await notes(s.t1.client, 'workorder.assigned')).toHaveLength(1);
    expect(await notes(s.t2.client, 'workorder.assigned')).toHaveLength(1);

    // Ekibe girince görür; yanıtta fiyat/maliyet/kâr hiç yoktur.
    const seen = await s.t1.client.get(`/work-orders/${w.id}`);
    expect(seen.status).toBe(200);
    expect(hasKey(seen.body, COST_KEYS)).toBeNull();
    expect(seen.body.permissions).toMatchObject({ field: true, manage: false, deliver: true, responsible: true });
    const list = await s.t1.client.get('/work-orders');
    expect(list.body.items.map((i: { id: string }) => i.id)).toEqual([w.id]);
    expect(hasKey(list.body, COST_KEYS)).toBeNull();
    // Yardımcı teslim yetkisi almaz.
    expect((await s.t2.client.get(`/work-orders/${w.id}`)).body.permissions).toMatchObject({ field: true, deliver: false });
    // Ofis personelinde view_cost yok; yetkilide maliyet özeti var.
    expect(hasKey((await s.office.client.get(`/work-orders/${w.id}`)).body, COST_KEYS)).toBeNull();
    const full = (await owner.get(`/work-orders/${w.id}`)).body;
    expect(full.costs).toMatchObject({ quoteNetTotal: '20000.00' });
    expect(full.materials[0]).toMatchObject({ unitCost: '3000.00' });

    // Ekipten çıkarılan teknisyen tekrar göremez.
    await plan(w.id, s.t1.id, []);
    expect((await s.t2.client.get(`/work-orders/${w.id}`)).status).toBe(404);
  });

  it('K2: aday carinin teklifinden iş emri açılmaz; müşteriye dönüştürülünce açılır. Teklifsiz iş emri gerekçe ister', async () => {
    const s = await setup();
    const p = (await owner.post('/customers', { name: 'Aday Apartman', status: 'PROSPECT', phone: '0532 555 00 11' })).body;
    const pb = (await owner.post('/buildings', { customerId: p.id, name: 'Aday Blok' })).body;
    const q = await approve({ type: 'INSTALLATION', customerId: p.id, buildingId: pb.id, lines: [{ name: 'Montaj', unitPrice: '500000' }] });
    expect((await owner.post(`/work-orders/from-quote/${q.id}`, {})).body.code).toBe('CUSTOMER_IS_PROSPECT');
    expect((await owner.get(`/quotes/${q.id}`)).body.status).toBe('APPROVED');
    expect((await owner.post(`/customers/${p.id}/convert`)).status).toBe(201);
    const w = await owner.post(`/work-orders/from-quote/${q.id}`, { driveType: 'TRACTION_MR' });
    expect(w.status).toBe(201);
    expect(w.body.number).toBe(`MNT-${YEAR}-0001`);

    // Tamir teklifinden iş emri açılmaz.
    const r = await approve({ type: 'REPAIR', customerId: s.c.id, buildingId: s.b.id, lines: [{ name: 'Tamir', unitPrice: '100' }] });
    expect((await owner.post(`/work-orders/from-quote/${r.id}`, {})).body.code).toBe('QUOTE_NOT_WORK_ORDER_TYPE');

    // Teklifsiz: yalnızca workorder.manage + gerekçe.
    const body = { type: 'REVISION', customerId: s.c.id, buildingId: s.b.id, elevatorIds: [s.e.id], title: 'Garanti işi', reason: 'Garanti kapsamında kapı değişimi' };
    expect((await s.t1.client.post('/work-orders', body)).status).toBe(403);
    expect((await owner.post('/work-orders', { ...body, reason: '' })).status).toBe(422);
    expect((await owner.post('/work-orders', { ...body, elevatorIds: [] })).status).toBe(422);
    const free = await owner.post('/work-orders', body);
    expect(free.status).toBe(201);
    expect(free.body).toMatchObject({ number: `RVZ-${YEAR}-0001`, quote: null, reason: 'Garanti kapsamında kapı değişimi' });
  });
});

describe('Montaj: asansör yaşam döngüsü, son muayene, teslim', () => {
  it('K3, K11, K14: montajda asansör "Montajda" açılır, bakım listesine girmez; "Uygun değil" madde tamamlamayı durdurur; teslimde aktif olur', async () => {
    const s = await setup();
    const q = await approve({ type: 'INSTALLATION', customerId: s.c.id, buildingId: s.b.id, title: 'C Blok asansörü', lines: [{ name: 'Montaj', unitPrice: '750000' }], customerTasks: [{ templateId: 'mt-1' }] });
    // 24.12.2026: onayla birlikte açılır; asansörün adı teklifin konusundan gelir, tahrik tipi son muayeneden önce sorulur.
    const res = await workOrderOf(owner, q.id);
    expect(res.status).toBe(200);
    const w = res.body;
    expect(w.steps).toHaveLength(DEFAULT_WORK_ORDER_SETTINGS.stepTemplates.INSTALLATION.length);
    expect(w.createdElevatorId).toBeTruthy();
    const el = (await owner.get(`/elevators/${w.createdElevatorId}`)).body;
    expect(el).toMatchObject({ name: 'C Blok asansörü', lifecycle: 'INSTALLING', driveType: null });
    expect(el.code).toMatch(/^[A-Z0-9-]+$/);

    // K3: bu ayın bakım listesine girmez; bakım başlatılamaz; sözleşmeye eklenemez.
    const list = await owner.get(`/maintenance?period=${periodOf(new Date())}`);
    expect(list.body.items.map((m: { elevator: { id: string } }) => m.elevator.id)).toEqual([s.e.id]);
    const staff = await portalUser('BUILDING', s.b.id, 'building_staff', '0532 700 00 09');
    const home = (await staff.get('/portal/home')).body;
    const portalEl = home.buildings[0].elevators.find((x: { id: string }) => x.id === w.createdElevatorId);
    expect(portalEl).toMatchObject({ workStatus: 'INSTALLING' });
    expect((await staff.get('/portal/work-orders')).status).toBe(403);

    await plan(w.id, s.t1.id);
    // QR etiketi henüz yok: konumla varış yeterli.
    const arr = await s.t1.client.post(`/work-orders/${w.id}/arrive`, { clientId: uuid(), method: 'LOCATION', location: HERE });
    expect(arr.status).toBe(201);
    expect(arr.body).toMatchObject({ ok: true, locationStatus: 'VERIFIED' });

    await finishSteps(s.t1.client, w.id);
    expect((await s.t1.client.post(`/work-orders/${w.id}/complete`)).body.code).toBe('WORK_ORDER_INSPECTION_REQUIRED');

    const ins = await s.t1.client.post(`/work-orders/${w.id}/inspection/start`, { driveType: 'HYDRAULIC' });
    expect(ins.status).toBe(201);
    const items = ins.body.inspection.items as { id: string; section: string; unit: string | null }[];
    expect(items).toHaveLength(DEFAULT_WORK_ORDER_SETTINGS.inspectionTemplates.common.length + DEFAULT_WORK_ORDER_SETTINGS.inspectionTemplates.HYDRAULIC.length);
    expect(new Set(items.map((i) => i.section))).toEqual(new Set(['common', 'HYDRAULIC']));
    const answers = Object.fromEntries(items.map((i, n) => [i.id, { result: n === 0 ? 'NOT_OK' : 'OK', value: i.unit ? '0.5' : '' }]));
    const half = Object.fromEntries(Object.entries(answers).slice(0, 3));
    // mobil-06: çekimsiz gönderilen cevap aynı clientId ile iki kez gelirse tek kayıt; saha paketi formu ve müşteri işlerini
    // yalnız ekipteki teknisyene, fiyatsız ve "kim cevapladı" bilgisi olmadan taşır.
    const answerId = uuid();
    for (let i = 0; i < 2; i++) expect((await s.t1.client.put(`/work-orders/${w.id}/inspection`, { clientId: answerId, answers: half })).status).toBe(200);
    expect(await sql(`SELECT 1 FROM work_order_entry WHERE client_id = $1`, [answerId])).toHaveLength(1);
    const pack = (await s.t1.client.get('/field/sync')).body;
    const mine = pack.workOrders.find((x: { id: string }) => x.id === w.id);
    expect(mine).toMatchObject({ inspectionRequired: true, inspection: { driveType: 'HYDRAULIC', elevatorId: w.createdElevatorId } });
    expect(mine.inspection.items).toHaveLength(items.length);
    expect(mine.inspection.items[0]).toEqual({ ...items[0], result: 'NOT_OK', value: items[0]!.unit ? '0.5' : '' });
    expect(Object.keys(mine.customerTasks[0] ?? { id: 1, title: 1, status: 1 }).sort()).toEqual(['id', 'status', 'title']);
    expect(findForbiddenKey(pack)).toBeNull();
    expect((await s.t2.client.get('/field/sync')).body.workOrders).toEqual([]);
    expect((await s.t1.client.post(`/work-orders/${w.id}/complete`)).body.code).toBe('WORK_ORDER_INSPECTION_INCOMPLETE');
    await s.t1.client.put(`/work-orders/${w.id}/inspection`, { answers });
    // K11: "Uygun değil" madde varken tamamlanamaz; teknisyen onaylayamaz, ofis gerekçeyle onaylar.
    const blocked = await s.t1.client.post(`/work-orders/${w.id}/complete`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('WORK_ORDER_INSPECTION_NOT_OK');
    expect((await s.t1.client.post(`/work-orders/${w.id}/inspection/override`, { reason: 'Kabul ediyorum' })).status).toBe(403);
    expect((await owner.post(`/work-orders/${w.id}/inspection/override`, { reason: 'Kuyu aydınlatması müşteri işi, bilgisi var' })).status).toBe(201);
    const ov = await sql(`SELECT after FROM audit_log WHERE entity_id = $1 AND action = 'workorder.inspection_override'`, [w.id]);
    expect(ov).toHaveLength(1);

    // Onaylanmış kuruluş sonucu (isteğe bağlı) + belge fotoğrafı.
    const nb = await multipart(s.t1.client, `/work-orders/${w.id}/inspection/notified-body`, { date: TODAY, bodyName: 'Örnek Muayene A.Ş.', result: 'GREEN' }, { field: 'document', count: 1 });
    expect(nb.status).toBe(201);
    expect(nb.body.inspection.notifiedBody).toMatchObject({ bodyName: 'Örnek Muayene A.Ş.', result: 'GREEN' });

    const done = await s.t1.client.post(`/work-orders/${w.id}/complete`);
    expect(done.status).toBe(201);
    expect(done.body.status).toBe('COMPLETED');

    // Teslim (imzalı): yönetici bilgilendirildi zorunlu.
    expect((await multipart(s.t1.client, `/work-orders/${w.id}/deliver`, { receiverName: 'Ceren Yılmaz', managerInformed: false }, { field: 'signature', count: 1 })).status).toBe(422);
    const del = await multipart(s.t1.client, `/work-orders/${w.id}/deliver`, { receiverName: 'Ceren Yılmaz', managerInformed: true }, { field: 'signature', count: 1 });
    expect(del.status).toBe(201);
    const warranty = IN_TWO_YEARS;
    // Aşama 10: teslimde kalan tutar cariye borç yazılır, borç durumu "DONE" olur.
    expect(del.body).toMatchObject({ status: 'DELIVERED', smsSent: true, billingStatus: 'DONE', delivery: { receiverName: 'Ceren Yılmaz', signed: true, warrantyUntil: warranty } });

    // K14: asansör aktif, garanti teslim + 2 yıl; bu ayın değil bir sonraki ayın bakım listesine girer.
    expect((await owner.get(`/elevators/${w.createdElevatorId}`)).body).toMatchObject({ lifecycle: 'ACTIVE', warrantyUntil: warranty });
    expect((await owner.get(`/maintenance?period=${periodOf(new Date())}`)).body.items.map((m: { elevator: { id: string } }) => m.elevator.id)).toEqual([s.e.id]);
    const nextPeriod = NEXT_PERIOD;
    await app.get(MaintenanceService).ensurePeriod(tenantId, nextPeriod);
    expect(await sql(`SELECT 1 FROM maintenance WHERE elevator_id = $1 AND period = $2`, [w.createdElevatorId, `${nextPeriod}-01`])).toHaveLength(1);
    // Ofiste fiyatı boş bakım teklifi taslağı (gönderilmez).
    const mq = (await owner.get(`/quotes/${del.body.maintenanceQuoteId}`)).body;
    expect(mq).toMatchObject({ type: 'MAINTENANCE', status: 'DRAFT', customer: { id: s.c.id } });
    expect(mq.lines.map((l: { unitPrice: string; elevator: { id: string } | null }) => [l.unitPrice, l.elevator?.id])).toEqual([['0.00', w.createdElevatorId]]);
    expect((await outbox()).filter((m) => m.phone === '+905329998877' && m.text.includes(w.number))).toHaveLength(1);
    expect((await staff.get('/portal/home')).body.buildings[0].elevators.find((x: { id: string }) => x.id === w.createdElevatorId).workStatus).toBeNull();
  });

  it('K12: tahrik tipi makine dairesiz ise ortak + dairesiz maddeler gelir; boşsa önce seçilmesi istenir', async () => {
    const s = await setup();
    const mrl = (await owner.post('/elevators', { buildingId: s.b.id, name: 'MRL', driveType: 'TRACTION_MRL' })).body;
    const body = { type: 'REVISION', customerId: s.c.id, buildingId: s.b.id, title: 'Revizyon', reason: 'Yıllık denetim sonrası' };
    const w1 = (await owner.post('/work-orders', { ...body, elevatorIds: [mrl.id] })).body;
    await plan(w1.id, s.t1.id);
    const i1 = await s.t1.client.post(`/work-orders/${w1.id}/inspection/start`, {});
    const t = DEFAULT_WORK_ORDER_SETTINGS.inspectionTemplates;
    expect(i1.body.inspection.items.map((i: { id: string }) => i.id)).toEqual([...t.common, ...t.TRACTION_MRL].map((i) => i.id));
    expect(i1.body.inspection).toMatchObject({ driveType: 'TRACTION_MRL', summary: { total: t.common.length + t.TRACTION_MRL.length, unanswered: t.common.length + t.TRACTION_MRL.length } });

    const w2 = (await owner.post('/work-orders', { ...body, elevatorIds: [s.e.id] })).body;
    await plan(w2.id, s.t1.id);
    expect((await s.t1.client.post(`/work-orders/${w2.id}/inspection/start`, {})).body.code).toBe('DRIVE_TYPE_REQUIRED');
    const i2 = await s.t1.client.post(`/work-orders/${w2.id}/inspection/start`, { driveType: 'TRACTION_MR' });
    expect(i2.body.inspection.items).toHaveLength(t.common.length + t.TRACTION_MR.length);
    expect((await owner.get(`/elevators/${s.e.id}`)).body.driveType).toBe('TRACTION_MR');
    // Revizyonda QR zorunlu: konumla varış reddedilir; başka asansörün kodu reddedilir.
    expect((await s.t1.client.post(`/work-orders/${w2.id}/arrive`, { clientId: uuid(), method: 'LOCATION', location: HERE })).body.code).toBe('QR_REQUIRED');
    expect((await s.t1.client.post(`/work-orders/${w2.id}/arrive`, { clientId: uuid(), method: 'QR', code: mrl.code, location: HERE })).body.code).toBe('WORK_ORDER_ELEVATOR_MISMATCH');
    expect((await s.t1.client.post(`/work-orders/${w2.id}/arrive`, { clientId: uuid(), method: 'QR', code: s.e.code, location: HERE })).status).toBe(201);
  });
});

describe('Saha: çevrimdışı kuyruk, fotoğraf, durum', () => {
  it('K5: aynı istemci kimliğiyle tekrar gelen adım işareti ikinci kez yazılmaz; ilk işaret işi "Devam ediyor" yapar', async () => {
    const s = await setup();
    const q = await revisionQuote(s, { en81Items: [] });
    const w = (await workOrderOf(owner, q.id)).body;
    await plan(w.id, s.t1.id, [s.t2.id]);
    const ids = [uuid(), uuid(), uuid()];
    // Çevrimdışı işaretin zamanı (iş emri açılışından sonra, gönderimden önce) korunur.
    await new Promise((r) => setTimeout(r, 2000));
    const at = new Date(Date.now() - 1000).toISOString();
    for (const [i, clientId] of ids.entries()) {
      const r = await mark(s.t2.client, w.id, w.steps[i].id, { clientId, occurredAt: at, note: 'Makine dairesinde çekim yok' }, 2);
      expect(r.status).toBe(201);
      expect(r.body).toMatchObject({ ok: true, duplicate: false, step: { status: 'DONE' } });
    }
    // Çekim gelince kuyruk tekrar gönderdi: aynı kayıtlar yeniden yazılmaz.
    for (const [i, clientId] of ids.entries()) {
      const r = await mark(s.t2.client, w.id, w.steps[i].id, { clientId, occurredAt: at }, 2);
      expect(r.body).toMatchObject({ ok: true, duplicate: true });
    }
    const after = (await s.t2.client.get(`/work-orders/${w.id}`)).body;
    expect(after.status).toBe('IN_PROGRESS');
    expect(after.startedAt).toBe(at);
    expect(after.steps.slice(0, 3).map((x: { photoFileIds: string[] }) => x.photoFileIds.length)).toEqual([2, 2, 2]);
    expect(after.entries.filter((e: { kind: string }) => e.kind === 'STEP')).toHaveLength(3);
    expect(after.stepCounts).toMatchObject({ done: 3 });
    // Fotoğraf dosyası ekip üyesine açılır, ekipte olmayana açılmaz.
    const photo = after.steps[0].photoFileIds[0];
    expect((await s.t2.client.get(`/work-orders/${w.id}/files/${photo}`)).status).toBe(200);
    const t3 = await createStaff(app, owner, 'Teknisyen', '0533 333 33 33');
    expect((await t3.client.get(`/work-orders/${w.id}/files/${photo}`)).status).toBe(404);
    expect((await mark(t3.client, w.id, w.steps[4].id, {})).status).toBe(404);

    // Adım başına en fazla 5 fotoğraf; "Gerek yok" gerekçe ister.
    const tooMany = await mark(s.t2.client, w.id, w.steps[0].id, {}, 4);
    expect(tooMany.body).toMatchObject({ code: 'TOO_MANY_PHOTOS', meta: { max: 5 } });
    expect((await mark(s.t2.client, w.id, w.steps[3].id, { status: 'NOT_NEEDED' })).status).toBe(422);
    expect((await mark(s.t2.client, w.id, w.steps[3].id, { status: 'NOT_NEEDED', reason: 'Bu asansörde yok' })).body.step).toMatchObject({ status: 'NOT_NEEDED', reason: 'Bu asansörde yok' });
    // Başka iş emrinde kullanılmış istemci kimliği reddedilir.
    const w2 = (await owner.post('/work-orders', { type: 'REVISION', customerId: s.c.id, buildingId: s.b.id, elevatorIds: [s.e.id], title: 'İkinci', reason: 'Garanti işi' })).body;
    await plan(w2.id, s.t2.id);
    expect((await mark(s.t2.client, w2.id, w2.steps[0].id, { clientId: ids[0] })).body.code).toBe('DUPLICATE_CLIENT_ID');

    // Zorunlu adım bitmeden tamamlanamaz; yardımcı tamamlayamaz.
    expect((await s.t2.client.post(`/work-orders/${w.id}/complete`)).status).toBe(403);
    const pending = await s.t1.client.post(`/work-orders/${w.id}/complete`);
    expect(pending.body.code).toBe('WORK_ORDER_STEPS_PENDING');
    // Revizyonda son muayene isteğe bağlı: adımlar bitince tamamlanır.
    await finishSteps(s.t1.client, w.id);
    expect((await s.t1.client.post(`/work-orders/${w.id}/complete`)).body.status).toBe('COMPLETED');
    expect((await mark(s.t1.client, w.id, w.steps[0].id, {})).body.code).toBe('WORK_ORDER_COMPLETED');
  });
});

describe('Malzeme: ihtiyaç listesi, sevk, iade, araçtan kullanım, ek iş', () => {
  it('K6, K7: teklifte 2, merkezde 1 → eksik 1 ve ofise bildirim; sevk + iade sonrası merkez bakiye eski hale döner, hareketler iş emrine bağlı', async () => {
    const s = await setup();
    const central = ((await owner.get('/depots')).body as { id: string; isDefault: boolean }[]).find((d) => d.isDefault)!.id;
    expect((await owner.post('/stock/movements', { type: 'IN', targetDepotId: central, supplier: 'Tedarikçi', documentNo: 'F-1', lines: [{ materialId: s.motor.id, quantity: 1, unitCost: 3000 }] })).status).toBe(201);
    const q = await revisionQuote(s, { en81Items: [] });
    const w = (await workOrderOf(owner, q.id)).body;
    expect(w.materials[0]).toMatchObject({ quoted: 2, centralAvailable: 1, toDispatch: 2, missing: 1 });
    expect(w.materialMissing).toBe(true);

    await plan(w.id, s.t1.id);
    const warn = await notes(owner, 'workorder.material_missing');
    expect(warn).toHaveLength(1);
    expect(warn[0]).toMatchObject({ title: 'notifications.workorder.material_missing', data: { number: w.number, material: 'Kapı motoru' } });
    await plan(w.id, s.t1.id, [s.t2.id]);
    expect(await notes(owner, 'workorder.material_missing')).toHaveLength(1);
    expect((await app.get(WorkOrderService).scan()).materialMissing).toBe(0);

    // Sevk yalnızca ofis (workorder.manage); teknisyen yapamaz.
    const line = { lines: [{ materialId: s.motor.id, quantity: '1' }] };
    expect((await s.t1.client.post(`/work-orders/${w.id}/dispatch`, line)).status).toBe(403);
    // Eksi stok kapalı: merkezdekinden fazlası sevk edilemez.
    expect((await owner.post(`/work-orders/${w.id}/dispatch`, { lines: [{ materialId: s.motor.id, quantity: '2' }] })).body.code).toBe('INSUFFICIENT_STOCK');
    const sent = await owner.post(`/work-orders/${w.id}/dispatch`, line);
    expect(sent.status).toBe(201);
    expect(sent.body.materials[0]).toMatchObject({ dispatched: 1, onSite: 1, centralAvailable: 0, toDispatch: 1, missing: 1 });
    expect((await owner.post(`/work-orders/${w.id}/return`, { lines: [{ materialId: s.motor.id, quantity: '2' }] })).body.code).toBe('WORK_ORDER_RETURN_EXCEEDS');
    const back = await owner.post(`/work-orders/${w.id}/return`, line);
    expect(back.status).toBe(201);
    expect(back.body.materials[0]).toMatchObject({ dispatched: 1, returned: 1, onSite: 0, used: 0, centralAvailable: 1 });

    const mv = (await owner.get(`/stock/movements?materialId=${s.motor.id}`)).body.items as { type: string; ref: { type: string; workOrderId?: string; number: string } | null }[];
    const woMoves = mv.filter((m) => m.ref?.workOrderId === w.id);
    expect(woMoves.map((m) => [m.type, m.ref!.type, m.ref!.number]).sort()).toEqual([
      ['IN', 'WORK_ORDER_RETURN', w.number],
      ['OUT', 'WORK_ORDER_DISPATCH', w.number],
    ]);
    // Hareketler silinemez.
    await expect(sql(`DELETE FROM stock_movement WHERE ref_type = 'WORK_ORDER_DISPATCH'`)).rejects.toThrow();
    expect((await owner.get(`/work-orders/${w.id}`)).body.entries.map((e: { kind: string }) => e.kind)).toEqual(expect.arrayContaining(['DISPATCH', 'RETURN']));

    // urun-15: depo görevlisi iş emrini görür, sevk ve iade eder; planlayamaz, iptal edemez, maliyeti görmez.
    const depocu = await createStaff(app, owner, 'Depo / Satın alma', '0533 777 77 01');
    expect((await depocu.client.get('/work-orders')).status).toBe(200);
    const seen = await depocu.client.get(`/work-orders/${w.id}`);
    expect(seen.status).toBe(200);
    expect(seen.body.permissions).toMatchObject({ manage: false, dispatch: true, field: false, deliver: false });
    const dSent = await depocu.client.post(`/work-orders/${w.id}/dispatch`, line);
    expect(dSent.status).toBe(201);
    expect(dSent.body.materials[0]).toMatchObject({ dispatched: 2, onSite: 1 });
    expect((await depocu.client.post(`/work-orders/${w.id}/return`, line)).status).toBe(201);
    expect((await depocu.client.post(`/work-orders/${w.id}/cancel`, { reason: 'deneme' })).status).toBe(403);
    expect((await depocu.client.put(`/work-orders/${w.id}/plan`, {})).status).toBe(403);
    expect((await depocu.client.post('/work-orders', {})).status).toBe(403);
    // Yalnız sevk izni olup iş emrini görme izni olmayan kişi sevk edemez (teknisyen: ekipte olsa da 403).
    expect((await s.t1.client.post(`/work-orders/${w.id}/return`, line)).status).toBe(403);

    // Listede de "Malzeme eksik" görünür (ayrıntıyla aynı hesap); ofis ve ekipteki teknisyen için.
    const inList = async (c: Client) => ((await c.get('/work-orders?view=all')).body.items as { id: string; materialMissing: boolean }[]).find((i) => i.id === w.id)?.materialMissing;
    expect(await inList(owner)).toBe(true);
    expect(await inList(s.t1.client)).toBe(true);
    expect((await owner.post('/stock/movements', { type: 'IN', targetDepotId: central, supplier: 'Tedarikçi', documentNo: 'F-2', lines: [{ materialId: s.motor.id, quantity: 1, unitCost: 3000 }] })).status).toBe(201);
    expect(await inList(owner)).toBe(false);
    expect((await owner.get(`/work-orders/${w.id}`)).body.materialMissing).toBe(false);
  });

  it('K8: araç stoğunda olmayan sarf malzeme reddedilmez, stok eksiye düşer ve ofise uyarı gider; teklif dışı işaretlenir', async () => {
    const s = await setup();
    const sarf = (await owner.post('/materials', { name: 'Kablo bağı', unit: 'PIECE', purchasePrice: 2 })).body;
    const v = (await owner.post('/depots', { type: 'VEHICLE', name: '16 ABC 123 Araç', userId: s.t1.id, plate: '16 ABC 123' })).body;
    const q = await revisionQuote(s, { en81Items: [] });
    const w = (await workOrderOf(owner, q.id)).body;
    await plan(w.id, s.t1.id);
    const clientId = uuid();
    const body = { clientId, parts: [{ materialId: sarf.id, name: 'Kablo bağı', quantity: 30 }, { name: 'Kayıtsız vida', quantity: 4 }] };
    const r = await s.t1.client.post(`/work-orders/${w.id}/usage`, body);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ ok: true, duplicate: false, parts: [{ materialId: sarf.id, outOfQuote: true }, { materialId: null, outOfQuote: true }] });
    expect((await s.t1.client.post(`/work-orders/${w.id}/usage`, body)).body.duplicate).toBe(true);
    const bal = (await owner.get(`/materials/${sarf.id}`)).body.balances.find((b: { depot: { id: string } }) => b.depot.id === v.id);
    expect(bal.quantity).toBe(-30);
    expect(await notes(owner, 'stock.negative')).toHaveLength(1);
    const tech = (await s.t1.client.get(`/work-orders/${w.id}`)).body;
    expect(tech.materials.find((m: { material: { id: string } }) => m.material.id === sarf.id)).toMatchObject({ vehicleUsed: 30, used: 30, outOfQuote: true });
    expect(hasKey(tech, COST_KEYS)).toBeNull();
    expect((await owner.get(`/work-orders/${w.id}`)).body.costs).toMatchObject({ outOfQuoteMaterialCost: '60.00' });
  });

  it('K9: "ek iş gerekiyor" ofise bildirilir; ek teklif iş emrine bağlı açılır, onaylanana kadar kalemleri işe eklenmez', async () => {
    const s = await setup();
    const valve = (await owner.post('/materials', { name: 'Paraşüt fren', unit: 'PIECE', salePrice: 9000, vatRate: 20, purchasePrice: 6000 })).body;
    const q = await revisionQuote(s, { en81Items: [] });
    const w = (await workOrderOf(owner, q.id)).body;
    await plan(w.id, s.t1.id);
    const ex = await multipart(s.t1.client, `/work-orders/${w.id}/extra-work`, { clientId: uuid(), text: 'Paraşüt fren aşınmış, değişmeli' }, { field: 'photos', count: 2 });
    expect(ex.status).toBe(201);
    const n = await notes(owner, 'workorder.extra_work');
    expect(n).toHaveLength(1);
    expect(n[0].data).toMatchObject({ number: w.number, text: 'Paraşüt fren aşınmış, değişmeli' });

    expect((await s.t1.client.post(`/work-orders/${w.id}/extra-quote`, { entryId: ex.body.entryId })).status).toBe(403);
    const eq = await owner.post(`/work-orders/${w.id}/extra-quote`, { entryId: ex.body.entryId });
    expect(eq.status).toBe(201);
    const draft = (await owner.get(`/quotes/${eq.body.quoteId}`)).body;
    expect(draft).toMatchObject({ type: 'REPAIR', status: 'DRAFT', workOrder: { id: w.id, number: w.number } });
    expect((await owner.patch(`/quotes/${draft.id}`, { version: draft.version, lines: [{ materialId: valve.id, quantity: 1 }] })).status).toBe(200);
    await owner.post(`/quotes/${draft.id}/send`);
    // Onaylanmadan kalemler işe eklenmez.
    expect((await owner.get(`/work-orders/${w.id}`)).body.materials.map((m: { material: { id: string } }) => m.material.id)).toEqual([s.motor.id]);
    expect((await owner.post(`/work-orders/from-quote/${draft.id}`, {})).body.code).toBe('QUOTE_IS_EXTRA');
    await owner.post(`/quotes/${draft.id}/decision`, { decision: 'APPROVED', channel: 'PHONE', byName: 'Mehmet Yılmaz', byRole: 'BUILDING_MANAGER' });
    const after = (await owner.get(`/work-orders/${w.id}`)).body;
    expect(after.materials.find((m: { material: { id: string } }) => m.material.id === valve.id)).toMatchObject({ quoted: 1, outOfQuote: false });
    expect(after.extraQuotes).toMatchObject([{ id: draft.id, status: 'CONVERTED' }]);
    expect((await owner.get('/quotes?view=work_order_pending')).body.items).toHaveLength(0);
  });
});

describe('Beklemede, teslim, portal, değişmezlik', () => {
  it('K10: "Müşteri bekleniyor"da carinin SMS ayarı açıksa yöneticiye bekleyen işler SMS ile gider; kapalıysa gitmez', async () => {
    const s = await setup();
    const q = await revisionQuote(s, { en81Items: [], customerTasks: [{ templateId: 'mt-1' }, { title: 'Kuyu boyası' }] });
    const w = (await workOrderOf(owner, q.id)).body;
    await plan(w.id, s.t1.id, [s.t2.id]);
    // Görev tamamlanınca listeden düşer.
    const task2 = w.customerTasks[1].id;
    expect((await s.t1.client.post(`/work-orders/${w.id}/customer-tasks/${task2}/mark`, { status: 'DONE' })).status).toBe(201);
    expect((await owner.post(`/work-orders/${w.id}/hold`, { reason: 'OTHER' })).status).toBe(422);
    expect((await s.t2.client.post(`/work-orders/${w.id}/hold`, { reason: 'CUSTOMER' })).status).toBe(403);
    const h = await owner.post(`/work-orders/${w.id}/hold`, { reason: 'CUSTOMER' });
    expect(h.status).toBe(201);
    expect(h.body).toMatchObject({ status: 'ON_HOLD', holdReason: 'CUSTOMER', smsSent: true });
    const msg = (await outbox()).filter((m) => m.phone === '+905329998877' && m.text.includes(w.number));
    expect(msg).toHaveLength(1);
    expect(msg[0]!.text).toContain(DEFAULT_WORK_ORDER_SETTINGS.customerTaskTemplates[0]!.title);
    expect(msg[0]!.text).not.toContain('Kuyu boyası');
    expect(msg[0]!.text).not.toMatch(/TL|₺|\d+\.\d{2}/);
    expect((await owner.get('/work-orders?holdReason=CUSTOMER')).body.items).toHaveLength(1);
    expect((await owner.post(`/work-orders/${w.id}/resume`)).body.status).toBe('PLANNED');
    expect((await owner.post(`/work-orders/${w.id}/resume`)).body.code).toBe('WORK_ORDER_NOT_ON_HOLD');

    const cust = (await owner.get(`/customers/${s.c.id}`)).body;
    await owner.patch(`/customers/${s.c.id}`, { version: cust.version, smsEnabled: false });
    const h2 = await s.t1.client.post(`/work-orders/${w.id}/hold`, { reason: 'CUSTOMER' });
    expect(h2.body).toMatchObject({ status: 'ON_HOLD', smsSent: false });
    expect((await outbox()).filter((m) => m.phone === '+905329998877' && m.text.includes(w.number))).toHaveLength(1);
    const audit = await sql(`SELECT action FROM audit_log WHERE entity_id = $1`, [w.id]);
    expect(audit.filter((a) => a.action === 'workorder.hold')).toHaveLength(2);
  });

  it('K13, K15, K16, K17: imzasız teslim, portal görünümü, tutanak PDF, teslimden sonra değişiklik reddi ve firma yalıtımı', async () => {
    const s = await setup();
    const central = ((await owner.get('/depots')).body as { id: string; isDefault: boolean }[]).find((d) => d.isDefault)!.id;
    await owner.post('/stock/movements', { type: 'IN', targetDepotId: central, supplier: 'T', documentNo: 'F-1', lines: [{ materialId: s.motor.id, quantity: 5, unitCost: 3000 }] });
    const q = await revisionQuote(s);
    const w = (await workOrderOf(owner, q.id)).body;
    await plan(w.id, s.t1.id);
    await owner.post(`/work-orders/${w.id}/dispatch`, { lines: [{ materialId: s.motor.id, quantity: '2' }] });
    expect((await s.t1.client.post(`/work-orders/${w.id}/notes`, { text: 'GİZLİ İÇ NOT: müşteri ödemede zorluyor' })).status).toBe(201);
    expect((await s.t1.client.post(`/work-orders/${w.id}/addenda`, { text: 'Erken düzeltme' })).body.code).toBe('WORK_ORDER_NOT_DELIVERED');
    await mark(s.t1.client, w.id, w.steps[0].id, { note: 'GİZLİ ADIM NOTU' });

    // Revizyon sürerken görevli "Revizyonda" görür; iş emri ayrıntısına erişemez.
    const staff = await portalUser('BUILDING', s.b.id, 'building_staff', '0532 700 00 09');
    expect((await staff.get('/portal/home')).body.buildings[0].elevators[0]).toMatchObject({ id: s.e.id, workStatus: 'REVISION' });
    expect((await staff.get(`/portal/work-orders/${w.id}`)).status).toBe(403);

    await finishSteps(s.t1.client, w.id);
    await s.t1.client.post(`/work-orders/${w.id}/complete`);
    // İmzasız teslim gerekçe ister.
    expect((await multipart(s.t1.client, `/work-orders/${w.id}/deliver`, { receiverName: 'Ceren', managerInformed: true })).status).toBe(422);
    const del = await multipart(s.t1.client, `/work-orders/${w.id}/deliver`, { receiverName: 'Ceren Yılmaz', managerInformed: true, signatureMissingReason: 'Binada imza verecek kimse yok' });
    expect(del.status).toBe(201);
    expect(del.body).toMatchObject({ status: 'DELIVERED', smsSent: true, delivery: { signed: false, signatureMissingReason: 'Binada imza verecek kimse yok' } });
    const msg = (await outbox()).filter((m) => m.phone === '+905329998877' && m.text.includes(w.number));
    expect(msg).toHaveLength(1);
    expect(msg[0]!.text).toContain('/f/');
    expect(msg[0]!.text).toContain(`/portal/work-orders/${w.id}`);
    expect((await owner.get(`/elevators/${s.e.id}`)).body).toMatchObject({ lastRevisionAt: TODAY, lastRevisionWorkOrderId: w.id, lifecycle: 'ACTIVE' });
    expect((await staff.get('/portal/home')).body.buildings[0].elevators[0].workStatus).toBeNull();

    // K15: yönetici portalda durum, tarih, adım sayısı, beklenen işleri görür; fiyat/maliyet/malzeme/iç not yok.
    const manager = await portalUser('BUILDING', s.b.id, 'building_manager', '0532 700 00 01');
    const plist = await manager.get('/portal/work-orders');
    expect(plist.status).toBe(200);
    expect(plist.body.map((x: { id: string }) => x.id)).toEqual([w.id]);
    const pw = (await manager.get(`/portal/work-orders/${w.id}`)).body;
    expect(pw).toMatchObject({ number: w.number, status: 'DELIVERED', plannedStart: TODAY, steps: { done: w.steps.filter((x: { required: boolean }) => x.required).length, total: w.steps.length }, canAcknowledge: true, hasDeliveryPdf: true });
    expect(pw.pendingCustomerTasks).toHaveLength(1);
    expect(hasKey(pw, [...COST_KEYS, 'materials', 'entries', 'note', 'notes', 'members', 'quote', 'extraQuotes', 'publicToken'])).toBeNull();
    expect(JSON.stringify(plist.body) + JSON.stringify(pw)).not.toMatch(/GİZLİ|Kapı motoru/);
    // Başka binanın yöneticisi göremez.
    const otherB = (await owner.post('/buildings', { customerId: s.c.id, name: 'Z Blok' })).body;
    const otherManager = await portalUser('BUILDING', otherB.id, 'building_manager', '0532 700 00 02');
    expect((await otherManager.get(`/portal/work-orders/${w.id}`)).status).toBe(404);
    expect((await otherManager.get('/portal/work-orders')).body).toHaveLength(0);

    // K16: tutanak PDF'i (ofis, portal, SMS bağlantısı) fiyat, maliyet, malzeme ve iç not içermez.
    const pdf = await getPdf(manager, `/portal/work-orders/${w.id}/delivery-pdf`);
    expect(pdf.status).toBe(200);
    expect(paperOf(pdf.body as Buffer)).toBe('A4');
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    expect((await getPdf(otherManager, `/portal/work-orders/${w.id}/delivery-pdf`)).status).toBe(404);
    expect((await getPdf(owner, `/work-orders/${w.id}/delivery-pdf`)).status).toBe(200);
    const token = (await sql(`SELECT public_token FROM work_order WHERE id = $1`, [w.id]))[0].public_token as string;
    const pub = await getPdf(client(app), `/public/forms/${token}/pdf`);
    expect(pub.status).toBe(200);
    expect(pub.headers['content-type']).toBe('application/pdf');
    const data = await app.get(WorkOrderPdfService).data(tenantId, { id: w.id });
    expect(hasKey(data, [...COST_KEYS, 'materials', 'parts', 'note'])).toBeNull();
    expect(JSON.stringify(data)).not.toMatch(/GİZLİ|Kapı motoru|12000/);
    expect(data).toMatchObject({ number: w.number, type: 'REVISION', receiverName: 'Ceren Yılmaz', signatureMissingReason: 'Binada imza verecek kimse yok' });
    expect(data.customerTasks).toHaveLength(1);

    // K13: yönetici "Teslim aldım" der (bir kez yazılır).
    const ack = await manager.agent.post(`/api/v1/portal/work-orders/${w.id}/ack-delivery`).set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift', 'user-agent': 'TestTelefon/1.0' }).send({});
    expect(ack.status).toBe(201);
    expect(ack.body).toMatchObject({ canAcknowledge: false, delivery: { acknowledgedBy: { firstName: 'Portal' } } });
    const first = ack.body.delivery.acknowledgedAt;
    expect((await manager.post(`/portal/work-orders/${w.id}/ack-delivery`)).body.delivery.acknowledgedAt).toBe(first);
    expect((await owner.get(`/work-orders/${w.id}`)).body.delivery.ack).toMatchObject({ by: { firstName: 'Portal' } });

    // K17: teslimden sonra adım/malzeme/muayene değişmez; düzeltme yalnızca gerekçeli ek kayıtla.
    expect((await mark(s.t1.client, w.id, w.steps[1].id, { status: 'TODO' })).body.code).toBe('WORK_ORDER_DELIVERED');
    expect((await owner.post(`/work-orders/${w.id}/dispatch`, { lines: [{ materialId: s.motor.id, quantity: '1' }] })).body.code).toBe('WORK_ORDER_DELIVERED');
    expect((await owner.post(`/work-orders/${w.id}/return`, { lines: [{ materialId: s.motor.id, quantity: '1' }] })).body.code).toBe('WORK_ORDER_DELIVERED');
    expect((await s.t1.client.post(`/work-orders/${w.id}/usage`, { clientId: uuid(), parts: [{ name: 'Vida', quantity: 1 }] })).body.code).toBe('WORK_ORDER_DELIVERED');
    expect((await owner.post(`/work-orders/${w.id}/steps`, { title: 'Sonradan adım' })).body.code).toBe('WORK_ORDER_DELIVERED');
    expect((await owner.post(`/work-orders/${w.id}/cancel`, { reason: 'Vazgeçildi' })).body.code).toBe('WORK_ORDER_DELIVERED');
    expect((await s.t1.client.post(`/work-orders/${w.id}/notes`, { text: 'Not' })).body.code).toBe('WORK_ORDER_DELIVERED');
    const add = await s.t1.client.post(`/work-orders/${w.id}/addenda`, { text: 'Kapı motoru seri no yanlış yazılmış, doğrusu 123' });
    expect(add.status).toBe(201);
    expect((await owner.get(`/work-orders/${w.id}`)).body.entries[0]).toMatchObject({ kind: 'ADDENDUM' });
    // Veritabanı da reddeder (uygulama dışı yol).
    await expect(sql(`UPDATE work_order_step SET status = 'TODO' WHERE work_order_id = $1`, [w.id])).rejects.toThrow(/WORK_ORDER_DELIVERED/);
    await expect(sql(`UPDATE work_order_material SET dispatched_qty = 0 WHERE work_order_id = $1`, [w.id])).rejects.toThrow(/WORK_ORDER_DELIVERED/);
    await expect(sql(`UPDATE work_order SET title = 'x', receiver_name = 'y' WHERE id = $1`, [w.id])).rejects.toThrow(/WORK_ORDER_DELIVERED/);
    await expect(sql(`INSERT INTO work_order_entry (id, tenant_id, work_order_id, kind, text, created_by_id) SELECT gen_random_uuid(), tenant_id, id, 'NOTE', 'x', created_by_id FROM work_order WHERE id = $1`, [w.id])).rejects.toThrow(/WORK_ORDER_DELIVERED/);
    await expect(sql(`DELETE FROM work_order WHERE id = $1`, [w.id])).rejects.toThrow();
    // Borç işareti (Aşama 10) değişebilir.
    await sql(`UPDATE work_order SET billing_status = 'NONE', ack_at = ack_at WHERE id = $1`, [w.id]);

    // Firma yalıtımı: başka firma kaydı göremez, PDF'ini açamaz.
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get(`/work-orders/${w.id}`)).status).toBe(404);
    expect((await other.get('/work-orders')).body.items).toHaveLength(0);
    expect((await getPdf(other, `/work-orders/${w.id}/delivery-pdf`)).status).toBe(404);
    expect((await getPdf(client(app, 'baska'), `/public/forms/${token}/pdf`)).status).toBe(404);
  });

  it('iptal: montajla açılan asansör arşivlenir; iptal edilen işte işlem yapılamaz', async () => {
    const s = await setup();
    const q = await approve({ type: 'INSTALLATION', customerId: s.c.id, buildingId: s.b.id, lines: [{ name: 'Montaj', unitPrice: '1' }] });
    const w = (await workOrderOf(owner, q.id)).body;
    expect((await s.office.client.post(`/work-orders/${w.id}/cancel`, { reason: '' })).status).toBe(422);
    const c = await s.office.client.post(`/work-orders/${w.id}/cancel`, { reason: 'Müşteri vazgeçti' });
    expect(c.body).toMatchObject({ status: 'CANCELLED', cancelReason: 'Müşteri vazgeçti' });
    expect((await owner.get(`/elevators/${w.createdElevatorId}`)).body.archivedAt).toBeTruthy();
    expect((await owner.post(`/work-orders/${w.id}/steps`, { title: 'x' })).body.code).toBe('WORK_ORDER_CANCELLED');
    expect((await owner.get('/work-orders')).body.items).toHaveLength(0);
    expect((await owner.get('/work-orders?view=all')).body.items).toHaveLength(1);
  });

  it('denetim 24.12 (backend-saha-07): iptalde ekibe, ekipten çıkarılana bildirim gider; işlemi yapana ve ilgisize gitmez', async () => {
    const s = await setup();
    const q = await revisionQuote(s);
    const w = (await workOrderOf(owner, q.id)).body;
    await plan(w.id, s.t1.id, [s.t2.id]);
    // t2 ekipten çıkarıldı: yalnız ona "ekibinden çıkarıldınız".
    await plan(w.id, s.t1.id, []);
    const removed = await notes(s.t2.client, 'workorder.removed');
    expect(removed).toHaveLength(1);
    expect(removed[0]).toMatchObject({ title: 'notifications.workorder.removed', data: { number: w.number } });
    expect(await notes(s.t1.client, 'workorder.removed')).toHaveLength(0);
    // Rol değişimi (sorumlu ↔ yardımcı) çıkarma sayılmaz.
    await plan(w.id, s.t2.id, [s.t1.id]);
    expect(await notes(s.t1.client, 'workorder.removed')).toHaveLength(0);

    expect((await s.office.client.post(`/work-orders/${w.id}/cancel`, { reason: 'Müşteri vazgeçti' })).status).toBe(201);
    for (const t of [s.t1, s.t2]) {
      const n = await notes(t.client, 'workorder.cancelled');
      expect(n).toHaveLength(1);
      expect(n[0].data).toMatchObject({ workOrderId: w.id, number: w.number });
    }
    expect(await notes(s.office.client, 'workorder.cancelled')).toHaveLength(0);
    expect(await notes(owner, 'workorder.cancelled')).toHaveLength(0);
    // SMS yok: yalnız uygulama bildirimi.
    expect((await outbox()).filter((m) => m.phone === '+905331111111' && /iptal/i.test(m.text))).toHaveLength(0);
  });
});

describe('Tarama: hatırlatma ve uyarılar', () => {
  it('başlangıçtan 1 gün önce ekibe hatırlatma; planlanan bitiş geçince ofise uyarı; 3 gün dönüşmeyen onaylı teklif için hatırlatma (bir kez)', async () => {
    const s = await setup();
    const q = await revisionQuote(s, { en81Items: [] });
    const w = (await workOrderOf(owner, q.id)).body;
    await plan(w.id, s.t1.id, [], addDays(TODAY, 1), addDays(TODAY, 5));
    const svc = app.get(WorkOrderService);
    expect((await svc.scan()).startReminders).toBe(1);
    expect((await svc.scan()).startReminders).toBe(0);
    expect(await notes(s.t1.client, 'workorder.start_reminder')).toHaveLength(1);

    await sql(`UPDATE work_order SET planned_start = $2, planned_end = $3 WHERE id = $1`, [w.id, addDays(TODAY, -5), addDays(TODAY, -1)]);
    expect((await svc.scan()).overdue).toBe(1);
    expect((await svc.scan()).overdue).toBe(0);
    expect(await notes(owner, 'workorder.overdue')).toHaveLength(1);
    const list = (await owner.get('/work-orders?overdue=true')).body;
    expect(list.items).toMatchObject([{ id: w.id, overdue: true, daysOverdue: 1 }]);
    expect(list.counts.OVERDUE).toBe(1);
    // Sekme sayıları seçili iş türüne uyar (26.12.2026): başka türde bu iş emri sayılmaz.
    const other = w.type === 'REVISION' ? 'INSTALLATION' : 'REVISION';
    expect((await owner.get(`/work-orders?type=${w.type}`)).body.counts).toMatchObject({ OVERDUE: 1, [list.items[0].status]: 1 });
    expect((await owner.get(`/work-orders?type=${other}`)).body.counts).toEqual({ OVERDUE: 0 });

    // 24.12.2026: müşteri teklifi onayla iş emrine döner; hatırlatma yalnız açılamayan (ör. aday cari) teklif içindir.
    const p = (await owner.post('/customers', { name: 'Aday Site', status: 'PROSPECT', phone: '0532 555 00 12' })).body;
    const pb = (await owner.post('/buildings', { customerId: p.id, name: 'Aday Blok' })).body;
    const q2 = await approve({ type: 'INSTALLATION', customerId: p.id, buildingId: pb.id, lines: [{ name: 'Montaj', unitPrice: '1000' }] });
    expect((await owner.get(`/quotes/${q2.id}`)).body.status).toBe('APPROVED');
    expect((await svc.scan()).quoteReminders).toBe(0);
    // Karar zamanı tetikleyiciyle korunur (Ek istekler 1); zamanı geriye almak için test tetikleyiciyi geçici kapatır.
    await sql(`ALTER TABLE quote DISABLE TRIGGER quote_decision_immutable`);
    await sql(`UPDATE quote SET decided_at = now() - interval '4 days' WHERE id = $1`, [q2.id]);
    await sql(`ALTER TABLE quote ENABLE TRIGGER quote_decision_immutable`);
    expect((await svc.scan()).quoteReminders).toBe(1);
    expect((await svc.scan()).quoteReminders).toBe(0);
    expect(await notes(owner, 'workorder.quote_pending')).toHaveLength(1);
  });
});
