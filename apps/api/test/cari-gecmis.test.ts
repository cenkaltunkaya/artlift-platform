import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, workOrderOf, type Client } from './helpers.js';

/** Cari kartı "İş geçmişi" (24.12.2026, Cenk; docs/01 "Cari kartı — İş geçmişi"): GET /customers/:id/history. */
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

async function approved(body: object) {
  const q = await owner.post('/quotes', body);
  if (q.status !== 201) throw new Error(JSON.stringify(q.body));
  expect((await owner.post(`/quotes/${q.body.id}/send`)).status).toBe(201);
  expect((await owner.post(`/quotes/${q.body.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' })).status).toBe(201);
  return q.body as { id: string; number: string };
}

async function setup() {
  const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  const c = (await owner.post('/customers', { name: 'Gençsa Sitesi', phone: '0532 111 00 00' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok' })).body;
  const e = (await owner.post('/elevators', { buildingId: b.id, name: 'A Asansör' })).body;
  // Başka cari: geçmişe karışmamalı.
  const c2 = (await owner.post('/customers', { name: 'Komşu Apt', phone: '0532 222 00 00' })).body;
  const b2 = (await owner.post('/buildings', { customerId: c2.id, name: 'K Blok' })).body;
  const e2 = (await owner.post('/elevators', { buildingId: b2.id, name: 'K Asansör' })).body;

  // Aktif şantiye: onaylı revizyon → Planlanacak.
  const rev = await approved({ type: 'REVISION', customerId: c.id, buildingId: b.id, elevatorIds: [e.id], title: 'Kabin revizyonu', lines: [{ name: 'İşçilik', unitPrice: '1000' }] });
  const active = (await workOrderOf(owner, rev.id)).body as { id: string; number: string };
  // Tamamlanan revizyon (teslim edildi, garanti).
  const rev2 = await approved({ type: 'REVISION', customerId: c.id, buildingId: b.id, elevatorIds: [e.id], title: 'Kapı revizyonu', lines: [{ name: 'İşçilik', unitPrice: '2000' }] });
  const done = (await workOrderOf(owner, rev2.id)).body as { id: string; number: string };
  await sql(`UPDATE work_order SET status = 'DELIVERED', completed_at = now() - interval '2 day', delivered_at = now() - interval '1 day', warranty_until = '2028-12-24' WHERE id = $1`, [done.id]);

  // Arıza kapanışında takılan parça (malzeme alış fiyatı iç bilgi).
  const m = (await owner.post('/materials', { name: 'Kapı kontağı', purchasePrice: '777.77', salePrice: '1500' })).body;
  const f = (await owner.post('/faults', { elevatorId: e.id, description: 'Kapı kapanmıyor' })).body as { id: string; number: string };
  await sql(`UPDATE fault SET status = 'RESOLVED', resolved_at = now() - interval '3 hour', assignee_id = $2, run_state = 'WORKING', parts = $3::jsonb WHERE id = $1`, [
    f.id,
    tech.id,
    JSON.stringify([{ materialId: m.id, name: 'Kapı kontağı', quantity: 2, unit: 'PIECE' }]),
  ]);
  // Parçasız kapanan arıza ve başka carinin parçalı arızası listede yok.
  const f2 = (await owner.post('/faults', { elevatorId: e.id, description: 'Ses' })).body as { id: string };
  // Ofisten kapatılan (teknisyensiz) arıza: "kim giderdi" ofisten kapatan.
  await sql(`UPDATE fault SET status = 'RESOLVED', resolved_at = now(), run_state = 'WAITING_PARTS', office_closed_by_id = (SELECT id FROM app_user WHERE phone = $2 LIMIT 1) WHERE id = $1`, [f2.id, '+905321111111']);
  // Açık, iptal edilen ve silinen arızalar "Arızalar" grubunda yok.
  await owner.post('/faults', { elevatorId: e.id, description: 'Hâlâ açık' });
  const fc = (await owner.post('/faults', { elevatorId: e.id, description: 'İptal' })).body as { id: string };
  await sql(`UPDATE fault SET status = 'CANCELLED' WHERE id = $1`, [fc.id]);
  const fd = (await owner.post('/faults', { elevatorId: e.id, description: 'Silinen' })).body as { id: string };
  await sql(`UPDATE fault SET status = 'RESOLVED', resolved_at = now(), deleted_at = now() WHERE id = $1`, [fd.id]);
  const f3 = (await owner.post('/faults', { elevatorId: e2.id, description: 'Komşu' })).body as { id: string };
  await sql(`UPDATE fault SET status = 'RESOLVED', resolved_at = now(), parts = '[{"name":"Halat","quantity":1}]'::jsonb WHERE id = $1`, [f3.id]);
  // Bakımda değişen parça.
  await sql(
    `INSERT INTO maintenance (id, tenant_id, number, elevator_id, period, status, completed_at, performed_by_id, parts, updated_at)
     SELECT gen_random_uuid(), tenant_id, 'BK-2026-0099', id, date_trunc('month', now())::date, 'COMPLETED', now() - interval '10 day', $2, '[{"name":"Yağ","quantity":1,"unit":"LITER"}]'::jsonb, now()
     FROM elevator WHERE id = $1`,
    [e.id, tech.id],
  );

  // Tamirat: biri yapıldı (arızaya bağlı), biri yalnız onaylı. Reddedilen listede yok.
  const rep = await approved({ type: 'REPAIR', customerId: c.id, buildingId: b.id, elevatorIds: [e.id], title: 'Kapı tamiri', lines: [{ name: 'Tamir', unitPrice: '100', unitCost: '40' }] });
  await sql(`UPDATE quote SET status = 'CONVERTED', work_done_at = now() - interval '5 hour', fault_id = $2 WHERE id = $1`, [rep.id, f.id]);
  const rep2 = await approved({ type: 'REPAIR', customerId: c.id, buildingId: b.id, title: 'Fren tamiri', lines: [{ name: 'Tamir', unitPrice: '300' }] });
  const rej = (await owner.post('/quotes', { type: 'REPAIR', customerId: c.id, buildingId: b.id, title: 'Reddedilen', lines: [{ name: 'X', unitPrice: '1' }] })).body;
  await owner.post(`/quotes/${rej.id}/send`);
  await owner.post(`/quotes/${rej.id}/decision`, { decision: 'REJECTED', channel: 'EMAIL' });

  // Yedek parça satışı: teslim edilmiş olan görünür, yalnız onaylı olan görünmez.
  const ps = await approved({ type: 'PARTS', customerId: c.id, buildingId: b.id, title: 'Buton satışı', lines: [{ name: 'Kat butonu', quantity: '4', unitPrice: '50', unitCost: '20' }] });
  await sql(`UPDATE quote SET status = 'CONVERTED', work_done_at = now() - interval '1 day' WHERE id = $1`, [ps.id]);
  const ps2 = await approved({ type: 'PARTS', customerId: c.id, buildingId: b.id, title: 'Bekleyen parça', lines: [{ name: 'Lamba', unitPrice: '10' }] });
  return { tech, c, e, active, done, f, f2, rep, rep2, ps, ps2 };
}

describe('Cari kartı iş geçmişi', () => {
  it('tüm gruplar: aktif, tamamlanan revizyon, parça değişimleri (arıza + bakım), tamirat, yedek parça satışı; en yeni üstte; maliyet sızmaz', async () => {
    const s = await setup();
    const r = await owner.get(`/customers/${s.c.id}/history`);
    expect(r.status).toBe(200);
    const h = r.body;
    expect(Object.keys(h).sort()).toEqual(['active', 'faults', 'installations', 'partSales', 'parts', 'repairs', 'revisions']);
    expect(h.active).toMatchObject({ total: 1, items: [{ id: s.active.id, status: 'TO_PLAN', priority: 'NORMAL', type: 'REVISION', title: 'Kabin revizyonu' }] });
    expect(h.revisions).toMatchObject({ total: 1, items: [{ id: s.done.id, status: 'DELIVERED', warrantyUntil: '2028-12-24', elevators: [{ id: s.e.id, name: 'A Asansör' }] }] });
    expect(h.installations).toEqual({ total: 0, items: [] });

    // Arızalar (eski "Geçmiş arızalar" kartı): giderilmişler, en yeni üstte; asansör, son durum, açıklama, kim giderdi.
    expect(h.faults.total).toBe(2);
    expect(h.faults.items).toMatchObject([
      { id: s.f2.id, description: 'Ses', runState: 'WAITING_PARTS', resolvedBy: 'Ali Yetkili', elevator: { name: 'A Asansör', building: 'A Blok' } },
      { id: s.f.id, number: s.f.number, description: 'Kapı kapanmıyor', runState: 'WORKING', resolvedBy: 'Test Teknisyen', resolvedAt: expect.any(String), createdAt: expect.any(String) },
    ]);
    expect(h.parts.total).toBe(2);
    expect(h.parts.items).toMatchObject([
      { source: 'FAULT', id: s.f.id, number: s.f.number, technician: 'Test Teknisyen', elevator: { name: 'A Asansör', building: 'A Blok' }, parts: [{ name: 'Kapı kontağı', quantity: 2, unit: 'PIECE' }] },
      { source: 'MAINTENANCE', number: 'BK-2026-0099', technician: 'Test Teknisyen', parts: [{ name: 'Yağ', quantity: 1, unit: 'LITER' }] },
    ]);

    // Onaylı (henüz yapılmamış) tamirat en üstte, yapılan ve bağlı arızası altında.
    expect(h.repairs.total).toBe(2);
    expect(h.repairs.items).toMatchObject([
      { id: s.rep2.id, done: false, fault: null, grandTotal: '360.00' },
      { id: s.rep.id, done: true, fault: { id: s.f.id, number: s.f.number, status: 'RESOLVED' }, grandTotal: '120.00' },
    ]);
    expect(h.partSales).toMatchObject({ total: 1, items: [{ id: s.ps.id, title: 'Buton satışı', lines: [{ name: 'Kat butonu', quantity: 4 }] }] });

    // İç maliyet hiçbir yerde yok.
    const text = JSON.stringify(h);
    for (const k of ['cost', 'Cost', 'purchasePrice', 'unitPrice', '777.77', 'margin', 'profit']) expect(text).not.toContain(k);
    // Başka carinin parçası karışmaz.
    expect(text).not.toContain('Halat');
  });

  it('gruplar izne bağlı: yalnız arıza okuyan rol arızaları ve parça değişimlerini görür, tutar görmez; arıza izni olmayan Arızalar grubunu görmez; grup izni olmayan rol 403', async () => {
    const s = await setup();
    expect((await owner.post('/roles', { name: 'Arıza okur', side: 'COMPANY', permissions: ['customer.read', 'fault.read'] })).status).toBe(201);
    const fr = await createStaff(app, owner, 'Arıza okur', '0533 700 00 01');
    const h = (await fr.client.get(`/customers/${s.c.id}/history`)).body;
    expect(Object.keys(h)).toEqual(['faults', 'parts']);
    expect(h.faults.total).toBe(2);
    // Bakım parçası maintenance.read ister.
    expect(h.parts.items.map((p: { source: string }) => p.source)).toEqual(['FAULT']);
    expect(JSON.stringify(h)).not.toContain('grandTotal');

    expect((await owner.post('/roles', { name: 'Teklif okur', side: 'COMPANY', permissions: ['customer.read', 'quote.read'] })).status).toBe(201);
    const qr = await createStaff(app, owner, 'Teklif okur', '0533 700 00 02');
    const hq = (await qr.client.get(`/customers/${s.c.id}/history`)).body;
    expect(Object.keys(hq).sort()).toEqual(['partSales', 'repairs']);
    // fault.read yok: Arızalar grubu ve arıza açıklamaları yanıtta yok.
    expect(hq.faults).toBeUndefined();
    expect(JSON.stringify(hq)).not.toContain('Kapı kapanmıyor');
    // Arıza izni yoksa tamiratın bağlı arızası gösterilmez.
    expect(hq.repairs.items.find((i: { id: string }) => i.id === s.rep.id).fault).toBeNull();

    // Teknisyen (cari okur ama bu izinlerin hiçbiri yok) 403.
    expect((await s.tech.client.get(`/customers/${s.c.id}/history`)).status).toBe(403);
    // Depo görevlisi cariyi hiç okuyamaz.
    const depot = await createStaff(app, owner, 'Depo / Satın alma', '0533 700 00 03');
    expect((await depot.client.get(`/customers/${s.c.id}/history`)).status).toBe(403);
  });

  it('başka firmanın carisi 404; olmayan cari 404', async () => {
    const s = await setup();
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get(`/customers/${s.c.id}/history`)).status).toBe(404);
    expect((await owner.get(`/customers/00000000-0000-7000-8000-000000000000/history`)).status).toBe(404);
  });
});
