import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, DEFAULT_WORK_HOURS, istanbulDate } from '@artlift/shared';
import { client, createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';
import { portalUser } from './portal-kit.js';

/**
 * Denetim 24.12.2026, test-14: fotoğraf ve dosya indirme/yükleme adreslerinde "başkası açamaz" güvencesi.
 * Her dosya adresi için: yetkili açar; aynı firmadan yetkisiz kişi açamaz; başka firma, başka binanın sakini ve
 * girişsiz kişi açamaz; başka kaydın dosya kimliğiyle açılamaz. Kurulum bir kez yapılır (dosyalar salt okunur sınanır).
 */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };
const TODAY = istanbulDate();
const H = (c: Client) => ({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' });

let app: INestApplication;
let owner: Client;
let other: Client;
let tech: { id: string; client: Client };
let tech2: { id: string; client: Client };
let office: { id: string; client: Client };
let warehouse: { id: string; client: Client };
let resident: Client;
let stranger: Client;
let anon: Client;
let elevator: { id: string; code: string };
let customerId: string;

beforeAll(async () => {
  app = await startApp();
  await resetData();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
  // Günün her saatinde aynı sonuç: mesai hep açık (arıza havuza düşer, teknisyen üstlenir).
  const hours = await owner.put('/settings/work-hours', { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map(() => ({ open: true, start: '00:00', end: '23:59' })) });
  if (hours.status !== 200) throw new Error(JSON.stringify(hours.body));
  tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  tech2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
  office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
  warehouse = await createStaff(app, owner, 'Depo / Satın alma', '0533 666 66 66');
  const c = (await owner.post('/customers', { name: 'Gençsa Sitesi', phone: '0532 111 00 00' })).body;
  customerId = c.id;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok', latitude: HERE.latitude, longitude: HERE.longitude })).body;
  const b2 = (await owner.post('/buildings', { customerId: c.id, name: 'B Blok' })).body;
  elevator = (await owner.post('/elevators', { buildingId: b.id, name: 'A Asansör', maintenanceTechnicianId: tech.id })).body;
  resident = (await portalUser(app, owner, 'BUILDING', b.id, 'resident', '0532 700 00 03')).web;
  stranger = (await portalUser(app, owner, 'BUILDING', b2.id, 'resident', '0532 700 00 09')).web;
  anon = client(app);
}, 120_000);
afterAll(async () => {
  await app.close();
});

/** Yetkili açar (200 + içerik türü); verilenlerin hiçbiri açamaz (401/403/404; asla 200). */
async function expectClosed(url: string, denied: Record<string, Client>) {
  for (const [name, c] of Object.entries(denied)) {
    const r = await c.get(url);
    expect([401, 403, 404], `${name} ${url} → ${r.status}`).toContain(r.status);
  }
}
async function expectOpen(url: string, allowed: Record<string, Client>, mime = 'image/png') {
  for (const [name, c] of Object.entries(allowed)) {
    const r = await c.get(url);
    expect(r.status, `${name} ${url}`).toBe(200);
    expect(r.headers['content-type'], name).toContain(mime);
  }
}

describe('test-14 Arıza fotoğrafı ve imzası: GET /faults/:id/files/:fileId', () => {
  it('ofis ve işi yapan teknisyen açar; başka teknisyen, depo, sakinler, başka firma ve girişsiz kişi açamaz', async () => {
    const f = (await owner.post('/faults', { elevatorId: elevator.id, description: 'Kapı kapanmıyor' })).body;
    expect((await tech.client.post(`/faults/${f.id}/claim`)).status).toBe(201);
    expect((await tech.client.post('/faults/arrive', { code: elevator.code, method: 'QR', location: HERE, faultId: f.id })).status).toBe(201);
    const done = await tech.client.agent
      .post(`/api/v1/faults/${f.id}/complete`)
      .set(H(tech.client))
      .field('data', JSON.stringify({ completedAt: new Date().toISOString(), runState: 'WORKING', cause: 'ORDINARY', managerInformed: true, note: 'Ayar yapıldı', signerName: 'Ceren Yılmaz' }))
      .attach('photos', PNG, { filename: 'kapi.png', contentType: 'image/png' })
      .attach('signature', PNG, { filename: 'imza.png', contentType: 'image/png' });
    expect(done.status, JSON.stringify(done.body)).toBe(201);
    const got = (await owner.get(`/faults/${f.id}`)).body as { photoFileIds: string[]; signatureFileId: string };
    expect(got.photoFileIds).toHaveLength(1);
    const urls = [`/faults/${f.id}/files/${got.photoFileIds[0]}`, `/faults/${f.id}/files/${got.signatureFileId}`];
    for (const url of urls) {
      await expectOpen(url, { owner, office: office.client, tech: tech.client });
      await expectClosed(url, { tech2: tech2.client, warehouse: warehouse.client, resident, stranger, other, anon });
    }
    // Başka arızanın kimliğiyle bu dosya açılamaz (dosya kimliği tek başına yetmez).
    const f2 = (await owner.post('/faults', { elevatorId: elevator.id, description: 'Işık yanmıyor' })).body;
    expect((await owner.get(`/faults/${f2.id}/files/${got.photoFileIds[0]}`)).status).toBe(404);
    expect((await owner.get(`/faults/${f.id}/files/${randomUUID()}`)).status).toBe(404);
  });
});

describe('web-kod-21 Küçük önizleme: fotoğraf adresi + ?w=320', () => {
  it('yetkili küçük kopyayı alır, asıl dosya aynen kalır; yetkisize önizleme de kapalı; üretilemeyen dosyada asıl gelir', async () => {
    // Gerçekçi ayrıntı için gürültülü 1600x1200 JPEG
    const big = await sharp({ create: { width: 1600, height: 1200, channels: 3, background: '#888', noise: { type: 'gaussian', mean: 128, sigma: 30 } } }).jpeg({ quality: 80 }).toBuffer();
    const a = await owner.post('/assets', { name: 'Matkap', type: 'TOOL' });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    const up = (buf: Buffer, contentType: string) => owner.agent.post(`/api/v1/assets/${a.body.id}/photos`).set(H(owner)).attach('photos', buf, { filename: 'f', contentType });
    expect((await up(big, 'image/jpeg')).status).toBe(201);
    const bytes = async (c: Client, u: string) => {
      const r = await c.agent.get(`/api/v1${u}`).set(H(c)).buffer(true).parse((res, cb) => {
        const parts: Buffer[] = [];
        res.on('data', (d: Buffer) => parts.push(d));
        res.on('end', () => cb(null, Buffer.concat(parts)));
      });
      return { status: r.status, mime: r.headers['content-type'] as string, cache: r.headers['cache-control'] as string, body: r.body as Buffer };
    };
    const id = ((await owner.get(`/assets/${a.body.id}`)).body.photoFileIds as string[])[0]!;
    const url = `/assets/${a.body.id}/files/${id}`;
    const small = await bytes(owner, `${url}?w=320`);
    expect(small.status).toBe(200);
    expect(small.mime).toContain('image/webp');
    expect(small.cache).toContain('private');
    const meta = await sharp(small.body).metadata();
    expect(Math.min(meta.width!, meta.height!)).toBe(320);
    expect(small.body.length).toBeLessThan(big.length / 4);
    // Asıl dosya değişmedi; tanınmayan boy asıl dosyayı verir
    for (const u of [url, `${url}?w=5000`]) {
      const full = await bytes(owner, u);
      expect(full.mime).toContain('image/jpeg');
      expect(full.body.equals(big)).toBe(true);
    }
    await expectClosed(`${url}?w=320`, { tech2: tech2.client, resident, stranger, other, anon });
    // Çok küçük görselde kopya asıldan küçük çıkmaz: asıl gelir
    expect((await up(PNG, 'image/png')).status).toBe(201);
    const ids = (await owner.get(`/assets/${a.body.id}`)).body.photoFileIds as string[];
    const tiny = await bytes(owner, `/assets/${a.body.id}/files/${ids.find((x) => x !== id)}?w=320`);
    expect(tiny.status).toBe(200);
    expect(tiny.body.equals(PNG) || tiny.mime.includes('webp')).toBe(true);
  });
});

describe('test-14 Tahsilat eki: POST + GET /payments/:id/files', () => {
  it('ofis ve tahsilatı yapan teknisyen ekler/açar; başka teknisyen, depo, sakin, başka firma ve girişsiz kişi ekleyemez/açamaz', async () => {
    expect((await owner.post('/account/entries', { customerId, direction: 'DEBIT', amount: '5000', vatRate: '0', description: 'Bakım', reason: 'Test borcu' })).status).toBe(201);
    const p = await tech.client.post('/payments', { clientId: randomUUID(), customerId, amount: '500', method: 'CASH', payerName: 'Ceren Yılmaz' });
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    const add = (c: Client) => c.agent.post(`/api/v1/payments/${p.body.id}/files`).set(H(c)).attach('file', PNG, { filename: 'dekont.png', contentType: 'image/png' });

    for (const [name, c] of Object.entries({ tech2: tech2.client, warehouse: warehouse.client, resident, stranger, other, anon })) {
      const r = await add(c);
      expect([401, 403, 404], `${name} ek yükleme → ${r.status}`).toContain(r.status);
    }
    expect(((await owner.get(`/payments/${p.body.id}`)).body.fileIds ?? []) as string[]).toHaveLength(0);

    const up = await add(tech.client);
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    const fileIds = (await owner.get(`/payments/${p.body.id}`)).body.fileIds as string[];
    expect(fileIds).toHaveLength(1);
    const url = `/payments/${p.body.id}/files/${fileIds[0]}`;
    await expectOpen(url, { owner, office: office.client, tech: tech.client });
    await expectClosed(url, { tech2: tech2.client, warehouse: warehouse.client, resident, stranger, other, anon });

    // Başka tahsilatın kimliğiyle açılamaz.
    const p2 = await owner.post('/payments', { customerId, amount: '100', method: 'CASH', payerName: 'Ceren' });
    expect(p2.status).toBe(201);
    expect((await owner.get(`/payments/${p2.body.id}/files/${fileIds[0]}`)).status).toBe(404);
  });
});

describe('test-14 Demirbaş fotoğrafı: POST /assets/:id/photos + GET /assets/:id/files/:fileId', () => {
  it('yalnız demirbaş yetkilisi yükler ve açar; teknisyen kendi zimmetinde olmayan demirbaşın fotoğrafını açamaz; başka firma ve sakin açamaz', async () => {
    const a = await owner.post('/assets', { name: 'İzolasyon ölçer', type: 'MEASURING', serial: 'IM-778', value: '12500', calibrationUntil: addDays(TODAY, 200) });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    const add = (c: Client) => c.agent.post(`/api/v1/assets/${a.body.id}/photos`).set(H(c)).attach('photos', PNG, { filename: 'cihaz.png', contentType: 'image/png' });
    for (const [name, c] of Object.entries({ tech: tech.client, tech2: tech2.client, resident, stranger, other, anon })) {
      const r = await add(c);
      expect([401, 403, 404], `${name} fotoğraf yükleme → ${r.status}`).toContain(r.status);
    }
    const up = await add(owner);
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    const fileId = ((await owner.get(`/assets/${a.body.id}`)).body.photoFileIds as string[])[0]!;
    expect(fileId).toBeTruthy();
    const url = `/assets/${a.body.id}/files/${fileId}`;
    await expectOpen(url, { owner });
    await expectClosed(url, { tech: tech.client, tech2: tech2.client, resident, stranger, other, anon });
    // Başka demirbaşın kimliğiyle açılamaz.
    const a2 = (await owner.post('/assets', { name: 'Matkap', type: 'TOOL' })).body;
    expect((await owner.get(`/assets/${a2.id}/files/${fileId}`)).status).toBe(404);
  });
});

describe('test-14 Denetim dosyası ve kusur fotoğrafı: POST /inspections/:id/files, /defects/:defectId/photo', () => {
  it('ofis ekler; teknisyen, depo, sakinler, başka firma ve girişsiz kişi ekleyemez; eklenen dosyayı başka firma ve başka binanın sakini açamaz', async () => {
    const created = await office.client.agent
      .post('/api/v1/inspections')
      .set(H(office.client))
      .field('data', JSON.stringify({ elevatorId: elevator.id, inspectedOn: addDays(TODAY, -3), labelColor: 'YELLOW', bodyName: 'Örnek Muayene A.Ş.', reportNo: 'R-1' }))
      .attach('files', PNG, { filename: 'rapor.png', contentType: 'image/png' });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.id as string;
    const d = await office.client.post(`/inspections/${id}/defects`, { defects: [{ title: 'Kuyu aydınlatması', responsibility: 'OURS', color: 'YELLOW' }] });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    const defectId = d.body.defects[0].id as string;

    const addFile = (c: Client) => c.agent.post(`/api/v1/inspections/${id}/files`).set(H(c)).attach('files', PNG, { filename: 'ek.png', contentType: 'image/png' });
    const addPhoto = (c: Client, inspectionId = id) => c.agent.post(`/api/v1/inspections/${inspectionId}/defects/${defectId}/photo`).set(H(c)).attach('photo', PNG, { filename: 'kusur.png', contentType: 'image/png' });
    const denied = { tech: tech.client, tech2: tech2.client, warehouse: warehouse.client, resident, stranger, other, anon };
    for (const [name, c] of Object.entries(denied)) {
      const r1 = await addFile(c);
      expect([401, 403, 404], `${name} dosya ekleme → ${r1.status}`).toContain(r1.status);
      const r2 = await addPhoto(c);
      expect([401, 403, 404], `${name} kusur fotoğrafı → ${r2.status}`).toContain(r2.status);
    }
    expect((await owner.get(`/inspections/${id}`)).body.files).toHaveLength(1);

    const up = await addFile(office.client);
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    expect(up.body.files).toHaveLength(2);
    const ph = await addPhoto(office.client);
    expect(ph.status, JSON.stringify(ph.body)).toBe(201);
    // Başka denetimin kimliğiyle bu kusura fotoğraf eklenemez.
    const second = await office.client.agent
      .post('/api/v1/inspections')
      .set(H(office.client))
      .field('data', JSON.stringify({ elevatorId: elevator.id, inspectedOn: addDays(TODAY, -2), labelColor: 'GREEN', bodyName: 'Örnek Muayene A.Ş.', reportNo: 'R-2', kind: 'FOLLOW_UP' }))
      .attach('files', PNG, { filename: 'rapor2.png', contentType: 'image/png' });
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    expect((await addPhoto(office.client, second.body.id)).status).toBe(404);

    const files = (await owner.get(`/inspections/${id}`)).body.files as { id: string }[];
    expect(files.length).toBeGreaterThanOrEqual(2);
    for (const f of files) {
      const url = `/inspections/${id}/files/${f.id}`;
      await expectOpen(url, { owner, office: office.client });
      await expectClosed(url, { stranger, other, anon, warehouse: warehouse.client });
    }
  });
});

describe('test-14 Sahadan gelen işlenmemiş kayıt eki: GET /field/unprocessed/:id/files/:fileId', () => {
  it('gönderen ve ofis açar; başka teknisyen, sakin, başka firma ve girişsiz kişi kaydı da ekini de açamaz', async () => {
    const m = await tech.client.post('/maintenance/start', { code: elevator.code, method: 'QR', location: HERE });
    expect(m.status, JSON.stringify(m.body)).toBe(201);
    const sent = await tech.client.agent
      .post('/api/v1/field/unprocessed')
      .set(H(tech.client))
      .field('data', JSON.stringify({ clientId: randomUUID(), action: 'MAINTENANCE_COMPLETE', method: 'POST', path: `/maintenance/${m.body.id}/complete`, payload: { answers: { a: 'OK' } }, errorStatus: 409, errorCode: 'MAINTENANCE_NOT_STARTED', occurredAt: new Date().toISOString() }))
      .attach('files', PNG, { filename: 'kuyu.png', contentType: 'image/png' });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    expect(sent.body.fileCount).toBe(1);
    const id = sent.body.id as string;
    const detail = (await office.client.get(`/field/unprocessed/${id}`)).body as { files: { id: string }[] };
    expect(detail.files).toHaveLength(1);
    const url = `/field/unprocessed/${id}/files/${detail.files[0]!.id}`;
    const denied = { tech2: tech2.client, warehouse: warehouse.client, resident, stranger, other, anon };
    await expectOpen(url, { owner, office: office.client, tech: tech.client });
    await expectClosed(url, denied);
    await expectClosed(`/field/unprocessed/${id}`, denied);
    expect((await owner.get(`/field/unprocessed/${id}/files/${randomUUID()}`)).status).toBe(404);
  });
});
