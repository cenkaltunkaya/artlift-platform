import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { istanbulDate, LIST_CAP } from '@artlift/shared';
import { STATEMENT_LIMIT } from '../src/account/account.service.js';
import { loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';
import { portalUser } from './portal-kit.js';

/**
 * Denetim 24.12.2026, backend-para-20: ekstre satır sınırını aşınca kapanış bakiyesi ve toplamlar yanlış çıkıyordu
 * (yalnız gelen satırlardan hesaplanıyordu). Toplamlar artık dönemdeki tüm hareketlerden gelir.
 */
const TODAY = istanbulDate();
let app: INestApplication;
let owner: Client;
const original = STATEMENT_LIMIT.rows;
beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  await resetData();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
});
afterAll(async () => {
  STATEMENT_LIMIT.rows = original;
  await app.close();
});

describe('Ekstre satır sınırı', () => {
  it('sınır aşılınca toplamlar ve kapanış tüm hareketleri kapsar; en yeni satırlar gelir, yürüyen bakiye kapanışa bağlanır', async () => {
    const c = (await owner.post('/customers', { name: 'Çok Hareketli Site' })).body;
    for (const amount of ['100', '200', '300', '400']) {
      const r = await owner.post('/account/entries', { customerId: c.id, direction: 'DEBIT', amount, vatRate: '0', entryDate: TODAY, description: `Borç ${amount}`, reason: 'Sınır testi' });
      expect(r.status).toBe(201);
    }
    expect((await owner.post('/payments', { customerId: c.id, amount: '150', method: 'CASH', payerName: 'Ödeyen' })).status).toBe(201);

    const full = (await owner.get(`/account/customers/${c.id}/statement`)).body;
    expect(full).toMatchObject({ truncated: false, rowCount: 5, totalDebit: '1000.00', totalCredit: '150.00', closingBalance: '850.00' });
    expect(full.rows).toHaveLength(5);

    STATEMENT_LIMIT.rows = 2;
    try {
      const cut = (await owner.get(`/account/customers/${c.id}/statement`)).body;
      expect(cut).toMatchObject({ truncated: true, rowCount: 5, totalDebit: '1000.00', totalCredit: '150.00', openingBalance: '0.00', closingBalance: '850.00' });
      expect(cut.rows).toHaveLength(2);
      // En yeni iki satır: 400 borç ve 150 tahsilat; son satırın yürüyen bakiyesi kapanışa eşit.
      expect(cut.rows.map((r: { balance: string }) => r.balance)).toEqual(['1000.00', '850.00']);
      expect((await owner.get(`/account/customers/${c.id}`)).body.balance).toBe('850.00');
    } finally {
      STATEMENT_LIMIT.rows = original;
    }
  });

  it('backend-para-22: teklif, teklif kalemi, tahsilat ve sözleşme fiyatında para birimi veritabanında TL olarak sabit', async () => {
    const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
    await db.connect();
    try {
      for (const table of ['quote', 'quote_line', 'payment', 'contract_price']) {
        const found = await db.query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = $1 AND conrelid = $2::regclass`, [`${table}_currency_try`, table]);
        expect(found.rowCount).toBe(1);
        expect(found.rows[0].def).toContain(`currency = 'TRY'`);
      }
      const c = (await owner.post('/customers', { name: 'Döviz Denemesi' })).body;
      const q = await owner.post('/quotes', { type: 'REPAIR', customerId: c.id, lines: [{ name: 'Genel', unitPrice: '1' }] });
      expect(q.status).toBe(201);
      await expect(db.query(`UPDATE quote SET currency = 'USD' WHERE id = $1`, [q.body.id])).rejects.toThrow(/quote_currency_try/);
      await expect(db.query(`UPDATE quote_line SET currency = 'EUR' WHERE quote_id = $1`, [q.body.id])).rejects.toThrow(/quote_line_currency_try/);
    } finally {
      await db.end();
    }
  });

  it('sayfalanmayan listeler ortak sınırla (LIST_CAP) kesilir ve en yeni kayıtlar gelir; ekran sınıra ulaşınca not gösterir', async () => {
    const c = (await owner.post('/customers', { name: 'Uzun Liste Sitesi' })).body;
    const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok' })).body;
    const manager = await portalUser(app, owner, 'CUSTOMER', c.id, 'building_manager', '0532 700 20 01', 'Yönetici');
    expect(b.id).toBeTruthy();
    for (const amount of ['10', '20', '30']) expect((await owner.post('/payments', { customerId: c.id, amount, method: 'CASH', payerName: 'Ödeyen' })).status).toBe(201);
    const before = LIST_CAP.portalPayments;
    LIST_CAP.portalPayments = 2;
    try {
      const rows = (await manager.web.get(`/portal/account/${c.id}/payments`)).body as { amount: string }[];
      expect(rows.map((r) => r.amount)).toEqual(['30.00', '20.00']);
    } finally {
      LIST_CAP.portalPayments = before;
    }
  });
});
