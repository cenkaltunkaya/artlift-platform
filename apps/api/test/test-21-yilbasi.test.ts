import type { INestApplication } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CHECKLIST, DEFAULT_WORK_HOURS, istanbulDate, periodOf } from '@artlift/shared';
import { createStaff, loginAs, OWNER, resetData, startApp, STRONG, type Client } from './helpers.js';
import { MOMENTS, resetClock, setClock } from './clock.js';

/**
 * Denetim 24.12.2026, test-21: program saati ayarlanarak yıl sonu ve ay sonu senaryoları (hepsi Türkiye saati).
 * Saat `test/clock.ts` ile tek yerden ayarlanır. Veritabanı saati ileri alınamadığı için burada yalnız programın
 * hesapladığı değerler sınanır: belge numarası yılı, "bugün", bakım dönemi, cari kayıt tarihi, oturumun sürmesi.
 */
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const ALL_OK = Object.fromEntries(DEFAULT_CHECKLIST.flatMap((g) => g.items.map((i) => [i.id, 'OK'])));

let app: INestApplication;
let owner: Client;
beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  await resetData();
});
afterEach(() => {
  resetClock();
});
afterAll(async () => {
  await app.close();
});

async function setup() {
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  await owner.put('/settings/work-hours', { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map(() => ({ open: true, start: '00:00', end: '23:59' })) });
  const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  const c = (await owner.post('/customers', { name: 'Gençsa Sitesi', phone: '0532 111 00 00' })).body as { id: string };
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok', latitude: HERE.latitude, longitude: HERE.longitude })).body as { id: string };
  const e = (await owner.post('/elevators', { buildingId: b.id, name: 'A Asansör', maintenanceTechnicianId: tech.id })).body as { id: string; code: string };
  return { tech, c, b, e };
}

async function maintain(tech: Client, code: string) {
  const start = await tech.post('/maintenance/start', { code, method: 'QR', location: HERE });
  if (start.status !== 201) return start;
  return tech.agent
    .post(`/api/v1/maintenance/${start.body.id}/complete`)
    .set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' })
    .field('data', JSON.stringify({ completedAt: new Date().toISOString(), managerInformed: true, answers: ALL_OK, signerName: 'Ceren Yılmaz' }))
    .attach('signature', PNG, { filename: 'imza.png', contentType: 'image/png' });
}

describe('test-21 Saat yardımcısı', () => {
  it('yalnız program saatini değiştirir; "bugün" ve dönem Türkiye saatine göre hesaplanır', () => {
    setClock(MOMENTS.newYearEve);
    expect(istanbulDate()).toBe('2026-12-31');
    expect(periodOf(new Date())).toBe('2026-12');
    setClock(MOMENTS.newYear);
    // UTC'ye göre hâlâ 31 Aralık 21:02; Türkiye'de yeni yıl.
    expect(new Date().toISOString().slice(0, 10)).toBe('2026-12-31');
    expect(istanbulDate()).toBe('2027-01-01');
    expect(periodOf(new Date())).toBe('2027-01');
    setClock(MOMENTS.februaryEnd);
    expect(istanbulDate()).toBe('2027-02-28');
    setClock(MOMENTS.marchStart);
    expect(istanbulDate()).toBe('2027-03-01');
    resetClock();
    expect(Math.abs(Date.now() - performance.timeOrigin - performance.now())).toBeLessThan(5_000);
  });
});

