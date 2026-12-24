import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { client, createStaff, loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';
import { OnlinePaymentService } from '../src/account/online-payment.service.js';
import { PAYMENT_GATEWAY, type FakePaymentProvider, type PaymentGateway } from '../src/account/payment-provider.js';

/**
 * Denetim 24.12.2026, backend-para-02: müşteri kartla ödeyip sayfayı kapatırsa (geri dönüş çağrısı gelmezse) ödeme
 * sonsuza kadar "bekliyor" kalıyor, tahsilat hiç yazılmıyordu. Arka plan işi bekleyen ödemeleri sağlayıcıya sorar.
 */
const PASS = 'Portal2026x';
const MIN = 60_000;
let app: INestApplication;
let owner: Client;
let office: Client;
let manager: Client;
let customerId: string;
let svc: OnlinePaymentService;
let fake: FakePaymentProvider;

async function sql(text: string, params: unknown[] = []) {
  const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await db.connect();
  try {
    return (await db.query(text, params)).rows;
  } finally {
    await db.end();
  }
}
const balance = async () => (await owner.get(`/account/customers/${customerId}`)).body.balance as string;
const after = (minutes: number) => new Date(Date.now() + minutes * MIN);
const payments = () => sql(`SELECT number, method, source, amount::text, online_payment_id FROM payment`);
const attempt = async (id: string) => (await sql(`SELECT status::text, error_code, payment_id, callback_key, provider_token, completed_at FROM online_payment WHERE id = $1`, [id]))[0];

async function start(amount: string) {
  const r = await manager.post('/portal/account/pay', { customerId, amount });
  expect(r.status).toBe(201);
  const row = await attempt(r.body.id);
  return { id: r.body.id as string, token: row.provider_token as string, callbackKey: row.callback_key as string };
}

beforeAll(async () => {
  app = await startApp();
  svc = app.get(OnlinePaymentService);
  fake = app.get<PaymentGateway>(PAYMENT_GATEWAY).get('SANDBOX') as FakePaymentProvider;
});
beforeEach(async () => {
  await resetData();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  office = (await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44')).client;
  const c = (await owner.post('/customers', { name: 'TEST Ödeme Sitesi' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok' })).body;
  customerId = c.id;
  const debit = await owner.post('/account/entries', { customerId, direction: 'DEBIT', amount: '2500', vatRate: '0', description: 'Bakım', reason: 'Elle borç testi' });
  expect(debit.status).toBe(201);
  const inv = await owner.post('/invite-codes', { scopeType: 'BUILDING', scopeId: b.id, roleKey: 'building_manager' });
  expect(inv.status).toBe(201);
  const phone = '0532 700 00 01';
  expect((await client(app).post('/public/portal/register', { code: inv.body.code, firstName: 'Portal', lastName: 'Yönetici', phone, password: PASS, kvkk: true })).status).toBe(201);
  const list = await owner.get('/customer-users?q=7000001');
  await owner.post(`/portal/approvals/${list.body[0].id}/approve`);
  manager = client(app);
  await manager.post('/auth/login', { phone, password: PASS });
  expect((await owner.put('/payments/online-settings', { enabled: true, mode: 'SANDBOX' })).status).toBe(200);
  fake.queryError = null;
});
afterAll(async () => {
  await app.close();
});

describe('Geri dönüşü gelmeyen online ödeme (arka plan sorgusu)', () => {
  it('para çekildi, sayfa kapandı: sorgu tahsilatı TEK kez yazar; tekrar sorgu ve geç gelen geri dönüş ikinci tahsilat yazmaz', async () => {
    const a = await start('1000');
    // Geri dönüş hiç gelmedi: girişim bekliyor, tahsilat yok (düzeltmeden önce sonsuza kadar böyle kalıyordu).
    expect((await attempt(a.id)).status).toBe('PENDING');
    expect(await payments()).toHaveLength(0);
    fake.complete(a.token, 'SUCCESS');

    expect(await svc.reconcilePending(after(3))).toEqual({ checked: 1, succeeded: 1, failed: 0, expired: 0, errors: 0 });
    const pays = await payments();
    expect(pays).toEqual([{ number: expect.stringMatching(/^MKB-/), method: 'ONLINE', source: 'PORTAL', amount: '1000.00', online_payment_id: a.id }]);
    expect(await balance()).toBe('1500.00');
    expect((await manager.get(`/portal/account/online/${a.id}`)).body).toMatchObject({ status: 'SUCCEEDED', payment: { number: pays[0].number } });
    expect((await owner.get('/cash-accounts')).body.find((x: { type: string }) => x.type === 'ONLINE').balance).toBe('1000.00');
    const notes = (await office.get('/notifications')).body.items.filter((n: { type: string }) => n.type === 'payment.online_received');
    expect(notes).toHaveLength(1);
    const audit = await sql(`SELECT action, after FROM audit_log WHERE action = 'payment.online_succeeded'`);
    expect(audit).toHaveLength(1);
    expect(audit[0].after).toMatchObject({ onlinePaymentId: a.id, amount: '1000.00', via: 'poll' });

    // Çifte işleme koruması: ikinci tur artık bu girişimi sormaz; geç gelen geri dönüş de yeni tahsilat yazmaz.
    const before = fake.queryCount;
    expect(await svc.reconcilePending(after(10))).toEqual({ checked: 0, succeeded: 0, failed: 0, expired: 0, errors: 0 });
    expect(fake.queryCount).toBe(before);
    const late = await client(app).agent.post(`/api/v1/public/payments/callback/${a.callbackKey}`).set({ 'x-tenant': 'artlift' }).type('form').send({ token: a.token });
    expect(late.status).toBe(302);
    expect(late.headers.location).toMatch(/payment=success/);
    expect(await payments()).toHaveLength(1);
    expect(await balance()).toBe('1500.00');
  });

  it('geri dönüş ile arka plan sorgusu aynı anda çalışırsa yine tek tahsilat', async () => {
    const a = await start('700');
    fake.complete(a.token, 'SUCCESS');
    const callback = () => client(app).agent.post(`/api/v1/public/payments/callback/${a.callbackKey}`).set({ 'x-tenant': 'artlift' }).type('form').send({ token: a.token });
    const [cb1, r, cb2] = await Promise.all([callback(), svc.reconcilePending(after(3)), callback()]);
    expect(cb1.status).toBe(302);
    expect(cb2.status).toBe(302);
    expect(r.errors).toBe(0);
    expect(await payments()).toHaveLength(1);
    expect(await balance()).toBe('1800.00');
    expect((await sql(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'payment.online_succeeded'`))[0].n).toBe(1);
    expect((await office.get('/notifications')).body.items.filter((n: { type: string }) => n.type === 'payment.online_received')).toHaveLength(1);
  });

  it('ödeme tamamlanmamış: form süresi dolmadan kapatılmaz; süre dolunca "süresi doldu", borç değişmez', async () => {
    const a = await start('1000');
    // Yeni başlatılan girişim (2 dk dolmadan) hiç sorulmaz.
    const q0 = fake.queryCount;
    expect(await svc.reconcilePending(after(1))).toEqual({ checked: 0, succeeded: 0, failed: 0, expired: 0, errors: 0 });
    expect(fake.queryCount).toBe(q0);
    // Müşteri hâlâ formda olabilir: sorulur ama beklemede kalır.
    expect(await svc.reconcilePending(after(30))).toEqual({ checked: 1, succeeded: 0, failed: 0, expired: 0, errors: 0 });
    expect((await attempt(a.id)).status).toBe('PENDING');
    // Süre doldu: kapanır.
    expect(await svc.reconcilePending(after(61))).toEqual({ checked: 1, succeeded: 0, failed: 0, expired: 1, errors: 0 });
    const row = await attempt(a.id);
    expect(row).toMatchObject({ status: 'EXPIRED', payment_id: null });
    expect(row.completed_at).not.toBeNull();
    expect(await payments()).toHaveLength(0);
    expect(await balance()).toBe('2500.00');
    expect((await manager.get(`/portal/account/online/${a.id}`)).body).toMatchObject({ status: 'EXPIRED', payment: null });
    expect(await sql(`SELECT entity_id FROM audit_log WHERE action = 'payment.online_expired'`)).toEqual([{ entity_id: a.id }]);
    // Kapanan girişim bir daha sorulmaz; süresi dolduktan sonra gelen geri dönüş tahsilat yazmaz.
    expect((await svc.reconcilePending(after(120))).checked).toBe(0);
    const late = await client(app).agent.post(`/api/v1/public/payments/callback/${a.callbackKey}`).set({ 'x-tenant': 'artlift' }).type('form').send({ token: a.token });
    expect(late.headers.location).toMatch(/payment=failed/);
    expect(await payments()).toHaveLength(0);
  });

  it('süre dolmadan ödenirse (ör. 40. dakikada) tahsilat yazılır; kart reddi süre dolunca "başarısız" kapanır', async () => {
    const paidLate = await start('400');
    const declined = await start('300');
    fake.complete(declined.token, 'FAILURE');
    // Reddedilen kart: müşteri aynı formda yeniden deneyebilir, süre dolmadan kapatılmaz.
    expect(await svc.reconcilePending(after(5))).toEqual({ checked: 2, succeeded: 0, failed: 0, expired: 0, errors: 0 });
    expect((await attempt(declined.id)).status).toBe('PENDING');
    fake.complete(paidLate.token, 'SUCCESS');
    expect(await svc.reconcilePending(after(40))).toMatchObject({ succeeded: 1, failed: 0, expired: 0 });
    expect(await svc.reconcilePending(after(61))).toEqual({ checked: 1, succeeded: 0, failed: 1, expired: 0, errors: 0 });
    expect(await attempt(declined.id)).toMatchObject({ status: 'FAILED', error_code: 'CARD_DECLINED', payment_id: null });
    expect((await attempt(paidLate.id)).status).toBe('SUCCEEDED');
    expect(await payments()).toHaveLength(1);
    expect(await balance()).toBe('2100.00');
  });

  it('sağlayıcıya ulaşılamazsa girişim beklemede kalır (süre dolmuş olsa bile kapatılmaz), sonraki turda tamamlanır', async () => {
    const a = await start('500');
    fake.complete(a.token, 'SUCCESS');
    fake.queryError = new Error('ECONNRESET');
    expect(await svc.reconcilePending(after(90))).toEqual({ checked: 1, succeeded: 0, failed: 0, expired: 0, errors: 1 });
    expect((await attempt(a.id)).status).toBe('PENDING');
    expect(await payments()).toHaveLength(0);
    expect(await svc.reconcilePending(after(95))).toEqual({ checked: 1, succeeded: 1, failed: 0, expired: 0, errors: 0 });
    expect(await payments()).toHaveLength(1);
    expect(await balance()).toBe('2000.00');
  });

  it('sağlayıcı farklı tutar bildirirse tahsilat yazılmaz, girişim "başarısız" kapanır', async () => {
    const a = await start('100');
    fake.complete(a.token, 'SUCCESS', '1.00');
    expect(await svc.reconcilePending(after(3))).toEqual({ checked: 1, succeeded: 0, failed: 1, expired: 0, errors: 0 });
    expect(await attempt(a.id)).toMatchObject({ status: 'FAILED', error_code: 'AMOUNT_MISMATCH', payment_id: null });
    expect(await payments()).toHaveLength(0);
    expect(await balance()).toBe('2500.00');
  });
});

describe('Art arda / aynı anda başlatılan online ödeme (backend-para-19)', () => {
  const pay = (amount?: string) => manager.post('/portal/account/pay', { customerId, ...(amount ? { amount } : {}) });

  it('bekleyen girişimin tutarı sınırdan düşülür: borcun tamamı için ödeme açıkken ikinci ödeme başlatılamaz', async () => {
    await start('2500');
    const again = await pay('100');
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('ONLINE_PAYMENT_IN_PROGRESS');
    expect(again.body.meta).toEqual({ pending: '2500.00', available: '0.00' });
    expect((await pay()).body.code).toBe('ONLINE_PAYMENT_IN_PROGRESS');
    expect(await sql(`SELECT count(*)::int AS n FROM online_payment`)).toEqual([{ n: 1 }]);
  });

  it('kısmi ödeme açıkken kalan kadar ikinci ödeme başlatılabilir, fazlası başlatılamaz', async () => {
    await start('1000');
    expect((await pay('1500.01')).body).toMatchObject({ code: 'ONLINE_PAYMENT_IN_PROGRESS', meta: { pending: '1000.00', available: '1500.00' } });
    await start('1500');
    expect((await pay('1')).body.code).toBe('ONLINE_PAYMENT_IN_PROGRESS');
  });

  it('diğer sekmede ödenmiş ama geri dönüşü gelmemiş girişim, yeni ödeme başlatılırken sorulur: tahsilat yazılır, ikinci kez ödetilmez', async () => {
    const a = await start('2500');
    fake.complete(a.token);
    expect((await pay()).body.code).toBe('NOTHING_TO_PAY');
    expect((await attempt(a.id)).status).toBe('SUCCEEDED');
    expect(await payments()).toHaveLength(1);
    expect(await balance()).toBe('0.00');
  });

  it('yarım bırakılan girişimin süresi dolunca yeni ödeme başlatılır (eski girişim kapanır)', async () => {
    const a = await start('2500');
    await sql(`UPDATE online_payment SET created_at = now() - interval '61 minutes' WHERE id = $1`, [a.id]);
    const b = await pay();
    expect(b.status).toBe(201);
    expect((await attempt(a.id)).status).toBe('EXPIRED');
    expect(b.body.amount).toBe('2500.00');
  });

  it('aynı anda iki "Öde": yalnız biri başlar', async () => {
    const rs = await Promise.all([pay(), pay()]);
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(rs.find((r) => r.status === 409)!.body.code).toBe('ONLINE_PAYMENT_IN_PROGRESS');
    expect(await sql(`SELECT count(*)::int AS n FROM online_payment WHERE status = 'PENDING'`)).toEqual([{ n: 1 }]);
  });
});
