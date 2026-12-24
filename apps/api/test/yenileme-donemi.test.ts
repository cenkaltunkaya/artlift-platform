import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, defaultContractEnd, istanbulDate } from '@artlift/shared';
import { PrismaService } from '../src/db/prisma.service.js';
import { contractPriceOn } from '../src/contracts/common.js';
import { ContractService, renewalPeriodStart } from '../src/contracts/contract.service.js';
import { loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';

/**
 * Denetim 24.12.2026, backend-para-03: sözleşme kendiliğinden uzadıktan sonra açılan yenileme (zam) teklifi
 * bir yıl sonraya tarihleniyordu (2 Ocak 2027'de açılan teklif 01.01.2028 başlangıçlı).
 */
describe('renewalPeriodStart (kural)', () => {
  const base = { status: 'ACTIVE', priceDates: ['2026-01-01'] };
  it('yılbaşı öncesi, uzamamış: bitişin ertesi günü', () => {
    expect(renewalPeriodStart({ ...base, endDate: '2026-12-31', autoRenewedFrom: null, day: '2026-12-24' })).toBe('2027-01-01');
  });
  it('yılbaşı sonrası, tarama henüz çalışmamış (bitiş geçmiş): bitişin ertesi günü', () => {
    expect(renewalPeriodStart({ ...base, endDate: '2026-12-31', autoRenewedFrom: null, day: '2027-01-01' })).toBe('2027-01-01');
  });
  it('yılbaşı sonrası, kendiliğinden uzamış: içinde bulunulan dönemin başı (bir yıl sonrası değil)', () => {
    expect(renewalPeriodStart({ ...base, endDate: '2027-12-31', autoRenewedFrom: '2027-01-01', day: '2027-01-02' })).toBe('2027-01-01');
    expect(renewalPeriodStart({ ...base, endDate: '2027-12-31', autoRenewedFrom: '2027-01-01', day: '2027-01-01' })).toBe('2027-01-01');
    expect(renewalPeriodStart({ ...base, endDate: '2027-12-31', autoRenewedFrom: '2027-01-01', day: '2027-03-15' })).toBe('2027-01-01');
  });
  it('kendiliğinden uzamış ama dönemin ikinci yarısı: bir sonraki dönem başı', () => {
    expect(renewalPeriodStart({ ...base, endDate: '2027-12-31', autoRenewedFrom: '2027-01-01', day: '2027-07-03' })).toBe('2028-01-01');
    expect(renewalPeriodStart({ ...base, endDate: '2027-12-31', autoRenewedFrom: '2027-01-01', day: '2027-12-05' })).toBe('2028-01-01');
  });
  it('uzayan dönem için ücret zaten belirlenmiş (ücret değişikliği / yenileme): bir sonraki dönem başı', () => {
    expect(renewalPeriodStart({ status: 'ACTIVE', priceDates: ['2026-01-01', '2027-01-01'], endDate: '2027-12-31', autoRenewedFrom: '2027-01-01', day: '2027-01-02' })).toBe('2028-01-01');
    expect(renewalPeriodStart({ status: 'ACTIVE', priceDates: ['2026-01-01', '2027-02-01'], endDate: '2027-12-31', autoRenewedFrom: '2027-01-01', day: '2027-02-10' })).toBe('2028-01-01');
  });
  it('uzamayan sözleşme süresi dolmuş: bitişin ertesi günü', () => {
    expect(renewalPeriodStart({ ...base, status: 'EXPIRED', endDate: '2026-12-31', autoRenewedFrom: null, day: '2027-01-02' })).toBe('2027-01-01');
  });
  it('saklanan dönem başı bugünkü bitişle tutmuyorsa (bitiş elle değişmiş) kullanılmaz', () => {
    expect(renewalPeriodStart({ ...base, endDate: '2028-06-30', autoRenewedFrom: '2027-01-01', day: '2027-01-02' })).toBe('2028-07-01');
  });
  it('yıl ortasında biten sözleşme ve artık yıl', () => {
    expect(renewalPeriodStart({ ...base, endDate: '2028-02-29', autoRenewedFrom: '2027-03-01', day: '2027-03-03' })).toBe('2027-03-01');
    expect(renewalPeriodStart({ ...base, endDate: '2029-02-28', autoRenewedFrom: '2028-02-29', day: '2028-03-03' })).toBe('2028-02-29');
  });
});

describe('Yenileme teklifi dönem başı (uçtan uca)', () => {
  let app: INestApplication;
  let owner: Client;
  let tenantId: string;
  const today = istanbulDate();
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

  async function contract(body: { startDate: string; endDate: string; autoRenew?: boolean }, price = '1000') {
    const c = (await owner.post('/customers', { name: 'Yılbaşı Sitesi' })).body;
    const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok' })).body;
    const e = (await owner.post('/elevators', { buildingId: b.id, name: 'Asansör 1' })).body;
    const k = await owner.post('/contracts', { customerId: c.id, ...body, elevators: [{ elevatorId: e.id, monthlyPrice: price }] });
    expect(k.status).toBe(201);
    const act = await owner.post(`/contracts/${k.body.id}/activate`);
    expect(act.status).toBe(201);
    return { id: k.body.id as string, elevatorId: e.id as string, contractElevatorId: act.body.elevators[0].id as string };
  }
  const renewal = async (id: string, percent = '40') => {
    const r = await owner.post('/contracts/renewal-quotes', { contractIds: [id], increasePercent: percent });
    expect(r.status).toBe(201);
    expect(r.body.created).toHaveLength(1);
    return r.body.created[0] as { quoteId: string; periodStart: string };
  };
  const priceOn = async (elevatorId: string, day: string) => {
    const r = await app.get(PrismaService).tx(tenantId, (tx) => contractPriceOn(tx, elevatorId, day));
    return r ? r.price.toFixed(2) : null;
  };

  it('bitişten önce (uzamamış): yeni fiyat bitişin ertesi gününden', async () => {
    const k = await contract({ startDate: addDays(today, -300), endDate: addDays(today, 20) });
    expect((await renewal(k.id)).periodStart).toBe(addDays(today, 21));
  });

  it('kendiliğinden uzadıktan sonra: yeni fiyat içinde bulunulan dönemin başından; onaylanınca bugünkü bakım yeni fiyattan', async () => {
    // Sözleşme evvelsi gün bitti; tarama dün başlayan döneme uzatır ("31.12'de bitti, 2 Ocak'tayız" durumu).
    const oldEnd = addDays(today, -2);
    const periodStart = addDays(today, -1);
    const k = await contract({ startDate: addDays(oldEnd, -364), endDate: oldEnd });
    expect(await app.get(ContractService).dailyScan(new Date())).toMatchObject({ renewed: 1, expired: 0 });
    const newEnd = defaultContractEnd(periodStart);
    expect((await owner.get(`/contracts/${k.id}`)).body).toMatchObject({ status: 'ACTIVE', endDate: newEnd });

    const r = await renewal(k.id);
    expect(r.periodStart).toBe(periodStart);
    expect((await owner.get(`/quotes/${r.quoteId}`)).body).toMatchObject({ renewalPeriodStart: periodStart, status: 'DRAFT' });

    await owner.post(`/quotes/${r.quoteId}/send`);
    await owner.post(`/quotes/${r.quoteId}/decision`, { decision: 'APPROVED', channel: 'PHONE', byName: 'Mehmet Yılmaz', byRole: 'BUILDING_MANAGER' });
    const conv = await owner.post(`/quotes/${r.quoteId}/convert`);
    expect(conv.status).toBe(201);
    const after = (await owner.get(`/contracts/${k.id}`)).body;
    // Bitiş bir yıl daha ileri gitmez; fiyat satırı dönem başından.
    expect(after).toMatchObject({ status: 'ACTIVE', endDate: newEnd });
    expect(after.elevators[0].prices.map((p: { validFrom: string; monthlyPrice: string; reason: string }) => [p.validFrom, p.monthlyPrice, p.reason])).toEqual([
      [addDays(oldEnd, -364), '1000.00', 'INITIAL'],
      [periodStart, '1400.00', 'RENEWAL'],
    ]);
    expect(await priceOn(k.elevatorId, today)).toBe('1400.00');
    expect(await priceOn(k.elevatorId, oldEnd)).toBe('1000.00');
    // Bu dönem artık fiyatlandı: sıradaki yenileme teklifi bir sonraki dönem başına.
    expect((await renewal(k.id, '10')).periodStart).toBe(addDays(newEnd, 1));
  });

  it('kendiliğinden uzamış ama dönemin ikinci yarısında: bir sonraki dönem başı', async () => {
    const oldEnd = addDays(today, -250);
    const k = await contract({ startDate: addDays(oldEnd, -364), endDate: oldEnd });
    await app.get(ContractService).dailyScan(new Date());
    const end = (await owner.get(`/contracts/${k.id}`)).body.endDate as string;
    expect(end).toBe(defaultContractEnd(addDays(oldEnd, 1)));
    expect((await renewal(k.id)).periodStart).toBe(addDays(end, 1));
  });

  it('uzayan dönemde "Ücret değişikliği" girilmişse: bir sonraki dönem başı (aynı güne ikinci fiyat yazılmaz)', async () => {
    const oldEnd = addDays(today, -2);
    const k = await contract({ startDate: addDays(oldEnd, -364), endDate: oldEnd });
    await app.get(ContractService).dailyScan(new Date());
    const ch = await owner.post(`/contracts/${k.id}/prices`, { validFrom: addDays(today, -1), prices: [{ contractElevatorId: k.contractElevatorId, monthlyPrice: '1300' }] });
    expect(ch.status).toBe(201);
    const end = (await owner.get(`/contracts/${k.id}`)).body.endDate as string;
    expect((await renewal(k.id)).periodStart).toBe(addDays(end, 1));
  });

  it('uzamayan sözleşme süresi dolduktan sonra: bitişin ertesi günü (değişmedi)', async () => {
    const oldEnd = addDays(today, -2);
    const k = await contract({ startDate: addDays(oldEnd, -364), endDate: oldEnd, autoRenew: false });
    expect(await app.get(ContractService).dailyScan(new Date())).toMatchObject({ renewed: 0, expired: 1 });
    expect((await owner.get(`/contracts/${k.id}`)).body.status).toBe('EXPIRED');
    expect((await renewal(k.id)).periodStart).toBe(addDays(today, -1));
  });
});
