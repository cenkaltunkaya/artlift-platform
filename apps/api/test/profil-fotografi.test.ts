import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createStaff, loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';

/** Cenk 22.12.2026: Profilim'den fotoğraf yükleme ve kalıcı dil tercihi. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const PASS = 'Sakin12345';

let app: INestApplication;
let owner: Client;
beforeAll(async () => {
  app = await startApp();
  await resetData();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
});
afterAll(async () => {
  await app.close();
});

const H = (c: Client) => ({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' });
const upload = (c: Client, buf: Buffer, contentType: string, filename = 'foto.jpg') =>
  c.agent.post('/api/v1/me/photo').set(H(c)).attach('file', buf, { filename, contentType });

async function portalUser(phone: string) {
  const cust = (await owner.post('/customers', { name: `Site ${phone.slice(-4)}` })).body;
  const b = (await owner.post('/buildings', { customerId: cust.id, name: 'A Blok' })).body;
  const inv = await owner.post('/invite-codes', { scopeType: 'BUILDING', scopeId: b.id, roleKey: 'resident' });
  await client(app).post('/public/portal/register', { code: inv.body.code, firstName: 'Ayşe', lastName: 'Sakin', phone, password: PASS, kvkk: true });
  const list = await owner.get(`/customer-users?q=${phone.replace(/\D/g, '').slice(-7)}`);
  await owner.post(`/portal/approvals/${list.body[0].id}/approve`);
  const c = client(app);
  await c.post('/auth/login', { phone, password: PASS });
  return { c, id: list.body[0].id as string };
}

describe('Profil fotoğrafı', () => {
  it('kişi kendi fotoğrafını yükler; adres /me ve personel listesinde görünür; dosya adı sunucuda üretilir', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 610 00 01');
    const res = await upload(tech.client, JPEG, 'image/jpeg', '../../etc/kotu ad.jpg');
    expect(res.status).toBe(201);
    expect(res.body.photoUrl).toMatch(new RegExp(`^/api/v1/users/${tech.id}/photo\\?v=[0-9a-f-]{36}$`));

    const me = (await tech.client.get('/me')).body;
    expect(me.user.photoFileId).toBeTruthy();
    const img = await tech.client.agent.get(res.body.photoUrl).set(H(tech.client));
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/jpeg');
    expect(img.headers['x-content-type-options']).toBe('nosniff');

    // Personel (ofis) görür; personel listesi ve teknisyen seçici dosya kimliğini taşır.
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 610 00 02');
    expect((await office.client.agent.get(res.body.photoUrl).set(H(office.client))).status).toBe(200);
    const users = (await owner.get('/users?limit=100')).body.items as { id: string; photoFileId: string | null }[];
    expect(users.find((u) => u.id === tech.id)?.photoFileId).toBe(me.user.photoFileId);
    const options = (await owner.get('/elevators/staff-options')).body as { id: string; photoFileId: string | null }[];
    expect(options.find((u) => u.id === tech.id)?.photoFileId).toBe(me.user.photoFileId);

    // Eski sürüm adresi (v) artık geçerli değil: değiştirilen fotoğraf eski adresle açılmaz.
    const again = await upload(tech.client, PNG, 'image/png');
    expect(again.status).toBe(201);
    expect((await tech.client.agent.get(res.body.photoUrl).set(H(tech.client))).status).toBe(404);
    expect((await tech.client.agent.get(again.body.photoUrl).set(H(tech.client))).headers['content-type']).toBe('image/png');

    // İşlem geçmişine yazılır.
    const audit = (await owner.get('/audit-logs?entityType=user')).body;
    const actions = (audit.items as { action: string; entityId: string }[]).filter((a) => a.entityId === tech.id).map((a) => a.action);
    expect(actions).toContain('user.photo');
  });

  it('türü uymayan, içeriği resim olmayan ve çok büyük dosya reddedilir', async () => {
    const svg = await upload(owner, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/svg+xml', 'x.svg');
    expect(svg.body.code).toBe('INVALID_FILE_TYPE');
    // Başlık "jpeg" diyor ama ilk baytlar resim değil.
    const fake = await upload(owner, Buffer.from('<html><script>alert(1)</script></html>'), 'image/jpeg', 'x.jpg');
    expect(fake.body.code).toBe('INVALID_FILE_TYPE');
    const big = await upload(owner, Buffer.concat([JPEG, Buffer.alloc(2 * 1024 * 1024 + 10)]), 'image/jpeg');
    expect(big.status).toBe(413);
    const none = await owner.agent.post('/api/v1/me/photo').set(H(owner));
    expect(none.body.code).toBe('FILE_REQUIRED');
  });

  it('başkasının fotoğrafını yalnız personel yöneticisi kaldırır; teknisyen kaldıramaz', async () => {
    const t1 = await createStaff(app, owner, 'Teknisyen', '0533 610 00 03');
    const t2 = await createStaff(app, owner, 'Teknisyen', '0533 610 00 04');
    await upload(t1.client, JPEG, 'image/jpeg');
    expect((await t2.client.del(`/users/${t1.id}/photo`)).status).toBe(403);
    // Yükleme uç noktası yalnız kendi hesabına yazar; başkası adına yükleme yolu yoktur.
    expect((await t2.client.agent.post(`/api/v1/users/${t1.id}/photo`).set(H(t2.client)).attach('file', JPEG, { filename: 'a.jpg', contentType: 'image/jpeg' })).status).toBe(404);
    expect((await t1.client.get('/me')).body.user.photoFileId).toBeTruthy();

    const removed = await owner.del(`/users/${t1.id}/photo`);
    expect(removed.status).toBe(200);
    expect((await t1.client.get('/me')).body.user.photoFileId).toBeNull();

    // Kişi kendisininkini kaldırabilir.
    await upload(t2.client, JPEG, 'image/jpeg');
    expect((await t2.client.del('/me/photo')).status).toBe(200);
    expect((await t2.client.get('/me')).body.user.photoFileId).toBeNull();
  });

  it('müşteri tarafı kişi kendi fotoğrafını yükler; teknisyen fotoğrafını imzasız adresle göremez (imzalı adres: teknisyen-foto.test)', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 610 00 05');
    const techPhoto = (await upload(tech.client, JPEG, 'image/jpeg')).body.photoUrl as string;
    const { c: resident, id } = await portalUser('0532 610 00 06');
    const own = await upload(resident, PNG, 'image/png');
    expect(own.status).toBe(201);
    expect((await resident.agent.get(own.body.photoUrl).set(H(resident))).status).toBe(200);
    expect((await resident.agent.get(techPhoto).set(H(resident))).status).toBe(403);
    expect((await resident.del(`/users/${tech.id}/photo`)).status).toBe(403);
    // Personel müşterinin fotoğrafını görür (portal kullanıcıları ekranı).
    expect((await owner.agent.get(own.body.photoUrl).set(H(owner))).status).toBe(200);
    expect(id).toBeTruthy();
  });

  it('başka firmanın kişisinin fotoğrafı açılmaz', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 610 00 07');
    const url = (await upload(tech.client, JPEG, 'image/jpeg')).body.photoUrl as string;
    // Oturumsuz istek reddedilir.
    expect((await client(app).agent.get(url).set({ 'x-tenant': 'artlift' })).status).toBe(401);
  });
});

describe('Dil tercihi', () => {
  it('kişinin seçtiği dil hesabına kaydedilir; başka cihazdan girişte de aynı gelir', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 610 00 08');
    expect((await tech.client.get('/me')).body.user.locale).toBe('tr');
    expect((await tech.client.patch('/me', { locale: 'en' })).status).toBe(200);
    // "Başka cihaz": yeni oturum.
    const second = await loginAs(app, '0533 610 00 08', 'YeniSifre456');
    expect((await second.get('/me')).body.user.locale).toBe('en');
    // Desteklenmeyen dil reddedilir (Arapça 16.12.2026'da kaldırıldı).
    expect((await second.patch('/me', { locale: 'ar' })).status).toBe(422);
    expect((await second.get('/me')).body.user.locale).toBe('en');
  });

  it('müşteri tarafı kişi de dilini değiştirebilir', async () => {
    const { c } = await portalUser('0532 610 00 09');
    expect((await c.patch('/me', { locale: 'en' })).status).toBe(200);
    expect((await c.get('/me')).body.user.locale).toBe('en');
  });
});
