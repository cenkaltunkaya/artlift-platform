import { strFromU8, unzipSync } from 'fflate';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { readSheet } from 'read-excel-file/node';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AccountService } from '../src/account/account.service.js';
import { ReportExportService } from '../src/reports/report-export.service.js';
import { ReportScanService } from '../src/reports/report-scan.service.js';
import {
  client,
  createStaff,
  emails,
  flush,
  loginAs,
  OWNER,
  paperOf,
  resetData,
  startApp,
  type Client,
} from './helpers.js';

/**
 * Aşama 13 — raporlar ve yönetim paneli. Kabul kriterleri docs/01-gereksinimler.md "Aşama 13 kararları" (1–17).
 * Tarihler sabit (Ocak–Mart 2026, Kasım 2026): bugünün tarihine ve Türkiye saatine bağlı değil.
 */

let app: INestApplication;
let owner: Client;
let tenantId: string;
let ownerId: string;
const PASS = 'Portal2026x';

beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  const r = await resetData();
  tenantId = r.a.tenantId;
  ownerId = r.a.ownerId!;
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  app.get(ReportExportService).syncLimit = 5000;
});
afterAll(async () => {
  await app.close();
});

async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await db.connect();
  try {
    return (await db.query(text, params)).rows as T[];
  } finally {
    await db.end();
  }
}

/** İkili yanıt (Excel/PDF) */
function bin(c: Client, url: string) {
  return c.agent
    .get(`/api/v1${url}`)
    .set({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' })
    .buffer(true)
    .parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (x: Buffer) => chunks.push(x));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
}
async function xlsx(c: Client, url: string) {
  const res = await bin(c, url);
  if (res.status !== 200)
    return {
      status: res.status,
      rows: [] as unknown[][],
      info: [] as unknown[][],
      body: res.body as unknown,
    };
  const buf = res.body as Buffer;
  return {
    status: 200,
    rows: (await readSheet(buf, 1)) as unknown[][],
    info: (await readSheet(buf, 2)) as unknown[][],
    body: buf,
  };
}

async function setup(name = 'Gül Apt.', customer: object = {}) {
  const c = (await owner.post('/customers', { name: `${name} Yönetimi`, ...customer })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name, managerEmail: 'yonetici@ornek.com' }))
    .body;
  const e = (await owner.post('/elevators', { buildingId: b.id, name: `${name} asansörü` })).body;
  return { c, b, e } as { c: { id: string }; b: { id: string }; e: { id: string; code: string } };
}

let seq = 0;
/** Cari hareketi (değiştirilemez tablo; yalnız ekleme). net + %20 KDV. */
async function entry(
  customerId: string,
  o: {
    kind: string;
    direction?: 'DEBIT' | 'CREDIT';
    net: number;
    date: string;
    elevatorId?: string | null;
    reversalOf?: string;
  },
) {
  const vat = Math.round(o.net * 0.2 * 100) / 100;
  const [row] = await sql<{ id: string }>(
    `INSERT INTO account_entry (id, tenant_id, number, customer_id, elevator_id, entry_date, due_date, kind, direction, net_amount, vat_amount, total_amount, reversal_of_id)
     VALUES (gen_random_uuid(), $1, $2, $3, $4, $5::date, $5::date, $6::"AccountEntryKind", $7::"EntryDirection", $8::numeric, $9::numeric, $8::numeric + $9::numeric, $10) RETURNING id`,
    [
      tenantId,
      `T-${++seq}`,
      customerId,
      o.elevatorId ?? null,
      o.date,
      o.kind,
      o.direction ?? 'DEBIT',
      o.net,
      vat,
      o.reversalOf ?? null,
    ],
  );
  return row!.id;
}

async function maintenanceRow(
  elevatorId: string,
  o: {
    period: string;
    status: string;
    completedAt?: string;
    price?: number;
    performedBy?: string;
    faultCount?: number;
  },
) {
  const [row] = await sql<{ id: string }>(
    `INSERT INTO maintenance (id, tenant_id, elevator_id, period, status, completed_at, price, performed_by_id, fault_count, number, updated_at)
     VALUES (gen_random_uuid(), $1, $2, $3::date, $4::"MaintenanceStatus", $5, $6, $7, $8, $9, now()) RETURNING id`,
    [
      tenantId,
      elevatorId,
      `${o.period}-01`,
      o.status,
      o.completedAt ?? null,
      o.price ?? null,
      o.performedBy ?? null,
      o.faultCount ?? 0,
      o.status === 'COMPLETED' ? `BK-T-${++seq}` : null,
    ],
  );
  return row!.id;
}

async function openFault(elevatorId: string, extra: object = {}) {
  const r = await owner.post('/faults', {
    elevatorId,
    description: 'Kapı kapanmıyor',
    trapped: false,
    notWorking: false,
    ...extra,
  });
  expect(r.status).toBe(201);
  return r.body.id as string;
}

const JAN = '?period=custom&from=2026-01-01&to=2026-01-31';

