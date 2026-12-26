import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';

/** 26.12.2026 (Cenk): tek apartmanda bina ayrıca açtırılmaz; asansör doğrudan cariye eklenir. */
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

const buildingsOf = async (c: Client, customerId: string) => (await c.get(`/buildings?customerId=${customerId}&archived=all`)).body.items as { id: string; name: string; address: string | null; managerName: string | null; managerContactId: string | null }[];
const elevatorsOf = async (c: Client, customerId: string) => (await c.get(`/elevators?customerId=${customerId}`)).body.items as { id: string; name: string; code: string; buildingId: string }[];

describe('cariye doğrudan asansör ekleme', () => {
  it('binasız caride bina cari bilgisiyle kendiliğinden açılır, asansörler numaralı adla eklenir', async () => {
    const cu = await owner.post('/customers', { name: 'TEST Gençsa Apartmanı Yönetimi', address: 'Çınar Sk. 4', district: 'Nilüfer', city: 'Bursa', contactName: 'Ali Veli', contactRole: 'BUILDING_MANAGER', phone: '0532 111 22 33' });
    const r = await owner.post(`/customers/${cu.body.id}/elevators`, { count: 2 });
    expect(r.status).toBe(201);
    expect(r.body.createdBuilding).toBe(true);
    expect(r.body.items.map((e: { name: string }) => e.name)).toEqual(['Asansör 1', 'Asansör 2']);
    expect(new Set(r.body.items.map((e: { code: string }) => e.code)).size).toBe(2);

    const blds = await buildingsOf(owner, cu.body.id);
    expect(blds).toHaveLength(1);
    expect(blds[0]).toMatchObject({ name: 'TEST Gençsa Apartmanı', address: 'Çınar Sk. 4', managerName: 'Ali Veli', managerContactId: cu.body.contactId });

    // İkinci ekleme aynı binaya gider, numara kaldığı yerden sürer; yeni bina açılmaz.
    const r2 = await owner.post(`/customers/${cu.body.id}/elevators`, { count: 1, baseName: 'Asansör' });
    expect(r2.body.createdBuilding).toBe(false);
    expect(r2.body.buildingId).toBe(blds[0]!.id);
    expect(r2.body.items[0].name).toBe('Asansör 3');
    expect(await buildingsOf(owner, cu.body.id)).toHaveLength(1);
    expect(await elevatorsOf(owner, cu.body.id)).toHaveLength(3);
    const get = await owner.get(`/customers/${cu.body.id}`);
    expect(get.body).toMatchObject({ buildingCount: 1, elevatorCount: 3 });
  });

  it('çok bloklu caride blok söylenmeden eklenmez; başka carinin binası kabul edilmez', async () => {
    const cu = await owner.post('/customers', { name: 'TEST Lale Sitesi' });
    const a = await owner.post('/buildings', { customerId: cu.body.id, name: 'TEST A Blok' });
    await owner.post('/buildings', { customerId: cu.body.id, name: 'TEST B Blok' });
    const no = await owner.post(`/customers/${cu.body.id}/elevators`, { count: 1 });
    expect(no.status).toBe(400);
    expect(no.body.code).toBe('BUILDING_REQUIRED');
    const ok = await owner.post(`/customers/${cu.body.id}/elevators`, { count: 1, buildingId: a.body.id });
    expect(ok.status).toBe(201);
    expect(ok.body.items[0].buildingId).toBe(a.body.id);

    const other = await owner.post('/customers', { name: 'TEST Başka Cari' });
    const foreign = await owner.post(`/customers/${other.body.id}/elevators`, { count: 1, buildingId: a.body.id });
    expect(foreign.status).toBe(400);
    expect(foreign.body.code).toBe('BUILDING_NOT_FOUND');
    expect(await elevatorsOf(owner, other.body.id)).toHaveLength(0);
  });

  it('sınırlar: adet 1-20, arşivli cariye eklenmez', async () => {
    const cu = await owner.post('/customers', { name: 'TEST Sınır Apartmanı' });
    expect((await owner.post(`/customers/${cu.body.id}/elevators`, { count: 0 })).status).toBe(422);
    expect((await owner.post(`/customers/${cu.body.id}/elevators`, { count: 21 })).status).toBe(422);
    expect(await buildingsOf(owner, cu.body.id)).toHaveLength(0);
    await owner.post(`/customers/${cu.body.id}/archive`, {});
    const r = await owner.post(`/customers/${cu.body.id}/elevators`, { count: 1 });
    expect(r.status).toBe(409);
  });

  it('cari adı değişince aynı adlı tek bina da değişir; adı farklı bina ve çok bloklu cari değişmez', async () => {
    const cu = await owner.post('/customers', { name: 'TEST Eski Ad Apartmanı' });
    await owner.post(`/customers/${cu.body.id}/elevators`, { count: 1 });
    const up = await owner.patch(`/customers/${cu.body.id}`, { name: 'TEST Yeni Ad Apartmanı', version: cu.body.version });
    expect(up.status).toBe(200);
    expect((await buildingsOf(owner, cu.body.id))[0]!.name).toBe('TEST Yeni Ad Apartmanı');

    const site = await owner.post('/customers', { name: 'TEST Site' });
    await owner.post('/buildings', { customerId: site.body.id, name: 'TEST Site' });
    await owner.post('/buildings', { customerId: site.body.id, name: 'TEST B Blok' });
    await owner.patch(`/customers/${site.body.id}`, { name: 'TEST Site Yeni', version: site.body.version });
    expect((await buildingsOf(owner, site.body.id)).map((b) => b.name).sort()).toEqual(['TEST B Blok', 'TEST Site']);
  });

  it('yetki: başka firma cariyi bulamaz; asansör açma izni olmayan rol ekleyemez', async () => {
    const cu = await owner.post('/customers', { name: 'TEST Yetki Apartmanı' });
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    const r = await other.post(`/customers/${cu.body.id}/elevators`, { count: 1 });
    expect(r.status).toBe(404);
    const tech = await createStaff(app, owner, 'Teknisyen', '+905391110077');
    const t = await tech.client.post(`/customers/${cu.body.id}/elevators`, { count: 1 });
    expect(t.status).toBe(403);
    expect(await buildingsOf(owner, cu.body.id)).toHaveLength(0);
  });
});
