import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, istanbulDate } from '@artlift/shared';
import { QuoteService } from '../src/quotes/quote.service.js';
import { QuotePdfService } from '../src/quotes/quote-pdf.service.js';
import { client, createStaff, loginAs, OTHER_OWNER, OWNER, resetData, flush, sms, startApp, paperOf, type Client } from './helpers.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const PASS = 'Portal2026x';
const COST_KEYS = ['unitCost', 'laborCost', 'cost', 'profit', 'profitRate', 'costTotal'];

let app: INestApplication;
let owner: Client;
let tenantId: string;
beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  tenantId = (await resetData()).a.tenantId;
  sms(app).outbox.length = 0;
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

/** Nesnede (iç içe) verilen anahtarlardan biri var mı? */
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

async function setup() {
  const c = (await owner.post('/customers', { name: 'Gençsa Sitesi', phone: '0532 111 00 00' })).body;
  const b1 = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok', managerName: 'Ceren', managerPhone: '0532 999 88 77' })).body;
  const b2 = (await owner.post('/buildings', { customerId: c.id, name: 'B Blok' })).body;
  const e1 = (await owner.post('/elevators', { buildingId: b1.id, name: 'A Asansör' })).body;
  const e2 = (await owner.post('/elevators', { buildingId: b2.id, name: 'B Asansör' })).body;
  const m = (await owner.post('/materials', { name: 'Kapı kontağı', unit: 'PIECE', salePrice: 150, vatRate: 20, purchasePrice: 100 })).body;
  return { c, b1, b2, e1, e2, m };
}

function repairQuote(c: string, b: string, materialId: string, extra: object = {}) {
  return owner.post('/quotes', {
    type: 'REPAIR',
    customerId: c,
    buildingId: b,
    title: 'Kapı tamiri',
    withholdingTenths: 7,
    lines: [
      { materialId, quantity: 2 },
      { name: 'İşçilik', unit: 'HOUR', quantity: '1', unitPrice: '400', laborCost: '250' },
    ],
    ...extra,
  });
}

async function portalUser(scopeType: 'BUILDING' | 'CUSTOMER', scopeId: string, roleKey: string, phone: string) {
  const inv = await owner.post('/invite-codes', { scopeType, scopeId, roleKey });
  if (inv.status !== 201) throw new Error(JSON.stringify(inv.body));
  const r = await client(app).post('/public/portal/register', { code: inv.body.code, firstName: 'Portal', lastName: roleKey, phone, password: PASS, kvkk: true });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  const list = await owner.get(`/customer-users?q=${phone.replace(/\D/g, '').slice(-7)}`);
  await owner.post(`/portal/approvals/${list.body[0].id}/approve`);
  const c = client(app);
  await c.post('/auth/login', { phone, password: PASS });
  return c;
}

async function getPdf(c: Client, url: string) {
  return c.agent
    .get(`/api/v1${url}`)
    .set({ 'x-tenant': c.tenant })
    .buffer(true)
    .parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (x: Buffer) => chunks.push(x));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
}