describe('Yönetim paneli', () => {
  it('K1+K9: ofis panel ve kârlılığı göremez, menüde de yok; teknisyen hiçbir rapora/Excel adresine erişemez, Performansım çalışır', async () => {
    const office = await createStaff(app, owner, 'Ofis Personeli', '+905321000001');
    expect((await office.client.get(`/reports/dashboard${JAN}`)).status).toBe(403);
    expect((await bin(office.client, `/reports/dashboard/pdf${JAN}`)).status).toBe(403);
    expect((await office.client.get('/reports/profit')).status).toBe(403);
    expect((await office.client.get('/reports/downloads')).status).toBe(403);
    const cat = await office.client.get('/reports/catalog');
    expect(cat.status).toBe(200);
    const groups = cat.body.groups.map((g: { key: string }) => g.key);
    // Yönetim paneli başlığında ofise yalnız gün sonu özeti görünür.
    const dash = cat.body.groups.find((g: { key: string }) => g.key === 'dashboard');
    expect(dash.items.map((i: { key: string }) => i.key)).toEqual(['daySummary']);
    expect(groups).not.toContain('profit');
    expect(groups).not.toContain('downloads');
    expect(groups).toContain('maintenance');
    // Maliyet yetkisi olmayan ofis "stok değeri" raporunu menüde görmez.
    expect(
      cat.body.groups
        .find((g: { key: string }) => g.key === 'stock')
        .items.map((i: { key: string }) => i.key),
    ).not.toContain('value');
    // Ana sayfa değişmedi.
    expect((await office.client.get('/faults/stats/top')).status).toBe(200);
    // Yetkili hepsini görür.
    expect((await owner.get('/reports/catalog')).body.groups.map((g: { key: string }) => g.key)).toEqual(
      expect.arrayContaining(['dashboard', 'profit', 'downloads', 'staff', 'stock']),
    );

    const tech = await createStaff(app, owner, 'Teknisyen', '+905321000002');
    for (const url of [
      '/reports/catalog',
      `/reports/dashboard${JAN}`,
      '/reports/revenue?period=this_month',
      '/reports/profit',
      '/reports/fault-durations',
      '/reports/parts-usage',
      '/reports/repeat-faults',
      '/reports/maintenance-revenue',
      '/reports/quote-conversion',
      '/reports/maintenance-trend',
      '/reports/stock-value',
      '/reports/downloads',
      '/reports/exports',
      '/reports/exports/faults',
      '/reports/exports/labels',
      '/reports/exports/inspections',
      '/attendance/summary/pdf?month=2026-11',
    ]) {
      expect((await tech.client.get(url)).status, url).toBe(403);
    }
    expect((await tech.client.get('/me/performance?month=2026-12')).status).toBe(200);
  });

  it('K2+K3: ciro = dönemde yazılan borç (KDV hariç), ters kayıt düşülür, Açılış Fişi ve tahsilat girmez; liste toplamı panelle aynı; karşılaştırma', async () => {
    const { c } = await setup();
    await entry(c.id, { kind: 'MAINTENANCE', net: 1500, date: '2026-01-05' });
    await entry(c.id, { kind: 'MAINTENANCE', net: 2000, date: '2026-01-06' });
    const third = await entry(c.id, { kind: 'MAINTENANCE', net: 1000, date: '2026-01-07' });
    await entry(c.id, { kind: 'REPAIR', net: 2000, date: '2026-01-10' });
    await entry(c.id, {
      kind: 'REVERSAL',
      direction: 'CREDIT',
      net: 1000,
      date: '2026-01-20',
      reversalOf: third,
    });
    await entry(c.id, { kind: 'OPENING', net: 9999, date: '2026-01-02' });
    await entry(c.id, { kind: 'PAYMENT', direction: 'CREDIT', net: 3000, date: '2026-01-15' });

    const d = await owner.get(`/reports/dashboard${JAN}`);
    expect(d.status).toBe(200);
    expect(d.body.vatIncluded).toBe(false);
    expect(d.body.money.revenue.value).toBe('5500.00');
    expect(d.body.money.revenue.gross.value).toBe('6600.00');
    expect(d.body.money.revenue.byKind.MAINTENANCE.net).toBe('3500.00');
    expect(d.body.money.revenue.byKind.REPAIR.net).toBe('2000.00');
    // Dokununca açılan liste: aynı toplam
    const list = await owner.get(`/reports/revenue${JAN}`);
    expect(list.body.totalNet).toBe('5500.00');
    expect(list.body.items).toHaveLength(5);
    // Geçen yılın aynı ayında veri yok → "—" (null), hata yok
    expect(d.body.money.revenue.previousYear).toBeNull();
    expect(d.body.money.revenue.changePreviousYear).toBeNull();

    // K3: şubat 10.000, mart 12.000 → +%20
    const { c: c2 } = await setup('Lale Apt.');
    await entry(c2.id, { kind: 'MANUAL_DEBIT', net: 10000, date: '2026-02-14' });
    await entry(c2.id, { kind: 'MANUAL_DEBIT', net: 12000, date: '2026-03-14' });
    const mar = await owner.get('/reports/dashboard?period=custom&from=2026-03-01&to=2026-03-31');
    expect(mar.body.money.revenue).toMatchObject({
      value: '12000.00',
      previous: '10000.00',
      changePrevious: 20,
      previousYear: null,
      changePreviousYear: null,
    });
    expect(mar.body.comparison.previous).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(mar.body.comparison.previousYear).toEqual({ from: '2025-03-01', to: '2025-03-31' });
  });

  /** Denetim 24.12.2026, mimari-06: açık bakiye ve faturalanacak toplamları veritabanında toplanır; sonuç değişmez. */
  it('mimari-06: açık bakiye yaşlandırması (kısmi eşleşme düşülür, vadesi gelmemiş 0-30 dilimine girer), en borçlular ve faturalanacak toplamı', async () => {
    const { c } = await setup();
    const { c: c2 } = await setup('Lale Apt.');
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
    const d10 = await entry(c.id, { kind: 'MAINTENANCE', net: 1000, date: ago(10) });
    await entry(c.id, { kind: 'MAINTENANCE', net: 2000, date: ago(45) });
    await entry(c.id, { kind: 'MAINTENANCE', net: 3000, date: ago(75) });
    await entry(c.id, { kind: 'MAINTENANCE', net: 4000, date: ago(120) });
    await entry(c.id, { kind: 'MAINTENANCE', net: 500, date: ago(-5) });
    await entry(c2.id, { kind: 'MAINTENANCE', net: 100, date: ago(10) });
    const pay = await entry(c.id, { kind: 'PAYMENT', direction: 'CREDIT', net: 500, date: ago(1) });
    await sql(`INSERT INTO account_allocation (id, tenant_id, credit_entry_id, debit_entry_id, amount) VALUES (gen_random_uuid(), $1, $2, $3, 600)`, [tenantId, pay, d10]);
    // Serbest bırakılmış eşleşme sayılmaz.
    await sql(`INSERT INTO account_allocation (id, tenant_id, credit_entry_id, debit_entry_id, amount, released_at) VALUES (gen_random_uuid(), $1, $2, $3, 50, now())`, [tenantId, pay, d10]);

    const d = (await owner.get(`/reports/dashboard${JAN}`)).body;
    expect(d.money.openBalance.total).toBe('12120.00');
    expect(d.money.openBalance.aging).toEqual({ d0_30: '1320.00', d31_60: '2400.00', d61_90: '3600.00', d90_plus: '4800.00' });
    expect(d.money.openBalance.topDebtors).toEqual([
      { customer: { id: c.id, name: 'Gül Apt. Yönetimi' }, amount: '12000.00' },
      { customer: { id: c2.id, name: 'Lale Apt. Yönetimi' }, amount: '120.00' },
    ]);
    expect(d.money.toInvoice).toMatchObject({ net: '10100.00', gross: '12120.00', count: 7 });
    expect(d.money.staffCash).toMatchObject({ total: '0.00', count: 0, oldestDays: null });
  });

  it('K4: 31 Ocak 23:30 (Türkiye) tamamlanan bakım ocak ayının bakım ve ciro sayısına girer, şubata girmez', async () => {
    const { e } = await setup();
    const id = await maintenanceRow(e.id, {
      period: '2026-01',
      status: 'COMPLETED',
      completedAt: '2026-01-31T20:30:00Z',
      price: 1500,
      performedBy: ownerId,
    });
    const r = await app.get(AccountService).chargeMaintenanceSafe(tenantId, id, null);
    expect(r).toHaveProperty('entry');
    const [row] = await sql<{ d: string }>(
      `SELECT entry_date::text AS d FROM account_entry WHERE ref_id = $1`,
      [id],
    );
    expect(row!.d).toBe('2026-01-31');
    // Arıza da aynı dakikada açıldı: ocaka sayılır.
    const f = await openFault(e.id);
    await sql(`UPDATE fault SET created_at = '2026-01-31T20:45:00Z' WHERE id = $1`, [f]);

    const jan = (await owner.get(`/reports/dashboard${JAN}`)).body;
    const feb = (await owner.get('/reports/dashboard?period=custom&from=2026-02-01&to=2026-02-28')).body;
    expect(jan.money.revenue.value).toBe('1500.00');
    expect(jan.maintenance).toMatchObject({ total: 1, completed: 1 });
    expect(jan.faults.opened.value).toBe(1);
    expect(feb.money.revenue.value).toBe('0.00');
    expect(feb.maintenance.completed).toBe(0);
    expect(feb.faults.opened.value).toBe(0);
  });

  it('K5: varış 20/25/30/180 dk → ortalama 64, orta değer 27,5; mahsur ayrı; iptal edilen girmez (panel ve arıza süreleri raporu)', async () => {
    const { e } = await setup();
    const set = async (minutes: number, o: { trapped?: boolean; cancelled?: boolean } = {}) => {
      const id = await openFault(e.id, { trapped: o.trapped ?? false });
      await sql(
        `UPDATE fault SET created_at = '2026-01-10T09:00:00Z', assigned_at = '2026-01-10T09:00:00Z', assign_method = 'ASSIGN',
           arrived_at = '2026-01-10T09:00:00Z'::timestamptz + make_interval(mins => $2::int),
           resolved_at = '2026-01-10T12:00:00Z', status = $3::"FaultStatus", trapped = $4 WHERE id = $1`,
        [id, minutes, o.cancelled ? 'CANCELLED' : 'RESOLVED', o.trapped ?? false],
      );
    };
    for (const m of [20, 25, 30, 180]) await set(m);
    await set(5, { cancelled: true });
    await set(12, { trapped: true });

    const d = (await owner.get(`/reports/dashboard${JAN}`)).body;
    expect(d.faults.opened.value).toBe(5);
    expect(d.faults.trapped.value).toBe(1);
    expect(d.faults.arrival).toEqual({ avg: 64, median: 27.5, count: 4 });
    expect(d.faults.arrivalTrapped).toEqual({ avg: 12, median: 12, count: 1 });

    const office = await createStaff(app, owner, 'Ofis Personeli', '+905321000001');
    const r = await office.client.get(`/reports/fault-durations${JAN}`);
    expect(r.status).toBe(200);
    expect(r.body.total.arrival).toEqual({ avg: 64, median: 27.5, count: 4 });
    expect(r.body.total.arrivalTrapped.count).toBe(1);
    expect(r.body.months).toHaveLength(1);
    expect(r.body.months[0]).toMatchObject({ month: '2026-01', count: 5, trapped: 1 });
    // Hedef süre girilince aşanlar sayılır.
    expect(
      (
        await owner.put('/settings/reports', {
          faultTargets: {
            claimMinutes: null,
            arrivalMinutes: 60,
            arrivalTrappedMinutes: 10,
            resolutionMinutes: null,
          },
          weeklyDigest: true,
        })
      ).status,
    ).toBe(200);
    const t = (await office.client.get(`/reports/fault-durations${JAN}`)).body;
    expect(t.total.overTarget).toMatchObject({ arrival: 1, arrivalTrapped: 1 });
  });

  it('K17: panelde bakım tamamlama oranı, bakım listesinin aynı ayındaki sayılarla aynı', async () => {
    const els = [];
    for (let i = 0; i < 4; i++) els.push((await setup(`Bina ${i}`)).e);
    await maintenanceRow(els[0]!.id, {
      period: '2026-01',
      status: 'COMPLETED',
      completedAt: '2026-01-10T09:00:00Z',
    });
    await maintenanceRow(els[1]!.id, {
      period: '2026-01',
      status: 'COMPLETED',
      completedAt: '2026-01-11T09:00:00Z',
    });
    await maintenanceRow(els[2]!.id, {
      period: '2026-01',
      status: 'COMPLETED',
      completedAt: '2026-01-12T09:00:00Z',
    });
    await maintenanceRow(els[3]!.id, { period: '2026-01', status: 'PLANNED' });
    const d = (await owner.get(`/reports/dashboard${JAN}`)).body;
    expect(d.maintenance.completionRate.value).toBe(75);
    expect(d.maintenance.drill).toEqual({ path: '/maintenance', query: { period: '2026-01' } });
    const list = (await owner.get('/maintenance?period=2026-01')).body;
    expect(list.counts.COMPLETED).toBe(d.maintenance.completed);
    expect(list.counts.PLANNED + list.counts.IN_PROGRESS + list.counts.COMPLETED).toBe(d.maintenance.total);
    const trend = (await owner.get('/reports/maintenance-trend?months=3')).body;
    expect(trend.items ?? trend.months).toBeDefined();
  });

  it("panel PDF'i ve puantaj PDF'i iner, indirme kaydına geçer; ofis puantaj PDF'ini alabilir, panel PDF'ini alamaz", async () => {
    const pdf = await bin(owner, `/reports/dashboard/pdf${JAN}`);
    expect(pdf.status).toBe(200);
    expect(paperOf(pdf.body as Buffer)).toBe('A4');
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    const office = await createStaff(app, owner, 'Ofis Personeli', '+905321000001');
    const ts = await bin(office.client, '/attendance/summary/pdf?month=2026-11');
    expect(ts.status).toBe(200);
    const log = await sql<{ action: string; entity_id: string }>(
      `SELECT action, entity_id FROM audit_log WHERE action = 'report.pdf' ORDER BY created_at`,
    );
    expect(log.map((l) => l.entity_id)).toEqual(['dashboard', 'attendance-summary']);
  });
});

