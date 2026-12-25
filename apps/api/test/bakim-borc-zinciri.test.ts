import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CHECKLIST, istanbulDate } from '@artlift/shared';
import { AccountService } from '../src/account/account.service.js';
import { shiftPeriod } from '@artlift/shared';
import { fieldPeriodOr, maintenancePriceDay, periodEnd } from '../src/maintenance/scope.js';
import { createStaff, loginAs, OWNER, resetData, startApp, STRONG, type Client } from './helpers.js';

/**
 * Denetim 24.12.2026 — bakım → borç zinciri (backend-saha-04, backend-saha-05, backend-para-06, backend-para-07):
 * telefon paketinde geciken bakım, geç yapılan bakımın kendi ayının fiyatı, sözleşmesi biten asansörde ücretin boş
 * kalması, cari başlangıç tarihi geri çekilince toplu borç koruması. Yılbaşı (Aralık 2026 → Ocak 2027) geçişi sahte
 * saatle (yalnız Date) oynatılır.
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
  // Yalnız Date sahte: zamanlayıcılar (HTTP, veritabanı) gerçek kalır.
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

/** Takvimi Ocak 2027'ye alır. Oturumlar 16 gün sonra geçersizdir: sahip ve verilen personel yeniden giriş yapar. */
async function toJanuary(...staff: { client: Client; phone: string }[]) {
  vi.setSystemTime(JANUARY);
  // Sahibin ilk girişte geçici şifresi değiştiyse yeni şifreyle girilir.
  owner = await loginAs(app, OWNER.phone, OWNER.password).catch(() => loginAs(app, OWNER.phone, STRONG));
  for (const s of staff) s.client = await loginAs(app, s.phone, STRONG);
}
const staff = async (role: string, phone: string) => ({ ...(await createStaff(app, owner, role, phone)), phone });

