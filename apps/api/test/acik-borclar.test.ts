import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { istanbulDate } from '@artlift/shared';
import { createStaff, loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';

/** Denetim 24.12.2026, web-kod-14: tahsilatı elle eşleştirirken carinin BÜTÜN açık borçları tek sorguda gelir. */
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

const TODAY = istanbulDate();
async function debit(customerId: string, amount: string, entryDate: string, description: string) {
  const r = await owner.post('/account/entries', { customerId, direction: 'DEBIT', amount, vatRate: '0', entryDate, description, reason: 'Açık borç testi' });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  return r.body as { id: string };
}

describe('GET /account/customers/:id/open-debits', () => {
  it('45 yeni borcun arkasında kalan eski ödenmemiş borç da gelir; en eski başta; kapanan ve ters kayıtlı borç gelmez', async () => {
    const c = (await owner.post('/customers', { name: 'Eski Borçlu Site' })).body as { id: string };
    const old = await debit(c.id, '500', '2023-01-15', 'Üç yıl önceki bakım');
    const reversed = await debit(c.id, '75', '2023-02-01', 'Yanlış yazılan borç');
    for (let i = 0; i < 45; i++) await debit(c.id, '10', TODAY, `Yeni borç ${i + 1}`);
    expect((await owner.post(`/account/entries/${reversed.id}/reverse`, { reason: 'Yanlış kayıt' })).status).toBeLessThan(300);

    const r = await owner.get(`/account/customers/${c.id}/open-debits`);
    expect(r.status).toBe(200);
    const items = r.body.items as { id: string; openAmount: string; direction: string }[];
    expect(items).toHaveLength(46);
    expect(items[0]!.id).toBe(old.id);
    expect(items[0]!.openAmount).toBe('500.00');
    expect(items.every((e) => e.direction === 'DEBIT' && Number(e.openAmount) > 0)).toBe(true);
    expect(items.some((e) => e.id === reversed.id)).toBe(false);

    // Eski borcun 200'ü ödenince açık tutar 300 olur; tamamı ödenince listeden çıkar.
    const pay = async (amount: string) => {
      const p = await owner.post('/payments', { customerId: c.id, amount, method: 'CASH', payerName: 'Site yöneticisi', paidOn: TODAY, allocations: [{ entryId: old.id, amount }] });
      if (p.status !== 201) throw new Error(JSON.stringify(p.body));
    };
    await pay('200');
    let after = (await owner.get(`/account/customers/${c.id}/open-debits`)).body.items as { id: string; openAmount: string }[];
    expect(after.find((e) => e.id === old.id)?.openAmount).toBe('300.00');
    await pay('300');
    after = (await owner.get(`/account/customers/${c.id}/open-debits`)).body.items;
    expect(after.some((e) => e.id === old.id)).toBe(false);
    expect(after).toHaveLength(45);
  });

  it('cari hesabı görme yetkisi olmayan rol açık borçları göremez; başka firmanın carisi bulunamaz', async () => {
    const c = (await owner.post('/customers', { name: 'Yetki Carisi' })).body as { id: string };
    await debit(c.id, '100', TODAY, 'Borç');
    const tech = await createStaff(app, owner, 'Teknisyen', '+905391110022');
    expect((await tech.client.get(`/account/customers/${c.id}/open-debits`)).status).toBe(403);
    expect((await owner.get('/account/customers/00000000-0000-4000-8000-000000000000/open-debits')).status).toBe(404);
  });
});
