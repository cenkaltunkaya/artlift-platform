import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';
import { portalUser } from './portal-kit.js';

/**
 * 26.12.2026 (Cenk, ADR-0013) yetki ve izolasyon: yönetim şirketinin yöneticisi yönettiği tüm binaları görür;
 * bina yöneticisi yalnız kendi binasını görür, kardeş binayı ve şirketi göremez; bağ kalkınca şirketin erişimi kesilir.
 */
let app: INestApplication;
let owner: Client;
let co: { id: string };
let aptA: { id: string; version: number };
let aptB: { id: string };
let elevA: string;
let elevB: string;
let company: { web: Client };
let managerA: { web: Client };

beforeAll(async () => {
  await resetData();
  app = await startApp();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  co = (await owner.post('/customers', { name: 'TEST Gençsa Yönetim Ltd.', isManagementCompany: true })).body;
  aptA = (await owner.post('/customers', { name: 'TEST A Apartmanı', parentCustomerId: co.id })).body;
  aptB = (await owner.post('/customers', { name: 'TEST B Apartmanı', parentCustomerId: co.id })).body;
  elevA = (await owner.post(`/customers/${aptA.id}/elevators`, { count: 1 })).body.items[0].id;
  const rb = (await owner.post(`/customers/${aptB.id}/elevators`, { count: 1 })).body;
  elevB = rb.items[0].id;
  for (const [id, amount] of [[aptA.id, '1000.00'], [aptB.id, '250.00']] as const) {
    const d = await owner.post('/account/entries', { customerId: id, direction: 'DEBIT', amount, vatRate: '0', entryDate: '2026-12-01', description: 'TEST borç', reason: 'Yönetim şirketi portal testi' });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
  }
  company = await portalUser(app, owner, 'CUSTOMER', co.id, 'building_manager', '+905327000401', 'Şirket');
  const buildingA = (await owner.get(`/buildings?customerId=${aptA.id}`)).body.items[0].id as string;
  managerA = await portalUser(app, owner, 'BUILDING', buildingA, 'building_manager', '+905327000402', 'Apartman');
});
afterAll(async () => {
  await app?.close();
});

type Acc = { customers: { id: string; name: string; balance: string }[] };
const accountIds = async (c: Client) => ((await c.get('/portal/account')).body as Acc).customers.map((x) => x.id).sort();

describe('yönetim şirketi: portal kapsamı', () => {
  it('şirket yöneticisi yönettiği iki binanın asansörünü ve ayrı ayrı hesabını görür', async () => {
    expect((await company.web.get(`/portal/elevators/${elevA}`)).status).toBe(200);
    expect((await company.web.get(`/portal/elevators/${elevB}`)).status).toBe(200);
    const acc = (await company.web.get('/portal/account')).body as Acc;
    // Şirketin kendi carisi de listede (kendi hesabı, bakiyesi sıfır); binaların bakiyesi birbirine karışmaz.
    expect(Object.fromEntries(acc.customers.map((c) => [c.name, c.balance]))).toMatchObject({ 'TEST A Apartmanı': '1000.00', 'TEST B Apartmanı': '250.00' });
    expect((await company.web.get(`/portal/account/${aptB.id}/statement`)).status).toBe(200);
  });

  it('bina yöneticisi yalnız kendi binasını görür: kardeş bina ve şirket "bulunamadı"', async () => {
    expect((await managerA.web.get(`/portal/elevators/${elevA}`)).status).toBe(200);
    expect((await managerA.web.get(`/portal/elevators/${elevB}`)).status).toBe(404);
    expect(await accountIds(managerA.web)).toEqual([aptA.id]);
    expect((await managerA.web.get(`/portal/account/${aptB.id}/statement`)).status).toBe(404);
    expect((await managerA.web.get(`/portal/account/${co.id}/statement`)).status).toBe(404);
    expect((await managerA.web.get(`/portal/account/${aptB.id}/payments`)).status).toBe(404);
  });

  it('yönetim şirketine sakin ya da görevli eklenemez', async () => {
    for (const roleKey of ['resident', 'building_staff']) {
      const inv = await owner.post('/invite-codes', { scopeType: 'CUSTOMER', scopeId: co.id, roleKey });
      // Cari düzeyinde davet zaten yalnız yöneticiye verilir (şema); şirket için ayrıca sunucu kuralı da vardır.
      expect([409, 422]).toContain(inv.status);
    }
  });

  it('bina şirketten ayrılınca şirketin o binaya erişimi hemen kesilir; diğer bina ve bina yöneticisi etkilenmez', async () => {
    const cur = (await owner.get(`/customers/${aptA.id}`)).body;
    const un = await owner.patch(`/customers/${aptA.id}`, { parentCustomerId: null, version: cur.version });
    expect(un.status).toBe(200);
    expect((await company.web.get(`/portal/elevators/${elevA}`)).status).toBe(404);
    expect((await company.web.get(`/portal/account/${aptA.id}/statement`)).status).toBe(404);
    expect(await accountIds(company.web)).not.toContain(aptA.id);
    expect((await company.web.get(`/portal/elevators/${elevB}`)).status).toBe(200);
    expect((await managerA.web.get(`/portal/elevators/${elevA}`)).status).toBe(200);
    expect(await accountIds(managerA.web)).toEqual([aptA.id]);
  });
});