describe('Excel dışa aktarma', () => {
  async function materials() {
    await owner.post('/materials', {
      name: 'Kapı kontağı',
      unit: 'PIECE',
      purchasePrice: 100,
      salePrice: 150,
    });
    await owner.post('/materials', { name: 'Halat', unit: 'METER', purchasePrice: 20, salePrice: 35 });
  }

  it('K6: maliyet yetkisi olmayan ofisin malzeme dosyasında alış fiyatı ve stok değeri sütunları hiç yok; yetkilide var', async () => {
    await materials();
    const office = await createStaff(app, owner, 'Ofis Personeli', '+905321000001');
    const o = await xlsx(office.client, '/reports/exports/materials');
    expect(o.status).toBe(200);
    expect(o.rows[0]).not.toContain('Alış fiyatı');
    expect(o.rows[0]).not.toContain('Stok değeri');
    expect(o.rows[0]).toContain('Satış fiyatı');
    expect(o.rows).toHaveLength(3);
    const a = await xlsx(owner, '/reports/exports/materials');
    expect(a.rows[0]).toEqual(expect.arrayContaining(['Alış fiyatı', 'Stok değeri']));
    // Para hücresi sayı olarak yazılır (Excel'de toplanabilir).
    const col = (a.rows[0] as string[]).indexOf('Alış fiyatı');
    expect(
      a.rows
        .slice(1)
        .map((r) => r[col] as number)
        .sort((x, y) => x - y),
    ).toEqual([20, 100]);
    // Bilgi sayfası
    const info = Object.fromEntries(a.info.map((r) => [r[0], r[1]]));
    expect(info['Rapor']).toBe('Malzemeler');
    expect(info['Satır sayısı']).toBe(2);
    expect(info['Maliyet sütunları']).toBe('Evet');
    expect(Object.fromEntries(o.info.map((r) => [r[0], r[1]]))['Maliyet sütunları']).toBe('Hayır');
    // Dosya adı
    const res = await bin(owner, '/reports/exports/materials');
    expect(res.headers['content-disposition']).toMatch(/malzemeler_\d{4}-\d{2}-\d{2}\.xlsx/);
    // Kritik altı süzgeciyle: "Sipariş listesi" adı; Bilgi sayfasında süzgeç okunur adla.
    const order = await bin(owner, '/reports/exports/materials?belowCritical=true');
    expect(order.headers['content-disposition']).toMatch(/siparis-listesi_\d{4}-\d{2}-\d{2}\.xlsx/);
    const oi = Object.fromEntries((await xlsx(owner, '/reports/exports/materials?belowCritical=true')).info.map((r) => [r[0], r[1]]));
    expect(oi['Rapor']).toBe('Sipariş listesi');
    expect(oi['Süzgeçler']).toBe('Kritik altında: Evet');
    // Başlık satırında Excel süzgeç okları açık gelir (veri sayfasında; bilgi sayfasında yok).
    const files = unzipSync(new Uint8Array(res.body as Buffer));
    expect(strFromU8(files['xl/worksheets/sheet1.xml']!)).toMatch(/<autoFilter ref="A1:[A-Z]+3"\/>/);
    expect(strFromU8(files['xl/worksheets/sheet2.xml']!)).not.toContain('autoFilter');
    expect(strFromU8(files['xl/workbook.xml']!)).toContain('_xlnm._FilterDatabase');
  });

  it('K7: ofisin cari bakiye dosyasında telefon ve e-posta sütunları yok (ekranda telefonu görmeye devam eder); yetkilide var', async () => {
    const { c } = await setup('Gül Apt.', { phone: '0532 123 45 67', email: 'gul@ornek.com' });
    await entry(c.id, { kind: 'MANUAL_DEBIT', net: 1000, date: '2026-01-05' });
    const office = await createStaff(app, owner, 'Ofis Personeli', '+905321000001');
    const o = await xlsx(office.client, '/reports/exports/account-balances');
    expect(o.status).toBe(200);
    expect(o.rows[0]).not.toContain('Telefon');
    expect(o.rows[0]).not.toContain('E-posta');
    expect(JSON.stringify(o.rows)).not.toContain('gul@ornek.com');
    expect(o.rows).toHaveLength(2);
    expect((await office.client.get(`/customers/${c.id}`)).body.phone).toBeTruthy();
    const a = await xlsx(owner, '/reports/exports/account-balances');
    expect(a.rows[0]).toEqual(expect.arrayContaining(['Telefon', 'E-posta']));
    expect(JSON.stringify(a.rows)).toContain('gul@ornek.com');
    expect(Object.fromEntries(a.info.map((r) => [r[0], r[1]]))['Telefon / e-posta sütunları']).toBe('Evet');
  });

  it('K8: her dışa aktarma kayda geçer (kim, rapor, süzgeç, satır, kişisel veri/maliyet, IP; içerik yok); yetkili indirme geçmişinde görür', async () => {
    await materials();
    const office = await createStaff(app, owner, 'Ofis Personeli', '+905321000001');
    await xlsx(office.client, '/reports/exports/materials?belowCritical=true');
    await xlsx(office.client, '/reports/exports/faults?tab=all');
    const [log] = await sql<{ user_id: string; after: Record<string, unknown>; ip: string }>(
      `SELECT user_id, after, ip FROM audit_log WHERE action = 'report.export' ORDER BY created_at LIMIT 1`,
    );
    expect(log!.user_id).toBe(office.id);
    expect(log!.after).toMatchObject({
      report: 'materials',
      filters: { belowCritical: 'true' },
      rows: 0,
      hasCost: false,
      hasContact: false,
      personal: false,
    });
    expect(JSON.stringify(log!.after)).not.toContain('Kapı kontağı');
    const h = await owner.get('/reports/downloads');
    expect(h.status).toBe(200);
    expect(h.body.items).toHaveLength(2);
    expect(h.body.items[1]).toMatchObject({
      report: 'materials',
      format: 'xlsx',
      user: { id: office.id },
      rows: 0,
      hasCost: false,
    });
    expect(h.body.items[0]).toMatchObject({ report: 'faults', personal: true });
    expect((await owner.get(`/reports/downloads?userId=${office.id}&report=faults`)).body.items).toHaveLength(
      1,
    );
  });

  it('K10: ekranda "süresi geçen etiketler" 37 asansör → dosyada tam 37 satır, Bilgi sayfasında süzgeç yazılı', async () => {
    const { b } = await setup();
    for (let i = 0; i < 38; i++) await owner.post('/elevators', { buildingId: b.id, name: `Asansör ${i}` });
    await sql(`UPDATE elevator SET label_color = 'GREEN', label_valid_until = '2025-06-01'`);
    await sql(
      `UPDATE elevator SET label_valid_until = '2099-01-01' WHERE id IN (SELECT id FROM elevator ORDER BY id LIMIT 2)`,
    );
    const screen = await owner.get('/inspections/overview?status=EXPIRED&limit=500');
    expect(screen.body.items).toHaveLength(37);
    const f = await xlsx(owner, '/reports/exports/labels?status=EXPIRED');
    expect(f.rows).toHaveLength(38);
    const info = Object.fromEntries(f.info.map((r) => [r[0], r[1]]));
    expect(info['Süzgeçler']).toBe('Durum: EXPIRED');
    expect(info['Satır sayısı']).toBe(37);
  });

  it('K11: büyük liste arka planda hazırlanır; hazır olunca zil bildirimi; 7 gün sonra indirilemez', async () => {
    const svc = app.get(ReportExportService);
    svc.syncLimit = 3;
    const { b } = await setup();
    for (let i = 0; i < 7; i++) await owner.post('/elevators', { buildingId: b.id, name: `Asansör ${i}` });
    const r = await owner.get('/reports/exports/labels');
    expect(r.status).toBe(202);
    expect(r.body).toMatchObject({ status: 'QUEUED' });
    expect((await owner.get('/reports/exports')).body.items[0]).toMatchObject({
      id: r.body.id,
      status: 'QUEUED',
    });
    expect((await bin(owner, `/reports/exports/jobs/${r.body.id}/file`)).status).toBe(409);

    expect(await svc.runJobs()).toBe(1);
    const notes = (await owner.get('/notifications')).body.items;
    expect(notes[0]).toMatchObject({ type: 'report.export_ready', data: { reportExportId: r.body.id } });
    const file = await bin(owner, `/reports/exports/jobs/${r.body.id}/file`);
    expect(file.status).toBe(200);
    expect(await readSheet(file.body as Buffer, 1)).toHaveLength(9);
    expect((await sql(`SELECT 1 FROM audit_log WHERE action = 'report.download'`)).length).toBe(1);
    // Başkası indiremez (kayıt varlığı sızmaz).
    const office = await createStaff(app, owner, 'Ofis Personeli', '+905321000001');
    expect((await bin(office.client, `/reports/exports/jobs/${r.body.id}/file`)).status).toBe(404);

    expect(await svc.cleanup(new Date(Date.now() + 8 * 86_400_000))).toBe(1);
    expect((await bin(owner, `/reports/exports/jobs/${r.body.id}/file`)).status).toBe(410);
    const [job] = await sql<{ status: string; file_key: string | null }>(
      `SELECT status, file_key FROM report_export WHERE id = $1`,
      [r.body.id],
    );
    expect(job).toEqual({ status: 'EXPIRED', file_key: null });
  });

  /** Denetim 24.12.2026, mimari-05: yarıda kalan Excel işi "hazırlanıyor"da kalmaz. */
  it('mimari-05: yarıda kalan Excel işi bir kez yeniden sıraya alınır ve tamamlanır; ikinci kez kalırsa başarısız olur', async () => {
    const svc = app.get(ReportExportService);
    svc.syncLimit = 3;
    const { b } = await setup();
    for (let i = 0; i < 7; i++) await owner.post('/elevators', { buildingId: b.id, name: `Asansör ${i}` });
    const r = await owner.get('/reports/exports/labels');
    expect(r.status).toBe(202);
    const state = async () => (await sql<{ status: string; error: string }>(`SELECT status, error FROM report_export WHERE id = $1`, [r.body.id]))[0];
    // Sunucu iş sürerken yeniden başladı: kayıt RUNNING'de kaldı.
    await sql(`UPDATE report_export SET status = 'RUNNING', started_at = now() - interval '5 minutes' WHERE id = $1`, [r.body.id]);
    // Henüz süresi dolmadı (çalışıyor olabilir): dokunulmaz.
    expect(await svc.recoverStuck()).toEqual({ requeued: 0, failed: 0 });
    expect(await svc.runJobs()).toBe(0);
    await sql(`UPDATE report_export SET started_at = now() - interval '20 minutes' WHERE id = $1`, [r.body.id]);
    expect(await svc.recoverStuck()).toEqual({ requeued: 1, failed: 0 });
    expect(await state()).toEqual({ status: 'QUEUED', error: 'RETRY' });
    expect(await svc.runJobs()).toBe(1);
    expect((await state())!.status).toBe('READY');
    expect((await bin(owner, `/reports/exports/jobs/${r.body.id}/file`)).status).toBe(200);
    // İkinci kez yarıda kalan iş sonsuza kadar denenmez.
    await sql(`UPDATE report_export SET status = 'RUNNING', error = 'RETRY', started_at = now() - interval '20 minutes' WHERE id = $1`, [r.body.id]);
    expect(await svc.recoverStuck()).toEqual({ requeued: 0, failed: 1 });
    expect(await state()).toEqual({ status: 'FAILED', error: 'INTERRUPTED' });
    expect((await owner.get('/reports/exports')).body.items[0]).toMatchObject({ id: r.body.id, status: 'FAILED' });
  });

  it("K16: 1 saatte 20'den fazla dışa aktarma → yetkiliye bir kez uyarı; dışa aktarma engellenmez", async () => {
    const office = await createStaff(app, owner, 'Ofis Personeli', '+905321000001');
    for (let i = 0; i < 23; i++)
      expect((await bin(office.client, '/reports/exports/materials')).status).toBe(200);
    const notes = (await owner.get('/notifications')).body.items.filter(
      (n: { type: string }) => n.type === 'report.export_burst',
    );
    expect(notes).toHaveLength(1);
    expect(notes[0].data).toMatchObject({ exportAlertUserId: office.id, count: 21 });
    expect((await sql(`SELECT 1 FROM audit_log WHERE action = 'report.export_alert'`)).length).toBe(1);
  });

  it('yetki: Excel modül iznini de ister; süzgeç doğrulanır; bilinmeyen rapor 404', async () => {
    const office = await createStaff(app, owner, 'Ofis Personeli', '+905321000001');
    // Ofiste performance.read / advance.manage yok
    expect((await office.client.get('/reports/exports/advances')).status).toBe(403);
    expect((await office.client.get('/reports/exports/profit')).status).toBe(403);
    expect((await office.client.get('/reports/exports/nope')).status).toBe(404);
    expect((await office.client.get('/reports/exports/faults?status=XYZ')).status).toBe(422);
    // report.export olmayan kişi
    const u = (await owner.get(`/users/${office.id}`)).body;
    await owner.patch(`/users/${office.id}`, {
      version: u.version,
      permissionOverrides: [{ permission: 'report.export', effect: 'REVOKE' }],
    });
    expect((await office.client.get('/reports/exports/faults')).status).toBe(403);
    // Başka firmanın verisi dosyaya girmez
    const { c } = await setup('Kendi Apt.');
    await entry(c.id, { kind: 'MANUAL_DEBIT', net: 500, date: '2026-01-05' });
    const other = await loginAs(app, '+905329999999', 'Baslangic123', 'baska');
    const f = await xlsx(other, '/reports/exports/account-balances');
    expect(f.rows).toHaveLength(1);
  });
});

