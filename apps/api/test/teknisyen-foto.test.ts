import type { INestApplication } from '@nestjs/common';
import { DEFAULT_CHECKLIST } from '@artlift/shared';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ENV, type Env } from '../src/config/env.js';
import { signedUserPhotoUrl } from '../src/users/user-photo.service.js';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';
import { portalUser } from './portal-kit.js';

/**
 * Cenk 23.12.2026: teknisyen (personel) fotoğrafı müşteriye gösterilir (docs/01 "Profil fotoğrafı"). Müşteri tarafı kişi
 * yalnız kendisine görünen kayıttaki personelin fotoğrafını, kendisi için imzalanmış adresle görür.
 */
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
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

const H = (c: Client) => ({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' });
const upload = async (c: Client) => (await c.agent.post('/api/v1/me/photo').set(H(c)).attach('file', JPEG, { filename: 'a.jpg', contentType: 'image/jpeg' })).body.photoUrl as string;
const open = (c: Client, url: string) => c.agent.get(url).set(H(c));
const secret = () => app.get<Env>(ENV).ENCRYPTION_KEY;
async function tenantIdOf(slug: string) {
  const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await db.connect();
  const r = await db.query<{ id: string }>('SELECT id FROM tenant WHERE slug = $1', [slug]);
  await db.end();
  return r.rows[0]!.id;
}

async function setup(opts: { fault?: boolean } = {}) {
  const tech = await createStaff(app, owner, 'Teknisyen', '0533 620 00 01');
  const other = await createStaff(app, owner, 'Teknisyen', '0533 620 00 02');
  const techPhoto = await upload(tech.client);
  const otherPhoto = await upload(other.client);
  const c1 = (await owner.post('/customers', { name: 'Gül Sitesi' })).body;
  const b1 = (await owner.post('/buildings', { customerId: c1.id, name: 'Gül A Blok', latitude: HERE.latitude, longitude: HERE.longitude })).body;
  const e1 = (await owner.post('/elevators', { buildingId: b1.id, name: 'A Asansör', maintenanceTechnicianId: tech.id })).body;
  const c2 = (await owner.post('/customers', { name: 'Lale Sitesi' })).body;
  const b2 = (await owner.post('/buildings', { customerId: c2.id, name: 'Lale Blok' })).body;
  await owner.post('/elevators', { buildingId: b2.id, name: 'L Asansör', maintenanceTechnicianId: other.id });
  const resident = await portalUser(app, owner, 'BUILDING', b1.id, 'resident', '0532 620 00 03', 'Sakin');
  const manager = await portalUser(app, owner, 'BUILDING', b1.id, 'building_manager', '0532 620 00 04', 'Yonetici');
  const stranger = await portalUser(app, owner, 'BUILDING', b2.id, 'resident', '0532 620 00 05', 'Lale');
  const strangerPhoto = await upload(stranger.web);
  // Arıza: teknisyen atanır.
  if (opts.fault !== false) {
    const f = await owner.post('/faults', { elevatorId: e1.id, description: 'Kapı kapanmıyor' });
    expect((await owner.post(`/faults/${f.body.id}/assign`, { userId: tech.id })).status).toBe(201);
  }
  return { tech, other, techPhoto, otherPhoto, b1, e1, resident, manager, stranger, strangerPhoto };
}

describe('Teknisyen fotoğrafı portalda', () => {
  it('müşteri kendi binasındaki arızanın teknisyeninin fotoğrafını imzalı adresle görür; ad "Emre K." kalır', async () => {
    const s = await setup();
    const page = await s.resident.web.get(`/portal/elevators/${s.e1.id}`);
    expect(page.status).toBe(200);
    const fault = page.body.faults[0];
    expect(fault.technician).toBe('Test T.');
    expect(fault.technicianPhotoUrl).toMatch(new RegExp(`^/api/v1/users/${s.tech.id}/photo\\?v=[0-9a-f-]{36}&e=\\d+&s=[\\w-]{32}$`));
    const img = await open(s.resident.web, fault.technicianPhotoUrl);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/jpeg');
    // İmzasız (kimlikle) adres müşteriye kapalı kalır.
    expect((await open(s.resident.web, s.techPhoto)).status).toBe(403);
    // Personel imzasız adresle görmeye devam eder.
    expect((await open(owner, s.techPhoto)).status).toBe(200);
  });

  it('bakım kaydında bakımı yapanın adı ve fotoğrafı görünür', async () => {
    // Açık atanmış arıza bakım başlatmayı durdurur; bu senaryoda arıza yok.
    const s = await setup({ fault: false });
    const start = await s.tech.client.post('/maintenance/start', { code: s.e1.code, method: 'QR', location: HERE });
    expect(start.status, JSON.stringify(start.body)).toBe(201);
    const done = await s.tech.client.agent
      .post(`/api/v1/maintenance/${start.body.id}/complete`)
      .set(H(s.tech.client))
      .field('data', JSON.stringify({ completedAt: new Date().toISOString(), managerInformed: true, answers: ALL_OK, signatureMissingReason: 'Yönetici yoktu' }));
    expect(done.status, JSON.stringify(done.body)).toBe(201);
    const page = await s.manager.web.get(`/portal/elevators/${s.e1.id}`);
    const m = page.body.maintenances[0];
    expect(m.technician).toBe('Test T.');
    expect((await open(s.manager.web, m.technicianPhotoUrl)).status).toBe(200);
  });

  it('Mesajlar: personel yanıtı ve konuşmanın ustası fotoğraflı gelir; müşterinin kendi mesajında fotoğraf adresi yok', async () => {
    const s = await setup();
    const opt = await s.manager.web.get('/portal/conversations/options');
    const tech = opt.body.buildings[0].technicians[0];
    expect(tech).toMatchObject({ id: s.tech.id, name: 'Test T.' });
    expect((await open(s.manager.web, tech.photoUrl)).status).toBe(200);
    const conv = await s.manager.web.post('/portal/conversations', { subject: 'Kapı', body: 'Kapı sesli kapanıyor', recipient: 'TECHNICIAN', technicianId: s.tech.id, buildingId: s.b1.id });
    expect(conv.status, JSON.stringify(conv.body)).toBe(201);
    expect((await s.tech.client.post(`/conversations/${conv.body.id}/messages`, { body: 'Yarın bakarım', internal: false })).status).toBe(201);
    const thread = await s.manager.web.get(`/portal/conversations/${conv.body.id}`);
    const staffMsg = thread.body.messages.find((m: { side: string }) => m.side === 'STAFF');
    const ownMsg = thread.body.messages.find((m: { side: string }) => m.side === 'CUSTOMER');
    expect(staffMsg.author).toBe('Test T.');
    expect((await open(s.manager.web, staffMsg.authorPhotoUrl)).status).toBe(200);
    expect(ownMsg.authorPhotoUrl).toBeNull();
    expect((await open(s.manager.web, thread.body.technician.photoUrl)).status).toBe(200);
  });

  it('müşteri ilgisiz personelin ve başka müşterinin fotoğrafını göremez; imza başka kişiye geçmez', async () => {
    const s = await setup();
    // İlgisiz teknisyen: hiçbir portal yanıtında yok, kimlikle açılmaz.
    const page = await s.resident.web.get(`/portal/elevators/${s.e1.id}`);
    expect(JSON.stringify(page.body)).not.toContain(s.other.id);
    expect((await open(s.resident.web, s.otherPhoto)).status).toBe(403);
    // Başka müşterinin (sakin) fotoğrafı açılmaz.
    expect((await open(s.resident.web, s.strangerPhoto)).status).toBe(403);
    // Sunucunun kendi anahtarıyla bu kişi için imzalansa bile müşteri fotoğrafı imzalı yoldan verilmez (yalnız personel).
    const tenantId = await tenantIdOf('artlift');
    const sv = new URL(`http://x${s.strangerPhoto}`).searchParams.get('v')!;
    const forged = signedUserPhotoUrl(secret(), { tenantId, viewerId: s.resident.id, userId: s.stranger.id, fileId: sv });
    expect([403, 404]).toContain((await open(s.resident.web, forged)).status);
    // Başka kişiye imzalanmış adres (yönetici için) sakinde çalışmaz; uydurma imza ve süresi geçmiş imza da çalışmaz.
    const forManager = (await s.manager.web.get(`/portal/elevators/${s.e1.id}`)).body.faults[0].technicianPhotoUrl as string;
    expect((await open(s.resident.web, forManager)).status).toBe(403);
    expect((await open(s.stranger.web, forManager)).status).toBe(403);
    const tampered = forManager.replace(/s=[\w-]+$/, 's=' + 'A'.repeat(32));
    expect((await open(s.manager.web, tampered)).status).toBe(403);
    const v = new URL(`http://x${s.techPhoto}`).searchParams.get('v')!;
    const expired = signedUserPhotoUrl(secret(), { tenantId, viewerId: s.manager.id, userId: s.tech.id, fileId: v }, Date.now() - 3 * 86_400_000);
    expect((await open(s.manager.web, expired)).status).toBe(403);
    // Fotoğraf değişince eski imzalı adres açılmaz.
    await upload(s.tech.client);
    expect((await open(s.manager.web, forManager)).status).toBe(404);
  });

  it('başka firmanın personelinin fotoğrafı imzayla bile açılmaz', async () => {
    const s = await setup();
    const otherOwner = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    const foreignTech = await createStaff(app, otherOwner, 'Teknisyen', '0533 620 00 09');
    const foreignPhoto = await upload(foreignTech.client);
    const fv = new URL(`http://x${foreignPhoto}`).searchParams.get('v')!;
    const tenantId = await tenantIdOf('artlift');
    expect((await open(s.resident.web, foreignPhoto)).status).toBe(403);
    // Bu firmanın anahtarıyla bu kişi için imzalı adres bile başka firmanın kaydını bulamaz (firma süzgeci).
    const forged = signedUserPhotoUrl(secret(), { tenantId, viewerId: s.resident.id, userId: foreignTech.id, fileId: fv });
    expect([403, 404]).toContain((await open(s.resident.web, forged)).status);
  });
});
