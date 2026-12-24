import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CHECKLIST, MATERIAL_IMPORT_COLUMNS } from '@artlift/shared';
import { buildXlsx } from '../src/common/xlsx.js';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, paperOf, type Client } from './helpers.js';

const ALL_OK = Object.fromEntries(DEFAULT_CHECKLIST.flatMap((g) => g.items.map((i) => [i.id, 'OK'])));
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };

let app: INestApplication;
let owner: Client;
let tenantId: string;
beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  tenantId = (await resetData()).a.tenantId;
  owner = await loginAs(app, OWNER.phone, OWNER.password);
});
afterAll(async () => {
  await app.close();
});

async function centralId(c: Client = owner): Promise<string> {
  const res = await c.get('/depots');
  return (res.body as { id: string; isDefault: boolean }[]).find((d) => d.isDefault)!.id;
}

async function material(body: object = {}) {
  const res = await owner.post('/materials', { name: 'Kapı kontağı', unit: 'PIECE', ...body });
  if (res.status !== 201) throw new Error(JSON.stringify(res.body));
  return res.body as { id: string; code: string };
}

async function stockIn(depotId: string, lines: { materialId: string; quantity: number; unitCost?: number }[], c: Client = owner) {
  return c.post('/stock/movements', { type: 'IN', targetDepotId: depotId, supplier: 'Tedarikçi A', documentNo: 'F-1', lines });
}

async function balance(materialId: string, depotId: string): Promise<number> {
  const res = await owner.get(`/materials/${materialId}`);
  return (res.body.balances as { depot: { id: string }; quantity: number }[]).find((b) => b.depot.id === depotId)?.quantity ?? 0;
}

/** Bakiye tablosu ile hareket satırlarının toplamı her depo/malzeme için eşit olmalı. */
async function ledgerMismatches(): Promise<number> {
  const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await db.connect();
  const r = await db.query(`
    SELECT count(*)::int AS n FROM (
      SELECT coalesce(b.tenant_id, l.tenant_id) t, coalesce(b.depot_id, l.depot_id) d, coalesce(b.material_id, l.material_id) m,
             coalesce(b.quantity, 0) bq, coalesce(l.s, 0) ls
      FROM stock_balance b
      FULL JOIN (SELECT tenant_id, depot_id, material_id, sum(quantity) s FROM stock_movement_line GROUP BY 1, 2, 3) l
        ON l.tenant_id = b.tenant_id AND l.depot_id = b.depot_id AND l.material_id = b.material_id
    ) x WHERE bq <> ls`);
  await db.end();
  return r.rows[0].n as number;
}

async function techWithVehicle(phone = '0533 222 22 22') {
  const tech = await createStaff(app, owner, 'Teknisyen', phone);
  const v = await owner.post('/depots', { type: 'VEHICLE', name: '16 ABC 123 Araç', userId: tech.id, plate: '16 ABC 123' });
  expect(v.status).toBe(201);
  return { tech, vehicleId: v.body.id as string };
}

async function elevatorFor(techId: string) {
  const c = await owner.post('/customers', { name: 'Gençsa Sitesi' });
  const b = await owner.post('/buildings', { customerId: c.body.id, name: 'B Blok', managerName: 'Ceren', managerPhone: '0532 999 88 77', latitude: HERE.latitude, longitude: HERE.longitude });
  const e = await owner.post('/elevators', { buildingId: b.body.id, name: 'B Blok Asansör', maintenanceTechnicianId: techId });
  return e.body as { id: string; code: string };
}

