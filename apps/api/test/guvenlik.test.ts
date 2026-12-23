import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createStaff, flush, loginAs, OWNER, resetData, roleId, sms, startApp, STRONG, type Client } from './helpers.js';

/**
 * Güvenlik incelemesi (22.12.2026) bulgularının kalıcı testleri: yetki yükseltme, yetkili hesabının korunması,
 * çıkış token'ı, SMS kodu günlük sınırı, anlık bildirim adresi (SSRF), e-posta değişiminde şifre.
 */
let app: INestApplication;
let owner: Client;
let ownerId: string;

const TECH_PERMS = ['customer.read', 'building.read', 'elevator.read', 'oncall.read', 'maintenance.perform', 'fault.open', 'fault.claim', 'fault.request_parts', 'stock.read_own', 'workorder.perform', 'inspection.read', 'inspection.record', 'payment.collect', 'leave.request', 'attendance.record', 'advance.request', 'expense.submit', 'performance.read_own', 'task.read', 'conversation.reply'];
const MANAGER_PERMS = ['user.read', 'user.create', 'user.update', 'user.archive', 'user.manage_sessions', 'user.reset_password', 'role.read', 'role.manage', ...TECH_PERMS];

async function ownerDb<T>(fn: (c: pg.Client) => Promise<T>) {
  const c = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

beforeAll(async () => {
  await resetData();
  app = await startApp();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  ownerId = (await owner.get('/me')).body.user.id;
});
afterAll(async () => {
  await app?.close();
});

describe('yetki yükseltme koruması (kullanıcı ve rol yönetimi)', () => {
  let manager: { id: string; client: Client };
  let managerRoleId: string;

  beforeAll(async () => {
    const r = await owner.post('/roles', { name: 'Müdür', side: 'COMPANY', permissions: MANAGER_PERMS });
    expect(r.status).toBe(201);
    managerRoleId = r.body.id;
    manager = await createStaff(app, owner, 'Müdür', '0533 700 00 01');
  });

  const meAsUser = async () => (await owner.get(`/users/${manager.id}`)).body as { version: number };

  it('kullanıcı yöneten kişi kendine kendisinde olmayan izni (kişisel ekleme) veremez', async () => {
    const u = await meAsUser();
    const res = await manager.client.patch(`/users/${manager.id}`, { version: u.version, permissionOverrides: [{ permission: 'settings.manage', effect: 'GRANT' }] });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('CANNOT_GRANT_PERMISSION');
    expect((await manager.client.get('/me')).body.permissions).not.toContain('settings.manage');
  });

  it('başkasına da kendisinde olmayan izni veremez; kendinde olan izni verebilir', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 700 00 02');
    let v = ((await owner.get(`/users/${tech.id}`)).body as { version: number }).version;
    const bad = await manager.client.patch(`/users/${tech.id}`, { version: v, permissionOverrides: [{ permission: 'audit.read', effect: 'GRANT' }] });
    expect(bad.status).toBe(403);
    expect(bad.body.code).toBe('CANNOT_GRANT_PERMISSION');
    const ok = await manager.client.patch(`/users/${tech.id}`, { version: v, permissionOverrides: [{ permission: 'user.read', effect: 'GRANT' }] });
    expect(ok.status).toBe(200);
    v = ok.body.version;
    // Hiçbir izin kazandırmayan düzenleme (ad değişikliği, aynı rolün yeniden gönderilmesi) engellenmez.
    const same = await manager.client.patch(`/users/${tech.id}`, { version: v, firstName: 'Ahmet', roleAssignments: [{ roleId: await roleId(owner, 'Teknisyen') }] });
    expect(same.status).toBe(200);
  });

  it('kendisinden geniş rolle kişi oluşturamaz ve kendine böyle bir rol atayamaz', async () => {
    const office = await roleId(owner, 'Ofis Personeli');
    const create = await manager.client.post('/users', { firstName: 'Yeni', lastName: 'Ofis', phone: '0533 700 00 03', roleAssignments: [{ roleId: office }] });
    expect(create.status).toBe(403);
    expect(create.body.code).toBe('CANNOT_GRANT_PERMISSION');
    const u = await meAsUser();
    const self = await manager.client.patch(`/users/${manager.id}`, { version: u.version, roleAssignments: [{ roleId: managerRoleId }, { roleId: office }] });
    expect(self.status).toBe(403);
    // Kendisindeki izinlerle kalan rolü (Teknisyen) verebilir.
    const tech = await manager.client.post('/users', { firstName: 'Yeni', lastName: 'Teknisyen', phone: '0533 700 00 04', roleAssignments: [{ roleId: await roleId(owner, 'Teknisyen') }] });
    expect(tech.status).toBe(201);
  });

  it('rol yöneten kişi kendi rolüne ya da yeni role kendisinde olmayan izin ekleyemez', async () => {
    const role = (await owner.get(`/roles/${managerRoleId}`)).body as { version: number; permissions: string[] };
    const widen = await manager.client.patch(`/roles/${managerRoleId}`, { name: 'Müdür', side: 'COMPANY', permissions: [...role.permissions, 'settings.manage', 'system.backup'], version: role.version });
    expect(widen.status).toBe(403);
    expect(widen.body.code).toBe('CANNOT_GRANT_PERMISSION');
    const create = await manager.client.post('/roles', { name: 'Gizli', side: 'COMPANY', permissions: ['audit.read'] });
    expect(create.status).toBe(403);
    expect((await manager.client.post('/roles', { name: 'Dar', side: 'COMPANY', permissions: ['customer.read'] })).status).toBe(201);
    // Yetkili için sınır yok.
    expect((await owner.post('/roles', { name: 'Denetçi', side: 'COMPANY', permissions: ['audit.read'] })).status).toBe(201);
  });

  it('yetkili hesabının telefonu, e-postası, şifresi, oturumları ve durumu yalnız yetkili tarafından değiştirilir', async () => {
    const target = (await owner.get(`/users/${ownerId}`)).body as { version: number };
    // Saldırı senaryosu: yetkilinin telefonunu kendi numarasına çevirip "Şifremi unuttum" ile hesabı ele geçirmek.
    const phone = await manager.client.patch(`/users/${ownerId}`, { version: target.version, phone: '0533 700 00 09' });
    expect(phone.status).toBe(403);
    expect(phone.body.code).toBe('OWNER_PROTECTED');
    expect((await manager.client.patch(`/users/${ownerId}`, { version: target.version, email: 'saldirgan@ornek.com' })).body.code).toBe('OWNER_PROTECTED');
    expect((await manager.client.post(`/users/${ownerId}/reset-password`)).body.code).toBe('OWNER_PROTECTED');
    expect((await manager.client.post(`/users/${ownerId}/sessions/revoke`)).body.code).toBe('OWNER_PROTECTED');
    expect((await manager.client.post(`/users/${ownerId}/archive`, { reason: 'deneme' })).body.code).toBe('OWNER_PROTECTED');
    const after = (await owner.get(`/users/${ownerId}`)).body as { phone: string; email: string | null; status: string };
    expect(after.phone).toBe(OWNER.phone);
    expect(after.email).toBeNull();
    expect(after.status).toBe('ACTIVE');
    // Yetkilinin oturumu açık kaldı.
    expect((await owner.get('/me')).status).toBe(200);
  });

  it('yetkili, yöneticinin hesabında her şeyi yapabilir', async () => {
    expect((await owner.post(`/users/${manager.id}/sessions/revoke`)).status).toBe(201);
    expect((await owner.post(`/users/${manager.id}/reset-password`)).body.tempPassword).toBeTruthy();
  });
});

