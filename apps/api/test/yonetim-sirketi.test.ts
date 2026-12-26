import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';

/** 26.12.2026 (Cenk, ADR-0013): yönetim şirketi ayrı caridir; yönettiği apartmanlar ona bağlı carilerdir, hesapları ayrıdır. */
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

const company = async (name = 'TEST Gençsa Yönetim Ltd.') => (await owner.post('/customers', { name, isManagementCompany: true })).body as { id: string; version: number };

describe('yönetim şirketi', () => {
  it('şirketin altına bina (bağlı cari) eklenir; liste asansör sayısını ve ayrı bakiyeleri toplamıyla verir', async () => {
    const co = await company();
    const a = await owner.post('/customers', { name: 'TEST Gençsa Apartmanı', parentCustomerId: co.id });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ parentCustomerId: co.id, parent: { id: co.id, name: 'TEST Gençsa Yönetim Ltd.' }, isManagementCompany: false });
    const b = await owner.post('/customers', { name: 'TEST Lale Apartmanı', parentCustomerId: co.id });
    await owner.post(`/customers/${a.body.id}/elevators`, { count: 2 });
    await owner.post(`/customers/${b.body.id}/elevators`, { count: 1 });
    const debit = await owner.post('/account/entries', { customerId: a.body.id, direction: 'DEBIT', amount: '1000.00', vatRate: '0', entryDate: '2026-12-01', description: 'TEST borç', reason: 'Yönetim şirketi testi' });
    expect(debit.status, JSON.stringify(debit.body)).toBe(201);

    const m = await owner.get(`/customers/${co.id}/managed`);
    expect(m.status).toBe(200);
    expect(m.body.items.map((i: { name: string; elevatorCount: number; balance: string }) => [i.name, i.elevatorCount, i.balance])).toEqual([
      ['TEST Gençsa Apartmanı', 2, '1000.00'],
      ['TEST Lale Apartmanı', 1, '0.00'],
    ]);
    expect(m.body.total).toBe('1000.00');
    // Hesaplar ayrı: şirketin kendi bakiyesi ve diğer binanın bakiyesi etkilenmez.
    const list = (await owner.get('/customers?q=TEST')).body.items as { id: string; balance: string }[];
    expect(list.find((c) => c.id === co.id)!.balance).toBe('0.00');
    expect(list.find((c) => c.id === b.body.id)!.balance).toBe('0.00');
    // Yalnız yönetim şirketleri süzgeci (form seçimi için)
    expect(((await owner.get('/customers?management=true')).body.items as { id: string }[]).map((c) => c.id)).toEqual([co.id]);
  });

  it('kurallar: tek seviye, şirket olmayan cariye bağlanmaz, şirkete doğrudan bina/asansör eklenmez', async () => {
    const co = await company();
    const plain = await owner.post('/customers', { name: 'TEST Düz Cari' });
    // Şirket olmayan cariye bağlama
    const bad = await owner.post('/customers', { name: 'TEST X', parentCustomerId: plain.body.id });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('PARENT_CUSTOMER_INVALID');
    // Şirket başka şirkete bağlanamaz
    const co2 = await owner.post('/customers', { name: 'TEST İkinci Yönetim', isManagementCompany: true, parentCustomerId: co.id });
    expect(co2.status).toBe(400);
    expect(co2.body.code).toBe('MANAGEMENT_COMPANY_HAS_PARENT');
    // Kendine bağlanamaz
    const self = await owner.patch(`/customers/${plain.body.id}`, { parentCustomerId: plain.body.id, version: plain.body.version });
    expect(self.status).toBe(400);
    // Şirkete doğrudan bina ve asansör eklenmez
    expect((await owner.post('/buildings', { customerId: co.id, name: 'TEST Bina' })).body.code).toBe('CUSTOMER_IS_MANAGEMENT');
    expect((await owner.post(`/customers/${co.id}/elevators`, { count: 1 })).body.code).toBe('CUSTOMER_IS_MANAGEMENT');
    // Kendi binası olan cari şirkete çevrilemez
    await owner.post(`/customers/${plain.body.id}/elevators`, { count: 1 });
    const turn = await owner.patch(`/customers/${plain.body.id}`, { isManagementCompany: true, version: plain.body.version });
    expect(turn.status).toBe(409);
    expect(turn.body.code).toBe('CUSTOMER_HAS_BUILDINGS');
  });

  it('bağ sonradan kurulur ve kaldırılır; bağlı binası olan şirketin işareti kalkmaz ve şirket arşivlenmez', async () => {
    const co = await company();
    const apt = await owner.post('/customers', { name: 'TEST Sonradan Bağlanan' });
    const link = await owner.patch(`/customers/${apt.body.id}`, { parentCustomerId: co.id, version: apt.body.version });
    expect(link.status).toBe(200);
    expect(link.body.parent).toMatchObject({ id: co.id });

    const off = await owner.patch(`/customers/${co.id}`, { isManagementCompany: false, version: co.version });
    expect(off.status).toBe(409);
    expect(off.body.code).toBe('CUSTOMER_HAS_MANAGED');
    const arch = await owner.post(`/customers/${co.id}/archive`, {});
    expect(arch.status).toBe(409);
    expect(arch.body.code).toBe('CUSTOMER_HAS_MANAGED');

    const unlink = await owner.patch(`/customers/${apt.body.id}`, { parentCustomerId: null, version: link.body.version });
    expect(unlink.status).toBe(200);
    expect(unlink.body.parentCustomerId).toBeNull();
    expect((await owner.get(`/customers/${co.id}/managed`)).body.items).toHaveLength(0);
    expect((await owner.post(`/customers/${co.id}/archive`, {})).status).toBe(201);
  });

  it('firma izolasyonu: başka firmanın şirketine bağlanılamaz, listesi okunamaz', async () => {
    const co = await company();
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    const r = await other.post('/customers', { name: 'TEST Başka Firma Binası', parentCustomerId: co.id });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('PARENT_CUSTOMER_INVALID');
    expect((await other.get(`/customers/${co.id}/managed`)).status).toBe(404);
  });
});
