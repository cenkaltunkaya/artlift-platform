import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, istanbulDate } from '@artlift/shared';
import { ContractPdfService } from '../src/contracts/contract-pdf.service.js';
import { createStaff, flush, loginAs, OTHER_OWNER, OWNER, resetData, sms, startApp, type Client } from './helpers.js';

/** Ar-Ge tur 8 (satış tamamlama): sözleşme PDF'i, bitişe kalan gün süzgeci, Yenile ve zam bildirimi. */

const HERE = { latitude: 40.2219, longitude: 28.9667 };
const PHONE = '+905327776655';
const COST_KEYS = ['unitCost', 'laborCost', 'cost', 'profit', 'profitRate', 'costTotal', 'importData'];

let app: INestApplication;
let owner: Client;
let tenantId: string;
beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  tenantId = (await resetData()).a.tenantId;
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  sms(app).outbox.length = 0;
});
afterAll(async () => {
  await app.close();
});

function hasKey(o: unknown, keys: string[]): string | null {
  if (!o || typeof o !== 'object') return null;
  for (const [k, v] of Object.entries(o)) {
    if (keys.includes(k)) return k;
    const inner = hasKey(v, keys);
    if (inner) return inner;
  }
  return null;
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

/** pdftotext varsa PDF'in metni (yoksa null; veri denetimi yine çalışır). */
function pdfText(buf: Buffer): string | null {
  const dir = mkdtempSync(join(tmpdir(), 't8pdf-'));
  try {
    const f = join(dir, 'a.pdf');
    writeFileSync(f, buf);
    return execFileSync('pdftotext', ['-layout', f, '-'], { encoding: 'utf8' });
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function setup(count = 2) {
  const c = (await owner.post('/customers', { name: 'Gençsa Sitesi', phone: PHONE, address: 'Fevzi Çakmak Cd. 12', district: 'Nilüfer', city: 'Bursa', taxOffice: 'Nilüfer', taxNumber: '1234567890', defaultWithholdingTenths: 5 })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok', address: 'Ata Sk. No:7', district: 'Nilüfer', city: 'Bursa', ...HERE })).body;
  const elevators = [];
  for (let i = 0; i < count; i++) {
    const e = await owner.post('/elevators', { buildingId: b.id, name: `Asansör ${i + 1}`, identityNo: `16-NLF-00${i + 1}` });
    if (e.status !== 201) throw new Error(JSON.stringify(e.body));
    elevators.push(e.body);
  }
  return { c, b, elevators };
}

/** Bakım teklifi (iç maliyetli) → onay → sözleşme. */
async function contractFromQuote(customerId: string, lines: { elevatorId: string; unitPrice: string; unitCost?: string }[], startDate = istanbulDate()) {
  const q = (await owner.post('/quotes', { type: 'MAINTENANCE', customerId, lines })).body;
  expect((await owner.post(`/quotes/${q.id}/send`)).status).toBe(201);
  expect((await owner.post(`/quotes/${q.id}/decision`, { decision: 'APPROVED', channel: 'PHONE', byName: 'Mehmet Yılmaz', byRole: 'BUILDING_MANAGER' })).body.status).toBe('APPROVED');
  const conv = await owner.post(`/quotes/${q.id}/convert`, { startDate });
  expect(conv.status).toBe(201);
  return (await owner.get(`/contracts/${conv.body.contract.id}`)).body;
}

async function manualContract(customerId: string, body: object) {
  const c = await owner.post('/contracts', { customerId, ...body });
  if (c.status !== 201) throw new Error(JSON.stringify(c.body));
  const a = await owner.post(`/contracts/${c.body.id}/activate`);
  if (a.status !== 201) throw new Error(JSON.stringify(a.body));
  return a.body;
}

describe('Sözleşme PDF\'i', () => {
  it('asansör kodu, kimlik no ve adresi basılır; maliyet girmez; KDV ve tevkifat hesaplanır', async () => {
    const { c, elevators } = await setup();
    const [e1, e2] = elevators;
    const k = await contractFromQuote(c.id, [
      { elevatorId: e1.id, unitPrice: '1000', unitCost: '777.77' },
      { elevatorId: e2.id, unitPrice: '1500', unitCost: '888.88' },
    ]);
    expect(k.elevators[0].elevator.identityNo).toBe('16-NLF-001');

    const res = await getPdf(owner, `/contracts/${k.id}/pdf`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect((res.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    expect(res.headers['content-disposition']).toContain(`${k.number}.pdf`);

    const data = await app.get(ContractPdfService).data(tenantId, k.id);
    expect(hasKey(data, COST_KEYS)).toBeNull();
    expect(JSON.stringify(data)).not.toMatch(/777[.,]77|888[.,]88/);
    expect(data.elevators).toEqual([
      expect.objectContaining({ code: e1.code, identityNo: '16-NLF-001', address: 'Ata Sk. No:7, Nilüfer, Bursa', monthlyPrice: '1000.00' }),
      expect.objectContaining({ code: e2.code, identityNo: '16-NLF-002', monthlyPrice: '1500.00' }),
    ]);
    expect(data.customer).toMatchObject({ name: 'Gençsa Sitesi', address: 'Fevzi Çakmak Cd. 12, Nilüfer, Bursa', taxNumber: '1234567890' });
    // 2.500 + %20 KDV (500) − 5/10 tevkifat (250) = 2.750
    expect(data.totals).toMatchObject({ monthly: '2500.00', addVat: true, vatRate: '20', vat: '500.00', withholdingTenths: 5, withholding: '250.00', payable: '2750.00' });

    const text = pdfText(res.body as Buffer);
    if (text !== null) {
      expect(text).toContain(k.number);
      expect(text).toContain('16-NLF-001');
      expect(text).toContain(e1.code);
      expect(text).toContain('Ata Sk. No:7');
      expect(text).toContain('Gençsa Sitesi');
      expect(text).toContain('2.750,00');
      expect(text).not.toMatch(/777[.,]77|888[.,]88/);
    }
  });

  it('kimlik no boşsa "—"; çıkarılan asansör basılmaz; taslak PDF alınır', async () => {
    const { c, b } = await setup(0);
    const e1 = (await owner.post('/elevators', { buildingId: b.id, name: 'Kimliksiz' })).body;
    const e2 = (await owner.post('/elevators', { buildingId: b.id, name: 'Çıkacak' })).body;
    const draft = (await owner.post('/contracts', { customerId: c.id, startDate: istanbulDate(), elevators: [{ elevatorId: e1.id, monthlyPrice: '900' }, { elevatorId: e2.id, monthlyPrice: '100' }] })).body;
    const ce2 = draft.elevators.find((x: { elevator: { id: string } }) => x.elevator.id === e2.id);
    expect((await owner.post(`/contracts/${draft.id}/elevators/${ce2.id}/remove`, {})).status).toBe(201);
    const data = await app.get(ContractPdfService).data(tenantId, draft.id);
    expect(data.status).toBe('DRAFT');
    expect(data.elevators).toHaveLength(1);
    expect(data.elevators[0]).toMatchObject({ code: e1.code, identityNo: null });
    expect((await getPdf(owner, `/contracts/${draft.id}/pdf`)).status).toBe(200);
  });

  it('sözleşme okuma izni olmayan 403, başka firma 404', async () => {
    const { c, elevators } = await setup(1);
    const k = await manualContract(c.id, { startDate: istanbulDate(), elevators: [{ elevatorId: elevators[0].id, monthlyPrice: '1000' }] });
    const tech = await createStaff(app, owner, 'Teknisyen', '+905320001122');
    expect((await getPdf(tech.client, `/contracts/${k.id}/pdf`)).status).toBe(403);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await getPdf(other, `/contracts/${k.id}/pdf`)).status).toBe(404);
    // Ofis personeli (sözleşme okuma izni var) indirir.
    const office = await createStaff(app, owner, 'Ofis Personeli', '+905320001133');
    expect((await getPdf(office.client, `/contracts/${k.id}/pdf`)).status).toBe(200);
  });
});

describe('Bitişe kalan gün süzgeci', () => {
  it('30 / 60 / 90 gün içinde biten aktif sözleşmeler, bitişe göre sıralı', async () => {
    const { c, elevators } = await setup(4);
    const day = istanbulDate();
    const start = addDays(day, -300);
    const mk = (i: number, endIn: number) => manualContract(c.id, { startDate: start, endDate: addDays(day, endIn), elevators: [{ elevatorId: elevators[i].id, monthlyPrice: '1000' }] });
    const k80 = await mk(0, 80);
    const k20 = await mk(1, 20);
    const k50 = await mk(2, 50);
    await mk(3, 200);
    const ids = async (days: number) => ((await owner.get(`/contracts?expiringWithin=${days}`)).body.items as { id: string }[]).map((x) => x.id);
    expect(await ids(30)).toEqual([k20.id]);
    expect(await ids(60)).toEqual([k20.id, k50.id]);
    expect(await ids(90)).toEqual([k20.id, k50.id, k80.id]);
    const tech = await createStaff(app, owner, 'Teknisyen', '+905320001144');
    expect((await tech.client.get('/contracts?expiringWithin=30')).status).toBe(403);
  });
});

describe('Yenile ve zam bildirimi', () => {
  it('tek sözleşmeden yüzdeli yenileme teklifi; açık teklif varken yenisi açılmaz; gönderimde zam bildirimi gider', async () => {
    const { c, elevators } = await setup();
    const [e1, e2] = elevators;
    const k = await contractFromQuote(c.id, [
      { elevatorId: e1.id, unitPrice: '1000' },
      { elevatorId: e2.id, unitPrice: '1500' },
    ]);
    const r = await owner.post('/contracts/renewal-quotes', { contractIds: [k.id], increasePercent: '10' });
    expect(r.status).toBe(201);
    expect(r.body.created).toHaveLength(1);
    const periodStart = addDays(k.endDate, 1);
    expect(r.body.created[0]).toMatchObject({ contractId: k.id, periodStart });
    const quoteId = r.body.created[0].quoteId as string;
    const again = await owner.post('/contracts/renewal-quotes', { contractIds: [k.id], increasePercent: '10' });
    expect(again.body).toMatchObject({ created: [], skipped: [{ contractId: k.id, reason: 'OPEN_RENEWAL_QUOTE', quoteId }] });
    // Ayrıntıda yenileme teklifi görünür (düğme "Yenileme teklifini aç" olur).
    const detail = (await owner.get(`/contracts/${k.id}`)).body;
    expect(detail.quotes.find((q: { id: string }) => q.id === quoteId)).toMatchObject({ status: 'DRAFT', renewalPeriodStart: periodStart });
    // Yetki: teklif hazırlama izni olmayan teknisyen yenileyemez.
    const tech = await createStaff(app, owner, 'Teknisyen', '+905320001155');
    expect((await tech.client.post('/contracts/renewal-quotes', { contractIds: [k.id], increasePercent: '10' })).status).toBe(403);

    sms(app).outbox.length = 0;
    expect((await owner.post(`/quotes/${quoteId}/send`)).status).toBe(201);
    await flush(app);
    const msg = sms(app).outbox.find((x) => x.phone === PHONE && x.text.includes(quoteId));
    const [y, m, d] = periodStart.split('-');
    expect(msg?.text).toContain('2.750,00');
    expect(msg?.text).toContain(`${d}.${m}.${y}`);
    expect(msg?.text).toContain(`/portal/quotes/${quoteId}`);
    expect(msg?.text).toMatch(/aylık bakım ücreti/);
  });

  it('olağan bakım teklifi "teklif hazır" metniyle gider (zam bildirimi değil)', async () => {
    const { c, elevators } = await setup(1);
    const q = (await owner.post('/quotes', { type: 'MAINTENANCE', customerId: c.id, lines: [{ elevatorId: elevators[0].id, unitPrice: '1000' }] })).body;
    expect((await owner.post(`/quotes/${q.id}/send`)).status).toBe(201);
    await flush(app);
    const msg = sms(app).outbox.find((x) => x.phone === PHONE && x.text.includes(q.id));
    expect(msg?.text).toContain(q.number);
    expect(msg?.text).not.toMatch(/aylık bakım ücreti/);
  });
});
