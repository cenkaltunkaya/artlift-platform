import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MOBILE_PUSH_PROVIDER, type FakeMobilePushProvider } from '../src/messaging/mobile-push.js';
import { createStaff, flush, loginAs, OTHER_OWNER, OWNER, resetData, sms, startApp, type Client } from './helpers.js';
import { mobileLogin, portalUser, PORTAL_PASS, registerDevice } from './portal-kit.js';

/** 22.12.2026 (Cenk): panelden müşterilere duyuru — hedef, önizleme, kanal, okundu, yetki ve izolasyon. */
let app: INestApplication;
let owner: Client;
const expo = () => app.get<FakeMobilePushProvider>(MOBILE_PUSH_PROVIDER);

beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  await resetData();
  sms(app).outbox.length = 0;
  expo().outbox.length = 0;
  owner = await loginAs(app, OWNER.phone, OWNER.password);
});
afterAll(async () => {
  await app.close();
});

async function setup() {
  const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
  const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  const c1 = (await owner.post('/customers', { name: 'Nilüfer Sitesi' })).body;
  const b1 = (await owner.post('/buildings', { customerId: c1.id, name: 'Nilüfer A Blok', district: 'Nilüfer' })).body;
  const c2 = (await owner.post('/customers', { name: 'Yıldırım Apartmanı' })).body;
  const b2 = (await owner.post('/buildings', { customerId: c2.id, name: 'Yıldırım Apt', district: 'Yıldırım' })).body;
  const c3 = (await owner.post('/customers', { name: 'Osmangazi Plaza' })).body;
  const b3 = (await owner.post('/buildings', { customerId: c3.id, name: 'Plaza', district: 'Osmangazi' })).body;
  const m1 = await portalUser(app, owner, 'CUSTOMER', c1.id, 'building_manager', '0532 700 00 01', 'Nurten');
  const s1 = await portalUser(app, owner, 'BUILDING', b1.id, 'building_staff', '0532 700 00 02', 'Kapıcı');
  const r1 = await portalUser(app, owner, 'BUILDING', b1.id, 'resident', '0532 700 00 03', 'Sakin');
  const m2 = await portalUser(app, owner, 'BUILDING', b2.id, 'building_manager', '0532 700 00 04', 'Yılmaz');
  const m3 = await portalUser(app, owner, 'BUILDING', b3.id, 'building_manager', '0532 700 00 05', 'Osman');
  return { office, tech, c1, b1, c2, b2, c3, b3, m1, s1, r1, m2, m3 };
}

const ALL = { mode: 'ALL' };
const send = (c: Client, body: object) => c.post('/announcements', { title: 'Elektrik kesintisi', body: 'Bölgenizde yarın 09:00-12:00 elektrik kesintisi var; asansörü kullanmayın.', level: 'IMPORTANT', ...body });

describe('Duyurular: hedef ve önizleme', () => {
  it('önizleme: tümü / rol süzgeci / ilçe / seçili cari-bina-kişi; kanal sayıları', async () => {
    const s = await setup();
    await registerDevice(await mobileLogin(app, s.m1.phone, PORTAL_PASS));
    const pv = (target: object, sms = false) => s.office.client.post('/announcements/preview', { target, sms });
    const all = await pv(ALL);
    expect(all.status).toBe(200);
    expect(all.body).toMatchObject({ recipients: 5, byRole: { building_manager: 3, building_staff: 1, resident: 1 }, app: { users: 1, pushOn: 1 }, sms: { enabled: false, recipients: 0 } });
    expect((await pv({ mode: 'ALL', roleKeys: ['building_manager'] })).body.recipients).toBe(3);
    expect((await pv({ mode: 'DISTRICT', districts: ['nilüfer', 'Yıldırım'] })).body.recipients).toBe(4);
    expect((await pv({ mode: 'DISTRICT', districts: ['Nilüfer'], roleKeys: ['resident'] })).body.recipients).toBe(1);
    expect((await pv({ mode: 'SELECTED', customerIds: [s.c2.id], buildingIds: [s.b3.id] })).body.recipients).toBe(2);
    // Bina seçilince carinin yöneticisi de (cari kapsamlı) alır.
    expect((await pv({ mode: 'SELECTED', buildingIds: [s.b1.id], roleKeys: ['building_manager'] })).body.recipients).toBe(1);
    // Adıyla seçilen kişiye rol süzgecinden bağımsız gider.
    expect((await pv({ mode: 'SELECTED', userIds: [s.r1.id], roleKeys: ['building_manager'] })).body.recipients).toBe(1);
    const withSms = await pv(ALL, true);
    expect(withSms.body.sms).toMatchObject({ enabled: true, recipients: 5 });
    expect(withSms.body.sms.segments).toBeGreaterThanOrEqual(5);
    expect((await pv({ mode: 'SELECTED' })).status).toBe(422);
    expect((await pv({ mode: 'DISTRICT', districts: [] })).status).toBe(422);
    const t = await s.office.client.get('/announcements/targets?q=Nil');
    expect(t.body.districts.map((d: { name: string }) => d.name)).toEqual(['Nilüfer', 'Osmangazi', 'Yıldırım']);
    expect(t.body.customers.map((c: { name: string }) => c.name)).toEqual(['Nilüfer Sitesi']);
    expect(t.body.buildings[0]).toMatchObject({ name: 'Nilüfer A Blok', district: 'Nilüfer' });
    expect((await s.office.client.get('/announcements/targets?q=Nurten')).body.users).toHaveLength(1);
  });
});

