import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CHECKLIST, istanbulDate, periodOf } from '@artlift/shared';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, paperOf, type Client } from './helpers.js';
import type { AppError } from '../src/common/errors.js';
import { splitUploads } from '../src/field/uploads.js';
import { PrismaService } from '../src/db/prisma.service.js';
import { MaintenanceService } from '../src/maintenance/maintenance.service.js';

// 1×1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const ALL_OK = Object.fromEntries(DEFAULT_CHECKLIST.flatMap((g) => g.items.map((i) => [i.id, 'OK'])));
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 12 };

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

/** located: bina konumu ofiste girilmiş (19.12.2026'dan beri konumsuz binada önce "ilk konum kaydı" istenir). */
async function setup(opts: { located?: boolean } = {}) {
  const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
  const c = await owner.post('/customers', { name: 'Gençsa Sitesi' });
  const b = await owner.post('/buildings', { customerId: c.body.id, name: 'B Blok', region: 'Nilüfer', ...(opts.located ? { latitude: HERE.latitude, longitude: HERE.longitude } : {}) });
  const e1 = await owner.post('/elevators', { buildingId: b.body.id, name: 'B Blok Asansör', maintenanceTechnicianId: tech.id });
  const e2 = await owner.post('/elevators', { buildingId: b.body.id, name: 'B Blok Yük', maintenanceTechnicianId: tech.id });
  return { tech, building: b.body, e1: e1.body, e2: e2.body };
}

