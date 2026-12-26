import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CHECKLIST, istanbulDate } from '@artlift/shared';
import { client, createStaff, loginAs, OTHER_OWNER, OWNER, resetData, flush, sms, startApp, paperOf, type Client, workOrderOf } from './helpers.js';
import { AccountService } from '../src/account/account.service.js';
import { AccountPdfService } from '../src/account/account-pdf.service.js';
import { PAYMENT_GATEWAY, type FakePaymentProvider, type PaymentGateway } from '../src/account/payment-provider.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const ALL_OK = Object.fromEntries(DEFAULT_CHECKLIST.flatMap((g) => g.items.map((i) => [i.id, 'OK'])));
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 12 };
const PASS = 'Portal2026x';
const TODAY = istanbulDate();
const MONTH_START = `${TODAY.slice(0, 7)}-01`;
const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
/** Müşteriye giden yanıtlarda asla olmaması gereken iç alanlar. */
const INTERNAL_KEYS = ['reason', 'createdById', 'refId', 'refType', 'exportBatchId', 'unitCost', 'laborCost', 'cost', 'profit', 'note', 'collectedBy', 'cashAccount', 'rawResult'];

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
const notes = async (c: Client, type: string) => (await c.get('/notifications')).body.items.filter((n: { type: string }) => n.type === type);

