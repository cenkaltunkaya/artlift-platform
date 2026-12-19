import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createStaff, loginAs, OWNER, resetData, roleId, startApp, type Client } from './helpers.js';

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

describe('Rol yönetimi', () => {
  it('7 hazır rol şablonu gelir; Yetkili rolü kilitlidir ve tüm izinlere sahiptir', async () => {
    const roles = (await owner.get('/roles')).body;
    expect(roles.map((r: { name: string }) => r.name)).toEqual([
      'Yetkili', 'Ofis Personeli', 'Teknisyen', 'Depo / Satın alma', 'Bina Yöneticisi', 'Görevli', 'Sakin',
    ]);
    const ownerRole = roles[0];
    expect(ownerRole.locked).toBe(true);
    expect(ownerRole.permissions).toContain('role.manage');
  });

  it('rol izinleri değişince o roldeki kullanıcının yetkisi hemen değişir', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 100 00 01');
    expect((await tech.client.get('/users')).status).toBe(403);
    const id = await roleId(owner, 'Teknisyen');
    const role = (await owner.get(`/roles/${id}`)).body;
    const res = await owner.patch(`/roles/${id}`, { ...role, permissions: ['user.read'] });
    expect(res.status).toBe(200);
    expect((await tech.client.get('/users')).status).toBe(200);
  });

  it('rol kopyalanır; aynı adla ikinci rol açılamaz', async () => {
    const id = await roleId(owner, 'Ofis Personeli');
    const copy = await owner.post(`/roles/${id}/duplicate`, { name: 'Muhasebe' });
    expect(copy.status).toBe(201);
    expect(copy.body.permissions).toEqual((await owner.get(`/roles/${id}`)).body.permissions);
    const dup = await owner.post(`/roles/${id}/duplicate`, { name: 'Muhasebe' });
    expect(dup.body.code).toBe('ROLE_NAME_TAKEN');
  });

  it('kullanılan rol ve sistem rolleri arşivlenemez', async () => {
    const custom = await owner.post('/roles', { name: 'Depocu', side: 'COMPANY', permissions: [] });
    await createStaff(app, owner, 'Depocu', '0533 100 00 02');
    expect((await owner.post(`/roles/${custom.body.id}/archive`)).body.code).toBe('ROLE_IN_USE');
    expect((await owner.post(`/roles/${await roleId(owner, 'Teknisyen')}/archive`)).body.code).toBe('ROLE_LOCKED');
  });

  it('bilinmeyen izin anahtarı kabul edilmez', async () => {
    const res = await owner.post('/roles', { name: 'X', side: 'COMPANY', permissions: ['root.everything'] });
    expect(res.status).toBe(422);
  });
});

describe('Depo / Satın alma hazır rolü (19.12 kullanıcı denemesi)', () => {
  it('malzeme tanımlar, stok girer, sayar, alış fiyatını görür; cari, teklif, hesap ve personel listesini göremez', async () => {
    const w = await createStaff(app, owner, 'Depo / Satın alma', '0533 200 00 02');
    const created = await w.client.post('/materials', { name: 'Kapı kontağı', unit: 'PIECE', purchasePrice: 120 });
    expect(created.status).toBe(201);
    expect(created.body.purchasePrice).toBe('120.00');
    const depots = (await w.client.get('/depots')).body as { id: string; isDefault: boolean }[];
    const central = depots.find((d) => d.isDefault)!.id;
    expect((await w.client.post('/stock/movements', { type: 'IN', targetDepotId: central, supplier: 'Tedarikçi A', lines: [{ materialId: created.body.id, quantity: 5, unitCost: 120 }] })).status).toBe(201);
    expect((await w.client.get('/materials?belowCritical=true')).status).toBe(200);
    expect((await w.client.get('/reports/exports/materials?belowCritical=true')).status).toBe(200);
    for (const path of ['/customers', '/quotes', '/account/customers', '/payments', '/users', '/faults']) {
      expect((await w.client.get(path)).status, path).toBe(403);
    }
  });
});
