import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CHECKLIST, DEFAULT_WORK_HOURS, localParts } from '@artlift/shared';
import { ENV, type Env } from '../src/config/env.js';
import { PrismaService } from '../src/db/prisma.service.js';
import { notifyUsers } from '../src/messaging/outbox.js';
import { MOBILE_PUSH_PROVIDER, type FakeMobilePushProvider } from '../src/messaging/mobile-push.js';
import { findForbiddenKey } from '../src/field/sync.views.js';
import {
  client,
  createStaff,
  flush,
  loginAs,
  OTHER_OWNER,
  OWNER,
  pushes,
  resetData,
  sms,
  startApp,
  STRONG,
  type Client,
} from './helpers.js';

const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };
const ALWAYS_OPEN = {
  ...DEFAULT_WORK_HOURS,
  days: DEFAULT_WORK_HOURS.days.map(() => ({ open: true, start: '00:00', end: '23:59' })),
};
const ALL_OK = Object.fromEntries(DEFAULT_CHECKLIST.flatMap((g) => g.items.map((i) => [i.id, 'OK'])));
const PASS = 'Portal2026x';
const MANAGER = '+905329998877';
const MIN = 60_000;
const CURRENT = '1.3.0';
const OLD = '1.1.0';

let app: INestApplication;
let owner: Client;
let tenantId: string;

async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await c.connect();
  try {
    return (await c.query(text, params)).rows as T[];
  } finally {
    await c.end();
  }
}

const expo = () => app.get<FakeMobilePushProvider>(MOBILE_PUSH_PROVIDER);

/** Uygulama gibi istek atan istemci (X-Client: mobile, sürüm başlığı, Bearer token). */
function mobile(token?: string, version: string | null = CURRENT, tenant = 'artlift') {
  const h: Record<string, string> = { 'x-tenant': tenant, 'x-client': 'mobile', 'x-app-platform': 'android' };
  if (version) h['x-app-version'] = version;
  if (token) h.authorization = `Bearer ${token}`;
  else h['x-requested-with'] = 'artlift';
  const s = () => request(app.getHttpServer());
  return {
    get: (url: string, extra: Record<string, string> = {}) =>
      s()
        .get(`/api/v1${url}`)
        .set({ ...h, ...extra }),
    post: (url: string, body: object = {}) => s().post(`/api/v1${url}`).set(h).send(body),
    put: (url: string, body: object) => s().put(`/api/v1${url}`).set(h).send(body),
    multipart: (url: string) => s().post(`/api/v1${url}`).set(h),
  };
}
type Mobile = ReturnType<typeof mobile>;

async function mobileLogin(phone: string, password = STRONG, tenant = 'artlift') {
  const r = await mobile(undefined, CURRENT, tenant).post('/auth/login', { phone, password });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return {
    access: r.body.accessToken as string,
    refresh: r.body.refreshToken as string,
    c: mobile(r.body.accessToken as string, CURRENT, tenant),
  };
}

const device = (overrides: Record<string, unknown> = {}) => ({
  platform: 'ANDROID',
  appVersion: CURRENT,
  osVersion: '14',
  model: 'Pixel',
  pushStatus: 'GRANTED',
  pushToken: `ExponentPushToken[${randomUUID()}]`,
  ...overrides,
});

async function registerDevice(c: Mobile, overrides: Record<string, unknown> = {}) {
  const id = randomUUID();
  const r = await c.put(`/mobile/devices/${id}`, device(overrides));
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return id;
}

async function setup() {
  await owner.put('/settings/work-hours', ALWAYS_OPEN);
  const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  const tech2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
  const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
  const c1 = (await owner.post('/customers', { name: 'Gençsa Sitesi' })).body;
  const c2 = (await owner.post('/customers', { name: 'Başka Apartman' })).body;
  const b1 = (
    await owner.post('/buildings', {
      customerId: c1.id,
      name: 'B Blok',
      managerName: 'Ceren',
      managerPhone: '0532 999 88 77',
      latitude: HERE.latitude,
      longitude: HERE.longitude,
    })
  ).body;
  const b2 = (
    await owner.post('/buildings', {
      customerId: c2.id,
      name: 'Uzak Bina',
      latitude: HERE.latitude,
      longitude: HERE.longitude,
    })
  ).body;
  const e1 = (await owner.post('/elevators', { buildingId: b1.id, name: 'B Blok Asansör' })).body;
  const e2 = (await owner.post('/elevators', { buildingId: b2.id, name: 'Uzak Asansör' })).body;
  await owner.patch(`/elevators/${e1.id}`, { version: e1.version, maintenanceTechnicianId: tech.id });
  return { tech, tech2, office, c1, c2, b1, b2, e1, e2 };
}

async function portalUser(code: string, phone: string, roleKey: 'resident' | 'building_manager') {
  const r = await client(app).post('/public/portal/register', {
    firstName: 'Ayşe',
    lastName: 'Sakin',
    password: PASS,
    kvkk: true,
    code,
    phone,
    roleKey,
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const list = await owner.get(`/customer-users?q=${encodeURIComponent(phone.replace(/\D/g, '').slice(-7))}`);
  const id = list.body[0].id as string;
  expect((await owner.post(`/portal/approvals/${id}/approve`)).status).toBe(201);
  return id;
}

beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  await resetData();
  sms(app).outbox.length = 0;
  sms(app).failNext.length = 0;
  pushes(app).outbox.length = 0;
  expo().outbox.length = 0;
  expo().failNext.length = 0;
  expo().receiptErrors.clear();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  tenantId = (await sql<{ id: string }>(`SELECT id FROM tenant WHERE slug = 'artlift'`))[0]!.id;
});
afterAll(async () => {
  await app.close();
});

