import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createStaff, loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';

/**
 * Yedek parça satışı (Cenk 19.12.2026): onaylı PARTS teklifi "Teslim edildi" denince malzemeli kalemler seçilen
 * depodan tek çıkış hareketiyle düşer ve teklif toplamı (cariden gelen tevkifatla) cariye borç yazılır.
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

async function central() {
  return ((await owner.get('/depots')).body as { id: string; isDefault: boolean }[]).find((d) => d.isDefault)!.id;
}

async function balance(materialId: string, depotId: string): Promise<number> {
  const res = await owner.get(`/materials/${materialId}`);
  return (res.body.balances as { depot: { id: string }; quantity: number }[]).find((b) => b.depot.id === depotId)?.quantity ?? 0;
}

async function setup() {
  const c = (await owner.post('/customers', { name: 'TEST Parça Sitesi', defaultWithholdingTenths: 5 })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok', managerName: 'Ceren', managerPhone: '0532 999 88 77' })).body;
  const m = (await owner.post('/materials', { name: 'Kapı kontağı', unit: 'PIECE', salePrice: 150, vatRate: 20, purchasePrice: 100 })).body;
  const depot = await central();
  expect((await owner.post('/stock/movements', { type: 'IN', targetDepotId: depot, supplier: 'Tedarikçi A', documentNo: 'F-1', lines: [{ materialId: m.id, quantity: 5, unitCost: 100 }] })).status).toBe(201);
  return { c, b, m, depot };
}

async function approvedParts(s: Awaited<ReturnType<typeof setup>>, quantity = 2) {
  const q = (
    await owner.post('/quotes', {
      type: 'PARTS',
      customerId: s.c.id,
      buildingId: s.b.id,
      title: 'Parça satışı',
      lines: [
        { materialId: s.m.id, quantity, unitPrice: '150' },
        { name: 'Kargo', unit: 'PIECE', quantity: '1', unitPrice: '100', vatRate: '20' },
      ],
    })
  ).body;
  expect(q.id).toBeTruthy();
  await owner.post(`/quotes/${q.id}/send`);
  const d = await owner.post(`/quotes/${q.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' });
  expect(d.status).toBe(201);
  return (await owner.get(`/quotes/${q.id}`)).body as { id: string; version: number; number: string };
}

describe('Yedek parça teklifi teslim', () => {
  it('teslimde malzeme depodan düşer, teklif toplamı tevkifatla cariye borç yazılır; ikinci kez yapılamaz', async () => {
    const s = await setup();
    const q = await approvedParts(s);
    // Hesap ekranından yalnız borç yazmak engellenir (malzeme stokta kalmasın).
    expect((await owner.post(`/account/quotes/${q.id}/work-done`, {})).body.code).toBe('QUOTE_DELIVER_ON_QUOTE');
    expect((await owner.post(`/quotes/${q.id}/deliver`, { depotId: s.depot, version: q.version + 5 })).status).toBe(409);

    const r = await owner.post(`/quotes/${q.id}/deliver`, { depotId: s.depot, version: q.version });
    expect(r.status).toBe(201);
    expect(r.body.quote.status).toBe('CONVERTED');
    expect(r.body.movement.number).toMatch(/^SH-/);
    expect(await balance(s.m.id, s.depot)).toBe(3);

    const mv = (await owner.get(`/stock/movements/${r.body.movement.id}`)).body;
    expect(mv).toMatchObject({ type: 'OUT', ref: { type: 'QUOTE', id: q.id, number: q.number } });
    expect(mv.lines).toHaveLength(1);

    // Net 300 + 100 = 400; KDV 80; tevkifat 5/10 → 40; toplam 440 (iki hane kuruş).
    const [e] = (await owner.get(`/account/entries?customerId=${s.c.id}`)).body.items;
    expect(e).toMatchObject({ kind: 'REPAIR', direction: 'DEBIT', netAmount: '400.00', vatAmount: '80.00', withholdingAmount: '40.00', totalAmount: '440.00', withholdingTenths: 5 });

    const again = await owner.post(`/quotes/${q.id}/deliver`, { depotId: s.depot, version: r.body.quote.version });
    expect(again.body.code).toBe('QUOTE_NOT_APPROVED');
    expect(await balance(s.m.id, s.depot)).toBe(3);
  });

  it('stok yetmezse (eksi stok kapalı) hiçbir şey yazılmaz; yalnız PARTS teklifi teslim edilir', async () => {
    const s = await setup();
    const q = await approvedParts(s, 9);
    const r = await owner.post(`/quotes/${q.id}/deliver`, { depotId: s.depot, version: q.version });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('INSUFFICIENT_STOCK');
    expect(await balance(s.m.id, s.depot)).toBe(5);
    expect((await owner.get(`/account/entries?customerId=${s.c.id}`)).body.items).toHaveLength(0);
    expect((await owner.get(`/quotes/${q.id}`)).body.status).toBe('APPROVED');

    const repair = (await owner.post('/quotes', { type: 'REPAIR', customerId: s.c.id, buildingId: s.b.id, title: 'Tamir', lines: [{ name: 'Kilit', unitPrice: '1000' }] })).body;
    expect((await owner.post(`/quotes/${repair.id}/deliver`, { depotId: s.depot, version: repair.version })).body.code).toBe('QUOTE_NOT_PARTS');
  });

  it('sipariş verildi işareti; parça doğrudan tedarikçiden gelince stoğa dokunulmaz, yalnız borç yazılır', async () => {
    const s = await setup();
    const q = await approvedParts(s);
    const o = await owner.post(`/quotes/${q.id}/ordered`, { ordered: true, version: q.version });
    expect(o.status).toBe(201);
    expect(o.body.orderedAt).toBeTruthy();
    const list = (await owner.get('/quotes?view=approved_work')).body.items.find((x: { id: string }) => x.id === q.id);
    expect(list.orderedAt).toBeTruthy();
    expect((await owner.post(`/quotes/${q.id}/deliver`, { source: 'DEPOT', version: o.body.version })).status).toBe(422);
    const r = await owner.post(`/quotes/${q.id}/deliver`, { source: 'SUPPLIER', version: o.body.version });
    expect(r.status).toBe(201);
    expect(r.body.movement).toBeNull();
    expect(await balance(s.m.id, s.depot)).toBe(5);
    const [e] = (await owner.get(`/account/entries?customerId=${s.c.id}`)).body.items;
    expect(e).toMatchObject({ totalAmount: '440.00' });
    expect((await owner.post(`/quotes/${q.id}/ordered`, { ordered: false, version: r.body.quote.version })).body.code).toBe('QUOTE_NOT_APPROVED');
  });

  it('yetki: teknisyen ve stok/borç izni olmayan teslim edemez', async () => {
    const s = await setup();
    const q = await approvedParts(s);
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    expect((await tech.client.post(`/quotes/${q.id}/deliver`, { depotId: s.depot, version: q.version })).status).toBe(403);
    expect((await tech.client.post(`/quotes/${q.id}/ordered`, { ordered: true, version: q.version })).status).toBe(403);
    expect(await balance(s.m.id, s.depot)).toBe(5);
  });

  it('borç ters kaydedilince yeniden teslim: depo çıkışı duruyorsa stok ikinci kez düşmez, yalnız borç yazılır (backend-para-08)', async () => {
    const s = await setup();
    const q = await approvedParts(s);
    const r = await owner.post(`/quotes/${q.id}/deliver`, { depotId: s.depot, version: q.version });
    expect(r.status).toBe(201);
    expect(await balance(s.m.id, s.depot)).toBe(3);
    expect((await owner.post(`/account/entries/${r.body.entry.id}/reverse`, { reason: 'Tarih yanlış yazıldı' })).status).toBe(201);
    const back = (await owner.get(`/quotes/${q.id}`)).body;
    expect(back.status).toBe('APPROVED');

    // Eskiden: 500 (stok hareketi tekil indeksi). Artık önceki çıkış tanınır.
    const again = await owner.post(`/quotes/${q.id}/deliver`, { depotId: s.depot, version: back.version, entryDate: '2026-12-01' });
    expect(again.status).toBe(201);
    expect(again.body).toMatchObject({ movementReused: true, movement: { id: r.body.movement.id }, quote: { status: 'CONVERTED' } });
    expect(await balance(s.m.id, s.depot)).toBe(3);
    const debits = ((await owner.get(`/account/entries?customerId=${s.c.id}`)).body.items as { kind: string; reversedById: string | null; entryDate: string; totalAmount: string }[]).filter((e) => e.kind === 'REPAIR');
    expect(debits.filter((e) => !e.reversedById)).toEqual([expect.objectContaining({ entryDate: '2026-12-01', totalAmount: '440.00' })]);

    // Hesap ekranındaki "İş yapıldı" da çıkış duruyorken borcu yeniden yazar.
    expect((await owner.post(`/account/entries/${again.body.entry.id}/reverse`, { reason: 'Yeniden denenecek' })).status).toBe(201);
    const done = await owner.post(`/account/quotes/${q.id}/work-done`, {});
    expect(done.status).toBe(201);
    expect(await balance(s.m.id, s.depot)).toBe(3);
    expect((await owner.get(`/quotes/${q.id}`)).body.status).toBe('CONVERTED');
  });

  it('borç ters kaydı + depo çıkışı da geri alınmışsa yeniden teslimde yeni çıkış yazılır (backend-para-08)', async () => {
    const s = await setup();
    const q = await approvedParts(s);
    const r = await owner.post(`/quotes/${q.id}/deliver`, { depotId: s.depot, version: q.version });
    expect((await owner.post(`/account/entries/${r.body.entry.id}/reverse`, { reason: 'Satış iptal' })).status).toBe(201);
    expect((await owner.post(`/stock/movements/${r.body.movement.id}/reverse`, { reason: 'Parça geri alındı' })).status).toBe(201);
    expect(await balance(s.m.id, s.depot)).toBe(5);
    // Çıkış geri alındıysa hesap ekranından yalnız borç yazılamaz (malzeme depoda kalmasın).
    expect((await owner.post(`/account/quotes/${q.id}/work-done`, {})).body.code).toBe('QUOTE_DELIVER_ON_QUOTE');
    const back = (await owner.get(`/quotes/${q.id}`)).body;
    const again = await owner.post(`/quotes/${q.id}/deliver`, { depotId: s.depot, version: back.version });
    expect(again.status).toBe(201);
    expect(again.body.movementReused).toBe(false);
    expect(again.body.movement.id).not.toBe(r.body.movement.id);
    expect(await balance(s.m.id, s.depot)).toBe(3);
  });
});
