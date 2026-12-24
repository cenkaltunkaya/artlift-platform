import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CHECKLIST, DEFAULT_WORK_HOURS } from '@artlift/shared';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, sentSms, startApp, STRONG, type Client } from './helpers.js';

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

describe('urun-02: kendiliğinden uzayan sözleşme "zam bekliyor" olarak işaretlenir', () => {
  async function contract(customerId: string, elevatorId: string) {
    const r = await owner.post('/contracts', { customerId, startDate: '2026-01-01', endDate: '2026-12-31', elevators: [{ elevatorId, monthlyPrice: '1000' }] });
    expect(r.status).toBe(201);
    const a = await owner.post(`/contracts/${r.body.id}/activate`);
    expect(a.status).toBe(201);
    return a.body as { id: string; number: string };
  }
  it('uzayınca yetkililere bildirim gider, liste ve sözleşme "zam bekliyor" der; fiyat girilince ya da "zam yok" denince kalkar', async () => {
    const s = await base();
    const e2 = (await owner.post('/elevators', { buildingId: s.b.id, name: 'B asansörü' })).body;
    const k1 = await contract(s.c.id, s.e.id);
    const k2 = await contract(s.c.id, e2.id);
    const { ContractService } = await import('../src/contracts/contract.service.js');
    expect((await owner.get('/contracts/price-review')).body.count).toBe(0);
    await app.get(ContractService).dailyScan(new Date('2027-01-02T09:00:00Z'));
    const notes = (await owner.get('/notifications')).body.items.filter((n: { type: string }) => n.type === 'contract.auto_renewed');
    expect(notes).toHaveLength(2);
    const list = (await owner.get('/contracts/price-review')).body;
    expect(list.count).toBe(2);
    expect(list.items[0]).toMatchObject({ renewedFrom: '2027-01-01', monthlyTotal: '1000.00', priceReviewPending: true });
    expect((await owner.get(`/contracts/${k1.id}`)).body.priceReviewPending).toBe(true);
    // Fiyat girilince işaret kalkar
    const ce = (await owner.get(`/contracts/${k1.id}`)).body.elevators[0];
    const pr = await owner.post(`/contracts/${k1.id}/prices`, { validFrom: '2027-01-01', prices: [{ contractElevatorId: ce.id, monthlyPrice: '1300' }] });
    expect(pr.status, JSON.stringify(pr.body)).toBe(201);
    expect((await owner.get(`/contracts/${k1.id}`)).body.priceReviewPending).toBe(false);
    // "Bu dönem zam yok": işaret kalkar, fiyat aynı kalır, işlem geçmişine yazılır
    expect((await owner.post(`/contracts/${k2.id}/price-review/dismiss`, { note: 'Müşteriyle anlaşıldı' })).status).toBe(201);
    expect((await owner.get('/contracts/price-review')).body.count).toBe(0);
    expect((await owner.post(`/contracts/${k2.id}/price-review/dismiss`, {})).body.code).toBe('CONTRACT_NO_PRICE_REVIEW');
    const audit = await owner.get(`/audit-logs?entityType=contract&entityId=${k2.id}`);
    expect(audit.body.items.map((i: { action: string }) => i.action)).toContain('contract.price_review_dismiss');
  });

  it('oran girilmişse uzayan sözleşme için yenileme teklifi TASLAĞI açılır: müşteriye gitmez, ücret değişmez, silinirse yeniden açılmaz', async () => {
    const s = await base();
    const k = await contract(s.c.id, s.e.id);
    const { ContractService } = await import('../src/contracts/contract.service.js');
    const { QuoteService } = await import('../src/quotes/quote.service.js');
    // Saat ileri alınır: dönem başı kuralı (dönemin ilk yarısı) içinde bulunulan güne bakar.
    vi.useFakeTimers({ now: new Date('2027-01-02T09:00:00Z'), toFake: ['Date'] });
    try {
      // Saat 9 gün ilerledi: eski oturum düşer, yeniden girilir.
      owner = await loginAs(app, OWNER.phone, STRONG);
      const tech = await createStaff(app, owner, 'Teknisyen', '0533 715 09 09');
      const { PrismaService } = await import('../src/db/prisma.service.js');
      const tenantId = (await app.get(PrismaService).client.tenant.findUniqueOrThrow({ where: { slug: 'artlift' } })).id;
      const quotes = app.get(QuoteService);
      await app.get(ContractService).dailyScan(new Date());
      // Oran yok: kapalı.
      expect(await quotes.autoRenewalDrafts(tenantId)).toBe(0);
      expect((await owner.put('/settings/contracts', { renewalWarningDays: 30, defaultTerms: '', autoRenewalPercent: '0' })).status).toBe(422);
      expect((await owner.put('/settings/contracts', { renewalWarningDays: 30, defaultTerms: '', autoRenewalPercent: '25' })).status).toBe(200);
      expect(await quotes.autoRenewalDrafts(tenantId)).toBe(1);
      const list = (await owner.get(`/quotes`)).body.items.filter((q: { title: string }) => q.title === `${k.number} yenileme`) as { id: string; status: string }[];
      expect(list).toHaveLength(1);
      const q = (await owner.get(`/quotes/${list[0]!.id}`)).body;
      expect(q).toMatchObject({ status: 'DRAFT', sentAt: null });
      expect(q.lines.map((l: { unitPrice: string }) => l.unitPrice)).toEqual(['1250.00']);
      expect((await owner.get(`/contracts/${k.id}`)).body).toMatchObject({ monthlyTotal: '1000.00', priceReviewPending: true });
      expect((await sentSms(app)).filter((m) => /teklif/i.test(m.text))).toHaveLength(0);
      const notes = (await owner.get('/notifications')).body.items.filter((n: { type: string }) => n.type === 'contract.renewal_draft');
      expect(notes).toHaveLength(1);
      expect(notes[0].data).toMatchObject({ quoteId: q.id, percent: '25' });
      expect(await quotes.autoRenewalDrafts(tenantId)).toBe(0);
      // Ofis taslağı silerse program yeniden açmaz.
      expect((await owner.post(`/quotes/${q.id}/delete`, {})).status).toBeLessThan(300);
      expect(await quotes.autoRenewalDrafts(tenantId)).toBe(0);
      // Oranı yalnız ayar yetkilisi değiştirir.
      expect((await tech.client.put('/settings/contracts', { renewalWarningDays: 30, defaultTerms: '', autoRenewalPercent: '5' })).status).toBe(403);
    } finally {
      vi.useRealTimers();
    }
  });

  it('yetki: teknisyen listeyi göremez, "zam yok" diyemez', async () => {
    const s = await base();
    const k = await contract(s.c.id, s.e.id);
    expect((await s.tech.client.get('/contracts/price-review')).status).toBe(403);
    expect((await s.tech.client.post(`/contracts/${k.id}/price-review/dismiss`, {})).status).toBe(403);
  });
});

