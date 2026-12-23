import type { INestApplication } from '@nestjs/common';
import { unzipSync } from 'fflate';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { istanbulDate } from '@artlift/shared';
import { ContractPdfService } from '../src/contracts/contract-pdf.service.js';
import { client, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';

/**
 * Ar-Ge tur 11 — portal "Belgelerim" (docs/01 "Ar-Ge tur 11", "Belgelerim:" maddeleri).
 * Rol × belge türü: yönetici hepsini; görevli yalnız bakım/arıza formu; sakin formlar + bina ayarına bağlı makbuz.
 * Sözleşme yalnız yöneticiye, kendi carisinin aktif/son sözleşmesi. Tarihler bugüne göredir.
 */

const PASS = 'Portal2026x';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const COST_KEYS = ['price', 'monthlyPrice', 'unitCost', 'cost', 'profit', 'costTotal', 'importData', 'internalNote', 'note', 'balance'];
const Y = Number(istanbulDate().slice(0, 4));
let app: INestApplication;
let owner: Client;
let tenantId: string;
let seq = 0;

beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  const r = await resetData();
  tenantId = r.a.tenantId;
  owner = await loginAs(app, OWNER.phone, OWNER.password);
});
afterAll(async () => {
  await app.close();
});

async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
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

function hasKey(o: unknown, keys: string[]): string | null {
  if (Array.isArray(o)) {
    for (const v of o) {
      const k = hasKey(v, keys);
      if (k) return k;
    }
    return null;
  }
  if (!o || typeof o !== 'object') return null;
  for (const [k, v] of Object.entries(o)) {
    if (keys.includes(k)) return k;
    const inner = hasKey(v, keys);
    if (inner) return inner;
  }
  return null;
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

/** Tamamlanmış bakım (SQL; numara ve fiyat dolu, fiyat portala hiç gitmemeli). */
async function maintenance(elevatorId: string, period: string, completedAt: Date) {
  const [r] = await sql<{ id: string }>(
    `INSERT INTO maintenance (id, tenant_id, elevator_id, period, status, completed_at, price, number, updated_at)
     VALUES (gen_random_uuid(), $1, $2, $3::date, 'COMPLETED', $4, 1234.56, $5, now()) RETURNING id`,
    [tenantId, elevatorId, period, completedAt, `BK-T-${period}-${++seq}`],
  );
  return r!.id;
}

async function resolvedFault(elevatorId: string, extra = '') {
  const r = await owner.post('/faults', { elevatorId, description: 'Kapı kapanmıyor', trapped: false, notWorking: false });
  expect(r.status).toBe(201);
  await sql(`UPDATE fault SET status = 'RESOLVED', resolved_at = now() - interval '1 hour', arrived_at = now() - interval '2 hours', internal_note = 'İÇ NOT gizli' ${extra} WHERE id = $1`, [r.body.id]);
  return r.body as { id: string; number: string };
}

async function contract(customerId: string, elevatorId: string, activate = true) {
  const c = await owner.post('/contracts', { customerId, startDate: istanbulDate(), elevators: [{ elevatorId, monthlyPrice: '1500' }] });
  if (c.status !== 201) throw new Error(JSON.stringify(c.body));
  if (activate) {
    const a = await owner.post(`/contracts/${c.body.id}/activate`);
    if (a.status !== 201) throw new Error(JSON.stringify(a.body));
  }
  return c.body as { id: string; number: string };
}

async function inspection(elevatorId: string) {
  const r = await owner.agent
    .post('/api/v1/inspections')
    .set({ 'x-tenant': owner.tenant, 'x-requested-with': 'artlift' })
    .field('data', JSON.stringify({ elevatorId, inspectedOn: istanbulDate(), labelColor: 'GREEN' }))
    .attach('files', PDF, { filename: 'rapor.pdf', contentType: 'application/pdf' });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  return r.body as { id: string; number: string };
}

/** Tek binalı cari (yönetici, görevli, sakin) + başka cari; her türden belge. */
async function scenario() {
  const c = (await owner.post('/customers', { name: 'Gül Apt. Yönetimi' })).body as { id: string };
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'Gül Apt.' })).body as { id: string };
  const e1 = (await owner.post('/elevators', { buildingId: b.id, name: 'Gül A' })).body as { id: string; code: string };
  const e2 = (await owner.post('/elevators', { buildingId: b.id, name: 'Gül B' })).body as { id: string; code: string };
  const thisMonth = `${istanbulDate().slice(0, 7)}-01`;
  const mNow = await maintenance(e1.id, thisMonth, new Date(Date.now() - 3_600_000));
  const mOld = await maintenance(e1.id, `${Y - 1}-06-01`, new Date(`${Y - 1}-06-10T09:00:00+03:00`));
  const fNow = await resolvedFault(e1.id);
  const fDeleted = await resolvedFault(e1.id, ', deleted_at = now()');
  await sql(`UPDATE elevator SET label_color = 'GREEN', label_valid_until = (now() + interval '200 days')::date WHERE id = $1`, [e1.id]);
  await sql(`INSERT INTO maintenance (id, tenant_id, elevator_id, period, status, planned_date, updated_at) VALUES (gen_random_uuid(), $1, $2, ($3::date + interval '1 month')::date, 'PLANNED', ($3::date + interval '1 month 4 days')::date, now())`, [tenantId, e2.id, thisMonth]);
  // Sözleşmeler: e2'de eski (süresi dolmuş), e1'de aktif, e2'de taslak.
  const old = await contract(c.id, e2.id);
  await sql(`UPDATE contract SET status = 'EXPIRED', start_date = start_date - interval '2 years', end_date = start_date - interval '1 year' WHERE id = $1`, [old.id]);
  await sql(`UPDATE contract_elevator SET removed_on = now()::date WHERE contract_id = $1`, [old.id]).catch(() => undefined);
  const active = await contract(c.id, e1.id);
  const draft = await contract(c.id, e2.id, false);
  const pay = await owner.post('/payments', { customerId: c.id, amount: '750', method: 'CASH', payerName: 'Yönetici Ceren', note: 'GİZLİ TAHSİLAT NOTU' });
  expect(pay.status).toBe(201);
  const insp = await inspection(e1.id);

  // Başka cari (başka bina): hiçbir rol görmez.
  const oc = (await owner.post('/customers', { name: 'Başka Site' })).body as { id: string };
  const ob = (await owner.post('/buildings', { customerId: oc.id, name: 'Başka Blok' })).body as { id: string };
  const oe = (await owner.post('/elevators', { buildingId: ob.id, name: 'Başka asansör' })).body as { id: string };
  const om = await maintenance(oe.id, thisMonth, new Date(Date.now() - 3_600_000));
  const ok = await contract(oc.id, oe.id);
  const of = await resolvedFault(oe.id);

  const manager = await portalUser('BUILDING', b.id, 'building_manager', '0532 710 00 01');
  const staff = await portalUser('BUILDING', b.id, 'building_staff', '0532 710 00 02');
  const resident = await portalUser('BUILDING', b.id, 'resident', '0532 710 00 03');
  return { c, b, e1, e2, mNow, mOld, fNow, fDeleted, old, active, draft, pay: pay.body as { id: string }, insp, other: { c: oc, b: ob, e: oe, m: om, k: ok, f: of }, manager, staff, resident };
}

