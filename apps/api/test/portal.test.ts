import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import pg from 'pg';
import { client, createStaff, loginAs, OWNER, resetData, flush, sms, startApp, type Client } from './helpers.js';

const PASS = 'Portal2026x';
let app: INestApplication;
let owner: Client;
beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  await resetData();
  sms(app).outbox.length = 0;
  owner = await loginAs(app, OWNER.phone, OWNER.password);
});
afterAll(async () => {
  await app.close();
});

async function setup() {
  const a = (await owner.post('/customers', { name: 'Gençsa Sitesi' })).body;
  const b1 = (await owner.post('/buildings', { customerId: a.id, name: 'A Blok' })).body;
  const b2 = (await owner.post('/buildings', { customerId: a.id, name: 'B Blok' })).body;
  const x = (await owner.post('/customers', { name: 'Başka Apartman' })).body;
  const b3 = (await owner.post('/buildings', { customerId: x.id, name: 'Başka Bina' })).body;
  const e1 = (await owner.post('/elevators', { buildingId: b1.id, name: 'A Asansör' })).body;
  const e2 = (await owner.post('/elevators', { buildingId: b2.id, name: 'B Asansör' })).body;
  const e3 = (await owner.post('/elevators', { buildingId: b3.id, name: 'Başka Asansör' })).body;
  return { a, b1, b2, b3, e1, e2, e3 };
}

const register = (body: object) => client(app).post('/public/portal/register', { firstName: 'Ayşe', lastName: 'Sakin', password: PASS, kvkk: true, ...body });
const login = (phone: string) => client(app).post('/auth/login', { phone, password: PASS });
async function userIdByPhone(phone: string) {
  const list = await owner.get(`/customer-users?q=${encodeURIComponent(phone.replace(/\D/g, '').slice(-7))}`);
  return list.body[0].id as string;
}