describe('test-21 Yılbaşı gecesi (31 Aralık 23:58 → 1 Ocak 00:02, Türkiye)', () => {
  it('belge numaraları yeni yılda 0001\'den başlar; gece yarısından önce açılan oturum sonra da geçerlidir', async () => {
    setClock(MOMENTS.newYearEve);
    const s = await setup();
    const last = await owner.post('/faults', { elevatorId: s.e.id, description: 'Yılın son arızası' });
    expect(last.status, JSON.stringify(last.body)).toBe(201);
    expect(last.body.number).toBe('AR-2026-0001');

    setClock(MOMENTS.newYear);
    // Oturum (23:58'de açıldı) gece yarısından sonra da geçerli.
    expect((await owner.get('/me')).status).toBe(200);
    expect((await s.tech.client.get('/faults/mine')).status).toBe(200);
    const first = await owner.post('/faults', { elevatorId: s.e.id, description: 'Yılın ilk arızası' });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body.number).toBe('AR-2027-0001');
    // Eski yılın kaydı yerinde; numarası değişmez.
    expect((await owner.get(`/faults/${last.body.id}`)).body.number).toBe('AR-2026-0001');

    setClock(MOMENTS.newYearMorning);
    // On saat sonra kısa ömürlü erişim anahtarı dolmuştur (tarayıcı kendiliğinden yeniler); burada yeniden giriş yapılır.
    expect((await owner.get('/me')).status).toBe(401);
    owner = await loginAs(app, OWNER.phone, STRONG); // ilk girişte geçici şifre kalıcı şifreyle değişti
    const second = await owner.post('/faults', { elevatorId: s.e.id, description: 'Sabah arızası' });
    expect(second.body.number).toBe('AR-2027-0002');
  });

  it('elle yazılan cari kaydı tarihsiz gönderilince "bugün" Türkiye gününe göre yazılır (31 Aralık / 1 Ocak)', async () => {
    setClock(MOMENTS.newYearEve);
    const s = await setup();
    const dec = await owner.post('/account/entries', { customerId: s.c.id, direction: 'DEBIT', amount: '1000', vatRate: '0', description: 'Aralık işi', reason: 'Yıl sonu' });
    expect(dec.status, JSON.stringify(dec.body)).toBe(201);
    setClock(MOMENTS.newYear);
    const jan = await owner.post('/account/entries', { customerId: s.c.id, direction: 'DEBIT', amount: '500', vatRate: '0', description: 'Ocak işi', reason: 'Yeni yıl' });
    expect(jan.status, JSON.stringify(jan.body)).toBe(201);
    const dates = (b: { entryDate?: string; entry?: { entryDate: string } }) => b.entryDate ?? b.entry?.entryDate;
    expect(dates(dec.body)).toBe('2026-12-31');
    expect(dates(jan.body)).toBe('2027-01-01');
    // Bakiye iki yılın toplamıdır; yıl dönümü bakiyeyi sıfırlamaz.
    expect((await owner.get(`/account/customers/${s.c.id}`)).body.balance).toBe('1500.00');
  });

  it('aylık bakım: aralık bakımı yapılan asansöre 31 Aralık gecesi ikinci bakım açılamaz; 1 Ocak 00:02\'de yeni dönem bakımı açılır', async () => {
    setClock(MOMENTS.newYearEve);
    const s = await setup();
    const dec = await maintain(s.tech.client, s.e.code);
    expect(dec.status, JSON.stringify(dec.body)).toBe(201);
    expect((await s.tech.client.post('/maintenance/start', { code: s.e.code, method: 'QR', location: HERE })).body.code).toBe('MAINTENANCE_ALREADY_DONE');

    setClock(MOMENTS.newYear);
    const jan = await maintain(s.tech.client, s.e.code);
    expect(jan.status, JSON.stringify(jan.body)).toBe(201);
    const list = async (period: string) => ((await owner.get(`/maintenance?period=${period}`)).body.items as { elevator: { id: string }; status: string }[]).filter((m) => m.elevator.id === s.e.id);
    expect(await list('2026-12')).toHaveLength(1);
    expect(await list('2027-01')).toHaveLength(1);
  });
});

describe('test-21 Ay sonu (31 Ocak 23:58 → 1 Şubat 00:02, Türkiye)', () => {
  it('bakım dönemi gece yarısı değişir; numaralar aynı yıl içinde sürer', async () => {
    setClock(MOMENTS.monthEnd);
    const s = await setup();
    expect((await maintain(s.tech.client, s.e.code)).status).toBe(201);
    const f1 = await owner.post('/faults', { elevatorId: s.e.id, description: 'Ocak sonu' });
    expect(f1.body.number).toBe('AR-2027-0001');
    expect((await s.tech.client.post('/maintenance/start', { code: s.e.code, method: 'QR', location: HERE })).body.code).toBe('MAINTENANCE_ALREADY_DONE');

    setClock(MOMENTS.monthStart);
    expect((await maintain(s.tech.client, s.e.code)).status).toBe(201);
    const f2 = await owner.post('/faults', { elevatorId: s.e.id, description: 'Şubat başı' });
    expect(f2.body.number).toBe('AR-2027-0002');
  });
});
