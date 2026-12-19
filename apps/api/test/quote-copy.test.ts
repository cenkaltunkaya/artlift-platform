import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { istanbulDate } from '@artlift/shared';
import { QuotePdfService } from '../src/quotes/quote-pdf.service.js';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';

/** Ar-Ge tur 7: "Teklifi kopyala" ve taslak PDF'inde TASLAK işareti. */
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

async function sql(text: string, params: unknown[] = []) {
  const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await db.connect();
  try {
    return (await db.query(text, params)).rows;
  } finally {
    await db.end();
  }
}

async function setup() {
  const c = (await owner.post('/customers', { name: 'Gençsa Sitesi', phone: '0532 111 00 00' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok', managerName: 'Ceren', managerPhone: '0532 999 88 77' })).body;
  const e = (await owner.post('/elevators', { buildingId: b.id, name: 'A Asansör' })).body;
  const m = (await owner.post('/materials', { name: 'Kapı kontağı', unit: 'PIECE', salePrice: 150, vatRate: 20, purchasePrice: 100 })).body;
  return { c, b, e, m };
}

type Line = { name: string; quantity: number; unit: string; unitPrice: string; vatRate: string; discountType: string | null; discountValue: string | null; unitCost?: string | null; laborCost?: string | null; materialId: string | null; elevator: { id: string } | null };
const lineKey = (l: Line) => [l.name, l.quantity, l.unit, l.unitPrice, l.vatRate, l.discountType, l.discountValue, l.unitCost ?? null, l.laborCost ?? null, l.materialId, l.elevator?.id ?? null];

describe('Ar-Ge tur 7: teklifi kopyala', () => {
  it('arızadan açılmış, gönderilmiş ve onaylanmış teklif yeni taslağa kopyalanır; durum/karar/arıza kopyalanmaz, kaynak değişmez', async () => {
    const { c, b, e, m } = await setup();
    const year = istanbulDate().slice(0, 4);
    const f = (await owner.post('/faults', { elevatorId: e.id, description: 'Kapı kapanmıyor' })).body;
    await sql(`UPDATE fault SET parts = $1::jsonb WHERE id = $2`, [JSON.stringify([{ materialId: m.id, name: 'Kapı kontağı', quantity: 2 }]), f.id]);
    const draft = (await owner.post(`/quotes/from-fault/${f.id}`, {})).body;
    const edited = await owner.patch(`/quotes/${draft.id}`, {
      version: draft.version,
      title: 'Kapı tamiri',
      note: 'Parça 3 günde gelir.',
      terms: 'Peşin ödeme.',
      discountType: 'PERCENT',
      discountValue: '10',
      withholdingTenths: 5,
      validityDays: 10,
      lines: [
        { id: draft.lines[0].id, materialId: m.id, quantity: '2', discountType: 'AMOUNT', discountValue: '20' },
        { name: 'İşçilik', unit: 'HOUR', quantity: '1.5', unitPrice: '400', laborCost: '250', elevatorId: e.id },
      ],
    });
    expect(edited.status).toBe(200);
    expect((await owner.post(`/quotes/${draft.id}/send`)).status).toBe(201);
    expect((await owner.post(`/quotes/${draft.id}/decision`, { decision: 'APPROVED', channel: 'PHONE', byName: 'Mehmet Yılmaz', byRole: 'BUILDING_MANAGER' })).status).toBe(201);
    await sql(`UPDATE quote SET ordered_at = now() WHERE id = $1`, [draft.id]);
    const before = (await owner.get(`/quotes/${draft.id}`)).body;
    expect(before).toMatchObject({ status: 'APPROVED', fault: { id: f.id }, validityDays: 10 });
    expect(before.sentAt && before.decision && before.orderedAt).toBeTruthy();

    const res = await owner.post(`/quotes/${draft.id}/copy`);
    expect(res.status).toBe(201);
    const copy = res.body;
    expect(copy.id).not.toBe(draft.id);
    // Yeni numara sunucuda, sıradaki numara; revizyon zinciri yok.
    expect(copy).toMatchObject({ number: `TKL-${year}-0002`, revision: 0, displayNumber: `TKL-${year}-0002`, status: 'DRAFT', type: 'PARTS' });
    expect(copy.revisions).toHaveLength(1);
    // Kopyalananlar
    expect(copy).toMatchObject({
      customer: { id: c.id },
      building: { id: b.id },
      title: 'Kapı tamiri',
      note: 'Parça 3 günde gelir.',
      terms: 'Peşin ödeme.',
      discountType: 'PERCENT',
      discountValue: before.discountValue,
      withholdingTenths: 5,
      currency: before.currency,
      addVat: before.addVat,
    });
    expect(copy.elevatorIds).toEqual(before.elevatorIds);
    expect(copy.lines.map(lineKey)).toEqual(before.lines.map(lineKey));
    expect(copy.lines[0].unitCost).toBe('100.00');
    expect(copy.totals).toEqual(before.totals);
    // Kopyalanmayanlar: geçerlilik firma varsayılanı (30), gönderim, karar, sipariş, arıza, sözleşme, iş emri.
    expect(copy).toMatchObject({ validityDays: 30, validUntil: null, sentAt: null, decision: null, orderedAt: null, fault: null, contract: null, workOrder: null, cancelledAt: null, convertedAt: null, urgent: false });
    expect(copy.createdAt > before.createdAt).toBe(true);
    // Kaynak teklif aynen kalır.
    expect((await owner.get(`/quotes/${draft.id}`)).body).toEqual(before);
    // İşlem geçmişi
    const audit = await owner.get(`/audit-logs?entityType=quote&entityId=${copy.id}`);
    const entry = audit.body.items.find((i: { action: string }) => i.action === 'quote.copy');
    expect(entry).toBeTruthy();
    expect(entry.after).toMatchObject({ number: copy.number, from: draft.id, fromNumber: before.displayNumber });

    // Kopya taslak olarak düzenlenip gönderilebilir; arızadan teklif düğmesi kopyayı arızanın taslağı saymaz.
    const patched = await owner.patch(`/quotes/${copy.id}`, { version: copy.version, title: 'Kapı tamiri (B Blok)' });
    expect(patched.status).toBe(200);
    expect((await owner.post(`/quotes/${copy.id}/send`)).body.status).toBe('SENT');

    // Taslak PDF'i TASLAK işaretli, gönderilmiş/onaylı olanı değil; iç maliyet PDF verisinde yok.
    const pdf = app.get(QuotePdfService);
    expect((await pdf.data(tenantId, draft.id)).draft).toBe(false);
    expect((await pdf.data(tenantId, copy.id)).draft).toBe(false);
    const third = (await owner.post(`/quotes/${draft.id}/copy`)).body;
    expect(third.number).toBe(`TKL-${year}-0003`);
    const draftData = await pdf.data(tenantId, third.id);
    expect(draftData.draft).toBe(true);
    expect(JSON.stringify(draftData)).not.toMatch(/unitCost|laborCost|profit/);
    const rendered = await pdf.render(tenantId, third.id);
    expect(rendered.buffer.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('aday müşterinin asansörsüz bakım teklifi kopyalanır; arşivlenen malzeme ve asansör bağlantısı düşer, kalem kalır', async () => {
    const p = (await owner.post('/customers', { name: 'Yeni Aday Sitesi', status: 'PROSPECT', phone: '0532 555 00 12' })).body;
    const q = (
      await owner.post('/quotes', {
        type: 'MAINTENANCE',
        customerId: p.id,
        lines: [
          { name: 'A Blok asansörü (8 durak)', unit: 'MONTH', quantity: '12', unitPrice: '1500' },
          { name: 'B Blok asansörü (6 durak)', unit: 'MONTH', quantity: '12', unitPrice: '1200' },
        ],
      })
    ).body;
    const res = await owner.post(`/quotes/${q.id}/copy`);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: 'DRAFT', type: 'MAINTENANCE', customer: { id: p.id, status: 'PROSPECT' }, building: null, elevatorIds: [] });
    expect(res.body.lines.map((l: Line) => [l.name, l.quantity, l.unitPrice, l.elevator])).toEqual([
      ['A Blok asansörü (8 durak)', 12, '1500.00', null],
      ['B Blok asansörü (6 durak)', 12, '1200.00', null],
    ]);

    const { c, b, e, m } = await setup();
    const r = (await owner.post('/quotes', { type: 'REPAIR', customerId: c.id, buildingId: b.id, elevatorIds: [e.id], lines: [{ materialId: m.id, quantity: 1 }, { name: 'İşçilik', unitPrice: '300' }] })).body;
    await sql(`UPDATE material SET archived_at = now() WHERE id = $1`, [m.id]);
    await sql(`UPDATE elevator SET archived_at = now() WHERE id = $1`, [e.id]);
    const rc = await owner.post(`/quotes/${r.id}/copy`);
    expect(rc.status).toBe(201);
    expect(rc.body.elevatorIds).toEqual([]);
    expect(rc.body.lines.map((l: Line) => [l.name, l.materialId, l.unitPrice])).toEqual([
      ['Kapı kontağı', null, '150.00'],
      ['İşçilik', null, '300.00'],
    ]);

    // Arşivlenmiş caride kopya açılmaz.
    await sql(`UPDATE customer SET archived_at = now() WHERE id = $1`, [c.id]);
    expect((await owner.post(`/quotes/${r.id}/copy`)).body.code).toBe('CUSTOMER_NOT_FOUND');
  });

  it('yetki: teklif oluşturma izni olmayan 403 alır, teknisyen ve müşteri 403, başka firma 404; hiçbir kayıt açılmaz', async () => {
    const { c, b, m } = await setup();
    const q = (await owner.post('/quotes', { type: 'REPAIR', customerId: c.id, buildingId: b.id, lines: [{ materialId: m.id, quantity: 1 }] })).body;
    expect((await owner.post('/roles', { name: 'Teklif okuyucu', side: 'COMPANY', permissions: ['quote.read'] })).status).toBe(201);
    const reader = await createStaff(app, owner, 'Teklif okuyucu', '0533 111 22 33');
    expect((await reader.client.get(`/quotes/${q.id}`)).status).toBe(200);
    expect((await reader.client.post(`/quotes/${q.id}/copy`)).status).toBe(403);
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    expect((await tech.client.post(`/quotes/${q.id}/copy`)).status).toBe(403);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.post(`/quotes/${q.id}/copy`)).status).toBe(404);
    expect((await sql(`SELECT count(*)::int AS n FROM quote`))[0].n).toBe(1);
    // Ofis rolü (teklif oluşturma izni var) kopyalayabilir.
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    expect((await office.client.post(`/quotes/${q.id}/copy`)).status).toBe(201);
  });
});