function completeMaintenance(c: Client, id: string, data: object) {
  return c.agent
    .post(`/api/v1/maintenance/${id}/complete`)
    .set({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' })
    .field('data', JSON.stringify({ completedAt: new Date().toISOString(), managerInformed: true, answers: ALL_OK, ...data }));
}

function completeFault(c: Client, id: string, data: object) {
  return c.agent
    .post(`/api/v1/faults/${id}/complete`)
    .set({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' })
    .field('data', JSON.stringify({ completedAt: new Date().toISOString(), runState: 'WORKING', cause: 'ORDINARY', managerInformed: true, ...data }));
}

describe('Malzeme kartı', () => {
  it('oluşturma, otomatik kod, tekil kod, güncelleme, arama ve filtreler, arşiv', async () => {
    const a = await material({ name: 'Kapı kontağı', category: 'Elektrik', criticalLevel: 5, purchasePrice: '120,50', salePrice: 200, vatRate: 20 });
    expect(a.code).toBe('MZ-0001');
    const b = await material({ name: 'Halat 8 mm', unit: 'METER', category: 'Mekanik' });
    expect(b.code).toBe('MZ-0002');
    // Elle verilen kod; elle verilmiş MZ-0003 otomatik sırada atlanır.
    expect((await material({ name: 'Özel parça', code: 'MZ-0003' })).code).toBe('MZ-0003');
    expect((await material({ name: 'Buton' })).code).toBe('MZ-0004');
    const dup = await owner.post('/materials', { name: 'Başka', code: 'mz-0001' });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('MATERIAL_CODE_TAKEN');
    expect((await owner.post('/materials', { name: 'X', unit: 'TON' })).body.fields.unit).toBe('errors.invalid_unit');

    const got = await owner.get(`/materials/${a.id}`);
    expect(got.body).toMatchObject({ code: 'MZ-0001', purchasePrice: '120.50', salePrice: '200.00', vatRate: 20, criticalLevel: 5, totalQuantity: 0, belowCritical: true });

    const upd = await owner.patch(`/materials/${a.id}`, { name: 'Kapı kontağı 24V', version: got.body.version });
    expect(upd.body.name).toBe('Kapı kontağı 24V');
    expect((await owner.patch(`/materials/${a.id}`, { name: 'Eski sürüm', version: got.body.version })).body.code).toBe('VERSION_CONFLICT');

    expect((await owner.get('/materials?q=kontagi')).body.items.map((m: { id: string }) => m.id)).toEqual([a.id]);
    expect((await owner.get('/materials?category=mekanik')).body.items.map((m: { id: string }) => m.id)).toEqual([b.id]);
    expect((await owner.get('/materials?belowCritical=true')).body.items.map((m: { id: string }) => m.id)).toEqual([a.id]);
    expect((await owner.get('/materials/categories')).body).toEqual(['Elektrik', 'Mekanik']);

    // Kritik seviyenin üstüne çıkınca filtreden düşer.
    await stockIn(await centralId(), [{ materialId: a.id, quantity: 6 }]);
    expect((await owner.get('/materials?belowCritical=true')).body.items).toHaveLength(0);

    expect((await owner.post(`/materials/${b.id}/archive`)).body.archivedAt).not.toBeNull();
    expect((await owner.get('/materials')).body.items.map((m: { id: string }) => m.id)).not.toContain(b.id);
    expect((await owner.get('/materials?archived=true')).body.items.map((m: { id: string }) => m.id)).toEqual([b.id]);
    // Arşivdeki malzeme girişe giremez.
    const archivedIn = await stockIn(await centralId(), [{ materialId: b.id, quantity: 1 }]);
    expect(archivedIn.body.code).toBe('MATERIAL_ARCHIVED');
    expect((await owner.post(`/materials/${b.id}/restore`)).body.archivedAt).toBeNull();

    const audit = await owner.get('/audit-logs?entityType=material');
    expect(audit.status).toBe(200);
    const actions = (await owner.get('/audit-logs?limit=100')).body.items.map((i: { action: string }) => i.action);
    expect(actions).toEqual(expect.arrayContaining(['material.create', 'material.update', 'material.archive', 'material.restore', 'stock.in']));
  });
});

describe('Malzeme kartı: Liftdesk alanları', () => {
  it('muhasebe kodu, fiş kısa adı (en fazla 30), garanti (0–20 yıl), bakım listesinde göster; liste ve ayrıntıda döner', async () => {
    const plain = await owner.post('/materials', { name: 'Sade' });
    expect(plain.body).toMatchObject({ accountingCode: null, receiptName: null, warrantyYears: null, showInField: false });

    const created = await owner.post('/materials', { name: 'Kapı kontağı', accountingCode: 'PRS-1001', receiptName: 'Kapı kont.', warrantyYears: 2, showInField: true });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ accountingCode: 'PRS-1001', receiptName: 'Kapı kont.', warrantyYears: 2, showInField: true });
    const got = await owner.get(`/materials/${created.body.id}`);
    expect(got.body).toMatchObject({ accountingCode: 'PRS-1001', receiptName: 'Kapı kont.', warrantyYears: 2, showInField: true });
    const listed = (await owner.get('/materials')).body.items.find((m: { id: string }) => m.id === created.body.id);
    expect(listed).toMatchObject({ warrantyYears: 2, showInField: true, receiptName: 'Kapı kont.', accountingCode: 'PRS-1001' });

    // Doğrulama: fiş adı 30 karakteri, garanti 0–20 tam sayıyı geçemez.
    const long = await owner.post('/materials', { name: 'X', receiptName: 'x'.repeat(31) });
    expect(long.status).toBe(422);
    expect(long.body.fields.receiptName).toBe('errors.too_long');
    expect((await owner.post('/materials', { name: 'X', receiptName: 'x'.repeat(30) })).status).toBe(201);
    for (const w of [21, -1, 1.5, 'abc']) expect((await owner.post('/materials', { name: 'X', warrantyYears: w })).body.fields?.warrantyYears).toBe('errors.invalid_number');
    expect((await owner.post('/materials', { name: 'X', warrantyYears: '' })).body.warrantyYears).toBeNull();

    // Güncelleme: işaret kaldırılır, alanlar boşaltılır; gönderilmeyen alan değişmez.
    const upd = await owner.patch(`/materials/${created.body.id}`, { showInField: false, receiptName: '', warrantyYears: null, version: got.body.version });
    expect(upd.status).toBe(200);
    expect(upd.body).toMatchObject({ showInField: false, receiptName: null, warrantyYears: null, accountingCode: 'PRS-1001' });
  });
});

describe('Depolar', () => {
  it('firmada varsayılan merkez depo var; teknisyenin tek araç deposu; stoklu ve varsayılan depo arşivlenmez', async () => {
    const list = await owner.get('/depots');
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({ name: 'Merkez Depo', type: 'CENTRAL', isDefault: true });

    const { tech, vehicleId } = await techWithVehicle();
    const second = await owner.post('/depots', { type: 'VEHICLE', name: 'İkinci araç', userId: tech.id });
    expect(second.body.code).toBe('DEPOT_USER_HAS_VEHICLE');
    expect((await owner.post('/depots', { type: 'VEHICLE', name: 'Sahipsiz' })).body.fields.userId).toBe('errors.required');

    const central = await centralId();
    expect((await owner.post(`/depots/${central}/archive`)).body.code).toBe('DEPOT_DEFAULT_LOCKED');

    const m = await material();
    await stockIn(vehicleId, [{ materialId: m.id, quantity: 2 }]);
    expect((await owner.post(`/depots/${vehicleId}/archive`)).body.code).toBe('DEPOT_HAS_STOCK');
    await owner.post('/stock/movements', { type: 'TRANSFER', sourceDepotId: vehicleId, targetDepotId: central, lines: [{ materialId: m.id, quantity: 2 }] });
    const archived = await owner.post(`/depots/${vehicleId}/archive`);
    expect(archived.status).toBe(201);
    expect(archived.body.archivedAt).not.toBeNull();
    // Araç arşivlenince yeni araç deposu açılabilir; eskisi geri alınamaz (tek aktif araç).
    const newer = await owner.post('/depots', { type: 'VEHICLE', name: 'Yeni araç', userId: tech.id });
    expect(newer.status).toBe(201);
    expect((await owner.post(`/depots/${vehicleId}/restore`)).body.code).toBe('DEPOT_USER_HAS_VEHICLE');

    // Varsayılan merkez depo değiştirilebilir.
    const c2 = await owner.post('/depots', { type: 'CENTRAL', name: 'Ankara Depo' });
    const made = await owner.patch(`/depots/${c2.body.id}`, { isDefault: true, version: c2.body.version });
    expect(made.body.isDefault).toBe(true);
    expect((await owner.get('/depots')).body.filter((d: { isDefault: boolean }) => d.isDefault)).toHaveLength(1);
    expect((await owner.patch(`/depots/${newer.body.id}`, { isDefault: true, version: newer.body.version })).body.code).toBe('DEPOT_DEFAULT_CENTRAL_ONLY');

    const actions = (await owner.get('/audit-logs?limit=100')).body.items.map((i: { action: string }) => i.action);
    expect(actions).toEqual(expect.arrayContaining(['depot.create', 'depot.archive', 'depot.update', 'stock.transfer']));
  });
});

describe('Stok hareketleri', () => {
  it('giriş, çıkış, transfer bakiyeleri; numara SH-YYYY-NNNN; eksi stok kuralı ve ayarı', async () => {
    const central = await centralId();
    const { vehicleId } = await techWithVehicle();
    const a = await material({ name: 'Kontak', purchasePrice: 10 });
    const b = await material({ name: 'Halat', unit: 'METER' });

    const inn = await stockIn(central, [
      { materialId: a.id, quantity: 10, unitCost: 9.5 },
      { materialId: b.id, quantity: 25.5 },
    ]);
    expect(inn.status).toBe(201);
    expect(inn.body.number).toMatch(/^SH-\d{4}-0001$/);
    expect(inn.body.lines[0]).toMatchObject({ quantity: 10, unitCost: '9.50' });

    const tr = await owner.post('/stock/movements', { type: 'TRANSFER', sourceDepotId: central, targetDepotId: vehicleId, lines: [{ materialId: a.id, quantity: 3 }] });
    expect(tr.status).toBe(201);
    expect(tr.body.lines.map((l: { quantity: number }) => l.quantity).sort()).toEqual([-3, 3]);
    const out = await owner.post('/stock/movements', { type: 'OUT', sourceDepotId: central, reason: 'Fire', lines: [{ materialId: b.id, quantity: 0.5 }] });
    expect(out.status).toBe(201);
    expect((await owner.post('/stock/movements', { type: 'OUT', sourceDepotId: central, lines: [{ materialId: b.id, quantity: 1 }] })).body.fields.reason).toBe('errors.reason_required');
    expect((await owner.post('/stock/movements', { type: 'TRANSFER', sourceDepotId: central, targetDepotId: central, lines: [{ materialId: a.id, quantity: 1 }] })).body.fields.targetDepotId).toBe('errors.same_depot');

    expect(await balance(a.id, central)).toBe(7);
    expect(await balance(a.id, vehicleId)).toBe(3);
    expect(await balance(b.id, central)).toBe(25);
    expect((await owner.get(`/materials/${a.id}`)).body).toMatchObject({ totalQuantity: 10, stockValue: '100.00' });

    // Eksi stok kapalı: yetersiz stokla çıkış/transfer reddedilir, hiçbir satır yazılmaz.
    const tooMuch = await owner.post('/stock/movements', {
      type: 'TRANSFER',
      sourceDepotId: vehicleId,
      targetDepotId: central,
      lines: [
        { materialId: a.id, quantity: 1 },
        { materialId: b.id, quantity: 1 },
      ],
    });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body).toMatchObject({ code: 'INSUFFICIENT_STOCK', meta: { materialId: b.id, name: 'Halat', available: 0, requested: 1 } });
    expect(await balance(a.id, vehicleId)).toBe(3);

    // Ayar açılınca eksiye düşebilir.
    expect((await owner.get('/settings/stock')).body).toEqual({ allowNegative: false });
    expect((await owner.put('/settings/stock', { allowNegative: true })).body).toEqual({ allowNegative: true });
    const neg = await owner.post('/stock/movements', { type: 'OUT', sourceDepotId: vehicleId, reason: 'Kayıp', lines: [{ materialId: a.id, quantity: 5 }] });
    expect(neg.status).toBe(201);
    expect(await balance(a.id, vehicleId)).toBe(-2);
    const listed = (await owner.get(`/materials/${a.id}`)).body;
    expect(listed.totalQuantity).toBe(5);

    // Liste filtreleri
    expect((await owner.get(`/stock/movements?depotId=${vehicleId}`)).body.items).toHaveLength(2);
    expect((await owner.get(`/stock/movements?materialId=${b.id}&type=OUT`)).body.items).toHaveLength(1);
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' });
    expect((await owner.get(`/stock/movements?from=${today}&to=${today}`)).body.items).toHaveLength(4);
    expect((await owner.get('/stock/movements?from=2020-01-01&to=2020-01-02')).body.items).toHaveLength(0);
    expect((await owner.get(`/stock/movements/${inn.body.id}`)).body.supplier).toBe('Tedarikçi A');

    expect((await owner.get('/audit-logs?limit=100')).body.items.map((i: { action: string }) => i.action)).toEqual(expect.arrayContaining(['stock.in', 'stock.out', 'stock.transfer', 'settings.stock']));
    expect(await ledgerMismatches()).toBe(0);
  });

  it('24.12.2026 denetim (ekran-masaustu-para-08): "kart fiyatını da güncelle" işaretlenirse dolu alış fiyatı girişteki fiyata çekilir; maliyet izni olmayan bunu yapamaz', async () => {
    const central = await centralId();
    const priced = await material({ name: 'Ray yağı', purchasePrice: 50 });
    const post = (c: Client, unitCost: number, updatePurchasePrices?: boolean) =>
      c.post('/stock/movements', { type: 'IN', targetDepotId: central, supplier: 'Tedarikçi A', documentNo: 'F-2', lines: [{ materialId: priced.id, quantity: 1, unitCost }], ...(updatePurchasePrices === undefined ? {} : { updatePurchasePrices }) });
    // Varsayılan: eski davranış, kart fiyatı değişmez.
    expect((await post(owner, 70)).status).toBe(201);
    expect((await owner.get(`/materials/${priced.id}`)).body.purchasePrice).toBe('50.00');
    // Maliyet izni olmayan (teknisyen) işaretlese de kart değişmez.
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 22 33');
    const asTech = await post(tech.client, 99, true);
    if (asTech.status === 201) expect((await owner.get(`/materials/${priced.id}`)).body.purchasePrice).toBe('50.00');
    else expect(asTech.status).toBe(403);
    // İşaretli: kart güncellenir, işlem geçmişine eski/yeni fiyat yazılır.
    expect((await post(owner, 72.5, true)).status).toBe(201);
    expect((await owner.get(`/materials/${priced.id}`)).body.purchasePrice).toBe('72.50');
    const audit = await owner.get(`/audit-logs?entityType=material&entityId=${priced.id}`);
    const logged = audit.body.items.filter((i: { action: string }) => i.action === 'material.purchase_price_from_stock_in');
    expect(logged).toHaveLength(1);
  });

  it('girişteki birim maliyet alış fiyatı boş olan karta yazılır; dolu fiyat değişmez', async () => {
    const central = await centralId();
    const empty = await material({ name: 'Fiyatsız' });
    const priced = await material({ name: 'Fiyatlı', purchasePrice: 50 });
    expect((await stockIn(central, [{ materialId: empty.id, quantity: 2, unitCost: 45.5 }, { materialId: priced.id, quantity: 1, unitCost: 70 }])).status).toBe(201);
    expect((await owner.get(`/materials/${empty.id}`)).body).toMatchObject({ purchasePrice: '45.50', stockValue: '91.00' });
    expect((await owner.get(`/materials/${priced.id}`)).body.purchasePrice).toBe('50.00');
    // İkinci giriş artık dolu fiyatı değiştirmez.
    await stockIn(central, [{ materialId: empty.id, quantity: 1, unitCost: 60 }]);
    expect((await owner.get(`/materials/${empty.id}`)).body.purchasePrice).toBe('45.50');
    const audit = await owner.get(`/audit-logs?entityType=material&entityId=${empty.id}`);
    expect(audit.body.items.filter((i: { action: string }) => i.action === 'material.purchase_price_from_stock_in')).toHaveLength(1);
  });

  it('iptal ters hareket yazar; ikinci kez iptal edilemez; iptal hareketi iptal edilemez', async () => {
    const central = await centralId();
    const a = await material();
    const inn = await stockIn(central, [{ materialId: a.id, quantity: 4 }]);
    const out = await owner.post('/stock/movements', { type: 'OUT', sourceDepotId: central, reason: 'İade', lines: [{ materialId: a.id, quantity: 3 }] });

    // Girişin iptali eksiye düşürür (1 − 4): eksi stok kapalıyken reddedilir.
    expect((await owner.post(`/stock/movements/${inn.body.id}/reverse`, { reason: 'Yanlış giriş' })).body.code).toBe('INSUFFICIENT_STOCK');
    expect((await owner.post(`/stock/movements/${out.body.id}/reverse`, { reason: '' })).body.fields.reason).toBe('errors.reason_required');

    const rev = await owner.post(`/stock/movements/${out.body.id}/reverse`, { reason: 'Yanlış çıkış' });
    expect(rev.status).toBe(201);
    expect(rev.body).toMatchObject({ type: 'REVERSAL', reversalOfId: out.body.id, reason: 'Yanlış çıkış' });
    expect(rev.body.lines[0].quantity).toBe(3);
    expect(await balance(a.id, central)).toBe(4);
    expect((await owner.get(`/stock/movements/${out.body.id}`)).body.reversedById).toBe(rev.body.id);

    expect((await owner.post(`/stock/movements/${out.body.id}/reverse`, { reason: 'Tekrar' })).body.code).toBe('MOVEMENT_ALREADY_REVERSED');
    expect((await owner.post(`/stock/movements/${rev.body.id}/reverse`, { reason: 'Tekrar' })).body.code).toBe('MOVEMENT_NOT_REVERSIBLE');
    expect(await balance(a.id, central)).toBe(4);
    expect((await owner.get('/audit-logs?limit=100')).body.items.map((i: { action: string }) => i.action)).toContain('stock.reverse');
    expect(await ledgerMismatches()).toBe(0);
  });

  it('sayım yalnızca farkları yazar; fark yoksa hareket açılmaz', async () => {
    const central = await centralId();
    const a = await material({ name: 'A' });
    const b = await material({ name: 'B' });
    const c = await material({ name: 'C' });
    await stockIn(central, [
      { materialId: a.id, quantity: 10 },
      { materialId: b.id, quantity: 5 },
    ]);
    const cnt = await owner.post('/stock/counts', {
      depotId: central,
      lines: [
        { materialId: a.id, countedQuantity: 8 },
        { materialId: b.id, countedQuantity: 5 },
        { materialId: c.id, countedQuantity: 2.25 },
      ],
    });
    expect(cnt.status).toBe(201);
    expect(cnt.body).toMatchObject({ counted: 3, differences: 2 });
    expect(cnt.body.movement.type).toBe('COUNT');
    const lines = cnt.body.movement.lines as { material: { id: string }; quantity: number; expectedQuantity: number; countedQuantity: number }[];
    expect(lines.find((l) => l.material.id === a.id)).toMatchObject({ quantity: -2, expectedQuantity: 10, countedQuantity: 8 });
    expect(lines.find((l) => l.material.id === c.id)).toMatchObject({ quantity: 2.25, expectedQuantity: 0, countedQuantity: 2.25 });
    expect(await balance(a.id, central)).toBe(8);
    expect(await balance(c.id, central)).toBe(2.25);

    const same = await owner.post('/stock/counts', { depotId: central, lines: [{ materialId: a.id, countedQuantity: 8 }] });
    expect(same.body).toMatchObject({ differences: 0, movement: null });
    expect((await owner.get('/audit-logs?limit=100')).body.items.map((i: { action: string }) => i.action)).toContain('stock.count');
    expect(await ledgerMismatches()).toBe(0);
  });
});

describe('Saha bağlantısı', () => {
  it('bakım tamamlanınca seçilen parça teknisyenin araç deposundan düşer; tekrar gönderim çift düşmez; eksiye düşünce bildirim', async () => {
    const { tech, vehicleId } = await techWithVehicle();
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const a = await material({ name: 'Kapı kontağı' });
    const b = await material({ name: 'Halat', unit: 'METER' });
    const archived = await material({ name: 'Eski parça' });
    await owner.post(`/materials/${archived.id}/archive`);
    await stockIn(vehicleId, [{ materialId: a.id, quantity: 1 }]);
    const elevator = await elevatorFor(tech.id);

    // Parça seçici: araçtakiler önce (miktarıyla), sonra katalog; fiyat yok.
    const picker = await tech.client.get('/stock/parts');
    expect(picker.status).toBe(200);
    expect(picker.body.depot.id).toBe(vehicleId);
    expect(picker.body.items[0]).toMatchObject({ id: a.id, inMyStock: true, myQuantity: 1 });
    expect(picker.body.items.map((i: { id: string }) => i.id)).toEqual([a.id, b.id]);
    expect(picker.body.items[0].purchasePrice).toBeUndefined();
    expect((await tech.client.get('/stock/parts?q=halat')).body.items.map((i: { id: string }) => i.id)).toEqual([b.id]);

    await tech.client.get('/maintenance/mine');
    const start = await tech.client.post('/maintenance/start', { code: elevator.code, method: 'QR', location: HERE });
    expect(start.status).toBe(201);
    const parts = [
      { materialId: a.id, name: 'Kapı kontağı', quantity: 2 },
      { materialId: b.id, name: 'Halat', quantity: 1.5, unit: 'PIECE' },
      { materialId: archived.id, name: 'Eski parça', quantity: 1 },
      { name: 'Kayıtsız vida', quantity: 4, unit: 'PIECE' },
    ];
    const done = await completeMaintenance(tech.client, start.body.id, { parts });
    expect(done.status).toBe(201);

    // Stok yetmese de form kaydedildi; araçtan düştü ve eksiye indi.
    expect(await balance(a.id, vehicleId)).toBe(-1);
    expect(await balance(b.id, vehicleId)).toBe(-1.5);
    const usage = (await owner.get(`/stock/movements?type=USAGE`)).body.items;
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ sourceDepot: { id: vehicleId }, ref: { type: 'MAINTENANCE', id: start.body.id, number: done.body.number } });
    expect(usage[0].lines).toHaveLength(2);

    // Kayıttaki liste formun anlık görüntüsü: arşivdeki malzeme elle yazılmış sayılır; birim malzemeden gelir.
    const m = await owner.get(`/maintenance/${start.body.id}`);
    expect(m.body.parts).toEqual([
      { materialId: a.id, name: 'Kapı kontağı', quantity: 2, unit: 'PIECE' },
      { materialId: b.id, name: 'Halat', quantity: 1.5, unit: 'METER' },
      { materialId: null, name: 'Eski parça', quantity: 1, unit: null },
      { materialId: null, name: 'Kayıtsız vida', quantity: 4, unit: 'PIECE' },
    ]);
    expect((await owner.get(`/maintenance/${start.body.id}/pdf`)).status).toBe(200);

    // Tekrar gönderim (çevrimdışı kuyruk) ikinci kez düşmez.
    const again = await completeMaintenance(tech.client, start.body.id, { parts });
    expect(again.status).toBe(409);
    expect(await balance(a.id, vehicleId)).toBe(-1);

    // Eksiye düşme: stok yöneticisine (yetkili) bildirim; stok.manage olmayan ofis personeline gitmez.
    const notes = (await owner.get('/notifications')).body.items.filter((n: { type: string }) => n.type === 'stock.negative');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ title: 'notifications.stock.negative', data: { depot: '16 ABC 123 Araç', count: 2 } });
    expect((await office.client.get('/notifications')).body.items.filter((n: { type: string }) => n.type === 'stock.negative')).toHaveLength(0);

    // Araç stoğu eksi görünür; teknisyen kendi stoğunu görür.
    const my = await tech.client.get('/stock/my');
    expect(my.status).toBe(200);
    expect(my.body.depot.id).toBe(vehicleId);
    expect(my.body.items.find((i: { material: { id: string } }) => i.material.id === a.id).quantity).toBe(-1);
    expect((await owner.get(`/depots/${vehicleId}`)).body.negativeCount).toBe(2);
    expect(await ledgerMismatches()).toBe(0);
  });

  it('parça seçici sırası: araçta miktarı olanlar, sonra "bakım listesinde göster" işaretliler, sonra kalan katalog', async () => {
    const { tech, vehicleId } = await techWithVehicle();
    const zOwn = await material({ name: 'Zincir' });
    const aOwn = await material({ name: 'Ayar vidası', showInField: true });
    const empty = await material({ name: 'Boşalan parça' });
    const fieldB = await material({ name: 'Buton', showInField: true });
    const fieldK = await material({ name: 'Kabin lambası', showInField: true });
    const restA = await material({ name: 'Ağırlık' });
    const restY = await material({ name: 'Yağ' });
    await stockIn(vehicleId, [
      { materialId: zOwn.id, quantity: 2 },
      { materialId: aOwn.id, quantity: 1 },
      { materialId: empty.id, quantity: 1 },
    ]);
    // Araçta sıfıra inen malzeme "araçtakiler" grubunda değildir.
    await owner.post('/stock/movements', { type: 'OUT', sourceDepotId: vehicleId, reason: 'Hurdaya ayrıldı', lines: [{ materialId: empty.id, quantity: 1 }] });

    const picker = await tech.client.get('/stock/parts');
    expect(picker.status).toBe(200);
    const items = picker.body.items as { id: string; inMyStock: boolean; showInField: boolean; myQuantity: number | null }[];
    expect(items.map((i) => i.id)).toEqual([aOwn.id, zOwn.id, fieldB.id, fieldK.id, restA.id, empty.id, restY.id]);
    expect(items.map((i) => i.showInField)).toEqual([true, false, true, true, false, false, false]);
    expect(items.find((i) => i.id === empty.id)).toMatchObject({ inMyStock: false, myQuantity: 0 });

    // Sınır: ilk iki grup sığarsa katalogdan önce işaretliler gelir.
    expect((await tech.client.get('/stock/parts?limit=3')).body.items.map((i: { id: string }) => i.id)).toEqual([aOwn.id, zOwn.id, fieldB.id]);
    // Aramada da aynı sıra.
    expect((await tech.client.get('/stock/parts?q=i')).body.items.map((i: { id: string }) => i.id).slice(0, 2)).toEqual([aOwn.id, zOwn.id]);

    // Aracı olmayan kişide işaretliler en başta.
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    expect((await office.client.get('/stock/parts')).body.items.slice(0, 3).map((i: { id: string }) => i.id)).toEqual([aOwn.id, fieldB.id, fieldK.id]);
  });

  it('servis düzeyinde aynı kayıt için kullanım ikinci kez yazılmaz', async () => {
    const { StockService } = await import('../src/stock/stock.service.js');
    const { PrismaService } = await import('../src/db/prisma.service.js');
    const { tech, vehicleId } = await techWithVehicle();
    const a = await material();
    await stockIn(vehicleId, [{ materialId: a.id, quantity: 5 }]);
    const svc = app.get(StockService);
    const prisma = app.get(PrismaService);
    const auth = { userId: tech.id, tenantId, sessionId: '', permissions: new Set<string>(), isOwner: false, mustChangePassword: false, twoFactorSetupRequired: false };
    const refId = '01900000-0000-7000-8000-000000000001';
    const part = [{ materialId: a.id, name: 'Kontak', quantity: 2, unit: null }];
    await prisma.tx(tenantId, (tx) => svc.recordUsage(tx, auth, { type: 'FAULT', id: refId }, part, ''));
    await prisma.tx(tenantId, (tx) => svc.recordUsage(tx, auth, { type: 'FAULT', id: refId }, part, ''));
    expect(await balance(a.id, vehicleId)).toBe(3);
  });

  it('arıza kapatılınca parça düşer; aracı olmayan teknisyende varsayılan merkez depodan', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 333 33 33');
    const central = await centralId();
    const a = await material({ name: 'Fren balatası' });
    await stockIn(central, [{ materialId: a.id, quantity: 3 }]);
    const elevator = await elevatorFor(tech.id);
    const f = await owner.post('/faults', { elevatorId: elevator.id, description: 'Fren sesi', assigneeId: tech.id });
    expect(f.status).toBe(201);
    const arrive = await tech.client.post('/faults/arrive', { code: elevator.code, method: 'QR', location: HERE, faultId: f.body.id });
    expect(arrive.status).toBe(201);
    const done = await completeFault(tech.client, f.body.id, { parts: [{ materialId: a.id, name: 'Fren balatası', quantity: 1 }] });
    expect(done.status).toBe(201);
    expect(await balance(a.id, central)).toBe(2);
    const usage = (await owner.get('/stock/movements?type=USAGE')).body.items;
    expect(usage[0]).toMatchObject({ sourceDepot: { id: central }, ref: { type: 'FAULT', id: f.body.id, number: f.body.number } });
    // Teknisyenin aracı yok: /stock/my boş döner.
    expect((await tech.client.get('/stock/my')).body).toEqual({ depot: null, items: [], restockRequest: null });
    expect((await owner.get(`/faults/${f.body.id}/pdf`)).status).toBe(200);
  });
});

