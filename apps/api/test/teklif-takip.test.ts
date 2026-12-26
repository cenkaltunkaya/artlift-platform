import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createStaff, loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';

/** Teklif takip (24.12.2026, docs/01 "Teklif takip"): sekmeler, asansör özeti, maliyetsiz satır, elle gönderildi, yetki. */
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

async function sql(text: string, params: unknown[] = []) {
  const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await db.connect();
  try {
    return (await db.query(text, params)).rows;
  } finally {
    await db.end();
  }
}

const line = (extra: object = {}) => ({ name: 'Revizyon işçiliği', unit: 'LUMP', quantity: '1', unitPrice: '1000', vatRate: '20', unitCost: '400', ...extra });

async function setup() {
  const c = (await owner.post('/customers', { name: 'Takip Sitesi' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'B Blok' })).body;
  const e1 = (await owner.post('/elevators', { buildingId: b.id, name: 'Sol', stopCount: 8, capacityKg: '630' })).body;
  const e2 = (await owner.post('/elevators', { buildingId: b.id, name: 'Sağ', stopCount: 10, capacityKg: '1000' })).body;
  const mk = async (type: string, lines: object[], elevatorIds: string[] = []) => {
    const r = await owner.post('/quotes', { type, customerId: c.id, buildingId: b.id, elevatorIds, lines });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as { id: string; displayNumber: string; version: number };
  };
  return { c, b, e1, e2, mk };
}