describe('Aşama 14: uygulama sürümü, cihaz kaydı, oturum', () => {
  it('oturumsuz ayar uç noktası sürüm ve mağaza bağlantılarını döner (eski sürüm de okur)', async () => {
    const r = await mobile(undefined, OLD).get('/public/mobile/config');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ minVersion: '1.2.0', latestVersion: '1.3.0' });
    expect(r.body.storeUrls.ios).toMatch(/^https:/);
    expect(r.body.storeUrls.android).toMatch(/^https:/);
    expect(typeof r.body.webUrl).toBe('string');
  });

  it('eski sürüm yeni iş başlatamaz (426), ama bekleyen saha kaydını gönderebilir; web etkilenmez', async () => {
    const { tech } = await setup();
    const login = await mobileLogin('0533 111 11 11');
    const old = mobile(login.access, OLD);
    const blocked = await old.get('/field/sync');
    expect(blocked.status).toBe(426);
    expect(blocked.body.code).toBe('APP_UPDATE_REQUIRED');
    expect(JSON.stringify(blocked.body)).toContain('1.2.0');
    expect((await old.post('/maintenance/start', { code: 'X', method: 'QR', location: HERE })).status).toBe(
      426,
    );
    // Kuyruktaki kayıt (bakım tamamlama) ve işlenemeyen kayıt sürüm engeline takılmaz.
    expect(
      (await old.multipart(`/maintenance/${randomUUID()}/complete`).field('data', '{}')).status,
    ).not.toBe(426);
    expect((await old.get('/field/unprocessed?mine=1')).status).toBe(200);
    expect(
      (await old.put(`/mobile/devices/${randomUUID()}`, device({ appVersion: OLD }))).body.updateRequired,
    ).toBe(true);
    // Giriş ve yenileme açık kalır (kişi güncelleyene kadar bekleyen kaydını gönderebilsin).
    expect((await mobile(undefined, OLD).post('/auth/refresh', { refreshToken: login.refresh })).status).toBe(
      200,
    );
    // Web (X-Client yok) sürüm başlığına bakılmaz.
    expect((await tech.client.get('/field/sync')).status).toBe(200);
  });

  it('cihaz kaydı: token hiçbir yanıtta dönmez; aynı kurulumla başkası girerse cihaz ona geçer; başkasının cihazını kapatamaz', async () => {
    await setup();
    const a = await mobileLogin('0533 111 11 11');
    const b = await mobileLogin('0533 222 22 22');
    const installation = randomUUID();
    const token = 'ExponentPushToken[aaaa]';
    const r = await a.c.put(`/mobile/devices/${installation}`, device({ pushToken: token }));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      installationId: installation,
      platform: 'ANDROID',
      pushStatus: 'GRANTED',
      updateRequired: false,
      minVersion: '1.2.0',
      latestVersion: '1.3.0',
    });
    expect(JSON.stringify(r.body)).not.toContain(token);
    expect(r.body).not.toHaveProperty('pushToken');
    expect(r.body).not.toHaveProperty('nativeToken');

    expect((await mobile().put(`/mobile/devices/${installation}`, device())).status).toBe(401);
    expect((await a.c.put('/mobile/devices/not-a-uuid', device())).status).toBe(400);
    expect((await a.c.put(`/mobile/devices/${randomUUID()}`, device({ platform: 'WINDOWS' }))).status).toBe(
      422,
    );

    // Başkası kapatmaya çalışırsa etkisiz (204, satır açık).
    expect((await b.c.post(`/mobile/devices/${installation}/unregister`)).status).toBe(204);
    expect(
      (await sql(`SELECT revoked_at FROM mobile_device WHERE installation_id = $1`, [installation]))[0]!
        .revoked_at,
    ).toBeNull();

    // Aynı kurulumla başka kişi: satır yeni kişiye geçer, denetim kaydı yazılır.
    expect((await b.c.put(`/mobile/devices/${installation}`, device({ pushToken: token }))).status).toBe(200);
    const rows = await sql<{ user_id: string }>(
      `SELECT d.user_id FROM mobile_device d WHERE installation_id = $1`,
      [installation],
    );
    expect(rows).toHaveLength(1);
    const bId = (await sql<{ id: string }>(`SELECT id FROM app_user WHERE phone = '+905332222222'`))[0]!.id;
    expect(rows[0]!.user_id).toBe(bId);
    expect((await sql(`SELECT 1 FROM audit_log WHERE action = 'mobile.device_transfer'`)).length).toBe(1);

    // Başka firmadaki aynı kurulum kimliği bu firmanın satırına dokunmaz.
    await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    const other = await mobileLogin(OTHER_OWNER.phone, STRONG, 'baska');
    expect((await other.c.put(`/mobile/devices/${installation}`, device())).status).toBe(200);
    expect((await sql(`SELECT 1 FROM mobile_device WHERE installation_id = $1`, [installation])).length).toBe(
      2,
    );
    expect(
      (
        await sql<{ user_id: string }>(
          `SELECT user_id FROM mobile_device WHERE installation_id = $1 AND tenant_id = $2`,
          [installation, tenantId],
        )
      )[0]!.user_id,
    ).toBe(bId);

    // Çıkış: kendi cihazı kapanır, token silinir.
    expect((await b.c.post(`/mobile/devices/${installation}/unregister`)).status).toBe(204);
    const closed = (
      await sql<{ revoked_at: Date | null; push_token: string | null }>(
        `SELECT revoked_at, push_token FROM mobile_device WHERE installation_id = $1 AND tenant_id = $2`,
        [installation, tenantId],
      )
    )[0]!;
    expect(closed.revoked_at).not.toBeNull();
    expect(closed.push_token).toBeNull();
  });

  it('yönetici oturumu kapatınca telefon SESSION_WIPE alır; şifre sıfırlamada veri silinmez (yalnız 401)', async () => {
    const { tech, tech2 } = await setup();
    const a = await mobileLogin('0533 111 11 11');
    expect((await owner.post(`/users/${tech.id}/sessions/revoke`)).status).toBeLessThan(300);
    const me = await a.c.get('/me');
    expect(me.status).toBe(401);
    expect(me.body.code).toBe('SESSION_WIPE');
    const refresh = await mobile().post('/auth/refresh', { refreshToken: a.refresh });
    expect(refresh.status).toBe(401);
    expect(refresh.body.code).toBe('SESSION_WIPE');

    const b = await mobileLogin('0533 222 22 22');
    expect((await owner.post(`/users/${tech2.id}/reset-password`)).status).toBeLessThan(300);
    const r2 = await mobile().post('/auth/refresh', { refreshToken: b.refresh });
    expect(r2.status).toBe(401);
    expect(r2.body.code).not.toBe('SESSION_WIPE');
  });

  it('mobil-15: telefon oturumu varsayılan olarak girişten 30 gün sonra biter; ayar açıkken kullanıldıkça uzar, web oturumu uzamaz', async () => {
    await setup();
    const env = app.get<Env>(ENV);
    const expiry = async (client: string) =>
      (await sql<{ expires_at: Date }>(`SELECT expires_at FROM session WHERE client = $1 AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1`, [client]))[0]!.expires_at.getTime();
    const a = await mobileLogin('0533 111 11 11');
    // Oturum 20 gün önce açılmış gibi: bitişe 10 gün kaldı.
    await sql(`UPDATE session SET expires_at = now() + interval '10 days' WHERE client = 'mobile' AND revoked_at IS NULL`);
    const before = await expiry('mobile');
    try {
      env.MOBILE_SESSION_SLIDING = false;
      const r1 = await mobile().post('/auth/refresh', { refreshToken: a.refresh });
      expect(r1.status).toBe(200);
      expect(await expiry('mobile')).toBe(before);

      env.MOBILE_SESSION_SLIDING = true;
      const r2 = await mobile().post('/auth/refresh', { refreshToken: r1.body.refreshToken });
      expect(r2.status).toBe(200);
      const after = await expiry('mobile');
      expect(after - Date.now()).toBeGreaterThan(29 * 24 * 3_600_000);
      expect(after - Date.now()).toBeLessThanOrEqual(30 * 24 * 3_600_000 + MIN);

      // Süresi dolmuş oturum ayar açık olsa da geri gelmez (yeniden giriş ister; veri silinmez).
      await sql(`UPDATE session SET expires_at = now() - interval '1 minute' WHERE client = 'mobile' AND revoked_at IS NULL`);
      const r3 = await mobile().post('/auth/refresh', { refreshToken: r2.body.refreshToken });
      expect(r3.status).toBe(401);
      expect(r3.body.code).not.toBe('SESSION_WIPE');

      // Web oturumu (çerez) ayardan etkilenmez.
      await sql(`UPDATE session SET expires_at = now() + interval '10 days' WHERE client = 'web' AND revoked_at IS NULL`);
      const webBefore = await expiry('web');
      expect((await owner.post('/auth/refresh')).status).toBeLessThan(300);
      expect(await expiry('web')).toBe(webBefore);
    } finally {
      env.MOBILE_SESSION_SLIDING = false;
    }
  });

  it('rolün mobil erişimi kapatılınca uygulama oturumu yenilenemez (403 NO_CLIENT_ACCESS); web devam eder', async () => {
    const { tech } = await setup();
    const a = await mobileLogin('0533 111 11 11');
    await sql(`UPDATE role SET mobile_access = false WHERE system_key = 'technician'`);
    const r = await mobile().post('/auth/refresh', { refreshToken: a.refresh });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('NO_CLIENT_ACCESS');
    expect(
      (
        await sql<{ revoke_reason: string }>(
          `SELECT revoke_reason FROM session WHERE revoked_at IS NOT NULL AND revoke_reason = 'MOBILE_ACCESS_OFF'`,
        )
      ).length,
    ).toBe(1);
    expect((await tech.client.get('/me')).status).toBe(200);
  });
});