describe('Kârlılık', () => {
  async function usage(
    faultId: string,
    lines: { materialId: string; quantity: number; unitCost: number | null }[],
    at: string,
  ) {
    const [depot] = await sql<{ id: string }>(
      `SELECT id FROM depot WHERE tenant_id = $1 ORDER BY created_at LIMIT 1`,
      [tenantId],
    );
    const [mv] = await sql<{ id: string }>(
      `INSERT INTO stock_movement (id, tenant_id, number, type, source_depot_id, ref_type, ref_id, created_by_id, created_at)
       VALUES (gen_random_uuid(), $1, $2, 'USAGE', $3, 'FAULT', $4, $5, $6) RETURNING id`,
      [tenantId, `SH-T-${++seq}`, depot!.id, faultId, ownerId, at],
    );
    for (const l of lines) {
      await sql(
        `INSERT INTO stock_movement_line (id, tenant_id, movement_id, material_id, depot_id, quantity, unit_cost) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6)`,
        [tenantId, mv!.id, l.materialId, depot!.id, -l.quantity, l.unitCost],
      );
    }
  }

  it('K12+K13: 12.000 borç − 3.000 parça = 9.000 (%75); alış fiyatı boş parça "maliyet eksik"; report.profit olmayan 403, başka yanıtta maliyet yok', async () => {
    await owner.get('/depots');
    const { c, e } = await setup();
    const a = (await owner.post('/materials', { name: 'Kart', unit: 'PIECE', purchasePrice: 1500 })).body;
    const nb = (await owner.post('/materials', { name: 'Fiyatsız', unit: 'PIECE' })).body;
    await entry(c.id, { kind: 'MAINTENANCE', net: 12000, date: '2026-03-10', elevatorId: e.id });
    const f1 = await openFault(e.id);
    await usage(f1, [{ materialId: a.id, quantity: 2, unitCost: 1500 }], '2026-03-11T10:00:00Z');

    const q = '?view=elevator&period=custom&from=2026-03-01&to=2026-03-31';
    const r = await owner.get(`/reports/profit${q}`);
    expect(r.status).toBe(200);
    expect(r.body.items).toHaveLength(1);
    expect(r.body.items[0]).toMatchObject({
      revenue: '12000.00',
      cost: '3000.00',
      profit: '9000.00',
      margin: 75,
      costMissing: false,
      estimated: false,
    });
    expect(r.body.laborIncluded).toBe(false);

    // Alış fiyatı boş parça → maliyet eksik
    const f2 = await openFault(e.id);
    await usage(f2, [{ materialId: nb.id, quantity: 1, unitCost: null }], '2026-03-12T10:00:00Z');
    const r2 = await owner.get(`/reports/profit${q}`);
    expect(r2.body.items[0]).toMatchObject({ profit: '9000.00', costMissing: true });
    const det = await owner.get(
      `/reports/profit/detail?view=elevator&id=${e.id}&period=custom&from=2026-03-01&to=2026-03-31`,
    );
    expect(det.status).toBe(200);
    expect(det.body.costs.some((x: { missing: boolean }) => x.missing)).toBe(true);
    const ex = await xlsx(owner, `/reports/exports/profit${q}`);
    expect(ex.rows).toHaveLength(2);

    // K13
    const office = await createStaff(app, owner, 'Ofis Personeli', '+905321000001');
    expect((await office.client.get(`/reports/profit${q}`)).status).toBe(403);
    expect((await office.client.get(`/reports/profit/detail?view=elevator&id=${e.id}`)).status).toBe(403);
    const parts = await office.client.get('/reports/parts-usage?period=custom&from=2026-03-01&to=2026-03-31');
    expect(parts.status).toBe(200);
    expect(parts.body.items.length).toBeGreaterThan(0);
    expect(JSON.stringify(parts.body)).not.toMatch(
      /"(amount|cost|purchasePrice|unitCost|profit|estimated|costMissing)"/,
    );
    const conv = await office.client.get('/reports/quote-conversion');
    expect(JSON.stringify(conv.body)).not.toMatch(/"(cost|costTotal|profit|margin)"/);
    // report.profit verilse de maliyet yetkileri olmadan 403 (ayrı DTO yok; rapor tamamen kapalı)
    const u = (await owner.get(`/users/${office.id}`)).body;
    await owner.patch(`/users/${office.id}`, {
      version: u.version,
      permissionOverrides: [{ permission: 'report.profit', effect: 'GRANT' }],
    });
    expect((await office.client.get(`/reports/profit${q}`)).status).toBe(403);
  });
});

