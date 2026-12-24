import pg from 'pg';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, pdfPaper, type Client } from './helpers.js';

/** Satın alma siparişi (19.12.2026, kullanıcı denemesi): sipariş → kısmi teslim → kalan → kapatma; yetki ve fiyat gizliliği. */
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

async function depots(c: Client = owner) {
  return (await c.get('/depots')).body as { id: string; type: string; isDefault: boolean }[];
}
async function central(c: Client = owner) {
  return (await depots(c)).find((d) => d.isDefault)!.id;
}
async function material(body: object = {}) {
  const res = await owner.post('/materials', { name: 'TEST Kapı kontağı', unit: 'PIECE', ...body });
  if (res.status !== 201) throw new Error(JSON.stringify(res.body));
  return res.body as { id: string; code: string };
}
type Po = {
  id: string;
  number: string;
  status: string;
  lineCount: number;
  receivedLineCount: number;
  total?: string | null;
  lines: { material: { id: string }; quantity: number; receivedQuantity: number; remainingQuantity: number; unitPrice?: string | null }[];
  movements: { id: string; reversedById: string | null }[];
};

describe('satın alma siparişi', () => {
  it('sipariş verilir, kısmi teslim alınır, kalan tamamlanır; kritik listede "siparişte" görünür', async () => {
    const depot = await central();
    const a = await material({ criticalLevel: 10, reorderQuantity: 20, purchasePrice: '50.00', vatRate: 20 });
    const b = await material({ name: 'TEST Halat', unit: 'METER', criticalLevel: 5 });

    // Sipariş öncesi kritik listede öneri: a için 20 (en az sipariş), b için 5.
    let crit = (await owner.get('/materials?belowCritical=true')).body.items as { id: string; orderQuantity: number; onOrderQuantity: number | null }[];
    expect(crit.find((m) => m.id === a.id)).toMatchObject({ orderQuantity: 20, onOrderQuantity: null });

    const created = await owner.post('/stock/purchase-orders', {
      supplier: 'TEST Tedarikçi',
      depotId: depot,
      expectedDate: '2027-01-05',
      lines: [
        { materialId: a.id, quantity: 20, unitPrice: '50.00' },
        { materialId: b.id, quantity: '5' },
      ],
    });
    expect(created.status).toBe(201);
    const po = created.body as Po;
    expect(po.number).toMatch(/^SAS-\d{4}-0001$/);
    expect(po.status).toBe('OPEN');
    expect(po.total).toBeNull();
    // Teslim alma formu satır KDV'sini hesaplayabilsin.
    expect(po.lines.find((l) => l.material.id === a.id)).toMatchObject({ vatRate: 20 }); // b'nin fiyatı yok: toplam eksik bilgiyle gösterilmez

    // Kritik listede: siparişte 20 → yeni öneri 0 (ikinci kez sipariş önerilmez).
    crit = (await owner.get('/materials?belowCritical=true')).body.items;
    expect(crit.find((m) => m.id === a.id)).toMatchObject({ onOrderQuantity: 20, orderQuantity: 0 });

    // Kısmi teslim: a'dan 12 gelir.
    const in1 = await owner.post('/stock/movements', { type: 'IN', targetDepotId: depot, supplier: 'TEST Tedarikçi', documentNo: 'IRS-1', purchaseOrderId: po.id, lines: [{ materialId: a.id, quantity: 12, unitCost: '50.00' }] });
    expect(in1.status).toBe(201);
    expect(in1.body.purchaseOrder).toEqual({ id: po.id, number: po.number });
    let got = (await owner.get(`/stock/purchase-orders/${po.id}`)).body as Po;
    expect(got.status).toBe('PARTIAL');
    expect(got.lines.find((l) => l.material.id === a.id)).toMatchObject({ receivedQuantity: 12, remainingQuantity: 8 });
    // 12 geldi (kritik 10): artık kritik altında değil; tüm listede yine "siparişte 8" görünür.
    crit = (await owner.get('/materials')).body.items;
    expect(crit.find((m) => m.id === a.id)?.onOrderQuantity).toBe(8);

    // Bekleyenler listesinde; giriş iptal edilince gelen miktar geri düşer.
    expect(((await owner.get('/stock/purchase-orders')).body.items as Po[]).map((o) => o.id)).toContain(po.id);
    const rev = await owner.post(`/stock/movements/${in1.body.id}/reverse`, { reason: 'Yanlış irsaliye' });
    expect(rev.status).toBe(201);
    got = (await owner.get(`/stock/purchase-orders/${po.id}`)).body;
    expect(got.status).toBe('OPEN');
    expect(got.movements[0]!.reversedById).toBeTruthy();

    // Tamamı gelir → Geldi; bekleyenlerden çıkar, kapatılamaz.
    const in2 = await owner.post('/stock/movements', { type: 'IN', targetDepotId: depot, purchaseOrderId: po.id, lines: [{ materialId: a.id, quantity: 20 }, { materialId: b.id, quantity: 5 }] });
    expect(in2.status).toBe(201);
    got = (await owner.get(`/stock/purchase-orders/${po.id}`)).body;
    expect(got.status).toBe('RECEIVED');
    expect(got.receivedLineCount).toBe(2);
    expect(((await owner.get('/stock/purchase-orders')).body.items as Po[]).map((o) => o.id)).not.toContain(po.id);
    expect(((await owner.get('/stock/purchase-orders?view=all')).body.items as Po[]).map((o) => o.id)).toContain(po.id);
    expect((await owner.post(`/stock/purchase-orders/${po.id}/close`, { reason: 'Gerek yok' })).body.code).toBe('PURCHASE_ORDER_RECEIVED');

    const pdf = await owner.get(`/stock/purchase-orders/${po.id}/pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect(await pdfPaper(owner, `/stock/purchase-orders/${po.id}/pdf`)).toBe('A4');
  });

  it('kısmi gelen sipariş kapatılır: kalan beklenmez, kapalı siparişe giriş bağlanmaz', async () => {
    const depot = await central();
    const a = await material({ criticalLevel: 10 });
    const po = (await owner.post('/stock/purchase-orders', { supplier: 'TEST Tedarikçi', depotId: depot, lines: [{ materialId: a.id, quantity: 10 }] })).body as Po;
    await owner.post('/stock/movements', { type: 'IN', targetDepotId: depot, purchaseOrderId: po.id, lines: [{ materialId: a.id, quantity: 4 }] });
    expect((await owner.post(`/stock/purchase-orders/${po.id}/close`, { reason: 'x' })).status).toBe(422); // gerekçe en az 3 harf
    const closed = await owner.post(`/stock/purchase-orders/${po.id}/close`, { reason: 'Tedarikçide kalmadı' });
    expect(closed.status).toBe(201);
    expect(closed.body.status).toBe('CLOSED');
    const crit = (await owner.get('/materials?belowCritical=true')).body.items as { id: string; onOrderQuantity: number | null; orderQuantity: number }[];
    expect(crit.find((m) => m.id === a.id)).toMatchObject({ onOrderQuantity: null, orderQuantity: 6 });
    const late = await owner.post('/stock/movements', { type: 'IN', targetDepotId: depot, purchaseOrderId: po.id, lines: [{ materialId: a.id, quantity: 6 }] });
    expect(late.status).toBe(409);
    expect(late.body.code).toBe('PURCHASE_ORDER_CLOSED');
    expect((await owner.post(`/stock/purchase-orders/${po.id}/close`, { reason: 'Tekrar' })).body.code).toBe('PURCHASE_ORDER_CLOSED');
  });

  it('backend-para-18: siparişten fazla miktar ve siparişte olmayan malzeme onaysız kaydedilmez; onayla kaydedilir ve işlem geçmişine yazılır', async () => {
    const depot = await central();
    const a = await material();
    const b = await material();
    const po = (await owner.post('/stock/purchase-orders', { supplier: 'TEST Tedarikçi', depotId: depot, lines: [{ materialId: a.id, quantity: 5 }] })).body as Po;
    // Bir sıfır fazla (50) + siparişte olmayan malzeme: 409, hiçbir şey yazılmaz.
    const body = { type: 'IN', targetDepotId: depot, purchaseOrderId: po.id, lines: [{ materialId: a.id, quantity: 50 }, { materialId: b.id, quantity: 7 }] };
    const no = await owner.post('/stock/movements', body);
    expect(no.status).toBe(409);
    expect(no.body.code).toBe('PURCHASE_ORDER_OVER_RECEIPT');
    expect(no.body.meta.purchaseOrder).toBe(po.number);
    expect(no.body.meta.items).toEqual([
      expect.objectContaining({ materialId: a.id, ordered: 5, received: 0, quantity: 50, over: 45 }),
      expect.objectContaining({ materialId: b.id, ordered: null, quantity: 7, over: 7 }),
    ]);
    let got = (await owner.get(`/stock/purchase-orders/${po.id}`)).body as Po;
    expect(got.status).toBe('OPEN');
    // Kısmi teslim onay istemez; daha önce gelenle birlikte siparişi aşan ikinci giriş ister.
    expect((await owner.post('/stock/movements', { ...body, lines: [{ materialId: a.id, quantity: 3 }] })).status).toBe(201);
    const second = await owner.post('/stock/movements', { ...body, lines: [{ materialId: a.id, quantity: 3 }] });
    expect(second.status).toBe(409);
    expect(second.body.meta.items).toEqual([expect.objectContaining({ materialId: a.id, ordered: 5, received: 3, quantity: 3, over: 1 })]);
    // Tam kalan (2) onaysız geçer.
    expect((await owner.post('/stock/movements', { ...body, lines: [{ materialId: a.id, quantity: 2 }] })).status).toBe(201);
    // Açık onayla fazlası da kaydedilir; onay işlem geçmişinde görünür.
    const ok = await owner.post('/stock/movements', { ...body, confirmOverReceipt: true, lines: [{ materialId: b.id, quantity: 7 }] });
    expect(ok.status).toBe(201);
    got = (await owner.get(`/stock/purchase-orders/${po.id}`)).body;
    expect(got.status).toBe('RECEIVED');
    const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
    await db.connect();
    const log = (await db.query(`SELECT after FROM audit_log WHERE entity_id = $1 AND action = 'stock.in'`, [ok.body.id])).rows[0];
    await db.end();
    expect(log.after.overReceiptConfirmed).toEqual([expect.objectContaining({ materialId: b.id, ordered: null, over: 7 })]);
    // Siparişsiz giriş etkilenmez.
    expect((await owner.post('/stock/movements', { type: 'IN', targetDepotId: depot, lines: [{ materialId: a.id, quantity: 500 }] })).status).toBe(201);
  });

  it('sipariş yalnız merkez depoya; araç deposuna verilemez', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 333 33 33');
    const van = await owner.post('/depots', { name: 'TEST Araç', type: 'VEHICLE', userId: tech.id, plate: '16 TST 01' });
    expect(van.status).toBe(201);
    const a = await material();
    const res = await owner.post('/stock/purchase-orders', { supplier: 'TEST', depotId: van.body.id, lines: [{ materialId: a.id, quantity: 1 }] });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PURCHASE_ORDER_CENTRAL_ONLY');
  });

  it('yetki: teknisyen görmez; maliyet yetkisi olmayan fiyatı göremez ve yazamaz; başka firma göremez', async () => {
    const depot = await central();
    const a = await material();
    const po = (await owner.post('/stock/purchase-orders', { supplier: 'TEST Tedarikçi', depotId: depot, lines: [{ materialId: a.id, quantity: 3, unitPrice: '99.90' }] })).body as Po;
    expect(po.lines[0]!.unitPrice).toBe('99.90');

    const tech = await createStaff(app, owner, 'Teknisyen', '0533 333 33 33');
    expect((await tech.client.get('/stock/purchase-orders')).status).toBe(403);
    expect((await tech.client.get(`/stock/purchase-orders/${po.id}`)).status).toBe(403);
    expect((await tech.client.post('/stock/purchase-orders', { supplier: 'x', depotId: depot, lines: [{ materialId: a.id, quantity: 1 }] })).status).toBe(403);

    // Ofis personeli siparişleri görür ama açamaz/kapatamaz (stok yönetimi yok) ve alış fiyatını görmez.
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const seen = await office.client.get(`/stock/purchase-orders/${po.id}`);
    expect(seen.status).toBe(200);
    expect(seen.body.lines[0]).not.toHaveProperty('unitPrice');
    expect(seen.body).not.toHaveProperty('total');
    expect(JSON.stringify((await office.client.get('/stock/purchase-orders')).body)).not.toContain('99.9');
    expect((await office.client.post('/stock/purchase-orders', { supplier: 'x', depotId: depot, lines: [{ materialId: a.id, quantity: 1 }] })).status).toBe(403);
    expect((await office.client.post(`/stock/purchase-orders/${po.id}/close`, { reason: 'Ofis kapatamaz' })).status).toBe(403);

    // Depo / Satın alma rolü açar, fiyatı yazar ve görür.
    const wh = await createStaff(app, owner, 'Depo / Satın alma', '0533 555 55 55');
    const mine = await wh.client.post('/stock/purchase-orders', { supplier: 'TEST Depo', depotId: depot, lines: [{ materialId: a.id, quantity: 2, unitPrice: '10.00' }] });
    expect(mine.status).toBe(201);
    expect(mine.body.lines[0].unitPrice).toBe('10.00');
    expect(mine.body.total).toBe('20.00');

    // Başka firma: bulunamaz.
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get(`/stock/purchase-orders/${po.id}`)).status).toBe(404);
    expect(((await other.get('/stock/purchase-orders?view=all')).body.items as Po[]).length).toBe(0);
  });
});