describe('Aşama 14: saha paketi ve katalog', () => {
  it('paket yalnız kişinin işlerini içerir, fiyat/maliyet yok; ETag aynıysa 304', async () => {
    const { tech, e1, e2, c1 } = await setup();
    const a = await mobileLogin('0533 111 11 11');
    const r = await a.c.get('/field/sync');
    expect(r.status).toBe(200);
    expect(r.headers.etag).toMatch(/^W\/"/);
    expect(r.body.userId).toBe(tech.id);
    expect(r.body.maintenances.map((m: { elevatorId: string }) => m.elevatorId)).toEqual([e1.id]);
    const ids = r.body.elevators.map((e: { id: string }) => e.id);
    expect(ids).toContain(e1.id);
    expect(ids).not.toContain(e2.id);
    // Tahsilat izni var: yalnız paketteki carinin bakiyesi.
    expect(r.body.customers).toEqual([{ id: c1.id, name: 'Gençsa Sitesi', balance: '0.00' }]);
    expect(findForbiddenKey(r.body)).toBeNull();

    const again = await a.c.get('/field/sync', { 'if-none-match': r.headers.etag as string });
    expect(again.status).toBe(304);
    // İçerik değişince ETag değişir.
    await owner.patch(`/elevators/${e2.id}`, { version: e2.version, maintenanceTechnicianId: tech.id });
    const changed = await a.c.get('/field/sync', { 'if-none-match': r.headers.etag as string });
    expect(changed.status).toBe(200);
    expect(changed.body.elevators.map((e: { id: string }) => e.id)).toContain(e2.id);
  });

  it('katalog fiyatsızdır; yalnız sahada görünen malzemeler; 304', async () => {
    await setup();
    expect(
      (
        await owner.post('/materials', {
          name: 'Halat 8mm',
          purchasePrice: '125.50',
          salePrice: '210.00',
          vatRate: '20',
          note: 'iç not',
          showInField: true,
        })
      ).status,
    ).toBe(201);
    expect(
      (await owner.post('/materials', { name: 'Gizli malzeme', purchasePrice: '1.00', showInField: false }))
        .status,
    ).toBe(201);
    const a = await mobileLogin('0533 111 11 11');
    const r = await a.c.get('/field/sync/catalog');
    expect(r.status).toBe(200);
    const names = r.body.items.map((i: { name: string }) => i.name);
    expect(names).toContain('Halat 8mm');
    expect(findForbiddenKey(r.body)).toBeNull();
    // Fiyat değerleri (alış 125.5, satış 210) yanıtta olmamalı. Yalnız JSON değeri olarak aranır: rastgele kimlik ya da
    // zaman damgası içinde geçen "210" yanlış alarm vermesin.
    expect(JSON.stringify(r.body)).not.toMatch(/[:"]125\.50?[",}]|[:"]210(\.0+)?[",}]|iç not/);
    expect((await a.c.get('/field/sync/catalog', { 'if-none-match': r.headers.etag as string })).status).toBe(
      304,
    );
  });

  it('saha izni olmayan (ofis, müşteri) paketi alamaz; başka firma bu firmanın asansörünü görmez', async () => {
    const { office, e1 } = await setup();
    expect((await office.client.get('/field/sync')).status).toBe(403);
    expect((await office.client.get('/field/sync/catalog')).status).toBe(403);
    await portalUser(e1.code, '0532 700 00 01', 'resident');
    const resident = await mobileLogin('0532 700 00 01', PASS);
    expect((await resident.c.get('/field/sync')).status).toBe(403);
    expect((await resident.c.get('/field/sync/catalog')).status).toBe(403);

    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    const r = await other.get('/field/sync');
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.body)).not.toContain(e1.id);
  });
});