describe('Rapor rakamları (19.12.2026 Ar-Ge düzeltmeleri)', () => {
  async function quote(
    customerId: string,
    o: { status: string; net: number; sentAt?: string; decidedAt?: string; revision?: number; number?: string },
  ) {
    await sql(
      `INSERT INTO quote (id, tenant_id, number, revision, type, status, customer_id, sent_at, decided_at, cancelled_at, net_total, grand_total, created_by_id, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, 'REPAIR', $4::"QuoteStatus", $5, $6, $7, $8, $9::numeric, $9::numeric, $10, now())`,
      [
        tenantId,
        o.number ?? `TKL-T-${++seq}`,
        o.revision ?? 0,
        o.status,
        customerId,
        o.sentAt ?? null,
        o.decidedAt ?? null,
        o.status === 'CANCELLED' ? '2026-01-20T10:00:00Z' : null,
        o.net,
        ownerId,
      ],
    );
  }

  it('teklif: gönderildikten sonra (onaydan sonra bile) iptal edilen ve hiç gönderilmeden iptal edilen teklif "gönderilen"e, tutara ve orana girmez; raporda ayrı sayılır', async () => {
    const { c } = await setup();
    await quote(c.id, { status: 'SENT', net: 1000, sentAt: '2026-01-05T09:00:00Z' });
    await quote(c.id, { status: 'APPROVED', net: 2000, sentAt: '2026-01-06T09:00:00Z', decidedAt: '2026-01-07T09:00:00Z' });
    await quote(c.id, { status: 'REJECTED', net: 500, sentAt: '2026-01-06T09:00:00Z', decidedAt: '2026-01-08T09:00:00Z' });
    // Mükerrer: gönderildi, onaylandı, sonra iptal edildi (yerel veritabanında TKL-2026-0007/0009 gibi)
    await quote(c.id, { status: 'CANCELLED', net: 7000, sentAt: '2026-01-09T09:00:00Z', decidedAt: '2026-01-10T09:00:00Z' });
    // Gönderilmeden iptal (TKL-2026-0010/0012 gibi)
    await quote(c.id, { status: 'CANCELLED', net: 9000 });
    // Yerine yenisi gelen revizyon: yalnız yeni revizyon sayılır
    await quote(c.id, { status: 'SUPERSEDED', net: 1500, sentAt: '2026-01-03T09:00:00Z', number: 'TKL-T-REV' });

    const d = (await owner.get(`/reports/dashboard${JAN}`)).body;
    expect(d.quotes.sent.value).toBe(3);
    expect(d.quotes.sentAmount.value).toBe('3500.00');
    expect(d.quotes).toMatchObject({ approved: 1, rejected: 1 });
    expect(d.quotes.conversion.value).toBe(50);
    expect(d.quotes.byType.REPAIR).toMatchObject({ sent: 3, approved: 1, rejected: 1, conversion: 50 });

    const r = await owner.get(`/reports/quote-conversion${JAN}`);
    expect(r.status).toBe(200);
    expect(r.body.total).toMatchObject({
      sent: 3,
      sentAmount: '3500.00',
      approved: 1,
      approvedAmount: '2000.00',
      rejected: 1,
      pending: 1,
      cancelled: 1,
      cancelledAmount: '7000.00',
      conversion: 50,
    });
    // Excel dosyası da aynı sayıyı verir (Toplam satırı: Gönderilen 3)
    const ex = await xlsx(owner, `/reports/exports/quote-conversion${JAN}`);
    expect(ex.status).toBe(200);
    expect(ex.rows[1]![2]).toBe(3);

    // Yetki: teknisyen ne paneli ne dönüşüm raporunu görür
    const tech = await createStaff(app, owner, 'Teknisyen', '+905321000002');
    expect((await tech.client.get(`/reports/dashboard${JAN}`)).status).toBe(403);
    expect((await tech.client.get(`/reports/quote-conversion${JAN}`)).status).toBe(403);
  });

  it('arıza: ofisten "Arızayı gider" ile kapatılan arıza teknisyenin çözülen arızasına yazılmaz; sahada kapattığı yazılır (panel personel özeti ve performans)', async () => {
    const { e } = await setup();
    const tech = await createStaff(app, owner, 'Teknisyen', '+905321000003');
    const field = await openFault(e.id);
    await sql(
      `UPDATE fault SET status = 'RESOLVED', assignee_id = $2, assign_method = 'ASSIGN', created_at = '2026-01-10T09:00:00Z',
         assigned_at = '2026-01-10T09:00:00Z', arrived_at = '2026-01-10T09:30:00Z', resolved_at = '2026-01-10T10:00:00Z' WHERE id = $1`,
      [field, tech.id],
    );
    const office = await openFault(e.id);
    await sql(
      `UPDATE fault SET status = 'ASSIGNED', assignee_id = $2, assign_method = 'ASSIGN', created_at = '2026-01-11T09:00:00Z', assigned_at = '2026-01-11T09:00:00Z' WHERE id = $1`,
      [office, tech.id],
    );
    const res = await owner.post(`/faults/${office}/office-resolve`, {
      runState: 'WORKING',
      cause: 'USER_ERROR',
      note: 'Kullanıcı hatası, telefonda anlatıldı',
      technicianId: tech.id,
    });
    expect(res.status).toBe(201);
    await sql(`UPDATE fault SET resolved_at = '2026-01-11T10:00:00Z' WHERE id = $1`, [office]);
    const [row] = await sql<{ o: string | null; a: string }>(
      `SELECT office_closed_by_id AS o, assignee_id AS a FROM fault WHERE id = $1`,
      [office],
    );
    expect(row).toMatchObject({ o: ownerId, a: tech.id });

    const d = (await owner.get(`/reports/dashboard${JAN}`)).body;
    const mine = d.staff.items.find((i: { user: { id: string } }) => i.user.id === tech.id);
    expect(mine.faultResolved).toBe(1);
    const perf = (await owner.get('/performance?month=2026-01')).body;
    expect(perf.items.find((i: { user: { id: string } }) => i.user.id === tech.id).metrics.faultResolved).toBe(1);
    const recs = await owner.get(`/performance/${tech.id}/records?month=2026-01&metric=faultResolved`);
    expect(recs.body.items.map((x: { id: string }) => x.id)).toEqual([field]);
    // Yetki: teknisyen başkasının performansını göremez; kendi sayısında da ofisin kapattığı yok
    expect((await tech.client.get('/performance?month=2026-01')).status).toBe(403);
    expect((await tech.client.get('/me/performance?month=2026-01')).body.metrics.faultResolved).toBe(1);
  });

  it('cari: geçmiş dönemden devir Açılış Fişiyle girilir; ciroya ve kârlılığa girmez, ikinci fiş yazılmaz; teknisyen yazamaz', async () => {
    const { c } = await setup();
    await entry(c.id, { kind: 'MANUAL_DEBIT', net: 4500, date: '2026-01-07' });
    const tech = await createStaff(app, owner, 'Teknisyen', '+905321000004');
    const body = { date: '2026-01-02', balance: '6800.00', note: '2025 yılından devreden borç' };
    expect((await tech.client.post(`/account/customers/${c.id}/opening`, body)).status).toBe(403);
    const op = await owner.post(`/account/customers/${c.id}/opening`, body);
    expect(op.status).toBe(201);
    expect((await owner.post(`/account/customers/${c.id}/opening`, body)).body.code).toBe('OPENING_EXISTS');
    const sum = (await owner.get(`/account/customers/${c.id}`)).body;
    expect(sum.opening).toMatchObject({ direction: 'DEBIT', date: '2026-01-02' });

    const d = (await owner.get(`/reports/dashboard${JAN}`)).body;
    expect(d.money.revenue.value).toBe('4500.00');
    expect(d.money.revenue.byKind.MANUAL.net).toBe('4500.00');
    const p = await owner.get(`/reports/profit?view=customer&period=custom&from=2026-01-01&to=2026-01-31`);
    expect(p.status).toBe(200);
    expect(p.body.items).toHaveLength(1);
    expect(p.body.items[0]).toMatchObject({ revenue: '4500.00' });
  });
});

