import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';
import { PORTAL_PASS, portalUser } from './portal-kit.js';

/**
 * Denetim 24.12.2026:
 * - guvenlik-23: işlem geçmişi veritabanı düzeyinde değiştirilemez (uygulama rolü silemez, kim/ne/ne zaman alanlarını
 *   değiştiremez).
 * - guvenlik-06: hesabını silen müşterinin adı/telefonu/e-postası işlem geçmişinde, bildirimlerde, oturum kaydında kalmaz.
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
const sql = <T = Record<string, unknown>>(q: string, p: unknown[] = []) => db(process.env.TEST_OWNER_DATABASE_URL!, async (c) => (await c.query(q, p)).rows as T[]);
/** Uygulama rolüyle, firma bağlamında (RLS) tek transaction. */
const asApp = (tenantId: string, statements: string[]) =>
  db(process.env.APP_DATABASE_URL!, async (c) => {
    await c.query('BEGIN');
    try {
      await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
      let n = 0;
      for (const s of statements) n = (await c.query(s)).rowCount ?? 0;
      await c.query('COMMIT');
      return n;
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    }
  });

let tenantId: string;

beforeAll(async () => {
  await resetData();
  app = await startApp();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  tenantId = (await sql<{ tenant_id: string }>(`SELECT tenant_id FROM app_user WHERE phone = $1 LIMIT 1`, [OWNER.phone]))[0]!.tenant_id;
});
afterAll(async () => {
  await app?.close();
});

describe('guvenlik-23: işlem geçmişi değiştirilemez', () => {
  it('uygulama rolü işlem geçmişi satırını silemez ve değiştiremez', async () => {
    expect((await sql(`SELECT 1 FROM audit_log WHERE tenant_id = $1`, [tenantId])).length).toBeGreaterThan(0);
    await expect(asApp(tenantId, [`DELETE FROM audit_log`])).rejects.toThrow(/AUDIT_LOG_IMMUTABLE|permission denied/);
    await expect(asApp(tenantId, [`UPDATE audit_log SET action = 'x'`])).rejects.toThrow(/AUDIT_LOG_IMMUTABLE/);
    await expect(asApp(tenantId, [`UPDATE audit_log SET after = '{}'::jsonb`])).rejects.toThrow(/AUDIT_LOG_IMMUTABLE/);
  });

  it('KVKK maskelemesi açıkken bile kim / ne / ne zaman alanları değişmez; yalnız içerik maskelenebilir', async () => {
    const on = `SELECT set_config('app.audit_redact', 'on', true)`;
    await expect(asApp(tenantId, [on, `UPDATE audit_log SET action = 'x'`])).rejects.toThrow(/AUDIT_LOG_IMMUTABLE/);
    await expect(asApp(tenantId, [on, `UPDATE audit_log SET user_id = NULL`])).rejects.toThrow(/AUDIT_LOG_IMMUTABLE/);
    await expect(asApp(tenantId, [on, `UPDATE audit_log SET created_at = now()`])).rejects.toThrow(/AUDIT_LOG_IMMUTABLE/);
    await expect(asApp(tenantId, [on, `DELETE FROM audit_log`])).rejects.toThrow(/AUDIT_LOG_IMMUTABLE|permission denied/);
    expect(await asApp(tenantId, [on, `UPDATE audit_log SET ip = ip`])).toBeGreaterThan(0);
  });

  it('program işlem geçmişine yazmaya devam eder', async () => {
    const before = (await sql(`SELECT 1 FROM audit_log`)).length;
    expect((await owner.post('/customers', { name: 'Kilit Deneme Sitesi' })).status).toBe(201);
    expect((await sql(`SELECT 1 FROM audit_log`)).length).toBeGreaterThan(before);
  });
});

describe('guvenlik-06: hesap silince izler de maskelenir', () => {
  it('eski ad, telefon ve e-posta işlem geçmişinde, bildirimde ve oturum kaydında kalmaz; satırlar silinmez', async () => {
    const c = (await owner.post('/customers', { name: 'Maske Sitesi Yönetimi' })).body;
    const b = (await owner.post('/buildings', { customerId: c.id, name: 'Maske Blok', latitude: 40.21, longitude: 28.97 })).body;
    const PHONE = '+905327009303';
    const u = await portalUser(app, owner, 'BUILDING', b.id, 'resident', PHONE, 'Gülizar');
    const upd = await u.web.patch('/me', { firstName: 'Gülizar', lastName: 'Sakinoğlu', email: 'gulizar.sakin@example.com', currentPassword: PORTAL_PASS });
    expect(upd.status).toBeLessThan(300);
    const all = async () =>
      JSON.stringify([
        await sql(`SELECT before, after FROM audit_log`),
        await sql(`SELECT data, body, title FROM notification`),
      ]);
    // Önce: izler gerçekten var (hatanın kanıtı).
    const pre = await all();
    expect(pre).toContain('905327009303');
    expect(pre).toContain('gulizar.sakin@example.com');
    expect(pre).toContain('Sakinoğlu');
    expect((await sql<{ ip: string }>(`SELECT ip FROM session WHERE user_id = $1`, [u.id])).some((s) => s.ip !== '')).toBe(true);
    const rows = (await sql(`SELECT 1 FROM audit_log`)).length;

    const del = await u.web.post('/me/delete-account', { password: PORTAL_PASS });
    expect(del.status).toBe(200);
    expect(del.body.mode).toBe('ANONYMIZE');

    const post = await all();
    expect(post).not.toContain('905327009303');
    expect(post).not.toContain('gulizar.sakin@example.com');
    expect(post).not.toContain('Sakinoğlu');
    expect(post).not.toContain('Gülizar');
    // Satır silinmedi (yalnız içerik maskelendi), silme olayı da yazıldı.
    expect((await sql(`SELECT 1 FROM audit_log`)).length).toBe(rows + 1);
    expect((await sql(`SELECT 1 FROM audit_log WHERE action = 'me.update' AND user_id = $1`, [u.id])).length).toBeGreaterThan(0);
    // Oturum kayıtlarında adres/cihaz kalmadı.
    expect((await sql<{ ip: string; user_agent: string }>(`SELECT ip, user_agent FROM session WHERE user_id = $1`, [u.id])).every((s) => s.ip === '' && s.user_agent === '')).toBe(true);
    // Başkasının (yetkilinin) kayıtlarına dokunulmadı.
    expect(post).toContain('Maske Sitesi Yönetimi');
  });
});