describe('Duyurular: gönderim, müşteri görünümü, okundu', () => {
  it('ilçeye kritik duyuru: zil + acil uygulama bildirimi, SMS varsayılan kapalı; müşteri yalnız kendisine gideni görür; okundu sayısı', async () => {
    const s = await setup();
    await registerDevice(await mobileLogin(app, s.m1.phone, PORTAL_PASS));
    const r = await send(s.office.client, { level: 'CRITICAL', target: { mode: 'DISTRICT', districts: ['Nilüfer'] } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ recipients: 3, smsCount: 0 });
    await flush(app);
    expect(sms(app).outbox.filter((m) => m.text.includes('Elektrik'))).toHaveLength(0);
    expect(expo().outbox).toHaveLength(1);
    expect(expo().outbox[0]).toMatchObject({ priority: 'high', channelId: 'customer_urgent', interruptionLevel: 'time-sensitive' });
    expect(expo().outbox[0]!.body).toContain('Elektrik kesintisi');
    expect(expo().outbox[0]!.data).toMatchObject({ type: 'portal.announcement_critical', url: `/portal/messages?announcement=${r.body.id}` });

    const mine = await s.m1.web.get('/portal/announcements');
    expect(mine.status).toBe(200);
    expect(mine.body.unread).toBe(1);
    expect(mine.body.items[0]).toEqual({ id: r.body.id, title: 'Elektrik kesintisi', body: expect.any(String), level: 'CRITICAL', createdAt: expect.any(String), readAt: null });
    expect(((await s.m1.web.get('/notifications')).body.items as { type: string; urgent: boolean }[]).find((n) => n.type === 'portal.announcement_critical')?.urgent).toBe(true);
    // Başka ilçedeki yönetici görmez ve okundu işaretleyemez.
    expect((await s.m2.web.get('/portal/announcements')).body.items).toHaveLength(0);
    expect((await s.m2.web.post(`/portal/announcements/${r.body.id}/read`)).status).toBe(404);

    expect((await s.m1.web.post(`/portal/announcements/${r.body.id}/read`)).status).toBe(200);
    expect((await s.m1.web.get('/portal/announcements')).body.unread).toBe(0);
    expect(((await s.m1.web.get('/notifications')).body.items as { type: string; readAt: string | null }[]).find((n) => n.type === 'portal.announcement_critical')?.readAt).not.toBeNull();

    const list = await s.office.client.get('/announcements');
    expect(list.body.items[0]).toMatchObject({ id: r.body.id, level: 'CRITICAL', recipientCount: 3, readCount: 1, smsCount: 0 });
    const d = await s.office.client.get(`/announcements/${r.body.id}`);
    expect(d.body.recipients).toHaveLength(3);
    expect(d.body.recipients[0]).toMatchObject({ name: 'Nurten building_manager', roleKey: 'building_manager', customer: { name: 'Nilüfer Sitesi' } });
    expect(d.body.recipients[0].readAt).not.toBeNull();
    expect(d.body.recipients[0].phone).toContain('***');
    const audit = await owner.get(`/audit-logs?entityType=announcement&entityId=${r.body.id}`);
    expect(JSON.stringify(audit.body)).toContain('announcement.send');
  });

  it('SMS seçilirse carisinin SMS ayarı açık alıcılara SMS gider (firma adıyla); kapalı cari atlanır', async () => {
    const s = await setup();
    const c2 = (await owner.get(`/customers/${s.c2.id}`)).body;
    await owner.patch(`/customers/${s.c2.id}`, { version: c2.version, smsEnabled: false });
    const r = await send(s.office.client, { sms: true, target: { mode: 'SELECTED', customerIds: [s.c1.id, s.c2.id], roleKeys: ['building_manager'] } });
    expect(r.body).toMatchObject({ recipients: 2, smsCount: 1 });
    await flush(app);
    const out = sms(app).outbox.filter((m) => m.text.includes('Elektrik kesintisi'));
    expect(out.map((m) => m.phone)).toEqual(['+905327000001']);
    expect(out[0]!.text).toMatch(/^Artlift Asansör: Elektrik kesintisi/);
  });

  it('alıcısı olmayan hedefe gönderilmez (409)', async () => {
    const s = await setup();
    const r = await send(s.office.client, { target: { mode: 'DISTRICT', districts: ['Mudanya'] } });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('ANNOUNCEMENT_NO_RECIPIENTS');
  });
});

