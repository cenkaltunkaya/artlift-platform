import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { istanbulDate } from '@artlift/shared';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';

/**
 * Denetim 24.12.2026, backend-para-14: yanlış onaylanan harcama, yanlış ödenen avans, harcama iadesi ve avansın nakit
 * iadesi gerekçeyle geri alınır; kasa ve personel hesabı ters kayıtla eski haline döner.
 */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const TODAY = istanbulDate();
const uuid = () => crypto.randomUUID();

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
const cash = async () => (await owner.get('/cash-accounts')).body as Cash[];
const central = async () => (await cash()).find((a) => a.isDefault)!;
const staffCash = async () => (await cash()).find((a) => a.type === 'STAFF')!;
const account = async (userId: string) => (await owner.get(`/staff-accounts/${userId}`)).body as { advanceDebt: string; owedToStaff: string; balance: string; entries: { id: string; kind: string; reversed: boolean }[] };

async function setup() {
  const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
  const c = (await owner.post('/customers', { name: 'Gençsa Sitesi' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok' })).body;
  await owner.post('/elevators', { buildingId: b.id, name: 'A Asansör', maintenanceTechnicianId: tech.id });
  expect((await owner.post('/account/entries', { customerId: c.id, direction: 'DEBIT', amount: '20000', vatRate: '0', description: 'Bakım', reason: 'Test borcu' })).status).toBe(201);
  return { tech, customer: c };
}
const collect = async (tech: Client, customerId: string, amount: string) => {
  const p = await tech.post('/payments', { clientId: uuid(), customerId, amount, method: 'CASH', payerName: 'Ceren Yılmaz' });
  expect(p.status).toBe(201);
  return p.body as { id: string };
};
const fundCentral = async (customerId: string, amount: string) => expect((await owner.post('/payments', { customerId, amount, method: 'CASH', payerName: 'Ceren', cashAccountId: (await central()).id })).status).toBe(201);

describe('Harcama onayını geri al', () => {
  it('kendi cebinden harcama: onay geri alınınca personel alacağı ters kayıtla kapanır, harcama yeniden onay bekler', async () => {
    const { tech } = await setup();
    const e = (await expense(tech.client, { amount: '750', paymentSource: 'OWN' })).body;
    expect((await owner.post(`/expenses/${e.id}/approve`, {})).body.status).toBe('APPROVED');
    expect((await account(tech.id)).owedToStaff).toBe('750.00');
    // Onaylanmamış harcamada, gerekçesiz ve yetkisiz istekte geri alma yok.
    expect((await owner.post(`/expenses/${e.id}/unapprove`, {})).status).toBe(422);
    expect((await tech.client.post(`/expenses/${e.id}/unapprove`, { reason: 'Yanlış' })).status).toBe(403);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.post(`/expenses/${e.id}/unapprove`, { reason: 'Yanlış tutar' })).status).toBe(404);

    const u = await owner.post(`/expenses/${e.id}/unapprove`, { reason: 'Tutar yanlış onaylandı' });
    expect(u.status).toBe(201);
    expect(u.body).toMatchObject({ status: 'SUBMITTED', decidedBy: null });
    const acc = await account(tech.id);
    expect(acc).toMatchObject({ owedToStaff: '0.00', balance: '0.00' });
    expect(acc.entries.find((x) => x.kind === 'EXPENSE_OWED')!.reversed).toBe(true);
    expect(acc.entries.some((x) => x.kind === 'REVERSAL')).toBe(true);
    expect((await owner.post(`/expenses/${e.id}/unapprove`, { reason: 'İkinci kez' })).body.code).toBe('EXPENSE_NOT_APPROVED');
    expect(await sql(`SELECT 1 FROM audit_log WHERE action = 'expense.unapprove' AND entity_id = $1`, [e.id])).toHaveLength(1);
    // Yeniden (doğru) onaylanabilir.
    expect((await owner.post(`/expenses/${e.id}/approve`, {})).body.status).toBe('APPROVED');
    expect((await account(tech.id)).owedToStaff).toBe('750.00');
  });

  it('personele ödenmiş harcamanın onayı, ödeme geri alınmadan geri alınamaz; iade ters kaydedilince para kasaya döner', async () => {
    const { tech, customer } = await setup();
    await fundCentral(customer.id, '1000');
    const e = (await expense(tech.client, { amount: '400', paymentSource: 'OWN' })).body;
    await owner.post(`/expenses/${e.id}/approve`, {});
    expect((await owner.post(`/staff-accounts/${tech.id}/reimburse`, { amount: '400', cashAccountId: (await central()).id })).status).toBe(201);
    expect((await central()).balance).toBe('600.00');
    expect((await owner.post(`/expenses/${e.id}/unapprove`, { reason: 'Yanlış onay' })).body.code).toBe('EXPENSE_ALREADY_REIMBURSED');

    const row = (await account(tech.id)).entries.find((x) => x.kind === 'REIMBURSED')!;
    expect((await tech.client.post(`/staff-ledger/${row.id}/reverse`, { reason: 'Yanlış kişi' })).status).toBe(403);
    expect((await owner.post(`/staff-ledger/${row.id}/reverse`, { reason: 'Yanlış kişiye ödendi' })).status).toBe(201);
    expect((await central()).balance).toBe('1000.00');
    expect((await account(tech.id)).owedToStaff).toBe('400.00');
    expect((await owner.post(`/staff-ledger/${row.id}/reverse`, { reason: 'İkinci kez' })).body.code).toBe('STAFF_LEDGER_REVERSED');
    expect(await sql(`SELECT amount::text, kind FROM cash_movement WHERE ref_type = 'STAFF_LEDGER' AND ref_id = $1 ORDER BY created_at`, [row.id])).toEqual([
      { amount: '-400.00', kind: 'REIMBURSE_OUT' },
      { amount: '400.00', kind: 'REVERSAL' },
    ]);
    // Artık onay da geri alınabilir.
    expect((await owner.post(`/expenses/${e.id}/unapprove`, { reason: 'Yanlış onay' })).status).toBe(201);
    expect((await account(tech.id)).balance).toBe('0.00');
  });

  it('tahsilat parasından harcama: onay geri alınınca para personel kasasına ve tahsilata geri yazılır; teslim edilmişse reddedilir', async () => {
    const { tech, customer } = await setup();
    const p = await collect(tech.client, customer.id, '1000');
    const e = (await expense(tech.client, { amount: '300', paymentSource: 'COLLECTION_CASH' })).body;
    expect((await owner.post(`/expenses/${e.id}/approve`, {})).body).toMatchObject({ status: 'APPROVED', cashPart: '300.00' });
    expect((await staffCash()).balance).toBe('700.00');
    const u = await owner.post(`/expenses/${e.id}/unapprove`, { reason: 'Fiş başka kişiye ait' });
    expect(u.status).toBe(201);
    expect((await staffCash()).balance).toBe('1000.00');
    expect(await sql(`SELECT spent_amount::text, handed_over_at FROM payment WHERE id = $1`, [p.id])).toEqual([{ spent_amount: '0.00', handed_over_at: null }]);

    // Tamamı harcanıp "teslim edildi" sayılan tahsilat geri açılır.
    const e2 = (await expense(tech.client, { amount: '1000', paymentSource: 'COLLECTION_CASH' })).body;
    await owner.post(`/expenses/${e2.id}/approve`, {});
    expect((await sql(`SELECT handed_over_at FROM payment WHERE id = $1`, [p.id]))[0]!.handed_over_at).not.toBeNull();
    expect((await owner.post(`/expenses/${e2.id}/unapprove`, { reason: 'Yanlış tutar' })).status).toBe(201);
    expect(await sql(`SELECT spent_amount::text, handed_over_at FROM payment WHERE id = $1`, [p.id])).toEqual([{ spent_amount: '0.00', handed_over_at: null }]);
    expect((await staffCash()).balance).toBe('1000.00');

    // Kalanı ofise teslim edilmiş tahsilattan düşülen harcama kendiliğinden geri alınmaz; hiçbir şey değişmez.
    const e3 = (await expense(tech.client, { amount: '200', paymentSource: 'COLLECTION_CASH' })).body;
    await owner.post(`/expenses/${e3.id}/approve`, {});
    expect((await owner.post('/cash-accounts/handover', { paymentIds: [p.id] })).status).toBe(201);
    expect((await owner.post(`/expenses/${e3.id}/unapprove`, { reason: 'Yanlış' })).body.code).toBe('EXPENSE_CASH_HANDED_OVER');
    expect((await owner.get(`/expenses/${e3.id}`)).body.status).toBe('APPROVED');
    expect((await staffCash()).balance).toBe('0.00');
    expect((await central()).balance).toBe('800.00');
  });
});

describe('Avans ödemesini ve nakit iadeyi geri al', () => {
  async function paidAdvance(amount = '6000') {
    const { tech, customer } = await setup();
    await fundCentral(customer.id, amount);
    const a = (await tech.client.post('/advances', { amount, reason: 'Ev kirası', installments: 3, clientId: uuid() })).body;
    await owner.post(`/advances/${a.id}/approve`, {});
    expect((await owner.post(`/advances/${a.id}/pay`, { cashAccountId: (await central()).id })).body.status).toBe('PAID');
    return { tech, a };
  }

  it('yanlış ödenen avans geri alınır: para kasaya döner, personel borcu kapanır, avans yeniden "onaylandı" olur ve yeniden ödenebilir', async () => {
    const { tech, a } = await paidAdvance();
    expect((await central()).balance).toBe('0.00');
    expect((await tech.client.post(`/advances/${a.id}/unpay`, { reason: 'Yanlış' })).status).toBe(403);
    expect((await owner.post(`/advances/${a.id}/unpay`, {})).status).toBe(422);
    const u = await owner.post(`/advances/${a.id}/unpay`, { reason: 'Yanlış kasadan ödendi' });
    expect(u.status).toBe(201);
    expect(u.body).toMatchObject({ status: 'APPROVED' });
    expect((await central()).balance).toBe('6000.00');
    expect((await account(tech.id))).toMatchObject({ advanceDebt: '0.00', balance: '0.00' });
    expect(await sql(`SELECT amount::text, kind FROM cash_movement WHERE ref_type = 'ADVANCE' AND ref_id = $1 ORDER BY created_at`, [a.id])).toEqual([
      { amount: '-6000.00', kind: 'ADVANCE_OUT' },
      { amount: '6000.00', kind: 'REVERSAL' },
    ]);
    expect(await sql(`SELECT 1 FROM audit_log WHERE action = 'advance.unpay' AND entity_id = $1`, [a.id])).toHaveLength(1);
    expect((await owner.post(`/advances/${a.id}/unpay`, { reason: 'İkinci kez' })).body.code).toBe('ADVANCE_NOT_PAID');
    expect((await owner.post(`/advances/${a.id}/pay`, { cashAccountId: (await central()).id })).body.status).toBe('PAID');
    expect((await account(tech.id)).advanceDebt).toBe('6000.00');
  });

  it('personel hesabındaki avans satırından da geri alınır; nakit iade işlenmişse önce o geri alınmalı (kasa eksiye düşmez)', async () => {
    const { tech, a } = await paidAdvance();
    expect((await owner.post(`/staff-accounts/${tech.id}/repay`, { amount: '1000', cashAccountId: (await central()).id, advanceId: a.id })).status).toBe(201);
    expect((await central()).balance).toBe('1000.00');
    expect((await owner.post(`/advances/${a.id}/unpay`, { reason: 'Yanlış ödeme' })).body.code).toBe('ADVANCE_HAS_MOVEMENTS');

    const repay = (await account(tech.id)).entries.find((x) => x.kind === 'CASH_REPAY')!;
    // Kasadaki para başka yere gittiyse nakit iade geri alınamaz (kasa eksiye düşmez).
    const bank = (await owner.post('/cash-accounts', { name: 'Banka', type: 'BANK', iban: 'TR330006100519786457841326' })).body;
    expect((await owner.post('/cash-accounts/transfer', { fromAccountId: (await central()).id, toAccountId: bank.id, amount: '600' })).status).toBe(201);
    expect((await owner.post(`/staff-ledger/${repay.id}/reverse`, { reason: 'Yanlış tutar' })).body.code).toBe('CASH_ACCOUNT_INSUFFICIENT');
    expect((await owner.post('/cash-accounts/transfer', { fromAccountId: bank.id, toAccountId: (await central()).id, amount: '600' })).status).toBe(201);
    expect((await owner.post(`/staff-ledger/${repay.id}/reverse`, { reason: 'Yanlış tutar' })).status).toBe(201);
    expect((await central()).balance).toBe('0.00');
    expect((await account(tech.id)).advanceDebt).toBe('6000.00');

    const adv = (await account(tech.id)).entries.find((x) => x.kind === 'ADVANCE' && !x.reversed)!;
    expect((await owner.post(`/staff-ledger/${adv.id}/reverse`, { reason: 'Avans yanlış kişiye ödendi' })).status).toBe(201);
    expect((await owner.get(`/advances/${a.id}`)).body.status).toBe('APPROVED');
    expect((await central()).balance).toBe('6000.00');
    expect((await account(tech.id)).balance).toBe('0.00');
  });
});