describe('Müşteri portalı: kayıt ve onay', () => {
  it('QR ile kayıt onay bekler; ofis onaylar; kişi yalnızca kendi binasını görür, şirket ekranlarını göremez', async () => {
    const { e1, e2, e3 } = await setup();
    const info = await client(app).get(`/public/portal/code/${e1.code}`);
    // Denetim guvenlik-20: sıralı asansör kodundan oturumsuz bina adı öğrenilemez; ad kayıt gönderilince gelir.
    expect(info.body).toEqual({ kind: 'elevator', roleKey: null, scopeType: 'BUILDING', name: '', phoneCode: false });
    expect(JSON.stringify(info.body)).not.toContain('A Blok');

    expect((await register({ code: e1.code, phone: '0532 700 00 01' })).body.code).toBe('ROLE_REQUIRED');
    expect((await register({ code: e1.code, phone: '0532 700 00 01', roleKey: 'resident', kvkk: false })).status).toBe(422);
    const r = await register({ code: e1.code, phone: '0532 700 00 01', roleKey: 'resident' });
    expect(r.status).toBe(201);
    expect(r.body).toEqual({ status: 'PENDING', place: 'A Blok' });
    expect((await login('0532 700 00 01')).body.code).toBe('ACCOUNT_PENDING');
    expect((await register({ code: e1.code, phone: '0532 700 00 01', roleKey: 'resident' })).body.code).toBe('PHONE_TAKEN');

    // Yönetici yokken onay ofise düşer.
    const notes = await owner.get('/notifications');
    expect(notes.body.items[0]).toMatchObject({ type: 'portal.pending', title: 'notifications.portal.pending' });
    const id = await userIdByPhone('0532 700 00 01');
    expect((await owner.post(`/portal/approvals/${id}/approve`)).status).toBe(201);
    await flush(app);
    expect(sms(app).outbox.some((m) => m.phone === '+905327000001' && /onaylandı/.test(m.text))).toBe(true);

    expect((await login('0532 700 00 01')).status).toBe(200);
    const resident = client(app);
    await resident.post('/auth/login', { phone: '0532 700 00 01', password: PASS });
    const home = await resident.get('/portal/home');
    expect(home.body.buildings.map((b: { name: string }) => b.name)).toEqual(['A Blok']);
    expect(home.body.buildings[0].elevators[0]).toMatchObject({ code: e1.code, runState: 'WORKING', openFaults: [] });
    expect((await resident.get(`/portal/elevators/${e2.id}`)).status).toBe(404);
    expect((await resident.get(`/portal/elevators/${e3.id}`)).status).toBe(404);
    expect((await resident.get(`/portal/by-code/${e1.code}`)).body.id).toBe(e1.id);
    expect((await resident.get(`/portal/by-code/${e3.code}`)).status).toBe(404);
    for (const url of ['/faults', '/elevators', '/customers', '/maintenance', '/users', '/portal/approvals', '/customer-users']) {
      expect((await resident.get(url)).status, url).toBe(403);
    }
  });

  it('cari davetiyle yönetici tüm binaları görür; sakinleri yönetici onaylar; yönetici kaydını yalnızca ofis onaylar', async () => {
    const { a, b1, e1, e2 } = await setup();
    expect((await owner.post('/invite-codes', { scopeType: 'CUSTOMER', scopeId: a.id, roleKey: 'resident' })).status).toBe(422);
    const inv = await owner.post('/invite-codes', { scopeType: 'CUSTOMER', scopeId: a.id, roleKey: 'building_manager', maxUses: 1 });
    expect(inv.status).toBe(201);
    expect(inv.body.code).toMatch(/^[A-Z2-9]{8}$/);
    expect((await client(app).get(`/public/portal/code/${inv.body.code.toLowerCase()}`)).body).toMatchObject({ kind: 'invite', roleKey: 'building_manager', scopeType: 'CUSTOMER', name: 'Gençsa Sitesi' });

    await register({ code: inv.body.code, phone: '0532 700 00 02', firstName: 'Mehmet', lastName: 'Yönetici' });
    // Tek kullanımlık kod ikinci kez kullanılamaz.
    expect((await register({ code: inv.body.code, phone: '0532 700 00 09' })).body.code).toBe('INVALID_INVITE_CODE');
    await owner.post(`/portal/approvals/${await userIdByPhone('0532 700 00 02')}/approve`);
    const manager = client(app);
    await manager.post('/auth/login', { phone: '0532 700 00 02', password: PASS });
    expect((await manager.get('/portal/home')).body.buildings.map((b: { name: string }) => b.name)).toEqual(['A Blok', 'B Blok']);
    expect((await manager.get(`/portal/elevators/${e2.id}`)).status).toBe(200);

    // Sakin kaydı yöneticiye düşer; yönetici onaylar.
    await register({ code: e1.code, phone: '0532 700 00 03', roleKey: 'resident' });
    const notes = await manager.get('/notifications');
    expect(notes.body.items.some((n: { type: string }) => n.type === 'portal.pending')).toBe(true);
    const pending = await manager.get('/portal/approvals');
    expect(pending.body).toHaveLength(1);
    expect(pending.body[0].roleAssignments[0]).toMatchObject({ place: 'A Blok', role: { systemKey: 'resident' } });
    expect((await manager.post(`/portal/approvals/${pending.body[0].id}/approve`)).status).toBe(201);
    expect((await manager.get('/portal/home')).body.pendingApprovals).toBe(0);

    // QR ile "bina yöneticisi" diyen kişiyi yönetici onaylayamaz, ofis onaylar.
    await register({ code: e1.code, phone: '0532 700 00 04', roleKey: 'building_manager' });
    const mid = await userIdByPhone('0532 700 00 04');
    expect((await manager.post(`/portal/approvals/${mid}/approve`)).status).toBe(404);
    expect((await owner.post(`/portal/approvals/${mid}/reject`, { reason: 'Yönetici değil' })).status).toBe(201);
    expect((await login('0532 700 00 04')).body.code).toBe('ACCOUNT_INACTIVE');

    // Sakin başkasını onaylayamaz.
    const res = client(app);
    await res.post('/auth/login', { phone: '0532 700 00 03', password: PASS });
    await register({ code: e1.code, phone: '0532 700 00 05', roleKey: 'resident' });
    expect((await res.post(`/portal/approvals/${await userIdByPhone('0532 700 00 05')}/approve`)).status).toBe(403);

    // Davet kodu arşivlenince geçersiz; liste bina ofis ekranında görünür.
    const binv = await owner.post('/invite-codes', { scopeType: 'BUILDING', scopeId: b1.id, roleKey: 'building_staff' });
    expect((await owner.get(`/invite-codes?scopeType=BUILDING&scopeId=${b1.id}`)).body).toHaveLength(1);
    await owner.post(`/invite-codes/${binv.body.id}/archive`);
    expect((await register({ code: binv.body.code, phone: '0532 700 00 06' })).body.code).toBe('INVALID_INVITE_CODE');
  });

  it('portaldan arıza bildirimi normal akışa düşer; kapsam dışı asansöre bildirilemez; ofis pasife alabilir', async () => {
    const { e1, e3 } = await setup();
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    await register({ code: e1.code, phone: '0532 700 00 01', roleKey: 'resident' });
    const id = await userIdByPhone('0532 700 00 01');
    await owner.post(`/portal/approvals/${id}/approve`);
    const resident = client(app);
    await resident.post('/auth/login', { phone: '0532 700 00 01', password: PASS });

    const f = await resident.post('/portal/faults', { elevatorId: e1.id, description: 'Kapı kapanmıyor', trapped: true });
    expect(f.status).toBe(201);
    expect((await resident.post('/portal/faults', { elevatorId: e3.id, description: 'Başkasının asansörü' })).status).toBe(404);
    const got = await owner.get(`/faults/${f.body.id}`);
    expect(got.body).toMatchObject({ source: 'PORTAL', reporterName: 'Ayşe Sakin', reporterPhone: '+905327000001', trapped: true });
    expect((await tech.client.get('/faults/mine')).body.pool.map((x: { id: string }) => x.id)).toContain(f.body.id);

    const page = await resident.get(`/portal/elevators/${e1.id}`);
    expect(page.body.runState).toBe('NOT_WORKING');
    expect(page.body.faults[0]).toMatchObject({ number: f.body.number, status: 'OPEN', trapped: true });
    expect(page.body.assignee).toBeUndefined();
    expect((await resident.get(`/portal/faults/${f.body.id}/pdf`)).status).toBe(409);

    expect((await owner.post(`/customer-users/${id}/deactivate`)).status).toBe(201);
    expect((await resident.get('/portal/home')).status).toBe(401);
    expect((await login('0532 700 00 01')).body.code).toBe('ACCOUNT_INACTIVE');
  });

  it('saha 19.12 (hata 13): "Asansör çalışıyor mu?" Evet → durum değişmez; Hayır → çalışmıyor; mahsurda her zaman çalışmıyor', async () => {
    const { e1 } = await setup();
    await register({ code: e1.code, phone: '0532 700 00 01', roleKey: 'resident' });
    await owner.post(`/portal/approvals/${await userIdByPhone('0532 700 00 01')}/approve`);
    const resident = client(app);
    await resident.post('/auth/login', { phone: '0532 700 00 01', password: PASS });
    const state = async () => (await owner.get(`/elevators/${e1.id}`)).body.runState;
    expect(await state()).toBe('WORKING');

    // Evet: ışık titriyor ama asansör çalışıyor → "Çalışıyor" kalır.
    expect((await resident.post('/portal/faults', { elevatorId: e1.id, description: 'Kabin ışığı titriyor', working: true })).status).toBe(201);
    expect(await state()).toBe('WORKING');
    expect((await resident.get(`/portal/elevators/${e1.id}`)).body.runState).toBe('WORKING');
    // Mahsur kalmada "çalışıyor" gelse bile çalışmıyor sayılır.
    expect((await resident.post('/portal/faults', { elevatorId: e1.id, trapped: true, working: true })).status).toBe(201);
    expect(await state()).toBe('NOT_WORKING');

    const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
    await db.connect();
    await db.query(`UPDATE elevator SET run_state = 'WORKING' WHERE id = $1`, [e1.id]);
    await db.end();
    // Hayır → çalışmıyor.
    expect((await resident.post('/portal/faults', { elevatorId: e1.id, description: 'Asansör durdu', working: false })).status).toBe(201);
    expect(await state()).toBe('NOT_WORKING');
    // Geçersiz cevap doğrulamadan geçmez.
    expect((await resident.post('/portal/faults', { elevatorId: e1.id, description: 'Deneme', working: 'evet' })).status).toBe(422);
  });
});