describe('Portal: aylık bakım özeti', () => {
  async function portalUser(
    scopeType: 'BUILDING' | 'CUSTOMER',
    scopeId: string,
    roleKey: string,
    phone: string,
  ) {
    const inv = await owner.post('/invite-codes', { scopeType, scopeId, roleKey });
    const r = await client(app).post('/public/portal/register', {
      code: inv.body.code,
      firstName: 'Portal',
      lastName: roleKey,
      phone,
      password: PASS,
      kvkk: true,
    });
    if (r.status !== 201) throw new Error(JSON.stringify(r.body));
    const list = await owner.get(`/customer-users?q=${phone.replace(/\D/g, '').slice(-7)}`);
    await owner.post(`/portal/approvals/${list.body[0].id}/approve`);
    const c = client(app);
    await c.post('/auth/login', { phone, password: PASS });
    return c;
  }

  it('K14: yönetici binasındaki her asansörün bakımını, arızalarını, etiketini ve açık kusurunu görür; fiyat/borç/maliyet/iç not yok; sakin 403, başka bina 404', async () => {
    const { c, b, e } = await setup();
    const other = await setup('Başka Bina');
    await entry(c.id, { kind: 'MAINTENANCE', net: 1500, date: '2026-11-15', elevatorId: e.id });
    await maintenanceRow(e.id, {
      period: '2026-11',
      status: 'COMPLETED',
      completedAt: '2026-11-15T10:00:00Z',
      price: 1500,
      performedBy: ownerId,
      faultCount: 2,
    });
    await sql(`UPDATE maintenance SET note = 'İÇ NOT gizli' WHERE elevator_id = $1`, [e.id]);
    const f = await openFault(e.id, { trapped: true, description: 'Kabinde kalındı' });
    await sql(
      `UPDATE fault SET created_at = '2026-11-20T08:00:00Z', resolved_at = '2026-11-20T09:00:00Z', status = 'RESOLVED', note = 'İÇ NOT arıza' WHERE id = $1`,
      [f],
    );
    await sql(`UPDATE elevator SET label_color = 'GREEN', label_valid_until = '2027-06-01' WHERE id = $1`, [
      e.id,
    ]);
    const m = (
      await owner.post('/materials', {
        name: 'Kapı kontağı',
        unit: 'PIECE',
        salePrice: 150,
        vatRate: 20,
        purchasePrice: 100,
      })
    ).body;
    const qt = (
      await owner.post('/quotes', {
        type: 'REPAIR',
        customerId: c.id,
        buildingId: b.id,
        title: 'Kapı tamiri',
        lines: [{ materialId: m.id, quantity: 2 }],
      })
    ).body;
    expect((await owner.post(`/quotes/${qt.id}/send`)).status).toBe(201);

    const manager = await portalUser('BUILDING', b.id, 'building_manager', '0532 700 00 01');
    const resident = await portalUser('BUILDING', b.id, 'resident', '0532 700 00 02');
    const r = await manager.get(`/portal/reports/monthly?buildingId=${b.id}&month=2026-11`);
    expect(r.status).toBe(200);
    expect(r.body.building.name).toBe('Gül Apt.');
    const el = r.body.elevators[0];
    expect(el.maintenance).toMatchObject({ technician: 'Ali Yetkili', notOkCount: 2 });
    expect(el.faults).toHaveLength(1);
    expect(el.faults[0]).toMatchObject({ reason: 'Kabinde kalındı', trapped: true, status: 'RESOLVED' });
    expect(el.trappedCount).toBe(1);
    expect(el.label).toMatchObject({ color: 'GREEN', validUntil: '2027-06-01' });
    expect(el.openDefects).toBe(0);
    expect(r.body.pendingQuotes).toHaveLength(1);
    expect(r.body.pendingQuotes[0].title).toBe('Kapı tamiri');
    const json = JSON.stringify(r.body);
    expect(json).not.toMatch(
      /"(price|netTotal|grandTotal|vatTotal|balance|cost|costTotal|profit|note|phone)"/,
    );
    expect(json).not.toContain('İÇ NOT');
    // Kimlikler (UUID) rastgele "1500" içerebilir; tutar araması kimlikler çıkarılarak yapılır.
    expect(json.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '')).not.toContain('1500');

    const pdf = await bin(manager, `/portal/reports/monthly/pdf?buildingId=${b.id}&month=2026-11`);
    expect(pdf.status).toBe(200);
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');

    expect((await resident.get(`/portal/reports/monthly?buildingId=${b.id}&month=2026-11`)).status).toBe(403);
    expect((await manager.get(`/portal/reports/monthly?buildingId=${other.b.id}&month=2026-11`)).status).toBe(
      404,
    );
    // Şirket rapor uçları portal kullanıcısına kapalı
    expect((await manager.get('/reports/catalog')).status).toBe(403);
    expect((await manager.get('/reports/exports/faults')).status).toBe(403);
  });

  it('ofis "bu ayın özetini e-postala": yöneticiye bağlantılı e-posta (ek yok), kayıt', async () => {
    const { b } = await setup();
    const office = await createStaff(app, owner, 'Ofis Personeli', '+905321000001');
    const r = await office.client.post('/reports/monthly-summary/email', {
      buildingId: b.id,
      month: '2026-11',
    });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('QUEUED');
    await flush(app);
    const mail = emails(app).outbox.find((m) => m.to === 'yonetici@ornek.com');
    expect(mail).toBeDefined();
    expect(mail!.attachments).toHaveLength(0);
    expect(mail!.text).toContain(`/portal/reports/monthly?buildingId=${b.id}&month=2026-11`);
    expect((await sql(`SELECT 1 FROM audit_log WHERE action = 'report.monthly_summary_email'`)).length).toBe(
      1,
    );
    const tech = await createStaff(app, owner, 'Teknisyen', '+905321000002');
    expect(
      (await tech.client.post('/reports/monthly-summary/email', { buildingId: b.id, month: '2026-11' }))
        .status,
    ).toBe(403);
  });
});

