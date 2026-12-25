import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addMonths, istanbulDate } from '@artlift/shared';
import { client, createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';

/**
 * Ar-Ge tur 9 — müşteriye performans karnesi (docs/01 "Ar-Ge tur 9 (yönetim özeti)", "Karne:" maddeleri).
 * Tarihler bugüne göredir (dönem her zaman bugün biter).
 */

const PASS = 'Portal2026x';
const COST_KEYS = ['price', 'unitCost', 'cost', 'profit', 'costTotal', 'importData', 'note', 'internalNote', 'phone', 'balance'];
let app: INestApplication;
let owner: Client;
let tenantId: string;
let ownerId: string;

beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  const r = await resetData();
  tenantId = r.a.tenantId;
  ownerId = r.a.ownerId!;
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

function pdfText(buf: Buffer): string | null {
  const dir = mkdtempSync(join(tmpdir(), 't9pdf-'));
  try {
    const f = join(dir, 'a.pdf');
    writeFileSync(f, buf);
    return execFileSync('pdftotext', ['-layout', f, '-'], { encoding: 'utf8' });
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function hasKey(o: unknown, keys: string[]): string | null {
  if (!o || typeof o !== 'object') return null;
  for (const [k, v] of Object.entries(o)) {
    if (keys.includes(k)) return k;
    const inner = hasKey(v, keys);
    if (inner) return inner;
  }
  return null;
}

const H = 3_600_000;
const MIN = 60_000;
const ago = (ms: number) => new Date(Date.now() - ms);
const monthStart = (n: number) => addMonths(`${istanbulDate().slice(0, 7)}-01`, n);

async function setup(name = 'Gül Apt.') {
  const c = (await owner.post('/customers', { name: `${name} Yönetimi` })).body as { id: string };
  const b = (await owner.post('/buildings', { customerId: c.id, name })).body as { id: string };
  const e1 = (await owner.post('/elevators', { buildingId: b.id, name: `${name} A` })).body as { id: string; code: string };
  const e2 = (await owner.post('/elevators', { buildingId: b.id, name: `${name} B` })).body as { id: string; code: string };
  // Asansörler iki yıl önce sisteme girmiş sayılır (izlenen süre dönemin tamamı).
  await sql(`UPDATE elevator SET created_at = now() - interval '2 years' WHERE id = ANY($1::uuid[])`, [[e1.id, e2.id]]);
  return { c, b, e1, e2 };
}

async function fault(elevatorId: string, body: object, set: string, params: unknown[] = []) {
  const r = await owner.post('/faults', { elevatorId, description: 'Kapı kapanmıyor', trapped: false, notWorking: false, ...body });
  expect(r.status).toBe(201);
  const id = r.body.id as string;
  if (set) await sql(`UPDATE fault SET ${set} WHERE id = $1`, [id, ...params]);
  return id;
}

/** İmza dosyası kaydı (arıza, var olmayan dosyaya bağlanamaz: mimari-13). */
async function signature() {
  const [f] = await sql(
    `INSERT INTO stored_file (id, tenant_id, storage_key, name, mime, size) VALUES (gen_random_uuid(), $1, 'test/imza.png', 'imza.png', 'image/png', 1) RETURNING id`,
    [tenantId],
  );
  return f!.id as string;
}

async function maintenance(elevatorId: string, period: string, status: string, completedAt: Date | null, extra = '') {
  await sql(
    `INSERT INTO maintenance (id, tenant_id, elevator_id, period, status, completed_at, price, performed_by_id, number, updated_at${extra ? ', photo_file_ids' : ''})
     VALUES (gen_random_uuid(), $1, $2, $3::date, $4::"MaintenanceStatus", $5, 1234.56, $6, $7, now()${extra ? `, ARRAY[gen_random_uuid()]` : ''})`,
    [tenantId, elevatorId, period, status, completedAt, status === 'COMPLETED' ? ownerId : null, status === 'COMPLETED' ? `BK-T-${period}` : null],
  );
}

/** Asansör A: mahsur (20 dk varış, 1 sa), normal geç varış (10 sa), kullanıcı hatası (ofisten, "çalışmıyor" açılış, 2 sa), iptal ve silinen arıza. */
async function scenario() {
  const s = await setup();
  const t1 = ago(10 * 24 * H);
  await fault(s.e1.id, { trapped: true }, `created_at = $2, arrived_at = $3, resolved_at = $4, status = 'RESOLVED', run_state = 'WORKING', photo_file_ids = ARRAY[gen_random_uuid()], signature_file_id = $5, internal_note = 'İÇ NOT gizli'`, [
    t1,
    new Date(t1.getTime() + 20 * MIN),
    new Date(t1.getTime() + H),
    await signature(),
  ]);
  const t2 = ago(5 * 24 * H);
  await fault(s.e1.id, {}, `created_at = $2, arrived_at = $3, resolved_at = $4, status = 'RESOLVED', run_state = 'WORKING'`, [t2, new Date(t2.getTime() + 10 * H), new Date(t2.getTime() + 11 * H)]);
  const t3 = ago(3 * 24 * H);
  await fault(s.e1.id, { notWorking: true }, `created_at = $2, resolved_at = $3, status = 'RESOLVED', run_state = 'WORKING', cause = 'USER_ERROR', office_closed_by_id = $4`, [t3, new Date(t3.getTime() + 2 * H), ownerId]);
  // Hatalı ihbar (iptal): sayılmaz, servis dışı süreye girmez.
  const cancelled = await fault(s.e1.id, { notWorking: true, trapped: true }, '');
  expect((await owner.post(`/faults/${cancelled}/cancel`, { reason: 'Hatalı ihbar' })).status).toBe(201);
  await sql(`UPDATE fault SET created_at = $2 WHERE id = $1`, [cancelled, ago(2 * 24 * H)]);
  // Silinen arıza sayılmaz.
  await fault(s.e1.id, { trapped: true }, `created_at = $2, status = 'RESOLVED', resolved_at = $3, deleted_at = now()`, [ago(4 * 24 * H), ago(4 * 24 * H - 5 * H)]);
  await sql(`UPDATE elevator SET run_state = 'WORKING', label_color = 'GREEN', label_valid_until = (now() + interval '200 days')::date WHERE id = $1`, [s.e1.id]);
  // Bakım: geçen ay kendi ayında (fotoğraflı), iki ay önceki bakım geçen ay (geç), üç ay önce yapılmadı.
  await maintenance(s.e1.id, monthStart(-1), 'COMPLETED', new Date(Date.parse(`${monthStart(-1)}T09:00:00+03:00`) + 9 * 24 * H), 'photo');
  await maintenance(s.e1.id, monthStart(-2), 'COMPLETED', new Date(Date.parse(`${monthStart(-1)}T09:00:00+03:00`) + 2 * 24 * H));
  await maintenance(s.e1.id, monthStart(-3), 'PLANNED', null);
  return s;
}

describe('Performans karnesi: hesap', () => {
  it('asansör ve toplam: çalışma oranı, arıza, varış, hedef, mahsur, bakım zamanında, form oranları; iptal/silinen hariç', async () => {
    const { c, e1, e2 } = await scenario();
    const r = await owner.get(`/customers/${c.id}/scorecard`);
    expect(r.status).toBe(200);
    expect(r.body.period.key).toBe('12m');
    expect(r.body.period.from).toBe(monthStart(-11));
    expect(r.body.period.to).toBe(istanbulDate());
    const a = r.body.elevators.find((e: { id: string }) => e.id === e1.id);
    const b = r.body.elevators.find((e: { id: string }) => e.id === e2.id);
    expect(a).toMatchObject({
      faults: 2,
      userErrorFaults: 1,
      trappedFaults: 1,
      arrivals: 2,
      avgArrivalMinutes: 310,
      targetMeasured: 2,
      targetOnTime: 1,
      targetPercent: 50,
      trappedArrivals: 1,
      avgTrappedArrivalMinutes: 20,
      // mahsur 1 sa + "çalışmıyor" açılışlı kullanıcı hatası 2 sa; iptal ve silinen girmez
      downtimeMinutes: 180,
      maintenanceOnTime: 1,
      maintenanceLate: 1,
      maintenanceMissed: 1,
      maintenanceOnTimePercent: 33.3,
      // 2 bakım + sahada kapatılan 2 arıza (ofisten kapatılan form sayılmaz)
      forms: 4,
      signedForms: 1,
      photoForms: 2,
      signedPercent: 25,
      photoPercent: 50,
    });
    expect(a.label).toMatchObject({ color: 'GREEN', status: 'VALID' });
    expect(a.uptimePercent).toBeGreaterThan(99);
    expect(a.uptimePercent).toBeLessThan(100);
    expect(b).toMatchObject({ faults: 0, downtimeMinutes: 0, uptimePercent: 100, avgArrivalMinutes: null, targetPercent: null });
    expect(b.label.status).toBe('NONE');
    expect(r.body.totals).toMatchObject({ elevators: 2, faults: 2, downtimeMinutes: 180, avgArrivalMinutes: 310, targetPercent: 50, labels: { VALID: 1, NONE: 1 } });

    // Son 3 ay: üç ay önceki yapılmamış bakım dönem dışında kalır.
    const q3 = (await owner.get(`/customers/${c.id}/scorecard?period=3m`)).body;
    expect(q3.period.from).toBe(monthStart(-2));
    expect(q3.elevators.find((e: { id: string }) => e.id === e1.id)).toMatchObject({ maintenanceMissed: 0, maintenanceOnTime: 1, maintenanceLate: 1 });
    expect((await owner.get(`/customers/${c.id}/scorecard?period=x`)).status).toBe(422);

    // Müşteri DTO'su: para/maliyet/iç not yok
    expect(hasKey(r.body, COST_KEYS)).toBeNull();
    expect(JSON.stringify(r.body)).not.toMatch(/1234[.,]56|İÇ NOT/);
  });

  it('asansör hâlâ "çalışmıyor" ve açık arıza: servis dışı süre şimdiye kadar sürer; hedefi geçmiş açık arıza geç sayılır', async () => {
    const { c, e1 } = await setup();
    await fault(e1.id, { notWorking: true }, `created_at = $2`, [ago(10 * H)]);
    const a = (await owner.get(`/customers/${c.id}/scorecard`)).body.elevators.find((e: { id: string }) => e.id === e1.id);
    expect(a.downtimeMinutes).toBeGreaterThanOrEqual(599);
    expect(a.downtimeMinutes).toBeLessThanOrEqual(601);
    expect(a).toMatchObject({ faults: 1, arrivals: 0, targetMeasured: 1, targetOnTime: 0, targetPercent: 0 });
  });
});

describe('Performans karnesi: yetki ve PDF', () => {
  it('ofis görür; teknisyen 403; başka firma 404; PDF maliyetsiz', async () => {
    const { c } = await scenario();
    const office = await createStaff(app, owner, 'Ofis Personeli', '+905321000001');
    expect((await office.client.get(`/customers/${c.id}/scorecard`)).status).toBe(200);
    const tech = await createStaff(app, owner, 'Teknisyen', '+905321000002');
    expect((await tech.client.get(`/customers/${c.id}/scorecard`)).status).toBe(403);
    expect((await bin(tech.client, `/customers/${c.id}/scorecard/pdf`)).status).toBe(403);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get(`/customers/${c.id}/scorecard`)).status).toBe(404);
    expect((await bin(other, `/customers/${c.id}/scorecard/pdf`)).status).toBe(404);

    const pdf = await bin(owner, `/customers/${c.id}/scorecard/pdf?period=ytd`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    const text = pdfText(pdf.body as Buffer);
    if (text !== null) {
      expect(text.toLocaleLowerCase('tr')).toContain('performans karnesi'); // belge başlığı büyük harf basılır
      expect(text).toContain('Gül Apt. Yönetimi');
      expect(text).not.toMatch(/1234[.,]56|İÇ NOT|₺|TRY/);
    }
    const log = await sql<{ after: { report: string; hasCost: boolean } }>(`SELECT after FROM audit_log WHERE action = 'report.pdf' AND entity_id = 'scorecard'`);
    expect(log[0]?.after).toMatchObject({ report: 'scorecard', hasCost: false });
  });
});

describe('Performans karnesi: portal', () => {
  async function portalUser(scopeType: 'BUILDING' | 'CUSTOMER', scopeId: string, roleKey: string, phone: string) {
    const inv = await owner.post('/invite-codes', { scopeType, scopeId, roleKey });
    const r = await client(app).post('/public/portal/register', { code: inv.body.code, firstName: 'Portal', lastName: roleKey, phone, password: PASS, kvkk: true });
    if (r.status !== 201) throw new Error(JSON.stringify(r.body));
    const list = await owner.get(`/customer-users?q=${phone.replace(/\D/g, '').slice(-7)}`);
    await owner.post(`/portal/approvals/${list.body[0].id}/approve`);
    const c = client(app);
    await c.post('/auth/login', { phone, password: PASS });
    return c;
  }

  it('bina yöneticisi yalnız kendi binasının karnesini görür/indirir; görevli ve sakin 403; başka cari 404; şirket ucu 403', async () => {
    const { c, b, e1 } = await scenario();
    // Aynı caride yöneticinin olmadığı ikinci bina karneye girmez.
    const b2 = (await owner.post('/buildings', { customerId: c.id, name: 'Diğer Blok' })).body as { id: string };
    const e3 = (await owner.post('/elevators', { buildingId: b2.id, name: 'Diğer asansör' })).body as { id: string };
    const other = await setup('Başka Site');

    const manager = await portalUser('BUILDING', b.id, 'building_manager', '0532 700 00 01');
    const staff = await portalUser('BUILDING', b.id, 'building_staff', '0532 700 00 02');
    const resident = await portalUser('BUILDING', b.id, 'resident', '0532 700 00 03');

    const r = await manager.get('/portal/reports/scorecard');
    expect(r.status).toBe(200);
    expect(r.body.customer.id).toBe(c.id);
    const ids = r.body.elevators.map((e: { id: string }) => e.id);
    expect(ids).toContain(e1.id);
    expect(ids).not.toContain(e3.id);
    expect(r.body.totals.faults).toBe(2);
    expect(hasKey(r.body, COST_KEYS)).toBeNull();
    expect((await manager.get('/portal/reports/scorecard/customers')).body).toEqual([{ id: c.id, name: 'Gül Apt. Yönetimi' }]);
    const pdf = await bin(manager, '/portal/reports/scorecard/pdf?period=3m');
    expect(pdf.status).toBe(200);
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');

    expect((await manager.get(`/portal/reports/scorecard?customerId=${other.c.id}`)).status).toBe(404);
    expect((await manager.get(`/customers/${c.id}/scorecard`)).status).toBe(403);
    for (const u of [staff, resident]) {
      expect((await u.get('/portal/reports/scorecard')).status).toBe(403);
      expect((await bin(u, '/portal/reports/scorecard/pdf')).status).toBe(403);
    }
  });
});