describe('Stok yetkileri ve firma izolasyonu', () => {
  it('ofis: okur, hareket ve sayım yapar; malzeme/depo yönetemez; alış fiyatını görmez', async () => {
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const central = await centralId();
    const a = await material({ purchasePrice: 50, salePrice: 80 });
    await stockIn(central, [{ materialId: a.id, quantity: 2, unitCost: 45 }]);

    expect((await office.client.post('/materials', { name: 'Yeni' })).status).toBe(403);
    expect((await office.client.patch(`/materials/${a.id}`, { name: 'Değişti', version: 1 })).status).toBe(403);
    expect((await office.client.post(`/materials/${a.id}/archive`)).status).toBe(403);
    expect((await office.client.post('/depots', { type: 'CENTRAL', name: 'Ofis deposu' })).status).toBe(403);
    expect((await office.client.post(`/depots/${central}/archive`)).status).toBe(403);
    expect((await office.client.get('/materials/import/template')).status).toBe(403);
    expect((await office.client.put('/settings/stock', { allowNegative: true })).status).toBe(403);

    const list = await office.client.get('/materials');
    expect(list.status).toBe(200);
    expect(list.body.items[0]).toMatchObject({ id: a.id, salePrice: '80.00', totalQuantity: 2 });
    expect(list.body.items[0]).not.toHaveProperty('purchasePrice');
    expect(list.body.items[0]).not.toHaveProperty('stockValue');
    const detail = await office.client.get(`/materials/${a.id}`);
    expect(detail.body).not.toHaveProperty('purchasePrice');
    expect(detail.body.balances[0]).not.toHaveProperty('value');
    const depots = await office.client.get('/depots');
    expect(depots.body[0]).not.toHaveProperty('stockValue');
    expect((await office.client.get(`/depots/${central}`)).body.items[0]).not.toHaveProperty('value');
    const mv = await office.client.get('/stock/movements');
    expect(mv.body.items[0].lines[0]).not.toHaveProperty('unitCost');
    expect(JSON.stringify(mv.body)).not.toContain('45.00');

    // Ofis hareket ve sayım yapabilir; alış fiyatı gönderse de yazılmaz.
    const inn = await office.client.post('/stock/movements', { type: 'IN', targetDepotId: central, lines: [{ materialId: a.id, quantity: 1, unitCost: 999 }] });
    expect(inn.status).toBe(201);
    expect((await owner.get(`/stock/movements/${inn.body.id}`)).body.lines[0].unitCost).toBeNull();
    expect((await office.client.post('/stock/counts', { depotId: central, lines: [{ materialId: a.id, countedQuantity: 3 }] })).status).toBe(201);

    // Yetkili maliyeti görür.
    expect((await owner.get(`/materials/${a.id}`)).body).toMatchObject({ purchasePrice: '50.00', stockValue: '150.00' });
  });

  it('teklif maliyetini gören (stok maliyeti yok): malzeme listesinde alış fiyatı var, stok değeri yok', async () => {
    const a = await material({ name: 'Teklifçi malzemesi', purchasePrice: 50, salePrice: 80 });
    await stockIn(await centralId(), [{ materialId: a.id, quantity: 2 }]);
    const role = await owner.post('/roles', { name: 'Teklif maliyetçisi', side: 'COMPANY', permissions: ['stock.read', 'quote.read', 'quote.create', 'quote.view_cost'] });
    expect(role.status).toBe(201);
    const seller = await createStaff(app, owner, 'Teklif maliyetçisi', '0533 777 77 70');
    const item = (await seller.client.get('/materials?q=Teklifçi')).body.items[0];
    expect(item).toMatchObject({ id: a.id, purchasePrice: '50.00' });
    expect(item).not.toHaveProperty('stockValue');
    const detail = (await seller.client.get(`/materials/${a.id}`)).body;
    expect(detail).not.toHaveProperty('stockValue');
    expect(detail.balances[0]).not.toHaveProperty('value');
  });

  it('teknisyen: katalog ve depolar 403; yalnızca kendi aracı ve parça seçici', async () => {
    const { tech, vehicleId } = await techWithVehicle();
    const other = await techWithVehicle('0533 555 55 55');
    const central = await centralId();
    const a = await material({ purchasePrice: 50 });
    await stockIn(vehicleId, [{ materialId: a.id, quantity: 2 }]);
    await stockIn(other.vehicleId, [{ materialId: a.id, quantity: 7 }]);

    expect((await tech.client.get('/materials')).status).toBe(403);
    expect((await tech.client.get(`/materials/${a.id}`)).status).toBe(403);
    expect((await tech.client.get('/depots')).status).toBe(403);
    expect((await tech.client.get(`/depots/${other.vehicleId}`)).status).toBe(403);
    expect((await tech.client.get(`/depots/${central}`)).status).toBe(403);
    expect((await tech.client.get('/stock/movements')).status).toBe(403);
    expect((await tech.client.post('/stock/movements', { type: 'OUT', sourceDepotId: vehicleId, reason: 'Kendim', lines: [{ materialId: a.id, quantity: 1 }] })).status).toBe(403);
    expect((await tech.client.post('/stock/counts', { depotId: vehicleId, lines: [{ materialId: a.id, countedQuantity: 9 }] })).status).toBe(403);

    const my = await tech.client.get('/stock/my');
    expect(my.status).toBe(200);
    expect(my.body.depot.id).toBe(vehicleId);
    expect(my.body.items).toEqual([{ material: expect.objectContaining({ id: a.id }), quantity: 2, target: null, missing: null }]);
    expect(JSON.stringify(my.body)).not.toMatch(/purchasePrice|value/);
    const picker = await tech.client.get('/stock/parts');
    expect(picker.body.items[0]).toMatchObject({ id: a.id, myQuantity: 2 });

    // Stok ve saha izni olmayan personel stok uçlarına erişemez.
    const none = await owner.post('/roles', { name: 'Sadece cari', side: 'COMPANY', permissions: ['customer.read'] });
    const plain = await createStaff(app, owner, 'Sadece cari', '0533 666 66 66');
    expect(none.status).toBe(201);
    expect((await plain.client.get('/stock/my')).status).toBe(403);
    expect((await plain.client.get('/stock/parts')).status).toBe(403);
  });

  it('başka firmanın malzemesi ve deposu görünmez (404) ve harekette kullanılamaz', async () => {
    const a = await material();
    const central = await centralId();
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    const otherCentral = await centralId(other);
    expect(otherCentral).not.toBe(central);
    expect((await other.get(`/materials/${a.id}`)).status).toBe(404);
    expect((await other.get(`/depots/${central}`)).status).toBe(404);
    expect((await other.get('/materials')).body.items).toHaveLength(0);
    expect((await other.post(`/materials/${a.id}/archive`)).status).toBe(404);
    expect((await other.post('/stock/movements', { type: 'IN', targetDepotId: otherCentral, lines: [{ materialId: a.id, quantity: 1 }] })).body.code).toBe('MATERIAL_NOT_FOUND');
    expect((await other.post('/stock/movements', { type: 'IN', targetDepotId: central, lines: [{ materialId: a.id, quantity: 1 }] })).body.code).toBe('DEPOT_NOT_FOUND');
    // Kod sırası firmaya özel.
    expect((await other.post('/materials', { name: 'Başka' })).body.code).toBe('MZ-0001');
  });
});