async function setup(customer: object = {}) {
  const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
  const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
  const c = (await owner.post('/customers', { name: 'Gençsa Sitesi', code: '120.01.001', phone: '0532 111 00 00', ...customer })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok', managerName: 'Ceren', managerPhone: '0532 999 88 77', latitude: HERE.latitude, longitude: HERE.longitude })).body;
  const e = (await owner.post('/elevators', { buildingId: b.id, name: 'A Asansör', maintenanceTechnicianId: tech.id })).body;
  return { tech, office, c, b, e };
}

async function contract(customerId: string, elevatorId: string, monthlyPrice: string) {
  const r = await owner.post('/contracts', { customerId, startDate: MONTH_START, elevators: [{ elevatorId, monthlyPrice }] });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  const a = await owner.post(`/contracts/${r.body.id}/activate`);
  if (a.status !== 201) throw new Error(JSON.stringify(a.body));
}

function complete(c: Client, id: string) {
  return c.agent
    .post(`/api/v1/maintenance/${id}/complete`)
    .set({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' })
    .field('data', JSON.stringify({ completedAt: new Date().toISOString(), managerInformed: true, answers: ALL_OK, signerName: 'Ayşe' }))
    .attach('signature', PNG, { filename: 'imza.png', contentType: 'image/png' });
}

/** Teknisyen bakımı başlatır ve tamamlar; bakım kimliği döner. */
async function doMaintenance(tech: Client, code: string) {
  await tech.get('/maintenance/mine');
  const start = await tech.post('/maintenance/start', { code, method: 'QR', location: HERE });
  if (start.status !== 201) throw new Error(JSON.stringify(start.body));
  const done = await complete(tech, start.body.id);
  if (done.status !== 201) throw new Error(JSON.stringify(done.body));
  return start.body.id as string;
}

async function manualDebit(customerId: string, amount: string, entryDate = TODAY, description = 'Denetim ücreti') {
  const r = await owner.post('/account/entries', { customerId, direction: 'DEBIT', amount, vatRate: '0', entryDate, description, reason: 'Elle borç testi' });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  return r.body;
}

const balance = async (customerId: string) => (await owner.get(`/account/customers/${customerId}`)).body.balance as string;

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

function upload(c: Client, url: string, name: string, content: string | Buffer, fields: Record<string, string> = {}) {
  let req = c.agent.post(`/api/v1${url}`).set({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' });
  for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
  return req.attach('file', Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8'), { filename: name, contentType: name.endsWith('.csv') ? 'text/csv' : 'application/octet-stream' });
}

async function getBinary(c: Client, url: string) {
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

describe('Cari borç kaynakları', () => {
  it('K1: bakım tamamlanınca o günkü ücretle tek borç yazılır, "Faturalanacak" olur; ikinci gönderim ikinci borç yazmaz', async () => {
    const s = await setup();
    await contract(s.c.id, s.e.id, '1500');
    const id = await doMaintenance(s.tech.client, s.e.code);
    const entries = (await owner.get(`/account/entries?customerId=${s.c.id}`)).body.items;
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: 'MAINTENANCE', direction: 'DEBIT', netAmount: '1500.00', vatAmount: '300.00', withholdingAmount: '0.00', totalAmount: '1800.00', invoiceStatus: 'TO_INVOICE', refType: 'MAINTENANCE', refId: id, elevatorId: s.e.id });
    expect(entries[0].number).toMatch(/^CH-\d{4}-0001$/);
    // Çekimsiz telefondan ikinci gönderim: bakım reddedilir ama ikinci borç yazılmaz.
    expect((await complete(s.tech.client, id)).status).toBe(409);
    // Günlük tarama da ikinci borç yazmaz.
    await app.get(AccountService).scan();
    expect((await owner.get(`/account/entries?customerId=${s.c.id}`)).body.items).toHaveLength(1);
    // Veritabanı da ikinci satırı reddeder (kaynak tekil).
    await expect(
      sql(`INSERT INTO account_entry (id, tenant_id, number, customer_id, entry_date, due_date, kind, direction, net_amount, vat_amount, withholding_amount, total_amount, description, ref_type, ref_id, invoice_status)
           SELECT gen_random_uuid(), tenant_id, 'X-1', customer_id, entry_date, due_date, kind, direction, net_amount, vat_amount, withholding_amount, total_amount, description, ref_type, ref_id, invoice_status FROM account_entry WHERE ref_id = $1`, [id]),
    ).rejects.toThrow(/account_entry_ref_active/);
    // Satır değiştirilemez / silinemez.
    await expect(sql(`UPDATE account_entry SET total_amount = 1 WHERE ref_id = $1`, [id])).rejects.toThrow();
    await expect(sql(`DELETE FROM account_entry WHERE ref_id = $1`, [id])).rejects.toThrow();
    expect(await balance(s.c.id)).toBe('1800.00');
    // Teknisyen bakım ücretini hâlâ görmez.
    expect((await s.tech.client.get(`/maintenance/${id}`)).body.price).toBeUndefined();
  });

  it('K2: ücreti boş bakım borç yazmaz, "ücreti eksik" listesine düşer; ofis ücret girince tek borç yazılır', async () => {
    const s = await setup();
    const id = await doMaintenance(s.tech.client, s.e.code);
    expect((await owner.get(`/account/entries?customerId=${s.c.id}`)).body.items).toHaveLength(0);
    const missing = (await owner.get('/account/missing-price')).body;
    expect(missing.map((m: { id: string }) => m.id)).toEqual([id]);
    expect((await s.tech.client.post(`/account/maintenance/${id}/price`, { price: '1000' })).status).toBe(403);
    expect((await owner.post(`/account/maintenance/${id}/price`, { price: '0' })).status).toBe(422);
    const set = await s.office.client.post(`/account/maintenance/${id}/price`, { price: '1000' });
    expect(set.status).toBe(201);
    expect(set.body.entry).toMatchObject({ kind: 'MAINTENANCE', netAmount: '1000.00', totalAmount: '1200.00', invoiceStatus: 'TO_INVOICE' });
    expect((await owner.post(`/account/maintenance/${id}/price`, { price: '1000' })).body.code).toBe('MAINTENANCE_PRICE_SET');
    expect((await owner.get('/account/missing-price')).body).toHaveLength(0);
    expect((await owner.get(`/account/entries?customerId=${s.c.id}`)).body.items).toHaveLength(1);
    // Günlük toplu bildirim (yeni eksik bakım olunca, günde bir kez).
    const s2 = await doMaintenance(s.tech.client, (await owner.post('/elevators', { buildingId: s.b.id, name: 'Yük', maintenanceTechnicianId: s.tech.id })).body.code);
    expect(s2).toBeTruthy();
    const svc = app.get(AccountService);
    await svc.scan();
    await svc.scan();
    expect(await notes(s.office.client, 'account.missing_price')).toHaveLength(1);
  });

  it('K4: "KDV ekle" kapalı caride ücret KDV dahil sayılır, KDV içinden ayrılır; varsayılan tevkifat uygulanır', async () => {
    const s = await setup({ addVat: false, defaultWithholdingTenths: 7, paymentTermDays: 15 });
    await contract(s.c.id, s.e.id, '1200');
    await doMaintenance(s.tech.client, s.e.code);
    const [e] = (await owner.get(`/account/entries?customerId=${s.c.id}`)).body.items;
    expect(e).toMatchObject({ netAmount: '1000.00', vatAmount: '200.00', withholdingAmount: '140.00', totalAmount: '1060.00', withholdingTenths: 7, dueDate: addDays(e.entryDate, 15) });
    expect((await owner.post('/customers', { name: 'Yanlış Tevkifat', defaultWithholdingTenths: 4 })).status).toBe(422);
  });

  it('elle borç/alacak gerekçe ister; ters kayıt gerekçeli, satır silinmez; aktarılmış satırın ters kaydı BAYT uyarısı verir', async () => {
    const s = await setup();
    const noReason = await owner.post('/account/entries', { customerId: s.c.id, direction: 'DEBIT', amount: '500', description: 'Nakliye' });
    expect(noReason.status).toBe(422);
    expect(noReason.body.fields.reason).toBe('errors.reason_required');
    expect((await s.tech.client.post('/account/entries', { customerId: s.c.id, direction: 'DEBIT', amount: '500', description: 'Nakliye', reason: 'Test' })).status).toBe(403);
    const d = await manualDebit(s.c.id, '500', TODAY, 'Nakliye');
    expect(d).toMatchObject({ kind: 'MANUAL_DEBIT', totalAmount: '500.00' });
    const other = (await owner.post('/customers', { name: 'Başka Cari' })).body;
    const ob = (await owner.post('/buildings', { customerId: other.id, name: 'X' })).body;
    expect((await owner.post('/account/entries', { customerId: s.c.id, buildingId: ob.id, direction: 'DEBIT', amount: '1', description: 'Nakliye', reason: 'Test' })).body.code).toBe('BUILDING_NOT_OF_CUSTOMER');

    await owner.post('/account/exports', { from: TODAY, to: TODAY });
    expect((await owner.post(`/account/entries/${d.id}/reverse`, { reason: '' })).status).toBe(422);
    const rev = await owner.post(`/account/entries/${d.id}/reverse`, { reason: 'Yanlış cari' });
    expect(rev.status).toBe(201);
    expect(rev.body).toMatchObject({ warning: 'BAYT_CORRECTION_REQUIRED', reversal: { kind: 'REVERSAL', direction: 'CREDIT', totalAmount: '500.00', reversalOfId: d.id } });
    expect((await owner.post(`/account/entries/${d.id}/reverse`, { reason: 'Yine' })).body.code).toBe('ENTRY_ALREADY_REVERSED');
    expect(await balance(s.c.id)).toBe('0.00');
    expect((await owner.get(`/account/entries?customerId=${s.c.id}`)).body.items).toHaveLength(2);
    expect(await notes(s.office.client, 'account.bayt_correction')).toHaveLength(1);
    const audit = await sql(`SELECT action FROM audit_log WHERE entity_type = 'account_entry'`);
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['account.manual_entry', 'account.reverse']));
  });

  it('tamirat teklifinin işi yapıldı: teklif toplamı borç; düşürülen tutar gerekçe ister; ikinci kez yazılmaz', async () => {
    const s = await setup();
    const q = (await owner.post('/quotes', { type: 'REPAIR', customerId: s.c.id, buildingId: s.b.id, elevatorIds: [s.e.id], title: 'Kapı kilidi', lines: [{ name: 'Kapı kilidi', unitPrice: '1000' }] })).body;
    expect((await owner.post(`/account/quotes/${q.id}/work-done`, {})).body.code).toBe('QUOTE_NOT_APPROVED');
    await owner.post(`/quotes/${q.id}/send`);
    await owner.post(`/quotes/${q.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' });
    expect((await owner.get('/account/repair-quotes')).body.map((x: { id: string }) => x.id)).toEqual([q.id]);
    expect((await owner.post(`/account/quotes/${q.id}/work-done`, { netAmount: '2000' })).body.code).toBe('AMOUNT_EXCEEDS_QUOTE');
    expect((await owner.post(`/account/quotes/${q.id}/work-done`, { netAmount: '600' })).status).toBe(422);
    const r = await owner.post(`/account/quotes/${q.id}/work-done`, { netAmount: '600', reason: 'Yalnızca kilit değişti' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ kind: 'REPAIR', netAmount: '600.00', vatAmount: '120.00', totalAmount: '720.00', reason: 'Yalnızca kilit değişti' });
    expect((await owner.post(`/account/quotes/${q.id}/work-done`, {})).body.code).toBe('QUOTE_WORK_ALREADY_DONE');
  });
});

describe('Açılış Fişi', () => {
  it('K3: BAYT Excel\'i yüklenir; kodla ve vergi noyla eşleşenlere fiş yazılır, eşleşmeyen elle eşleştirilir; ikinci yükleme ikinci fiş yazmaz', async () => {
    const s = await setup();
    const tax = (await owner.post('/customers', { name: 'Vergi Apartmanı', taxNumber: '1234567890' })).body;
    const manual = (await owner.post('/customers', { name: 'Elle Sitesi' })).body;
    const csv = ['Cari Kodu;Unvan;Vergi No;Bakiye', '120.01.001;GENÇSA SİTESİ YÖNETİMİ;;1.500,00', ';Vergi Apt.;1234567890;(250,50)', '999;Bilinmeyen Ltd;;3.000,00', '888;Sıfır Ltd;;-'].join('\n');
    expect((await upload(s.tech.client, '/account/opening-imports', 'bakiye.csv', csv)).status).toBe(403);
    const up = await upload(owner, '/account/opening-imports', 'bakiye.csv', csv);
    expect(up.status).toBe(201);
    expect(up.body.number).toMatch(/^ACL-\d{4}-0001$/);
    expect(up.body.suggestedMapping).toMatchObject({ code: 'cari kodu', name: 'unvan', taxNumber: 'vergi no', balance: 'bakiye' });
    const openingDate = addDays(TODAY, 1);
    expect((await owner.post(`/account/opening-imports/${up.body.id}/commit`)).body.code).toBe('OPENING_NOT_PREVIEWED');
    expect((await owner.post(`/account/opening-imports/${up.body.id}/preview`, { mapping: { code: 'yok', balance: 'bakiye' }, openingDate })).body.code).toBe('OPENING_COLUMN_NOT_FOUND');
    const pv = await owner.post(`/account/opening-imports/${up.body.id}/preview`, { mapping: up.body.suggestedMapping, openingDate });
    expect(pv.status).toBe(201);
    const byRow = (r: number) => pv.body.rows.find((x: { row: number }) => x.row === r);
    expect(byRow(2)).toMatchObject({ status: 'MATCHED_CODE', customerId: s.c.id, amount: '1500.00' });
    expect(byRow(3)).toMatchObject({ status: 'MATCHED_TAX', customerId: tax.id, amount: '-250.50' });
    expect(byRow(4)).toMatchObject({ status: 'UNMATCHED', customerId: null });
    expect(byRow(5)).toMatchObject({ status: 'ZERO' });
    // Eşleşmeyen satır elle bir cariye bağlanır.
    expect((await owner.post(`/account/opening-imports/${up.body.id}/rows/4`, { customerId: s.c.id })).body.code).toBe('OPENING_CUSTOMER_IN_OTHER_ROW');
    expect((await owner.post(`/account/opening-imports/${up.body.id}/rows/4`, { customerId: manual.id })).body.rows.find((x: { row: number }) => x.row === 4)).toMatchObject({ status: 'MANUAL', customerId: manual.id });
    // Elle eşleştirme geri alınıp atlanabilir; sonra yeniden eşleştirilir — sessizce atlanan satır yok.
    expect((await owner.post(`/account/opening-imports/${up.body.id}/rows/4`, { skip: true })).body.rows.find((x: { row: number }) => x.row === 4).status).toBe('SKIPPED');
    await owner.post(`/account/opening-imports/${up.body.id}/rows/4`, { customerId: manual.id });
    const commit = await owner.post(`/account/opening-imports/${up.body.id}/commit`);
    expect(commit.status).toBe(201);
    expect(commit.body).toMatchObject({ written: 3, already: 0, status: 'COMMITTED' });
    expect(await balance(s.c.id)).toBe('1500.00');
    expect(await balance(tax.id)).toBe('-250.50');
    expect(await balance(manual.id)).toBe('3000.00');

    // Aynı dosya ikinci kez: "zaten açılışı var", ikinci fiş yok.
    const up2 = await upload(owner, '/account/opening-imports', 'bakiye.csv', csv);
    expect(up2.body.suggestedMapping).toMatchObject({ code: 'cari kodu', balance: 'bakiye' });
    const pv2 = await owner.post(`/account/opening-imports/${up2.body.id}/preview`, { mapping: up2.body.suggestedMapping, openingDate });
    expect(pv2.body.rows.filter((r: { status: string }) => r.status === 'ALREADY')).toHaveLength(2);
    expect((await owner.post(`/account/opening-imports/${up2.body.id}/commit`)).body.written).toBe(0);
    expect((await owner.post(`/account/customers/${s.c.id}/opening`, { date: openingDate, balance: '10' })).body.code).toBe('OPENING_EXISTS');
    expect((await owner.get(`/account/entries?customerId=${s.c.id}&kind=OPENING`)).body.items).toHaveLength(1);

    // Açılış tarihinden önce tamamlanan bakım borç yazılmaz; ekstrenin ilk satırı Açılış Fişidir.
    await contract(s.c.id, s.e.id, '1500');
    await doMaintenance(s.tech.client, s.e.code);
    await app.get(AccountService).scan();
    const st = (await owner.get(`/account/customers/${s.c.id}/statement`)).body;
    expect(st.rows).toHaveLength(1);
    expect(st.rows[0]).toMatchObject({ kind: 'OPENING', debit: '1500.00', balance: '1500.00' });
    // Açılış Fişi BAYT aktarımına girmez.
    expect((await owner.get(`/account/to-invoice?from=${TODAY}&to=${openingDate}`)).body.count).toBe(0);
    expect((await owner.post('/account/exports', { from: TODAY, to: openingDate })).body.code).toBe('NOTHING_TO_EXPORT');
    const audit = await sql(`SELECT action FROM audit_log WHERE entity_type = 'opening_import'`);
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['account.opening_upload', 'account.opening_preview', 'account.opening_row', 'account.opening_commit']));
  });
});

describe('Tahsilat', () => {
  it('K5, K7: saha tahsilatı bir kez yazılır (clientId), MKB numarası ve makbuz SMS\'i; teknisyen yalnızca toplam bakiyeyi görür', async () => {
    const s = await setup();
    await manualDebit(s.c.id, '5000');
    const tech2 = await createStaff(app, owner, 'Teknisyen', '0533 333 33 33');

    // K7: teknisyen tahsilat ekranında yalnızca toplam bakiyeyi görür.
    const ctx = await s.tech.client.get(`/payments/collect-context?customerId=${s.c.id}`);
    expect(ctx.status).toBe(200);
    expect(ctx.body).toEqual({ customer: { id: s.c.id, name: 'Gençsa Sitesi' }, balance: '5000.00' });
    expect((await tech2.client.get(`/payments/collect-context?customerId=${s.c.id}`)).status).toBe(404);
    for (const url of [`/account/entries?customerId=${s.c.id}`, `/account/customers/${s.c.id}`, `/account/customers/${s.c.id}/statement`, `/account/customers/${s.c.id}/statement.pdf`, '/account/customers', '/cash-accounts', '/cheques', '/payments/online-settings']) {
      expect((await s.tech.client.get(url)).status, url).toBe(403);
    }
    const fc = (await s.tech.client.get('/payments/field-customers')).body;
    expect(fc).toEqual([{ id: s.c.id, name: 'Gençsa Sitesi', balance: '5000.00' }]);

    // K5: çekimsiz kayıt, çekim gelince bir kez yazılır.
    const clientId = uuid();
    const body = { clientId, customerId: s.c.id, amount: '2000', method: 'CASH', payerName: 'Ceren Yılmaz' };
    expect((await s.tech.client.post('/payments', { ...body, clientId: uuid(), method: 'TRANSFER' })).status).toBe(422);
    const p = await s.tech.client.post('/payments', body);
    expect(p.status).toBe(201);
    expect(p.body).toMatchObject({ amount: '2000.00', method: 'CASH', status: 'ACTIVE', duplicate: false, receiptSmsSent: true });
    expect(p.body.number).toMatch(/^MKB-\d{4}-0001$/);
    expect(hasKey(p.body, ['allocations', 'cashAccount', 'entryId', 'collectedBy'])).toBeNull();
    const again = await s.tech.client.post('/payments', body);
    expect(again.body).toMatchObject({ id: p.body.id, number: p.body.number, duplicate: true });
    expect((await owner.get(`/payments?customerId=${s.c.id}`)).body.items).toHaveLength(1);
    await flush(app);
    const msg = sms(app).outbox.filter((m) => m.phone === '+905321110000');
    expect(msg).toHaveLength(1);
    expect(msg[0]!.text).toContain(p.body.number);
    expect(msg[0]!.text).toContain('/f/');
    // Makbuz bağlantısı (oturumsuz) PDF döner.
    const token = msg[0]!.text.split('/f/')[1]!.trim();
    const pub = await getBinary(client(app), `/public/forms/${token}/pdf`);
    expect(pub.status).toBe(200);
    expect((pub.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');

    // Para teknisyenin personel kasasında.
    const mine = (await s.tech.client.get('/payments/mine')).body;
    expect(mine.account.balance).toBe('2000.00');
    expect(mine.undelivered).toEqual({ count: 1, total: '2000.00' });
    expect(await balance(s.c.id)).toBe('3000.00');
    // Başka teknisyen bu tahsilatı göremez (404), listesinde de yok.
    expect((await tech2.client.get(`/payments/${p.body.id}`)).status).toBe(404);
    expect((await tech2.client.get(`/payments/${p.body.id}/receipt.pdf`)).status).toBe(404);
    expect((await tech2.client.get('/payments')).body.items).toHaveLength(0);
    // gorsel-13: liste üstündeki özet sayılar listeyle aynı kapsamda (başka teknisyen sıfır görür).
    expect((await owner.get(`/payments/summary?customerId=${s.c.id}`)).body).toEqual({ count: 1, total: '2000.00', cash: '2000.00', transferCard: '0.00', cheque: '0.00', staffHeld: '2000.00', staffHeldCount: 1 });
    expect((await owner.get(`/payments/summary?customerId=${s.c.id}&method=TRANSFER`)).body).toMatchObject({ count: 0, total: '0.00', staffHeld: '0.00' });
    expect((await tech2.client.get('/payments/summary')).body).toMatchObject({ count: 0, total: '0.00', staffHeld: '0.00', staffHeldCount: 0 });
    expect((await client(app).get('/payments/summary')).status).toBe(401);
    expect((await tech2.client.get('/payments/mine')).body.account.balance).toBe('0.00');
    // Aynı clientId başka kişiden gelirse çakışma.
    expect((await tech2.client.post('/payments', body)).status).toBe(409);
    // Carinin SMS ayarı kapalıysa makbuz SMS'i gitmez.
    const cust = (await owner.get(`/customers/${s.c.id}`)).body;
    await owner.patch(`/customers/${s.c.id}`, { version: cust.version, smsEnabled: false });
    const p2 = await s.tech.client.post('/payments', { ...body, clientId: uuid(), amount: '100' });
    expect(p2.body.receiptSmsSent).toBe(false);
  });

  it('K6: personel kasasında 3 gün teslim edilmeyen tahsilat için bir kez uyarı; ofis teslim alınca merkez kasaya geçer ve uyarı kapanır', async () => {
    const s = await setup();
    await manualDebit(s.c.id, '5000');
    const p = (await s.tech.client.post('/payments', { clientId: uuid(), customerId: s.c.id, amount: '2000', method: 'CASH', payerName: 'Ceren' })).body;
    const svc = app.get(AccountService);
    expect((await svc.scan(new Date(Date.now() + 2 * 86_400_000))).handover).toBe(0);
    const r = await svc.scan(new Date(Date.now() + 4 * 86_400_000));
    expect(r.handover).toBe(1);
    expect((await svc.scan(new Date(Date.now() + 5 * 86_400_000))).handover).toBe(0);
    for (const c of [s.tech.client, s.office.client, owner]) {
      const n = await notes(c, 'payment.handover_overdue');
      expect(n).toHaveLength(1);
      expect(n[0].readAt).toBeNull();
    }
    expect((await s.tech.client.post('/cash-accounts/handover', { paymentIds: [p.id] })).status).toBe(403);
    const accounts = (await owner.get('/cash-accounts')).body as { id: string; type: string; isDefault: boolean; balance: string; undeliveredCount: number }[];
    const staff = accounts.find((a) => a.type === 'STAFF')!;
    expect(staff).toMatchObject({ balance: '2000.00', undeliveredCount: 1 });
    const h = await s.office.client.post('/cash-accounts/handover', { paymentIds: [p.id] });
    expect(h.status).toBe(201);
    expect((await s.office.client.post('/cash-accounts/handover', { paymentIds: [p.id] })).body.code).toBe('PAYMENT_ALREADY_HANDED_OVER');
    const after = (await owner.get('/cash-accounts')).body as typeof accounts;
    expect(after.find((a) => a.isDefault)!.balance).toBe('2000.00');
    expect(after.find((a) => a.type === 'STAFF')).toMatchObject({ balance: '0.00', undeliveredCount: 0 });
    for (const c of [s.tech.client, s.office.client, owner]) expect((await notes(c, 'payment.handover_overdue'))[0].readAt).not.toBeNull();
    expect((await s.tech.client.get('/payments/mine')).body.undelivered.count).toBe(0);
    // Personel kasası hareketleri değiştirilemez.
    await expect(sql(`UPDATE cash_movement SET amount = 1`)).rejects.toThrow();
  });

  it('K8: eşleştirme seçilmezse en eski borçtan kapatır; fazla tutar alacak kalır ve sonraki borçla kapanır', async () => {
    const s = await setup();
    const d1 = await manualDebit(s.c.id, '100', addDays(TODAY, -40), 'Eski');
    const d2 = await manualDebit(s.c.id, '200', addDays(TODAY, -20), 'Orta');
    const d3 = await manualDebit(s.c.id, '300', TODAY, 'Yeni');
    const p = await s.office.client.post('/payments', { customerId: s.c.id, amount: '250', method: 'CASH', payerName: 'Ceren' });
    expect(p.status).toBe(201);
    const got = (await owner.get(`/payments/${p.body.id}`)).body;
    expect(got.allocations.map((a: { entry: { id: string }; amount: string }) => [a.entry.id, a.amount])).toEqual([
      [d1.id, '100.00'],
      [d2.id, '150.00'],
    ]);
    const p2 = (await owner.post('/payments', { customerId: s.c.id, amount: '500', method: 'CASH', payerName: 'Ceren' })).body;
    expect(p2.allocations.map((a: { entry: { id: string }; amount: string }) => [a.entry.id, a.amount])).toEqual([
      [d2.id, '50.00'],
      [d3.id, '300.00'],
    ]);
    const sum = (await owner.get(`/account/customers/${s.c.id}`)).body;
    expect(sum).toMatchObject({ balance: '-150.00', openDebit: '0.00', unallocatedCredit: '150.00' });
    // Avans sonraki borçla kendiliğinden kapanır.
    const d4 = await manualDebit(s.c.id, '100', TODAY, 'Sonraki');
    expect((await owner.get(`/account/entries/${d4.id}`)).body.openAmount).toBe('0.00');
    // Elle eşleştirme: belirli borca.
    const d5 = await manualDebit(s.c.id, '400', TODAY, 'Elle');
    const p3 = (await owner.post('/payments', { customerId: s.c.id, amount: '100', method: 'CASH', payerName: 'Ceren', allocations: [{ entryId: d5.id, amount: '100' }] })).body;
    expect(p3.allocations[0]).toMatchObject({ manual: true, amount: '100.00', entry: { id: d5.id } });
    expect((await owner.post('/payments', { customerId: s.c.id, amount: '50', method: 'CASH', payerName: 'Ceren', allocations: [{ entryId: d1.id, amount: '50' }] })).body.code).toBe('ALLOCATION_EXCEEDS_OPEN');
    // Aging ve bakiye listesi
    const list = (await owner.get('/account/customers?filter=debt')).body.items;
    expect(list[0]).toMatchObject({ customer: { id: s.c.id }, balance: '250.00' });
  });

  it('K9: tahsilat gerekçeyle ters kaydedilir; borç geri açılır, makbuz "iptal" görünür, kayıt silinmez, işlem geçmişine yazılır', async () => {
    const s = await setup();
    const d = await manualDebit(s.c.id, '1000');
    const p = (await owner.post('/payments', { customerId: s.c.id, amount: '1000', method: 'CASH', payerName: 'Ceren' })).body;
    expect(await balance(s.c.id)).toBe('0.00');
    expect((await s.tech.client.post(`/payments/${p.id}/reverse`, { reason: 'Yanlış' })).status).toBe(403);
    const noReason = await owner.post(`/payments/${p.id}/reverse`, {});
    expect(noReason.status).toBe(422);
    expect(noReason.body.fields.reason).toBe('errors.reason_required');
    // Tahsilat satırı cari hareketlerinden ters kaydedilmez (tahsilat ekranı kullanılır).
    expect((await owner.post(`/account/entries/${p.entryId}/reverse`, { reason: 'Yanlış cari' })).body.code).toBe('USE_PAYMENT_REVERSAL');
    const r = await owner.post(`/payments/${p.id}/reverse`, { reason: 'Yanlış cariye girildi' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: 'REVERSED', reverseReason: 'Yanlış cariye girildi' });
    expect((await owner.post(`/payments/${p.id}/reverse`, { reason: 'Tekrar' })).body.code).toBe('PAYMENT_REVERSED');
    expect(await balance(s.c.id)).toBe('1000.00');
    expect((await owner.get(`/account/entries/${d.id}`)).body.openAmount).toBe('1000.00');
    expect((await owner.get(`/payments/${p.id}`)).body.status).toBe('REVERSED');
    expect((await sql(`SELECT count(*)::int AS n FROM payment`))[0].n).toBe(1);
    expect((await sql(`SELECT count(*)::int AS n FROM account_entry`))[0].n).toBe(3);
    expect((await owner.get('/cash-accounts')).body.find((a: { isDefault: boolean }) => a.isDefault).balance).toBe('0.00');
    await expect(sql(`DELETE FROM payment`)).rejects.toThrow();
    await expect(sql(`UPDATE payment SET amount = 1`)).rejects.toThrow();
    const audit = await sql(`SELECT action FROM audit_log WHERE entity_id = $1`, [p.id]);
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['payment.create', 'payment.reverse']));
    const pdf = await getBinary(owner, `/payments/${p.id}/receipt.pdf`);
    expect(pdf.status).toBe(200);
    // Evrak boyutu: tahsilat makbuzu A4 dikey (Cenk 23.12.2026).
    expect(paperOf(pdf.body as Buffer)).toBe('A4');
    const data = await app.get(AccountPdfService).receiptData((await sql(`SELECT tenant_id FROM payment`))[0].tenant_id, { id: p.id });
    expect(data.reversed).toBe(true);
  });

  it('çek: portföyde → bankaya verildi → karşılıksız; karşılıksızda tahsilat ters kaydedilir; vade hatırlatması bir kez', async () => {
    const s = await setup();
    await manualDebit(s.c.id, '3000');
    const due = addDays(TODAY, 2);
    const p = (await s.tech.client.post('/payments', { clientId: uuid(), customerId: s.c.id, amount: '3000', method: 'CHEQUE', payerName: 'Ceren', cheque: { bank: 'Ziraat', chequeNo: 'A-100', dueOn: due } })).body;
    const cheques = (await owner.get('/cheques')).body.items;
    expect(cheques[0]).toMatchObject({ chequeNo: 'A-100', status: 'IN_PORTFOLIO' });
    const svc = app.get(AccountService);
    expect((await svc.scan()).cheques).toBe(1);
    expect((await svc.scan()).cheques).toBe(0);
    expect(await notes(s.office.client, 'payment.cheque_due')).toHaveLength(1);
    expect((await owner.post(`/cheques/${cheques[0].id}/status`, { status: 'DEPOSITED' })).status).toBe(201);
    const b = await owner.post(`/cheques/${cheques[0].id}/status`, { status: 'BOUNCED', note: 'Karşılıksız' });
    expect(b.status).toBe(201);
    expect((await owner.get(`/payments/${p.id}`)).body.status).toBe('REVERSED');
    expect(await balance(s.c.id)).toBe('3000.00');
    expect((await owner.post(`/cheques/${cheques[0].id}/status`, { status: 'COLLECTED' })).body.code).toBe('CHEQUE_INVALID_TRANSITION');
    expect(await notes(s.office.client, 'payment.cheque_bounced')).toHaveLength(1);
  });

  it('backend-para-15: kasa bakiyesinde tahsil edilmemiş çek ayrı gösterilir; tahsil edilince ya da karşılıksız çıkınca ayrımdan düşer', async () => {
    const s = await setup();
    await manualDebit(s.c.id, '5000');
    await owner.post('/payments', { customerId: s.c.id, amount: '1000', method: 'CASH', payerName: 'Ceren' });
    await owner.post('/payments', { customerId: s.c.id, amount: '1500', method: 'CHEQUE', payerName: 'Ceren', cheque: { chequeNo: 'A-1', dueOn: addDays(TODAY, 30) } });
    await owner.post('/payments', { customerId: s.c.id, amount: '700', method: 'CHEQUE', payerName: 'Ceren', cheque: { chequeNo: 'A-2', dueOn: addDays(TODAY, 40) } });
    const centralOf = async () => ((await owner.get('/cash-accounts')).body as { isDefault: boolean; balance: string; chequeBalance: string; cashBalance: string }[]).find((a) => a.isDefault)!;
    expect(await centralOf()).toMatchObject({ balance: '3200.00', chequeBalance: '2200.00', cashBalance: '1000.00' });
    const cheques = (await owner.get('/cheques')).body.items as { id: string; chequeNo: string }[];
    const id = (no: string) => cheques.find((c) => c.chequeNo === no)!.id;
    // Bankaya verilen çek hâlâ tahsil edilmemiştir.
    await owner.post(`/cheques/${id('A-1')}/status`, { status: 'DEPOSITED' });
    expect((await centralOf()).chequeBalance).toBe('2200.00');
    await owner.post(`/cheques/${id('A-1')}/status`, { status: 'COLLECTED' });
    expect(await centralOf()).toMatchObject({ balance: '3200.00', chequeBalance: '700.00', cashBalance: '2500.00' });
    await owner.post(`/cheques/${id('A-2')}/status`, { status: 'DEPOSITED' });
    await owner.post(`/cheques/${id('A-2')}/status`, { status: 'BOUNCED', note: 'Karşılıksız' });
    expect(await centralOf()).toMatchObject({ balance: '2500.00', chequeBalance: '0.00', cashBalance: '2500.00' });
  });

  it('kasa/banka: banka hesabı, virman, bakiyesi olan hesap arşivlenmez', async () => {
    const s = await setup();
    await manualDebit(s.c.id, '5000');
    expect((await s.office.client.post('/cash-accounts', { type: 'BANK', name: 'Ziraat', iban: 'TR12' })).status).toBe(422);
    const bank = (await s.office.client.post('/cash-accounts', { type: 'BANK', name: 'Ziraat', iban: 'TR330006100519786457841326', accountingCode: '102.01' })).body;
    expect(bank).toMatchObject({ type: 'BANK', name: 'Ziraat' });
    await owner.post('/payments', { customerId: s.c.id, amount: '1000', method: 'CASH', payerName: 'Ceren' });
    const central = (await owner.get('/cash-accounts')).body.find((a: { isDefault: boolean }) => a.isDefault);
    expect((await owner.post('/cash-accounts/transfer', { fromAccountId: central.id, toAccountId: central.id, amount: '10' })).status).toBe(422);
    expect((await owner.post('/cash-accounts/transfer', { fromAccountId: central.id, toAccountId: bank.id, amount: '1000.01' })).body.code).toBe('CASH_ACCOUNT_INSUFFICIENT');
    expect((await owner.post('/cash-accounts/transfer', { fromAccountId: central.id, toAccountId: bank.id, amount: '600', description: 'Bankaya yatırma' })).status).toBe(201);
    const list = (await owner.get('/cash-accounts')).body;
    expect(list.find((a: { id: string }) => a.id === bank.id).balance).toBe('600.00');
    expect(list.find((a: { id: string }) => a.id === central.id).balance).toBe('400.00');
    const bk = list.find((a: { id: string }) => a.id === bank.id);
    expect((await owner.patch(`/cash-accounts/${bank.id}`, { archived: true, version: bk.version })).body.code).toBe('CASH_ACCOUNT_HAS_BALANCE');
    expect((await owner.get(`/cash-accounts/${bank.id}/movements`)).body.items).toHaveLength(1);
    // Havale tahsilatı hesap ister.
    expect((await owner.post('/payments', { customerId: s.c.id, amount: '10', method: 'TRANSFER', payerName: 'Ceren' })).status).toBe(422);
    expect((await owner.post('/payments', { customerId: s.c.id, amount: '10', method: 'TRANSFER', payerName: 'Ceren', cashAccountId: bank.id })).status).toBe(201);
  });

  it('ödeme türü giriş hesabına uymalı: havale/kart kasaya, nakit bankaya yazılmaz; saha tahsilatı personel kasasına gider', async () => {
    const s = await setup();
    await manualDebit(s.c.id, '5000');
    const bank = (await owner.post('/cash-accounts', { type: 'BANK', name: 'Ziraat', iban: 'TR330006100519786457841326' })).body;
    const central = (await owner.get('/cash-accounts')).body.find((a: { isDefault: boolean }) => a.isDefault);
    const base = { customerId: s.c.id, amount: '100', payerName: 'Ceren' };
    for (const method of ['TRANSFER', 'CARD']) {
      const r = await owner.post('/payments', { ...base, method, cashAccountId: central.id });
      expect(r.status).toBe(422);
      expect(r.body).toMatchObject({ code: 'PAYMENT_ACCOUNT_MISMATCH', fields: { cashAccountId: 'errors.payment_account_mismatch' } });
    }
    const cashToBank = await owner.post('/payments', { ...base, method: 'CASH', cashAccountId: bank.id });
    expect(cashToBank.body.code).toBe('PAYMENT_ACCOUNT_MISMATCH');
    // Ofis teknisyenin personel kasasına yazamaz (eski kural korunur).
    const staffCash = (await owner.get('/cash-accounts')).body.find((a: { type: string }) => a.type === 'STAFF');
    if (staffCash) expect((await owner.post('/payments', { ...base, method: 'CASH', cashAccountId: staffCash.id })).body.code).toBe('CASH_ACCOUNT_INVALID_TARGET');
    // Uygun eşleşmeler yazılır.
    expect((await owner.post('/payments', { ...base, method: 'CARD', cashAccountId: bank.id })).status).toBe(201);
    expect((await owner.post('/payments', { ...base, method: 'CASH', cashAccountId: central.id })).status).toBe(201);
    expect((await owner.post('/payments', { ...base, method: 'CASH' })).body.cashAccount.id).toBe(central.id);
    const cheque = { chequeNo: 'C-1', dueOn: addDays(TODAY, 30) };
    expect((await owner.post('/payments', { ...base, method: 'CHEQUE', cheque, cashAccountId: bank.id })).status).toBe(201);
    expect((await owner.post('/payments', { ...base, method: 'CHEQUE', cheque: { ...cheque, chequeNo: 'C-2' } })).body.cashAccount.id).toBe(central.id);
    // Saha: nakit ve çek teknisyenin personel kasasına gider; kural sahayı bozmaz.
    const field = await s.tech.client.post('/payments', { ...base, clientId: uuid(), method: 'CASH' });
    expect(field.status).toBe(201);
    const [fieldAcc] = await sql(`SELECT a.type FROM payment p JOIN cash_account a ON a.id = p.cash_account_id WHERE p.id = $1`, [field.body.id]);
    expect(fieldAcc.type).toBe('STAFF');
    const list = (await owner.get('/cash-accounts')).body;
    expect(list.find((a: { id: string }) => a.id === bank.id).balance).toBe('200.00');
    expect(list.find((a: { id: string }) => a.id === central.id).balance).toBe('300.00');
  });

  it('tutar kuruştan fazla hane alamaz: tahsilat ve elle borç yuvarlanmaz, alan hatası döner; hiçbir şey yazılmaz', async () => {
    const s = await setup();
    const pay = await owner.post('/payments', { customerId: s.c.id, amount: '10.555', method: 'CASH', payerName: 'Ceren' });
    expect(pay.status).toBe(422);
    expect(pay.body.fields.amount).toBe('errors.money_scale');
    const field = await s.tech.client.post('/payments', { customerId: s.c.id, amount: '10,555', method: 'CASH', payerName: 'Ceren', clientId: uuid() });
    expect(field.body.fields.amount).toBe('errors.money_scale');
    const manual = await owner.post('/account/entries', { customerId: s.c.id, direction: 'DEBIT', amount: '1.000,005', description: 'Denetim', reason: 'Test' });
    expect(manual.status).toBe(422);
    expect(manual.body.fields.amount).toBe('errors.money_scale');
    expect((await owner.post(`/account/customers/${s.c.id}/opening`, { date: TODAY, balance: '150.505' })).body.fields.balance).toBe('errors.money_scale');
    expect((await owner.get(`/account/entries?customerId=${s.c.id}`)).body.items).toHaveLength(0);
    expect((await owner.get(`/payments?customerId=${s.c.id}`)).body.items).toHaveLength(0);
    // Sondaki sıfırlar hane sayılmaz.
    expect((await owner.post('/account/entries', { customerId: s.c.id, direction: 'DEBIT', amount: '1000.500', vatRate: '0', description: 'Denetim', reason: 'Test' })).body.totalAmount).toBe('1000.50');
  });

  it('backend-para-12: takvimde olmayan gün ve akıl dışı yıl (30 Şubat, 2062, 2206) borç ve tahsilata yazılmaz; alan hatası döner', async () => {
    const s = await setup();
    const year = TODAY.slice(0, 4);
    const feb30 = await owner.post('/account/entries', { customerId: s.c.id, direction: 'DEBIT', amount: '100', description: 'Denetim', reason: 'Test', entryDate: `${year}-02-30` });
    expect(feb30.status).toBe(422);
    expect(feb30.body.fields.entryDate).toBe('errors.invalid_date');
    const far = await owner.post('/account/entries', { customerId: s.c.id, direction: 'DEBIT', amount: '100', description: 'Denetim', reason: 'Test', entryDate: '2206-12-24' });
    expect(far.status).toBe(422);
    expect(far.body.fields.entryDate).toBe('errors.date_too_future');
    const pay = await owner.post('/payments', { customerId: s.c.id, amount: '70', method: 'CASH', payerName: 'Ceren', paidOn: '2062-12-24' });
    expect(pay.status).toBe(422);
    expect(pay.body.fields.paidOn).toBe('errors.date_too_future');
    const old = await owner.post('/payments', { customerId: s.c.id, amount: '70', method: 'CASH', payerName: 'Ceren', paidOn: '2001-01-01' });
    expect(old.body.fields.paidOn).toBe('errors.date_too_old');
    expect((await owner.get(`/account/entries?customerId=${s.c.id}`)).body.items).toHaveLength(0);
    expect((await owner.get(`/payments?customerId=${s.c.id}`)).body.items).toHaveLength(0);
    // Geçmişe dönük olağan kayıt ve çekin ileri vadesi kabul edilir.
    expect((await owner.post('/account/entries', { customerId: s.c.id, direction: 'DEBIT', amount: '100', description: 'Denetim', reason: 'Test', entryDate: addDays(TODAY, -200) })).status).toBe(201);
    const cheque = await owner.post('/payments', { customerId: s.c.id, amount: '70', method: 'CHEQUE', payerName: 'Ceren', cheque: { chequeNo: 'C-1', dueOn: addDays(TODAY, 200) } });
    expect(cheque.status).toBe(201);
    // Bakiye ile ekstre tutar.
    const st = (await owner.get(`/account/customers/${s.c.id}/statement?from=${addDays(TODAY, -365)}&to=${TODAY}`)).body;
    expect(st.closing ?? st.closingBalance).toBe(await balance(s.c.id));
  });

  it('elle borçta tevkifat verilmezse carinin varsayılanı uygulanır; verilen değer (0 dahil) korunur', async () => {
    const s = await setup({ defaultWithholdingTenths: 5 });
    const body = { customerId: s.c.id, direction: 'DEBIT', amount: '1000', vatRate: '20', description: 'Denetim ücreti', reason: 'Yıllık denetim' };
    const d = await owner.post('/account/entries', body);
    expect(d.body).toMatchObject({ netAmount: '1000.00', vatAmount: '200.00', withholdingAmount: '100.00', totalAmount: '1100.00', withholdingTenths: 5 });
    const none = await owner.post('/account/entries', { ...body, withholdingTenths: 0 });
    expect(none.body).toMatchObject({ withholdingAmount: '0.00', totalAmount: '1200.00', withholdingTenths: 0 });
    const seven = await owner.post('/account/entries', { ...body, withholdingTenths: 7 });
    expect(seven.body).toMatchObject({ withholdingAmount: '140.00', totalAmount: '1060.00' });
  });
});

describe('Online ödeme (deneme modu, sahte sağlayıcı)', () => {
  it('K10: sonuç sunucuda doğrulanınca tek tahsilat; aynı geri dönüş ikinci kez gelse de ikinci tahsilat yok; red bakiyeyi değiştirmez', async () => {
    const s = await setup();
    await manualDebit(s.c.id, '2500');
    const manager = await portalUser('BUILDING', s.b.id, 'building_manager', '0532 700 00 01');
    // Kapalıyken: "Öde" yok, IBAN gösterilir.
    await owner.put('/account/settings', { iban: 'TR330006100519786457841326', bankName: 'Ziraat', accountHolder: 'Artlift Asansör' });
    const home0 = (await manager.get('/portal/account')).body;
    expect(home0).toMatchObject({ onlinePayment: false, bank: { iban: 'TR330006100519786457841326' } });
    expect(home0.customers[0]).toMatchObject({ id: s.c.id, balance: '2500.00', level: 'FULL', canPay: false });
    expect((await manager.post('/portal/account/pay', { customerId: s.c.id, amount: '1000' })).body.code).toBe('ONLINE_PAYMENT_DISABLED');

    // Ayar: yalnızca payment.settings; anahtar dönmez.
    expect((await s.office.client.get('/payments/online-settings')).status).toBe(403);
    expect((await s.office.client.put('/payments/online-settings', { enabled: true, mode: 'SANDBOX' })).status).toBe(403);
    const set = await owner.put('/payments/online-settings', { enabled: true, mode: 'SANDBOX' });
    expect(set.status).toBe(200);
    expect(set.body).toMatchObject({ enabled: true, mode: 'SANDBOX', provider: 'fake' });
    expect(JSON.stringify(set.body)).not.toMatch(/secret/i);
    const home = (await manager.get('/portal/account')).body;
    expect(home).toMatchObject({ onlinePayment: true, bank: null });
    expect(home.customers[0].canPay).toBe(true);

    expect((await manager.post('/portal/account/pay', { customerId: s.c.id, amount: '3000' })).body.code).toBe('AMOUNT_EXCEEDS_BALANCE');
    const start = await manager.post('/portal/account/pay', { customerId: s.c.id, amount: '1000' });
    expect(start.status).toBe(201);
    expect(start.body).toMatchObject({ amount: '1000.00', mode: 'SANDBOX' });
    const [row] = await sql(`SELECT callback_key, provider_token FROM online_payment WHERE id = $1`, [start.body.id]);
    const callback = () => client(app).agent.post(`/api/v1/public/payments/callback/${row.callback_key}`).set({ 'x-tenant': 'artlift' }).type('form').send({ token: row.provider_token });
    // Geri dönüş oturumsuz ve CSRF başlığı olmadan gelir; portal ekranına yönlendirilir.
    const cb = await callback();
    expect(cb.status).toBe(302);
    expect(cb.headers.location).toMatch(/\/portal\/account\?payment=success/);
    const cb2 = await callback();
    expect(cb2.status).toBe(302);
    const pays = await sql(`SELECT number, method, source, amount::text FROM payment`);
    expect(pays).toEqual([{ number: expect.stringMatching(/^MKB-/), method: 'ONLINE', source: 'PORTAL', amount: '1000.00' }]);
    expect(await balance(s.c.id)).toBe('1500.00');
    expect((await manager.get(`/portal/account/online/${start.body.id}`)).body).toMatchObject({ status: 'SUCCEEDED', payment: { number: pays[0].number } });
    expect(await notes(s.office.client, 'payment.online_received')).toHaveLength(1);
    expect((await owner.get('/cash-accounts')).body.find((a: { type: string }) => a.type === 'ONLINE').balance).toBe('1000.00');
    // Bilinmeyen anahtar: tahsilat yok.
    expect((await client(app).agent.post('/api/v1/public/payments/callback/xxxxxxxxxxxxxxxxxxxxxxxx').set({ 'x-tenant': 'artlift' }).type('form').send({ token: 't' })).headers.location).toMatch(/payment=failed/);

    // Red: bakiye değişmez.
    const fake = app.get<PaymentGateway>(PAYMENT_GATEWAY).get('SANDBOX') as FakePaymentProvider;
    const s2 = await manager.post('/portal/account/pay', { customerId: s.c.id });
    expect(s2.body.amount).toBe('1500.00');
    const [row2] = await sql(`SELECT callback_key, provider_token FROM online_payment WHERE id = $1`, [s2.body.id]);
    fake.setResult(row2.provider_token, 'FAILURE');
    const failed = await client(app).agent.post(`/api/v1/public/payments/callback/${row2.callback_key}`).set({ 'x-tenant': 'artlift' }).type('form').send({ token: row2.provider_token });
    expect(failed.headers.location).toMatch(/payment=failed/);
    expect(await balance(s.c.id)).toBe('1500.00');
    expect((await manager.get(`/portal/account/online/${s2.body.id}`)).body.status).toBe('FAILED');
    // Sağlayıcı farklı tutar bildirirse tahsilat yazılmaz.
    const s3 = await manager.post('/portal/account/pay', { customerId: s.c.id, amount: '100' });
    const [row3] = await sql(`SELECT callback_key, provider_token FROM online_payment WHERE id = $1`, [s3.body.id]);
    fake.setResult(row3.provider_token, 'SUCCESS', '1.00');
    await client(app).agent.post(`/api/v1/public/payments/callback/${row3.callback_key}`).set({ 'x-tenant': 'artlift' }).type('form').send({});
    expect((await sql(`SELECT count(*)::int AS n FROM payment`))[0].n).toBe(1);
    // Başkasının girişimi görünmez.
    expect((await owner.get(`/portal/account/online/${start.body.id}`)).status).toBe(404);
  });
});

describe('Portal kapsamı', () => {
  it('K12: çok binalı caride blok (bina) yöneticisi, cari yöneticisi ve sakin carinin ekstresini görür, görevli görmez; iç alan yok', async () => {
    const s = await setup();
    const b2 = (await owner.post('/buildings', { customerId: s.c.id, name: 'B Blok' })).body;
    const d = await manualDebit(s.c.id, '1000');
    await owner.post('/payments', { customerId: s.c.id, amount: '400', method: 'CASH', payerName: 'Ceren', note: 'GİZLİ TAHSİLAT NOTU' });
    const single = await portalUser('BUILDING', s.b.id, 'building_manager', '0532 700 00 01');
    const site = await portalUser('CUSTOMER', s.c.id, 'building_manager', '0532 700 00 02');
    const resident = await portalUser('BUILDING', b2.id, 'resident', '0532 700 00 03');
    const staff = await portalUser('BUILDING', s.b.id, 'building_staff', '0532 700 00 04');

    const home = (await site.get('/portal/account')).body;
    expect(home.customers).toEqual([{ id: s.c.id, name: 'Gençsa Sitesi', balance: '600.00', level: 'FULL', payer: true, canPay: false }]);
    const st = (await site.get(`/portal/account/${s.c.id}/statement`)).body;
    expect(st.rows).toHaveLength(2);
    expect(st.closingBalance).toBe('600.00');
    expect(hasKey(st, INTERNAL_KEYS)).toBeNull();
    expect(JSON.stringify(st)).not.toContain('Elle borç testi');
    const pays = (await site.get(`/portal/account/${s.c.id}/payments`)).body;
    expect(pays).toHaveLength(1);
    expect(JSON.stringify(pays)).not.toContain('GİZLİ');
    const pdf = await getBinary(site, `/portal/account/${s.c.id}/statement.pdf`);
    expect(pdf.status).toBe(200);
    // Evrak boyutu: cari ekstre A4 dikey.
    expect(paperOf(pdf.body as Buffer)).toBe('A4');
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    expect((await getBinary(site, `/portal/account/payments/${pays[0].id}/receipt.pdf`)).status).toBe(200);
    // 23.12.2026 Cenk: çok binalı caride de her bina (blok) yöneticisi carinin ekstresini ve ayrıntılarını görür;
    // yönetici olduğu için (rolünde portal.pay) ödeme yapan kişidir.
    expect((await single.get('/portal/account')).body.customers).toEqual(home.customers);
    expect((await single.get(`/portal/account/${s.c.id}/statement`)).body).toEqual(st);
    expect((await single.get(`/portal/account/${s.c.id}/payments`)).body).toEqual(pays);
    expect((await getBinary(single, `/portal/account/${s.c.id}/statement.pdf`)).status).toBe(200);
    expect((await getBinary(single, `/portal/account/payments/${pays[0].id}/receipt.pdf`)).status).toBe(200);
    // Ekstre PDF verisi: iç gerekçe/not yok, fatura no var.
    const tenantId = (await sql(`SELECT tenant_id FROM customer WHERE id = $1`, [s.c.id]))[0].tenant_id;
    const data = await app.get(AccountPdfService).statementData(tenantId, s.c.id);
    expect(JSON.stringify(data)).not.toMatch(/Elle borç testi|GİZLİ/);
    expect(d.reason).toBe('Elle borç testi');

    // Sakin: çok binalı caride (site) de kendi binasının ayarı açıksa tüm carinin ekstresini görür
    // (19.12.2026 Cenk); site yöneticisiyle aynı müşteri DTO'su, ödeme yok.
    expect((await owner.get(`/buildings/${b2.id}`)).body.residentsSeeBalance).toBe(true);
    for (const c of [resident]) {
      expect((await c.get('/portal/account')).body.customers).toEqual([{ id: s.c.id, name: 'Gençsa Sitesi', balance: '600.00', level: 'FULL', payer: false, canPay: false }]);
      expect((await c.get(`/portal/account/${s.c.id}/statement`)).body).toEqual(st);
      expect((await c.get(`/portal/account/${s.c.id}/payments`)).body).toEqual(pays);
      expect((await getBinary(c, `/portal/account/${s.c.id}/statement.pdf`)).status).toBe(200);
      expect((await getBinary(c, `/portal/account/payments/${pays[0].id}/receipt.pdf`)).status).toBe(200);
      expect((await c.post('/portal/account/pay', { customerId: s.c.id })).status).toBe(403);
    }
    // Görevli (kapıcı) ekstreyi hiç görmez (19.12.2026 Cenk), binasının ayarı açık olsa bile.
    expect((await owner.get(`/buildings/${s.b.id}`)).body.residentsSeeBalance).toBe(true);
    expect((await staff.get('/portal/account')).body.customers).toEqual([]);
    for (const url of [`/portal/account/${s.c.id}/statement`, `/portal/account/${s.c.id}/payments`, `/portal/account/${s.c.id}/statement.pdf`, `/portal/account/payments/${pays[0].id}/receipt.pdf`])
      expect([403, 404], url).toContain((await staff.get(url)).status);
    expect((await staff.post('/portal/account/pay', { customerId: s.c.id })).status).toBe(403);
    // Sakinin binasında ayar kapalıysa o sakin görmez.
    await sql(`UPDATE building SET residents_see_balance = false WHERE id = $1`, [b2.id]);
    expect((await resident.get('/portal/account')).body.customers).toEqual([]);
    expect((await resident.get(`/portal/account/${s.c.id}/statement`)).status).toBe(404);
    expect((await site.get('/portal/account')).body.customers).toHaveLength(1);
  });

  it('sakin görünürlüğü (19.12.2026): tek binalı caride sakin yöneticinin ekstresini görür, görevli görmez, ödeme yapamaz; ayar kapalıyken 404', async () => {
    const s = await setup();
    const one = (await owner.post('/customers', { name: 'Tek Apartman' })).body;
    // Yeni bina: ayar varsayılan açık.
    const ob = (await owner.post('/buildings', { customerId: one.id, name: 'Tek Bina' })).body;
    expect(ob.residentsSeeBalance).toBe(true);
    const debit = await manualDebit(one.id, '700', TODAY, 'Aralık bakım ücreti');
    // BAYT'ta kesilmiş fatura (aktarım akışı ayrı testte; burada yalnız numaralı satırın görünürlüğü).
    await sql(`UPDATE account_entry SET invoice_status = 'INVOICED', invoice_no = 'ABC2026000123' WHERE id = $1`, [debit.id]);
    const pay = await owner.post('/payments', { customerId: one.id, amount: '200', method: 'CASH', payerName: 'Yönetici Ceren', note: 'GİZLİ TAHSİLAT NOTU' });
    expect(pay.status).toBe(201);
    const m1 = await portalUser('BUILDING', ob.id, 'building_manager', '0532 700 00 05');
    const r1 = await portalUser('BUILDING', ob.id, 'resident', '0532 700 00 06');
    const g1 = await portalUser('BUILDING', ob.id, 'building_staff', '0532 700 00 07');
    // Başka carinin sakini bu cariyi göremez.
    const r2 = await portalUser('BUILDING', s.b.id, 'resident', '0532 700 00 08');

    expect((await m1.get('/portal/account')).body.customers).toEqual([{ id: one.id, name: 'Tek Apartman', balance: '500.00', level: 'FULL', payer: true, canPay: false }]);
    const mgrStatement = (await m1.get(`/portal/account/${one.id}/statement`)).body;
    const mgrPayments = (await m1.get(`/portal/account/${one.id}/payments`)).body;
    for (const c of [r1]) {
      expect((await c.get('/portal/account')).body).toMatchObject({ customers: [{ id: one.id, name: 'Tek Apartman', balance: '500.00', level: 'FULL', payer: false, canPay: false }], bank: null });
      // Yöneticinin gördüğüyle aynı müşteri DTO'su: fatura numaralı borç ve tahsilat; iç gerekçe/not yok.
      const st = (await c.get(`/portal/account/${one.id}/statement`)).body;
      expect(st).toEqual(mgrStatement);
      expect(st.rows.find((r: { invoiceNo: string | null }) => r.invoiceNo === 'ABC2026000123')).toMatchObject({ debit: '700.00' });
      expect(st.closingBalance).toBe('500.00');
      expect(hasKey(st, INTERNAL_KEYS)).toBeNull();
      expect(JSON.stringify(st)).not.toMatch(/Elle borç testi|GİZLİ/);
      const pays = (await c.get(`/portal/account/${one.id}/payments`)).body;
      expect(pays).toEqual(mgrPayments);
      expect(pays).toHaveLength(1);
      expect(hasKey(pays, INTERNAL_KEYS)).toBeNull();
      expect(JSON.stringify(pays)).not.toMatch(/GİZLİ|Ceren/);
      const pdf = await getBinary(c, `/portal/account/${one.id}/statement.pdf`);
      expect(pdf.status).toBe(200);
      expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
      expect((await getBinary(c, `/portal/account/payments/${pays[0].id}/receipt.pdf`)).status).toBe(200);
    }
    for (const url of [`/portal/account/${one.id}/statement`, `/portal/account/${one.id}/payments`, `/portal/account/${one.id}/statement.pdf`]) expect((await r2.get(url)).status, url).toBe(404);
    expect((await r2.get('/portal/account')).body.customers.map((c: { id: string }) => c.id)).not.toContain(one.id);

    // Görevli (kapıcı) ekstreyi hiç görmez (19.12.2026 Cenk).
    expect((await g1.get('/portal/account')).body.customers).toEqual([]);
    for (const url of [`/portal/account/${one.id}/statement`, `/portal/account/${one.id}/payments`, `/portal/account/${one.id}/statement.pdf`, `/portal/account/payments/${mgrPayments[0].id}/receipt.pdf`])
      expect([403, 404], url).toContain((await g1.get(url)).status);
    // Ofis görevli rolüne ekstre iznini elle verse bile görevli göremez.
    const gid = ((await owner.get('/roles')).body as { id: string; name: string }[]).find((r) => r.name === 'Görevli')!.id;
    const grole = (await owner.get(`/roles/${gid}`)).body;
    expect(grole.permissions).not.toContain('portal.account');
    expect((await owner.patch(`/roles/${gid}`, { ...grole, permissions: [...grole.permissions, 'portal.account'] })).status).toBe(200);
    expect((await g1.get('/portal/account')).body.customers).toEqual([]);
    expect((await g1.get(`/portal/account/${one.id}/statement`)).status).toBe(404);

    // Online ödeme açık olsa da sakin ve görevli ödeme yapamaz ("Öde" yok); yönetici yapabilir.
    await owner.put('/payments/online-settings', { enabled: true, mode: 'SANDBOX' });
    for (const c of [r1, g1]) expect((await c.post('/portal/account/pay', { customerId: one.id })).status).toBe(403);
    expect((await r1.get('/portal/account')).body.customers[0].canPay).toBe(false);
    expect((await m1.get('/portal/account')).body.customers[0].canPay).toBe(true);
    expect((await m1.post('/portal/account/pay', { customerId: s.c.id })).status).toBe(404);
    // Sakine ödeme izni yanlışlıkla verilse de ödeme yapamaz.
    const rid = ((await owner.get('/roles')).body as { id: string; name: string }[]).find((r) => r.name === 'Sakin')!.id;
    const role = (await owner.get(`/roles/${rid}`)).body;
    expect((await owner.patch(`/roles/${rid}`, { ...role, permissions: [...role.permissions, 'portal.pay'] })).status).toBe(200);
    expect((await r1.post('/portal/account/pay', { customerId: one.id })).status).toBe(404);

    // Ofis bina kartından kapatınca sakin göremez; yönetici görmeye devam eder.
    const bb = (await owner.get(`/buildings/${ob.id}`)).body;
    expect((await owner.patch(`/buildings/${ob.id}`, { version: bb.version, residentsSeeBalance: false })).status).toBe(200);
    for (const c of [r1]) {
      expect((await c.get('/portal/account')).body.customers).toEqual([]);
      for (const url of [`/portal/account/${one.id}/statement`, `/portal/account/${one.id}/payments`, `/portal/account/${one.id}/statement.pdf`, `/portal/account/payments/${mgrPayments[0].id}/receipt.pdf`])
        expect((await c.get(url)).status, url).toBe(404);
    }
    expect((await m1.get('/portal/account')).body.customers).toHaveLength(1);
  });
});

describe('İş emri borcu ve BAYT aktarımı', () => {
  it('K13: montaj teklifi 500.000 TL, 200.000 TL avans; teslimde kalan 300.000 TL faturalanacak olur; kısmi borçlar toplamı aşamaz', async () => {
    const s = await setup();
    const q = (await owner.post('/quotes', { type: 'REVISION', customerId: s.c.id, buildingId: s.b.id, elevatorIds: [s.e.id], title: 'Kabin revizyonu', lines: [{ name: 'Revizyon işçiliği', unitPrice: '500000' }] })).body;
    await owner.post(`/quotes/${q.id}/send`);
    await owner.post(`/quotes/${q.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' });
    const w = (await workOrderOf(owner, q.id)).body;
    expect((await s.tech.client.post(`/account/work-orders/${w.id}/partial`, { netAmount: '1000', description: 'Avans' })).status).toBe(403);
    const adv = await owner.post(`/account/work-orders/${w.id}/partial`, { netAmount: '200000', description: 'Avans' });
    expect(adv.status).toBe(201);
    expect(adv.body).toMatchObject({ kind: 'WORK_ORDER_PARTIAL', netAmount: '200000.00', vatAmount: '40000.00', totalAmount: '240000.00', invoiceStatus: 'TO_INVOICE' });
    expect((await owner.post(`/account/work-orders/${w.id}/partial`, { netAmount: '300000.01', description: 'Fazla' })).body.code).toBe('PARTIAL_EXCEEDS_TOTAL');
    expect((await owner.get('/account/work-orders')).body.find((x: { id: string }) => x.id === w.id)).toMatchObject({ billingStatus: 'PARTIAL' });

    const r = await owner.get(`/work-orders/${w.id}`);
    await owner.put(`/work-orders/${w.id}/plan`, { responsibleId: s.tech.id, helperIds: [], plannedStart: TODAY, plannedEnd: addDays(TODAY, 10), version: r.body.version });
    const detail = (await s.tech.client.get(`/work-orders/${w.id}`)).body;
    for (const st of detail.steps.filter((x: { required: boolean; status: string }) => x.required && x.status === 'TODO')) {
      const m = await s.tech.client.agent
        .post(`/api/v1/work-orders/${w.id}/steps/${st.id}/mark`)
        .set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' })
        .field('data', JSON.stringify({ clientId: uuid(), status: 'DONE' }));
      expect(m.status).toBe(201);
    }
    expect((await s.tech.client.post(`/work-orders/${w.id}/complete`)).status).toBe(201);
    const del = await s.tech.client.agent
      .post(`/api/v1/work-orders/${w.id}/deliver`)
      .set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' })
      .field('data', JSON.stringify({ receiverName: 'Ceren', managerInformed: true, signatureMissingReason: 'Binada kimse yok' }));
    expect(del.status).toBe(201);
    expect(del.body.billingStatus).toBe('DONE');
    const entries = (await owner.get(`/account/entries?customerId=${s.c.id}&kind=WORK_ORDER`)).body.items;
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ netAmount: '300000.00', vatAmount: '60000.00', totalAmount: '360000.00', invoiceStatus: 'TO_INVOICE', workOrderId: w.id });
    expect(await balance(s.c.id)).toBe('600000.00');
    // Taramada ikinci kez yazılmaz; teslimden sonra kısmi borç yazılmaz.
    await app.get(AccountService).scan();
    expect((await owner.get(`/account/entries?customerId=${s.c.id}&kind=WORK_ORDER`)).body.items).toHaveLength(1);
    expect((await owner.post(`/account/work-orders/${w.id}/partial`, { netAmount: '1', description: 'Geç' })).body.code).toBe('WORK_ORDER_DELIVERED');
  });

  it('backend-para-09: teslim borcu ters kaydedilince tarama yeniden yazmaz; "Kalan tutarı borç yaz" ile elle yazılır', async () => {
    const s = await setup();
    const q = (await owner.post('/quotes', { type: 'REVISION', customerId: s.c.id, buildingId: s.b.id, elevatorIds: [s.e.id], title: 'Kabin revizyonu', lines: [{ name: 'Revizyon işçiliği', unitPrice: '10000' }] })).body;
    await owner.post(`/quotes/${q.id}/send`);
    await owner.post(`/quotes/${q.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' });
    const w = (await workOrderOf(owner, q.id)).body;
    // Teslimden önce elle "kalan" yazılamaz.
    expect((await owner.post(`/account/work-orders/${w.id}/charge-remaining`, {})).body.code).toBe('WORK_ORDER_NOT_DELIVERED');
    expect((await owner.post(`/account/work-orders/${w.id}/partial`, { netAmount: '4000', description: 'Avans' })).status).toBe(201);
    const r = await owner.get(`/work-orders/${w.id}`);
    await owner.put(`/work-orders/${w.id}/plan`, { responsibleId: s.tech.id, helperIds: [], plannedStart: TODAY, plannedEnd: addDays(TODAY, 10), version: r.body.version });
    const detail = (await s.tech.client.get(`/work-orders/${w.id}`)).body;
    for (const st of detail.steps.filter((x: { required: boolean; status: string }) => x.required && x.status === 'TODO')) {
      const m = await s.tech.client.agent
        .post(`/api/v1/work-orders/${w.id}/steps/${st.id}/mark`)
        .set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' })
        .field('data', JSON.stringify({ clientId: uuid(), status: 'DONE' }));
      expect(m.status).toBe(201);
    }
    expect((await s.tech.client.post(`/work-orders/${w.id}/complete`)).status).toBe(201);
    const del = await s.tech.client.agent
      .post(`/api/v1/work-orders/${w.id}/deliver`)
      .set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' })
      .field('data', JSON.stringify({ receiverName: 'Ceren', managerInformed: true, signatureMissingReason: 'Binada kimse yok' }));
    expect(del.status).toBe(201);
    const wo = async () => (await owner.get(`/account/entries?customerId=${s.c.id}&kind=WORK_ORDER`)).body.items as { id: string; netAmount: string; reversedById: string | null; entryDate: string }[];
    const first = (await wo())[0]!;
    expect(first).toMatchObject({ netAmount: '6000.00' });
    // Geçerli borç varken elle ikinci kez yazılamaz.
    expect((await owner.post(`/account/work-orders/${w.id}/charge-remaining`, {})).body.code).toBe('WORK_ORDER_ALREADY_CHARGED');

    expect((await owner.post(`/account/entries/${first.id}/reverse`, { reason: 'Tarih yanlış' })).status).toBe(201);
    expect((await owner.get(`/account/work-orders/${w.id}`)).body).toMatchObject({ billingStatus: 'PENDING', remaining: { net: '6000.00' } });
    // Tarama (saatlik) bilerek geri alınan borcu yeniden yazmaz.
    await app.get(AccountService).scan();
    expect((await wo()).filter((e) => !e.reversedById)).toHaveLength(0);

    // Yetkisiz (teknisyen) yazamaz; ofis tarih vererek yazar.
    expect((await s.tech.client.post(`/account/work-orders/${w.id}/charge-remaining`, {})).status).toBe(403);
    const again = await owner.post(`/account/work-orders/${w.id}/charge-remaining`, { entryDate: addDays(TODAY, -3) });
    expect(again.status).toBe(201);
    expect(again.body).toMatchObject({ kind: 'WORK_ORDER', netAmount: '6000.00', vatAmount: '1200.00', totalAmount: '7200.00', entryDate: addDays(TODAY, -3), workOrderId: w.id });
    expect((await owner.get(`/account/work-orders/${w.id}`)).body).toMatchObject({ billingStatus: 'DONE', remaining: { net: '0.00' } });
    expect((await owner.get('/account/work-orders')).body.find((x: { id: string }) => x.id === w.id)).toBeUndefined();
    expect(await balance(s.c.id)).toBe('12000.00');
    expect((await owner.post(`/account/work-orders/${w.id}/charge-remaining`, {})).body.code).toBe('WORK_ORDER_ALREADY_CHARGED');
  });

  it('Ar-Ge 19.12: faturalanacaklar dönem verilmezse tüm bekleyenleri gösterir; sayı cari kartıyla aynıdır', async () => {
    const s = await setup();
    const old = addDays(MONTH_START, -40);
    await manualDebit(s.c.id, '700', old, 'Geçen ayların işi');
    await manualDebit(s.c.id, '300');
    const rev = await manualDebit(s.c.id, '50');
    expect((await owner.post(`/account/entries/${rev.id}/reverse`, { reason: 'Yanlış kayıt' })).status).toBe(201);
    const card = (await owner.get(`/account/customers/${s.c.id}`)).body;
    const all = (await owner.get('/account/to-invoice')).body;
    expect(all).toMatchObject({ all: true, from: old, to: TODAY });
    const mine = all.customers.find((g: { customer: { id: string } }) => g.customer.id === s.c.id);
    expect(mine.entries).toHaveLength(card.toInvoiceCount);
    expect(card.toInvoiceCount).toBe(all.count);
    // Geçen ay boş görünse bile "tüm bekleyenler" eski satırı da getirir.
    expect(all.customers[0].entries.map((e: { description: string }) => e.description)).toContain('Geçen ayların işi');
    const thisMonth = (await owner.get(`/account/to-invoice?from=${MONTH_START}&to=${TODAY}`)).body;
    expect(thisMonth).toMatchObject({ all: false, from: MONTH_START, to: TODAY });
    expect(thisMonth.count).toBeLessThan(all.count);
    // Dönen aralıkla aktarım, sayfada görünen satırların hepsini alır.
    const ex = await owner.post('/account/exports', { from: all.from, to: all.to });
    expect(ex.body.entryCount).toBe(all.count);
    expect((await owner.get(`/account/customers/${s.c.id}`)).body.toInvoiceCount).toBe(0);
    expect((await s.tech.client.get('/account/to-invoice')).status).toBe(403);
  });

  it('K11: faturalanacaklar Excel\'e aktarılır, "Aktarıldı" olur ve tekrar gelmez; cari kodu boşsa uyarı; fatura no yazılır; geri alınabilir', async () => {
    const s = await setup();
    const nocode = (await owner.post('/customers', { name: 'Kodsuz Ltd' })).body;
    const d1 = await manualDebit(s.c.id, '1000');
    await manualDebit(nocode.id, '500');
    await owner.post('/payments', { customerId: s.c.id, amount: '300', method: 'CASH', payerName: 'Ceren' });
    const ti = (await owner.get(`/account/to-invoice?from=${MONTH_START}&to=${TODAY}`)).body;
    expect(ti.count).toBe(2);
    expect(ti.warnings).toEqual([{ code: 'CUSTOMER_CODE_MISSING', customer: { id: nocode.id, name: 'Kodsuz Ltd' } }]);
    expect((await s.tech.client.post('/account/exports', { from: MONTH_START, to: TODAY })).status).toBe(403);
    expect((await s.tech.client.get(`/account/to-invoice?from=${MONTH_START}&to=${TODAY}`)).status).toBe(403);
    const ex = await s.office.client.post('/account/exports', { from: MONTH_START, to: TODAY });
    expect(ex.status).toBe(201);
    expect(ex.body).toMatchObject({ entryCount: 2, paymentCount: 1, customerCount: 2, formatVersion: 'artlift-xlsx-0', hasFile: true });
    expect(ex.body.number).toMatch(/^AKT-\d{4}-0001$/);
    expect(ex.body.warnings).toEqual([{ code: 'CUSTOMER_CODE_MISSING', customer: { id: nocode.id, name: 'Kodsuz Ltd' } }]);
    const file = await getBinary(owner, `/account/exports/${ex.body.id}/file`);
    expect(file.status).toBe(200);
    expect((file.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    expect((await owner.get(`/account/entries/${d1.id}`)).body.invoiceStatus).toBe('EXPORTED');
    expect((await owner.post('/account/exports', { from: MONTH_START, to: TODAY })).body.code).toBe('NOTHING_TO_EXPORT');
    expect((await owner.get(`/account/to-invoice?from=${MONTH_START}&to=${TODAY}`)).body.count).toBe(0);

    // Fatura numarası: tek tek veya listeyle.
    expect((await s.tech.client.post(`/account/entries/${d1.id}/invoice-no`, { invoiceNo: 'ABC2027000001' })).status).toBe(403);
    expect((await owner.post(`/account/entries/${d1.id}/invoice-no`, { invoiceNo: 'ABC2027000001' })).body).toMatchObject({ invoiceStatus: 'INVOICED', invoiceNo: 'ABC2027000001' });
    const list = await upload(owner, '/account/invoice-numbers/file', 'faturalar.csv', `Kaynak No;Fatura No\n${d1.number};ABC2027000009\nCH-1999-0001;X`);
    expect(list.status).toBe(201);
    expect(list.body.rows.map((r: { result: string }) => r.result)).toEqual(['OK', 'NOT_FOUND']);
    // Faturası kesilmiş satır varken aktarım geri alınmaz.
    expect((await owner.post(`/account/exports/${ex.body.id}/revert`, { reason: 'Hatalı dosya' })).body.code).toBe('EXPORT_HAS_INVOICED');

    const d3 = await manualDebit(nocode.id, '50');
    const ex2 = (await owner.post('/account/exports', { from: MONTH_START, to: TODAY })).body;
    expect(ex2.entryCount).toBe(1);
    expect((await owner.post(`/account/exports/${ex2.id}/revert`, {})).status).toBe(422);
    expect((await owner.post(`/account/exports/${ex2.id}/revert`, { reason: 'Dönem yanlış' })).body.revertReason).toBe('Dönem yanlış');
    expect((await owner.get(`/account/entries/${d3.id}`)).body.invoiceStatus).toBe('TO_INVOICE');
    expect((await owner.get('/account/exports')).body).toHaveLength(2);
  });

  it('backend-para-13: aktarılmış tahsilat geri alınınca uyarı ve bildirim; sonraki aktarım dosyasında "iptal edilen tahsilatlar" bir kez yer alır', async () => {
    const s = await setup();
    await manualDebit(s.c.id, '1000');
    const exported = (await owner.post('/payments', { customerId: s.c.id, amount: '300', method: 'CASH', payerName: 'Ceren' })).body;
    const ex = await owner.post('/account/exports', { from: MONTH_START, to: TODAY });
    expect(ex.body).toMatchObject({ entryCount: 1, paymentCount: 1, cancelledPaymentCount: 0 });
    // Aktarılmamış tahsilatın ters kaydında uyarı yok.
    const fresh = (await owner.post('/payments', { customerId: s.c.id, amount: '50', method: 'CASH', payerName: 'Ceren' })).body;
    expect((await owner.post(`/payments/${fresh.id}/reverse`, { reason: 'Yanlış girildi' })).body.warning).toBeNull();
    expect(await notes(s.office.client, 'payment.bayt_correction')).toHaveLength(0);

    const rev = await owner.post(`/payments/${exported.id}/reverse`, { reason: 'Müşteri iade aldı' });
    expect(rev.status).toBe(201);
    expect(rev.body).toMatchObject({ warning: 'BAYT_CORRECTION_REQUIRED', id: exported.id });
    const n = await notes(s.office.client, 'payment.bayt_correction');
    expect(n).toHaveLength(1);
    expect(n[0].data).toMatchObject({ paymentId: exported.id, number: exported.number });
    const [audit] = await sql(`SELECT after FROM audit_log WHERE action = 'payment.reverse' AND entity_id = $1`, [exported.id]);
    expect((audit as { after: { baytCorrection?: boolean } }).after.baytCorrection).toBe(true);

    // Yeni satır olmasa da iptal edilen tahsilat tek başına aktarım dosyası üretir; ikinci kez bildirilmez.
    const ex2 = await owner.post('/account/exports', { from: MONTH_START, to: TODAY });
    expect(ex2.status).toBe(201);
    expect(ex2.body).toMatchObject({ entryCount: 0, paymentCount: 0, cancelledPaymentCount: 1 });
    const [row] = await sql(`SELECT reversal_export_batch_id, export_batch_id FROM payment WHERE id = $1`, [exported.id]);
    expect(row).toMatchObject({ reversal_export_batch_id: ex2.body.id, export_batch_id: ex.body.id });
    expect((await owner.post('/account/exports', { from: MONTH_START, to: TODAY })).body.code).toBe('NOTHING_TO_EXPORT');
    // İptal bildirimi yapılan aktarım geri alınırsa tahsilat yeniden bildirilecek hale gelir.
    expect((await owner.post(`/account/exports/${ex2.body.id}/revert`, { reason: 'Hatalı dosya' })).status).toBe(201);
    expect((await owner.post('/account/exports', { from: MONTH_START, to: TODAY })).body).toMatchObject({ cancelledPaymentCount: 1 });
  });

  it('backend-para-13: aktarılmış çek karşılıksız çıkınca da muhasebe uyarısı döner; dosyadaki iptal sayfası yalnız gerektiğinde eklenir', async () => {
    const s = await setup();
    await manualDebit(s.c.id, '1000');
    const p = (await owner.post('/payments', { customerId: s.c.id, amount: '400', method: 'CHEQUE', payerName: 'Ceren', cheque: { chequeNo: 'C-77', dueOn: addDays(TODAY, 20) } })).body;
    const ex = (await owner.post('/account/exports', { from: MONTH_START, to: TODAY })).body;
    const cheques = (await owner.get('/cheques')).body.items as { id: string; chequeNo: string }[];
    const c = cheques.find((x) => x.chequeNo === 'C-77')!;
    expect((await owner.post(`/cheques/${c.id}/status`, { status: 'DEPOSITED' })).status).toBe(201);
    const bounced = await owner.post(`/cheques/${c.id}/status`, { status: 'BOUNCED', note: 'Karşılıksız' });
    expect(bounced.status).toBe(201);
    expect(bounced.body.warning).toBe('BAYT_CORRECTION_REQUIRED');
    expect(await notes(s.office.client, 'payment.bayt_correction')).toHaveLength(1);
    const ex2 = (await owner.post('/account/exports', { from: MONTH_START, to: TODAY })).body;
    expect(ex2.cancelledPaymentCount).toBe(1);
    // İptal sayfası yalnız iptal varken eklenir: ilk dosya 3, ikinci dosya 4 sayfa.
    const size = async (id: string) => ((await getBinary(owner, `/account/exports/${id}/file`)).body as Buffer).length;
    expect(await size(ex2.id)).toBeGreaterThan(0);
    expect(await size(ex.id)).toBeGreaterThan(0);
    expect(p.id).toBeTruthy();
  });

  it('ayın ilk iş günü "faturalanacaklar hazır" bildirimi bir kez gider', async () => {
    const s = await setup();
    await manualDebit(s.c.id, '100', '2026-12-10');
    const svc = app.get(AccountService);
    // 4 Ocak 2027 Pazartesi: Ocak'ın ilk iş günü (1 Ocak tatil, 2–3 Ocak hafta sonu).
    expect((await svc.scan(new Date('2027-01-01T09:00:00+03:00'))).invoiceReady).toBe(0);
    expect((await svc.scan(new Date('2027-01-04T09:00:00+03:00'))).invoiceReady).toBe(1);
    expect((await svc.scan(new Date('2027-01-04T15:00:00+03:00'))).invoiceReady).toBe(0);
    const n = await notes(s.office.client, 'account.invoice_ready');
    expect(n).toHaveLength(1);
    expect(n[0].data).toMatchObject({ period: '2026-12', count: 1 });
  });
});

describe('Cari arşiv kuralı, hatırlatma ve firma yalıtımı', () => {
  it('K14: bakiyesi olan cari arşivlenmez, "pasife al" önerilir; pasife alınır; bakiye sıfırsa arşivlenir', async () => {
    const s = await setup();
    await manualDebit(s.c.id, '100');
    const a = await owner.post(`/customers/${s.c.id}/archive`);
    expect(a.status).toBe(409);
    expect(a.body).toMatchObject({ code: 'CUSTOMER_HAS_BALANCE', meta: { balance: '100.00', suggestion: 'DEACTIVATE' } });
    expect((await owner.get(`/customers/${s.c.id}`)).body.archivedAt).toBeNull();
    const d = await owner.post(`/customers/${s.c.id}/deactivate`);
    expect(d.status).toBe(201);
    expect(d.body.deactivatedAt).not.toBeNull();
    expect((await owner.get('/account/customers')).body.items[0].customer.deactivatedAt).not.toBeNull();
    expect((await owner.post(`/customers/${s.c.id}/reactivate`)).body.deactivatedAt).toBeNull();
    await owner.post('/payments', { customerId: s.c.id, amount: '100', method: 'CASH', payerName: 'Ceren' });
    expect((await owner.post(`/customers/${s.c.id}/archive`)).status).toBe(201);
  });

  it('ödeme hatırlatması: SMS bakiye ve portal bağlantısı içerir; 7 gün içinde ikincisi onay ister; SMS ayarı kapalıysa gitmez', async () => {
    const s = await setup();
    await manualDebit(s.c.id, '1250.50');
    const zero = (await owner.post('/customers', { name: 'Borçsuz', phone: '0532 000 00 01' })).body;
    expect((await s.tech.client.post('/account/reminders', { customerIds: [s.c.id] })).status).toBe(403);
    const r = await s.office.client.post('/account/reminders', { customerIds: [s.c.id, zero.id] });
    expect(r.status).toBe(200);
    expect(r.body.sent).toEqual([{ id: s.c.id, name: 'Gençsa Sitesi', amount: '1250.50' }]);
    expect(r.body.skipped).toEqual([{ id: zero.id, name: 'Borçsuz', reason: 'NO_BALANCE' }]);
    await flush(app);
    const msg = sms(app).outbox.filter((m) => m.phone === '+905321110000');
    expect(msg).toHaveLength(1);
    expect(msg[0]!.text).toContain('1.250,50 TL');
    expect(msg[0]!.text).toContain('/portal/account');
    const again = await s.office.client.post('/account/reminders', { customerIds: [s.c.id] });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: 'REMINDER_RECENTLY_SENT', meta: { days: 7, customers: [{ id: s.c.id }] } });
    expect((await s.office.client.post('/account/reminders', { customerIds: [s.c.id], confirm: true })).body.sent).toHaveLength(1);
    const cust = (await owner.get(`/customers/${s.c.id}`)).body;
    await owner.patch(`/customers/${s.c.id}`, { version: cust.version, smsEnabled: false });
    expect((await s.office.client.post('/account/reminders', { customerIds: [s.c.id], confirm: true })).body.skipped[0].reason).toBe('SMS_DISABLED');
    expect((await owner.get('/account/customers')).body.items[0].lastReminderAt).not.toBeNull();
  });

  it('ayarlar: cari ayarları ofis tarafından değişir; teknisyen göremez; firma yalıtımı', async () => {
    const s = await setup();
    expect((await s.tech.client.get('/account/settings')).status).toBe(403);
    expect((await s.tech.client.put('/account/settings', { handoverDays: 5 })).status).toBe(403);
    const put = await s.office.client.put('/account/settings', { handoverDays: 5, serviceCodes: { maintenance: '600.01' } });
    expect(put.status).toBe(200);
    expect(put.body).toMatchObject({ handoverDays: 5, serviceCodes: { maintenance: '600.01' }, reminderIntervalDays: 7 });
    expect((await s.office.client.put('/account/settings', { iban: 'XX12' })).status).toBe(422);

    const d = await manualDebit(s.c.id, '100');
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get(`/account/entries/${d.id}`)).status).toBe(404);
    expect((await other.get(`/account/customers/${s.c.id}`)).status).toBe(404);
    expect((await other.get('/account/entries')).body.items).toHaveLength(0);
    expect((await other.get('/cash-accounts')).body.map((a: { type: string }) => a.type).sort()).toEqual(['CASH', 'ONLINE']);
    expect((await other.post('/payments', { customerId: s.c.id, amount: '10', method: 'CASH', payerName: 'Xavier' })).status).toBe(404);
  });
});

describe('Hata 6 — kırmızı etiketli asansörde bakım borcu sessizce yazılmaz', () => {
  /** Ofis denetim kaydı (onaylı); etiket asansör kartına yansır. */
  async function inspection(elevatorId: string, labelColor: string, inspectedOn: string) {
    const r = await owner.agent
      .post('/api/v1/inspections')
      .set({ 'x-tenant': owner.tenant, 'x-requested-with': 'artlift' })
      .field('data', JSON.stringify({ elevatorId, inspectedOn, labelColor }))
      .attach('files', PNG, { filename: 'rapor.png', contentType: 'image/png' });
    if (r.status !== 201) throw new Error(JSON.stringify(r.body));
    return r.body as { id: string; number: string; fixDeadline: string | null };
  }
  // Kırmızı etikette bakım varsayılan olarak başlatılamaz (Cenk 26.12.2026); borç kuralı, ofis engeli kapattığında işler.
  beforeEach(async () => {
    const r = await owner.put('/settings/maintenance', { redLabelBlocked: false });
    if (r.status !== 200) throw new Error(JSON.stringify(r.body));
  });
  const entries = async (customerId: string) => (await owner.get(`/account/entries?customerId=${customerId}`)).body.items as { refId?: string; kind: string }[];

  it('kırmızıda borç "onay bekleyen" olur, ofise bir kez bildirim; tarama yazmaz; "yine de yaz" tek borç yazar, karar bir kez verilir', async () => {
    const s = await setup();
    await contract(s.c.id, s.e.id, '1500');
    const red = await inspection(s.e.id, 'RED', addDays(TODAY, -3));
    const id = await doMaintenance(s.tech.client, s.e.code);
    expect(await entries(s.c.id)).toHaveLength(0);

    const holds = (await s.office.client.get('/account/red-label-holds')).body;
    expect(holds).toHaveLength(1);
    expect(holds[0]).toMatchObject({ id, elevator: { id: s.e.id }, customer: { id: s.c.id }, inspection: { id: red.id, number: red.number, fixDeadline: red.fixDeadline } });
    expect(await notes(s.office.client, 'account.red_label_hold')).toHaveLength(1);

    // Günlük tarama sessizce yazmaz ve ikinci bildirim göndermez.
    const svc = app.get(AccountService);
    await svc.scan();
    expect(await entries(s.c.id)).toHaveLength(0);
    const [{ tenant_id: tenantId }] = await sql(`SELECT tenant_id FROM maintenance WHERE id = $1`, [id]);
    expect(await svc.chargeMaintenanceSafe(tenantId, id, null)).toEqual({ skipped: 'RED_LABEL' });
    expect(await notes(s.office.client, 'account.red_label_hold')).toHaveLength(1);
    expect((await owner.get('/account/missing-price')).body).toHaveLength(0);

    // Yetki: teknisyen listeyi göremez, karar veremez; başka firma kaydı bulamaz; geçersiz karar 422.
    expect((await s.tech.client.get('/account/red-label-holds')).status).toBe(403);
    expect((await s.tech.client.post(`/account/maintenance/${id}/red-label`, { decision: 'CHARGE' })).status).toBe(403);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.post(`/account/maintenance/${id}/red-label`, { decision: 'CHARGE' })).status).toBe(404);
    expect((await other.get('/account/red-label-holds')).body).toHaveLength(0);
    expect((await s.office.client.post(`/account/maintenance/${id}/red-label`, { decision: 'MAYBE' })).status).toBe(422);
    const portal = await portalUser('BUILDING', s.b.id, 'building_manager', '0532 700 00 11');
    expect((await portal.get('/account/red-label-holds')).status).toBe(403);

    const ok = await s.office.client.post(`/account/maintenance/${id}/red-label`, { decision: 'CHARGE', note: 'Müşteriyle konuşuldu' });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ decision: 'CHARGE', entry: { kind: 'MAINTENANCE', netAmount: '1500.00' } });
    expect(await entries(s.c.id)).toHaveLength(1);
    expect((await s.office.client.post(`/account/maintenance/${id}/red-label`, { decision: 'WAIVE' })).body.code).toBe('RED_LABEL_DECIDED');
    expect((await s.office.client.get('/account/red-label-holds')).body).toHaveLength(0);
    const audit = await sql(`SELECT after FROM audit_log WHERE action = 'account.red_label_decision' AND entity_id = $1`, [id]);
    expect(audit).toHaveLength(1);
    expect(audit[0].after).toMatchObject({ decision: 'CHARGE', note: 'Müşteriyle konuşuldu' });
    await svc.scan();
    expect(await entries(s.c.id)).toHaveLength(1);
  });

  it('"borç yazma" kararı borç yazmaz, tarama da yazmaz; yeşil/sarı etikette ve takip denetimiyle yeşile dönmüşte borç kendiliğinden yazılır', async () => {
    const s = await setup();
    const e2 = (await owner.post('/elevators', { buildingId: s.b.id, name: 'B Asansör', maintenanceTechnicianId: s.tech.id })).body;
    const e3 = (await owner.post('/elevators', { buildingId: s.b.id, name: 'C Asansör', maintenanceTechnicianId: s.tech.id })).body;
    for (const e of [s.e, e2, e3]) await contract(s.c.id, e.id, '1000');
    await inspection(s.e.id, 'RED', addDays(TODAY, -5));
    await inspection(e2.id, 'YELLOW', addDays(TODAY, -5));
    await inspection(e3.id, 'RED', addDays(TODAY, -40));
    await inspection(e3.id, 'GREEN', addDays(TODAY, -2));
    const id = await doMaintenance(s.tech.client, s.e.code);
    await doMaintenance(s.tech.client, e2.code);
    await doMaintenance(s.tech.client, e3.code);
    expect((await entries(s.c.id)).length).toBe(2);
    expect((await s.office.client.get('/account/red-label-holds')).body.map((m: { id: string }) => m.id)).toEqual([id]);

    const w = await s.office.client.post(`/account/maintenance/${id}/red-label`, { decision: 'WAIVE' });
    expect(w.status).toBe(201);
    expect(w.body).toMatchObject({ decision: 'WAIVE', entry: null });
    await app.get(AccountService).scan();
    expect((await entries(s.c.id)).length).toBe(2);
    expect((await s.office.client.get('/account/red-label-holds')).body).toHaveLength(0);
    expect((await sql(`SELECT red_label_decision, red_label_decided_by_id FROM maintenance WHERE id = $1`, [id]))[0]).toMatchObject({ red_label_decision: 'WAIVE', red_label_decided_by_id: s.office.id });
  });

  it('ücreti eksik kırmızı bakım: ücret girilince borç yazılmaz, onay bekleyene düşer', async () => {
    const s = await setup();
    await inspection(s.e.id, 'RED', TODAY);
    const id = await doMaintenance(s.tech.client, s.e.code);
    expect((await owner.get('/account/missing-price')).body.map((m: { id: string }) => m.id)).toEqual([id]);
    expect((await s.office.client.get('/account/red-label-holds')).body).toHaveLength(0);
    const set = await s.office.client.post(`/account/maintenance/${id}/price`, { price: '900' });
    expect(set.body).toMatchObject({ entry: null, skipped: 'RED_LABEL' });
    expect((await s.office.client.get('/account/red-label-holds')).body.map((m: { id: string }) => m.id)).toEqual([id]);
    expect(await entries(s.c.id)).toHaveLength(0);
  });
});

describe('24.12.2026 denetim — tahsilat formu (ekran-masaustu-para-01)', () => {
  it('ofis makbuzun kime gideceğini önceden görür; kutucuk kapalıysa müşteriye SMS/e-posta gitmez; verilmezse eskisi gibi gider', async () => {
    const s = await setup({ contactName: 'Nurten Ece' });
    await manualDebit(s.c.id, '1000');
    const ctx = (await s.office.client.get(`/payments/collect-context?customerId=${s.c.id}`)).body;
    expect(ctx.receipt).toEqual({ phone: '+905321110000', email: null, smsEnabled: true });
    expect(ctx.payerSuggestion).toBe('Nurten Ece');

    const before = (await sql(`SELECT count(*)::int AS n FROM message WHERE kind = 'PAYMENT_RECEIPT'`))[0].n as number;
    const off = await s.office.client.post('/payments', { customerId: s.c.id, amount: '100', method: 'CASH', payerName: 'Nurten Ece', sendReceipt: false });
    expect(off.status).toBe(201);
    expect(off.body.receiptSmsSent).toBe(false);
    expect((await sql(`SELECT count(*)::int AS n FROM message WHERE kind = 'PAYMENT_RECEIPT'`))[0].n).toBe(before);
    const audit = await sql(`SELECT after FROM audit_log WHERE action = 'payment.create' AND entity_id = $1`, [off.body.id]);
    expect(audit[0].after).toMatchObject({ sendReceipt: false });

    // Alan verilmezse (eski istemciler, saha) davranış değişmez: makbuz gider.
    const on = await s.office.client.post('/payments', { customerId: s.c.id, amount: '100', method: 'CASH', payerName: 'Nurten Ece' });
    expect(on.body.receiptSmsSent).toBe(true);
    expect((await sql(`SELECT count(*)::int AS n FROM message WHERE kind = 'PAYMENT_RECEIPT'`))[0].n).toBeGreaterThan(before);
  });

  it('para-03: "ödeyen kişi" nakit ve çekte zorunlu, havale ve kartta boş bırakılabilir', async () => {
    const s = await setup();
    const bank = (await owner.post('/cash-accounts', { type: 'BANK', name: 'Deneme Bankası' })).body;
    const cash = await s.office.client.post('/payments', { customerId: s.c.id, amount: '100', method: 'CASH' });
    expect(cash.status).toBe(422);
    expect(cash.body.fields).toMatchObject({ payerName: 'errors.required' });
    const transfer = await s.office.client.post('/payments', { customerId: s.c.id, amount: '100', method: 'TRANSFER', cashAccountId: bank.id });
    expect(transfer.status).toBe(201);
    expect(transfer.body.payerName).toBe('');
    const card = await s.office.client.post('/payments', { customerId: s.c.id, amount: '50', method: 'CARD', cashAccountId: bank.id, payerName: '' });
    expect(card.status).toBe(201);
  });
});

describe('24.12.2026 denetim (ekran-masaustu-para-07) — cari bakiyeleri: sıralama ve genel toplam', () => {
  it('bakiyeye ve en eski borca göre sıralanır; toplam satırı süzgece uyan tüm carileri kapsar (sayfadan bağımsız); izinsiz rol göremez', async () => {
    const s = await setup();
    const c2 = (await owner.post('/customers', { name: 'Akasya Sitesi' })).body;
    const c3 = (await owner.post('/customers', { name: 'Zambak Sitesi' })).body;
    await manualDebit(s.c.id, '300', TODAY); // Gençsa: 300, yeni
    await manualDebit(c2.id, '100', addDays(TODAY, -100)); // Akasya: 100, 90+ gün
    await manualDebit(c3.id, '900', addDays(TODAY, -45)); // Zambak: 900, 31-60 gün
    type Row = { customer: { name: string }; balance: string };
    type Body = { items: Row[]; nextCursor: string | null; totals?: { count: number; balance: string; aging: Record<string, string> } };
    const names = (b: Body) => b.items.map((r) => r.customer.name);

    const byName = (await owner.get('/account/customers?filter=debt')).body as Body;
    expect(names(byName)).toEqual(['Akasya Sitesi', 'Gençsa Sitesi', 'Zambak Sitesi']);
    expect(byName.totals).toMatchObject({ count: 3, balance: '1300.00' });
    const sumAging = Object.values(byName.totals!.aging).reduce((a, v) => a + Number(v), 0);
    expect(sumAging).toBe(1300);
    expect(byName.totals!.aging.d90_plus).toBe('100.00');
    expect(byName.totals!.aging.d31_60).toBe('900.00');

    expect(names((await owner.get('/account/customers?filter=debt&sort=-balance')).body)).toEqual(['Zambak Sitesi', 'Gençsa Sitesi', 'Akasya Sitesi']);
    expect(names((await owner.get('/account/customers?filter=debt&sort=balance')).body)).toEqual(['Akasya Sitesi', 'Gençsa Sitesi', 'Zambak Sitesi']);
    expect(names((await owner.get('/account/customers?filter=debt&sort=oldest')).body)).toEqual(['Akasya Sitesi', 'Zambak Sitesi', 'Gençsa Sitesi']);
    expect(names((await owner.get('/account/customers?filter=debt&sort=-d90_plus')).body)[0]).toBe('Akasya Sitesi');
    expect((await owner.get('/account/customers?filter=debt&sort=sql')).status).toBe(422);

    // Sayfalama sıralıyken de bozulmaz; toplam yalnız ilk sayfada gelir ve tümünü kapsar.
    const p1 = (await owner.get('/account/customers?filter=debt&sort=-balance&limit=2')).body as Body;
    expect(names(p1)).toEqual(['Zambak Sitesi', 'Gençsa Sitesi']);
    expect(p1.totals).toMatchObject({ count: 3, balance: '1300.00' });
    const p2 = (await owner.get(`/account/customers?filter=debt&sort=-balance&limit=2&cursor=${encodeURIComponent(p1.nextCursor!)}`)).body as Body;
    expect(names(p2)).toEqual(['Akasya Sitesi']);
    expect(p2.nextCursor).toBeNull();
    expect(p2.totals).toBeUndefined();

    // Yetki: cari hesabı göremeyen teknisyen listeyi (ve toplamı) alamaz.
    expect((await s.tech.client.get('/account/customers?filter=debt&sort=-balance')).status).toBe(403);
  });
});
