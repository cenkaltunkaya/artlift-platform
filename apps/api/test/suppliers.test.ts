import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';

/** Tedarikçi kartı (20.12.2026): kart serbest yazılmış adlarla eşleşir; ad değişince malzeme ve siparişler de değişir. */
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

async function central() {
  return ((await owner.get('/depots')).body as { id: string; isDefault: boolean }[]).find((d) => d.isDefault)!.id;
}

describe('tedarikçi kartı', () => {
  it('kartı olmayan adlar listelenir; kart açılınca sipariş, giriş ve malzemeler kartta toplanır', async () => {
    const depot = await central();
    const m = await owner.post('/materials', { name: 'TEST Kontak', unit: 'PIECE', defaultSupplier: 'Asel  Parça' });
    await owner.post('/stock/movements', { type: 'IN', targetDepotId: depot, supplier: 'asel parça', documentNo: 'F-9', lines: [{ materialId: m.body.id, quantity: 2 }] });
    const po = await owner.post('/stock/purchase-orders', { supplier: 'ASEL PARÇA', depotId: depot, lines: [{ materialId: m.body.id, quantity: 5 }] });
    expect(po.status).toBe(201);
    expect(po.body.supplierCard).toBeNull();

    let list = (await owner.get('/stock/suppliers')).body;
    expect(list.items).toHaveLength(0);
    expect(list.unlinked).toHaveLength(1);
    expect(list.unlinked[0]).toMatchObject({ openOrders: 1, materialCount: 1 });

    const created = await owner.post('/stock/suppliers', { name: 'Asel Parça', phone: '0224 555 11 22', email: 'satis@asel.test', taxNumber: '1234567890' });
    expect(created.status).toBe(201);
    expect(created.body.orders).toHaveLength(1);
    expect(created.body.movements).toHaveLength(1);
    expect(created.body.movements[0]).toMatchObject({ documentNo: 'F-9', lineCount: 1 });
    expect(created.body.materials.map((x: { id: string }) => x.id)).toEqual([m.body.id]);
    list = (await owner.get('/stock/suppliers')).body;
    expect(list.items).toHaveLength(1);
    expect(list.unlinked).toHaveLength(0);

    // Aynı firma ikinci kez açılamaz (büyük-küçük harf, boşluk farkı).
    expect((await owner.post('/stock/suppliers', { name: ' asel  PARÇA ' })).body.code).toBe('SUPPLIER_NAME_TAKEN');
    expect((await owner.post('/stock/suppliers', { name: 'X', email: 'yanlis' })).status).toBe(422);

    // Siparişte kart bilgisi görünür.
    const detail = await owner.get(`/stock/purchase-orders/${po.body.id}`);
    expect(detail.body.supplierCard).toMatchObject({ id: created.body.id, phone: '0224 555 11 22' });

    // Ad değişir: malzeme kartı ve sipariş yeni adı alır; giriş geçmiş kayıt olarak kalır.
    const renamed = await owner.patch(`/stock/suppliers/${created.body.id}`, { name: 'Asel Asansör Parça', version: created.body.version });
    expect(renamed.status).toBe(200);
    expect((await owner.get(`/materials/${m.body.id}`)).body.defaultSupplier).toBe('Asel Asansör Parça');
    expect((await owner.get(`/stock/purchase-orders/${po.body.id}`)).body.supplier).toBe('Asel Asansör Parça');
    expect(renamed.body.orders).toHaveLength(1);
    expect((await owner.patch(`/stock/suppliers/${created.body.id}`, { note: 'eski', version: created.body.version })).body.code).toBe('VERSION_CONFLICT');

    // Arşiv: listeden çıkar, arşivde görünür; stok girişinde öneri olarak gelmez.
    const arch = await owner.post(`/stock/suppliers/${created.body.id}/archive`, {});
    expect(arch.status).toBe(201);
    expect((await owner.get('/stock/suppliers')).body.items).toHaveLength(0);
    expect((await owner.get('/stock/suppliers?archived=true')).body.items).toHaveLength(1);
  });

  it('yetki: teknisyen göremez; ofis görür ama açamaz; Depo / Satın alma açar; başka firma göremez', async () => {
    const s = await owner.post('/stock/suppliers', { name: 'TEST Tedarik' });
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 333 33 33');
    expect((await tech.client.get('/stock/suppliers')).status).toBe(403);
    expect((await tech.client.get(`/stock/suppliers/${s.body.id}`)).status).toBe(403);
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    expect((await office.client.get(`/stock/suppliers/${s.body.id}`)).status).toBe(200);
    expect((await office.client.post('/stock/suppliers', { name: 'Ofis' })).status).toBe(403);
    expect((await office.client.patch(`/stock/suppliers/${s.body.id}`, { name: 'Ofis', version: 1 })).status).toBe(403);
    expect((await office.client.post(`/stock/suppliers/${s.body.id}/archive`, {})).status).toBe(403);
    const wh = await createStaff(app, owner, 'Depo / Satın alma', '0533 555 55 55');
    expect((await wh.client.post('/stock/suppliers', { name: 'Depo Tedarik' })).status).toBe(201);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get(`/stock/suppliers/${s.body.id}`)).status).toBe(404);
    expect((await other.get('/stock/suppliers')).body.items).toHaveLength(0);
  });
});

