import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, DEFAULT_CHECKLIST, istanbulDate } from '@artlift/shared';
import { PrismaService } from '../src/db/prisma.service.js';
import { contractPriceOn } from '../src/contracts/common.js';
import { ContractService } from '../src/contracts/contract.service.js';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';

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

async function sql(text: string, params: unknown[] = []) {
  const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await db.connect();
  try {
    return (await db.query(text, params)).rows;
  } finally {
    await db.end();
  }
}

async function priceOn(elevatorId: string, day: string) {
  const r = await app.get(PrismaService).tx(tenantId, (tx) => contractPriceOn(tx, elevatorId, day));
  return r ? r.price.toFixed(2) : null;
}

async function setup(count = 2) {
  const c = (await owner.post('/customers', { name: 'Gençsa Sitesi' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok', latitude: HERE.latitude, longitude: HERE.longitude })).body;
  const elevators = [];
  for (let i = 0; i < count; i++) elevators.push((await owner.post('/elevators', { buildingId: b.id, name: `Asansör ${i + 1}` })).body);
  return { c, b, elevators };
}

/** Bakım teklifi hazırla, gönder, ofis onayı. */
async function approvedMaintenanceQuote(customerId: string, lines: { elevatorId: string; unitPrice: string }[]) {
  const q = (await owner.post('/quotes', { type: 'MAINTENANCE', customerId, lines })).body;
  await owner.post(`/quotes/${q.id}/send`);
  const d = await owner.post(`/quotes/${q.id}/decision`, { decision: 'APPROVED', channel: 'PHONE', byName: 'Mehmet Yılmaz', byRole: 'BUILDING_MANAGER' });
  expect(d.body.status).toBe('APPROVED');
  return q;
}

async function manualContract(customerId: string, body: object) {
  const c = await owner.post('/contracts', { customerId, ...body });
  if (c.status !== 201) throw new Error(JSON.stringify(c.body));
  const a = await owner.post(`/contracts/${c.body.id}/activate`);
  if (a.status !== 201) throw new Error(JSON.stringify(a.body));
  return a.body;
}

describe('Teklif → sözleşme', () => {
  it('onaylı bakım teklifi bir kez sözleşmeye dönüşür; asansörün tek aktif sözleşmesi olur', async () => {
    const { c, elevators } = await setup();
    const [e1, e2] = elevators;
    const q = await approvedMaintenanceQuote(c.id, [
      { elevatorId: e1.id, unitPrice: '1000' },
      { elevatorId: e2.id, unitPrice: '1500' },
    ]);
    const conv = await owner.post(`/quotes/${q.id}/convert`, { startDate: '2026-01-01' });
    expect(conv.status).toBe(201);
    expect(conv.body.renewal).toBe(false);
    expect(conv.body.quote).toMatchObject({ status: 'CONVERTED', contract: { id: conv.body.contract.id } });
    const contract = (await owner.get(`/contracts/${conv.body.contract.id}`)).body;
    expect(contract).toMatchObject({ status: 'ACTIVE', source: 'QUOTE', startDate: '2026-01-01', endDate: '2026-12-31', autoRenew: true, elevatorCount: 2, monthlyTotal: '2500.00', quoteId: q.id });
    expect(contract.elevators.map((x: { elevator: { id: string }; currentPrice: string }) => [x.elevator.id, x.currentPrice])).toEqual([
      [e1.id, '1000.00'],
      [e2.id, '1500.00'],
    ]);
    expect((await owner.post(`/quotes/${q.id}/convert`)).body.code).toBe('QUOTE_ALREADY_CONVERTED');

    // Aynı asansör için ikinci aktif sözleşme açılamaz (açık hata, asansör kodu ile).
    const q2 = await approvedMaintenanceQuote(c.id, [{ elevatorId: e1.id, unitPrice: '900' }]);
    const dup = await owner.post(`/quotes/${q2.id}/convert`);
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('CONTRACT_ELEVATOR_HAS_ACTIVE');
    expect(dup.body.meta.elevators[0]).toMatchObject({ code: e1.code, contractNumber: contract.number });
    expect((await owner.get(`/quotes/${q2.id}`)).body.status).toBe('APPROVED');
    const manual = await owner.post('/contracts', { customerId: c.id, startDate: '2026-06-01', elevators: [{ elevatorId: e2.id, monthlyPrice: '1' }] });
    expect(manual.body).toMatchObject({ status: 'DRAFT', source: 'MANUAL', endDate: '2027-05-31' });
    expect((await owner.post(`/contracts/${manual.body.id}/activate`)).body.code).toBe('CONTRACT_ELEVATOR_HAS_ACTIVE');
    await expect(sql(`UPDATE contract_elevator SET active = true WHERE contract_id = $1`, [manual.body.id])).rejects.toThrow(/contract_elevator_one_active/);

    // Revizyon/montaj onaylanınca "iş emri bekliyor" listesine düşer, iş emri ile dönüşür (doğrudan dönüştürme reddedilir).
    const rev = (await owner.post('/quotes', { type: 'REVISION', customerId: c.id, lines: [{ name: 'Kabin revizyonu', unitPrice: '50000' }] })).body;
    await owner.post(`/quotes/${rev.id}/send`);
    await owner.post(`/quotes/${rev.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' });
    expect((await owner.get('/quotes?view=work_order_pending')).body.items.map((i: { id: string }) => i.id)).toEqual([rev.id]);
    expect((await owner.post(`/quotes/${rev.id}/convert`)).body.code).toBe('QUOTE_USE_WORK_ORDER');

    // Bakım teklifi asansörsüz gönderilemez.
    const empty = (await owner.post('/quotes', { type: 'MAINTENANCE', customerId: c.id, lines: [{ name: 'Genel', unitPrice: '1' }] })).body;
    expect((await owner.post(`/quotes/${empty.id}/send`)).body.code).toBe('QUOTE_MAINTENANCE_NEEDS_ELEVATOR');
  });

  it('yetkiler: teknisyen ve bina yöneticisi sözleşme göremez; ofis yönetir; başka firma göremez', async () => {
    const { c, elevators } = await setup(1);
    const k = await manualContract(c.id, { startDate: '2026-01-01', elevators: [{ elevatorId: elevators[0].id, monthlyPrice: '1000' }] });
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    for (const url of ['/contracts', `/contracts/${k.id}`, '/contracts/uncovered-elevators']) expect((await tech.client.get(url)).status, url).toBe(403);
    expect((await tech.client.post('/contracts/generate-liftdesk')).status).toBe(403);
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    // Liftdesk'ten toplu sözleşme üretimi ayrı izinle (contract.import): ofiste açık (19.12.2026 Cenk), teknisyende yok.
    expect((await office.client.get('/contracts/generate-liftdesk/preview')).status).toBe(200);
    // Rolden izin kaldırılınca ofis ön izleyemez de.
    const rid = ((await owner.get('/roles')).body as { id: string; name: string }[]).find((r) => r.name === 'Ofis Personeli')!.id;
    const role = (await owner.get(`/roles/${rid}`)).body;
    expect((await owner.patch(`/roles/${rid}`, { ...role, permissions: role.permissions.filter((p: string) => p !== 'contract.import') })).status).toBe(200);
    const office2 = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 45');
    expect((await office2.client.get('/contracts/generate-liftdesk/preview')).status).toBe(403);
    expect((await office2.client.post('/contracts/generate-liftdesk', { token: '0'.repeat(32) })).status).toBe(403);
    expect((await tech.client.get('/contracts/generate-liftdesk/preview')).status).toBe(403);
    expect((await office.client.get(`/contracts/${k.id}`)).status).toBe(200);
    expect((await office.client.post(`/contracts/${k.id}/prices`, { validFrom: '2026-07-01', prices: [{ contractElevatorId: k.elevators[0].id, monthlyPrice: '1100' }] })).status).toBe(201);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get(`/contracts/${k.id}`)).status).toBe(404);
    expect((await other.get('/contracts')).body.items).toHaveLength(0);
    expect((await other.post(`/contracts/${k.id}/terminate`, { date: '2026-12-01', reason: 'Deneme' })).status).toBe(404);
  });
});

describe('Fiyat geçmişi ve bakım ücreti', () => {
  it('fiyat üzerine yazılmaz; bakım, yapıldığı gündeki fiyatı alır (30 Aralık eski, 2 Ocak yeni)', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const { c, elevators } = await setup(2);
    const [e1, e2] = elevators;
    await owner.patch(`/elevators/${e1.id}`, { version: e1.version, maintenanceTechnicianId: tech.id });
    const k = await manualContract(c.id, { startDate: '2026-01-01', endDate: '2027-12-31', elevators: [{ elevatorId: e1.id, monthlyPrice: '1000' }] });
    const ceId = k.elevators[0].id;
    const changed = await owner.post(`/contracts/${k.id}/prices`, { validFrom: '2027-01-01', prices: [{ contractElevatorId: ceId, monthlyPrice: '1200' }] });
    expect(changed.status).toBe(201);
    expect(changed.body.elevators[0].prices.map((p: { validFrom: string; monthlyPrice: string }) => [p.validFrom, p.monthlyPrice])).toEqual([
      ['2026-01-01', '1000.00'],
      ['2027-01-01', '1200.00'],
    ]);
    expect((await owner.post(`/contracts/${k.id}/prices`, { validFrom: '2027-01-01', prices: [{ contractElevatorId: ceId, monthlyPrice: '1300' }] })).body.code).toBe('CONTRACT_PRICE_DATE_EXISTS');
    // Fiyat satırı veritabanında da değiştirilemez (yalnızca eklenir).
    await expect(
      app.get(PrismaService).tx(tenantId, (tx) => tx.$executeRaw`UPDATE contract_price SET monthly_price = 1 WHERE contract_elevator_id = ${ceId}::uuid`),
    ).rejects.toThrow(/permission denied/);

    expect(await priceOn(e1.id, '2026-12-30')).toBe('1000.00');
    expect(await priceOn(e1.id, '2027-01-02')).toBe('1200.00');
    expect(await priceOn(e1.id, '2025-12-31')).toBeNull();
    expect(await priceOn(e1.id, '2028-01-01')).toBeNull();
    expect(await priceOn(e2.id, '2026-12-30')).toBeNull();

    // Bakım tamamlanınca o günün sözleşme fiyatı yazılır.
    const start = await tech.client.post('/maintenance/start', { code: e1.code, method: 'QR', location: HERE });
    expect(start.status).toBe(201);
    const done = await tech.client.agent
      .post(`/api/v1/maintenance/${start.body.id}/complete`)
      .set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' })
      .field('data', JSON.stringify({ completedAt: new Date().toISOString(), managerInformed: true, answers: ALL_OK, signatureMissingReason: 'Yönetici yoktu' }));
    expect(done.status).toBe(201);
    const day = istanbulDate();
    const expected = day > '2027-12-31' ? null : day >= '2027-01-01' ? 1200 : 1000;
    expect((await owner.get(`/maintenance/${start.body.id}`)).body.price).toBe(expected);

    // Sözleşmesi olmayan asansörde geçiş dönemi için Liftdesk değeri kullanılır.
    await sql(`UPDATE elevator SET import_data = '{"maintenancePrice": "850.00"}'::jsonb, maintenance_technician_id = $2 WHERE id = $1`, [e2.id, tech.id]);
    const s2 = await tech.client.post('/maintenance/start', { code: e2.code, method: 'QR', location: HERE });
    await tech.client.agent
      .post(`/api/v1/maintenance/${s2.body.id}/complete`)
      .set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' })
      .field('data', JSON.stringify({ completedAt: new Date().toISOString(), managerInformed: true, answers: ALL_OK, signatureMissingReason: 'Yönetici yoktu' }));
    expect((await owner.get(`/maintenance/${s2.body.id}`)).body.price).toBe(850);
  });

  it('asansör çıkarma, fesih (arşiv önerisi) ve sözleşmesiz asansör listesi', async () => {
    const { c, elevators } = await setup(3);
    const [e1, e2, e3] = elevators;
    const k = await manualContract(c.id, { startDate: '2026-01-01', elevators: [{ elevatorId: e1.id, monthlyPrice: '1000' }, { elevatorId: e2.id, monthlyPrice: '1000' }] });
    expect((await owner.get('/contracts/uncovered-elevators')).body.map((e: { id: string }) => e.id)).toEqual([e3.id]);
    const removed = await owner.post(`/contracts/${k.id}/elevators/${k.elevators[1].id}/remove`, { date: '2026-06-01' });
    expect(removed.body.elevatorCount).toBe(1);
    expect(await priceOn(e2.id, '2026-05-31')).toBe('1000.00');
    expect(await priceOn(e2.id, '2026-06-01')).toBeNull();
    const added = await owner.post(`/contracts/${k.id}/elevators`, { elevatorId: e3.id, monthlyPrice: '700', validFrom: '2026-02-01' });
    expect(added.body.elevatorCount).toBe(2);
    expect((await owner.post(`/contracts/${k.id}/elevators`, { elevatorId: e3.id, monthlyPrice: '700' })).body.code).toBe('CONTRACT_ELEVATOR_EXISTS');

    const term = await owner.post(`/contracts/${k.id}/terminate`, { date: '2026-11-30', reason: 'Bina yıkılacak' });
    expect(term.body).toMatchObject({ status: 'TERMINATED', terminatedOn: '2026-11-30', terminationReason: 'Bina yıkılacak' });
    expect(term.body.suggestArchiveElevatorIds.sort()).toEqual([e1.id, e3.id].sort());
    expect((await owner.get(`/elevators/${e1.id}`)).body.archivedAt).toBeNull();
    expect(await priceOn(e1.id, '2026-11-30')).toBe('1000.00');
    expect(await priceOn(e1.id, '2026-12-01')).toBeNull();
    const uncovered = (await owner.get('/contracts/uncovered-elevators')).body;
    expect(uncovered).toHaveLength(3);
    expect(uncovered.find((e: { id: string }) => e.id === e1.id).lastContract).toMatchObject({ number: k.number, status: 'TERMINATED' });
    // Feshedilen sözleşmedeki asansör yeni sözleşmeye girebilir.
    expect((await manualContract(c.id, { startDate: '2026-12-01', elevators: [{ elevatorId: e1.id, monthlyPrice: '1100' }] })).status).toBe('ACTIVE');
    const audit = await owner.get(`/audit-logs?entityType=contract&entityId=${k.id}`);
    expect(audit.body.items.map((i: { action: string }) => i.action)).toEqual(expect.arrayContaining(['contract.create', 'contract.activate', 'contract.remove_elevator', 'contract.add_elevator', 'contract.terminate']));
  });
});

describe('Günlük tarama ve yenileme', () => {
  it('kendiliğinden uzayan sözleşme aynı fiyatla 1 yıl uzar, uzamayan süresi dolar; bitişe 30 gün kala bir kez uyarı', async () => {
    const { c, elevators } = await setup(3);
    const [e1, e2, e3] = elevators;
    const a = await manualContract(c.id, { startDate: '2026-01-01', endDate: '2026-12-31', elevators: [{ elevatorId: e1.id, monthlyPrice: '1000' }] });
    const b = await manualContract(c.id, { startDate: '2026-01-01', endDate: '2026-12-31', autoRenew: false, elevators: [{ elevatorId: e2.id, monthlyPrice: '900' }] });
    const k = await manualContract(c.id, { startDate: '2026-02-01', endDate: '2027-01-20', elevators: [{ elevatorId: e3.id, monthlyPrice: '800' }] });
    const scan = app.get(ContractService);
    const now = new Date('2027-01-02T09:00:00Z');
    expect(await scan.dailyScan(now)).toEqual({ renewed: 1, expired: 1, warned: 1 });
    expect((await owner.get(`/contracts/${a.id}`)).body).toMatchObject({ status: 'ACTIVE', endDate: '2027-12-31' });
    expect(await priceOn(e1.id, '2027-06-01')).toBe('1000.00');
    expect((await owner.get(`/contracts/${b.id}`)).body.status).toBe('EXPIRED');
    // Süresi bitmiş sözleşmenin asansörü "sözleşmesiz" listesinde; bakım listesine girmeye devam eder.
    expect((await owner.get('/contracts/uncovered-elevators')).body.map((e: { id: string }) => e.id)).toEqual([e2.id]);
    const notes = (await owner.get('/notifications')).body.items.filter((n: { type: string }) => n.type === 'contract.expiring');
    expect(notes).toHaveLength(1);
    expect(notes[0].data).toMatchObject({ number: k.number, endDate: '2027-01-20' });
    expect(await scan.dailyScan(now)).toEqual({ renewed: 0, expired: 0, warned: 0 });
    // "Bitişi yaklaşanlar" listesi (bugüne göre).
    const today = istanbulDate();
    const soon = await manualContract(c.id, { startDate: addDays(today, -100), endDate: addDays(today, 10), elevators: [] }).catch(() => null);
    expect(soon).toBeNull(); // asansörsüz sözleşme aktifleşmez
    const e4 = (await owner.post('/elevators', { buildingId: elevators[0].buildingId, name: 'Asansör 4' })).body;
    const d = await manualContract(c.id, { startDate: addDays(today, -100), endDate: addDays(today, 10), elevators: [{ elevatorId: e4.id, monthlyPrice: '600' }] });
    const expiring = (await owner.get('/contracts?expiringWithin=30')).body.items;
    expect(expiring.map((x: { id: string }) => x.id)).toContain(d.id);
    expect(expiring.map((x: { id: string }) => x.id)).not.toContain(a.id);
    expect(expiring.find((x: { id: string }) => x.id === d.id).daysToEnd).toBe(10);
    const audit = await owner.get(`/audit-logs?entityType=contract&entityId=${a.id}`);
    expect(audit.body.items.find((i: { action: string }) => i.action === 'contract.auto_renew').after).toEqual({ endDate: '2027-12-31' });
  });

  it('yenileme teklifi yüzde artışla; onaylanınca yeni fiyat yeni dönem başından geçerli, yeni sözleşme açılmaz', async () => {
    const { c, elevators } = await setup(2);
    const [e1, e2] = elevators;
    const k = await manualContract(c.id, { startDate: '2026-01-01', endDate: '2026-12-31', elevators: [{ elevatorId: e1.id, monthlyPrice: '1000' }, { elevatorId: e2.id, monthlyPrice: '1500' }] });
    const r = await owner.post('/contracts/renewal-quotes', { contractIds: [k.id], increasePercent: '12.5' });
    expect(r.status).toBe(201);
    expect(r.body.created).toHaveLength(1);
    expect(r.body.created[0]).toMatchObject({ contractId: k.id, periodStart: '2027-01-01' });
    const qid = r.body.created[0].quoteId;
    const q = (await owner.get(`/quotes/${qid}`)).body;
    expect(q).toMatchObject({ type: 'MAINTENANCE', status: 'DRAFT', renewalPeriodStart: '2027-01-01', contract: { id: k.id } });
    expect(q.lines.map((l: { elevator: { id: string }; unitPrice: string }) => [l.elevator.id, l.unitPrice])).toEqual([
      [e1.id, '1125.00'],
      [e2.id, '1687.50'],
    ]);
    expect((await owner.post('/contracts/renewal-quotes', { contractIds: [k.id], increasePercent: '10' })).body.skipped[0]).toMatchObject({ contractId: k.id, reason: 'OPEN_RENEWAL_QUOTE' });

    await owner.post(`/quotes/${qid}/send`);
    await owner.post(`/quotes/${qid}/decision`, { decision: 'APPROVED', channel: 'PHONE', byName: 'Mehmet Yılmaz', byRole: 'BUILDING_MANAGER' });
    const conv = await owner.post(`/quotes/${qid}/convert`);
    expect(conv.status).toBe(201);
    expect(conv.body).toMatchObject({ renewal: true, contract: { id: k.id } });
    const after = (await owner.get(`/contracts/${k.id}`)).body;
    expect(after).toMatchObject({ status: 'ACTIVE', endDate: '2027-12-31' });
    expect(after.elevators[0].prices.map((p: { validFrom: string; monthlyPrice: string; reason: string }) => [p.validFrom, p.monthlyPrice, p.reason])).toEqual([
      ['2026-01-01', '1000.00', 'INITIAL'],
      ['2027-01-01', '1125.00', 'RENEWAL'],
    ]);
    expect(await priceOn(e1.id, '2026-12-31')).toBe('1000.00');
    expect(await priceOn(e2.id, '2027-01-05')).toBe('1687.50');
    expect((await owner.get('/contracts')).body.items).toHaveLength(1);
    expect((await owner.get(`/audit-logs?entityType=contract&entityId=${k.id}`)).body.items.map((i: { action: string }) => i.action)).toContain('contract.renew');
  });
});

describe('Yenileme teklifinde iç maliyet', () => {
  it('sözleşmeyi doğuran teklifin kalem maliyeti yenileme teklifine taşınır (maliyetler birim/ay başına, olduğu gibi)', async () => {
    const { c, elevators } = await setup(2);
    const [e1, e2] = elevators;
    const q = (
      await owner.post('/quotes', {
        type: 'MAINTENANCE',
        customerId: c.id,
        lines: [
          { elevatorId: e1.id, quantity: '1', unitPrice: '1000', unitCost: '600' },
          { elevatorId: e2.id, quantity: '12', unitPrice: '1500', laborCost: '100' },
        ],
      })
    ).body;
    await owner.post(`/quotes/${q.id}/send`);
    await owner.post(`/quotes/${q.id}/decision`, { decision: 'APPROVED', channel: 'PHONE', byName: 'Mehmet Yılmaz', byRole: 'BUILDING_MANAGER' });
    const conv = await owner.post(`/quotes/${q.id}/convert`, { startDate: '2026-01-01' });
    expect(conv.status).toBe(201);
    const r = await owner.post('/contracts/renewal-quotes', { contractIds: [conv.body.contract.id], increasePercent: '10' });
    const renewal = (await owner.get(`/quotes/${r.body.created[0].quoteId}`)).body;
    expect(renewal.lines.map((l: { elevator: { id: string }; unitCost: string | null; laborCost: string | null }) => [l.elevator.id, l.unitCost, l.laborCost])).toEqual([
      [e1.id, '600.00', null],
      [e2.id, null, '100.00'],
    ]);
    // 1100 − 600 + 1650 − 100 = 2050 kâr
    expect(renewal.totals).toMatchObject({ cost: '700.00', profit: '2050.00' });
  });
});

describe("Liftdesk'ten sözleşme üretimi", () => {
  it('aynı cari ve tarihler tek sözleşmede; eksikler raporlanır; tekrar çalıştırmak mükerrer açmaz', async () => {
    const { c, elevators } = await setup(4);
    const [e1, e2, e3, e4] = elevators;
    const other = (await owner.post('/customers', { name: 'Başka Cari' })).body;
    const ob = (await owner.post('/buildings', { customerId: other.id, name: 'Başka Bina' })).body;
    const e5 = (await owner.post('/elevators', { buildingId: ob.id, name: 'Başka Asansör' })).body;
    const set = (id: string, data: object) => sql(`UPDATE elevator SET import_data = $1::jsonb WHERE id = $2`, [JSON.stringify({ source: 'liftdesk', ...data }), id]);
    await set(e1.id, { contractStart: '2026-03-01', contractEnd: '2027-02-28', maintenancePrice: '1250.00' });
    await set(e2.id, { contractStart: '2026-03-01', contractEnd: '2027-02-28', maintenancePrice: '900.00' });
    await set(e3.id, { contractStart: '2026-05-01', contractEnd: null, maintenancePrice: null });
    await set(e4.id, { contractStart: null, contractEnd: '2027-01-01', maintenancePrice: '500.00' });
    await set(e5.id, { contractStart: '2026-03-01', contractEnd: '2027-02-28', maintenancePrice: '700.00' });

    // Önce ön izleme: kayıt açmaz; kaç sözleşme, hangi cariler, aylık tutarlar.
    const pre = await owner.get('/contracts/generate-liftdesk/preview');
    expect(pre.status).toBe(200);
    expect(pre.body).toMatchObject({ contractCount: 3, elevatorCount: 4, customerCount: 2, monthlyTotal: '2850.00', missingPriceCount: 1, alreadyGenerated: 0 });
    expect(pre.body.token).toMatch(/^[a-f0-9]{32}$/);
    expect(pre.body.contracts.find((x: { customer: string; elevatorCount: number }) => x.customer === c.name && x.elevatorCount === 2)).toMatchObject({ monthlyTotal: '2150.00', startDate: '2026-03-01' });
    expect(pre.body.missingData).toEqual([expect.objectContaining({ elevatorId: e4.id, reason: 'MISSING_START' })]);
    expect((await owner.get('/contracts')).body.items).toHaveLength(0);
    // Onaysız (imzasız) istek reddedilir; ön izlemeden sonra veri değiştiyse yeniden ön izleme istenir.
    expect((await owner.post('/contracts/generate-liftdesk')).status).toBe(422);
    await set(e5.id, { contractStart: '2026-03-01', contractEnd: '2027-02-28', maintenancePrice: '750.00' });
    const stale = await owner.post('/contracts/generate-liftdesk', { token: pre.body.token });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('LIFTDESK_PLAN_CHANGED');
    expect((await owner.get('/contracts')).body.items).toHaveLength(0);
    await set(e5.id, { contractStart: '2026-03-01', contractEnd: '2027-02-28', maintenancePrice: '700.00' });

    const r = await owner.post('/contracts/generate-liftdesk', { token: pre.body.token });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ created: 3, elevatorCount: 4, alreadyGenerated: 0, hasActiveContract: [] });
    expect(r.body.missingData).toEqual([expect.objectContaining({ elevatorId: e4.id, code: e4.code, reason: 'MISSING_START', customer: c.name })]);
    expect(r.body.missingPrice).toEqual([expect.objectContaining({ elevatorId: e3.id, code: e3.code })]);
    const grouped = r.body.contracts.find((x: { customer: string; elevatorCount: number }) => x.customer === c.name && x.elevatorCount === 2);
    expect(grouped).toMatchObject({ startDate: '2026-03-01', endDate: '2027-02-28' });
    expect(r.body.contracts.find((x: { elevatorCount: number; customer: string }) => x.customer === c.name && x.elevatorCount === 1)).toMatchObject({ startDate: '2026-05-01', endDate: '2027-04-30' });
    const k = (await owner.get(`/contracts/${grouped.id}`)).body;
    expect(k).toMatchObject({ source: 'LIFTDESK', status: 'ACTIVE', monthlyTotal: '2150.00' });
    expect(await priceOn(e1.id, '2026-04-01')).toBe('1250.00');
    expect(await priceOn(e3.id, '2026-06-01')).toBeNull();
    expect((await owner.get('/contracts?source=LIFTDESK')).body.items).toHaveLength(3);

    const pre2 = (await owner.get('/contracts/generate-liftdesk/preview')).body;
    expect(pre2).toMatchObject({ contractCount: 0, alreadyGenerated: 4 });
    const again = await owner.post('/contracts/generate-liftdesk', { token: pre2.token });
    expect(again.body).toMatchObject({ created: 0, elevatorCount: 0, alreadyGenerated: 4 });
    expect((await owner.get('/contracts')).body.items).toHaveLength(3);
  });
});
