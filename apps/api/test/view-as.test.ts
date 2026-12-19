import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { client, createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, STRONG, type Client } from './helpers.js';

/** 20.12.2026 "Kullanıcı gözüyle bak": yalnız kurucu, salt okunur (docs/01 §3, docs/02 §5). */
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

const PASS = 'PortalSifre123';
async function portalUser(scopeId: string, roleKey: string, phone: string) {
  const inv = await owner.post('/invite-codes', { scopeType: 'BUILDING', scopeId, roleKey });
  if (inv.status !== 201) throw new Error(JSON.stringify(inv.body));
  const r = await client(app).post('/public/portal/register', { code: inv.body.code, firstName: 'Portal', lastName: roleKey, phone, password: PASS, kvkk: true });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  const list = await owner.get(`/customer-users?q=${phone.replace(/\D/g, '').slice(-7)}`);
  await owner.post(`/portal/approvals/${list.body[0].id}/approve`);
  return list.body[0].userId ?? list.body[0].id;
}

describe('Kullanıcı gözüyle bak', () => {
  it('kurucu teknisyen gözüyle bakar: kimlik, izin ve kapsam o kişinin; yazma reddedilir; dönünce kendi hesabı', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 22 33');
    const me0 = await owner.get('/me');
    expect(me0.body).toMatchObject({ canViewAs: true, viewAs: null });

    const cand = await owner.get('/auth/view-as/candidates');
    expect(cand.status).toBe(200);
    const techRole = cand.body.find((r: { name: string }) => r.name === 'Teknisyen');
    expect(techRole.users).toEqual([{ id: tech.id, firstName: 'Test', lastName: 'Teknisyen' }]);
    // Kurucu kendisi listede yok, telefon dönmez.
    expect(JSON.stringify(cand.body)).not.toContain(me0.body.user.id);
    expect(JSON.stringify(cand.body)).not.toContain('905331112233');

    expect((await owner.post('/auth/view-as', { userId: me0.body.user.id })).body.code).toBe('VIEW_AS_SELF');
    expect((await owner.post('/auth/view-as', { userId: tech.id })).status).toBe(200);

    const me = await owner.get('/me');
    expect(me.body.user.id).toBe(tech.id);
    expect(me.body.isOwner).toBe(false);
    expect(me.body.user.mustChangePassword).toBe(false);
    expect(me.body.canViewAs).toBe(false);
    expect(me.body.viewAs).toEqual({ realUser: { id: me0.body.user.id, firstName: OWNER.firstName, lastName: OWNER.lastName } });
    expect(me.body.permissions).toEqual((await tech.client.get('/me')).body.permissions);
    // Teknisyenin göremediği ofis ekranları kapalı.
    expect((await owner.get('/users')).status).toBe(403);
    expect((await owner.get('/faults/mine')).status).toBe(200);

    // Salt okunur: yazma uçları 403; kendi profili, şifre, yeni kişi seçimi dahil.
    for (const [m, url, body] of [
      ['post', '/faults', { elevatorId: tech.id, description: 'x' }],
      ['patch', '/me', { firstName: 'X' }],
      ['post', '/me/password', { currentPassword: 'x', newPassword: 'YeniSifre789' }],
      ['post', '/auth/view-as', { userId: tech.id }],
    ] as const) {
      const r = await (m === 'post' ? owner.post(url, body) : owner.patch(url, body));
      expect(r.status, url).toBe(403);
      expect(r.body.code, url).toBe('VIEW_AS_READ_ONLY');
    }
    expect((await owner.get('/auth/view-as/candidates')).status).toBe(403);

    // Kendi hesabına dönüş.
    expect((await owner.post('/auth/view-as/stop')).status).toBe(200);
    const back = await owner.get('/me');
    expect(back.body).toMatchObject({ user: { id: me0.body.user.id }, isOwner: true, canViewAs: true, viewAs: null });
    expect((await owner.get('/users')).status).toBe(200);

    // İşlem geçmişi gerçek kişiyle.
    const log = await owner.get(`/audit-logs?entityType=user&entityId=${tech.id}`);
    const actions = log.body.items.map((i: { action: string; user?: { id: string } }) => i.action);
    expect(actions).toEqual(expect.arrayContaining(['auth.view_as_start', 'auth.view_as_stop']));
  });

  it('müşteri tarafı kişi gözüyle bakınca yalnız portal açılır', async () => {
    const c = await owner.post('/customers', { name: 'Gençsa Sitesi' });
    const b = await owner.post('/buildings', { customerId: c.body.id, name: 'A Blok' });
    await portalUser(b.body.id, 'building_manager', '0532 700 00 01');
    const cand = await owner.get('/auth/view-as/candidates');
    const mgr = cand.body.find((r: { systemKey: string }) => r.systemKey === 'building_manager').users[0];
    expect((await owner.post('/auth/view-as', { userId: mgr.id })).status).toBe(200);
    expect((await owner.get('/portal/home')).status).toBe(200);
    expect((await owner.get('/customers')).status).toBe(403);
    expect((await owner.post('/auth/view-as/stop')).status).toBe(200);
    expect((await owner.get('/customers')).status).toBe(200);
  });

  it('kurucu olmayan yetkili ve diğer roller göremez ve kullanamaz; başka firmanın yetkilisi de', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 22 33');
    const other = await createStaff(app, owner, 'Yetkili', '0533 444 55 66');
    expect((await other.client.get('/me')).body).toMatchObject({ isOwner: true, canViewAs: false });
    expect((await other.client.get('/auth/view-as/candidates')).status).toBe(403);
    expect((await other.client.post('/auth/view-as', { userId: tech.id })).status).toBe(403);
    expect((await tech.client.post('/auth/view-as', { userId: other.id })).status).toBe(403);
    expect((await tech.client.post('/auth/view-as/stop')).status).toBe(403);
    // Başka firma: aynı telefon olsa bile ana firma değil.
    const baska = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await baska.get('/me')).body.canViewAs).toBe(false);
    expect((await baska.get('/auth/view-as/candidates')).status).toBe(403);
  });

  it('bakılan kişi pasife alınırsa kip kendiliğinden biter', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 22 33');
    const second = await loginAs(app, OWNER.phone, (await client(app).post('/auth/login', { phone: OWNER.phone, password: OWNER.password })).status === 200 ? OWNER.password : STRONG);
    expect((await owner.post('/auth/view-as', { userId: tech.id })).status).toBe(200);
    expect((await owner.get('/me')).body.user.id).toBe(tech.id);
    // Kurucu ikinci oturumdan kişiyi pasife alır.
    const u = (await second.get(`/users/${tech.id}`)).body;
    const ar = await second.post(`/users/${tech.id}/archive`, { version: u.version });
    expect(ar.status, JSON.stringify(ar.body)).toBeLessThan(300);
    const me = await owner.get('/me');
    expect(me.body.viewAs).toBeNull();
    expect(me.body.isOwner).toBe(true);
  });
});