describe('Aşama 14: Teknisyen veri kapsamı (ASSIGNED)', () => {
  it('teknisyen yalnız kendisine bağlı asansör/bina/cariyi görür; ofis hepsini görür', async () => {
    const { tech, office, e1, e2, b1, b2, c1, c2 } = await setup();
    expect(
      (
        await sql<{ scope_type: string }>(
          `SELECT ra.scope_type FROM role_assignment ra WHERE ra.user_id = $1`,
          [tech.id],
        )
      )[0]!.scope_type,
    ).toBe('ASSIGNED');
    const t = tech.client;
    // Ar-Ge tur 8 (22.12): listeye göz atamaz, aramayla bulur (arama da kapsamla sınırlı).
    expect((await t.get('/elevators?q=asans')).body.items.map((e: { id: string }) => e.id)).toEqual([e1.id]);
    expect((await t.get(`/elevators/${e1.id}`)).status).toBe(200);
    expect((await t.get(`/elevators/${e2.id}`)).status).toBe(404);
    expect((await t.get(`/elevators/by-code/${e2.code}`)).status).toBe(404);
    expect((await t.get(`/buildings/${b1.id}`)).status).toBe(200);
    expect((await t.get(`/buildings/${b2.id}`)).status).toBe(404);
    expect((await t.get(`/customers/${c1.id}`)).status).toBe(200);
    expect((await t.get(`/customers/${c2.id}`)).status).toBe(404);
    expect((await t.get('/buildings')).body.items.map((b: { id: string }) => b.id)).toEqual([b1.id]);
    expect((await t.get('/customers?q=a')).status).toBe(400);
    expect((await t.get('/customers?q=sitesi')).body.items.map((c: { id: string }) => c.id)).toEqual([c1.id]);
    expect((await t.get('/customers?q=apartman')).body.items).toHaveLength(0);
    // Ofis (TENANT) hepsini görür.
    expect((await office.client.get(`/elevators/${e2.id}`)).status).toBe(200);
    expect((await office.client.get(`/customers/${c2.id}`)).status).toBe(200);
  });

  it('Ar-Ge tur 8: teknisyen cari/asansör listesine göz atamaz (arama zorunlu); bina içi liste, QR ve ayrıntı açık; ofis ve yetkili etkilenmez', async () => {
    const { tech, office, e1, e2, b1, b2, c1 } = await setup();
    const t = tech.client;
    for (const path of ['/elevators', '/elevators?limit=8', '/elevators?q=a', '/elevators?q=%20b%20', '/elevators?runState=WAITING_PARTS', '/customers', '/customers?customerStatus=all']) {
      const r = await t.get(path);
      expect(r.status, path).toBe(400);
      expect(r.body.code, path).toBe('SEARCH_REQUIRED');
    }
    // En az 2 harf: yalnız kapsamdaki kayıt döner (kapsam dışı "Uzak Asansör" aramada da çıkmaz).
    expect((await t.get('/elevators?q=asans%C3%B6r')).body.items.map((e: { id: string }) => e.id)).toEqual([e1.id]);
    expect((await t.get('/elevators?q=uzak')).body.items).toHaveLength(0);
    expect((await t.get(`/elevators?q=${e1.code}`)).body.items.map((e: { id: string }) => e.id)).toEqual([e1.id]);
    expect((await t.get('/customers?q=gen')).body.items.map((c: { id: string }) => c.id)).toEqual([c1.id]);
    // Bina / cari sayfasından o binanın asansörleri (daraltılmış liste; kapsam yine uygulanır).
    expect((await t.get(`/elevators?buildingId=${b1.id}`)).body.items.map((e: { id: string }) => e.id)).toEqual([e1.id]);
    expect((await t.get(`/elevators?customerId=${c1.id}`)).body.items.map((e: { id: string }) => e.id)).toEqual([e1.id]);
    expect((await t.get(`/elevators?buildingId=${b2.id}`)).body.items).toHaveLength(0);
    // QR yolu: asansör kartı kodla ve id ile açılır.
    expect((await t.get(`/elevators/by-code/${e1.code}`)).status).toBe(200);
    expect((await t.get(`/elevators/${e1.id}`)).status).toBe(200);
    expect((await t.get(`/customers/${c1.id}`)).status).toBe(200);
    // Genel arama (Ctrl+K) çalışır.
    expect((await t.get('/search?q=asans%C3%B6r')).status).toBe(200);
    // Ofis ve yetkili (TENANT) listeyi aramasız görür.
    expect((await office.client.get('/elevators')).body.items.map((e: { id: string }) => e.id).sort()).toEqual([e1.id, e2.id].sort());
    expect((await office.client.get('/customers')).status).toBe(200);
    expect((await owner.get('/elevators')).status).toBe(200);
    expect((await owner.get('/customers')).status).toBe(200);
    // Arayüz için kapsam /me'de döner.
    expect((await t.get('/me')).body.dataScope).toBe('ASSIGNED');
    expect((await office.client.get('/me')).body.dataScope).toBe('TENANT');
  });

  it('web saha akışları bozulmaz: havuzdaki arızanın asansörü görünür, üstlenilir; bakım QR ile başlar', async () => {
    const { tech, e1, e2 } = await setup();
    const f = await owner.post('/faults', { elevatorId: e2.id, description: 'Kapı açılmıyor' });
    expect(f.status).toBe(201);
    expect((await tech.client.get(`/elevators/${e2.id}`)).status).toBe(200);
    expect((await tech.client.post(`/faults/${f.body.id}/claim`)).status).toBe(201);
    expect(
      (await tech.client.post('/faults/arrive', { code: e2.code, method: 'QR', location: HERE })).status,
    ).toBe(201);
    const m = await tech.client.post('/maintenance/start', { code: e1.code, method: 'QR', location: HERE });
    expect(m.status, JSON.stringify(m.body)).toBe(201);
  });

  it('rol atamasında kapsam açıkça TENANT seçilirse teknisyen hepsini görür', async () => {
    const { e2 } = await setup();
    const roles = (await owner.get('/roles')).body as { id: string; name: string }[];
    const res = await owner.post('/users', {
      firstName: 'Usta',
      lastName: 'Başı',
      phone: '0533 555 55 55',
      roleAssignments: [{ roleId: roles.find((r) => r.name === 'Teknisyen')!.id, scopeType: 'TENANT' }],
    });
    expect(res.status).toBe(201);
    const c = await loginAs(app, '0533 555 55 55', res.body.tempPassword);
    expect((await c.get(`/elevators/${e2.id}`)).status).toBe(200);
    // Kapsamı TENANT olan teknisyen listeyi de aramasız görür (yetkili Kullanıcılar ekranından geri açabilir).
    expect((await c.get('/elevators')).status).toBe(200);
    expect((await c.get('/customers')).status).toBe(200);
  });
});

