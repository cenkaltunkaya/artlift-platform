import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CHECKLIST } from '@artlift/shared';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, STRONG, type Client } from './helpers.js';

/**
 * Denetim 24.12.2026, backend-para-04: yılbaşı zammını seçilen sözleşmelere toplu uygulama (önizleme + onay) ve
 * geçerlilik tarihinden sonra eski fiyattan yazılmış bakımların listesi.
 */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const ALL_OK = Object.fromEntries(DEFAULT_CHECKLIST.flatMap((g) => g.items.map((i) => [i.id, 'OK'])));
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 12 };
const DECEMBER = new Date('2026-12-20T09:00:00+03:00');
const JANUARY = new Date('2027-01-05T10:00:00+03:00');

let app: INestApplication;
let owner: Client;

async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await db.connect();
  try {
    return (await db.query(text, params)).rows as T[];
  } finally {
    await db.end();
  }
}

beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: DECEMBER });
  await resetData();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
});
afterEach(() => {
  vi.useRealTimers();
});
afterAll(async () => {
  await app.close();
});

async function site(name: string, prices: string[], input: Record<string, unknown> = { startDate: '2026-01-01', endDate: '2026-12-31' }, technicianId?: string) {
  const c = (await owner.post('/customers', { name })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok', latitude: HERE.latitude, longitude: HERE.longitude })).body;
  const elevators = [];
  for (const [i] of prices.entries()) elevators.push((await owner.post('/elevators', { buildingId: b.id, name: `Asansör ${i + 1}`, ...(technicianId ? { maintenanceTechnicianId: technicianId } : {}) })).body);
  const k = await owner.post('/contracts', { customerId: c.id, ...input, elevators: elevators.map((e, i) => ({ elevatorId: e.id, monthlyPrice: prices[i] })) });
  expect(k.status).toBe(201);
  const a = await owner.post(`/contracts/${k.body.id}/activate`);
  expect(a.status).toBe(201);
  return { c, elevators, k: a.body as { id: string; number: string } };
}

async function doMaintenance(tech: Client, code: string) {
  const start = await tech.post('/maintenance/start', { code, method: 'QR', location: HERE });
  if (start.status !== 201) throw new Error(JSON.stringify(start.body));
  const done = await tech.agent
    .post(`/api/v1/maintenance/${start.body.id}/complete`)
    .set({ 'x-tenant': tech.tenant, 'x-requested-with': 'artlift' })
    .field('data', JSON.stringify({ completedAt: new Date().toISOString(), managerInformed: true, answers: ALL_OK, signerName: 'Ayşe' }))
    .attach('signature', PNG, { filename: 'imza.png', contentType: 'image/png' });
  if (done.status !== 201) throw new Error(JSON.stringify(done.body));
  return start.body.id as string;
}

describe('Toplu ücret güncelle', () => {
  it('önizleme hiçbir şey yazmaz; onay seçilen sözleşmelerin hepsine yüzdeli yeni ücreti geçerlilik tarihiyle yazar', async () => {
    const a = await site('Birinci Site', ['1000', '1500.50']);
    const b = await site('İkinci Site', ['800']);
    const body = { contractIds: [a.k.id, b.k.id], increasePercent: '35', validFrom: '2027-01-01' };

    const pre = await owner.post('/contracts/bulk-price/preview', body);
    expect(pre.status).toBe(201);
    expect(pre.body).toMatchObject({ applied: false, validFrom: '2027-01-01', skipped: [], totals: { before: '3300.50', after: '4455.68' } });
    const pa = pre.body.contracts.find((x: { contractId: string }) => x.contractId === a.k.id);
    expect(pa).toMatchObject({ number: a.k.number, monthlyBefore: '2500.50', monthlyAfter: '3375.68' });
    expect(pa.elevators.map((e: { oldPrice: string; newPrice: string }) => [e.oldPrice, e.newPrice])).toEqual([
      ['1000.00', '1350.00'],
      ['1500.50', '2025.68'],
    ]);
    // Önizleme yazmadı.
    expect((await owner.get(`/contracts/${a.k.id}`)).body.elevators[0].prices).toHaveLength(1);

    const done = await owner.post('/contracts/bulk-price', body);
    expect(done.status).toBe(201);
    expect(done.body).toMatchObject({ applied: true, totals: { after: '4455.68' } });
    const ka = (await owner.get(`/contracts/${a.k.id}`)).body;
    expect(ka.elevators[0].prices).toEqual([expect.objectContaining({ validFrom: '2026-01-01', monthlyPrice: '1000.00' }), expect.objectContaining({ validFrom: '2027-01-01', monthlyPrice: '1350.00', reason: 'CHANGE' })]);
    // Bugün (Aralık) hâlâ eski fiyat geçerli.
    expect(ka.monthlyTotal).toBe('2500.50');
    const kb = (await owner.get(`/contracts/${b.k.id}`)).body;
    expect(kb.elevators[0].prices[1]).toMatchObject({ validFrom: '2027-01-01', monthlyPrice: '1080.00' });
    // İşlem geçmişi: her sözleşmeye ayrı satır.
    const audit = await sql<{ entity_id: string }>(`SELECT entity_id FROM audit_log WHERE action = 'contract.price_change' AND after->>'bulk' = 'true'`);
    expect(audit.map((x) => x.entity_id).sort()).toEqual([a.k.id, b.k.id].sort());

    // İkinci kez aynı tarih: sözleşmeler atlanır, çift satır yazılmaz.
    const again = await owner.post('/contracts/bulk-price', body);
    expect(again.body.contracts).toEqual([]);
    expect(again.body.skipped.map((x: { reason: string }) => x.reason)).toEqual(['CONTRACT_PRICE_DATE_EXISTS', 'CONTRACT_PRICE_DATE_EXISTS']);
  });

  it('uygun olmayan sözleşme nedeniyle atlanır; diğerleri işlenir', async () => {
    const ok = await site('Açık Site', ['1000']);
    const closed = await site('Fesihli Site', ['900']);
    expect((await owner.post(`/contracts/${closed.k.id}/terminate`, { date: '2026-12-15', reason: 'Müşteri ayrıldı' })).status).toBe(201);
    const fixed = await site('Uzamayan Site', ['700'], { startDate: '2026-01-01', endDate: '2026-12-31', autoRenew: false });
    const r = await owner.post('/contracts/bulk-price', { contractIds: [ok.k.id, closed.k.id, fixed.k.id, '0197a000-0000-7000-8000-000000000001'], increasePercent: '10', validFrom: '2027-01-01' });
    expect(r.status).toBe(201);
    expect(r.body.contracts.map((x: { contractId: string }) => x.contractId)).toEqual([ok.k.id]);
    const reasons = Object.fromEntries(r.body.skipped.map((x: { contractId: string; reason: string }) => [x.contractId, x.reason]));
    expect(reasons[closed.k.id]).toBe('CONTRACT_CLOSED');
    expect(reasons[fixed.k.id]).toBe('AFTER_END');
    expect(reasons['0197a000-0000-7000-8000-000000000001']).toBe('NOT_FOUND');
    expect((await owner.get(`/contracts/${closed.k.id}`)).body.elevators[0].prices).toHaveLength(1);
  });

  it('girdi doğrulanır: sıfır yüzde, olmayan tarih ve boş liste reddedilir', async () => {
    const a = await site('Site', ['1000']);
    expect((await owner.post('/contracts/bulk-price', { contractIds: [a.k.id], increasePercent: '0', validFrom: '2027-01-01' })).status).toBe(422);
    expect((await owner.post('/contracts/bulk-price', { contractIds: [], increasePercent: '10', validFrom: '2027-01-01' })).status).toBe(422);
    expect((await owner.post('/contracts/bulk-price', { contractIds: [a.k.id], increasePercent: '10', validFrom: '01.01.2027' })).status).toBe(422);
  });

  it('sözleşme yönetme izni olmayan uygulayamaz; başka firmanın sözleşmesine dokunulmaz', async () => {
    const a = await site('Site', ['1000']);
    const body = { contractIds: [a.k.id], increasePercent: '10', validFrom: '2027-01-01' };
    const tech = await createStaff(app, owner, 'Teknisyen', '+905320001122');
    expect((await tech.client.post('/contracts/bulk-price/preview', body)).status).toBe(403);
    expect((await tech.client.post('/contracts/bulk-price', body)).status).toBe(403);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    const r = await other.post('/contracts/bulk-price', body);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ contracts: [], skipped: [{ contractId: a.k.id, reason: 'NOT_FOUND', number: null }] });
    expect((await owner.get(`/contracts/${a.k.id}`)).body.elevators[0].prices).toHaveLength(1);
  });

  it('geçerlilik tarihinden sonra eski fiyattan yazılmış bakım listelenir (zam Ocak ortasında geriye dönük girilirse)', async () => {
    const t1 = { ...(await createStaff(app, owner, 'Teknisyen', '0533 222 22 22')), phone: '0533 222 22 22' };
    const a = await site('Geç Zam Sitesi', ['1000'], { startDate: '2026-01-01', endDate: '2027-12-31' }, t1.id);
    // Aralık bakımı eski dönemde: listeye girmez.
    await doMaintenance(t1.client, a.elevators[0].code);
    vi.setSystemTime(JANUARY);
    owner = await loginAs(app, OWNER.phone, OWNER.password).catch(() => loginAs(app, OWNER.phone, STRONG));
    t1.client = await loginAs(app, t1.phone, STRONG);
    const jan = await doMaintenance(t1.client, a.elevators[0].code);
    const pre = await owner.post('/contracts/bulk-price/preview', { contractIds: [a.k.id], increasePercent: '20', validFrom: '2027-01-01' });
    expect(pre.status).toBe(201);
    expect(pre.body.oldPriceMaintenances).toEqual([expect.objectContaining({ maintenanceId: jan, completedOn: '2027-01-05', chargedPrice: '1000.00', newPrice: '1200.00', difference: '200.00', contractNumber: a.k.number })]);
    // Uygulama bakımı yeniden fiyatlamaz; liste sonuçta da döner.
    const done = await owner.post('/contracts/bulk-price', { contractIds: [a.k.id], increasePercent: '20', validFrom: '2027-01-01' });
    expect(done.body.oldPriceMaintenances).toHaveLength(1);
    const entries = ((await owner.get(`/account/entries?customerId=${a.c.id}`)).body.items as { kind: string; netAmount: string }[]).filter((e) => e.kind === 'MAINTENANCE');
    expect(entries.map((e) => e.netAmount)).toEqual(expect.arrayContaining(['1000.00']));
    expect(entries.some((e) => e.netAmount === '1200.00')).toBe(false);
  });
});
