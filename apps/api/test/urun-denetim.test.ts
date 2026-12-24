import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CHECKLIST, DEFAULT_WORK_HOURS } from '@artlift/shared';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';

/** Denetim 24.12.2026 — ürün analisti maddeleri (urun-…). Kararlar: docs/01 "Ürün denetimi kararları". */

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
void PNG;
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };
const ALL_OK = Object.fromEntries(DEFAULT_CHECKLIST.flatMap((g) => g.items.map((i) => [i.id, 'OK'])));
const ALWAYS_OPEN = { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map(() => ({ open: true, start: '00:00', end: '23:59' })) };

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
void sql;

function hasKey(value: unknown, keys: string[]): string | null {
  if (Array.isArray(value)) {
    for (const v of value) {
      const k = hasKey(v, keys);
      if (k) return k;
    }
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (keys.includes(k)) return k;
      const inner = hasKey(v, keys);
      if (inner) return inner;
    }
  }
  return null;
}

async function base() {
  await owner.put('/settings/work-hours', ALWAYS_OPEN);
  const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  const c = (await owner.post('/customers', { name: 'Gül Apartmanı Yönetimi' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'Gül Apt.', managerName: 'Mehmet Yılmaz', managerPhone: '0532 999 88 12', latitude: HERE.latitude, longitude: HERE.longitude })).body;
  const e = (await owner.post('/elevators', { buildingId: b.id, name: 'A asansörü', maintenanceTechnicianId: tech.id })).body;
  const detector = (await owner.post('/materials', { name: 'Kapı dedektörü', unit: 'PIECE', salePrice: 1200, vatRate: 20, purchasePrice: 700 })).body;
  const depot = (await owner.post('/depots', { type: 'VEHICLE', name: '16 ABC 123 Araç', userId: tech.id, plate: '16 ABC 123' })).body;
  await owner.post('/stock/movements', { type: 'IN', targetDepotId: depot.id, supplier: 'Tedarikçi', documentNo: 'F-1', lines: [{ materialId: detector.id, quantity: 5 }] });
  return { tech, c, b, e, detector, depot };
}
type S = Awaited<ReturnType<typeof base>>;

async function closeFault(s: S, parts: object[]) {
  const f = (await owner.post('/faults', { elevatorId: s.e.id, description: 'Kapı kapanmıyor', assigneeId: s.tech.id })).body;
  expect((await s.tech.client.post('/faults/arrive', { code: s.e.code, method: 'QR', location: HERE, faultId: f.id })).status).toBe(201);
  const r = await s.tech.client.agent
    .post(`/api/v1/faults/${f.id}/complete`)
    .set({ 'x-tenant': s.tech.client.tenant, 'x-requested-with': 'artlift' })
    .field('data', JSON.stringify({ completedAt: new Date().toISOString(), runState: 'WORKING', cause: 'ORDINARY', managerInformed: true, note: 'Değiştirildi', parts }));
  expect(r.status).toBe(201);
  return { id: f.id as string, number: r.body.number as string };
}