describe('Belgelerim: rol bazında görünürlük', () => {
  it('yönetici tüm türleri görür; görevli yalnız bakım/arıza formu; sakin formlar + makbuz (bina ayarına bağlı); başka cari yok; maliyet yok', async () => {
    const s = await scenario();

    const m = await s.manager.get(`/portal/documents?year=${Y}`);
    expect(m.status).toBe(200);
    expect(m.body.year).toBe(Y);
    expect(m.body.maintenance.map((x: { id: string }) => x.id)).toEqual([s.mNow]);
    expect(m.body.faults.map((x: { id: string }) => x.id)).toEqual([s.fNow.id]);
    expect(m.body.receipts.payments.map((x: { id: string }) => x.id)).toEqual([s.pay.id]);
    expect(m.body.receipts.statements).toEqual([{ customerId: s.c.id, customer: 'Gül Apt. Yönetimi', from: `${Y}-01-01`, to: istanbulDate() }]);
    expect(m.body.inspections.map((x: { id: string }) => x.id)).toEqual([s.insp.id]);
    expect(m.body.inspections[0].files).toHaveLength(1);
    expect(m.body.contracts.map((x: { id: string }) => x.id)).toEqual([s.active.id]);
    expect(m.body.scorecards.cards.map((x: { period: string }) => x.period)).toEqual(['ytd', '12m']);
    expect(m.body.scorecards.monthly).toEqual([{ buildingId: s.b.id, building: 'Gül Apt.', month: istanbulDate().slice(0, 7) }]);
    // Üst bilgi: sonraki bakım (gün verilmiş) ve etiket.
    const h = new Map((m.body.header.elevators as { id: string; nextMaintenance: { date: string | null } | null; label: { color: string; status: string } }[]).map((e) => [e.id, e]));
    expect(h.get(s.e1.id)!.label).toMatchObject({ color: 'GREEN', status: 'VALID' });
    expect(h.get(s.e2.id)!.nextMaintenance?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(h.has(s.other.e.id)).toBe(false);
    expect(hasKey(m.body, COST_KEYS)).toBeNull();
    expect(JSON.stringify(m.body)).not.toMatch(/1234[.,]56|İÇ NOT|GİZLİ|Başka/);

    const st = await s.staff.get(`/portal/documents?year=${Y}`);
    expect(st.status).toBe(200);
    expect(st.body.maintenance.map((x: { id: string }) => x.id)).toEqual([s.mNow]);
    expect(st.body.faults.map((x: { id: string }) => x.id)).toEqual([s.fNow.id]);
    expect(st.body.header.elevators).toHaveLength(2);
    // Görevli (kapıcı) ekstre/makbuzu hiç görmez; denetim, karne ve sözleşme yöneticinindir.
    for (const k of ['receipts', 'inspections', 'contracts', 'scorecards']) expect(st.body).not.toHaveProperty(k);

    const r = await s.resident.get(`/portal/documents?year=${Y}`);
    expect(r.body.maintenance.map((x: { id: string }) => x.id)).toEqual([s.mNow]);
    expect(r.body.faults.map((x: { id: string }) => x.id)).toEqual([s.fNow.id]);
    expect(r.body.receipts.payments.map((x: { id: string }) => x.id)).toEqual([s.pay.id]);
    for (const k of ['inspections', 'contracts', 'scorecards']) expect(r.body).not.toHaveProperty(k);
    expect(hasKey(r.body, COST_KEYS)).toBeNull();
    // Bina ayarı kapalıysa sakin makbuz/ekstre görmez.
    await sql(`UPDATE building SET residents_see_balance = false WHERE id = $1`, [s.b.id]);
    expect((await s.resident.get(`/portal/documents?year=${Y}`)).body).not.toHaveProperty('receipts');

    // Satırlardaki PDF'ler mevcut uçlardan açılır; başka binanın kaydı 404.
    for (const u of [s.manager, s.staff, s.resident]) {
      expect((await bin(u, `/portal/maintenance/${s.mNow}/pdf`)).status).toBe(200);
      expect((await bin(u, `/portal/faults/${s.fNow.id}/pdf`)).status).toBe(200);
      expect((await bin(u, `/portal/maintenance/${s.other.m}/pdf`)).status).toBe(404);
      expect((await bin(u, `/portal/faults/${s.other.f.id}/pdf`)).status).toBe(404);
      expect((await bin(u, `/portal/faults/${s.fDeleted.id}/pdf`)).status).toBe(404);
    }
    expect((await bin(s.staff, `/portal/account/payments/${s.pay.id}/receipt.pdf`)).status).toBe(403);
  });

  it('yıl süzgeci: geçen yılın bakımı yalnız o yılda; karne yalnız bu yıl; gelecek yıl 422', async () => {
    const s = await scenario();
    const last = await s.manager.get(`/portal/documents?year=${Y - 1}`);
    expect(last.status).toBe(200);
    expect(last.body.maintenance.map((x: { id: string }) => x.id)).toEqual([s.mOld]);
    expect(last.body.faults).toEqual([]);
    expect(last.body.receipts.payments).toEqual([]);
    expect(last.body.receipts.statements[0]).toMatchObject({ from: `${Y - 1}-01-01`, to: `${Y - 1}-12-31` });
    expect(last.body.inspections).toEqual([]);
    expect(last.body.scorecards.cards).toEqual([]);
    expect(last.body.scorecards.monthly.map((x: { month: string }) => x.month)).toEqual([`${Y - 1}-06`]);
    // Sözleşme yıl seçiminden bağımsızdır.
    expect(last.body.contracts.map((x: { id: string }) => x.id)).toEqual([s.active.id]);
    expect((await s.manager.get(`/portal/documents`)).body.year).toBe(Y);
    expect((await s.manager.get(`/portal/documents?year=${Y + 1}`)).status).toBe(422);
    expect((await s.manager.get(`/portal/documents?year=abc`)).status).toBe(422);
  });
});

describe('Belgelerim: sözleşme', () => {
  it('yalnız yönetici, yalnız aktif sözleşme; taslak, eski ve başka carinin sözleşmesi 404; görevli/sakin 403; maliyet yok', async () => {
    const s = await scenario();
    const pdf = await bin(s.manager, `/portal/documents/contracts/${s.active.id}/pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    for (const id of [s.draft.id, s.old.id, s.other.k.id]) expect((await bin(s.manager, `/portal/documents/contracts/${id}/pdf`)).status).toBe(404);
    for (const u of [s.staff, s.resident]) expect((await bin(u, `/portal/documents/contracts/${s.active.id}/pdf`)).status).toBe(403);
    // Panel ucu müşteriye kapalı.
    expect((await bin(s.manager, `/contracts/${s.active.id}/pdf`)).status).toBe(403);
    const data = await app.get(ContractPdfService).data(tenantId, s.active.id);
    expect(hasKey(data, ['unitCost', 'cost', 'profit', 'costTotal', 'importData', 'internalNote'])).toBeNull();
    // İndirme geçmişine yazılır.
    const log = await sql<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'report.pdf' AND entity_id = 'portal-contract'`);
    expect(log[0]!.n).toBe(1);
  });

  it('aktif sözleşme yoksa en son sözleşme görünür; taslak asla', async () => {
    const s = await scenario();
    await sql(`UPDATE contract SET status = 'TERMINATED', terminated_on = now()::date WHERE id = $1`, [s.active.id]);
    const r = await s.manager.get(`/portal/documents?year=${Y}`);
    expect(r.body.contracts.map((x: { id: string }) => x.id)).toEqual([s.active.id]);
    expect((await bin(s.manager, `/portal/documents/contracts/${s.old.id}/pdf`)).status).toBe(404);
    expect((await bin(s.manager, `/portal/documents/contracts/${s.draft.id}/pdf`)).status).toBe(404);
  });

  it('çok binalı caride blok (bina) yöneticisi de cari yöneticisi de sözleşmeyi görür (23.12.2026); görevli görmez', async () => {
    const c = (await owner.post('/customers', { name: 'Yeşil Site' })).body as { id: string };
    const b1 = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok' })).body as { id: string };
    const b2 = (await owner.post('/buildings', { customerId: c.id, name: 'B Blok' })).body as { id: string };
    const e1 = (await owner.post('/elevators', { buildingId: b1.id, name: 'A1' })).body as { id: string };
    await owner.post('/elevators', { buildingId: b2.id, name: 'B1' });
    const k = await contract(c.id, e1.id);
    const blockManager = await portalUser('BUILDING', b1.id, 'building_manager', '0532 720 00 01');
    const siteManager = await portalUser('CUSTOMER', c.id, 'building_manager', '0532 720 00 02');
    const blockStaff = await portalUser('BUILDING', b2.id, 'building_staff', '0532 720 00 03');
    expect((await blockManager.get(`/portal/documents?year=${Y}`)).body.contracts.map((x: { id: string }) => x.id)).toEqual([k.id]);
    expect((await bin(blockManager, `/portal/documents/contracts/${k.id}/pdf`)).status).toBe(200);
    expect((await blockStaff.get(`/portal/documents?year=${Y}`)).body.contracts).toBeUndefined();
    expect((await bin(blockStaff, `/portal/documents/contracts/${k.id}/pdf`)).status).toBe(403);
    expect((await siteManager.get(`/portal/documents?year=${Y}`)).body.contracts.map((x: { id: string }) => x.id)).toEqual([k.id]);
    expect((await bin(siteManager, `/portal/documents/contracts/${k.id}/pdf`)).status).toBe(200);
  });

  it('başka firmanın kullanıcısı sözleşmeyi göremez', async () => {
    const s = await scenario();
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await bin(other, `/portal/documents/contracts/${s.active.id}/pdf`)).status).toBe(403);
  });
});

