import type { INestApplication } from '@nestjs/common';
import { generateSync } from 'otplib';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createStaff, flush, loginAs, OWNER, resetData, sms, startApp, STRONG, type Client } from './helpers.js';

/**
 * Denetim 24.12.2026, guvenlik-18: iki adımlı doğrulamada telefon kaybolursa kurtarma yolu — tek kullanımlık yedek
 * kodlar ve yetkilinin (işlem geçmişine yazılarak) başka birinin iki adımlı doğrulamasını sıfırlaması.
 */
let app: INestApplication;
let owner: Client;
let tech: { id: string; client: Client };
let office: { id: string; client: Client };
const TECH_PHONE = '+905337151801';

async function sql<T = Record<string, unknown>>(q: string, p: unknown[] = []) {
  const c = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await c.connect();
  try {
    return (await c.query(q, p)).rows as T[];
  } finally {
    await c.end();
  }
}
const enable2fa = async (c: Client) => {
  const secret = (await c.post('/me/2fa/setup')).body.secret as string;
  expect((await c.post('/me/2fa/enable', { code: generateSync({ secret }) })).status).toBe(204);
  return secret;
};

beforeAll(async () => {
  await resetData();
  app = await startApp();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  tech = await createStaff(app, owner, 'Teknisyen', TECH_PHONE);
  office = await createStaff(app, owner, 'Ofis Personeli', '0533 715 18 02');
});
afterAll(async () => {
  await app?.close();
});

describe('guvenlik-18: yedek kodlar', () => {
  let codes: string[];

  it('iki adımlı doğrulama kapalıyken ya da yanlış şifreyle yedek kod üretilmez', async () => {
    expect((await tech.client.post('/me/2fa/recovery-codes', { password: STRONG })).body.code).toBe('TOTP_NOT_ENABLED');
    await enable2fa(tech.client);
    expect((await tech.client.post('/me/2fa/recovery-codes', { password: 'yanlis-sifre' })).status).toBe(422);
    expect((await tech.client.get('/me')).body.twoFactorRecoveryCodesLeft).toBe(0);
  });

  it('şifreyle 10 kod üretilir; veritabanında kodların kendisi değil özetleri durur', async () => {
    const r = await tech.client.post('/me/2fa/recovery-codes', { password: STRONG });
    expect(r.status).toBe(201);
    codes = r.body.codes as string[];
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(/^\d{10}$/);
    const me = (await tech.client.get('/me')).body;
    expect(me.twoFactorRecoveryCodesLeft).toBe(10);
    expect(JSON.stringify(me)).not.toMatch(/totpRecoveryHashes/);
    const stored = (await sql<{ totp_recovery_hashes: string[] }>(`SELECT totp_recovery_hashes FROM app_user WHERE id = $1`, [tech.id]))[0]!.totp_recovery_hashes;
    expect(stored).toHaveLength(10);
    for (const c of codes) expect(stored.join(',')).not.toContain(c);
  });

  it('telefonu olmayan kişi yedek kodla girer; kod tek kullanımlıktır; yanlış kod reddedilir', async () => {
    const c1 = client(app);
    expect((await c1.post('/auth/login', { phone: TECH_PHONE, password: STRONG })).body.code).toBe('TOTP_REQUIRED');
    expect((await c1.post('/auth/login', { phone: TECH_PHONE, password: STRONG, totp: '0000000000' })).status).toBe(401);
    const ok = await c1.post('/auth/login', { phone: TECH_PHONE, password: STRONG, totp: `${codes[0]!.slice(0, 5)}-${codes[0]!.slice(5)}` });
    expect(ok.status).toBe(200);
    expect((await c1.get('/me')).body.twoFactorRecoveryCodesLeft).toBe(9);
    // Aynı kod ikinci kez çalışmaz.
    expect((await client(app).post('/auth/login', { phone: TECH_PHONE, password: STRONG, totp: codes[0] })).status).toBe(401);
    expect((await sql(`SELECT 1 FROM audit_log WHERE action = 'auth.2fa_recovery_used' AND entity_id = $1`, [tech.id])).length).toBe(1);
    // Yedek kod yalnız girişte geçer; şifresiz işe yaramaz.
    expect((await client(app).post('/auth/login', { phone: TECH_PHONE, password: 'yanlis-sifre', totp: codes[1] })).status).toBe(401);
  });

  it('yeniden üretince eski kodlar geçersiz olur', async () => {
    const again = (await tech.client.post('/me/2fa/recovery-codes', { password: STRONG })).body.codes as string[];
    expect((await client(app).post('/auth/login', { phone: TECH_PHONE, password: STRONG, totp: codes[1] })).status).toBe(401);
    await sql(`UPDATE app_user SET failed_login_count = 0, locked_until = NULL WHERE id = $1`, [tech.id]);
    expect((await client(app).post('/auth/login', { phone: TECH_PHONE, password: STRONG, totp: again[0] })).status).toBe(200);
  });
});

describe('guvenlik-18: yetkili başkasının iki adımlı doğrulamasını sıfırlar', () => {
  it('ofis personeli (yetkili olmayan) sıfırlayamaz; yetkili yanlış şifreyle sıfırlayamaz; kendisini sıfırlayamaz', async () => {
    expect((await office.client.post(`/users/${tech.id}/2fa/reset`, { password: STRONG })).status).toBe(403);
    expect((await owner.post(`/users/${tech.id}/2fa/reset`, { password: 'yanlis-sifre' })).status).toBe(422);
    const ownerId = (await owner.get('/me')).body.user.id as string;
    expect((await owner.post(`/users/${ownerId}/2fa/reset`, { password: STRONG })).body.code).toBe('TOTP_RESET_SELF');
    expect((await sql<{ totp_enabled: boolean }>(`SELECT totp_enabled FROM app_user WHERE id = $1`, [tech.id]))[0]!.totp_enabled).toBe(true);
  });

  it('yetkili şifresiyle sıfırlar: kişi yalnız şifreyle girer, oturumları kapanır, işlem geçmişine yazılır, kişiye SMS gider', async () => {
    sms(app).outbox.length = 0;
    expect((await owner.post(`/users/${tech.id}/2fa/reset`, { password: STRONG })).status).toBe(204);
    const u = (await sql<{ totp_enabled: boolean; totp_secret_enc: string | null; totp_recovery_hashes: string[] }>(`SELECT totp_enabled, totp_secret_enc, totp_recovery_hashes FROM app_user WHERE id = $1`, [tech.id]))[0]!;
    expect(u).toEqual({ totp_enabled: false, totp_secret_enc: null, totp_recovery_hashes: [] });
    expect((await tech.client.get('/me')).status).toBe(401);
    expect((await client(app).post('/auth/login', { phone: TECH_PHONE, password: STRONG })).status).toBe(200);
    expect((await sql(`SELECT 1 FROM audit_log WHERE action = 'user.2fa_reset' AND entity_id = $1`, [tech.id])).length).toBe(1);
    await flush(app);
    expect(sms(app).outbox.some((m) => m.phone === TECH_PHONE && /iki adımlı doğrulama kapatıldı/.test(m.text))).toBe(true);
    // Zaten kapalıyken tekrar sıfırlanmaz.
    expect((await owner.post(`/users/${tech.id}/2fa/reset`, { password: STRONG })).body.code).toBe('TOTP_NOT_ENABLED');
  });
});