describe('Teklif takip', () => {
  it('sekmeler durumlara göre ayrılır; asansör özeti; maliyet/kâr satırda yok; aramada onaylanan da bulunur', async () => {
    const { e1, e2, mk } = await setup();
    const rev = await mk('REVISION', [line({ elevatorId: e1.id }), line({ elevatorId: e2.id })], [e1.id]);
    const repair = await mk('REPAIR', [line()]);
    const sent = await mk('PARTS', [line()]);
    const approved = await mk('REPAIR', [line({ name: 'Kapı tamiri' })]);
    expect((await owner.post(`/quotes/${sent.id}/send`)).status).toBe(201);
    expect((await owner.post(`/quotes/${approved.id}/send`)).status).toBe(201);
    expect((await owner.post(`/quotes/${approved.id}/decision`, { decision: 'APPROVED', channel: 'WRITTEN' })).status).toBe(201);
    const cancelled = await mk('MAINTENANCE', [line({ elevatorId: e1.id })]);
    expect((await owner.post(`/quotes/${cancelled.id}/cancel`, { reason: 'Müşteri vazgeçti' })).status).toBe(201);

    const pending = (await owner.get('/quotes/tracking')).body;
    expect(pending.items.map((r: { id: string }) => r.id).sort()).toEqual([rev.id, repair.id].sort());
    expect(pending.counts).toEqual({ pending: 2, sent: 1, rejected: 0, cancelled: 1 });
    const r = pending.items.find((x: { id: string }) => x.id === rev.id);
    expect(r.elevators).toEqual({ count: 2, stops: [8, 10], capacities: [630, 1000] });
    expect(r.totals).toEqual({ grandTotal: '2400.00', totalWithVat: '2400.00', withholdingTenths: 0 });
    // İç maliyet hiçbir alanda yok (yetkilide de).
    expect(JSON.stringify(pending)).not.toMatch(/cost|profit/i);
    expect(pending.items.find((x: { id: string }) => x.id === repair.id).elevators).toEqual({ count: 0, stops: [], capacities: [] });

    expect((await owner.get('/quotes/tracking?tab=sent')).body.items.map((x: { id: string }) => x.id)).toEqual([sent.id]);
    const arch = (await owner.get('/quotes/tracking?tab=cancelled')).body.items;
    expect(arch).toMatchObject([{ id: cancelled.id, status: 'CANCELLED', cancelReason: 'Müşteri vazgeçti' }]);
    // Tür süzgeci ve sayılar
    const onlyRepair = (await owner.get('/quotes/tracking?type=REPAIR')).body;
    expect(onlyRepair.items.map((x: { id: string }) => x.id)).toEqual([repair.id]);
    expect(onlyRepair.counts.pending).toBe(1);
    // Onaylananların sekmesi yok, aramada bulunur.
    const found = (await owner.get(`/quotes/tracking?q=${encodeURIComponent(approved.displayNumber)}`)).body.items;
    expect(found).toMatchObject([{ id: approved.id, status: 'APPROVED' }]);
    // Tutara göre sıralama
    await owner.patch(`/quotes/${repair.id}`, { version: repair.version, lines: [line({ unitPrice: '50' })] });
    const asc = (await owner.get('/quotes/tracking?sort=total_asc')).body.items.map((x: { id: string }) => x.id);
    expect(asc).toEqual([repair.id, rev.id]);
    expect((await owner.get('/quotes/tracking?tab=x')).status).toBe(422);

    // Excel: ekrandaki satırlar, maliyet sütunu yok.
    const x = await owner.agent
      .get('/api/v1/reports/exports/quote-tracking?tab=pending')
      .set({ 'x-tenant': owner.tenant, 'x-requested-with': 'artlift' })
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (b: Buffer) => chunks.push(b));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(x.status).toBe(200);
    const files = unzipSync(new Uint8Array(x.body as Buffer));
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml']!);
    expect(sheet).toContain('Takip Sitesi');
    expect(sheet).toContain('630/1000');
    expect(sheet).not.toMatch(/Maliyet|Kâr/);
    // Bilgi sayfasında süzgeç değeri Türkçe.
    const info = strFromU8(files['xl/worksheets/sheet2.xml']!);
    expect(info).toContain('Sekme: Beklemede');
    expect(info).not.toContain('pending');
  });

  it('elle gönderildi: SENT olur, müşteriye mesaj yazılmaz, işlem geçmişine düşer; reddedilen arşive geçer', async () => {
    const { mk } = await setup();
    const q = await mk('REPAIR', [line()]);
    const res = await owner.post(`/quotes/${q.id}/mark-sent`, {});
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({ status: 'SENT' });
    expect(res.body.sentAt).toBeTruthy();
    expect(await sql(`SELECT id FROM message WHERE ref_id = $1`, [q.id])).toHaveLength(0);
    const audit = (await sql(`SELECT action, after FROM audit_log WHERE entity_id = $1 ORDER BY created_at`, [q.id])).filter((a: { action: string }) => a.action === 'quote.send' || a.action === 'quote.mark_sent');
    expect(audit).toMatchObject([{ action: 'quote.mark_sent', after: { manual: true, status: 'SENT' } }]);
    // İkinci kez işaretlenmez (taslak değil).
    expect((await owner.post(`/quotes/${q.id}/mark-sent`, {})).status).toBe(409);

    expect((await owner.post(`/quotes/${q.id}/decision`, { decision: 'REJECTED', channel: 'EMAIL', note: 'Fiyat yüksek' })).status).toBe(201);
    const rejected = (await owner.get('/quotes/tracking?tab=rejected')).body.items;
    expect(rejected).toMatchObject([{ id: q.id, status: 'REJECTED', rejectReason: 'Fiyat yüksek' }]);
    expect((await owner.get('/quotes/tracking?tab=sent')).body.items).toHaveLength(0);
  });

  it('yetki: teknisyen takip listesini göremez, elle gönderildi işaretleyemez; gönderme izni olmayan işaretleyemez', async () => {
    const { mk } = await setup();
    const q = await mk('REPAIR', [line()]);
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    expect((await tech.client.get('/quotes/tracking')).status).toBe(403);
    expect((await tech.client.post(`/quotes/${q.id}/mark-sent`, {})).status).toBe(403);
    // Teklif görme izni var, gönderme izni yok: liste açılır, işaret 403.
    expect((await owner.post('/roles', { name: 'Teklif okur', side: 'COMPANY', permissions: ['quote.read'] })).status).toBe(201);
    const reader = (await createStaff(app, owner, 'Teklif okur', '0533 777 77 77')).client;
    expect((await reader.get('/quotes/tracking')).status).toBe(200);
    expect((await reader.post(`/quotes/${q.id}/mark-sent`, {})).status).toBe(403);
    expect((await owner.get(`/quotes/${q.id}`)).body.status).toBe('DRAFT');
  });
});
