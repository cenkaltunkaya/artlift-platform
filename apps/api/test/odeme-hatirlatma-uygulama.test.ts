import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MOBILE_PUSH_PROVIDER, type FakeMobilePushProvider } from '../src/messaging/mobile-push.js';
import { createStaff, flush, loginAs, OTHER_OWNER, OWNER, resetData, sms, startApp, type Client } from './helpers.js';
import { mobileLogin, portalUser, PORTAL_PASS, registerDevice } from './portal-kit.js';

/** 22.12.2026 (Cenk): Cari bakiyeleri > Ödeme hatırlatması — SMS ve e-postaya ek uygulama bildirimi seçeneği. */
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
  const c = (await owner.post('/customers', { name: 'Gençsa Sitesi', phone: '0532 111 00 00' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok' })).body;
  const other = (await owner.post('/customers', { name: 'Uzak Apartman' })).body;
  const r = await owner.post('/account/entries', { customerId: c.id, direction: 'DEBIT', amount: '1250.50', vatRate: '0', entryDate: '2026-12-10', description: 'Bakım', reason: 'Test' });
  expect(r.status).toBe(201);
  const r2 = await owner.post('/account/entries', { customerId: other.id, direction: 'DEBIT', amount: '10', vatRate: '0', entryDate: '2026-12-10', description: 'Bakım', reason: 'Test' });
  expect(r2.status).toBe(201);
  return { office, tech, c, b, other };
}

describe('Ödeme hatırlatması: uygulama bildirimi', () => {
  it('uygulaması kurulu yönetici yoksa seçenek pasif (önizleme 0), yalnız APP seçilirse cari NO_APP ile atlanır', async () => {
    const s = await setup();
    await portalUser(app, owner, 'CUSTOMER', s.c.id, 'building_manager', '0532 700 00 01');
    const p = await s.office.client.post('/account/reminders/preview', { customerIds: [s.c.id] });
    expect(p.status).toBe(200);
    expect(p.body.app).toMatchObject({ users: 0, customers: 0, pushOn: 0, providerConfigured: true });
    const r = await s.office.client.post('/account/reminders', { customerIds: [s.c.id], channels: ['APP'] });
    expect(r.status).toBe(200);
    expect(r.body.skipped).toEqual([{ id: s.c.id, name: 'Gençsa Sitesi', reason: 'NO_APP' }]);
  });

  it('uygulamaya giriş yapan ödeme yetkilisine zil + telefon bildirimi gider; tutar bildirimde yok, dokununca ekstre açılır; sakin almaz', async () => {
    const s = await setup();
    const manager = await portalUser(app, owner, 'CUSTOMER', s.c.id, 'building_manager', '0532 700 00 01');
    const resident = await portalUser(app, owner, 'BUILDING', s.b.id, 'resident', '0532 700 00 02');
    await registerDevice(await mobileLogin(app, manager.phone, PORTAL_PASS));
    // Sakin de uygulamada ama ödeme yapmaz: hatırlatma almaz.
    await registerDevice(await mobileLogin(app, resident.phone, PORTAL_PASS));
    // Bildirim izni vermemiş ikinci yönetici: uygulama kurulu, zilde görür, telefona bildirim gitmez.
    const manager2 = await portalUser(app, owner, 'BUILDING', s.b.id, 'building_manager', '0532 700 00 03');
    await registerDevice(await mobileLogin(app, manager2.phone, PORTAL_PASS), false);

    const p = await s.office.client.post('/account/reminders/preview', { customerIds: [s.c.id, s.other.id] });
    expect(p.body).toMatchObject({ customers: 2, app: { users: 2, customers: 1, pushOn: 1 } });

    const r = await s.office.client.post('/account/reminders', { customerIds: [s.c.id], channels: ['SMS', 'APP'] });
    expect(r.status).toBe(200);
    expect(r.body.sent).toEqual([{ id: s.c.id, name: 'Gençsa Sitesi', amount: '1250.50' }]);
    await flush(app);
    expect(sms(app).outbox.filter((m) => m.phone === '+905321110000')).toHaveLength(1);
    expect(expo().outbox).toHaveLength(1);
    const push = expo().outbox[0]!;
    expect(push.data).toMatchObject({ url: '/portal/account', type: 'portal.payment_reminder' });
    expect(push.body).not.toMatch(/1\.250|1250/);
    expect(push.channelId).toBe('customer_updates');

    const bell = (await manager.web.get('/notifications')).body.items as { type: string; data: Record<string, unknown> }[];
    expect(bell.find((n) => n.type === 'portal.payment_reminder')?.data).toMatchObject({ url: '/portal/account', customerId: s.c.id });
    expect(((await manager2.web.get('/notifications')).body.items as { type: string }[]).some((n) => n.type === 'portal.payment_reminder')).toBe(true);
    expect(((await resident.web.get('/notifications')).body.items as { type: string }[]).some((n) => n.type === 'portal.payment_reminder')).toBe(false);
    // Yönetici açınca ekstresini görür.
    expect((await manager.web.get(`/portal/account/${s.c.id}/statement`)).status).toBe(200);

    const audit = await owner.get(`/audit-logs?entityType=customer&entityId=${s.c.id}`);
    expect(JSON.stringify(audit.body)).toContain('"appUsers":2');
  });

  it('yetki: teknisyen ve müşteri önizleme/gönderim yapamaz; başka firmanın carisi görünmez', async () => {
    const s = await setup();
    const manager = await portalUser(app, owner, 'CUSTOMER', s.c.id, 'building_manager', '0532 700 00 01');
    await registerDevice(await mobileLogin(app, manager.phone, PORTAL_PASS));
    expect((await s.tech.client.post('/account/reminders/preview', { customerIds: [s.c.id] })).status).toBe(403);
    expect((await s.tech.client.post('/account/reminders', { customerIds: [s.c.id], channels: ['APP'] })).status).toBe(403);
    expect((await manager.web.post('/account/reminders/preview', { customerIds: [s.c.id] })).status).toBe(403);
    expect((await s.office.client.post('/account/reminders/preview', { customerIds: [] })).status).toBe(422);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    const p = await other.post('/account/reminders/preview', { customerIds: [s.c.id] });
    expect(p.body).toMatchObject({ customers: 0, app: { users: 0 } });
    const r = await other.post('/account/reminders', { customerIds: [s.c.id], channels: ['APP'] });
    expect(r.body.sent).toEqual([]);
    await flush(app);
    expect(expo().outbox).toHaveLength(0);
  });
});
