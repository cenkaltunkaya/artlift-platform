import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { client, createStaff, loginAs, OWNER, resetData, roleId, startApp, type Client } from './helpers.js';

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

describe('Personel yönetimi', () => {
  it('yetkili teknisyen ekler; teknisyen yalnızca izin verilen işlemleri yapabilir', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const me = await tech.client.get('/me');
    expect(me.body.permissions.sort()).toEqual(['advance.request', 'attendance.record', 'building.read', 'conversation.reply', 'customer.read', 'elevator.read', 'expense.submit', 'fault.claim', 'fault.open', 'fault.request_parts', 'inspection.read', 'inspection.record', 'leave.request', 'maintenance.perform', 'oncall.read', 'payment.collect', 'performance.read_own', 'stock.read_own', 'task.read', 'workorder.perform']);
    expect((await tech.client.get('/users')).status).toBe(403);
    expect((await tech.client.get('/roles')).status).toBe(403);
    expect((await tech.client.post('/users', {})).status).toBe(403);
  });

  it('aynı telefonla ikinci kayıt açılamaz', async () => {
    const r = await owner.post('/users', {
      firstName: 'A',
      lastName: 'B',
      phone: OWNER.phone,
      roleAssignments: [{ roleId: await roleId(owner, 'Teknisyen') }],
    });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('PHONE_TAKEN');
  });

  it('kişisel izin eklemesi ve çıkarması etkin izinlere yansır', async () => {
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 333 33 33');
    expect((await office.client.get('/users')).status).toBe(200);
    const user = (await owner.get(`/users/${office.id}`)).body;
    const upd = await owner.patch(`/users/${office.id}`, {
      version: user.version,
      permissionOverrides: [
        { permission: 'user.read', effect: 'REVOKE' },
        { permission: 'audit.read', effect: 'GRANT' },
      ],
    });
    expect(upd.status).toBe(200);
    expect((await office.client.get('/users')).status).toBe(403);
    expect((await office.client.get('/audit-logs')).status).toBe(200);
  });

  it('yalnızca gönderilen alanlar değişir; kişisel izinler ve dil korunur', async () => {
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 333 33 34');
    let u = (await owner.get(`/users/${office.id}`)).body;
    u = (await owner.patch(`/users/${office.id}`, { version: u.version, locale: 'en', email: 'k@ornek.com', permissionOverrides: [{ permission: 'audit.read', effect: 'GRANT' }] })).body;
    const after = (await owner.patch(`/users/${office.id}`, { version: u.version, firstName: 'Yeni' })).body;
    expect(after).toMatchObject({ firstName: 'Yeni', locale: 'en', email: 'k@ornek.com', permissionOverrides: [{ permission: 'audit.read', effect: 'GRANT' }] });
    // Boş e-posta gönderilirse silinir.
    const cleared = (await owner.patch(`/users/${office.id}`, { version: after.version, email: null })).body;
    expect(cleared.email).toBeNull();
  });

  it('eski sürümle güncelleme çakışma hatası verir', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 444 44 44');
    const v = (await owner.get(`/users/${tech.id}`)).body.version;
    expect((await owner.patch(`/users/${tech.id}`, { version: v, firstName: 'Yeni' })).status).toBe(200);
    const stale = await owner.patch(`/users/${tech.id}`, { version: v, firstName: 'Eski' });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('VERSION_CONFLICT');
  });

  it('pasife alınan personelin oturumu anında kapanır ve giriş yapamaz', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 555 55 55');
    expect((await tech.client.get('/me')).status).toBe(200);
    expect((await owner.post(`/users/${tech.id}/archive`)).status).toBe(201);
    expect((await tech.client.get('/me')).status).toBe(401);
    const list = await owner.get('/users?status=INACTIVE');
    expect(list.body.items.map((u: { id: string }) => u.id)).toContain(tech.id);
  });

  it('son yetkili rolünden çıkarılamaz, kendini pasife alamaz', async () => {
    const me = (await owner.get('/me')).body.user;
    const res = await owner.patch(`/users/${me.id}`, {
      version: me.version,
      roleAssignments: [{ roleId: await roleId(owner, 'Teknisyen') }],
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('LAST_OWNER');
    expect((await owner.post(`/users/${me.id}/archive`)).body.code).toBe('CANNOT_ARCHIVE_SELF');
  });

  it('müşteri tarafı roller bina kaydı gelene kadar atanamaz', async () => {
    const r = await owner.post('/users', {
      firstName: 'Bina',
      lastName: 'Yön',
      phone: '0533 666 66 66',
      roleAssignments: [{ roleId: await roleId(owner, 'Bina Yöneticisi'), scopeType: 'BUILDING' }],
    });
    expect(r.body.code).toBe('SCOPE_NOT_AVAILABLE');
  });

  it('yetkili şifre sıfırlayınca geçici şifre verilir, eski oturumlar kapanır', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 777 77 77');
    const r = await owner.post(`/users/${tech.id}/reset-password`);
    expect(r.body.tempPassword).toMatch(/^[A-Za-z2-9]{10}$/);
    expect((await tech.client.get('/me')).status).toBe(401);
    const c = client(app);
    const login = await c.post('/auth/login', { phone: '+905337777777', password: r.body.tempPassword });
    expect(login.body.mustChangePassword).toBe(true);
  });

  it('değişiklikler denetim kaydına kim/ne zaman/önce/sonra olarak yazılır, şifre özeti yazılmaz', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 888 88 88');
    const v = (await owner.get(`/users/${tech.id}`)).body.version;
    await owner.patch(`/users/${tech.id}`, { version: v, roleAssignments: [{ roleId: await roleId(owner, 'Ofis Personeli') }] });
    const logs = await owner.get(`/audit-logs?entityType=user&entityId=${tech.id}`);
    const upd = logs.body.items.find((l: { action: string }) => l.action === 'user.update');
    expect(upd.userName).toBe('Ali Yetkili');
    expect(upd.before.roleAssignments[0].role.name).toBe('Teknisyen');
    expect(upd.after.roleAssignments[0].role.name).toBe('Ofis Personeli');
    expect(JSON.stringify(logs.body)).not.toMatch(/passwordHash/);
  });
});