function complete(c: Client, id: string, data: object, opts: { signature?: boolean; photos?: number } = {}) {
  let req = c.agent
    .post(`/api/v1/maintenance/${id}/complete`)
    .set({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' })
    .field('data', JSON.stringify({ completedAt: new Date().toISOString(), managerInformed: true, ...data }));
  if (opts.signature) req = req.attach('signature', PNG, { filename: 'imza.png', contentType: 'image/png' });
  for (let i = 0; i < (opts.photos ?? 0); i++) req = req.attach('photos', PNG, { filename: `f${i}.png`, contentType: 'image/png' });
  return req;
}

describe('Aylık bakım', () => {
  it('ay listesi otomatik açılır; QR + konumla başlar, tamamlanınca numara alır ve PDF üretilir', async () => {
    const { tech, building, e1 } = await setup();
    const mine = await tech.client.get('/maintenance/mine');
    expect(mine.status).toBe(200);
    expect(mine.body.period).toBe(periodOf(new Date()));
    expect(mine.body.items).toHaveLength(2);
    expect(mine.body.items[0].status).toBe('PLANNED');

    // QR atlamak yetki ister, konum zorunludur.
    const manual = await tech.client.post('/maintenance/start', { code: e1.code, method: 'MANUAL', qrSkipReason: 'Etiket yok', location: HERE });
    expect(manual.body.code).toBe('QR_REQUIRED');
    const noLoc = await tech.client.post('/maintenance/start', { code: e1.code, method: 'QR', location: null });
    expect(noLoc.body.code).toBe('LOCATION_REQUIRED');
    expect((await tech.client.post('/maintenance/start', { code: 'AL-99999', method: 'QR', location: HERE })).body.code).toBe('ELEVATOR_CODE_NOT_FOUND');

    // Binanın konumu yoktu: bakım başlamaz, önce "ilk konum kaydı" istenir (19.12.2026); konum sessizce yazılmaz.
    const need = await tech.client.post('/maintenance/start', { code: e1.code.toLowerCase(), method: 'QR', location: HERE });
    expect(need.status).toBe(400);
    expect(need.body).toMatchObject({ code: 'BUILDING_LOCATION_REQUIRED', meta: { buildingId: building.id, ref: { type: 'maintenance' } } });
    expect((await owner.get(`/buildings/${building.id}`)).body.latitude).toBeNull();
    const saved = await tech.client.post(`/field/buildings/${building.id}/location`, { ...HERE, ref: need.body.meta.ref });
    expect(saved.status).toBe(201);
    const start = await tech.client.post('/maintenance/start', { code: e1.code.toLowerCase(), method: 'QR', location: HERE });
    expect(start.status).toBe(201);
    expect(start.body).toMatchObject({ resumed: false, locationStatus: 'VERIFIED' });
    const b = await owner.get(`/buildings/${building.id}`);
    expect(b.body.latitude).toBeCloseTo(40.2219);
    // Aynı kişi tekrar okutursa kaldığı yerden devam eder.
    expect((await tech.client.post('/maintenance/start', { code: e1.code, method: 'QR', location: HERE })).body.resumed).toBe(true);
    expect((await tech.client.get('/maintenance/mine')).body.active.id).toBe(start.body.id);

    const id = start.body.id;
    const detail = await tech.client.get(`/maintenance/${id}`);
    expect(detail.body.checklist).toHaveLength(DEFAULT_CHECKLIST.length);
    expect(detail.body.price).toBeUndefined();

    // Eksik madde, imzasız ve gerekçesiz tamamlanamaz.
    const partial = await complete(tech.client, id, { answers: { 'pit-1': 'OK' }, signatureMissingReason: 'Yönetici yoktu' });
    expect(partial.body.code).toBe('CHECKLIST_INCOMPLETE');
    // Yönetici bilgilendirilmeden kapanmaz (imza isteğe bağlı).
    const notInformed = await complete(tech.client, id, { answers: ALL_OK, managerInformed: false });
    expect(notInformed.status).toBe(422);
    expect(notInformed.body.fields.managerInformed).toBe('errors.manager_informed_required');
    const noName = await complete(tech.client, id, { answers: ALL_OK }, { signature: true });
    expect(noName.body.fields.signerName).toBe('errors.required');
    expect((await complete(tech.client, id, { answers: ALL_OK, signerName: 'Ayşe' }, { signature: true, photos: 4 })).status).toBe(400);
    // Sunucu denetimi hata mesajına bakım/arıza sınırını (3) taşır; iş emri adımında 5'tir (work-order.test).
    const photo = { fieldname: 'photos', mimetype: 'image/png', buffer: PNG, size: PNG.length, originalname: 'f.png' };
    let err: unknown;
    try {
      splitUploads([photo, photo, photo, photo] as Parameters<typeof splitUploads>[0], '');
    } catch (e) {
      err = e;
    }
    expect((err as AppError).getResponse()).toMatchObject({ code: 'TOO_MANY_PHOTOS', messageKey: 'errors.too_many_photos', meta: { max: 3 } });

    const answers = { ...ALL_OK, 'pit-3': 'FAULT', 'hyd-1': 'NA' };
    const done = await complete(tech.client, id, { answers, signerName: 'Ayşe Yönetici', parts: [{ name: '25A Kaçak Akım', quantity: 1 }], note: 'Kuyu dibi nemli' }, { signature: true, photos: 2 });
    expect(done.status).toBe(201);
    expect(done.body.number).toMatch(/^BK-\d{4}-0001$/);

    const got = await owner.get(`/maintenance/${id}`);
    expect(got.body).toMatchObject({ status: 'COMPLETED', faultCount: 1, signerName: 'Ayşe Yönetici', note: 'Kuyu dibi nemli', managerInformed: true, managerSmsAt: null });
    expect(got.body.photoFileIds).toHaveLength(2);
    const img = await owner.get(`/maintenance/${id}/files/${got.body.signatureFileId}`);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');

    const pdf = await owner.agent.get(`/api/v1/maintenance/${id}/pdf`).set({ 'x-tenant': 'artlift' }).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(paperOf(pdf.body as Buffer)).toBe('A4');
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');

    expect((await tech.client.post('/maintenance/start', { code: e1.code, method: 'QR', location: HERE })).body.code).toBe('MAINTENANCE_ALREADY_DONE');
    const audit = await owner.get('/audit-logs?entityType=maintenance');
    expect(audit.body.items.map((i: { action: string }) => i.action)).toEqual(expect.arrayContaining(['maintenance.start', 'maintenance.complete']));
  });

  it('uzak konum işaretlenir; iptal edilen bakım beklemeye döner; aynı anda tek bakım', async () => {
    const { tech, e1, e2 } = await setup({ located: true });
    const first = await tech.client.post('/maintenance/start', { code: e1.code, method: 'QR', location: HERE });
    expect((await tech.client.post('/maintenance/start', { code: e2.code, method: 'QR', location: HERE })).body.code).toBe('ANOTHER_MAINTENANCE_IN_PROGRESS');
    expect((await tech.client.post(`/maintenance/${first.body.id}/cancel`)).status).toBe(201);
    expect((await tech.client.get(`/maintenance/${first.body.id}`)).body.status).toBe('PLANNED');

    // ~1,1 km uzakta: konum zorunluyken başlamaz.
    const away = { latitude: 40.2319, longitude: 28.9667 };
    const blocked = await tech.client.post('/maintenance/start', { code: e2.code, method: 'QR', location: away });
    expect(blocked.body.code).toBe('LOCATION_TOO_FAR');
    expect(blocked.body.meta.distance).toBeGreaterThan(1000);
    // Ofis konum zorunluluğunu geçici kapatınca başlar ama "uzak" olarak işaretlenir.
    const cfg = (await owner.get('/settings/maintenance')).body;
    expect((await owner.put('/settings/maintenance', { ...cfg, locationRequired: false })).status).toBe(200);
    const far = await tech.client.post('/maintenance/start', { code: e2.code, method: 'QR', location: away });
    expect(far.body.locationStatus).toBe('FAR');
    expect(far.body.distanceM).toBeGreaterThan(1000);
    const list = await owner.get('/maintenance?flag=FAR');
    expect(list.body.items).toHaveLength(1);
    expect(list.body.counts).toEqual({ PLANNED: 1, IN_PROGRESS: 1, COMPLETED: 0 });
  });

  it('yetki ile QR atlanabilir (gerekçe zorunlu); ofis listesi süzgeçleri ve asansör geçmişi', async () => {
    const { tech, e1 } = await setup({ located: true });
    const noReason = await owner.post('/maintenance/start', { code: e1.code, method: 'MANUAL', location: HERE });
    expect(noReason.status).toBe(422);
    const s = await owner.post('/maintenance/start', { code: e1.code, method: 'MANUAL', qrSkipReason: 'QR etiketi sökülmüş', location: HERE });
    expect(s.status).toBe(201);
    await complete(owner, s.body.id, { answers: ALL_OK });
    expect((await owner.get('/maintenance?flag=QR_SKIPPED')).body.items).toHaveLength(1);
    expect((await owner.get('/maintenance?flag=UNSIGNED')).body.items).toHaveLength(1);
    expect((await owner.get(`/maintenance?technicianId=${tech.id}&status=PLANNED`)).body.items).toHaveLength(1);
    expect((await owner.get('/maintenance?q=gencsa%20yuk')).body.items).toHaveLength(1);
    const history = await owner.get(`/maintenance?elevatorId=${e1.id}`);
    expect(history.body.items[0].status).toBe('COMPLETED');
  });

  it('yetki: teknisyen ofis listesini göremez, başkasının bakımını göremez; ofis bakım başlatamaz', async () => {
    const { e1 } = await setup();
    const other = await createStaff(app, owner, 'Teknisyen', '0533 333 33 33');
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const tech2Mine = await other.client.get('/maintenance/mine');
    expect(tech2Mine.body.items).toHaveLength(0);
    expect((await other.client.get('/maintenance')).status).toBe(403);
    const list = await owner.get('/maintenance');
    expect((await other.client.get(`/maintenance/${list.body.items[0].id}`)).status).toBe(404);
    expect((await office.client.post('/maintenance/start', { code: e1.code, method: 'QR', location: HERE })).status).toBe(403);
    expect((await office.client.get('/maintenance')).status).toBe(200);

    // Başka firmanın kodu bulunmaz.
    const otherOwner = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await otherOwner.post('/maintenance/start', { code: e1.code, method: 'QR', location: HERE })).body.code).toBe('ELEVATOR_CODE_NOT_FOUND');
  });

  it('ayar anahtarları: QR zorunluluğu kapalıyken herkes kodla, konum zorunluluğu kapalıyken konumsuz başlatabilir', async () => {
    const { tech, e1 } = await setup();
    const cfg = (await owner.get('/settings/maintenance')).body;
    expect(cfg).toMatchObject({ locationRequired: true, qrRequired: true });
    await owner.put('/settings/maintenance', { ...cfg, qrRequired: false, locationRequired: false });
    const s = await tech.client.post('/maintenance/start', { code: e1.code, method: 'MANUAL', location: null });
    expect(s.status).toBe(201);
    expect(s.body.locationStatus).toBe('MISSING');
    expect((await owner.get('/maintenance?flag=FAR')).body.items).toHaveLength(1);
    expect((await owner.get('/maintenance?flag=QR_SKIPPED')).body.items).toHaveLength(1);
    const audit = await owner.get('/audit-logs?entityType=maintenance');
    expect(audit.body.items[0].after).toMatchObject({ method: 'MANUAL', locationRequired: false, qrRequired: false });
  });

  it('bakım ayarları: mesafe ve kontrol listesi değişir; teknisyen değiştiremez', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const cfg = await tech.client.get('/settings/maintenance');
    expect(cfg.body.radiusM).toBe(150);
    expect(cfg.body.checklist[0].items[0].title).toBe('Kuyu dibi temizliği');
    const checklist = [{ id: 'g', title: 'Genel', items: [{ id: 'g-1', title: 'Genel kontrol' }] }];
    expect((await tech.client.put('/settings/maintenance', { radiusM: 50, checklist })).status).toBe(403);
    const r = await owner.put('/settings/maintenance', { radiusM: 50, checklist });
    expect(r.status).toBe(200);
    expect(r.body.radiusM).toBe(50);
    expect((await owner.put('/settings/maintenance', { radiusM: 5, checklist })).status).toBe(422);
    const dup = [{ id: 'g', title: 'Genel', items: [{ id: 'x', title: 'A' }, { id: 'x', title: 'B' }] }];
    expect((await owner.put('/settings/maintenance', { radiusM: 50, checklist: dup })).status).toBe(422);
  });
});