describe('urun-04: malzeme fiyatları topluca güncellenir', () => {
  async function mats() {
    const a = (await owner.post('/materials', { name: 'Kapı kilidi', category: 'Kapı', unit: 'PIECE', salePrice: 1000, purchasePrice: 600, vatRate: 20 })).body;
    const b = (await owner.post('/materials', { name: 'Kapı pateni', category: 'Kapı', unit: 'PIECE', salePrice: 333.33, vatRate: 20 })).body;
    const c = (await owner.post('/materials', { name: 'Halat', category: 'Makine', unit: 'METER', salePrice: 50, purchasePrice: 30, vatRate: 20 })).body;
    const d = (await owner.post('/materials', { name: 'Fiyatsız', category: 'Kapı', unit: 'PIECE' })).body;
    return { a, b, c, d };
  }
  const get = async (id: string) => (await owner.get(`/materials/${id}`)).body;

  it('kategoriye yüzdeyle zam: önizleme yazmaz, onay yazar; fiyatı boş kart atlanır; işlem geçmişine yazılır', async () => {
    const m = await mats();
    const pre = await owner.post('/material-prices/bulk', { category: 'Kapı', target: 'BOTH', percent: 10, preview: true });
    expect(pre.status).toBe(201);
    expect(pre.body).toMatchObject({ matched: 3, toUpdate: 2, noPrice: 1, updated: 0 });
    expect((await get(m.a.id)).salePrice).toBe('1000.00');
    const done = await owner.post('/material-prices/bulk', { category: 'Kapı', target: 'BOTH', percent: 10 });
    expect(done.body.updated).toBe(2);
    expect(await get(m.a.id)).toMatchObject({ salePrice: '1100.00', purchasePrice: '660.00' });
    expect((await get(m.b.id)).salePrice).toBe('366.66');
    expect((await get(m.c.id)).salePrice).toBe('50.00');
    // Seçilen kartlara yalnız satış fiyatı indirimi
    expect((await owner.post('/material-prices/bulk', { materialIds: [m.c.id], target: 'SALE', percent: -20 })).body.updated).toBe(1);
    expect(await get(m.c.id)).toMatchObject({ salePrice: '40.00', purchasePrice: '30.00' });
    expect((await owner.post('/material-prices/bulk', { target: 'SALE', percent: 10 })).status).toBe(422);
    expect((await owner.post('/material-prices/bulk', { category: 'Kapı', target: 'SALE', percent: 0 })).status).toBe(422);
    const audit = await sql(`SELECT after FROM audit_log WHERE action = 'material.bulk_price' ORDER BY created_at`);
    expect(audit).toHaveLength(2);
    expect(audit[0].after).toMatchObject({ target: 'BOTH', percent: 10, category: 'Kapı', updated: 2 });
  });

  it('Excel (CSV) ile kod + yeni fiyat: önizleme, bilinmeyen kod raporu, kaydet', async () => {
    const m = await mats();
    const csv = Buffer.from(`Kod;Ad (bilgi);Yeni alış fiyatı;Yeni satış fiyatı\n${m.a.code};Kapı kilidi;650;1250,50\n${m.c.code};Halat;;55\nYOK-1;Bilinmeyen;1;2\n`, 'utf8');
    const send = (c: Client, commit: boolean) =>
      c.agent.post(`/api/v1/material-prices/import${commit ? '?commit=true' : ''}`).set({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' }).attach('file', csv, { filename: 'fiyat.csv', contentType: 'text/csv' });
    const pre = await send(owner, false);
    expect(pre.status).toBe(201);
    expect(pre.body).toMatchObject({ total: 3, toUpdate: 2, updated: 0, notFound: [{ code: 'YOK-1' }] });
    expect((await get(m.a.id)).salePrice).toBe('1000.00');
    const done = await send(owner, true);
    expect(done.body.updated).toBe(2);
    expect(await get(m.a.id)).toMatchObject({ salePrice: '1250.50', purchasePrice: '650.00' });
    expect(await get(m.c.id)).toMatchObject({ salePrice: '55.00', purchasePrice: '30.00' });
    // Aynı dosya ikinci kez: değişen yok
    expect((await send(owner, true)).body).toMatchObject({ updated: 0, unchanged: 2 });
  });

  it('yetki: ofis (stok yönetme izni yok) ve teknisyen güncelleyemez; başka firmanın kartı etkilenmez', async () => {
    const m = await mats();
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    expect((await tech.client.post('/material-prices/bulk', { category: 'Kapı', target: 'SALE', percent: 10 })).status).toBe(403);
    expect((await tech.client.get('/material-prices/template')).status).toBe(403);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.post('/material-prices/bulk', { materialIds: [m.a.id], target: 'SALE', percent: 10 })).body).toMatchObject({ matched: 0, updated: 0 });
    expect((await get(m.a.id)).salePrice).toBe('1000.00');
  });
});