describe('çıkış (logout)', () => {
  it('yalnız oturum kimliğini bilen biri başkasının oturumunu kapatamaz', async () => {
    const m = client(app);
    const login = await m.post('/auth/login', { phone: OWNER.phone, password: STRONG }).set('x-client', 'mobile');
    expect(login.status).toBe(200);
    const refresh = login.body.refreshToken as string;
    const sessionId = refresh.split('.')[0]!;
    // Sahte gizli kısım: oturum kapanmamalı.
    expect((await client(app).post('/auth/logout', { refreshToken: `${sessionId}.sahte-gizli-kisim` })).status).toBe(204);
    const still = await client(app).post('/auth/refresh', { refreshToken: refresh }).set('x-client', 'mobile');
    expect(still.status).toBe(200);
    // Gerçek token'la çıkış oturumu kapatır.
    expect((await client(app).post('/auth/logout', { refreshToken: still.body.refreshToken })).status).toBe(204);
    expect((await client(app).post('/auth/refresh', { refreshToken: still.body.refreshToken }).set('x-client', 'mobile')).status).toBe(401);
  });
});

describe('şifre sıfırlama SMS kodu: günlük sınır', () => {
  it('bir numaraya 24 saatte en fazla 6 kod gider (15 dakikalık sınır aşılmasa da)', async () => {
    const phone = '+905337000055';
    await createStaff(app, owner, 'Teknisyen', phone);
    const age = () => ownerDb((c) => c.query(`UPDATE verification_code SET created_at = now() - interval '1 hour' WHERE phone = $1`, [phone]));
    const count = () => ownerDb(async (c) => Number((await c.query(`SELECT count(*) FROM verification_code WHERE phone = $1 AND purpose = 'PASSWORD_RESET'`, [phone])).rows[0].count));
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 3; i++) expect((await client(app).post('/auth/password-reset/request', { phone })).status).toBe(202);
      await age();
    }
    expect(await count()).toBe(6);
    await flush(app);
    const sent = sms(app).outbox.filter((m) => m.phone === phone).length;
    expect((await client(app).post('/auth/password-reset/request', { phone })).status).toBe(202);
    await flush(app);
    expect(await count()).toBe(6);
    expect(sms(app).outbox.filter((m) => m.phone === phone).length).toBe(sent);
  });
});