describe('Haftalık özet e-postası', () => {
  it("K15: pazartesi 08:30'dan sonra tek e-posta; aynı gün tekrar taramada ikinci gitmez; ek ve müşteri telefonu yok; kapatan almaz", async () => {
    emails(app).outbox.length = 0;
    await sql(`UPDATE app_user SET email = 'yetkili@ornek.com' WHERE phone = $1`, [OWNER.phone]);
    const { c } = await setup('Gül Apt.', { phone: '0532 123 45 67' });
    await entry(c.id, { kind: 'MANUAL_DEBIT', net: 1000, date: '2026-12-08' });
    const office = await createStaff(app, owner, 'Ofis Personeli', '+905321000001');
    await sql(`UPDATE app_user SET email = 'ofis@ornek.com' WHERE id = $1`, [office.id]);
    const scan = app.get(ReportScanService);

    // Pazartesi 08:00 (Türkiye) → henüz değil
    expect(await scan.digest(tenantId, new Date('2026-12-14T05:00:00Z'))).toBe(0);
    // Salı → hiç
    expect(await scan.digest(tenantId, new Date('2026-12-15T06:00:00Z'))).toBe(0);
    expect(await scan.digest(tenantId, new Date('2026-12-14T05:31:00Z'))).toBe(1);
    expect(await scan.digest(tenantId, new Date('2026-12-14T09:00:00Z'))).toBe(0);
    await flush(app);
    const mails = emails(app).outbox.filter((m) => /haftalık özet/.test(m.subject));
    expect(mails).toHaveLength(1);
    expect(mails[0]!.to).toBe('yetkili@ornek.com');
    expect(mails[0]!.attachments).toHaveLength(0);
    expect(mails[0]!.text).toContain('2026-12-07 – 2026-12-13');
    expect(mails[0]!.text).toContain('1.000,00');
    expect(mails[0]!.text).not.toContain('123 45 67');
    expect(mails[0]!.text).not.toContain('Gül');

    // Kişi kapattıysa gitmez (sonraki hafta).
    expect(
      (
        await owner.put('/me/notification-preferences', {
          items: [{ category: 'REPORT_DIGEST', channel: 'EMAIL', enabled: false }],
        })
      ).status,
    ).toBeLessThan(300);
    expect(await scan.digest(tenantId, new Date('2026-12-21T06:00:00Z'))).toBe(0);
    // Ayarda kapalıysa tarama hiç yazmaz.
    await owner.put('/settings/reports', {
      faultTargets: {
        claimMinutes: null,
        arrivalMinutes: null,
        arrivalTrappedMinutes: null,
        resolutionMinutes: null,
      },
      weeklyDigest: false,
    });
    expect(await scan.digest(tenantId, new Date('2026-12-28T06:00:00Z'))).toBe(0);
    expect((await sql(`SELECT 1 FROM report_digest`)).length).toBe(2);
  });

  it('ay başı özet tabloları bir kez yazılır ve değiştirilemez', async () => {
    await setup();
    const scan = app.get(ReportScanService);
    expect(await scan.snapshots(tenantId, new Date('2026-12-01T06:00:00Z'))).toMatchObject({ fleet: 1 });
    expect(await scan.snapshots(tenantId, new Date('2026-12-02T06:00:00Z'))).toEqual({ stock: 0, fleet: 0 });
    const [s] = await sql<{ active: number }>(`SELECT active FROM monthly_fleet_snapshot`);
    expect(s!.active).toBe(1);
    await expect(sql(`UPDATE monthly_fleet_snapshot SET active = 5`)).rejects.toThrow(
      /REPORT_SNAPSHOT_IMMUTABLE/,
    );
  });
});

