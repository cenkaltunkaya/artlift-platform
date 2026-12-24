import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { istanbulDate } from '@artlift/shared';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';

/**
 * Denetim 24.12.2026, test-13: personel hesabında para kaydı açan işlemler (avansın nakit iadesi, mahsup, hasar
 * bedeli / düzeltme satırı) ile cari kaydı geri alma, harcama geri alma ve elle fatura numarası girme.
 * Her biri için: bakiye doğru mu, yetkisiz kişi yapabiliyor mu, başka firmanın kaydına dokunulabiliyor mu.
 */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const TODAY = istanbulDate();
const uuid = () => crypto.randomUUID();

let app: INestApplication;
let owner: Client;
let other: Client;
beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  await resetData();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
});
afterAll(async () => {
  await app.close();
});

async function sql(text: string, params: unknown[] = []) {
  const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await db.connect();
  try {
    return (await db.query(text, params)).rows as Record<string, unknown>[];
  } finally {
    await db.end();
  }
}

function expense(c: Client, data: Record<string, unknown>) {
  return c.agent
    .post('/api/v1/expenses')
    .set({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' })
    .field('data', JSON.stringify({ spentOn: TODAY, category: 'FUEL', clientId: uuid(), ...data }))
    .attach('photos', PNG, { filename: 'fis.png', contentType: 'image/png' });
}
type Cash = { id: string; type: string; isDefault: boolean; balance: string };
const central = async (c: Client = owner) => ((await c.get('/cash-accounts')).body as Cash[]).find((a) => a.isDefault)!;
type Account = { advanceDebt: string; owedToStaff: string; otherDebt?: string; balance: string; entries: { id: string; kind: string; amount: string; reversed: boolean }[] };
const account = async (userId: string, c: Client = owner) => (await c.get(`/staff-accounts/${userId}`)).body as Account;
const ledgerCount = async () => Number((await sql(`SELECT count(*)::int AS n FROM staff_ledger`))[0]!.n);

async function setup() {
  const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
  const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
  const c = (await owner.post('/customers', { name: 'Gençsa Sitesi' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok' })).body;
  await owner.post('/elevators', { buildingId: b.id, name: 'A Asansör', maintenanceTechnicianId: tech.id });
  expect((await owner.post('/account/entries', { customerId: c.id, direction: 'DEBIT', amount: '20000', vatRate: '0', description: 'Bakım', reason: 'Test borcu' })).status).toBe(201);
  return { tech, office, customer: c as { id: string } };
}
const fundCentral = async (customerId: string, amount: string) => expect((await owner.post('/payments', { customerId, amount, method: 'CASH', payerName: 'Ceren', cashAccountId: (await central()).id })).status).toBe(201);

/** 6.000 TL ödenmiş avans (merkez kasadan). */
async function paidAdvance(s: Awaited<ReturnType<typeof setup>>, amount = '6000') {
  await fundCentral(s.customer.id, amount);
  const a = await s.tech.client.post('/advances', { amount, reason: 'Ev kirası', installments: 3, clientId: uuid() });
  expect(a.status).toBe(201);
  expect((await owner.post(`/advances/${a.body.id}/approve`, {})).status).toBe(201);
  expect((await owner.post(`/advances/${a.body.id}/pay`, { cashAccountId: (await central()).id })).body.status).toBe('PAID');
  return a.body as { id: string };
}

/** Başka firmanın personeli ve merkez kasası. */
async function foreign() {
  const tech = await createStaff(app, other, 'Teknisyen', '0533 777 77 77');
  return { tech, cashId: (await central(other)).id };
}

describe('test-13 Avansın nakit iadesi (repay)', () => {
  it('bakiye: iade kasaya girer, avans borcu düşer; kalandan fazlası reddedilir; tamamı ödenince avans kapanır', async () => {
    const s = await setup();
    const a = await paidAdvance(s);
    expect(await account(s.tech.id)).toMatchObject({ advanceDebt: '6000.00', balance: '6000.00' });
    expect((await central()).balance).toBe('0.00');
    const cashId = (await central()).id;

    expect((await owner.post(`/staff-accounts/${s.tech.id}/repay`, { amount: '2500.50', cashAccountId: cashId, advanceId: a.id, note: 'Elden' })).status).toBe(201);
    expect(await account(s.tech.id)).toMatchObject({ advanceDebt: '3499.50', balance: '3499.50' });
    expect((await central()).balance).toBe('2500.50');
    expect(await sql(`SELECT 1 FROM audit_log WHERE action = 'staff_account.repay'`)).toHaveLength(1);

    // Kalandan fazlası, sıfır ve eksi tutar reddedilir; hiçbir şey yazılmaz.
    const before = await ledgerCount();
    const over = await owner.post(`/staff-accounts/${s.tech.id}/repay`, { amount: '3499.51', cashAccountId: cashId, advanceId: a.id });
    expect(over.status).toBe(400);
    expect(over.body.code).toBe('AMOUNT_EXCEEDS_DEBT');
    for (const amount of ['0', '-10', 'abc']) expect((await owner.post(`/staff-accounts/${s.tech.id}/repay`, { amount, cashAccountId: cashId, advanceId: a.id })).status, amount).toBe(422);
    expect(await ledgerCount()).toBe(before);
    expect((await central()).balance).toBe('2500.50');

    expect((await owner.post(`/staff-accounts/${s.tech.id}/repay`, { amount: '3499.50', cashAccountId: cashId, advanceId: a.id })).status).toBe(201);
    expect(await account(s.tech.id)).toMatchObject({ advanceDebt: '0.00', balance: '0.00' });
    expect((await central()).balance).toBe('6000.00');
    expect((await owner.get(`/advances/${a.id}`)).body.status).toBe('CLOSED');
  });

  it('yetki: teknisyen ve ofis personeli iade işleyemez; personelin kendisi de kendi borcunu kapatamaz', async () => {
    const s = await setup();
    const a = await paidAdvance(s);
    const cashId = (await central()).id;
    const before = await ledgerCount();
    for (const c of [s.tech.client, s.office.client]) expect((await c.post(`/staff-accounts/${s.tech.id}/repay`, { amount: '100', cashAccountId: cashId, advanceId: a.id })).status).toBe(403);
    expect(await ledgerCount()).toBe(before);
    expect((await account(s.tech.id)).advanceDebt).toBe('6000.00');
  });

  it('firma sınırı: başka firmanın personeline, avansına ya da kasasına iade yazılamaz', async () => {
    const s = await setup();
    const a = await paidAdvance(s);
    const f = await foreign();
    const cashId = (await central()).id;
    const before = await ledgerCount();
    // Başka firmanın yetkilisi bu firmanın personeline/avansına dokunamaz.
    const fromOther = await other.post(`/staff-accounts/${s.tech.id}/repay`, { amount: '100', cashAccountId: f.cashId, advanceId: a.id });
    expect(fromOther.body.code).toBe('STAFF_NOT_FOUND');
    expect((await other.get(`/staff-accounts/${s.tech.id}`)).status).toBe(404);
    // Bu firmanın yetkilisi başka firmanın personeline ya da kasasına yazamaz.
    expect((await owner.post(`/staff-accounts/${f.tech.id}/repay`, { amount: '100', cashAccountId: cashId })).body.code).toBe('STAFF_NOT_FOUND');
    expect((await owner.post(`/staff-accounts/${s.tech.id}/repay`, { amount: '100', cashAccountId: f.cashId, advanceId: a.id })).status).toBe(404);
    // Başka personelin avansı bu personelin hesabına bağlanamaz.
    expect((await owner.post(`/staff-accounts/${s.office.id}/repay`, { amount: '100', cashAccountId: cashId, advanceId: a.id })).status).toBe(404);
    expect(await ledgerCount()).toBe(before);
    expect((await central()).balance).toBe('0.00');
    expect((await central(other)).balance).toBe('0.00');
  });
});

describe('test-13 Mahsup (offset)', () => {
  /** 6.000 avans borcu + 800 TL kendi cebinden onaylı harcama (firma personele borçlu). */
  async function withBoth() {
    const s = await setup();
    const a = await paidAdvance(s);
    const e = await expense(s.tech.client, { amount: '800', paymentSource: 'OWN' });
    expect(e.status).toBe(201);
    expect((await owner.post(`/expenses/${e.body.id}/approve`, {})).status).toBe(201);
    expect(await account(s.tech.id)).toMatchObject({ advanceDebt: '6000.00', owedToStaff: '800.00', balance: '5200.00' });
    return { s, a };
  }

  it('bakiye: firmanın borcu avanstan düşülür; net bakiye değişmez, kasa oynamaz; alacaktan ya da avanstan fazlası reddedilir', async () => {
    const { s, a } = await withBoth();
    const cashBefore = (await central()).balance;
    const r = await owner.post(`/staff-accounts/${s.tech.id}/offset`, { advanceId: a.id, amount: '500' });
    expect(r.status).toBe(201);
    expect(await account(s.tech.id)).toMatchObject({ advanceDebt: '5500.00', owedToStaff: '300.00', balance: '5200.00' });
    expect((await central()).balance).toBe(cashBefore);
    expect(await sql(`SELECT amount::text FROM staff_ledger WHERE kind = 'OFFSET' ORDER BY amount`)).toEqual([{ amount: '-500.00' }, { amount: '500.00' }]);
    expect(await sql(`SELECT 1 FROM audit_log WHERE action = 'staff_account.offset' AND entity_id = $1`, [a.id])).toHaveLength(1);

    // Kalan alacak 300: 300,01 reddedilir.
    const over = await owner.post(`/staff-accounts/${s.tech.id}/offset`, { advanceId: a.id, amount: '300.01' });
    expect(over.status).toBe(400);
    expect(over.body.code).toBe('AMOUNT_EXCEEDS_DEBT');
    expect((await owner.post(`/staff-accounts/${s.tech.id}/offset`, { advanceId: a.id, amount: '0' })).status).toBe(422);
    expect((await owner.post(`/staff-accounts/${s.tech.id}/offset`, { advanceId: a.id, amount: '300' })).status).toBe(201);
    expect(await account(s.tech.id)).toMatchObject({ advanceDebt: '5200.00', owedToStaff: '0.00', balance: '5200.00' });
    // Alacak kalmadı: bir kuruş bile mahsup edilemez.
    expect((await owner.post(`/staff-accounts/${s.tech.id}/offset`, { advanceId: a.id, amount: '0.01' })).body.code).toBe('AMOUNT_EXCEEDS_DEBT');
  });

  it('yetki ve firma sınırı: teknisyen/ofis yapamaz; başka firma ve başka personelin avansı 404', async () => {
    const { s, a } = await withBoth();
    const f = await foreign();
    const before = await ledgerCount();
    for (const c of [s.tech.client, s.office.client]) expect((await c.post(`/staff-accounts/${s.tech.id}/offset`, { advanceId: a.id, amount: '100' })).status).toBe(403);
    expect((await other.post(`/staff-accounts/${s.tech.id}/offset`, { advanceId: a.id, amount: '100' })).status).toBe(404);
    expect((await owner.post(`/staff-accounts/${f.tech.id}/offset`, { advanceId: a.id, amount: '100' })).status).toBe(404);
    expect((await owner.post(`/staff-accounts/${s.office.id}/offset`, { advanceId: a.id, amount: '100' })).status).toBe(404);
    expect(await ledgerCount()).toBe(before);
    expect(await account(s.tech.id)).toMatchObject({ advanceDebt: '6000.00', owedToStaff: '800.00' });
  });
});

describe('test-13 Hasar bedeli / düzeltme satırı (entries)', () => {
  it('bakiye: artı tutar personeli borçlandırır, eksi tutar firmayı; gerekçe zorunlu, sıfır tutar olmaz; işlem geçmişine yazılır', async () => {
    const s = await setup();
    const dmg = await owner.post(`/staff-accounts/${s.tech.id}/entries`, { kind: 'ASSET_DAMAGE', amount: '750.25', reason: 'Matkap kırıldı' });
    expect(dmg.status).toBe(201);
    expect((await account(s.tech.id)).balance).toBe('750.25');
    const adj = await owner.post(`/staff-accounts/${s.tech.id}/entries`, { kind: 'ADJUSTMENT', amount: '-1000', reason: 'Eksik yazılan yol parası' });
    expect(adj.status).toBe(201);
    expect(await account(s.tech.id)).toMatchObject({ owedToStaff: '249.75', balance: '-249.75' });
    // Personel kendi hesabında satırı görür.
    const mine = (await s.tech.client.get('/me/account')).body as Account;
    expect(mine.balance).toBe('-249.75');
    expect(await sql(`SELECT 1 FROM audit_log WHERE action = 'staff_account.entry'`)).toHaveLength(2);

    const before = await ledgerCount();
    expect((await owner.post(`/staff-accounts/${s.tech.id}/entries`, { kind: 'ADJUSTMENT', amount: '100' })).status).toBe(422);
    expect((await owner.post(`/staff-accounts/${s.tech.id}/entries`, { kind: 'ADJUSTMENT', amount: '0', reason: 'Sıfır' })).status).toBe(422);
    // Yalnız iki tür elle girilir: avans/ödeme türleri bu uçtan yazılamaz.
    for (const kind of ['ADVANCE', 'REIMBURSED', 'CASH_REPAY', 'DEDUCTION']) expect((await owner.post(`/staff-accounts/${s.tech.id}/entries`, { kind, amount: '100', reason: 'Deneme' })).status, kind).toBe(422);
    expect(await ledgerCount()).toBe(before);
  });

  it('yetki ve firma sınırı: teknisyen/ofis satır ekleyemez; başka firmanın personeline ve olmayan kişiye eklenemez', async () => {
    const s = await setup();
    const f = await foreign();
    const before = await ledgerCount();
    const body = { kind: 'ADJUSTMENT', amount: '-5000', reason: 'Kendime alacak' };
    for (const c of [s.tech.client, s.office.client]) expect((await c.post(`/staff-accounts/${s.tech.id}/entries`, body)).status).toBe(403);
    for (const r of [await other.post(`/staff-accounts/${s.tech.id}/entries`, body), await owner.post(`/staff-accounts/${f.tech.id}/entries`, body), await owner.post(`/staff-accounts/${uuid()}/entries`, body)]) {
      expect(r.status).toBe(400);
      expect(r.body.code).toBe('STAFF_NOT_FOUND');
    }
    expect(await ledgerCount()).toBe(before);
    expect((await account(s.tech.id)).balance).toBe('0.00');
    expect((await account(f.tech.id, other)).balance).toBe('0.00');
  });
});

describe('test-13 Harcama geri alma (restore)', () => {
  it('silinen harcama geri gelir; yetkisiz kişi ve başka firma geri alamaz; silinmemiş kayıt geri alınamaz', async () => {
    const s = await setup();
    const e = (await expense(s.tech.client, { amount: '120', paymentSource: 'OWN', category: 'MEAL' })).body as { id: string };
    expect((await owner.post(`/expenses/${e.id}/restore`)).status).toBe(409);
    expect((await owner.post(`/expenses/${e.id}/delete`, { reason: 'Yanlış girildi' })).status).toBe(201);
    const listed = async () => ((await owner.get('/expenses')).body.items as { id: string }[]).map((x) => x.id);
    expect(await listed()).not.toContain(e.id);

    expect((await s.tech.client.post(`/expenses/${e.id}/restore`)).status).toBe(403);
    expect((await other.post(`/expenses/${e.id}/restore`)).status).toBe(404);
    expect(await listed()).not.toContain(e.id);

    const r = await owner.post(`/expenses/${e.id}/restore`);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ id: e.id, amount: '120.00' });
    expect(await listed()).toContain(e.id);
    expect(await sql(`SELECT 1 FROM audit_log WHERE action = 'expense.restore' AND entity_id = $1`, [e.id])).toHaveLength(1);
    // "Sil" bekleyen harcamayı reddeder; geri alınan kayıt reddedilmiş olarak döner ve para etkisi doğurmaz.
    expect(r.body.status).toBe('REJECTED');
    expect((await owner.post(`/expenses/${e.id}/approve`, {})).status).toBe(409);
    expect(await account(s.tech.id)).toMatchObject({ owedToStaff: '0.00', balance: '0.00' });
    expect((await owner.post(`/expenses/${e.id}/restore`)).status).toBe(409);
  });
});

describe('test-13 Cari kaydı geri alma (account entries restore)', () => {
  it('silinen borç geri alınınca bakiye eski haline döner; yetkisiz kişi ve başka firma geri alamaz', async () => {
    const s = await setup();
    const balance = async () => (await owner.get(`/account/customers/${s.customer.id}`)).body.balance as string;
    expect(await balance()).toBe('20000.00');
    const d = await owner.post('/account/entries', { customerId: s.customer.id, direction: 'DEBIT', amount: '1500', vatRate: '0', description: 'Denetim ücreti', reason: 'Elle borç' });
    expect(d.status).toBe(201);
    const id = (d.body.id ?? d.body.entry?.id) as string;
    expect(id).toBeTruthy();
    expect(await balance()).toBe('21500.00');

    expect((await owner.post(`/account/entries/${id}/restore`)).status).toBe(409);
    expect((await owner.post(`/account/entries/${id}/delete`, { reason: 'Yanlış cari' })).status).toBe(201);
    expect(await balance()).toBe('20000.00');

    expect((await s.tech.client.post(`/account/entries/${id}/restore`)).status).toBe(403);
    expect((await other.post(`/account/entries/${id}/restore`)).status).toBe(404);
    expect(await balance()).toBe('20000.00');

    const r = await owner.post(`/account/entries/${id}/restore`);
    expect(r.status).toBe(201);
    // Geri alınan kayıt ve ters kaydı yeniden görünür; ters kayıt yerinde kaldığı için bakiye değişmez (borç geri gelmez).
    expect(await sql(`SELECT count(*)::int AS n FROM account_entry WHERE deleted_at IS NOT NULL`)).toEqual([{ n: 0 }]);
    expect(await balance()).toBe('20000.00');
    expect(await sql(`SELECT 1 FROM audit_log WHERE action = 'account.restore' AND entity_id = $1`, [id])).toHaveLength(1);
  });
});

describe('test-13 Elle fatura numarası listesi (invoice-numbers)', () => {
  it('aktarılmış kayda numara yazılır; aktarılmamış ve bulunmayan satırlar ayrı bildirilir; yetkisiz kişi ve başka firma yazamaz', async () => {
    const s = await setup();
    const rows = await sql(`SELECT id, number FROM account_entry WHERE kind <> 'REVERSAL' ORDER BY created_at LIMIT 1`);
    const ref = rows[0]!.number as string;
    const id = rows[0]!.id as string;
    const body = { rows: [{ ref, invoiceNo: 'GIB2026000000123' }, { ref: 'CH-1999-9999', invoiceNo: 'X1' }] };

    expect((await s.tech.client.post('/account/invoice-numbers', body)).status).toBe(403);
    expect((await owner.post('/account/invoice-numbers', { rows: [] })).status).toBe(422);
    // Başka firma aynı kaynak numarasını gönderse de bu firmanın kaydı bulunmaz.
    const foreignTry = await other.post('/account/invoice-numbers', body);
    expect(foreignTry.status).toBe(201);
    expect(foreignTry.body.ok).toBe(0);
    expect(foreignTry.body.rows.map((x: { result: string }) => x.result)).toEqual(['NOT_FOUND', 'NOT_FOUND']);

    // Kayıt muhasebeye aktarılmadıysa numara yazılmaz.
    const early = await owner.post('/account/invoice-numbers', body);
    expect(early.status).toBe(201);
    expect(early.body.rows.map((x: { result: string }) => x.result)).toEqual(['NOT_EXPORTED', 'NOT_FOUND']);
    expect((await sql(`SELECT invoice_no FROM account_entry WHERE id = $1`, [id]))[0]!.invoice_no).toBeNull();

    expect((await owner.post('/account/exports', { from: TODAY, to: TODAY })).status).toBe(201);
    const r = await owner.post('/account/invoice-numbers', body);
    expect(r.status).toBe(201);
    const results = r.body.rows.map((x: { result: string }) => x.result) as string[];
    expect(results).toEqual(['OK', 'NOT_FOUND']);
    expect(await sql(`SELECT invoice_no, invoice_status FROM account_entry WHERE id = $1`, [id])).toEqual([{ invoice_no: 'GIB2026000000123', invoice_status: 'INVOICED' }]);
    expect(await sql(`SELECT 1 FROM audit_log WHERE action = 'account.invoice_no' AND entity_id = $1`, [id])).toHaveLength(1);
    expect(r.body.ok).toBe(results.filter((x) => x === 'OK').length);
  });
});