describe('anlık bildirim aboneliği: iç ağ adresi (SSRF)', () => {
  it('bildirim servisi olmayan adres kaydedilemez', async () => {
    const keys = { p256dh: 'BPublicKeyForTests000000000', auth: 'authsecret000' };
    for (const endpoint of ['http://169.254.169.254/latest/meta-data/', 'https://postgres:5432/', 'http://api:4000/api/v1/health', 'https://fcm.googleapis.com.kotu.site/x']) {
      expect((await owner.post('/me/push/subscriptions', { endpoint, keys })).status).toBe(422);
    }
    expect((await owner.post('/me/push/subscriptions', { endpoint: 'https://fcm.googleapis.com/fcm/send/guvenlik', keys })).status).toBe(201);
  });
});

describe('profil: e-posta değişiminde mevcut şifre', () => {
  it('şifresiz ya da yanlış şifreyle e-posta değişmez; doğru şifreyle değişir; silmek şifre istemez', async () => {
    const t = await createStaff(app, owner, 'Teknisyen', '0533 700 00 66');
    const none = await t.client.patch('/me', { email: 'yeni@ornek.com' });
    expect(none.status).toBe(422);
    expect(none.body.fields.currentPassword).toBe('errors.required');
    const wrong = await t.client.patch('/me', { email: 'yeni@ornek.com', currentPassword: 'Yanlis1234' });
    expect(wrong.status).toBe(422);
    expect(wrong.body.fields.currentPassword).toBe('errors.wrong_password');
    const ok = await t.client.patch('/me', { email: 'yeni@ornek.com', currentPassword: STRONG });
    expect(ok.status).toBe(200);
    expect(ok.body.email).toBe('yeni@ornek.com');
    // Aynı e-postayı tekrar göndermek ve ad değiştirmek şifre istemez.
    expect((await t.client.patch('/me', { email: 'yeni@ornek.com', firstName: 'Mehmet' })).status).toBe(200);
    expect((await t.client.patch('/me', { email: null })).status).toBe(200);
  });
});

describe('portal: personel hesabı portal ekranından pasife alınamaz', () => {
  it('hem personel hem müşteri rolü olan kişi (yetkili) portal.manage ile kapatılamaz', async () => {
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 700 00 77');
    const customer = (await owner.post('/customers', { name: 'Güvenlik Sitesi' })).body as { id: string };
    await ownerDb(async (c) => {
      const role = (await c.query(`SELECT id, tenant_id FROM role WHERE system_key = 'building_manager' AND tenant_id = (SELECT tenant_id FROM app_user WHERE id = $1)`, [ownerId])).rows[0];
      await c.query(`INSERT INTO role_assignment (id, tenant_id, user_id, role_id, scope_type, scope_id) VALUES (gen_random_uuid(), $1, $2, $3, 'CUSTOMER', $4)`, [role.tenant_id, ownerId, role.id, customer.id]);
    });
    const res = await office.client.post(`/customer-users/${ownerId}/deactivate`);
    expect(res.status).toBe(403);
    expect((await owner.get('/me')).status).toBe(200);
  });
});