describe('Teklif: kalemler, toplamlar, numara ve revizyon', () => {
  it('genel indirim satır tutarlarına gömülmez: satırlar ara toplamı verir, genel indirim bir kez düşülür (ekran ve PDF)', async () => {
    const { c, b1, m } = await setup();
    const q = (
      await repairQuote(c.id, b1.id, m.id, {
        withholdingTenths: 0,
        discountType: 'AMOUNT',
        discountValue: '100',
        lines: [
          { materialId: m.id, quantity: 2, discountType: 'PERCENT', discountValue: '10' },
          { name: 'İşçilik', unit: 'HOUR', quantity: '1', unitPrice: '400' },
        ],
      })
    ).body;
    // 2×150=300, %10 kalem indirimi → 270; işçilik 400; ara toplam 670; genel indirim 100 → matrah 570.
    expect(q.lines.map((l: { amount: string }) => l.amount)).toEqual(['270.00', '400.00']);
    expect(q.totals).toMatchObject({ subtotal: '670.00', generalDiscount: '100.00', net: '570.00', vat: '114.00', grandTotal: '684.00' });
    const data = await app.get(QuotePdfService).data(tenantId, q.id);
    expect(data.lines.map((l) => l.amount)).toEqual(['270.00', '400.00']);
    expect(data.lines[0]).not.toHaveProperty('net');
    const sum = data.lines.reduce((a, l) => a + Number(l.amount), 0);
    expect(sum.toFixed(2)).toBe(data.totals.subtotal);
    expect((Number(data.totals.subtotal) - Number(data.totals.generalDiscount)).toFixed(2)).toBe(data.totals.net);
  });

  it('malzeme kalemi karttan dolar; toplamlar tevkifatla sunucuda hesaplanır; maliyet yalnızca yetkiliye döner', async () => {
    const { c, b1, m } = await setup();
    const res = await repairQuote(c.id, b1.id, m.id);
    expect(res.status).toBe(201);
    const q = res.body;
    const year = istanbulDate().slice(0, 4);
    expect(q).toMatchObject({ number: `TKL-${year}-0001`, revision: 0, displayNumber: `TKL-${year}-0001`, status: 'DRAFT', type: 'REPAIR', addVat: true, validityDays: 30 });
    expect(q.lines[0]).toMatchObject({ name: 'Kapı kontağı', unit: 'PIECE', quantity: 2, unitPrice: '150.00', vatRate: '20', net: '300.00', vat: '60.00', unitCost: '100.00', cost: '200.00', profit: '100.00' });
    expect(q.lines[1]).toMatchObject({ name: 'İşçilik', unit: 'HOUR', net: '400.00', laborCost: '250.00', cost: '250.00' });
    expect(q.totals).toMatchObject({ net: '700.00', vat: '140.00', withholdingTenths: 7, withholding: '98.00', totalWithVat: '840.00', grandTotal: '742.00', cost: '450.00', profit: '250.00', profitRate: '35.71' });

    // Ofis personelinde quote.view_cost yok: maliyet alanları hiç dönmez.
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const seen = await office.client.get(`/quotes/${q.id}`);
    expect(seen.status).toBe(200);
    expect(hasKey(seen.body, COST_KEYS)).toBeNull();
    expect(seen.body.totals.grandTotal).toBe('742.00');
    const list = await office.client.get('/quotes');
    expect(list.body.items[0]).toMatchObject({ number: q.number, grandTotal: '742.00' });
    expect(hasKey(list.body, COST_KEYS)).toBeNull();
    expect(hasKey((await owner.get('/quotes')).body.items[0], ['costTotal'])).toBe('costTotal');

    // Ofis kalemleri düzenler (maliyeti göremez/gönderemez); kayıtlı maliyet korunur.
    const edit = await office.client.patch(`/quotes/${q.id}`, {
      version: seen.body.version,
      lines: [
        { id: seen.body.lines[0].id, materialId: m.id, quantity: 3, unitCost: '1' },
        { id: seen.body.lines[1].id, name: 'İşçilik', unit: 'HOUR', quantity: 1, unitPrice: '500', laborCost: '1' },
      ],
    });
    expect(edit.status).toBe(200);
    expect(edit.body.totals.net).toBe('950.00');
    const again = (await owner.get(`/quotes/${q.id}`)).body;
    expect(again.lines.map((l: { unitCost: string | null; laborCost: string | null }) => [l.unitCost, l.laborCost])).toEqual([['100.00', null], [null, '250.00']]);
    expect(again.totals.cost).toBe('550.00');
    // Eski sürümle düzenleme 409.
    expect((await office.client.patch(`/quotes/${q.id}`, { version: seen.body.version, title: 'x' })).body.code).toBe('VERSION_CONFLICT');

    // Gönderim: bina yöneticisine portal bağlantılı SMS (tutar yok); gönderilmiş teklif düzenlenemez.
    // Gönder onayı: SMS'in gideceği numara gizlenmiş olarak döner.
    expect((await office.client.get(`/quotes/${q.id}/send-preview`)).body).toEqual({ sms: true, phone: '+90 532 *** ** 77' });
    const sent = await office.client.post(`/quotes/${q.id}/send`);
    expect(sent.status).toBe(201);
    expect(sent.body).toMatchObject({ status: 'SENT', validUntil: addDays(istanbulDate(), 30), daysLeft: 30 });
    await flush(app);
    const msg = sms(app).outbox.find((x) => x.phone === '+905329998877');
    expect(msg?.text).toContain(q.number);
    expect(msg?.text).toContain(`/portal/quotes/${q.id}`);
    // Tutar SMS'te olmamalı; bağlantıdaki rastgele kimlik bu rakamları içerebileceği için bağlantı çıkarılarak bakılır.
    expect(msg?.text.replace(/https?:\/\/\S+/g, '')).not.toContain('742');
    expect((await owner.patch(`/quotes/${q.id}`, { version: sent.body.version, title: 'x' })).body.code).toBe('QUOTE_NOT_DRAFT');
    expect((await owner.post(`/quotes/${q.id}/send`)).body.code).toBe('QUOTE_NOT_DRAFT');
    // Veritabanı da gönderilmiş teklifin kalemini değiştirmeye izin vermez.
    await expect(sql('UPDATE quote_line SET unit_price = 1 WHERE quote_id = $1', [q.id])).rejects.toThrow(/QUOTE_NOT_DRAFT/);

    // Cevap bekleyenler listesi
    const awaiting = await owner.get('/quotes?view=awaiting');
    expect(awaiting.body.items).toHaveLength(1);
    expect(awaiting.body.items[0]).toMatchObject({ status: 'SENT', daysWaiting: 0 });

    // Revizyon: aynı numara Rev.1 taslak; eskisi "yerine yenisi geldi" ve görünür.
    const rev = await owner.post(`/quotes/${q.id}/revise`);
    expect(rev.status).toBe(201);
    expect(rev.body).toMatchObject({ number: q.number, revision: 1, displayNumber: `${q.number} / Rev.1`, status: 'DRAFT' });
    expect(rev.body.lines).toHaveLength(2);
    expect(rev.body.totals.cost).toBe('550.00');
    expect(rev.body.revisions.map((r: { revision: number; status: string }) => [r.revision, r.status])).toEqual([
      [0, 'SUPERSEDED'],
      [1, 'DRAFT'],
    ]);
    expect((await owner.post(`/quotes/${q.id}/revise`)).body.code).toBe('QUOTE_NOT_REVISABLE');
    expect((await owner.get('/quotes')).body.items.map((i: { revision: number }) => i.revision)).toEqual([1]);
    expect((await owner.get('/quotes?superseded=true')).body.items).toHaveLength(2);
    // Yeni teklif sıradaki numarayı alır.
    expect((await repairQuote(c.id, b1.id, m.id)).body.number).toBe(`TKL-${year}-0002`);

    const audit = await owner.get(`/audit-logs?entityType=quote&entityId=${q.id}`);
    expect(audit.body.items.map((i: { action: string }) => i.action)).toEqual(expect.arrayContaining(['quote.create', 'quote.update', 'quote.send', 'quote.supersede']));
  });

  it('teknisyen teklif göremez/hazırlayamaz; bina yöneticisi ofis uç noktalarına giremez; başka firma göremez', async () => {
    const { c, b1, m } = await setup();
    const q = (await repairQuote(c.id, b1.id, m.id)).body;
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    for (const url of ['/quotes', `/quotes/${q.id}`, `/quotes/${q.id}/pdf`, `/quotes/${q.id}/send-preview`, '/quotes/stats']) expect((await tech.client.get(url)).status, url).toBe(403);
    expect((await tech.client.post('/quotes', { type: 'REPAIR', customerId: c.id })).status).toBe(403);
    expect((await tech.client.post(`/quotes/${q.id}/send`)).status).toBe(403);

    const manager = await portalUser('BUILDING', b1.id, 'building_manager', '0532 700 00 01');
    expect((await manager.get('/quotes')).status).toBe(403);
    expect((await manager.post(`/quotes/${q.id}/decision`, { decision: 'APPROVED', channel: 'PHONE', byName: 'Mehmet Yılmaz', byRole: 'BUILDING_MANAGER' })).status).toBe(403);

    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get(`/quotes/${q.id}`)).status).toBe(404);
    expect((await other.get('/quotes')).body.items).toHaveLength(0);
    expect((await other.post('/quotes', { type: 'REPAIR', customerId: c.id })).body.code).toBe('CUSTOMER_NOT_FOUND');
  });

  it('süre dolumu taraması, hatırlatma (bir kez) ve süre uzatma', async () => {
    const { c, b1, m } = await setup();
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const q = (await repairQuote(c.id, b1.id, m.id, { validityDays: 10 })).body;
    await owner.post(`/quotes/${q.id}/send`);
    const scan = app.get(QuoteService);
    const day = 86_400_000;

    expect(await scan.dailyScan(new Date(Date.now() + 3 * day))).toMatchObject({ expired: 0, reminded: 0 });
    expect(await scan.dailyScan(new Date(Date.now() + 8 * day))).toMatchObject({ expired: 0, reminded: 1 });
    expect(await scan.dailyScan(new Date(Date.now() + 9 * day))).toMatchObject({ expired: 0, reminded: 0 });
    const notes = await office.client.get('/notifications');
    expect(notes.body.items.some((n: { type: string; data: { number: string } }) => n.type === 'quote.reminder' && n.data.number === q.number)).toBe(true);
    expect((await owner.get('/notifications')).body.items.some((n: { type: string }) => n.type === 'quote.reminder')).toBe(true);

    expect(await scan.dailyScan(new Date(Date.now() + 12 * day))).toMatchObject({ expired: 1, reminded: 0 });
    const expired = (await owner.get(`/quotes/${q.id}`)).body;
    expect(expired.status).toBe('EXPIRED');
    // Ofis süreyi uzatıp yeniden gönderebilir.
    const ext = await owner.post(`/quotes/${q.id}/extend`, { validityDays: 15 });
    expect(ext.body).toMatchObject({ status: 'SENT', validUntil: addDays(istanbulDate(), 15) });
    const audit = await owner.get(`/audit-logs?entityType=quote&entityId=${q.id}`);
    expect(audit.body.items.map((i: { action: string }) => i.action)).toEqual(expect.arrayContaining(['quote.expire', 'quote.extend']));
  });

  it('ofis kararı: kanal, not ve imzalı belge; iptal gerekçeli', async () => {
    const { c, b1, m } = await setup();
    const q = (await repairQuote(c.id, b1.id, m.id)).body;
    expect((await owner.post(`/quotes/${q.id}/decision`, { decision: 'APPROVED', channel: 'PHONE', byName: 'Mehmet Yılmaz', byRole: 'BUILDING_MANAGER' })).body.code).toBe('QUOTE_NOT_SENT');
    await owner.post(`/quotes/${q.id}/send`);
    const bad = await owner.agent
      .post(`/api/v1/quotes/${q.id}/decision`)
      .set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' })
      .field('data', JSON.stringify({ decision: 'APPROVED', channel: 'WRITTEN' }))
      .attach('document', Buffer.from('not an image'), { filename: 'x.png', contentType: 'image/png' });
    expect(bad.body.code).toBe('INVALID_FILE_TYPE');
    const ok = await owner.agent
      .post(`/api/v1/quotes/${q.id}/decision`)
      .set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' })
      .field('data', JSON.stringify({ decision: 'APPROVED', channel: 'WRITTEN', note: 'Islak imzalı onay geldi' }))
      .attach('document', PNG, { filename: 'onay.png', contentType: 'image/png' });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ status: 'APPROVED', decision: { source: 'OFFICE', channel: 'WRITTEN', note: 'Islak imzalı onay geldi', hasFile: true, decidedBy: { firstName: OWNER.firstName } } });
    const file = await owner.get(`/quotes/${q.id}/decision-file`);
    expect(file.headers['content-type']).toBe('image/png');
    // Onaylı tamirat teklifi "onaylı işler" listesinde; dönüştürülmez.
    expect((await owner.get('/quotes?view=approved_work')).body.items.map((i: { id: string }) => i.id)).toEqual([q.id]);
    expect((await owner.post(`/quotes/${q.id}/convert`)).body.code).toBe('QUOTE_NOT_CONVERTIBLE');

    const q2 = (await repairQuote(c.id, b1.id, m.id)).body;
    expect((await owner.post(`/quotes/${q2.id}/cancel`, { reason: '' })).status).toBe(422);
    expect((await owner.post(`/quotes/${q2.id}/cancel`, { reason: 'Müşteri vazgeçti' })).body).toMatchObject({ status: 'CANCELLED', cancelReason: 'Müşteri vazgeçti' });
    expect((await owner.post(`/quotes/${q2.id}/cancel`, { reason: 'Tekrar' })).body.code).toBe('QUOTE_CLOSED');

    const stats = await owner.get('/quotes/stats');
    expect(stats.body).toMatchObject({ approved: 1, decided: 1, acceptanceRate: 100, archived: 1 });
    // Banttaki sayılar tek dokunuşla açılan listeyle aynıdır (26.12.2026); işe dönüşen de onaylanandır, tür süzgeci ikisine de uyar.
    await sql(`UPDATE quote SET status = 'CONVERTED' WHERE id = $1`, [q.id]);
    const ids = async (query: string) => (await owner.get(`/quotes?${query}`)).body.items.map((i: { id: string }) => i.id);
    expect(await ids('view=approved')).toEqual([q.id]);
    expect(await ids('view=archive')).toEqual([q2.id]);
    expect(await ids('view=approved&type=MAINTENANCE')).toEqual([]);
    expect((await owner.get('/quotes/stats')).body).toMatchObject({ approved: 1, archived: 1 });
    expect((await owner.get('/quotes/stats?type=MAINTENANCE')).body).toMatchObject({ approved: 0, archived: 0 });
  });

  it('arızadan parça teklifi: asansör, cari ve arızadaki parçalar dolu taslak', async () => {
    const { c, b1, e1, m } = await setup();
    const f = (await owner.post('/faults', { elevatorId: e1.id, description: 'Kapı kapanmıyor' })).body;
    await sql(`UPDATE fault SET parts = $1::jsonb WHERE id = $2`, [JSON.stringify([{ materialId: m.id, name: 'Kapı kontağı', quantity: 1 }, { name: 'Kablo', quantity: 2.5, unit: 'METER' }]), f.id]);
    const res = await owner.post(`/quotes/from-fault/${f.id}`, {});
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ type: 'PARTS', status: 'DRAFT', customer: { id: c.id }, building: { id: b1.id }, elevatorIds: [e1.id], fault: { id: f.id, number: f.number } });
    expect(res.body.lines.map((l: { name: string; unitPrice: string; quantity: number; unit: string }) => [l.name, l.unitPrice, l.quantity, l.unit])).toEqual([
      ['Kapı kontağı', '150.00', 1, 'PIECE'],
      ['Kablo', '0.00', 2.5, 'METER'],
    ]);
    // Düğmeye tekrar basılınca yeni taslak açılmaz, hazırlanan taslak döner.
    const again = await owner.post(`/quotes/from-fault/${f.id}`, {});
    expect(again.body.id).toBe(res.body.id);
    expect((await sql(`SELECT count(*)::int AS n FROM quote WHERE fault_id = $1`, [f.id]))[0].n).toBe(1);

    // 19.12 (Cenk): teklif süreci arıza ekranında fiyatsız görünür; onaylanınca parçalar kapatma formuna hazır gelir.
    const fd = await owner.get(`/faults/${f.id}`);
    expect(fd.body.faultQuotes).toEqual([expect.objectContaining({ id: res.body.id, number: res.body.number, status: 'DRAFT', parts: [{ name: 'Kapı kontağı', quantity: 1, unit: 'PIECE' }] })]);
    expect(JSON.stringify(fd.body.faultQuotes)).not.toMatch(/unitPrice|Total|cost/i);
    expect(fd.body.approvedParts).toEqual([]);
    await sql(`UPDATE quote SET status = 'APPROVED' WHERE id = $1`, [res.body.id]);
    const fa = await owner.get(`/faults/${f.id}`);
    expect(fa.body.faultQuotes[0].status).toBe('APPROVED');
    expect(fa.body.approvedParts).toEqual([{ materialId: m.id, name: 'Kapı kontağı', quantity: 1, unit: 'PIECE', partRequestId: `quote:${res.body.id}` }]);
  });

  it('carinin varsayılan tevkifatı yeni teklife, arızadan ve yenilemeden açılan teklife gelir; verilen değer (0 dahil) korunur', async () => {
    const c = (await owner.post('/customers', { name: 'Özel Şifa Hastanesi', defaultWithholdingTenths: 5 })).body;
    const b = (await owner.post('/buildings', { customerId: c.id, name: 'Ana Bina' })).body;
    const e = (await owner.post('/elevators', { buildingId: b.id, name: 'Yatak Asansörü' })).body;
    const line = { name: 'İşçilik', unit: 'HOUR', quantity: '1', unitPrice: '1000', vatRate: '20' };
    const plain = await owner.post('/quotes', { type: 'REPAIR', customerId: c.id, buildingId: b.id, lines: [line] });
    expect(plain.status).toBe(201);
    expect(plain.body.withholdingTenths).toBe(5);
    expect(plain.body.totals).toMatchObject({ net: '1000.00', vat: '200.00', withholding: '100.00', grandTotal: '1100.00' });
    expect((await owner.post('/quotes', { type: 'REPAIR', customerId: c.id, lines: [line], withholdingTenths: 0 })).body.withholdingTenths).toBe(0);
    expect((await owner.post('/quotes', { type: 'REPAIR', customerId: c.id, lines: [line], withholdingTenths: 9 })).body.withholdingTenths).toBe(9);
    // Para alanında kuruştan fazla hane yuvarlanmaz.
    const bad = await owner.post('/quotes', { type: 'REPAIR', customerId: c.id, lines: [{ ...line, unitPrice: '10.555' }] });
    expect(bad.status).toBe(422);
    expect(Object.values(bad.body.fields)).toContain('errors.money_scale');

    const f = (await owner.post('/faults', { elevatorId: e.id, description: 'Kapı kapanmıyor' })).body;
    expect((await owner.post(`/quotes/from-fault/${f.id}`, {})).body.withholdingTenths).toBe(5);

    const k = await owner.post('/contracts', { customerId: c.id, startDate: '2026-01-01', endDate: '2026-12-31', elevators: [{ elevatorId: e.id, monthlyPrice: '1000' }] });
    await owner.post(`/contracts/${k.body.id}/activate`);
    const r = await owner.post('/contracts/renewal-quotes', { contractIds: [k.body.id], increasePercent: '10' });
    expect(r.body.created).toHaveLength(1);
    expect((await owner.get(`/quotes/${r.body.created[0].quoteId}`)).body.withholdingTenths).toBe(5);
  });
});