describe('Duyurular: yetki ve izolasyon', () => {
  it('teknisyen, müşteri ve izni kaldırılmış ofis duyuru gönderemez/göremez; başka firmanın kullanıcısına gitmez', async () => {
    const s = await setup();
    const r = await send(owner, { target: ALL });
    expect(r.status).toBe(201);
    for (const c of [s.tech.client, s.m1.web]) {
      expect((await c.get('/announcements')).status).toBe(403);
      expect((await c.post('/announcements/preview', { target: ALL })).status).toBe(403);
      expect((await send(c, { target: ALL })).status).toBe(403);
      expect((await c.get(`/announcements/${r.body.id}`)).status).toBe(403);
      expect((await c.get('/announcements/targets?q=a')).status).toBe(403);
    }
    // Personel portal duyurularını okumaz (müşteri ucu).
    expect((await s.tech.client.get('/portal/announcements')).status).toBe(403);

    // Başka firma: kendi duyurusu kendi müşterilerine; bu firmanın duyurusunu göremez.
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    const oc = (await other.post('/customers', { name: 'Başka Cari' })).body;
    const om = await portalUser(app, other, 'CUSTOMER', oc.id, 'building_manager', '0532 800 00 01', 'Başka');
    expect((await other.get(`/announcements/${r.body.id}`)).status).toBe(404);
    expect((await other.get('/announcements')).body.items).toHaveLength(0);
    expect((await om.web.get('/portal/announcements')).body.items).toHaveLength(0);
    expect((await om.web.post(`/portal/announcements/${r.body.id}/read`)).status).toBe(404);
    const o = await send(other, { title: 'Başka firma duyurusu', target: ALL });
    expect(o.body.recipients, JSON.stringify(o.body)).toBe(1);
    expect((await s.m1.web.get('/portal/announcements')).body.items.map((a: { title: string }) => a.title)).toEqual(['Elektrik kesintisi']);

    // Ofis rolünden izin kaldırılırsa ofis de göremez.
    const roles = (await owner.get('/roles')).body as { id: string; name: string }[];
    const officeRole = roles.find((x) => x.name === 'Ofis Personeli')!;
    const full = (await owner.get(`/roles/${officeRole.id}`)).body;
    const upd = await owner.patch(`/roles/${officeRole.id}`, { name: full.name, side: full.side, description: full.description ?? '', webAccess: full.webAccess, mobileAccess: full.mobileAccess, version: full.version, permissions: (full.permissions as string[]).filter((p) => p !== 'announcement.manage') });
    expect(upd.status, JSON.stringify(upd.body)).toBe(200);
    expect((await s.office.client.get('/announcements')).status).toBe(403);
  });
});
