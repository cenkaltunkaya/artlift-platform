import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RetentionService } from '../src/system/retention.service.js';
import { createStaff, loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';

/**
 * Denetim 24.12.2026, guvenlik-07: kişisel veri saklama süresi temizliği. Süreler firma ayarıdır ve varsayılan 0'dır
 * (süresiz): avukatla belirlenmeden hiçbir kayıt gizlenmez. Yalnız süresi dolmuş doğrulama kodları her zaman silinir.
 */
let app: INestApplication;
let owner: Client;
let tenantId: string;

async function sql<T = Record<string, unknown>>(q: string, p: unknown[] = []) {
  const c = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await c.connect();
  try {
    return (await c.query(q, p)).rows as T[];
  } finally {
    await c.end();
  }
}
const run = async () => {
  const [t] = await sql<{ settings: Record<string, unknown> }>(`SELECT settings FROM tenant WHERE id = $1`, [tenantId]);
  return app.get(RetentionService).runTenant(tenantId, t!.settings);
};
const put = async (c: Client, extra: Record<string, unknown>) => {
  const { logoFileId: _l, ...rest } = (await owner.get('/settings')).body;
  return c.put('/settings', { ...rest, ...extra });
};

beforeAll(async () => {
  await resetData();
  app = await startApp();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  tenantId = (await sql<{ tenant_id: string }>(`SELECT tenant_id FROM session LIMIT 1`))[0]!.tenant_id;
  const userId = (await sql<{ user_id: string }>(`SELECT user_id FROM session LIMIT 1`))[0]!.user_id;
  // 14 ay önce bitmiş oturum, 2 ay önce bitmiş oturum
  for (const [ay, ip] of [[14, '10.0.0.14'], [2, '10.0.0.2']] as const) {
    await sql(
      `INSERT INTO session (id, tenant_id, user_id, refresh_hash, user_agent, ip, expires_at, revoked_at, created_at)
       VALUES (gen_random_uuid(), $1, $2, 'x', 'Eski Telefon', $3, now() - ($4 || ' months')::interval, now() - ($4 || ' months')::interval, now() - ($4 || ' months')::interval - interval '1 day')`,
      [tenantId, userId, ip, String(ay)],
    );
  }
  // 30 ay ve 3 ay önce gönderilmiş SMS
  for (const [ay, to] of [[30, '+905320000030'], [3, '+905320000003']] as const) {
    await sql(
      `INSERT INTO message (id, tenant_id, channel, kind, recipient, body, status, segments, created_at)
       VALUES (gen_random_uuid(), $1, 'SMS', 'MAINTENANCE_UNSIGNED', $2, 'Sayın Ahmet Bey, bakım yapıldı', 'SENT', 1, now() - ($3 || ' months')::interval)`,
      [tenantId, to, String(ay)],
    );
  }
  // 40 gün ve 1 gün önce süresi dolmuş doğrulama kodu
  for (const gun of [40, 1]) {
    await sql(
      `INSERT INTO verification_code (id, tenant_id, phone, purpose, code_hash, expires_at) VALUES (gen_random_uuid(), $1, '+905320000099', 'PASSWORD_RESET', 'h', now() - ($2 || ' days')::interval)`,
      [tenantId, String(gun)],
    );
  }
});
afterAll(async () => {
  await app?.close();
});

describe('guvenlik-07: saklama süresi temizliği', () => {
  it('varsayılan (0 = süresiz): oturum ve mesajlara dokunulmaz; yalnız 30 günden eski süresi dolmuş kodlar silinir', async () => {
    const s = (await owner.get('/settings')).body;
    expect(s.retentionSessionMonths ?? 0).toBe(0);
    expect(s.retentionMessageMonths ?? 0).toBe(0);
    expect(await run()).toEqual({ codes: 1, sessions: 0, messages: 0, notifications: 0 });
    expect((await sql(`SELECT 1 FROM session WHERE ip LIKE '10.0.0.%'`)).length).toBe(2);
    expect((await sql(`SELECT 1 FROM message WHERE body LIKE 'Sayın%'`)).length).toBe(2);
    expect((await sql(`SELECT 1 FROM verification_code WHERE phone = '+905320000099'`)).length).toBe(1);
  });

  it('süreleri ofis personeli değiştiremez; firma sahibi değiştirir; geçersiz süre kabul edilmez', async () => {
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 715 07 07');
    expect((await put(office.client, { retentionSessionMonths: 12 })).status).toBe(403);
    expect((await put(owner, { retentionSessionMonths: -1 })).status).toBe(422);
    expect((await put(owner, { retentionSessionMonths: 12, retentionMessageMonths: 24 })).status).toBe(200);
  });

  it('süre dolunca: eski oturumun adresi/cihazı boşalır, eski mesajın metni ve numarası gizlenir; yeniler ve satırlar kalır', async () => {
    expect(await run()).toEqual({ codes: 0, sessions: 1, messages: 1, notifications: 0 });
    const ses = await sql<{ ip: string; user_agent: string }>(`SELECT ip, user_agent FROM session WHERE user_agent IN ('', 'Eski Telefon') AND revoked_at IS NOT NULL ORDER BY revoked_at`);
    expect(ses).toEqual([
      { ip: '', user_agent: '' },
      { ip: '10.0.0.2', user_agent: 'Eski Telefon' },
    ]);
    const msg = await sql<{ body: string; recipient: string; segments: number; status: string }>(`SELECT body, recipient, segments, status FROM message WHERE kind = 'MAINTENANCE_UNSIGNED' ORDER BY created_at`);
    expect(msg).toEqual([
      { body: '***', recipient: '', segments: 1, status: 'SENT' },
      { body: 'Sayın Ahmet Bey, bakım yapıldı', recipient: '+905320000003', segments: 1, status: 'SENT' },
    ]);
    const audit = await sql<{ after: Record<string, number> }>(`SELECT after FROM audit_log WHERE action = 'system.retention_cleanup'`);
    expect(audit).toHaveLength(1);
    expect(audit[0]!.after).toMatchObject({ sessions: 1, messages: 1, sessionMonths: 12, messageMonths: 24 });
    // İkinci çalıştırma hiçbir şey yapmaz (idempotent), yeni işlem geçmişi satırı yazmaz.
    expect(await run()).toEqual({ codes: 0, sessions: 0, messages: 0, notifications: 0 });
    expect((await sql(`SELECT 1 FROM audit_log WHERE action = 'system.retention_cleanup'`)).length).toBe(1);
  });

  /** Denetim 24.12.2026, mimari-11: okunmuş eski zil bildirimleri (firma ayarıyla; varsayılan kapalı) temizlenir. */
  it('mimari-11: bildirim süresi varsayılan kapalı; açılınca yalnız süresi dolmuş OKUNMUŞ bildirim silinir, okunmamış ve yeni kalır', async () => {
    const userId = (await sql<{ user_id: string }>(`SELECT user_id FROM session LIMIT 1`))[0]!.user_id;
    const add = (title: string, createdMonths: number, readMonths: number | null) =>
      sql(
        `INSERT INTO notification (id, tenant_id, user_id, type, title, created_at, read_at)
         VALUES (gen_random_uuid(), $1, $2, 'fault.created', $3, now() - ($4 || ' months')::interval, CASE WHEN $5::text IS NULL THEN NULL ELSE now() - ($5 || ' months')::interval END)`,
        [tenantId, userId, title, String(createdMonths), readMonths === null ? null : String(readMonths)],
      );
    await add('eski-okunmus', 8, 7);
    await add('eski-okunmamis', 8, null);
    await add('eski-yeni-okunmus', 8, 1);
    await add('yeni-okunmus', 1, 1);
    const titles = async () => (await sql<{ title: string }>(`SELECT title FROM notification WHERE type = 'fault.created' ORDER BY title`)).map((r) => r.title);
    expect((await owner.get('/settings')).body.retentionNotificationMonths ?? 0).toBe(0);
    expect((await run()).notifications).toBe(0);
    expect(await titles()).toHaveLength(4);
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 715 11 11');
    expect((await put(office.client, { retentionNotificationMonths: 6 })).status).toBe(403);
    expect((await put(owner, { retentionNotificationMonths: 6 })).status).toBe(200);
    expect((await run()).notifications).toBe(1);
    expect(await titles()).toEqual(['eski-okunmamis', 'eski-yeni-okunmus', 'yeni-okunmus']);
    expect((await run()).notifications).toBe(0);
    const audit = await sql<{ after: Record<string, number> }>(`SELECT after FROM audit_log WHERE action = 'system.retention_cleanup' ORDER BY created_at DESC LIMIT 1`);
    expect(audit[0]!.after).toMatchObject({ notifications: 1, notificationMonths: 6 });
    // Zil listesi yeni dizinle aynı sırada çalışır.
    const idx = await sql<{ indexdef: string }>(`SELECT indexdef FROM pg_indexes WHERE tablename = 'notification' AND indexname = 'notification_tenant_id_user_id_id_idx'`);
    expect(idx[0]!.indexdef).toContain('id DESC');
  });
});