describe('urun-05: vadesi geçen borca kendiliğinden hatırlatma (varsayılan kapalı)', () => {
  const NOON = new Date(`${new Date().toISOString().slice(0, 10)}T09:00:00Z`); // İstanbul 12:00
  async function debtor(name: string, phone: string, daysAgo: number) {
    const c = (await owner.post('/customers', { name, phone })).body;
    const d = new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
    const r = await owner.post('/account/entries', { customerId: c.id, direction: 'DEBIT', amount: '1000', vatRate: '0', entryDate: d, dueDate: d, description: 'Parça', reason: 'Test' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return c as { id: string };
  }
  it('ayar kapalıyken hiçbir mesaj gitmez; açılınca yalnız vadesi yeterince geçmiş cariye, günde bir kez ve ayda en çok N kez gider', async () => {
    const { ReminderService } = await import('../src/account/reminder.service.js');
    const { sms, flush } = await import('./helpers.js');
    const svc = app.get(ReminderService);
    const late = await debtor('Geciken Site', '0532 111 00 01', 30);
    await debtor('Yeni Borçlu', '0532 111 00 02', 2);
    sms(app).outbox.length = 0;
    expect((await owner.get('/account/settings')).body.autoReminder).toEqual({ enabled: false, overdueDays: 7, maxPerMonth: 1 });
    expect(await svc.autoScan(NOON)).toEqual({ tenants: 0, sent: 0, skipped: 0 });
    await flush(app);
    expect(sms(app).outbox).toHaveLength(0);

    expect((await owner.put('/account/settings', { autoReminder: { enabled: true, overdueDays: 7, maxPerMonth: 1 } })).status).toBe(200);
    // Mesai dışı saatte çalışmaz
    expect((await svc.autoScan(new Date(`${NOON.toISOString().slice(0, 10)}T20:00:00Z`))).tenants).toBe(0);
    expect(await svc.autoScan(NOON)).toMatchObject({ tenants: 1, sent: 1 });
    await flush(app);
    expect(sms(app).outbox.map((m) => m.phone)).toEqual(['+905321110001']);
    // Aynı gün ikinci tarama göndermez
    expect((await svc.autoScan(NOON)).sent).toBe(0);
    // Ertesi gün: aralık ve aylık sınır yüzünden yine gitmez
    await sql(`DELETE FROM account_reminder WHERE kind = 'AUTO_REMINDER_RUN'`);
    expect(await svc.autoScan(NOON)).toMatchObject({ tenants: 1, sent: 0 });
    await flush(app);
    expect(sms(app).outbox).toHaveLength(1);
    const audit = await sql(`SELECT after FROM audit_log WHERE action = 'account.reminder_sms' AND entity_id = $1`, [late.id]);
    expect(audit[0].after).toMatchObject({ auto: true });
  });

  it('yetki: teknisyen ayarı açamaz', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    expect((await tech.client.put('/account/settings', { autoReminder: { enabled: true, overdueDays: 7, maxPerMonth: 1 } })).status).toBe(403);
    expect((await owner.get('/account/settings')).body.autoReminder.enabled).toBe(false);
  });
});

describe('urun-10: e-posta servisi kurulu mu bilgisi', () => {
  it('personel yalnız evet/hayır görür; müşteri (portal) kullanıcısı ve oturumsuz istek göremez', async () => {
    const s = await base();
    const r = await s.tech.client.get('/message-channels');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ email: { configured: true } }); // testte sahte sağlayıcı kurulu sayılır
    const { client } = await import('./helpers.js');
    expect((await client(app).get('/message-channels')).status).toBe(401);
    const inv = await owner.post('/invite-codes', { scopeType: 'BUILDING', scopeId: s.b.id, roleKey: 'building_manager' });
    const reg = await client(app).post('/public/portal/register', { code: inv.body.code, firstName: 'Portal', lastName: 'Yonetici', phone: '0532 777 00 11', password: 'Portal2026x', kvkk: true });
    expect(reg.status, JSON.stringify(reg.body)).toBe(201);
    const pending = (await owner.get('/customer-users?status=PENDING')).body;
    expect((await owner.post(`/portal/approvals/${pending[0].id}/approve`)).status).toBe(201);
    const portal = await loginAs(app, '0532 777 00 11', 'Portal2026x');
    expect((await portal.get('/message-channels')).status).toBe(403);
  });
});