describe('urun-01: sahada teklifsiz kullanılan parça ve servis ofis onayına düşer', () => {
  it('arıza kapanınca kuyruk satırı oluşur; borç kendiliğinden yazılmaz; ofis fiyat girince tek borç satırı yazılır', async () => {
    const s = await base();
    const f = await closeFault(s, [{ materialId: s.detector.id, name: 'Kapı dedektörü', quantity: 2 }, { materialId: null, name: 'Kablo bağı', quantity: 3, unit: 'PIECE' }]);
    // Kendiliğinden borç yok
    expect((await owner.get(`/account/customers/${s.c.id}`)).body.balance).toBe('0.00');
    const list = await owner.get('/account/field-charges');
    expect(list.status).toBe(200);
    expect(list.body.count).toBe(1);
    const row = list.body.rows[0];
    expect(row).toMatchObject({ refType: 'FAULT', refNumber: f.number, status: 'PENDING', customer: { id: s.c.id } });
    // Sözleşmesi yok: servis satırı + iki parça; malzeme kartındaki satış fiyatı ofise öneri olarak gelir
    expect(row.lines.map((l: { kind: string }) => l.kind)).toEqual(['SERVICE', 'PART', 'PART']);
    expect(row.lines[1]).toMatchObject({ materialId: s.detector.id, quantity: 2, suggestedPrice: '1200.00' });
    expect(row.lines[2]).toMatchObject({ materialId: null, name: 'Kablo bağı', suggestedPrice: null });

    // Fiyat sayısı kalem sayısıyla aynı olmalı; hepsi 0 olamaz
    expect((await owner.post(`/account/field-charges/${row.id}/charge`, { prices: ['100'] })).status).toBe(400);
    expect((await owner.post(`/account/field-charges/${row.id}/charge`, { prices: ['0', '0', '0'] })).status).toBe(400);
    const ok = await owner.post(`/account/field-charges/${row.id}/charge`, { prices: ['500', '1200', '0'], vatRate: '20' });
    expect(ok.status).toBe(201);
    // 500 + 2×1200 = 2900 net, KDV 580
    expect(ok.body.entry).toMatchObject({ direction: 'DEBIT', netAmount: '2900.00', totalAmount: '3480.00', invoiceStatus: 'TO_INVOICE' });
    expect(ok.body.entry.description).toContain(f.number);
    expect((await owner.get(`/account/customers/${s.c.id}`)).body.balance).toBe('3480.00');
    // Karar bir kez verilir
    expect((await owner.post(`/account/field-charges/${row.id}/charge`, { prices: ['500', '1200', '0'] })).body.code).toBe('FIELD_CHARGE_DECIDED');
    expect((await owner.post(`/account/field-charges/${row.id}/waive`, { note: 'garanti' })).body.code).toBe('FIELD_CHARGE_DECIDED');
    expect((await owner.get('/account/field-charges')).body.count).toBe(0);
    expect((await owner.get('/account/field-charges?status=CHARGED')).body.rows[0].entry.number).toBe(ok.body.entry.number);
    const audit = await sql(`SELECT action FROM audit_log WHERE entity_type = 'field_charge'`);
    expect(audit.map((a) => a.action)).toEqual(['account.field_charge']);
  });

  it('ofis gerekçeyle ücretsiz der: borç yazılmaz; gerekçesiz reddedilir', async () => {
    const s = await base();
    await closeFault(s, [{ materialId: s.detector.id, name: 'Kapı dedektörü', quantity: 1 }]);
    const row = (await owner.get('/account/field-charges')).body.rows[0];
    expect((await owner.post(`/account/field-charges/${row.id}/waive`, { note: '' })).status).toBe(422);
    expect((await owner.post(`/account/field-charges/${row.id}/waive`, { note: 'Garanti kapsamında' })).status).toBe(201);
    expect((await owner.get(`/account/customers/${s.c.id}`)).body.balance).toBe('0.00');
    expect((await owner.get('/account/field-charges?status=WAIVED')).body.rows[0]).toMatchObject({ status: 'WAIVED', note: 'Garanti kapsamında', entry: null });
  });

  it('bakımda kullanılan parça da kuyruğa düşer (servis satırı olmadan)', async () => {
    const s = await base();
    const start = await s.tech.client.post('/maintenance/start', { code: s.e.code, method: 'QR', location: HERE });
    expect(start.status).toBe(201);
    const done = await s.tech.client.agent
      .post(`/api/v1/maintenance/${start.body.id}/complete`)
      .set({ 'x-tenant': s.tech.client.tenant, 'x-requested-with': 'artlift' })
      .field('data', JSON.stringify({ completedAt: new Date().toISOString(), managerInformed: true, answers: ALL_OK, signatureMissingReason: 'Yönetici yoktu', parts: [{ materialId: s.detector.id, name: 'Kapı dedektörü', quantity: 1 }] }));
    expect(done.status).toBe(201);
    const rows = (await owner.get('/account/field-charges')).body.rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ refType: 'MAINTENANCE', refNumber: done.body.number });
    expect(rows[0].lines.map((l: { kind: string }) => l.kind)).toEqual(['PART']);
  });

  it('yetki: teknisyen kuyruğu ve fiyatı göremez, karar veremez; başka firma göremez', async () => {
    const s = await base();
    const f = await closeFault(s, [{ materialId: s.detector.id, name: 'Kapı dedektörü', quantity: 1 }]);
    const row = (await owner.get('/account/field-charges')).body.rows[0];
    expect((await s.tech.client.get('/account/field-charges')).status).toBe(403);
    expect((await s.tech.client.post(`/account/field-charges/${row.id}/charge`, { prices: ['1', '1'] })).status).toBe(403);
    expect((await s.tech.client.post(`/account/field-charges/${row.id}/waive`, { note: 'garanti' })).status).toBe(403);
    // Teknisyenin kendi arıza kaydında fiyat/öneri alanı yok
    const mine = await s.tech.client.get(`/faults/${f.id}`);
    expect(mine.status).toBe(200);
    expect(hasKey(mine.body, ['suggestedPrice', 'salePrice', 'unitPrice', 'fieldCharge'])).toBeNull();
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get('/account/field-charges')).body.count).toBe(0);
    expect((await other.post(`/account/field-charges/${row.id}/waive`, { note: 'garanti' })).status).toBe(404);
  });
});
