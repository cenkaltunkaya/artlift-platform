import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, DEFAULT_WORK_HOURS, istanbulDate, periodOf, previousPeriod } from '@artlift/shared';
import { client, createStaff, loginAs, OWNER, resetData, sms, startApp, paperOf, type Client } from './helpers.js';
import { StaffScanService } from '../src/staff/staff-scan.service.js';
import { AssetService } from '../src/staff/asset.service.js';
import { MaintenanceService } from '../src/maintenance/maintenance.service.js';
import type { AuthContext } from '../src/common/request.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const ALWAYS_OPEN = { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map(() => ({ open: true, start: '00:00', end: '23:59' })) };
const TODAY = istanbulDate();
const PASS = 'Portal2026x';
const local = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+03:00`);
const uuid = () => crypto.randomUUID();

let app: INestApplication;
let owner: Client;
let tenantId: string;
let ownerId: string;
beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  await resetData();
  sms(app).outbox.length = 0;
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  tenantId = (await sql(`SELECT id FROM tenant WHERE slug = 'artlift'`))[0].id;
  ownerId = (await owner.get('/me')).body.id;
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

function multipart(c: Client, url: string, data: Record<string, unknown>, files: { signature?: boolean; photos?: number } = {}) {
  let req = c.agent.post(`/api/v1${url}`).set({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' }).field('data', JSON.stringify(data));
  if (files.signature) req = req.attach('signature', PNG, { filename: 'imza.png', contentType: 'image/png' });
  for (let i = 0; i < (files.photos ?? 0); i++) req = req.attach('photos', PNG, { filename: `f${i}.png`, contentType: 'image/png' });
  return req;
}

function binary(c: Client, url: string) {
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

async function elevator(techId: string | null, name = 'A Asansör') {
  const c = (await owner.post('/customers', { name: `Cari ${name}` })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: `Bina ${name}`, managerName: 'Ceren', managerPhone: '0532 999 88 77' })).body;
  return (await owner.post('/elevators', { buildingId: b.id, name, ...(techId ? { maintenanceTechnicianId: techId } : {}) })).body as { id: string; code: string };
}

async function portalUser(scopeId: string, phone: string) {
  const inv = await owner.post('/invite-codes', { scopeType: 'BUILDING', scopeId, roleKey: 'building_manager' });
  if (inv.status !== 201) throw new Error(JSON.stringify(inv.body));
  const r = await client(app).post('/public/portal/register', { code: inv.body.code, firstName: 'Portal', lastName: 'Yönetici', phone, password: PASS, kvkk: true });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  const list = await owner.get(`/customer-users?q=${phone.replace(/\D/g, '').slice(-7)}`);
  await owner.post(`/portal/approvals/${list.body[0].id}/approve`);
  const c = client(app);
  await c.post('/auth/login', { phone, password: PASS });
  return c;
}

describe('Demirbaş ve zimmet', () => {
  it('kabul 16: ölçer zimmetlenir, teknisyen telefonundan imzalar → ZMT numaralı tutanak PDF; değer yalnızca asset.manage yanıtında', async () => {
    const t = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const a = await owner.post('/assets', { name: 'İzolasyon ölçer', type: 'MEASURING', serial: 'IM-778', value: '12500', calibrationUntil: addDays(TODAY, 200) });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ code: 'DMR-0001', value: '12500.00', status: 'IN_STOCK' });
    expect((await t.client.post('/assets', { name: 'X', type: 'TOOL' })).status).toBe(403);
    expect((await t.client.get('/assets')).status).toBe(403);
    // Ofis (B.12: asset.read + asset.manage) değeri görür.
    expect((await office.client.get(`/assets/${a.body.id}`)).body.value).toBe('12500.00');

    const g = await multipart(owner, `/assets/${a.body.id}/assign`, { userId: t.id, condition: 'Kutusunda, sağlam' }, { photos: 1 });
    expect(g.status).toBe(201);
    expect(g.body.number).toMatch(/^ZMT-\d{4}-0001$/);
    expect(g.body.signed).toBe(false);
    expect(await notes(t.client, 'asset.signature_pending')).toHaveLength(1);
    expect((await multipart(owner, `/assets/${a.body.id}/assign`, { userId: t2.id })).body.code).toBe('ASSET_NOT_AVAILABLE');
    expect((await owner.get(`/asset-assignments/${g.body.id}/pdf`)).body.code).toBe('ASSET_NOT_SIGNED');

    // Başka teknisyen bu zimmeti göremez/imzalayamaz.
    expect((await t2.client.get(`/asset-assignments/${g.body.id}`)).status).toBe(404);
    expect((await multipart(t2.client, `/asset-assignments/${g.body.id}/sign`, { signerName: 'Başkası' }, { signature: true })).status).toBe(404);
    expect((await multipart(t.client, `/asset-assignments/${g.body.id}/sign`, { signerName: 'Test Teknisyen' })).status).toBe(422);
    const clientId = uuid();
    const s = await multipart(t.client, `/asset-assignments/${g.body.id}/sign`, { signerName: 'Test Teknisyen', clientId }, { signature: true });
    expect(s.status).toBe(201);
    expect(s.body).toMatchObject({ signed: true, outSignerName: 'Test Teknisyen' });
    // Çevrimdışı tekrar güvenli; farklı istek ise "zaten imzalı".
    expect((await multipart(t.client, `/asset-assignments/${g.body.id}/sign`, { signerName: 'Test Teknisyen', clientId }, { signature: true })).status).toBe(201);
    expect((await multipart(t.client, `/asset-assignments/${g.body.id}/sign`, { signerName: 'Test Teknisyen' }, { signature: true })).body.code).toBe('ASSET_ALREADY_SIGNED');

    const pdf = await binary(t.client, `/asset-assignments/${g.body.id}/pdf`);
    expect(pdf.status).toBe(200);
    // Evrak boyutu: zimmet tutanağı A5 dikey.
    expect(paperOf(pdf.body as Buffer)).toBe('A5');
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    expect((await binary(t2.client, `/asset-assignments/${g.body.id}/pdf`)).status).toBe(404);
    const auth: AuthContext = { tenantId, userId: ownerId, permissions: new Set(['asset.read', 'asset.manage']), isOwner: true } as AuthContext;
    const data = await app.get(AssetService).pdfData(auth, g.body.id);
    expect(data.number).toBe(g.body.number);
    expect(hasKey(data, ['value', 'currency', 'purchasedOn'])).toBeNull();

    // "Zimmetlerim": değer yok.
    const mine = (await t.client.get('/me/assets')).body;
    expect(mine.open).toHaveLength(1);
    expect(mine.pendingSignature).toBe(0);
    expect(hasKey(mine, ['value', 'currency'])).toBeNull();

    // İade: imza yoksa gerekçe; hasarlı iade ofise bildirilir.
    expect((await multipart(owner, `/asset-assignments/${g.body.id}/return`, { condition: 'DAMAGED' })).status).toBe(422);
    expect((await multipart(t.client, `/asset-assignments/${g.body.id}/return`, { condition: 'OK', signatureMissingReason: 'Sahada' })).status).toBe(403);
    const r = await multipart(owner, `/asset-assignments/${g.body.id}/return`, { condition: 'DAMAGED', note: 'Ekran çatlak', signatureMissingReason: 'Personel izinde' }, { photos: 1 });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ conditionIn: 'DAMAGED', inSigned: false });
    expect(await notes(office.client, 'asset.returned_damaged')).toHaveLength(1);
    // Hasarlı iade edilen demirbaş tamire düşer.
    expect((await owner.get(`/assets/${a.body.id}`)).body.status).toBe('IN_REPAIR');
  });

  it('kalibrasyon bitişine 30 gün kala ofise bir kez toplu uyarı', async () => {
    await owner.post('/assets', { name: 'Multimetre', type: 'MEASURING', calibrationUntil: addDays(TODAY, 30) });
    const svc = app.get(AssetService);
    expect(await svc.expiryScan(tenantId)).toBe(1);
    expect(await svc.expiryScan(tenantId)).toBe(0);
    expect(await notes(owner, 'asset.expiring')).toHaveLength(1);
  });
});

describe('Personel kartı, belgeler, ayrılış', () => {
  it('kabul 21: MYK belgesinin bitişine 60 gün kala tarama ofise bir kez uyarır; 30 gün kala yeniden', async () => {
    const t = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const d = await multipart(owner, `/staff/${t.id}/documents`, { type: 'MYK', docNo: 'MYK-123', validUntil: addDays(TODAY, 60) }, { photos: 1 });
    expect(d.status).toBe(201);
    expect(d.body).toMatchObject({ type: 'MYK', daysLeft: 60, expired: false });
    const scan = app.get(StaffScanService);
    expect(await scan.documents(tenantId)).toBe(1);
    expect(await scan.documents(tenantId)).toBe(0);
    const n = await notes(owner, 'staff.documents_expiring');
    expect(n).toHaveLength(1);
    expect(n[0].data).toMatchObject({ count: 1 });
    expect(await scan.documents(tenantId, new Date(Date.now() + 30 * 86_400_000))).toBe(1);
    // Teknisyen kendi belgesini görür (dosya dahil); başkası 404.
    const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    expect((await t.client.get('/me/documents')).body).toHaveLength(1);
    expect((await t.client.get(`/staff-documents/${d.body.id}/files/${d.body.fileIds[0]}`)).status).toBe(200);
    expect((await t2.client.get(`/staff/${t.id}/documents`)).status).toBe(404);
    expect((await t2.client.get(`/staff-documents/${d.body.id}/files/${d.body.fileIds[0]}`)).status).toBe(404);
    // Sağlık muayenesinde yalnızca tarih tutulur (rapor/tanı saklanmaz).
    const h = await multipart(owner, `/staff/${t.id}/documents`, { type: 'HEALTH_CHECK', docNo: 'Tanı yok', validUntil: addDays(TODAY, 300) }, { photos: 1 });
    expect(h.body).toMatchObject({ type: 'HEALTH_CHECK', docNo: '', fileIds: [] });
  });

  it('hassas alanlar: doğum tarihi ve acil durum kişisi yalnızca staff.sensitive veya kişinin kendisine döner', async () => {
    const t = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const p = await owner.put(`/staff/${t.id}/profile`, { hireDate: '2021-03-01', birthDate: '1990-05-01', emergencyName: 'Ayşe', emergencyPhone: '0532 777 66 55', jobTitle: 'Teknisyen' });
    expect(p.status).toBe(200);
    expect((await owner.get(`/staff/${t.id}`)).body.profile).toMatchObject({ birthDate: '1990-05-01', emergencyName: 'Ayşe' });
    expect((await t.client.get(`/staff/${t.id}`)).body.profile.birthDate).toBe('1990-05-01');
    const o = (await office.client.get(`/staff/${t.id}`)).body;
    expect(o.profile.hireDate).toBe('2021-03-01');
    expect(hasKey(o, ['birthDate', 'emergencyName', 'emergencyPhone'])).toBeNull();
    expect(hasKey((await office.client.get('/staff')).body, ['birthDate', 'emergencyName', 'emergencyPhone'])).toBeNull();
    expect((await office.client.put(`/staff/${t.id}/profile`, { hireDate: '2021-03-01' })).status).toBe(403);
    expect((await t2.client.get(`/staff/${t.id}`)).status).toBe(404);
    expect((await t2.client.get('/staff')).status).toBe(403);
  });

  it('kabul 17: iade edilmemiş zimmet + 1.000 TL avans borcu ayrılış listesinde; gerekçesiz arşive alınamaz', async () => {
    const t = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const a = (await owner.post('/assets', { name: 'Matkap', type: 'TOOL' })).body;
    await multipart(owner, `/assets/${a.id}/assign`, { userId: t.id, signerName: 'Test Teknisyen' }, { signature: true });
    const c = (await owner.post('/customers', { name: 'Gençsa Sitesi' })).body;
    await owner.post('/account/entries', { customerId: c.id, direction: 'DEBIT', amount: '5000', vatRate: '0', entryDate: TODAY, description: 'Bakım', reason: 'Test borcu' });
    const cash = ((await owner.get('/cash-accounts')).body as { id: string; isDefault: boolean }[]).find((x) => x.isDefault)!;
    await owner.post('/payments', { customerId: c.id, amount: '1000', method: 'CASH', payerName: 'Ceren', cashAccountId: cash.id });
    const adv = (await t.client.post('/advances', { amount: '1000', reason: 'Acil ihtiyaç' })).body;
    await owner.post(`/advances/${adv.id}/approve`, {});
    expect((await owner.post(`/advances/${adv.id}/pay`, { cashAccountId: cash.id })).status).toBe(201);

    const list = (await owner.get(`/staff/${t.id}/offboarding`)).body.items as { key: string; amount?: string; count?: number }[];
    expect(list.find((i) => i.key === 'OPEN_ASSETS')).toMatchObject({ count: 1 });
    expect(list.find((i) => i.key === 'ADVANCE_DEBT')).toMatchObject({ amount: '1000.00' });
    const no = await owner.post(`/users/${t.id}/archive`, {});
    expect(no.status).toBe(409);
    expect(no.body.code).toBe('OFFBOARDING_REASON_REQUIRED');
    expect(no.body.meta.items).toEqual(expect.arrayContaining(['OPEN_ASSETS', 'ADVANCE_DEBT']));
    expect((await owner.post(`/staff/${t.id}/archive`, {})).status).toBe(422);
    const ok = await owner.post(`/staff/${t.id}/archive`, { reason: 'İstifa; zimmet ve borç bordroda kapatılacak' });
    expect(ok.status).toBe(201);
    const audit = await sql(`SELECT after FROM audit_log WHERE action = 'staff.archive' AND entity_id = $1`, [t.id]);
    expect(audit[0].after.checklist.map((i: { key: string }) => i.key)).toEqual(expect.arrayContaining(['OPEN_ASSETS', 'ADVANCE_DEBT']));
    expect((await t.client.get('/me')).status).toBe(401);
    // Açık maddesi olmayan kullanıcı eski uçla gerekçesiz arşivlenebilir (geriye uyum).
    const plain = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    expect((await owner.post(`/users/${plain.id}/archive`)).status).toBe(201);
  });

  it('müşteri tarafı kullanıcı personel uçlarına erişemez (403)', async () => {
    const e = await elevator(null);
    const b = (await owner.get(`/elevators/${e.id}`)).body;
    const portal = await portalUser(b.buildingId ?? b.building.id, '0532 555 44 33');
    for (const url of ['/me/assets', '/me/leave', '/me/documents', '/me/account', '/me/performance?month=2026-12', '/me/timesheet', '/leave', '/expenses', '/advances', '/staff/approvals', '/staff', '/assets', '/performance?month=2026-12']) {
      expect((await portal.get(url)).status, url).toBe(403);
    }
    expect((await portal.post('/attendance/events', { kind: 'CHECK_IN', at: new Date().toISOString(), clientId: uuid() })).status).toBe(403);
    expect((await portal.post('/leave', { type: 'ANNUAL', startDate: TODAY, endDate: TODAY })).status).toBe(403);
  });
});

describe('Performans', () => {
  it('kabul 18: "Performansım" kendi sayıları + isimsiz firma ortalaması; başka personelin adı/kimliği yanıtta yok', async () => {
    const t1 = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    await sql(`UPDATE app_user SET first_name = 'Zeynep', last_name = 'Gizli' WHERE id = $1`, [t2.id]);
    const e1 = await elevator(t1.id, 'E1');
    const e2 = await elevator(t2.id, 'E2');
    await owner.get('/maintenance');
    const month = periodOf(new Date());
    const day = `${month}-01` > addDays(TODAY, -1) ? TODAY : addDays(TODAY, -1);
    await sql(`UPDATE maintenance SET status = 'COMPLETED', performed_by_id = $1, started_at = $2, completed_at = $3 WHERE elevator_id = $4`, [t1.id, local(day, '00:10'), local(day, '00:40'), e1.id]);
    await sql(`UPDATE maintenance SET status = 'COMPLETED', performed_by_id = $1, started_at = $2, completed_at = $3 WHERE elevator_id = $4`, [t2.id, local(day, '00:10'), local(day, '00:20'), e2.id]);

    const mine = await t1.client.get(`/me/performance?month=${month}`);
    expect(mine.status).toBe(200);
    expect(mine.body.metrics).toMatchObject({ maintCompleted: 1, maintAssigned: 1, maintAssignedDone: 1, maintAvgMinutes: 30 });
    // İki kişilik ekipte ortalama gösterilmez: kendi sayısından ötekinin sayısı çıkarılabilirdi.
    expect(mine.body.companyAverage).toBeNull();
    expect(mine.body.companyAverageCount).toBe(0);
    const t3 = await createStaff(app, owner, 'Teknisyen', '0533 333 33 33');
    const e3 = await elevator(t3.id, 'E3');
    await owner.get('/maintenance');
    await sql(`UPDATE maintenance SET status = 'COMPLETED', performed_by_id = $1, started_at = $2, completed_at = $3 WHERE elevator_id = $4`, [t3.id, local(day, '00:10'), local(day, '00:30'), e3.id]);
    const mine3 = await t1.client.get(`/me/performance?month=${month}`);
    expect(mine3.body.companyAverage).toMatchObject({ maintCompleted: 1, maintAvgMinutes: 20 });
    expect(mine3.body.companyAverageCount).toBe(3);
    const text = JSON.stringify(mine.body);
    expect(text).not.toContain(t2.id);
    expect(text).not.toContain('Zeynep');
    expect(text).not.toContain('Gizli');
    // Kendi sayısının kayıtlarını görür; başkasınınkini göremez.
    expect((await t1.client.get(`/performance/${t1.id}/records?month=${month}&metric=maintCompleted`)).body.items).toHaveLength(1);
    expect((await t1.client.get(`/performance/${t2.id}?month=${month}`)).status).toBe(404);
    expect((await t1.client.get(`/performance/${t2.id}/records?month=${month}&metric=maintCompleted`)).status).toBe(404);
    expect((await t1.client.get(`/performance?month=${month}`)).status).toBe(403);
    expect((await office.client.get(`/performance?month=${month}`)).status).toBe(403);
    expect((await office.client.get(`/me/performance?month=${month}`)).status).toBe(403);
    const all = (await owner.get(`/performance?month=${month}`)).body;
    expect(all.items.find((i: { user: { id: string } }) => i.user.id === t2.id).metrics.maintCompleted).toBe(1);
    expect((await owner.get(`/performance/${t1.id}/records?month=${month}&metric=yok`)).body.code).toBe('UNKNOWN_METRIC');
  });

  it('kabul 19: 30 gün içinde aynı asansörde "Olağan" yeni arıza tekrar sayılır; "Kullanıcı hatası" sayılmaz', async () => {
    await owner.put('/settings/work-hours', ALWAYS_OPEN);
    const t = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const e = await elevator(null);
    const month = previousPeriod(periodOf(new Date()));
    const f1 = (await owner.post('/faults', { elevatorId: e.id, description: 'Kapı arızası' })).body;
    const f2 = (await owner.post('/faults', { elevatorId: e.id, description: 'Yine kapı' })).body;
    await sql(`UPDATE fault SET status = 'RESOLVED', assignee_id = $2, assign_method = 'ASSIGN', created_at = $3, assigned_at = $3, arrived_at = $4, resolved_at = $5, cause = 'ORDINARY' WHERE id = $1`, [f1.id, t.id, local(`${month}-05`, '09:00'), local(`${month}-05`, '09:30'), local(`${month}-05`, '10:00')]);
    await sql(`UPDATE fault SET created_at = $2, cause = 'ORDINARY' WHERE id = $1`, [f2.id, local(`${month}-20`, '09:00')]);
    const m = (await owner.get(`/performance/${t.id}?month=${month}`)).body.metrics;
    expect(m).toMatchObject({ faultResolved: 1, faultRepeat30: 1, faultRepeat7: 0 });
    const rec = (await owner.get(`/performance/${t.id}/records?month=${month}&metric=faultRepeat30`)).body.items;
    expect(rec).toEqual([{ type: 'FAULT', id: f1.id, number: f1.number }]);
    await sql(`UPDATE fault SET cause = 'USER_ERROR' WHERE id = $1`, [f2.id]);
    expect((await owner.get(`/performance/${t.id}?month=${month}`)).body.metrics.faultRepeat30).toBe(0);
  });

  it('kabul 20: ay ortasında teknisyen değişse de "atanan bakımlar" ay başındaki atamaya göre; geçmiş ay bozulmaz', async () => {
    const t1 = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const e = await elevator(t1.id);
    const month = periodOf(new Date());
    const prev = previousPeriod(month);
    await app.get(MaintenanceService).ensurePeriod(tenantId, prev);
    await owner.get('/maintenance');
    // Ay ortasında asansörün bakım teknisyeni değişir.
    await sql(`UPDATE elevator SET maintenance_technician_id = $1 WHERE id = $2`, [t2.id, e.id]);
    const p1 = (await owner.get(`/performance/${t1.id}?month=${month}`)).body.metrics;
    const p2 = (await owner.get(`/performance/${t2.id}?month=${month}`)).body.metrics;
    expect(p1).toMatchObject({ maintAssigned: 1, maintAssignedDone: 0, maintAssignedRate: 0 });
    expect(p2).toMatchObject({ maintAssigned: 0, maintAssignedRate: null });
    expect((await owner.get(`/performance/${t1.id}?month=${prev}`)).body.metrics.maintAssigned).toBe(1);
    // Yeni ay açılışı yeni teknisyene yazılır.
    const next = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)).toISOString().slice(0, 7);
    await app.get(MaintenanceService).ensurePeriod(tenantId, next);
    expect((await sql(`SELECT assigned_technician_id FROM maintenance WHERE period = $1`, [`${next}-01`]))[0].assigned_technician_id).toBe(t2.id);
  });
});