describe('Aşama 14: konum ("son 10 dakika" kuralı)', () => {
  it('önceki konum 6 dakikalıksa kabul edilir (kaynak PREVIOUS); 11 dakikalıksa yok sayılır', async () => {
    const { tech, tech2, e1, e2 } = await setup();
    const old = (min: number) => ({
      ...HERE,
      source: 'PREVIOUS',
      capturedAt: new Date(Date.now() - min * MIN).toISOString(),
    });
    const late = await tech.client.post('/maintenance/start', {
      code: e1.code,
      method: 'QR',
      location: old(11),
    });
    expect(late.status).toBe(400);
    expect(late.body.code).toBe('LOCATION_REQUIRED');
    const ok = await tech.client.post('/maintenance/start', {
      code: e1.code,
      method: 'QR',
      location: old(6),
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    const row = (
      await sql<{ location_source: string; location_captured_at: Date }>(
        `SELECT location_source, location_captured_at FROM maintenance WHERE id = $1`,
        [ok.body.id],
      )
    )[0]!;
    expect(row.location_source).toBe('PREVIOUS');
    expect(Date.now() - row.location_captured_at.getTime()).toBeGreaterThan(5 * MIN);
    // Canlı konum: kaynak LIVE.
    await owner.patch(`/elevators/${e2.id}`, { version: e2.version, maintenanceTechnicianId: tech2.id });
    const live = await tech2.client.post('/maintenance/start', {
      code: e2.code,
      method: 'QR',
      location: HERE,
    });
    expect(live.status).toBe(201);
    expect(
      (
        await sql<{ location_source: string }>(`SELECT location_source FROM maintenance WHERE id = $1`, [
          live.body.id,
        ])
      )[0]!.location_source,
    ).toBe('LIVE');
  });
});

describe('Aşama 14: işlenemeyen saha kayıtları', () => {
  const body = (clientId: string, path: string, extra: Record<string, unknown> = {}) =>
    JSON.stringify({
      clientId,
      action: 'MAINTENANCE_COMPLETE',
      method: 'POST',
      path,
      payload: { answers: { a: 'OK' } },
      errorStatus: 409,
      errorCode: 'MAINTENANCE_NOT_STARTED',
      occurredAt: new Date().toISOString(),
      ...extra,
    });

  it('teknisyen gönderir (tekrar gönderim tek satır), ofis görür ve bağlar; yetkisiz ve başka firma göremez', async () => {
    const { tech, tech2, office, e1 } = await setup();
    const a = await mobileLogin('0533 111 11 11');
    const m = await tech.client.post('/maintenance/start', { code: e1.code, method: 'QR', location: HERE });
    const clientId = randomUUID();
    const path = `/maintenance/${m.body.id}/complete`;
    const sent = await a.c.multipart('/field/unprocessed').field('data', body(clientId, path));
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    expect(sent.body).toMatchObject({
      status: 'OPEN',
      targetType: 'MAINTENANCE',
      targetId: m.body.id,
      fileCount: 0,
    });
    const again = await a.c.multipart('/field/unprocessed').field('data', body(clientId, path));
    expect(again.body).toMatchObject({ id: sent.body.id, duplicate: true });
    expect((await sql(`SELECT 1 FROM field_unprocessed`)).length).toBe(1);
    // Başkasının istemci kimliği kullanılamaz.
    const t2 = await mobileLogin('0533 222 22 22');
    const reused = await t2.c.multipart('/field/unprocessed').field('data', body(clientId, path));
    expect(reused.status).toBe(409);
    expect(reused.body.code).toBe('CLIENT_ID_REUSED');
    // Bozuk gövde ve çok büyük gövde.
    expect((await a.c.multipart('/field/unprocessed').field('data', 'not json')).status).toBe(400);
    const big = await a.c
      .multipart('/field/unprocessed')
      .field('data', body(randomUUID(), path, { payload: { x: 'a'.repeat(300 * 1024) } }));
    expect(big.status).toBe(413);

    // Ofise zil bildirimi (bağlantı web ekranına).
    const notes = (await office.client.get('/notifications')).body.items as {
      type: string;
      data: { url: string };
    }[];
    expect(notes.find((n) => n.type === 'field.unprocessed_created')?.data.url).toBe(
      `/field-unprocessed/${sent.body.id}`,
    );

    // Teknisyen ofis listesini göremez, kendi listesini görür; başkasının kaydını göremez.
    expect((await tech.client.get('/field/unprocessed')).status).toBe(403);
    expect((await tech.client.get('/field/unprocessed?mine=1')).body.items).toHaveLength(1);
    expect((await tech2.client.get('/field/unprocessed?mine=1')).body.items).toHaveLength(0);
    expect((await tech2.client.get(`/field/unprocessed/${sent.body.id}`)).status).toBe(404);
    expect((await tech.client.get(`/field/unprocessed/${sent.body.id}`)).status).toBe(200);
    const list = await office.client.get('/field/unprocessed');
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.openCount).toBe(1);

    // Bağlama/kapatma yalnız ofis.
    expect(
      (
        await tech.client.post(`/field/unprocessed/${sent.body.id}/link`, {
          targetType: 'MAINTENANCE',
          targetId: m.body.id,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await office.client.post(`/field/unprocessed/${sent.body.id}/link`, {
          targetType: 'MAINTENANCE',
          targetId: randomUUID(),
        })
      ).body.code,
    ).toBe('LINK_TARGET_NOT_FOUND');
    const linked = await office.client.post(`/field/unprocessed/${sent.body.id}/link`, {
      targetType: 'MAINTENANCE',
      targetId: m.body.id,
      note: 'Bakım kartına eklendi',
    });
    expect(linked.status).toBeLessThan(300);
    expect(linked.body.status).toBe('LINKED');
    expect(
      (await sql(`SELECT linked_type, linked_id FROM field_unprocessed WHERE id = $1`, [sent.body.id]))[0],
    ).toEqual({ linked_type: 'MAINTENANCE', linked_id: m.body.id });
    const twice = await office.client.post(`/field/unprocessed/${sent.body.id}/close`, { note: 'Kapat' });
    expect(twice.status).toBe(409);
    expect(twice.body.code).toBe('UNPROCESSED_ALREADY_RESOLVED');
    expect(
      (
        await sql(`SELECT 1 FROM audit_log WHERE action = 'field.unprocessed_attached' AND entity_id = $1`, [
          m.body.id,
        ])
      ).length,
    ).toBe(1);

    // Başka firma: görmez.
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get(`/field/unprocessed/${sent.body.id}`)).status).toBe(404);
    expect((await other.get('/field/unprocessed')).body.items).toHaveLength(0);
  });

  it('kapatma gerekçe ister; müşteri gönderemez', async () => {
    const { office, e1 } = await setup();
    const a = await mobileLogin('0533 111 11 11');
    const sent = await a.c.multipart('/field/unprocessed').field('data', body(randomUUID(), '/payments'));
    expect(sent.status).toBe(201);
    expect(sent.body.targetType).toBeNull();
    expect((await office.client.post(`/field/unprocessed/${sent.body.id}/close`, { note: 'x' })).status).toBe(
      422,
    );
    const closed = await office.client.post(`/field/unprocessed/${sent.body.id}/close`, {
      note: 'Ofiste elle girildi',
    });
    expect(closed.status).toBeLessThan(300);
    expect(closed.body.status).toBe('CLOSED');

    await portalUser(e1.code, '0532 700 00 01', 'resident');
    const r = await mobileLogin('0532 700 00 01', PASS);
    expect(
      (await r.c.multipart('/field/unprocessed').field('data', body(randomUUID(), '/payments'))).status,
    ).toBe(403);
    expect((await r.c.get('/field/unprocessed?mine=1')).status).toBe(403);
  });
});

describe('Aşama 14: hesap silme', () => {
  it('sakin hesabını siler: anonimleşir, giriş yapamaz, aynı numara yeniden kaydolabilir; iş kaydı kalır', async () => {
    const { e1 } = await setup();
    const id = await portalUser(e1.code, '0532 700 00 01', 'resident');
    const r = await mobileLogin('0532 700 00 01', PASS);
    const fault = await r.c.post('/portal/faults', { elevatorId: e1.id, description: 'Ses var' });
    expect(fault.status).toBe(201);
    await registerDevice(r.c);
    expect((await r.c.get('/me/delete-account')).body).toEqual({
      mode: 'ANONYMIZE',
      warnings: [],
      buildingCount: 0,
    });
    const wrong = await r.c.post('/me/delete-account', { password: 'yanlis-sifre' });
    expect(wrong.status).toBe(422);
    const del = await r.c.post('/me/delete-account', { password: PASS });
    expect(del.status).toBe(200);
    expect(del.body).toEqual({ mode: 'ANONYMIZE', lastManager: false });

    const u = (
      await sql<{
        first_name: string;
        phone: string;
        email: string | null;
        status: string;
        archived_at: Date | null;
      }>(`SELECT first_name, phone, email, status, archived_at FROM app_user WHERE id = $1`, [id])
    )[0]!;
    expect(u).toMatchObject({
      first_name: 'Silinmiş',
      phone: `deleted:${id}`,
      email: null,
      status: 'INACTIVE',
    });
    expect(u.archived_at).not.toBeNull();
    expect(
      (await sql(`SELECT 1 FROM mobile_device WHERE user_id = $1 AND revoked_at IS NULL`, [id])).length,
    ).toBe(0);
    expect((await sql(`SELECT 1 FROM fault WHERE id = $1`, [fault.body.id])).length).toBe(1);
    const me = await r.c.get('/me');
    expect(me.status).toBe(401);
    expect(me.body.code).toBe('SESSION_WIPE');
    expect((await mobile().post('/auth/login', { phone: '0532 700 00 01', password: PASS })).status).toBe(
      401,
    );
    expect(
      (
        await client(app).post('/public/portal/register', {
          firstName: 'Ayşe',
          lastName: 'Yeni',
          password: PASS,
          kvkk: true,
          code: e1.code,
          phone: '0532 700 00 01',
          roleKey: 'resident',
        })
      ).status,
    ).toBe(201);
  });

  it('binanın tek yöneticisi silerse uyarı görür ve ofise bildirim düşer', async () => {
    const { e1 } = await setup();
    await portalUser(e1.code, '0532 999 88 77', 'building_manager');
    const m = await mobileLogin(MANAGER, PASS);
    expect((await m.c.get('/me/delete-account')).body).toMatchObject({
      mode: 'ANONYMIZE',
      warnings: ['LAST_MANAGER'],
      buildingCount: 1,
    });
    const del = await m.c.post('/me/delete-account', { password: PASS });
    expect(del.body).toEqual({ mode: 'ANONYMIZE', lastManager: true });
    const notes = (await owner.get('/notifications')).body.items as { type: string }[];
    expect(notes.some((n) => n.type === 'portal.manager_left')).toBe(true);
  });

  it('personel yalnız talep açar; talepleri yalnız kullanıcı arşivleme yetkisi olan görür ve sonuçlandırır', async () => {
    const { tech, office } = await setup();
    const a = await mobileLogin('0533 111 11 11');
    expect((await a.c.get('/me/delete-account')).body).toEqual({
      mode: 'REQUEST',
      warnings: [],
      buildingCount: 0,
    });
    const r1 = await a.c.post('/me/delete-account', { password: STRONG });
    expect(r1.status).toBe(200);
    expect(r1.body).toMatchObject({ mode: 'REQUEST', alreadyOpen: false });
    const r2 = await a.c.post('/me/delete-account', { password: STRONG });
    expect(r2.body).toMatchObject({ mode: 'REQUEST', requestId: r1.body.requestId, alreadyOpen: true });
    expect((await a.c.get('/me/delete-account')).body.warnings).toEqual(['REQUEST_OPEN']);
    // Hesap açık kalır.
    expect((await a.c.get('/me')).status).toBe(200);
    expect(
      (await owner.get('/notifications')).body.items.some(
        (n: { type: string; data: { url: string } }) =>
          n.type === 'user.deletion_requested' && n.data.url === '/account-deletion-requests',
      ),
    ).toBe(true);

    expect((await tech.client.get('/account-deletion-requests')).status).toBe(403);
    expect((await office.client.get('/account-deletion-requests')).status).toBe(403);
    expect(
      (
        await office.client.post(`/account-deletion-requests/${r1.body.requestId}/resolve`, {
          status: 'DONE',
        })
      ).status,
    ).toBe(403);
    const list = await owner.get('/account-deletion-requests');
    expect(list.status).toBe(200);
    expect(list.body.items ?? list.body).toHaveLength(1);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    const otherList = await other.get('/account-deletion-requests');
    expect(otherList.body.items ?? otherList.body).toHaveLength(0);
    expect(
      (await other.post(`/account-deletion-requests/${r1.body.requestId}/resolve`, { status: 'DONE' }))
        .status,
    ).toBe(404);

    expect(
      (
        await owner.post(`/account-deletion-requests/${r1.body.requestId}/resolve`, {
          status: 'DONE',
          note: 'Personel arşivlendi',
        })
      ).status,
    ).toBeLessThan(300);
    const closed = await owner.post(`/account-deletion-requests/${r1.body.requestId}/resolve`, {
      status: 'REJECTED',
    });
    expect(closed.status).toBe(409);
    expect(closed.body.code).toBe('DELETION_REQUEST_CLOSED');
  });
});

describe('Aşama 14: uygulama bildirimi', () => {
  it('uygulaması olan kişinin telefon tarayıcısına ikinci kez gönderilmez; bilgisayar aboneliği devam eder', async () => {
    const { tech } = await setup();
    const sub = (n: string, ua: string) =>
      tech.client.agent
        .post('/api/v1/me/push/subscriptions')
        .set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift', 'user-agent': ua })
        .send({
          endpoint: `https://fcm.googleapis.com/fcm/send/${n}`,
          keys: { p256dh: 'BPublicKeyForTests000000000', auth: 'authsecret000' },
        });
    expect((await sub('phone', 'Mozilla/5.0 (Linux; Android 14) Mobile Safari')).status).toBeLessThan(300);
    expect((await sub('desk', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).status).toBeLessThan(300);
    expect(
      (await sql<{ form_factor: string }>(`SELECT form_factor FROM push_subscription ORDER BY endpoint`)).map(
        (r) => r.form_factor,
      ),
    ).toEqual(['DESKTOP', 'MOBILE']);
    const a = await mobileLogin('0533 111 11 11');
    await registerDevice(a.c, { pushToken: 'ExponentPushToken[tech]' });

    await app
      .get(PrismaService)
      .tx(tenantId, (tx) =>
        notifyUsers(tx, tenantId, [tech.id], 'stock.negative', { material: 'Halat', depot: 'Araç' }),
      );
    await flush(app);
    expect(expo().outbox.map((m) => m.to)).toEqual(['ExponentPushToken[tech]']);
    expect(expo().outbox[0]).toMatchObject({ channelId: expect.any(String), priority: 'default' });
    expect(pushes(app).outbox.map((p) => p.endpoint)).toEqual(['https://fcm.googleapis.com/fcm/send/desk']);
  });

  it('müşteriye sessiz saatte acil olmayan uygulama bildirimi sabaha kalır, "ekip yolda" hemen gider; web push gitmez', async () => {
    const { e1 } = await setup();
    const id = await portalUser(e1.code, '0532 700 00 01', 'resident');
    const r = await mobileLogin('0532 700 00 01', PASS);
    await registerDevice(r.c);
    const m = localParts(new Date()).minutes;
    const hhmm = (x: number) =>
      `${String(Math.floor((((x % 1440) + 1440) % 1440) / 60)).padStart(2, '0')}:${String((((x % 1440) + 1440) % 1440) % 60).padStart(2, '0')}`;
    const cur = (await owner.get('/settings/messaging')).body;
    expect(
      (
        await owner.put('/settings/messaging', {
          ...cur,
          quietHours: { enabled: true, start: hhmm(m - 60), end: hhmm(m + 60) },
        })
      ).status,
    ).toBe(200);
    await app.get(PrismaService).tx(tenantId, async (tx) => {
      await notifyUsers(tx, tenantId, [id], 'portal.maintenance_done', { url: '/portal' });
      await notifyUsers(tx, tenantId, [id], 'portal.fault_on_the_way', { url: '/portal' });
    });
    const rows = await sql<{
      channel: string;
      hold_reason: string | null;
      not_before: Date;
      payload: { type: string };
    }>(
      `SELECT channel, hold_reason, not_before, data->'payload' AS payload FROM message WHERE recipient_user_id = $1 ORDER BY created_at`,
      [id],
    );
    expect(rows.every((x) => x.channel === 'APP')).toBe(true);
    const done = rows.find((x) => x.payload.type === 'portal.maintenance_done')!;
    const onWay = rows.find((x) => x.payload.type === 'portal.fault_on_the_way')!;
    expect(done.hold_reason).toBe('QUIET_HOURS');
    expect(done.not_before.getTime() - Date.now()).toBeGreaterThan(55 * MIN);
    expect(onWay.hold_reason).toBeNull();
    await flush(app);
    expect(expo().outbox).toHaveLength(1);
    expect(expo().outbox[0]!.priority).toBe('high');
    // Kilit ekranı metninde ad yok.
    expect(expo().outbox[0]!.body).not.toMatch(/Ayşe/);
  });

  it('"SMS yerine uygulama" açıkken bildirimi açık yöneticiye SMS gitmez; acil SMS yine gider', async () => {
    const { tech, e1 } = await setup();
    const id = await portalUser(e1.code, '0532 999 88 77', 'building_manager');
    const mgr = await mobileLogin(MANAGER, PASS);
    await registerDevice(mgr.c);
    const cur = (await owner.get('/settings/messaging')).body;
    expect((await owner.put('/settings/messaging', { ...cur, skipSmsWhenPush: true })).status).toBe(200);
    expect((await owner.get('/settings/messaging')).body.skipSmsWhenPush).toBe(true);

    // Bakım formu (acil değil): SMS atlanır, uygulama bildirimi gider.
    const start = await tech.client.post('/maintenance/start', {
      code: e1.code,
      method: 'QR',
      location: HERE,
    });
    const done = await tech.client.agent
      .post(`/api/v1/maintenance/${start.body.id}/complete`)
      .set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' })
      .field(
        'data',
        JSON.stringify({
          completedAt: new Date().toISOString(),
          answers: ALL_OK,
          managerInformed: true,
          signatureMissingReason: 'Yönetici yoktu',
        }),
      );
    expect(done.status, JSON.stringify(done.body)).toBe(201);
    {
      const smsRows = await sql<{ status: string; skip_reason: string | null }>(
        `SELECT status, skip_reason FROM message WHERE channel = 'SMS' AND recipient = $1 AND kind = 'MAINTENANCE_UNSIGNED'`,
        [MANAGER],
      );
      expect(smsRows.map((x) => x.skip_reason)).toEqual(['APP_PUSH_ACTIVE']);
      expect(
        (
          await sql(
            `SELECT 1 FROM message WHERE channel = 'APP' AND recipient_user_id = $1 AND data->>'notificationType' = 'portal.maintenance_done'`,
            [id],
          )
        ).length,
      ).toBe(1);
    }

    // "Ekip yolda" acildir: SMS her durumda gider.
    const f = await owner.post('/faults', {
      elevatorId: e1.id,
      description: 'Kabinde kişi var',
      trapped: true,
    });
    expect((await tech.client.post(`/faults/${f.body.id}/claim`)).status).toBe(201);
    await flush(app);
    expect(sms(app).outbox.some((x) => x.phone === MANAGER && /yola çıktı/.test(x.text))).toBe(true);
    expect(
      (
        await sql(
          `SELECT 1 FROM message WHERE channel = 'APP' AND recipient_user_id = $1 AND data->>'notificationType' = 'portal.fault_on_the_way'`,
          [id],
        )
      ).length,
    ).toBe(1);

    // Kullanıcı denemesi düzeltmeleri (18.12.2026): ofisin açtığı arızada "arızanız alındı" SMS'i acil değildir;
    // yöneticinin uygulama bildirimi açıkken SMS atlanır, uygulama bildirimi gider.
    const f2 = await owner.post('/faults', { elevatorId: e1.id, description: 'Kapı kapanmıyor' });
    expect(f2.status).toBe(201);
    await flush(app);
    expect(sms(app).outbox.some((x) => x.phone === MANAGER && /arıza kaydınız alındı/.test(x.text))).toBe(false);
    expect(
      (
        await sql<{ skip_reason: string | null }>(
          `SELECT skip_reason FROM message WHERE channel = 'SMS' AND recipient = $1 AND kind = 'FAULT_OFFICE_RECEIVED'`,
          [MANAGER],
        )
      ).map((x) => x.skip_reason),
    ).toEqual(['APP_PUSH_ACTIVE']);
    expect(
      (
        await sql(
          `SELECT 1 FROM message WHERE channel = 'APP' AND recipient_user_id = $1 AND data->>'notificationType' = 'portal.fault_received'`,
          [id],
        )
      ).length,
    ).toBe(1);
  });

  it('uygulama kaldırılmışsa (DeviceNotRegistered) token boşaltılır; makbuz 15 dk sonra teslim durumunu yazar', async () => {
    const { tech, tech2 } = await setup();
    const a = await mobileLogin('0533 111 11 11');
    const installation = await registerDevice(a.c);
    const b = await mobileLogin('0533 222 22 22');
    await registerDevice(b.c);
    expo().failNext.push('unregistered');
    const prisma = app.get(PrismaService);
    await prisma.tx(tenantId, (tx) =>
      notifyUsers(tx, tenantId, [tech.id], 'stock.negative', { material: 'Halat', depot: 'Araç' }),
    );
    await flush(app);
    const d = (
      await sql<{ push_token: string | null; push_status: string }>(
        `SELECT push_token, push_status FROM mobile_device WHERE installation_id = $1`,
        [installation],
      )
    )[0]!;
    expect(d).toEqual({ push_token: null, push_status: 'NOT_ASKED' });

    await prisma.tx(tenantId, (tx) =>
      notifyUsers(tx, tenantId, [tech2.id], 'stock.negative', { material: 'Halat', depot: 'Araç' }),
    );
    await flush(app);
    const sent = (
      await sql<{ id: string; status: string }>(
        `SELECT id, status FROM message WHERE channel = 'APP' AND recipient_user_id = $1`,
        [tech2.id],
      )
    )[0]!;
    expect(sent.status).toBe('SENT');
    await flush(app, new Date(Date.now() + 16 * MIN));
    expect(
      (await sql<{ status: string }>(`SELECT status FROM message WHERE id = $1`, [sent.id]))[0]!.status,
    ).toBe('DELIVERED');
  });

  it('anlık bildirim alamayan (Google servisi olmayan) teknisyene mesai içinde de atanan arıza SMS ile gider', async () => {
    const { tech, tech2, e1 } = await setup();
    const a = await mobileLogin('0533 111 11 11');
    await registerDevice(a.c, { pushStatus: 'UNSUPPORTED', pushToken: null });
    const b = await mobileLogin('0533 222 22 22');
    await registerDevice(b.c);
    sms(app).outbox.length = 0;
    expect(
      (await owner.post('/faults', { elevatorId: e1.id, description: 'Durdu', assigneeId: tech.id })).status,
    ).toBe(201);
    expect(
      (await owner.post('/faults', { elevatorId: e1.id, description: 'Yine durdu', assigneeId: tech2.id }))
        .status,
    ).toBe(201);
    await flush(app);
    expect(sms(app).outbox.filter((m) => m.phone === '+905331111111')).toHaveLength(1);
    expect(sms(app).outbox.filter((m) => m.phone === '+905332222222')).toHaveLength(0);
  });

  it('personel listesindeki telefon özeti: platform, sürüm, bildirim durumu, bekleyen kayıt; yalnız personel okuma yetkisiyle', async () => {
    const { tech } = await setup();
    const a = await mobileLogin('0533 111 11 11');
    await registerDevice(a.c, {
      pendingCount: 3,
      oldestPendingAt: new Date(Date.now() - 30 * MIN).toISOString(),
      criticalAlerts: false,
      dndOverride: true,
    });
    const r = await owner.get('/push-subscriptions/summary');
    expect(r.status).toBe(200);
    const row = (r.body as { userId: string; app: Record<string, unknown> | null }[]).find(
      (x) => x.userId === tech.id,
    )!;
    expect(row.app).toMatchObject({
      devices: 1,
      platform: 'ANDROID',
      appVersion: CURRENT,
      pushStatus: 'ON',
      pendingCount: 3,
      dndOverride: true,
    });
    expect(JSON.stringify(r.body)).not.toContain('ExponentPushToken');
    expect((await tech.client.get('/push-subscriptions/summary')).status).toBe(403);
    expect((await owner.get('/settings/messaging')).body.appManagerCount).toBe(0);
  });
});

describe('Aşama 14: göç', () => {
  it('ofis rolünde işlenemeyen kayıt izni var; teknisyende yok', async () => {
    const perms = await sql<{ system_key: string; permission: string }>(
      `SELECT r.system_key, rp.permission FROM role_permission rp JOIN role r ON r.id = rp.role_id WHERE rp.permission = 'field.unprocessed' AND r.tenant_id = $1`,
      [tenantId],
    );
    expect(perms.map((p) => p.system_key).sort()).toEqual(
      ['office', 'owner'].filter((k) => perms.some((p) => p.system_key === k)).sort(),
    );
    expect(perms.some((p) => p.system_key === 'office')).toBe(true);
    expect(perms.some((p) => p.system_key === 'technician')).toBe(false);
  });
});