/** Denetim 24.12.2026, mimari-08: liste aşağı kaydırılırken ay yeniden taranmaz. */
describe('mimari-08: bakım listesi sayfalama', () => {
  it('ilk sayfa ayın kayıtlarını açar; "devamını yükle" isteği yeniden taramaz ve kalan satırları eksiksiz verir', async () => {
    const c = (await owner.post('/customers', { name: 'Sayfa Yönetimi' })).body;
    const b = (await owner.post('/buildings', { customerId: c.id, name: 'Sayfa Apt.' })).body;
    for (let i = 0; i < 5; i++) expect((await owner.post('/elevators', { buildingId: b.id, name: `A${i}` })).status).toBe(201);
    const svc = app.get(MaintenanceService);
    const original = svc.ensurePeriod.bind(svc);
    let calls = 0;
    svc.ensurePeriod = async (t: string, p: string) => {
      calls++;
      return original(t, p);
    };
    try {
      const first = (await owner.get('/maintenance?limit=2')).body;
      expect(calls).toBe(1);
      expect(first.items).toHaveLength(2);
      expect(first.counts.PLANNED).toBe(5);
      const ids = new Set<string>(first.items.map((m: { id: string }) => m.id));
      let cursor: string | null = first.nextCursor;
      while (cursor) {
        const next = (await owner.get(`/maintenance?limit=2&cursor=${cursor}`)).body;
        for (const m of next.items as { id: string }[]) ids.add(m.id);
        // Sayılar yalnız ilk sayfada hesaplanır.
        expect(next.counts).toBeUndefined();
        expect(next.when).toBeUndefined();
        cursor = next.nextCursor;
      }
      expect(ids.size).toBe(5);
      expect(calls).toBe(1);
    } finally {
      svc.ensurePeriod = original;
    }
  });

  it('tek sorgudaki sayılar, aynı süzgeçle açılan listelerin satır sayısına eşittir (önceki aydan kalan, gününü geçen, günsüz, tamamlanan)', async () => {
    const c = (await owner.post('/customers', { name: 'Sayım Yönetimi' })).body;
    const b = (await owner.post('/buildings', { customerId: c.id, name: 'Sayım Apt.', region: 'Nilüfer' })).body;
    const other = (await owner.post('/buildings', { customerId: c.id, name: 'Öbür Apt.', region: 'Osmangazi' })).body;
    const ids: string[] = [];
    for (let i = 0; i < 9; i++) ids.push((await owner.post('/elevators', { buildingId: i < 7 ? b.id : other.id, name: `S${i}` })).body.id);
    await owner.get('/maintenance?limit=1');
    const day = (n: number) => new Date(Date.parse(`${istanbulDate()}T00:00:00Z`) + n * 86_400_000);
    const month = new Date(`${periodOf(new Date())}-01T00:00:00Z`);
    const lastMonth = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() - 1, 1));
    const tenantId = (await app.get(PrismaService).client.tenant.findUniqueOrThrow({ where: { slug: 'artlift' } })).id;
    await app.get(PrismaService).tx(tenantId, async (tx) => {
      const set = (i: number, data: object) => tx.maintenance.updateMany({ where: { elevatorId: ids[i]!, period: month }, data });
      await set(0, { plannedDate: day(-1) });
      await set(1, { plannedDate: day(0) });
      await set(2, { plannedDate: day(6) });
      await set(3, { plannedDate: day(7) });
      await set(4, { plannedDate: day(-1), status: 'COMPLETED', completedAt: new Date() });
      await set(5, { status: 'COMPLETED', completedAt: new Date() });
      await set(7, { plannedDate: day(0), status: 'IN_PROGRESS' });
      const old = (i: number, data: object) => tx.maintenance.create({ data: { id: randomUUID(), tenantId, elevatorId: ids[i]!, period: lastMonth, ...data } });
      await old(0, {});
      await old(1, { plannedDate: day(-20) });
      await old(2, { status: 'COMPLETED', completedAt: new Date() });
    });
    for (const base of ['', `&region=${encodeURIComponent('Nilüfer')}`, `&period=${lastMonth.toISOString().slice(0, 7)}`]) {
      const all = (await owner.get(`/maintenance?limit=100${base}`)).body;
      const rows = async (extra: string) => (await owner.get(`/maintenance?limit=100${base}${extra}`)).body.items.length as number;
      for (const w of ['OVERDUE', 'TODAY', 'WEEK', 'UNPLANNED'] as const) expect([base, w, all.when[w]]).toEqual([base, w, await rows(`&when=${w}`)]);
      for (const st of ['PLANNED', 'IN_PROGRESS', 'COMPLETED'] as const) expect([base, st, all.counts[st]]).toEqual([base, st, await rows(`&status=${st}`)]);
      expect(Object.values(all.counts as Record<string, number>).reduce((x, y) => x + y, 0)).toBe(all.items.length);
    }
    const cur = (await owner.get('/maintenance?limit=100')).body;
    expect(cur.when).toEqual({ OVERDUE: 3, TODAY: 2, WEEK: 3, UNPLANNED: 2 });
  });
});