describe('Malzeme Excel aktarımı', () => {
  it('şablon indirilir; doldurulan dosya önizlenir, hatalar gösterilir; kaydedilince açılış sayımı merkez depoya girer', async () => {
    const tpl = await owner.get('/materials/import/template').buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(tpl.status).toBe(200);
    expect(tpl.headers['content-type']).toContain('spreadsheetml');
    expect((tpl.body as Buffer).subarray(0, 2).toString()).toBe('PK');

    await material({ name: 'Var olan', code: 'K-1' });
    const head = [...MATERIAL_IMPORT_COLUMNS];
    const bad = buildXlsx('Malzemeler', [head, ['', 'Kontak', 'Elektrik', 'ton', '', '', '', '', '', '', ''], ['', '', 'Elektrik', '', '', '', '', '', '', '', '']]);
    const upload = (path: string, buf: Buffer) =>
      owner.agent.post(`/api/v1/materials/import/${path}`).set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' }).attach('file', buf, { filename: 'malzemeler.xlsx' });
    const badPreview = await upload('preview', bad);
    expect(badPreview.status).toBe(201);
    expect(badPreview.body.errors).toEqual([
      { row: 2, column: 'Birim', messageKey: 'errors.invalid_unit' },
      { row: 3, column: 'Ad', messageKey: 'errors.required' },
    ]);
    expect((await upload('commit', bad)).body.code).toBe('IMPORT_HAS_ERRORS');

    const good = buildXlsx('Malzemeler', [
      head,
      ['K-1', 'Var olan', '', '', '', '', '', '', '', '', ''],
      ['K-2', 'Kapı kontağı', 'Elektrik', 'adet', 'Schaefer', '869000', '120,50', '200', '20', '5', '12'],
      ['', 'Halat 8 mm', 'Mekanik', 'metre', '', '', '', '', '', '', '150,5'],
      ['', 'Buton', '', '', '', '', '', '', '', '', ''],
    ]);
    const preview = await upload('preview', good);
    expect(preview.body).toMatchObject({ total: 4, toCreate: 3, withOpening: 2, skipped: [{ row: 2, code: 'K-1' }], errors: [] });
    const commit = await upload('commit', good);
    expect(commit.status).toBe(201);
    expect(commit.body).toMatchObject({ created: 3, skipped: 1 });
    expect(commit.body.openingMovement).toMatch(/^SH-/);

    const list = (await owner.get('/materials?limit=10')).body.items as { code: string; name: string; unit: string; totalQuantity: number; purchasePrice: string | null }[];
    expect(list.map((m) => m.code).sort()).toEqual(['K-1', 'K-2', 'MZ-0001', 'MZ-0002']);
    expect(list.find((m) => m.code === 'K-2')).toMatchObject({ unit: 'PIECE', totalQuantity: 12, purchasePrice: '120.50' });
    expect(list.find((m) => m.name === 'Halat 8 mm')).toMatchObject({ unit: 'METER', totalQuantity: 150.5 });
    const opening = (await owner.get('/stock/movements?type=COUNT')).body.items[0];
    expect(opening).toMatchObject({ reason: 'Açılış (Excel)', targetDepot: { id: await centralId() } });

    // Aynı dosya tekrar: hepsi atlanır.
    expect((await upload('commit', good)).body).toMatchObject({ created: 0, skipped: 4 });
    expect((await owner.get('/audit-logs?limit=100')).body.items.map((i: { action: string }) => i.action)).toEqual(expect.arrayContaining(['material.import', 'stock.opening']));
  });

  it('isteğe bağlı Liftdesk sütunları: eski şablon da kabul edilir; muhasebe kodu, fiş adı, garanti, bakımda göster okunur ve denetlenir', async () => {
    const upload = (path: string, buf: Buffer) =>
      owner.agent.post(`/api/v1/materials/import/${path}`).set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' }).attach('file', buf, { filename: 'malzemeler.xlsx' });
    expect(MATERIAL_IMPORT_COLUMNS.slice(11, 15)).toEqual(['Muhasebe kodu', 'Fiş kısa adı', 'Garanti (yıl)', 'Bakım listesinde göster']);

    // Yeni sütunları olmayan (eski) dosya: hata yok, varsayılanlar.
    const old = buildXlsx('Malzemeler', [MATERIAL_IMPORT_COLUMNS.slice(0, 11), ['E-1', 'Eski şablon', '', '', '', '', '', '', '', '', '']]);
    expect((await upload('commit', old)).body).toMatchObject({ created: 1 });

    const head = [...MATERIAL_IMPORT_COLUMNS];
    const blank = ['', '', '', '', '', '', '', '', '', ''];
    const bad = buildXlsx('Malzemeler', [
      head,
      ['B-1', 'Uzun', ...blank.slice(0, 9), '', 'x'.repeat(31), '', ''],
      ['B-2', 'Garanti', ...blank.slice(0, 9), '', '', '25', ''],
      ['B-3', 'Kesirli', ...blank.slice(0, 9), '', '', '1,5', ''],
      ['B-4', 'İşaret', ...blank.slice(0, 9), '', '', '', 'belki'],
    ]);
    expect((await upload('preview', bad)).body.errors).toEqual([
      { row: 2, column: 'Fiş kısa adı', messageKey: 'errors.too_long' },
      { row: 3, column: 'Garanti (yıl)', messageKey: 'errors.invalid_number' },
      { row: 4, column: 'Garanti (yıl)', messageKey: 'errors.invalid_number' },
      { row: 5, column: 'Bakım listesinde göster', messageKey: 'errors.invalid' },
    ]);

    const good = buildXlsx('Malzemeler', [
      head,
      ['L-1', 'Kapı kontağı', ...blank.slice(0, 9), 'PRS-77', 'Kapı kont.', '2', 'Evet', 'TEST Asansör Parça Ltd', 'A3-2', '10'],
      ['L-2', 'Halat', ...blank.slice(0, 9), '', '', '', 'hayır'],
    ]);
    expect((await upload('commit', good)).body).toMatchObject({ created: 2 });
    const list = (await owner.get('/materials?limit=10')).body.items as { code: string }[];
    expect(list.find((m) => m.code === 'L-1')).toMatchObject({ accountingCode: 'PRS-77', receiptName: 'Kapı kont.', warrantyYears: 2, showInField: true, defaultSupplier: 'TEST Asansör Parça Ltd', shelfLocation: 'A3-2', reorderQuantity: 10 });
    expect(list.find((m) => m.code === 'L-2')).toMatchObject({ accountingCode: null, receiptName: null, warrantyYears: null, showInField: false });
    expect(list.find((m) => m.code === 'E-1')).toMatchObject({ showInField: false, warrantyYears: null });
  });
});

