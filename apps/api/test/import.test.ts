import type { INestApplication } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createStaff, loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';
import { readTable } from '../src/import/table.js';
import { detectKind } from '../src/import/plan.js';

const fixture = (name: string) => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)));
const CUSTOMERS = 'liftdesk-musteriler.csv';
const ELEVATORS = 'liftdesk-asansorler.xlsx';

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

function upload(c: Client, step: 'preview' | 'commit', files = [CUSTOMERS, ELEVATORS]) {
  let req = c.agent.post(`/api/v1/import/registry/${step}`).set({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' });
  for (const f of files) req = req.attach('files', fixture(f), f);
  return req;
}

describe('Liftdesk / Excel içe aktarma', () => {
  it('önizleme yazmaz; aynı cari kodu birleşir, "P" kodlular ayrı kalır, uyarılar listelenir', async () => {
    await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const res = await upload(owner, 'preview');
    expect(res.status).toBe(201);
    // 6 satır: 1001 iki satır birleşir (5) + yalnızca asansör listesinde olan 3003 (6).
    expect(res.body.counts).toEqual({ customers: 6, buildings: 5, elevators: 6, skippedRows: 0 });
    const codes = res.body.warnings.map((w: { code: string }) => w.code);
    expect(codes).toEqual(
      expect.arrayContaining(['MERGED_SAME_CODE', 'PLACEHOLDER_CODE', 'INVALID_PHONE', 'INVALID_EMAIL', 'INVALID_DATE', 'DUPLICATE_IDENTITY_NO', 'CUSTOMER_FROM_ELEVATOR', 'UNKNOWN_TYPE', 'UNKNOWN_TECHNICIAN']),
    );
    // "Test Teknisyen" personel olarak var, "Bilinmeyen Usta" yok.
    const tech = res.body.warnings.filter((w: { code: string }) => w.code === 'UNKNOWN_TECHNICIAN');
    expect(tech.map((w: { params: { value: string } }) => w.params.value)).toEqual(['Bilinmeyen Usta']);
    expect((await owner.get('/customers')).body.items).toHaveLength(0);
  });

  it('kaydeder; pasif (P) kayıtlar arşivlenmeden gelir; ikinci yüklemede mükerrer oluşmaz', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const res = await upload(owner, 'commit');
    expect(res.status).toBe(201);
    expect(res.body.created).toEqual({ customers: 6, buildings: 5, elevators: 6 });

    const customers = (await owner.get('/customers?limit=100')).body.items as { name: string; code: string | null; notes: string | null; archivedAt: string | null; buildingCount: number; elevatorCount: number }[];
    expect(customers.every((c) => c.archivedAt === null)).toBe(true);
    const fab = customers.find((c) => c.code === '1001')!;
    expect(fab).toMatchObject({ name: 'Deneme Fabrikası A.Ş.', buildingCount: 2, elevatorCount: 3 });
    expect(fab.notes).toContain('Pres Birimi');
    const eski = customers.find((c) => c.code === 'P-2001')!;
    expect(eski.notes).toContain('444');
    expect(eski.notes).toContain('b@ornek.com');
    const kodsuz = customers.filter((c) => c.code === null);
    expect(kodsuz.map((c) => c.name).sort()).toEqual(['Başka Kodsuz Apt.', 'Kodsuz Sitesi']);
    expect(customers.find((c) => c.name.startsWith('Çok Satırlı'))).toBeTruthy();

    const elevators = (await owner.get('/elevators?limit=100')).body.items as { code: string; name: string; type: string; labelColor: string; capacityKg: number | null; detectionReportDone: boolean; maintenanceTechnicianId: string | null; building: { region: string | null } }[];
    expect(elevators.map((e) => e.code).sort()).toEqual(['AL-00001', 'AL-00002', 'AL-00003', 'AL-00004', 'AL-00005', 'AL-00006']);
    const pres = elevators.find((e) => e.name === 'Pres - Yük')!;
    expect(pres).toMatchObject({ type: 'FREIGHT', labelColor: 'BLUE', capacityKg: 2000, detectionReportDone: true, maintenanceTechnicianId: tech.id, building: { region: 'Osmangazi' } });
    expect(elevators.find((e) => e.name === 'Kodsuz A Blok')).toMatchObject({ type: 'GOODS_PASSENGER', labelColor: 'YELLOW' });
    // Bakım ücreti gibi aktarılan iç bilgiler asansör cevabında yer almaz.
    // (Kimliklerde rastgele "1250" geçebileceği için yalnızca değerlere bakılır.)
    const values = JSON.stringify(elevators, (k, v) => (k === 'id' || k.endsWith('Id') ? undefined : v));
    expect(values).not.toMatch(/(^|[^\d])1250([^\d]|$)/);

    const again = await upload(owner, 'commit');
    expect(again.body.created).toEqual({ customers: 0, buildings: 0, elevators: 0 });
    expect((await owner.get('/elevators?limit=100')).body.items).toHaveLength(6);
  });

  it('sistemde aynı cari kodu varsa yeni cari açılmaz, binalar ona bağlanır', async () => {
    const existing = await owner.post('/customers', { name: 'Elle Girilen', code: '1001' });
    await upload(owner, 'commit');
    const list = (await owner.get('/customers?q=1001')).body.items;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: existing.body.id, buildingCount: 2 });
  });

  it('urun-22: boş cari ve bina-asansör şablonu iner; aktarım şablonu kendi biçimi olarak tanır; izinsiz kişi indiremez', async () => {
    const get = (c: Client, kind: string) =>
      c.agent
        .get(`/api/v1/import/registry/template/${kind}`)
        .set({ 'x-tenant': c.tenant })
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (x: Buffer) => chunks.push(x));
          r.on('end', () => cb(null, Buffer.concat(chunks)));
        });
    const customers = await get(owner, 'customers');
    const elevators = await get(owner, 'elevators');
    expect(customers.status).toBe(200);
    expect(customers.headers['content-disposition']).toContain('cari-sablonu.xlsx');
    expect(elevators.headers['content-disposition']).toContain('bina-asansor-sablonu.xlsx');
    expect((await readTable({ buffer: customers.body as Buffer, originalname: 'c.xlsx' })).headers).toEqual(expect.arrayContaining(['cari kodu', 'firma adi', 'telefon']));
    expect(detectKind(await readTable({ buffer: customers.body as Buffer, originalname: 'c.xlsx' }))).toBe('customers');
    expect(detectKind(await readTable({ buffer: elevators.body as Buffer, originalname: 'e.xlsx' }))).toBe('elevators');
    // Boş şablon olduğu gibi yüklenirse önizleme hata vermez, kayıt çıkmaz
    const pre = await owner.agent
      .post('/api/v1/import/registry/preview')
      .set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' })
      .attach('files', customers.body as Buffer, 'cari-sablonu.xlsx')
      .attach('files', elevators.body as Buffer, 'bina-asansor-sablonu.xlsx');
    expect(pre.status, JSON.stringify(pre.body)).toBe(201);
    expect((await owner.get('/import/registry/template/baska')).status).toBe(404);
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    expect((await tech.client.get('/import/registry/template/customers')).status).toBe(403);
  });

  it('tanınmayan dosya reddedilir', async () => {
    let req = owner.agent.post('/api/v1/import/registry/preview').set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' });
    req = req.attach('files', Buffer.from('a;b\n1;2\n'), 'x.csv');
    const res = await req;
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('IMPORT_UNKNOWN_FORMAT');
    const pdf = await owner.agent.post('/api/v1/import/registry/preview').set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' }).attach('files', Buffer.from('%PDF'), 'x.pdf');
    expect(pdf.body.code).toBe('IMPORT_FILE_TYPE');
  });

  it('Liftdesk personel adı sonradan kişiyle eşleştirilir; yalnızca boş atamalar dolar', async () => {
    await upload(owner, 'commit');
    const list = await owner.get('/elevators/imported-technicians');
    expect(list.status).toBe(200);
    const row = list.body.find((r: { name: string }) => r.name === 'Bilinmeyen Usta');
    expect(row).toMatchObject({ maintenance: 1, fault: 0, suggestedUserId: null });

    const usta = await owner.post('/users', { firstName: 'Bilinmeyen', lastName: 'Usta', phone: '0533 666 66 66', roleAssignments: [{ roleId: (await owner.get('/roles')).body.find((r: { name: string }) => r.name === 'Teknisyen').id }] });
    expect((await owner.get('/elevators/imported-technicians')).body.find((r: { name: string }) => r.name === 'Bilinmeyen Usta').suggestedUserId).toBe(usta.body.user.id);

    const m = await owner.post('/elevators/match-technician', { name: 'Bilinmeyen Usta', userId: usta.body.user.id });
    expect(m.status).toBe(201);
    expect(m.body).toEqual({ maintenance: 1, fault: 0 });
    expect((await owner.get('/elevators/imported-technicians')).body.find((r: { name: string }) => r.name === 'Bilinmeyen Usta')).toBeUndefined();
    expect((await owner.get(`/elevators?technicianId=${usta.body.user.id}`)).body.items).toHaveLength(1);
    // Tekrar eşleştirmek dolu atamaya dokunmaz.
    expect((await owner.post('/elevators/match-technician', { name: 'Bilinmeyen Usta', userId: usta.body.user.id })).body).toEqual({ maintenance: 0, fault: 0 });
  });

  it('toplu teknisyen atama: seçilenlere atanır, kaldırılabilir; teknisyen yapamaz', async () => {
    await upload(owner, 'commit');
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const items = (await owner.get('/elevators?limit=3')).body.items as { id: string }[];
    const ids = items.map((e) => e.id);
    const r = await owner.post('/elevators/assign-technician', { ids, role: 'BOTH', userId: tech.id });
    expect(r.body).toEqual({ count: 3 });
    const one = (await owner.get(`/elevators/${ids[0]}`)).body;
    expect(one.maintenanceTechnicianId).toBe(tech.id);
    expect(one.faultTechnicianId).toBe(tech.id);
    await owner.post('/elevators/assign-technician', { ids: [ids[0]], role: 'FAULT', userId: null });
    const after = (await owner.get(`/elevators/${ids[0]}`)).body;
    expect(after).toMatchObject({ maintenanceTechnicianId: tech.id, faultTechnicianId: null });

    expect((await tech.client.post('/elevators/assign-technician', { ids, role: 'BOTH', userId: tech.id })).status).toBe(403);
    expect((await tech.client.get('/elevators/imported-technicians')).status).toBe(403);
    const bad = await owner.post('/elevators/assign-technician', { ids, role: 'BOTH', userId: '01a24bec-774f-7419-837a-10b8daef5ef9' });
    expect(bad.body.code).toBe('TECHNICIAN_NOT_FOUND');
  });
});