type World = Awaited<ReturnType<typeof world>>;
async function world() {
  const t1 = await staff('Teknisyen', '0533 222 22 22');
  const c = (await owner.post('/customers', { name: 'Yılbaşı Sitesi' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok', latitude: HERE.latitude, longitude: HERE.longitude })).body;
  const e = (await owner.post('/elevators', { buildingId: b.id, name: 'Yolcu 1', maintenanceTechnicianId: t1.id })).body;
  return { t1, c, b, e };
}

async function contract(w: World, input: Record<string, unknown>, price = '1000') {
  const k = await owner.post('/contracts', { customerId: w.c.id, ...input, elevators: [{ elevatorId: w.e.id, monthlyPrice: price }] });
  expect(k.status).toBe(201);
  const a = await owner.post(`/contracts/${k.body.id}/activate`);
  expect(a.status).toBe(201);
  return a.body as { id: string; elevators: { id: string }[] };
}

/** QR ile başlatır ve imzalı tamamlar; başlatılan bakımın kimliğini döner. */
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

type Entry = { kind: string; netAmount: string; entryDate: string; description: string };
const entries = async (customerId: string) => ((await owner.get(`/account/entries?customerId=${customerId}`)).body.items as Entry[]).filter((e) => e.kind === 'MAINTENANCE');
const missing = async () => ((await owner.get('/account/missing-price')).body as { id: string }[]).map((m) => m.id);
const notes = async (c: Client, type: string) => (await c.get('/notifications')).body.items.filter((n: { type: string }) => n.type === type);
const pkg = async (c: Client) => (await c.get('/field/sync')).body as { period: string; maintenances: { id: string; period: string; status: string; elevatorId: string }[]; elevators: { id: string }[] };
const setStart = (c: Client, startDate: string | null, confirm = false) =>
  owner.get('/account/settings').then((s) => c.put(`/account/settings${confirm ? '?confirmBackfill=true' : ''}`, { ...s.body, startDate }));

describe('Dönem yardımcıları', () => {
  it('ayın son günü ve ücret günü yıl dönümünde doğru hesaplanır', () => {
    expect(periodEnd('2026-12')).toBe('2026-12-31');
    expect(periodEnd('2027-02')).toBe('2027-02-28');
    expect(periodEnd('2028-02')).toBe('2028-02-29');
    expect(shiftPeriod('2026-12', 1)).toBe('2027-01');
    // Kendi ayında yapılan bakım: yapıldığı gün. Geç yapılan: ait olduğu ayın son günü.
    expect(maintenancePriceDay('2026-12', '2026-12-20')).toBe('2026-12-20');
    expect(maintenancePriceDay('2026-12', '2027-01-05')).toBe('2026-12-31');
    expect(maintenancePriceDay('2026-11', '2027-01-05')).toBe('2026-11-30');
    expect(maintenancePriceDay('2027-01', '2027-01-05')).toBe('2027-01-05');
    expect(fieldPeriodOr('2027-01')).toHaveLength(2);
  });
});

describe('Yılbaşı geçişi: Aralık 2026 bakımı Ocak 2027\'de yapılır', () => {
  it('saha-04: telefon paketi Ocak\'ta Aralık\'tan kalan yapılmamış bakımı da içerir (web "Bakımlarım" ile aynı)', async () => {
    const w = await world();
    const dec = await pkg(w.t1.client);
    expect(dec.period).toBe('2026-12');
    expect(dec.maintenances.map((m) => m.period)).toEqual(['2026-12']);
    const decId = dec.maintenances[0]!.id;

    await toJanuary(w.t1);
    const jan = await pkg(w.t1.client);
    expect(jan.period).toBe('2027-01');
    expect(jan.maintenances.map((m) => m.period).sort()).toEqual(['2026-12', '2027-01']);
    expect(jan.maintenances.find((m) => m.period === '2026-12')).toMatchObject({ id: decId, status: 'PLANNED' });
    // Web "Bakımlarım" ile aynı kayıtlar.
    const mine = (await w.t1.client.get('/maintenance/mine')).body.items as { id: string }[];
    expect(jan.maintenances.map((m) => m.id).sort()).toEqual(mine.map((m) => m.id).sort());
    // QR okutunca sunucunun başlattığı kayıt paketteki geciken bakımdır.
    const start = await w.t1.client.post('/maintenance/start', { code: w.e.code, method: 'QR', location: HERE });
    expect(start.body.id).toBe(decId);
  });

  it('saha-04: bitmiş eski bakım, silinmiş bakım ve başkasının bakımı pakete girmez; devralınan geciken bakımın asansörü kapsamdadır', async () => {
    const w = await world();
    const t2 = await staff('Teknisyen', '0533 333 33 33');
    const e2 = (await owner.post('/elevators', { buildingId: w.b.id, name: 'Yolcu 2', maintenanceTechnicianId: w.t1.id })).body;
    const e3 = (await owner.post('/elevators', { buildingId: w.b.id, name: 'Yolcu 3', maintenanceTechnicianId: w.t1.id })).body;
    const dec = await pkg(w.t1.client);
    const of = (id: string) => dec.maintenances.find((m) => m.elevatorId === id)!.id;
    // e: Aralık bakımı t2'ye devredildi (asansör kartı t1'de kalır). e2: Aralık bakımı yapıldı. e3: Aralık bakımı silindi.
    expect((await owner.post('/maintenance/reassign', { fromUserId: w.t1.id, toUserId: t2.id, elevatorIds: [w.e.id] })).body.moved).toBe(1);
    await doMaintenance(w.t1.client, e2.code);
    expect((await owner.post(`/maintenance/${of(e3.id)}/delete`, { reason: 'Test: yanlış açıldı' })).status).toBeLessThan(300);
    // t2 Aralık'ta asansörü görür; yılbaşından sonra da görmeli (kapsam geciken bakımı sayar).
    expect((await t2.client.get(`/elevators/${w.e.id}`)).status).toBe(200);

    await toJanuary(w.t1, t2);
    const p2 = await pkg(t2.client);
    expect(p2.maintenances.map((m) => [m.elevatorId, m.period])).toEqual([[w.e.id, '2026-12']]);
    expect(p2.elevators.map((x) => x.id)).toEqual([w.e.id]);
    expect((await t2.client.get(`/elevators/${w.e.id}`)).status).toBe(200);
    // Yetki: başkasının asansörü t2'nin kapsamına girmez.
    expect((await t2.client.get(`/elevators/${e2.id}`)).status).toBe(404);

    const p1 = await pkg(w.t1.client);
    const rows = p1.maintenances.map((m) => `${m.elevatorId}:${m.period}`);
    // t1: devrettiği Aralık bakımı yok; e'nin Ocak bakımı var. e2: bitmiş Aralık gelmez. e3: silinen Aralık gelmez.
    expect(rows.sort()).toEqual([`${w.e.id}:2027-01`, `${e2.id}:2027-01`, `${e3.id}:2027-01`].sort());
    // Saha izni olmayan (ofis) paketi alamaz.
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    expect((await office.client.get('/field/sync')).status).toBe(403);
  });

  it('saha-05: geç yapılan Aralık bakımı Aralık fiyatıyla yazılır; Ocak bakımı zamlı fiyatla', async () => {
    const w = await world();
    const k = await contract(w, { startDate: '2026-01-01', endDate: '2027-12-31' }, '1000');
    // Yılbaşı zammı önceden girildi.
    expect((await owner.post(`/contracts/${k.id}/prices`, { validFrom: '2027-01-01', prices: [{ contractElevatorId: k.elevators[0]!.id, monthlyPrice: '1500' }] })).status).toBe(201);
    await w.t1.client.get('/maintenance/mine');

    await toJanuary(w.t1);
    const lateId = await doMaintenance(w.t1.client, w.e.code);
    const late = (await owner.get(`/maintenance/${lateId}`)).body;
    expect(late).toMatchObject({ period: '2026-12', status: 'COMPLETED', price: 1000 });
    let rows = await entries(w.c.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.netAmount).toBe('1000.00');
    // Açıklamada bakımın kendi ayı; kayıt tarihi gerçekten yapıldığı gün.
    expect(rows[0]!.description).toContain('Aralık 2026');
    expect(rows[0]!.entryDate).toBe('2027-01-05');

    // Aynı asansörde sıradaki okutma Ocak bakımını başlatır: Ocak fiyatı.
    const janId = await doMaintenance(w.t1.client, w.e.code);
    expect(janId).not.toBe(lateId);
    expect((await owner.get(`/maintenance/${janId}`)).body).toMatchObject({ period: '2027-01', price: 1500 });
    rows = await entries(w.c.id);
    expect(rows.map((r) => r.netAmount).sort()).toEqual(['1000.00', '1500.00']);
    expect(await missing()).toEqual([]);
  });

  it('saha-05 + para-06: sözleşme 31 Aralık\'ta bitti → geç yapılan Aralık bakımı sözleşme fiyatıyla; Ocak bakımı Liftdesk fiyatına düşmez, "ücreti eksik"e düşer', async () => {
    const w = await world();
    await contract(w, { startDate: '2026-01-01', endDate: '2026-12-31', autoRenew: false }, '1400');
    await sql(`UPDATE elevator SET import_data = '{"source":"liftdesk","maintenancePrice":"700.00"}'::jsonb WHERE id = $1`, [w.e.id]);
    await w.t1.client.get('/maintenance/mine');

    await toJanuary(w.t1);
    // Aralık bakımı: ait olduğu ayın son günü sözleşme kapsamında → 1400 (700 değil, boş değil).
    const lateId = await doMaintenance(w.t1.client, w.e.code);
    expect((await owner.get(`/maintenance/${lateId}`)).body).toMatchObject({ period: '2026-12', price: 1400 });
    expect((await entries(w.c.id)).map((r) => r.netAmount)).toEqual(['1400.00']);
    expect(await notes(owner, 'account.maintenance_no_contract')).toHaveLength(0);

    // Ocak bakımı: sözleşme yok → ücret boş, borç yok, listede ve ofise uyarı.
    const janId = await doMaintenance(w.t1.client, w.e.code);
    expect((await owner.get(`/maintenance/${janId}`)).body).toMatchObject({ period: '2027-01', price: null });
    expect(await entries(w.c.id)).toHaveLength(1);
    expect(await missing()).toEqual([janId]);
    const n = await notes(owner, 'account.maintenance_no_contract');
    expect(n).toHaveLength(1);
    // Teknisyene (cari yetkisi yok) bildirim gitmez, listeyi de göremez.
    expect(await notes(w.t1.client, 'account.maintenance_no_contract')).toHaveLength(0);
    expect((await w.t1.client.get('/account/missing-price')).status).toBe(403);
    // Saatlik tarama boş ücretli bakıma borç yazmaz.
    expect((await app.get(AccountService).scan()).charged).toBe(0);
    // Ofis ücreti girince tek borç satırı yazılır.
    const priced = await owner.post(`/account/maintenance/${janId}/price`, { price: '1600' });
    expect(priced.status).toBeLessThan(300);
    expect((await entries(w.c.id)).map((r) => r.netAmount).sort()).toEqual(['1400.00', '1600.00']);
    expect(await missing()).toEqual([]);
    const audit = await sql<{ after: { priceDay?: string; noContract?: boolean } }>(`SELECT after FROM audit_log WHERE action = 'maintenance.complete' AND entity_id = $1`, [janId]);
    expect(audit[0]!.after).toMatchObject({ priceDay: '2027-01-05', noContract: true });
  });

  it('para-06: hiç sözleşmesi olmamış asansörde geçiş dönemi Liftdesk ücreti sürer; yalnız ileride başlayan sözleşme de bunu bozmaz', async () => {
    const w = await world();
    await sql(`UPDATE elevator SET import_data = '{"source":"liftdesk","maintenancePrice":"700.00"}'::jsonb WHERE id = $1`, [w.e.id]);
    // Sözleşme Şubat 2027'de başlayacak: Aralık'ta henüz sözleşmesi "olmuş" sayılmaz.
    await contract(w, { startDate: '2027-02-01', endDate: '2028-01-31' }, '2000');
    await w.t1.client.get('/maintenance/mine');
    const id = await doMaintenance(w.t1.client, w.e.code);
    expect((await owner.get(`/maintenance/${id}`)).body.price).toBe(700);
    expect((await entries(w.c.id)).map((r) => r.netAmount)).toEqual(['700.00']);
    expect(await notes(owner, 'account.maintenance_no_contract')).toHaveLength(0);
  });

  it('para-06: asansör sözleşmeden çıkarıldıysa da Liftdesk ücretine dönülmez', async () => {
    const w = await world();
    const k = await contract(w, { startDate: '2026-01-01', endDate: '2027-12-31' }, '1400');
    await sql(`UPDATE elevator SET import_data = '{"source":"liftdesk","maintenancePrice":"700.00"}'::jsonb WHERE id = $1`, [w.e.id]);
    await sql(`UPDATE contract_elevator SET removed_on = '2026-12-10' WHERE id = $1`, [k.elevators[0]!.id]);
    await w.t1.client.get('/maintenance/mine');
    const id = await doMaintenance(w.t1.client, w.e.code);
    expect((await owner.get(`/maintenance/${id}`)).body.price).toBeNull();
    expect(await entries(w.c.id)).toHaveLength(0);
    expect(await missing()).toEqual([id]);
  });
});

describe('para-07: cari başlangıç tarihi geri çekilince toplu borç koruması', () => {
  it('onaysız silme/geri çekme reddedilir (sayılarla); onayla kaydedilir ve tarama borcu yazar', async () => {
    const w = await world();
    await contract(w, { startDate: '2026-01-01', endDate: '2027-12-31' }, '1200');
    expect((await setStart(owner, '2027-01-15')).status).toBe(200);
    await w.t1.client.get('/maintenance/mine');
    await doMaintenance(w.t1.client, w.e.code);
    expect(await entries(w.c.id)).toHaveLength(0);
    const svc = app.get(AccountService);
    expect((await svc.scan()).charged).toBe(0);

    // Silme: onaysız 409, ayar değişmez, tarama borç yazmaz.
    const refused = await setStart(owner, null);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('ACCOUNT_START_DATE_BACKFILL');
    expect(refused.body.meta).toMatchObject({ maintenances: 1, maintenanceTotal: '1200.00', workOrders: 0 });
    expect((await owner.get('/account/settings')).body.startDate).toBe('2027-01-15');
    expect((await svc.scan()).charged).toBe(0);
    // Geri çekme (bakım gününden önceye): aynı koruma. Bakımı kapsamayan geri çekme ve ileri alma serbest.
    expect((await setStart(owner, '2026-12-01')).status).toBe(409);
    expect((await setStart(owner, '2026-12-25')).status).toBe(200);
    expect((await setStart(owner, '2027-03-01')).status).toBe(200);
    expect(await entries(w.c.id)).toHaveLength(0);
    // Geçersiz onay değeri reddedilir (zod).
    expect((await owner.put('/account/settings?confirmBackfill=evet', (await owner.get('/account/settings')).body)).status).toBe(422);

    // Açık onayla: kaydedilir, tarama borcu yazar, işlem geçmişinde onay ve sayılar durur.
    expect((await setStart(owner, null, true)).status).toBe(200);
    expect((await owner.get('/account/settings')).body.startDate).toBeNull();
    expect((await svc.scan()).charged).toBe(1);
    expect((await entries(w.c.id)).map((r) => r.netAmount)).toEqual(['1200.00']);
    const audit = await sql<{ after: { backfillConfirmed?: { maintenances: number } } }>(`SELECT after FROM audit_log WHERE action = 'settings.account' AND after ? 'backfillConfirmed'`);
    expect(audit[0]!.after.backfillConfirmed).toMatchObject({ maintenances: 1, maintenanceTotal: '1200.00' });
  });

  it('yetki: cari hesaplara hareket yazıldıktan sonra tarihi yalnız firma sahibi değiştirir; teknisyen hiç değiştiremez', async () => {
    const w = await world();
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    // Henüz hareket yok: ofis (cari yönetimi) tarihi değiştirebilir.
    expect((await setStart(office.client, '2026-12-01')).status).toBe(200);
    expect((await setStart(w.t1.client, '2026-11-01')).status).toBe(403);
    await contract(w, { startDate: '2026-01-01', endDate: '2027-12-31' }, '1200');
    await w.t1.client.get('/maintenance/mine');
    await doMaintenance(w.t1.client, w.e.code);
    expect(await entries(w.c.id)).toHaveLength(1);
    // Hareket var: ofis tarihi değiştiremez (ileri de geri de); diğer cari ayarlarını değiştirebilir.
    for (const d of ['2026-12-10', '2026-11-01', null]) {
      const r = await setStart(office.client, d);
      expect(r.status).toBe(403);
      expect(r.body.code).toBe('ACCOUNT_START_DATE_OWNER_ONLY');
    }
    const s = (await owner.get('/account/settings')).body;
    expect((await office.client.put('/account/settings', { ...s, handoverDays: s.handoverDays + 1 })).status).toBe(200);
    expect((await owner.get('/account/settings')).body.startDate).toBe('2026-12-01');
    // Firma sahibi değiştirebilir.
    expect((await setStart(owner, '2026-12-10')).status).toBe(200);
  });

  it('zincir: başlangıç 1 Ocak 2027 iken Aralık\'ta yapılan bakım borç yazmaz; Ocak\'ta geç yapılan Aralık bakımı Aralık fiyatıyla yazılır; tarih geri çekilmek istenirse yalnız eski bakım sorulur', async () => {
    const w = await world();
    const e2 = (await owner.post('/elevators', { buildingId: w.b.id, name: 'Yolcu 2', maintenanceTechnicianId: w.t1.id })).body;
    const k = await owner.post('/contracts', { customerId: w.c.id, startDate: '2026-01-01', endDate: '2027-12-31', elevators: [{ elevatorId: w.e.id, monthlyPrice: '1000' }, { elevatorId: e2.id, monthlyPrice: '900' }] });
    expect((await owner.post(`/contracts/${k.body.id}/activate`)).status).toBe(201);
    const ces = (await owner.get(`/contracts/${k.body.id}`)).body.elevators as { id: string }[];
    expect((await owner.post(`/contracts/${k.body.id}/prices`, { validFrom: '2027-01-01', prices: ces.map((ce) => ({ contractElevatorId: ce.id, monthlyPrice: '1500' })) })).status).toBe(201);
    expect((await setStart(owner, '2027-01-01')).status).toBe(200);
    await w.t1.client.get('/maintenance/mine');
    // e2'nin Aralık bakımı Aralık'ta yapılır: başlangıçtan önce → borç yok.
    await doMaintenance(w.t1.client, e2.code);
    expect(await entries(w.c.id)).toHaveLength(0);

    await toJanuary(w.t1);
    // e'nin Aralık bakımı Ocak'ta yapılır: yapıldığı gün başlangıçtan sonra → borç yazılır, Aralık fiyatıyla.
    await doMaintenance(w.t1.client, w.e.code);
    let rows = await entries(w.c.id);
    expect(rows.map((r) => [r.netAmount, r.entryDate])).toEqual([['1000.00', '2027-01-05']]);
    expect(rows[0]!.description).toContain('Aralık 2026');
    // Tarama e2'nin eski bakımına dokunmaz.
    const svc = app.get(AccountService);
    expect((await svc.scan()).charged).toBe(0);
    // Tarihi silmek isteyen sahibe yalnız e2'nin eski bakımı (900) sorulur.
    const refused = await setStart(owner, null);
    expect(refused.status).toBe(409);
    expect(refused.body.meta).toMatchObject({ maintenances: 1, maintenanceTotal: '900.00' });
    expect((await svc.scan()).charged).toBe(0);
    rows = await entries(w.c.id);
    expect(rows).toHaveLength(1);
    expect(istanbulDate()).toBe('2027-01-05');
  });
});