describe('Kritik stok ve sipariş listesi (19.12 kullanıcı denemesi)', () => {
  it('kritik altı listede eksik miktar ve son giriş (tedarikçi); son alış fiyatı yalnız maliyet yetkisiyle', async () => {
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const central = await centralId();
    const a = await material({ name: 'Fotosel bariyer', criticalLevel: 10 });
    const b = await material({ name: 'Halat', criticalLevel: 2 });
    await stockIn(central, [{ materialId: a.id, quantity: 3, unitCost: 100 }, { materialId: b.id, quantity: 5 }]);
    // Son giriş iptal edilmiş: tedarikçisi "son giriş" sayılmaz.
    const later = await owner.post('/stock/movements', { type: 'IN', targetDepotId: central, supplier: 'İptal Edilen Ltd', lines: [{ materialId: a.id, quantity: 1, unitCost: 999 }] });
    expect((await owner.post(`/stock/movements/${later.body.id}/reverse`, { reason: 'Yanlış giriş' })).status).toBe(201);

    const res = await owner.get('/materials?belowCritical=true');
    expect(res.body.items.map((m: { id: string }) => m.id)).toEqual([a.id]);
    expect(res.body.items[0]).toMatchObject({ shortage: 7, belowCritical: true, lastPurchase: { supplier: 'Tedarikçi A', unitCost: '100.00' } });
    expect((await owner.get(`/materials?q=Halat`)).body.items[0]).toMatchObject({ shortage: null, lastPurchase: { supplier: 'Tedarikçi A' } });

    const asOffice = (await office.client.get('/materials?belowCritical=true')).body.items[0];
    expect(asOffice).toMatchObject({ shortage: 7, lastPurchase: { supplier: 'Tedarikçi A' } });
    expect(asOffice.lastPurchase).not.toHaveProperty('unitCost');
  });

  it('satın alma bilgileri: varsayılan tedarikçi, raf yeri; sipariş önerisi en az sipariş miktarından az olmaz', async () => {
    const central = await centralId();
    const a = await material({ name: 'Halat', unit: 'METER', criticalLevel: 50, defaultSupplier: 'TEST Halat A.Ş.', shelfLocation: 'B1', reorderQuantity: '100' });
    const b = await material({ name: 'Buton', criticalLevel: 10, reorderQuantity: 2 });
    await stockIn(central, [{ materialId: a.id, quantity: 30 }, { materialId: b.id, quantity: 4 }]);
    const items = (await owner.get('/materials?belowCritical=true')).body.items as { id: string }[];
    expect(items.find((m) => m.id === a.id)).toMatchObject({ shortage: 20, orderQuantity: 100, defaultSupplier: 'TEST Halat A.Ş.', shelfLocation: 'B1', reorderQuantity: 100 });
    // Eksik (6) en az sipariş miktarından (2) büyük: eksik kadar önerilir.
    expect(items.find((m) => m.id === b.id)).toMatchObject({ shortage: 6, orderQuantity: 6 });
    // Kartta da aynı öneri; kritik altında değilse öneri yok.
    expect((await owner.get(`/materials/${a.id}`)).body).toMatchObject({ shortage: 20, orderQuantity: 100 });
    await stockIn(central, [{ materialId: a.id, quantity: 40 }]);
    expect((await owner.get(`/materials/${a.id}`)).body).toMatchObject({ orderQuantity: null, shortage: null });
    // Düzenle: alanlar boşaltılabilir; denetim kaydına girer.
    const cur = (await owner.get(`/materials/${a.id}`)).body;
    const upd = await owner.patch(`/materials/${a.id}`, { defaultSupplier: '', shelfLocation: 'B2', reorderQuantity: '', version: cur.version });
    expect(upd.status).toBe(200);
    expect(upd.body).toMatchObject({ defaultSupplier: null, shelfLocation: 'B2', reorderQuantity: null });
    expect((await owner.patch(`/materials/${a.id}`, { reorderQuantity: -1, version: upd.body.version })).status).toBe(422);
  });

  it('tedarikçi önerileri: girişlerden ve malzeme kartlarından, tek ad (büyük-küçük harf), iptal edilen giriş sayılmaz; teknisyen göremez', async () => {
    const central = await centralId();
    const a = await material({ name: 'Kontak', defaultSupplier: 'Kart Tedarik' });
    await stockIn(central, [{ materialId: a.id, quantity: 1 }]); // "Tedarikçi A"
    await owner.post('/stock/movements', { type: 'IN', targetDepotId: central, supplier: 'TEDARİKÇİ A', lines: [{ materialId: a.id, quantity: 1 }] });
    const wrong = await owner.post('/stock/movements', { type: 'IN', targetDepotId: central, supplier: 'Yanlış Firma', lines: [{ materialId: a.id, quantity: 1 }] });
    expect((await owner.post(`/stock/movements/${wrong.body.id}/reverse`, { reason: 'Yanlış giriş' })).status).toBe(201);
    const res = await owner.get('/materials/suppliers');
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(2);
    expect(res.body).toContain('Kart Tedarik');
    expect(res.body.some((n: string) => n.toLocaleLowerCase('tr') === 'tedarikçi a')).toBe(true);
    expect(res.body).not.toContain('Yanlış Firma');
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 777 77 77');
    expect((await tech.client.get('/materials/suppliers')).status).toBe(403);
  });

  it('kritik seviyenin altına inince stok sorumlusuna tek bildirim; transfer ve zaten kritik altındaki düşüş yeni bildirim açmaz; ofis almaz', async () => {
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const central = await centralId();
    const a = await material({ name: 'Fotosel', criticalLevel: 5 });
    await stockIn(central, [{ materialId: a.id, quantity: 8 }]);
    const notes = async (c: Client = owner) =>
      (await c.get('/notifications')).body.items.filter((n: { type: string }) => n.type === 'stock.below_critical');
    const out = (n: number) => owner.post('/stock/movements', { type: 'OUT', sourceDepotId: central, reason: 'Fire', lines: [{ materialId: a.id, quantity: n }] });

    expect((await out(3)).status).toBe(201); // 8 → 5: kritik seviyede, altında değil
    expect(await notes()).toHaveLength(0);
    expect((await out(1)).status).toBe(201); // 5 → 4: altına indi
    const first = await notes();
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ title: 'notifications.stock.below_critical', data: { material: 'Fotosel', count: 1, url: '/stock/materials?belowCritical=true', items: [{ quantity: 4, criticalLevel: 5 }] } });
    expect((await out(1)).status).toBe(201); // 4 → 3: zaten altında
    expect(await notes()).toHaveLength(1);

    // Zaten kritik altındayken araca transfer yeni bildirim açmaz.
    const { vehicleId } = await techWithVehicle();
    expect((await owner.post('/stock/movements', { type: 'TRANSFER', sourceDepotId: central, targetDepotId: vehicleId, lines: [{ materialId: a.id, quantity: 1 }] })).status).toBe(201);
    expect(await notes()).toHaveLength(1);
    expect(await notes(office.client)).toHaveLength(0);
  });

  it('kritik seviye yalnız depolardaki stokla karşılaştırılır: araca transfer merkezi sınırın altına indirirse uyarı ve bildirim', async () => {
    const central = await centralId();
    const a = await material({ name: 'Akü', criticalLevel: 5 });
    await stockIn(central, [{ materialId: a.id, quantity: 6 }]);
    const { vehicleId } = await techWithVehicle();
    expect((await owner.post('/stock/movements', { type: 'TRANSFER', sourceDepotId: central, targetDepotId: vehicleId, lines: [{ materialId: a.id, quantity: 2 }] })).status).toBe(201);
    const got = (await owner.get(`/materials/${a.id}`)).body;
    expect(got).toMatchObject({ totalQuantity: 6, centralQuantity: 4, belowCritical: true, shortage: 1 });
    expect((await owner.get('/materials?belowCritical=true')).body.items.map((m: { id: string }) => m.id)).toEqual([a.id]);
    const n = (await owner.get('/notifications')).body.items.filter((x: { type: string }) => x.type === 'stock.below_critical');
    expect(n).toHaveLength(1);
    expect(n[0].data.items[0]).toMatchObject({ quantity: 4, criticalLevel: 5 });
    // Araçtan merkeze iade sınırı yeniden sağlar; uyarı kalkar.
    expect((await owner.post('/stock/movements', { type: 'TRANSFER', sourceDepotId: vehicleId, targetDepotId: central, lines: [{ materialId: a.id, quantity: 1 }] })).status).toBe(201);
    expect((await owner.get(`/materials/${a.id}`)).body).toMatchObject({ centralQuantity: 5, belowCritical: false, shortage: null });
  });

  it('hareket fişi PDF: transferde sevk fişi; stok okuma yetkisi olmayan teknisyen alamaz', async () => {
    const central = await centralId();
    const a = await material({ purchasePrice: 50 });
    await stockIn(central, [{ materialId: a.id, quantity: 5, unitCost: 45 }]);
    const { tech, vehicleId } = await techWithVehicle();
    const tr = await owner.post('/stock/movements', { type: 'TRANSFER', sourceDepotId: central, targetDepotId: vehicleId, lines: [{ materialId: a.id, quantity: 2 }] });
    const pdf = await owner.agent
      .get(`/api/v1/stock/movements/${tr.body.id}/pdf`)
      .set({ 'x-tenant': owner.tenant, 'x-requested-with': 'artlift' })
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (x: Buffer) => chunks.push(x));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect(pdf.headers['content-disposition']).toContain(`${tr.body.number}.pdf`);
    // Evrak boyutu: sevk fişi A5 dikey.
    expect(paperOf(pdf.body as Buffer)).toBe('A5');
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    expect((await tech.client.get(`/stock/movements/${tr.body.id}/pdf`)).status).toBe(403);
  });

  it('arama Türkçe ünsüz yumuşamasını tanır: "kontak" → "Kapı kontağı", "kilit" → "Kapı kilidi"', async () => {
    const a = await material({ name: 'Kapı kontağı' });
    const b = await material({ name: 'Kapı kilidi' });
    expect((await owner.get('/materials?q=kontak')).body.items.map((m: { id: string }) => m.id)).toEqual([a.id]);
    expect((await owner.get('/materials?q=kilit')).body.items.map((m: { id: string }) => m.id)).toEqual([b.id]);
    expect((await owner.get('/stock/parts?q=kontak')).body.items.map((m: { id: string }) => m.id)).toContain(a.id);
  });
});

