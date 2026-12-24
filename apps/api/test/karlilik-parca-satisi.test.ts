import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createStaff, loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';

/**
 * Denetim 24.12.2026, backend-para-05: kârlılık raporu yedek parça satışında parçanın maliyetini saymıyordu
 * (2.000 TL'ye alınıp 3.000 TL'ye satılan parça: maliyet 0, kâr 3.000, %100; "maliyet eksik" de çıkmıyordu).
 */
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

const Q = '?period=this_month&view=customer';
type Line = Record<string, unknown>;

async function central() {
  return ((await owner.get('/depots')).body as { id: string; isDefault: boolean }[]).find((d) => d.isDefault)!.id;
}
async function site() {
  const c = (await owner.post('/customers', { name: 'TEST Kârlılık Sitesi' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok' })).body;
  return { c, b };
}
async function approvedParts(s: Awaited<ReturnType<typeof site>>, lines: Line[]) {
  const q = await owner.post('/quotes', { type: 'PARTS', customerId: s.c.id, buildingId: s.b.id, title: 'Parça satışı', lines });
  expect(q.status).toBe(201);
  await owner.post(`/quotes/${q.body.id}/send`);
  expect((await owner.post(`/quotes/${q.body.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' })).status).toBe(201);
  return (await owner.get(`/quotes/${q.body.id}`)).body as { id: string; version: number; number: string };
}
async function stocked(name: string, purchasePrice: number | undefined, unitCost: number | undefined, depot: string) {
  const m = (await owner.post('/materials', { name, unit: 'PIECE', salePrice: 1500, vatRate: 20, ...(purchasePrice ? { purchasePrice } : {}) })).body;
  const r = await owner.post('/stock/movements', { type: 'IN', targetDepotId: depot, supplier: 'Tedarikçi A', documentNo: `F-${name}`, lines: [{ materialId: m.id, quantity: 10, ...(unitCost ? { unitCost } : {}) }] });
  expect(r.status).toBe(201);
  return m as { id: string };
}

describe('Kârlılık: yedek parça satışı maliyeti', () => {
  it('depodan teslim: 2 × 1.000 alış, 2 × 1.500 satış → gelir 3.000, maliyet 2.000, kâr 1.000 (%33,3)', async () => {
    const s = await site();
    const depot = await central();
    const m = await stocked('Kart', 1000, 1000, depot);
    const q = await approvedParts(s, [{ materialId: m.id, quantity: 2, unitPrice: '1500' }]);
    const d = await owner.post(`/quotes/${q.id}/deliver`, { depotId: depot, version: q.version });
    expect(d.status).toBe(201);

    const r = await owner.get(`/reports/profit${Q}`);
    expect(r.status).toBe(200);
    expect(r.body.items).toHaveLength(1);
    expect(r.body.items[0]).toMatchObject({ revenue: '3000.00', cost: '2000.00', profit: '1000.00', margin: 33.3, costMissing: false, estimated: false });
    expect(r.body.totals).toEqual({ revenue: '3000.00', cost: '2000.00', profit: '1000.00' });
    // Asansör görünümünde (asansörsüz satış) "cari geneli" satırına düşer; toplam aynı.
    const byElevator = await owner.get('/reports/profit?period=this_month&view=elevator');
    expect(byElevator.body.totals).toEqual({ revenue: '3000.00', cost: '2000.00', profit: '1000.00' });

    const det = await owner.get(`/reports/profit/detail?view=customer&id=${s.c.id}&period=this_month`);
    expect(det.status).toBe(200);
    expect(det.body.costs).toHaveLength(1);
    expect(det.body.costs[0]).toMatchObject({ source: 'PARTS_SALE', refId: q.id, refNumber: q.number, quantity: '2', unitCost: '1000.00', cost: '2000.00', missing: false, estimated: false });
    expect(det.body.totals).toEqual({ revenue: '3000.00', cost: '2000.00', profit: '1000.00' });

    // Borç ters kaydedilince gelirle birlikte maliyet de düşer (kâr 0; eksi kâr görünmez).
    const rev = await owner.post(`/account/entries/${d.body.entry.id}/reverse`, { reason: 'yanlış tarih, düzeltilecek' });
    expect(rev.status).toBe(201);
    const r2 = await owner.get(`/reports/profit${Q}`);
    expect(r2.body.totals).toEqual({ revenue: '0.00', cost: '0.00', profit: '0.00' });
  });

  it('alış fiyatı bilinmeyen parça: "maliyet eksik"; depo çıkışında fiyat yok ama kartta varsa "tahmini"', async () => {
    const s = await site();
    const depot = await central();
    const unknown = await stocked('Fiyatsız', undefined, undefined, depot);
    const q = await approvedParts(s, [{ materialId: unknown.id, quantity: 1, unitPrice: '800' }]);
    expect((await owner.post(`/quotes/${q.id}/deliver`, { depotId: depot, version: q.version })).status).toBe(201);
    const r = await owner.get(`/reports/profit${Q}`);
    expect(r.body.items[0]).toMatchObject({ revenue: '800.00', cost: '0.00', costMissing: true });
    const det = await owner.get(`/reports/profit/detail?view=customer&id=${s.c.id}&period=this_month`);
    expect(det.body.costMissing).toBe(true);
    expect(det.body.costs[0]).toMatchObject({ source: 'PARTS_SALE', missing: true, unitCost: null, cost: '0.00' });

    // Satıştan sonra karta alış fiyatı girilirse bugünkü fiyatla hesaplanır ve "tahmini" işaretlenir.
    const card = (await owner.get(`/materials/${unknown.id}`)).body;
    const up = await owner.patch(`/materials/${unknown.id}`, { version: card.version, purchasePrice: 500 });
    expect(up.status).toBe(200);
    const r2 = await owner.get(`/reports/profit${Q}`);
    expect(r2.body.items[0]).toMatchObject({ revenue: '800.00', cost: '500.00', profit: '300.00', costMissing: false, estimated: true });
  });

  it('tedarikçiden teslim: teklifteki iç maliyet kullanılır; maliyetsiz serbest kalem "maliyet eksik", yalnız işçilik kalemi sayılmaz', async () => {
    const s = await site();
    const withCost = await approvedParts(s, [
      { name: 'Özel sipariş kart', quantity: '2', unitPrice: '900', vatRate: '20', unitCost: '400' },
      { name: 'Montaj işçiliği', quantity: '1', unitPrice: '300', vatRate: '20', laborCost: '100' },
    ]);
    expect((await owner.post(`/quotes/${withCost.id}/deliver`, { source: 'SUPPLIER', version: withCost.version })).status).toBe(201);
    const r = await owner.get(`/reports/profit${Q}`);
    expect(r.body.items[0]).toMatchObject({ revenue: '2100.00', cost: '800.00', profit: '1300.00', costMissing: false, estimated: false });

    const noCost = await approvedParts(s, [{ name: 'Maliyeti girilmemiş parça', quantity: '1', unitPrice: '500', vatRate: '20' }]);
    expect((await owner.post(`/quotes/${noCost.id}/deliver`, { source: 'SUPPLIER', version: noCost.version })).status).toBe(201);
    const r2 = await owner.get(`/reports/profit${Q}`);
    expect(r2.body.items[0]).toMatchObject({ revenue: '2600.00', cost: '800.00', costMissing: true });
    const det = await owner.get(`/reports/profit/detail?view=customer&id=${s.c.id}&period=this_month`);
    expect(det.body.costs.map((c: { name: string; missing: boolean; cost: string }) => [c.name, c.missing, c.cost])).toEqual(
      expect.arrayContaining([
        ['Özel sipariş kart', false, '800.00'],
        ['Maliyeti girilmemiş parça', true, '0.00'],
      ]),
    );
    expect(det.body.costs).toHaveLength(2);
  });

  it('yetki: teklif iç maliyet izni (quote.view_cost) olmayan raporu açamaz; maliyet müşteri/ofis yanıtlarına sızmaz', async () => {
    const s = await site();
    const depot = await central();
    const m = await stocked('Kart', 1000, 1000, depot);
    const q = await approvedParts(s, [{ materialId: m.id, quantity: 1, unitPrice: '1500', unitCost: '1000' }]);
    expect((await owner.post(`/quotes/${q.id}/deliver`, { depotId: depot, version: q.version })).status).toBe(201);

    const office = await createStaff(app, owner, 'Ofis Personeli', '+905321000001');
    expect((await office.client.get(`/reports/profit${Q}`)).status).toBe(403);
    const grant = async (perms: string[]) => {
      const u = (await owner.get(`/users/${office.id}`)).body;
      const res = await owner.patch(`/users/${office.id}`, { version: u.version, permissionOverrides: perms.map((permission) => ({ permission, effect: 'GRANT' })) });
      expect(res.status).toBe(200);
    };
    // Rapor + stok + iş emri maliyeti var, teklif iç maliyeti yok → kapalı (teklifteki iç maliyet rapora giriyor).
    await grant(['report.profit', 'stock.view_cost', 'workorder.view_cost']);
    expect((await office.client.get(`/reports/profit${Q}`)).status).toBe(403);
    expect((await office.client.get(`/reports/profit/detail?view=customer&id=${s.c.id}&period=this_month`)).status).toBe(403);
    expect((await office.client.get(`/reports/exports/profit${Q}`)).status).toBe(403);
    await grant(['report.profit', 'stock.view_cost', 'workorder.view_cost', 'quote.view_cost']);
    expect((await office.client.get(`/reports/profit${Q}`)).status).toBe(200);

    // Cari hesap yanıtları (müşteriye de giden borç satırı verisi) maliyet/kâr alanı taşımaz.
    const account = await owner.get(`/account/customers/${s.c.id}`);
    expect(account.status).toBe(200);
    expect(JSON.stringify(account.body)).not.toMatch(/"(cost|costTotal|unitCost|laborCost|profit|margin|purchasePrice)"/);
  });
});
