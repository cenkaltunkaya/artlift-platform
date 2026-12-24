import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createStaff, flush, loginAs, OWNER, resetData, sms, startApp, type Client } from './helpers.js';

/**
 * Denetim 24.12.2026, guvenlik-02: portala kayıtta telefona doğrulama kodu. Firma ayarıyla açılır (varsayılan KAPALI:
 * kayıt başına 1 SMS maliyeti Cenk'in kararı). Açıkken kod girilmeden başvuru oluşmaz.
 */
let app: INestApplication;
let owner: Client;
let code: string;

async function sql<T = Record<string, unknown>>(q: string, p: unknown[] = []) {
  const c = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await c.connect();
  try {
    return (await c.query(q, p)).rows as T[];
  } finally {
    await c.end();
  }
}
const reg = (phone: string, extra: Record<string, unknown> = {}) =>
  client(app).post('/public/portal/register', { code, roleKey: 'resident', firstName: 'Ayşe', lastName: 'Sakin', phone, password: 'Portal2026x', kvkk: true, ...extra });
const setSetting = async (c: Client, on: boolean) => {
  const { logoFileId: _l, ...rest } = (await owner.get('/settings')).body;
  return c.put('/settings', { ...rest, portalRegisterPhoneCode: on });
};
const lastCode = (phone: string) => {
  const m = [...sms(app).outbox].reverse().find((x) => x.phone === phone);
  return m ? /(\d{6})/.exec(m.text)![1]! : null;
};

beforeAll(async () => {
  await resetData();
  app = await startApp();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  const cust = await owner.post('/customers', { name: 'Kod Sitesi Yönetimi' });
  const b = await owner.post('/buildings', { customerId: cust.body.id, name: 'Kod Blok' });
  code = (await owner.post('/elevators', { buildingId: b.body.id, name: 'Asansör 1' })).body.code;
  expect(code).toMatch(/^AL-/);
});
afterAll(async () => {
  await app?.close();
});

describe('guvenlik-02: kayıtta telefon doğrulama (firma ayarıyla)', () => {
  it('varsayılan kapalı: kayıt eskisi gibi kodsuz oluşur, SMS gitmez', async () => {
    expect((await client(app).get(`/public/portal/code/${code}`)).body.phoneCode).toBe(false);
    expect((await client(app).post('/public/portal/register/code', { code, phone: '0532 702 00 01' })).body).toEqual({ required: false });
    expect((await reg('0532 702 00 01')).status).toBe(201);
    await flush(app);
    expect(sms(app).outbox.filter((m) => m.phone === '+905327020001')).toHaveLength(0);
  });

  it('ayarı ofis personeli açamaz; firma sahibi açar', async () => {
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 715 02 02');
    expect((await setSetting(office.client, true)).status).toBe(403);
    expect((await setSetting(owner, true)).status).toBe(200);
    expect((await owner.get('/settings')).body.portalRegisterPhoneCode).toBe(true);
    expect((await client(app).get(`/public/portal/code/${code}`)).body.phoneCode).toBe(true);
  });

  it('açıkken: kodsuz ya da yanlış kodla başvuru oluşmaz; doğru kodla oluşur; kod tek kullanımlıktır', async () => {
    const phone = '+905327020002';
    expect((await reg(phone)).body.code).toBe('PHONE_CODE_REQUIRED');
    expect((await reg(phone, { smsCode: '000000' })).body.code).toBe('INVALID_PHONE_CODE');
    const r = await client(app).post('/public/portal/register/code', { code, phone });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ required: true, minutes: 10 });
    await flush(app);
    const sent = lastCode(phone)!;
    expect(sent).toMatch(/^\d{6}$/);
    const wrong = sent === '111111' ? '222222' : '111111';
    expect((await reg(phone, { smsCode: wrong })).body.code).toBe('INVALID_PHONE_CODE');
    expect((await sql(`SELECT 1 FROM app_user WHERE phone = $1`, [phone])).length).toBe(0);
    // Başka numara bu kodu kullanamaz.
    expect((await reg('+905327020003', { smsCode: sent })).body.code).toBe('INVALID_PHONE_CODE');
    const ok = await reg(phone, { smsCode: sent });
    expect(ok.status).toBe(201);
    expect(ok.body.status).toBe('PENDING');
    const audit = await sql<{ after: { phoneVerified: boolean } }>(`SELECT after FROM audit_log WHERE action = 'portal.register' ORDER BY created_at DESC LIMIT 1`);
    expect(audit[0]!.after.phoneVerified).toBe(true);
    // Kod Mesajlar kaydında açık durmaz (guvenlik-01 kuralı).
    const bodies = await sql<{ body: string }>(`SELECT body FROM message WHERE kind = 'PORTAL_REGISTER_CODE'`);
    expect(bodies.length).toBeGreaterThan(0);
    for (const b of bodies) expect(b.body).not.toContain(sent);
  });

  it('kayıtlı numaraya ve sınır dolunca SMS gitmez ama cevap aynıdır; geçersiz kayıt koduna kod gönderilmez', async () => {
    sms(app).outbox.length = 0;
    const taken = await client(app).post('/public/portal/register/code', { code, phone: '+905327020002' });
    expect(taken.body).toEqual({ required: true, minutes: 10 });
    const phone = '+905327020004';
    for (let i = 0; i < 4; i++) expect((await client(app).post('/public/portal/register/code', { code, phone })).status).toBe(200);
    await flush(app);
    expect(sms(app).outbox.filter((m) => m.phone === '+905327020002')).toHaveLength(0);
    expect(sms(app).outbox.filter((m) => m.phone === phone)).toHaveLength(3);
    expect((await client(app).post('/public/portal/register/code', { code: 'AL-99999', phone: '+905327020005' })).body.code).toBe('INVALID_INVITE_CODE');
  });

  it('5 yanlış denemeden sonra doğru kod da kabul edilmez', async () => {
    const phone = '+905327020006';
    sms(app).outbox.length = 0;
    await client(app).post('/public/portal/register/code', { code, phone });
    await flush(app);
    const sent = lastCode(phone)!;
    const wrong = sent === '111111' ? '222222' : '111111';
    await sql(`UPDATE verification_code SET attempts = 4 WHERE phone = $1 AND purpose = 'PORTAL_REGISTER'`, [phone]);
    expect((await reg(phone, { smsCode: wrong })).body.code).toBe('INVALID_PHONE_CODE');
    expect((await reg(phone, { smsCode: sent })).body.code).toBe('INVALID_PHONE_CODE');
  });
});
