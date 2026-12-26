import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createStaff, loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';

/** Teklif takip (24.12.2026, docs/01 "Teklif takip"): süzgeçler, asansör özeti, elle gönderildi, yetki. */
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
  it('tek liste: durum ve tür süzgeci, asansör özeti, sıralama; aramada arşivdeki de bulunur; Excel aynı sütunlarla', async () => {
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

    const ids = (r: { body: { items: { id: string }[] } }) => r.body.items.map((x) => x.id);
    const all = (await owner.get('/quotes?hideArchived=true')).body;
    expect(ids({ body: all }).sort()).toEqual([rev.id, repair.id, sent.id, approved.id].sort());
    const r = all.items.find((x: { id: string }) => x.id === rev.id);
    expect(r).toMatchObject({ elevators: { count: 2, stops: [8, 10], capacities: [630, 1000] }, totals: { grandTotal: '2400.00', totalWithVat: '2400.00', withholdingTenths: 0 }, redLabel: null });
    expect(all.items.find((x: { id: string }) => x.id === repair.id).elevators).toEqual({ count: 0, stops: [], capacities: [] });

    expect(ids(await owner.get('/quotes?status=DRAFT')).sort()).toEqual([rev.id, repair.id].sort());
    expect(ids(await owner.get('/quotes?view=awaiting'))).toEqual([sent.id]);
    expect((await owner.get('/quotes?status=CANCELLED')).body.items).toMatchObject([{ id: cancelled.id, cancelReason: 'Müşteri vazgeçti' }]);
    // Sayılar seçili türe uyar.
    expect(ids(await owner.get('/quotes?status=DRAFT&type=REPAIR'))).toEqual([repair.id]);
    expect((await owner.get('/quotes/stats?type=REPAIR')).body.byStatus.DRAFT).toBe(1);
    // Aramada iptal edilen de bulunur.
    expect(ids(await owner.get(`/quotes?q=${encodeURIComponent(cancelled.displayNumber)}`))).toEqual([cancelled.id]);
    // Tutara ve tarihe göre sıralama
    await owner.patch(`/quotes/${repair.id}`, { version: repair.version, lines: [line({ unitPrice: '50' })] });
    expect(ids(await owner.get('/quotes?status=DRAFT&sort=total_asc'))).toEqual([repair.id, rev.id]);
    expect(ids(await owner.get('/quotes?status=DRAFT&sort=total_desc'))).toEqual([rev.id, repair.id]);
    expect(ids(await owner.get('/quotes?status=DRAFT&sort=date_asc'))).toEqual([rev.id, repair.id]);
    expect((await owner.get('/quotes?sort=x')).status).toBe(422);

    // Excel: ekrandaki satırlar ve sütunlar.
    const x = await owner.agent
      .get('/api/v1/reports/exports/quotes?status=DRAFT&sort=total_asc')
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
    // Bilgi sayfasında süzgeç değeri Türkçe.
    const info = strFromU8(files['xl/worksheets/sheet2.xml']!);
    expect(info).toContain('Tutar (küçükten büyüğe)');
    expect(info).not.toContain('total_asc');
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
    const rejected = (await owner.get('/quotes?status=REJECTED')).body.items;
    expect(rejected).toMatchObject([{ id: q.id, status: 'REJECTED', rejectReason: 'Fiyat yüksek' }]);
    expect((await owner.get('/quotes?view=awaiting')).body.items).toHaveLength(0);
  });

  it('yetki: teknisyen takip listesini göremez, elle gönderildi işaretleyemez; gönderme izni olmayan işaretleyemez', async () => {
    const { mk } = await setup();
    const q = await mk('REPAIR', [line()]);
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    expect((await tech.client.get('/quotes')).status).toBe(403);
    expect((await tech.client.post(`/quotes/${q.id}/mark-sent`, {})).status).toBe(403);
    // Teklif görme izni var, gönderme izni yok: liste açılır, işaret 403.
    expect((await owner.post('/roles', { name: 'Teklif okur', side: 'COMPANY', permissions: ['quote.read'] })).status).toBe(201);
    const reader = (await createStaff(app, owner, 'Teklif okur', '0533 777 77 77')).client;
    const seen = await reader.get('/quotes');
    expect(seen.status).toBe(200);
    // Maliyet görme izni yok: satırda maliyet ve kâr alanı hiç yoktur.
    expect(JSON.stringify(seen.body)).not.toMatch(/cost|profit/i);
    expect((await reader.post(`/quotes/${q.id}/mark-sent`, {})).status).toBe(403);
    expect((await owner.get(`/quotes/${q.id}`)).body.status).toBe('DRAFT');
  });
});