describe('Stok: çıkışta birim maliyet anlık görüntüsü', () => {
  it('çıkış satırına o anki alış fiyatı yazılır; maliyet yetkisi olmayan görmez', async () => {
    const depots = (await owner.get('/depots')).body as { id: string; isDefault: boolean }[];
    const central = depots.find((d) => d.isDefault)!.id;
    const m = (await owner.post('/materials', { name: 'Kapı kontağı', unit: 'PIECE', purchasePrice: 100 }))
      .body;
    await owner.post('/stock/movements', {
      type: 'IN',
      targetDepotId: central,
      supplier: 'A',
      documentNo: 'F-1',
      lines: [{ materialId: m.id, quantity: 5, unitCost: 90 }],
    });
    const out = await owner.post('/stock/movements', {
      type: 'OUT',
      sourceDepotId: central,
      reason: 'Fire',
      lines: [{ materialId: m.id, quantity: 1 }],
    });
    expect(out.status).toBe(201);
    const [line] = await sql<{ unit_cost: string }>(
      `SELECT unit_cost::text FROM stock_movement_line WHERE quantity < 0`,
    );
    expect(line!.unit_cost).toBe('100.00');
    const office = await createStaff(app, owner, 'Ofis Personeli', '+905321000001');
    const ex = await xlsx(office.client, '/reports/exports/stock-movements');
    expect(ex.rows[0]).not.toContain('Birim maliyet');
    const ox = await xlsx(owner, '/reports/exports/stock-movements');
    expect(ox.rows[0]).toContain('Birim maliyet');
    expect(ox.rows).toHaveLength(3);
  });
});