describe('Çözüm ortakları (24.12.2026)', () => {
  it('kart tür, ilçe, web, IBAN alır; bölüm bölüm kişiler eklenir, düzenlenir, arşivlenir; türe göre süzülür', async () => {
    const created = await owner.post('/stock/suppliers', { name: 'Ametal', kind: 'SUPPLIER', district: 'Nilüfer', website: 'ametal.com.tr', iban: 'tr33 0006 1005 1978 6457 8413 26' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ kind: 'SUPPLIER', district: 'Nilüfer', iban: 'TR330006100519786457841326', contacts: [] });
    expect((await owner.post('/stock/suppliers', { name: 'Bozuk', iban: 'TR12' })).status).toBe(422);
    const id = created.body.id as string;
    const c1 = await owner.post(`/stock/suppliers/${id}/contacts`, { name: 'Ayşe Muhasebe', department: 'ACCOUNTING', phone: '0532 000 00 01' });
    expect(c1.status).toBe(201);
    await owner.post(`/stock/suppliers/${id}/contacts`, { name: 'Mehmet Teknik', department: 'TECHNICAL', email: 'mehmet@ametal.com.tr' });
    let card = (await owner.get(`/stock/suppliers/${id}`)).body;
    // Sıra: Teknik, Satış, Muhasebe...
    expect(card.contacts.map((c: { name: string }) => c.name)).toEqual(['Mehmet Teknik', 'Ayşe Muhasebe']);
    const upd = await owner.patch(`/stock/suppliers/${id}/contacts/${c1.body.id}`, { version: c1.body.version, department: 'SALES' });
    expect(upd.body.department).toBe('SALES');
    expect((await owner.post(`/stock/suppliers/${id}/contacts/${c1.body.id}/archive`, {})).status).toBe(201);
    card = (await owner.get(`/stock/suppliers/${id}`)).body;
    expect(card.contacts.map((c: { name: string }) => c.name)).toEqual(['Mehmet Teknik']);
    await owner.post('/stock/suppliers', { name: 'Yükseliş Taşeron', kind: 'SUBCONTRACTOR' });
    expect((await owner.get('/stock/suppliers?kind=SUBCONTRACTOR')).body.items.map((s: { name: string }) => s.name)).toEqual(['Yükseliş Taşeron']);
  });

  it('kişi ekleme stok yönetimi ister', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 555 55 02');
    const id = (await owner.post('/stock/suppliers', { name: 'Ametal' })).body.id;
    expect((await tech.client.post(`/stock/suppliers/${id}/contacts`, { name: 'X' })).status).toBe(403);
  });
});