describe('Portal: bina yöneticisinin teklifleri', () => {
  it('kapsamdaki gönderilmiş teklifleri görür, onaylar/reddeder; kapsam dışı 404, görevli/sakin 403; maliyet dönmez', async () => {
    const { c, b1, b2, m } = await setup();
    const qa = (await repairQuote(c.id, b1.id, m.id)).body;
    const qb = (await repairQuote(c.id, b2.id, m.id)).body;
    const qc = (await repairQuote(c.id, '', m.id, { buildingId: null, title: 'Cari geneli' })).body;
    const draft = (await repairQuote(c.id, b1.id, m.id)).body;
    for (const q of [qa, qb, qc]) expect((await owner.post(`/quotes/${q.id}/send`)).status).toBe(201);

    const manager = await portalUser('BUILDING', b1.id, 'building_manager', '0532 700 00 01');
    const list = await manager.get('/portal/quotes');
    expect(list.status).toBe(200);
    expect(list.body.map((q: { id: string }) => q.id)).toEqual([qa.id]);
    expect((await manager.get(`/portal/quotes/${qb.id}`)).status).toBe(404);
    expect((await manager.get(`/portal/quotes/${qc.id}`)).status).toBe(404);
    expect((await manager.get(`/portal/quotes/${draft.id}`)).status).toBe(404);
    expect((await manager.post(`/portal/quotes/${qb.id}/approve`)).status).toBe(404);
    expect((await getPdf(manager, `/portal/quotes/${qb.id}/pdf`)).status).toBe(404);

    const detail = await manager.get(`/portal/quotes/${qa.id}`);
    expect(detail.body).toMatchObject({ status: 'SENT', canDecide: true, totals: { grandTotal: '742.00' } });
    expect(hasKey(detail.body, COST_KEYS)).toBeNull();
    expect(hasKey(detail.body, ['userAgent', 'decisionIp', 'createdBy'])).toBeNull();

    const pdf = await getPdf(manager, `/portal/quotes/${qa.id}/pdf`);
    expect(pdf.status).toBe(200);
    expect(paperOf(pdf.body as Buffer)).toBe('A4');
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    // mobil-18: uygulamaya verilen kısa ömürlü PDF adresi yalnız bu teklifi açar; kapsam dışı / yetkisiz kişi adres alamaz.
    const link = await manager.post(`/portal/quotes/${qa.id}/pdf-link`);
    expect(link.status).toBe(201);
    const path = link.body.path as string;
    const anon = client(app);
    const opened = await getPdf(anon, path);
    expect(opened.status).toBe(200);
    expect(opened.headers['cache-control']).toBe('private, no-store');
    expect((opened.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    expect((await anon.get(path.replace(qa.id, qb.id))).status).toBe(404);
    expect((await anon.get(path.replace(/e=\d+/, 'e=99999999999'))).status).toBe(404);
    expect((await anon.get(`/public/quote-pdf/${qa.id}`)).status).toBe(404);
    expect((await manager.post(`/portal/quotes/${qb.id}/pdf-link`)).status).toBe(404);
    const caretaker = await portalUser('BUILDING', b1.id, 'building_staff', '0532 700 00 77');
    expect((await caretaker.post(`/portal/quotes/${qa.id}/pdf-link`)).status).toBe(403);
    // PDF'e giden veride iç maliyet ve kâr yok.
    const data = await app.get(QuotePdfService).data(tenantId, qa.id);
    expect(hasKey(data, COST_KEYS)).toBeNull();
    expect(data.totals.grandTotal).toBe('742.00');

    const approve = await manager.agent.post(`/api/v1/portal/quotes/${qa.id}/approve`).set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift', 'user-agent': 'TestTelefon/1.0' }).send({});
    expect(approve.status).toBe(201);
    expect(approve.body).toMatchObject({ status: 'APPROVED', canDecide: false, decision: { source: 'PORTAL', decidedBy: { firstName: 'Portal' } } });
    expect((await manager.post(`/portal/quotes/${qa.id}/approve`)).body.code).toBe('QUOTE_NOT_SENT');
    const office = (await owner.get(`/quotes/${qa.id}`)).body;
    expect(office.decision).toMatchObject({ source: 'PORTAL', userAgent: 'TestTelefon/1.0' });
    expect((await owner.get('/notifications')).body.items.some((n: { type: string }) => n.type === 'quote.decided')).toBe(true);

    // Cari düzeyindeki yönetici carinin tüm binalarının (ve cari geneli) tekliflerini görür.
    const top = await portalUser('CUSTOMER', c.id, 'building_manager', '0532 700 00 02');
    expect((await top.get('/portal/quotes')).body.map((q: { id: string }) => q.id).sort()).toEqual([qa.id, qb.id, qc.id].sort());
    const rej = await top.post(`/portal/quotes/${qb.id}/reject`, { reason: 'Fiyat yüksek' });
    expect(rej.body).toMatchObject({ status: 'REJECTED', decision: { source: 'PORTAL', note: 'Fiyat yüksek' } });

    // Süresi geçmiş teklif portaldan onaylanamaz.
    await sql(`UPDATE quote SET valid_until = $1 WHERE id = $2`, [addDays(istanbulDate(), -1), qc.id]);
    expect((await top.post(`/portal/quotes/${qc.id}/approve`)).body.code).toBe('QUOTE_EXPIRED');
    expect((await top.get(`/portal/quotes/${qc.id}`)).body.canDecide).toBe(false);

    // Görevli ve sakin teklif görmez.
    const resident = await portalUser('BUILDING', b1.id, 'resident', '0532 700 00 03');
    const staff = await portalUser('BUILDING', b1.id, 'building_staff', '0532 700 00 04');
    for (const u of [resident, staff]) {
      expect((await u.get('/portal/quotes')).status).toBe(403);
      expect((await u.get(`/portal/quotes/${qa.id}`)).status).toBe(403);
      expect((await u.post(`/portal/quotes/${qc.id}/approve`)).status).toBe(403);
    }
  });
});

describe('Aday müşteri', () => {
  it('ad + telefonla açılır; listelere, bakıma, portala ve QR etiketine girmez; teklifi olur; müşteriye dönüşür', async () => {
    expect((await owner.post('/customers', { name: 'Aday Apartman', status: 'PROSPECT' })).status).toBe(422);
    const p = await owner.post('/customers', { name: 'Aday Apartman', status: 'PROSPECT', phone: '0532 555 00 11' });
    expect(p.status).toBe(201);
    expect(p.body.status).toBe('PROSPECT');
    const b = (await owner.post('/buildings', { customerId: p.body.id, name: 'Aday Bina' })).body;
    const e = (await owner.post('/elevators', { buildingId: b.id, name: 'Aday Asansör' })).body;
    const real = (await owner.post('/customers', { name: 'Gerçek Müşteri' })).body;
    const rb = (await owner.post('/buildings', { customerId: real.id, name: 'Gerçek Bina' })).body;
    await owner.post('/elevators', { buildingId: rb.id, name: 'Gerçek Asansör' });

    expect((await owner.get('/customers')).body.items.map((x: { name: string }) => x.name)).toEqual(['Gerçek Müşteri']);
    expect((await owner.get('/customers?customerStatus=PROSPECT')).body.items.map((x: { name: string }) => x.name)).toEqual(['Aday Apartman']);
    expect((await owner.get('/customers?customerStatus=all')).body.items).toHaveLength(2);
    expect((await owner.get('/elevators')).body.items.map((x: { name: string }) => x.name)).toEqual(['Gerçek Asansör']);
    expect((await owner.get(`/elevators?customerId=${p.body.id}`)).body.items).toHaveLength(1);

    const month = await owner.get('/maintenance');
    expect(month.body.items.map((x: { elevator: { name: string } }) => x.elevator.name)).toEqual(['Gerçek Asansör']);
    expect((await owner.post('/invite-codes', { scopeType: 'CUSTOMER', scopeId: p.body.id, roleKey: 'building_manager' })).body.code).toBe('CUSTOMER_IS_PROSPECT');
    expect((await owner.post('/invite-codes', { scopeType: 'BUILDING', scopeId: b.id, roleKey: 'resident' })).body.code).toBe('CUSTOMER_IS_PROSPECT');
    expect((await client(app).get(`/public/portal/code/${e.code}`)).status).toBe(404);
    expect((await owner.post('/elevators/labels', { ids: [e.id] })).body).toEqual([]);

    // Adaya bakım teklifi verilebilir; onaylansa da müşteriye dönüşmeden sözleşme açılmaz.
    const q = await owner.post('/quotes', { type: 'MAINTENANCE', customerId: p.body.id, lines: [{ elevatorId: e.id, unitPrice: '1000' }] });
    expect(q.status).toBe(201);
    expect(q.body.lines[0]).toMatchObject({ name: `Aday Asansör (${e.code})`, unit: 'MONTH' });
    expect((await owner.get(`/quotes/${q.body.id}/send-preview`)).body).toEqual({ sms: false, phone: null });
    await owner.post(`/quotes/${q.body.id}/send`);
    await flush(app);
    expect(sms(app).outbox).toHaveLength(0);
    await owner.post(`/quotes/${q.body.id}/decision`, { decision: 'APPROVED', channel: 'IN_PERSON', byName: 'Mehmet Yılmaz', byRole: 'BUILDING_MANAGER' });
    expect((await owner.post(`/quotes/${q.body.id}/convert`)).body.code).toBe('CUSTOMER_IS_PROSPECT');

    // Dönüştürürken SMS ayarı onay penceresinden değiştirilebilir.
    const conv = await owner.post(`/customers/${p.body.id}/convert`, { smsEnabled: !p.body.smsEnabled });
    expect(conv.status).toBe(201);
    expect(conv.body).toMatchObject({ status: 'ACTIVE', smsEnabled: !p.body.smsEnabled, duplicates: [] });
    expect((await owner.post(`/customers/${p.body.id}/convert`)).body.code).toBe('CUSTOMER_NOT_PROSPECT');
    expect((await owner.post(`/quotes/${q.body.id}/convert`)).body.contract.number).toMatch(/^SZL-\d{4}-0001$/);
    expect((await owner.get('/maintenance')).body.items).toHaveLength(2);
  });
});

describe('Ar-Ge 19.12: aday müşteriye asansörsüz bakım teklifi', () => {
  it('kalemler elle yazılır, gönderilir; onaydan sonra asansör kayıtları açılıp kalemler eşleştirilerek sözleşmeye dönüşür', async () => {
    const p = (await owner.post('/customers', { name: 'Yeni Aday Sitesi', status: 'PROSPECT', phone: '0532 555 00 12' })).body;
    const q = await owner.post('/quotes', {
      type: 'MAINTENANCE',
      customerId: p.id,
      lines: [
        { name: 'A Blok asansörü (8 durak)', unit: 'MONTH', quantity: '1', unitPrice: '1500' },
        { name: 'B Blok asansörü (6 durak)', unit: 'MONTH', quantity: '1', unitPrice: '1200' },
      ],
    });
    expect(q.status).toBe(201);
    const sent = await owner.post(`/quotes/${q.body.id}/send`);
    expect(sent.status).toBe(201);
    expect(sent.body.status).toBe('SENT');
    await owner.post(`/quotes/${q.body.id}/decision`, { decision: 'APPROVED', channel: 'IN_PERSON', byName: 'Mehmet Yılmaz', byRole: 'BUILDING_MANAGER' });
    // Onaylı ama işe dönüşmemiş listesinde görünür.
    expect((await owner.get('/quotes/not-started')).body.items.map((i: { id: string }) => i.id)).toContain(q.body.id);
    expect((await owner.post(`/quotes/${q.body.id}/convert`)).body.code).toBe('CUSTOMER_IS_PROSPECT');

    await owner.post(`/customers/${p.id}/convert`, {});
    const b = (await owner.post('/buildings', { customerId: p.id, name: 'Yeni Aday – A/B Blok' })).body;
    const ea = (await owner.post('/elevators', { buildingId: b.id, name: 'A Blok Asansörü' })).body;
    const eb = (await owner.post('/elevators', { buildingId: b.id, name: 'B Blok Asansörü' })).body;
    const other = (await owner.post('/customers', { name: 'Başka Cari' })).body;
    const ob = (await owner.post('/buildings', { customerId: other.id, name: 'Başka Bina' })).body;
    const oe = (await owner.post('/elevators', { buildingId: ob.id, name: 'Başka Asansör' })).body;
    const [l1, l2] = q.body.lines as { id: string }[];

    expect((await owner.post(`/quotes/${q.body.id}/convert`)).body.code).toBe('QUOTE_MAINTENANCE_NEEDS_ELEVATOR');
    expect((await owner.post(`/quotes/${q.body.id}/convert`, { lineElevators: [{ lineId: l1!.id, elevatorId: oe.id }] })).body.code).toBe('ELEVATOR_NOT_FOUND');
    expect((await owner.post(`/quotes/${q.body.id}/convert`, { lineElevators: [{ lineId: crypto.randomUUID(), elevatorId: ea.id }] })).body.code).toBe('QUOTE_LINE_NOT_FOUND');
    expect((await owner.post(`/quotes/${q.body.id}/convert`, { lineElevators: [{ lineId: l1!.id, elevatorId: ea.id }, { lineId: l2!.id, elevatorId: ea.id }] })).body.code).toBe('QUOTE_DUPLICATE_ELEVATOR');
    const conv = await owner.post(`/quotes/${q.body.id}/convert`, { startDate: '2026-12-01', lineElevators: [{ lineId: l1!.id, elevatorId: ea.id }, { lineId: l2!.id, elevatorId: eb.id }] });
    expect(conv.status).toBe(201);
    const k = (await owner.get(`/contracts/${conv.body.contract.id}`)).body;
    expect(k).toMatchObject({ status: 'ACTIVE', elevatorCount: 2, monthlyTotal: '2700.00' });
    expect((await owner.get('/quotes/not-started')).body.items.map((i: { id: string }) => i.id)).not.toContain(q.body.id);

    // Etkin (aday olmayan) carinin bakım teklifi hâlâ asansörsüz gönderilemez.
    const plain = (await owner.post('/quotes', { type: 'MAINTENANCE', customerId: other.id, lines: [{ name: 'Genel', unitPrice: '1' }] })).body;
    expect((await owner.post(`/quotes/${plain.id}/send`)).body.code).toBe('QUOTE_MAINTENANCE_NEEDS_ELEVATOR');
  });
});

describe('Ar-Ge 19.12: onaylı tamirat/parça teklifinin işi', () => {
  it('teklife bağlı arıza kaydı açılıp teknisyene verilir; işe dönüşmemişler listesinden düşer; yetki ve firma ayrımı', async () => {
    const { c, b1, e1, m } = await setup();
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const q = (await repairQuote(c.id, b1.id, m.id, { elevatorIds: [e1.id] })).body;
    expect((await owner.post(`/quotes/${q.id}/schedule-fault`, {})).body.code).toBe('QUOTE_NOT_APPROVED');
    await owner.post(`/quotes/${q.id}/send`);
    await owner.post(`/quotes/${q.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' });

    const pending = (await owner.get('/quotes/not-started')).body;
    expect(pending.count).toBe(1);
    expect(pending.items[0]).toMatchObject({ id: q.id, type: 'REPAIR' });
    expect((await owner.get('/quotes?view=not_started')).body.items.map((i: { id: string }) => i.id)).toEqual([q.id]);
    // Ofis personeli maliyet görmez.
    expect(hasKey((await office.client.get('/quotes/not-started')).body, COST_KEYS)).toBeNull();

    // Teknisyen teklif göremez, işi kendine veremez; başka firma göremez.
    expect((await tech.client.get('/quotes/not-started')).status).toBe(403);
    expect((await tech.client.post(`/quotes/${q.id}/schedule-fault`, {})).status).toBe(403);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.post(`/quotes/${q.id}/schedule-fault`, {})).status).toBe(404);
    expect((await other.get('/quotes/not-started')).body.count).toBe(0);

    const r = await office.client.post(`/quotes/${q.id}/schedule-fault`, { assigneeId: tech.id, note: 'Perşembe sabah gidilecek' });
    expect(r.status).toBe(201);
    expect(r.body.fault).toMatchObject({ status: 'ASSIGNED', assigneeId: tech.id });
    expect(r.body.quote.fault).toMatchObject({ id: r.body.fault.id, status: 'ASSIGNED', assignee: { id: tech.id } });
    const f = (await owner.get(`/faults/${r.body.fault.id}`)).body;
    expect(f.description).toContain(q.displayNumber);
    expect(f.description).toContain('Kapı kontağı');
    expect(f.description).toContain('Perşembe sabah gidilecek');
    // Teknisyen fiyat görmez: açıklamaya tutar yazılmaz.
    expect(f.description).not.toMatch(/150|400|₺/);
    expect((await owner.get('/quotes/not-started')).body.count).toBe(0);
    expect((await owner.post(`/quotes/${q.id}/schedule-fault`, {})).body.code).toBe('QUOTE_HAS_FAULT');
    const audit = await sql(`SELECT action FROM audit_log WHERE entity_id = $1 AND action = 'quote.schedule_fault'`, [q.id]);
    expect(audit).toHaveLength(1);
  });

  it('backend-para-21: iş aynı anda iki kez teknisyene verilirse tek arıza açılır (sahipsiz arıza kalmaz); süre uzatma sürüm denetler', async () => {
    const { c, b1, e1, m } = await setup();
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const q = (await repairQuote(c.id, b1.id, m.id, { elevatorIds: [e1.id] })).body;
    await owner.post(`/quotes/${q.id}/send`);
    // Uzatma: eski sürümle gelen istek reddedilir, sürümsüz ve güncel sürümlü istek geçer.
    const sent = (await owner.get(`/quotes/${q.id}`)).body;
    expect((await owner.post(`/quotes/${q.id}/extend`, { validityDays: 20, version: sent.version - 1 })).body.code).toBe('VERSION_CONFLICT');
    const ext = await owner.post(`/quotes/${q.id}/extend`, { validityDays: 20, version: sent.version });
    expect(ext.status).toBe(201);
    expect(ext.body.version).toBe(sent.version + 1);
    expect((await owner.post(`/quotes/${q.id}/extend`, { validityDays: 25 })).status).toBe(201);

    await owner.post(`/quotes/${q.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' });
    const before = (await sql(`SELECT count(*)::int AS n FROM fault`))[0].n;
    const rs = await Promise.all([1, 2, 3].map(() => owner.post(`/quotes/${q.id}/schedule-fault`, { assigneeId: tech.id })));
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    for (const r of rs.filter((x) => x.status === 409)) expect(r.body.code).toBe('QUOTE_HAS_FAULT');
    expect((await sql(`SELECT count(*)::int AS n FROM fault`))[0].n).toBe(before + 1);
    const row = (await sql(`SELECT fault_id, schedule_lock_at FROM quote WHERE id = $1`, [q.id]))[0];
    expect(row.fault_id).toBe(rs.find((r) => r.status === 201)!.body.fault.id);
    expect(row.schedule_lock_at).toBeNull();
  });

  it('backend-para-21: arıza açılamazsa kilit bırakılır, teklif yeniden denenebilir', async () => {
    const { c, b1, e1, m } = await setup();
    const q = (await repairQuote(c.id, b1.id, m.id, { elevatorIds: [e1.id] })).body;
    await owner.post(`/quotes/${q.id}/send`);
    await owner.post(`/quotes/${q.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' });
    // Personel olmayan birine atama arıza modülünde reddedilir.
    const bad = await owner.post(`/quotes/${q.id}/schedule-fault`, { assigneeId: crypto.randomUUID() });
    expect(bad.status).toBeGreaterThanOrEqual(400);
    expect((await sql(`SELECT schedule_lock_at FROM quote WHERE id = $1`, [q.id]))[0].schedule_lock_at).toBeNull();
    expect((await owner.post(`/quotes/${q.id}/schedule-fault`, {})).status).toBe(201);
  });

  it('teklifte asansör yoksa carinin asansörü seçilir; başka carinin asansörü reddedilir', async () => {
    const { c, b1, e1, m } = await setup();
    const q = (await repairQuote(c.id, b1.id, m.id)).body;
    await owner.post(`/quotes/${q.id}/send`);
    await owner.post(`/quotes/${q.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' });
    expect((await owner.post(`/quotes/${q.id}/schedule-fault`, {})).status).toBe(422);
    const x = (await owner.post('/customers', { name: 'Başka Cari' })).body;
    const xb = (await owner.post('/buildings', { customerId: x.id, name: 'X' })).body;
    const xe = (await owner.post('/elevators', { buildingId: xb.id, name: 'X Asansör' })).body;
    expect((await owner.post(`/quotes/${q.id}/schedule-fault`, { elevatorId: xe.id })).body.code).toBe('ELEVATOR_NOT_FOUND');
    const r = await owner.post(`/quotes/${q.id}/schedule-fault`, { elevatorId: e1.id });
    expect(r.status).toBe(201);
    expect(r.body.fault.status).toBe('OPEN');
  });
});