describe('Araç donanım listesi (19.12 kullanıcı denemesi)', () => {
  it('araçta bulunması gereken miktarlar: eksik hesabı, liste tamdır, stok değişmez, denetim kaydı', async () => {
    const { vehicleId } = await techWithVehicle();
    const a = await material({ name: 'Kapı kontağı' });
    const b = await material({ name: 'Halat klipsi' });
    const c = await material({ name: 'Buton' });
    await stockIn(vehicleId, [{ materialId: a.id, quantity: 1 }, { materialId: c.id, quantity: 4 }]);

    let d = (await owner.get(`/depots/${vehicleId}`)).body;
    const set = await owner.put(`/depots/${vehicleId}/targets`, { version: d.version, items: [{ materialId: a.id, target: 3 }, { materialId: b.id, target: 2 }] });
    expect(set.status).toBe(200);
    expect(set.body.missingCount).toBe(2);
    const byId = (items: { material: { id: string } }[], id: string) => items.find((i) => i.material.id === id);
    expect(byId(set.body.items, a.id)).toMatchObject({ quantity: 1, target: 3, missing: 2 });
    // Araçta hiç olmayan malzeme de listede görünür (miktar 0).
    expect(byId(set.body.items, b.id)).toMatchObject({ quantity: 0, target: 2, missing: 2 });
    expect(byId(set.body.items, c.id)).toMatchObject({ quantity: 4, target: null, missing: null });
    expect(await balance(b.id, vehicleId)).toBe(0);
    expect(await ledgerMismatches()).toBe(0);
    // Depo listesinde eksik sayısı; sayılan kalem yalnız miktarı olanlar.
    const listed = (await owner.get('/depots')).body.find((x: { id: string }) => x.id === vehicleId);
    expect(listed).toMatchObject({ missingCount: 2, itemCount: 2 });

    // Eski sürümle kaydetme reddedilir.
    expect((await owner.put(`/depots/${vehicleId}/targets`, { version: d.version, items: [] })).status).toBe(409);

    // Liste tamdır: gönderilmeyen malzemenin hedefi kalkar.
    d = set.body;
    const again = await owner.put(`/depots/${vehicleId}/targets`, { version: d.version, items: [{ materialId: a.id, target: 1 }] });
    expect(again.status).toBe(200);
    expect(again.body.missingCount).toBe(0);
    expect(byId(again.body.items, a.id)).toMatchObject({ target: 1, missing: 0 });
    expect(byId(again.body.items, b.id)).toBeUndefined();

    // Aynı malzeme iki kez gönderilemez.
    const dup = await owner.put(`/depots/${vehicleId}/targets`, { version: again.body.version, items: [{ materialId: a.id, target: 1 }, { materialId: a.id, target: 2 }] });
    expect(dup.body.fields['items.1.materialId']).toBe('errors.duplicate_item');

    const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
    await db.connect();
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'depot.targets' AND entity_id = $1`, [vehicleId]);
    await db.end();
    expect(audit.rows[0].n).toBe(2);
  });

  it('merkez depoda hedef yok; teknisyen kendi aracında eksikleri görür ama listeyi değiştiremez; ofis de değiştiremez; başka firma 404', async () => {
    const { tech, vehicleId } = await techWithVehicle();
    const central = await centralId();
    const a = await material();
    const cd = (await owner.get(`/depots/${central}`)).body;
    expect((await owner.put(`/depots/${central}/targets`, { version: cd.version, items: [{ materialId: a.id, target: 1 }] })).body.code).toBe('DEPOT_TARGETS_VEHICLE_ONLY');

    const vd = (await owner.get(`/depots/${vehicleId}`)).body;
    const body = { version: vd.version, items: [{ materialId: a.id, target: 5 }] };
    expect((await tech.client.put(`/depots/${vehicleId}/targets`, body)).status).toBe(403);
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    expect((await office.client.put(`/depots/${vehicleId}/targets`, body)).status).toBe(403);
    expect((await owner.put(`/depots/${vehicleId}/targets`, body)).status).toBe(200);

    const my = await tech.client.get('/stock/my');
    expect(my.body.items).toEqual([{ material: expect.objectContaining({ id: a.id }), quantity: 0, target: 5, missing: 5 }]);

    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.put(`/depots/${vehicleId}/targets`, { version: 2, items: [] })).status).toBe(404);
  });

  it('teknisyen eksikleri ofisten ister: stok sorumlusuna bildirim (araç sayfası bağlantısı), ofis almaz; 30 dk içinde tekrar edilemez; eksik yoksa/araç yoksa istenemez', async () => {
    const { tech, vehicleId } = await techWithVehicle();
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const a = await material({ name: 'Kapı kontağı' });
    const req = (body: object = {}) => tech.client.post('/stock/my/restock-request', body);

    expect((await req()).body.code).toBe('RESTOCK_NOTHING_MISSING');
    const vd = (await owner.get(`/depots/${vehicleId}`)).body;
    await owner.put(`/depots/${vehicleId}/targets`, { version: vd.version, items: [{ materialId: a.id, target: 2 }] });

    const ok = await req({ note: 'Yarın sabah depoya uğrarım' });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ count: 1 });
    const notes = async (c: Client) => (await c.get('/notifications')).body.items.filter((n: { type: string }) => n.type === 'stock.restock_requested');
    const got = await notes(owner);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ data: { count: 1, note: 'Yarın sabah depoya uğrarım', url: `/stock/depots/${vehicleId}`, items: [{ materialId: a.id, missing: 2 }] } });
    expect(await notes(office.client)).toHaveLength(0);
    expect(await notes(tech.client)).toHaveLength(0);

    expect((await req()).body.code).toBe('RESTOCK_ALREADY_REQUESTED');

    // Aracı olmayan personel ve stok izni olmayan kişi.
    expect((await office.client.post('/stock/my/restock-request', {})).body.code).toBe('RESTOCK_NO_VEHICLE');
    await owner.post('/roles', { name: 'Sadece cari', side: 'COMPANY', permissions: ['customer.read'] });
    const plain = await createStaff(app, owner, 'Sadece cari', '0533 666 66 66');
    expect((await plain.client.post('/stock/my/restock-request', {})).status).toBe(403);
  });

  it('malzeme listesi sıralanır: ad, kod, toplam miktar (artan/azalan); miktar sıralamasında sayfalar kaymaz', async () => {
    const central = await centralId();
    const a = await material({ name: 'Buton', code: 'MZ-0300' });
    const b = await material({ name: 'Aks', code: 'MZ-0100' });
    const c = await material({ name: 'Conta', code: 'MZ-0200' });
    await stockIn(central, [{ materialId: a.id, quantity: 5 }, { materialId: b.id, quantity: 9 }, { materialId: c.id, quantity: 1 }]);
    const names = async (sort: string, extra = '') => (await owner.get(`/materials?sort=${sort}${extra}`)).body.items.map((m: { name: string }) => m.name);
    expect(await names('name')).toEqual(['Aks', 'Buton', 'Conta']);
    expect(await names('-name')).toEqual(['Conta', 'Buton', 'Aks']);
    expect(await names('code')).toEqual(['Aks', 'Conta', 'Buton']);
    expect(await names('quantity')).toEqual(['Conta', 'Buton', 'Aks']);
    expect(await names('-quantity')).toEqual(['Aks', 'Buton', 'Conta']);
    const p1 = (await owner.get('/materials?sort=-quantity&limit=2')).body;
    expect(p1.items.map((m: { name: string }) => m.name)).toEqual(['Aks', 'Buton']);
    const p2 = (await owner.get(`/materials?sort=-quantity&limit=2&cursor=${p1.nextCursor}`)).body;
    expect(p2.items.map((m: { name: string }) => m.name)).toEqual(['Conta']);
    expect(p2.nextCursor).toBeNull();
    expect((await owner.get('/materials?sort=price')).status).toBe(422);
  });
});
