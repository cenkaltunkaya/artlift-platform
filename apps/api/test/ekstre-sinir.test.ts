import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { istanbulDate } from '@artlift/shared';
import { STATEMENT_LIMIT } from '../src/account/account.service.js';
import { loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';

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
});