describe('Belgelerim: yılın tüm belgeleri (ZIP)', () => {
  it('rol bazında içerik; indirme geçmişine tek satır; içindeki karne/özet ayrı kayıt düşmez', async () => {
    const s = await scenario();
    const before = await sql<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'report.pdf'`);
    const z = await bin(s.manager, `/portal/documents/archive?year=${Y}`);
    expect(z.status).toBe(200);
    expect(z.headers['content-type']).toContain('application/zip');
    expect(z.headers['content-disposition']).toContain(`belgeler-${Y}.zip`);
    const files = Object.keys(unzipSync(new Uint8Array(z.body as Buffer)));
    const folders = (names: string[]) => [...new Set(names.map((f) => f.split('/')[0]))].sort();
    expect(folders(files)).toEqual(['ariza', 'bakim', 'denetim', 'karne', 'makbuz', 'sozlesme']);
    expect(files.filter((f) => f.startsWith('bakim/'))).toHaveLength(1);
    expect(files.filter((f) => f.startsWith('makbuz/'))).toHaveLength(2); // ekstre + makbuz
    expect(files.filter((f) => f.startsWith('karne/'))).toHaveLength(2); // bu yıl karnesi + aylık özet
    const after = await sql<{ entity_id: string; after: { rows: number; format: string; filters: { year: number } } }>(`SELECT entity_id, after FROM audit_log WHERE action = 'report.pdf' ORDER BY created_at`);
    expect(after.length - before[0]!.n).toBe(1);
    expect(after.at(-1)).toMatchObject({ entity_id: 'portal-documents', after: { rows: files.length, format: 'zip', filters: { year: Y } } });

    const staffZip = Object.keys(unzipSync(new Uint8Array((await bin(s.staff, `/portal/documents/archive?year=${Y}`)).body as Buffer)));
    expect(folders(staffZip)).toEqual(['ariza', 'bakim']);
    const resZip = Object.keys(unzipSync(new Uint8Array((await bin(s.resident, `/portal/documents/archive?year=${Y}`)).body as Buffer)));
    expect(folders(resZip)).toEqual(['ariza', 'bakim', 'makbuz']);
  });

  it('belgesi olmayan yıl 404', async () => {
    const s = await scenario();
    await sql(`UPDATE building SET residents_see_balance = false WHERE id = $1`, [s.b.id]);
    expect((await bin(s.staff, `/portal/documents/archive?year=${Y - 3}`)).status).toBe(404);
  });
});
