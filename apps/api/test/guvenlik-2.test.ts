import type { INestApplication } from '@nestjs/common';
import { generateSync } from 'otplib';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbRoleProblems, inspectDbRole } from '../src/db/db-role.js';
import { client, createStaff, flush, loginAs, OWNER, resetData, sms, startApp, STRONG, type Client } from './helpers.js';

/**
 * Güvenlik incelemesi (23.12.2026) kalan maddeleri: 12 (uygulama rolü RLS'i aşamaz) ve 15 (iki adımlı doğrulamayı
 * kapatmak şifre + geçerli kod ister; işlem geçmişine yazılır, kişiye bildirim ve SMS gider).
 */
let app: INestApplication;
let owner: Client;

async function db<T>(url: string, fn: (c: pg.Client) => Promise<T>) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}
const roleOf = (url: string) =>
  db(url, (c) => inspectDbRole(async <T,>(sql: TemplateStringsArray) => (await c.query(sql.join(''))).rows as T));

beforeAll(async () => {
  await resetData();
  app = await startApp();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
});
afterAll(async () => {
  await app?.close();
});

describe('madde 12: uygulamanın veritabanı rolü', () => {
  it('uygulama bağlantısı süper kullanıcı değil, RLS\'i aşamaz, tablo sahibi değil', async () => {
    const info = await roleOf(process.env.APP_DATABASE_URL!);
    expect(info.superuser).toBe(false);
    expect(info.bypassRls).toBe(false);
    expect(info.ownsTables).toBe(false);
    expect(dbRoleProblems(info)).toEqual([]);
  });

  it('tablo sahibi/süper kullanıcı bağlantısı sorunlu sayılır (üretimde API açılmaz)', async () => {
    const info = await roleOf(process.env.TEST_OWNER_DATABASE_URL!);
    expect(dbRoleProblems(info).length).toBeGreaterThan(0);
    expect(dbRoleProblems(info)).toContain('tablo sahibi');
  });

  it('uygulama rolü firma bağlamı olmadan firma satırı göremez (RLS gerçekten uygulanıyor)', async () => {
    const n = await db(process.env.APP_DATABASE_URL!, async (c) => (await c.query('SELECT count(*)::int AS n FROM app_user')).rows[0].n);
    expect(n).toBe(0);
  });
});

describe('madde 15: iki adımlı doğrulamayı kapatma', () => {
  let tech: { id: string; client: Client };
  let secret: string;
  const PHONE = '0533 715 00 01';

  beforeAll(async () => {
    tech = await createStaff(app, owner, 'Teknisyen', PHONE);
    secret = (await tech.client.post('/me/2fa/setup')).body.secret as string;
    expect((await tech.client.post('/me/2fa/enable', { code: generateSync({ secret }) })).status).toBe(204);
  });

  const audits = (action: string) =>
    db(process.env.TEST_OWNER_DATABASE_URL!, async (c) => (await c.query('SELECT after FROM audit_log WHERE action = $1 AND entity_id = $2', [action, tech.id])).rows);
  const totpOn = () =>
    db(process.env.TEST_OWNER_DATABASE_URL!, async (c) => (await c.query('SELECT totp_enabled FROM app_user WHERE id = $1', [tech.id])).rows[0].totp_enabled as boolean);

  it('yalnız şifreyle kapatılamaz (kod zorunlu)', async () => {
    const r = await tech.client.post('/me/2fa/disable', { password: STRONG });
    expect(r.status).toBe(422);
    expect(r.body.fields.code).toBeTruthy();
    expect(await totpOn()).toBe(true);
  });

  it('yanlış kodla reddedilir ve denemesi işlem geçmişine yazılır', async () => {
    const wrong = generateSync({ secret }) === '000000' ? '111111' : '000000';
    const r = await tech.client.post('/me/2fa/disable', { password: STRONG, code: wrong });
    expect(r.status).toBe(422);
    expect(r.body.fields).toEqual({ code: 'errors.invalid_totp' });
    expect(await totpOn()).toBe(true);
    expect((await audits('auth.2fa_disable_failed')).map((a) => a.after.reason)).toContain('code');
  });

  it('yanlış şifreyle (doğru kodla bile) reddedilir', async () => {
    const r = await tech.client.post('/me/2fa/disable', { password: 'Yanlis999x', code: generateSync({ secret }) });
    expect(r.status).toBe(422);
    expect(r.body.fields).toEqual({ password: 'errors.wrong_password' });
    expect(await totpOn()).toBe(true);
    expect((await audits('auth.2fa_disable_failed')).map((a) => a.after.reason)).toContain('password');
  });

  it('başkası (Yetkili dahil) /me ucuyla bu kişinin doğrulamasını kapatamaz', async () => {
    const r = await owner.post('/me/2fa/disable', { password: STRONG, code: generateSync({ secret }) });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('TOTP_NOT_ENABLED');
    expect(await totpOn()).toBe(true);
  });

  it('şifre + geçerli kodla kapanır; işlem geçmişi, zil bildirimi ve SMS', async () => {
    const before = sms(app).outbox.length;
    const r = await tech.client.post('/me/2fa/disable', { password: STRONG, code: generateSync({ secret }) });
    expect(r.status).toBe(204);
    expect(await totpOn()).toBe(false);
    expect(await audits('auth.2fa_disabled')).toHaveLength(1);

    const bell = (await tech.client.get('/notifications')).body;
    const items = (Array.isArray(bell) ? bell : bell.items) as { type: string }[];
    expect(items.map((n) => n.type)).toContain('security.two_factor_disabled');

    await flush(app);
    const sent = sms(app).outbox.slice(before);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.phone).toBe('+905337150001');
    expect(sent[0]!.text).toContain('iki adımlı doğrulama kapatıldı');

    // Artık girişte kod istenmez; ikinci kapatma "zaten kapalı".
    const fresh = client(app);
    expect((await fresh.post('/auth/login', { phone: PHONE, password: STRONG })).status).toBe(200);
    expect((await tech.client.post('/me/2fa/disable', { password: STRONG, code: '123456' })).body.code).toBe('TOTP_NOT_ENABLED');
  });
});
