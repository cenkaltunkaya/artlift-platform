import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createStaff, emails, flush, loginAs, OWNER, resetData, sms, startApp, STRONG, type Client } from './helpers.js';

/**
 * Denetim 24.12.2026, guvenlik-01: şifre sıfırlama kodu / bağlantısı Mesajlar kaydından okunamaz (ofis personeli de,
 * firma sahibi de göremez); gönderim bitince veritabanındaki gövde de maskelenir; bu mesajlar yeniden gönderilemez.
 */
let app: INestApplication;
let owner: Client;
let office: { id: string; client: Client };
const TECH_PHONE = '+905337150101';

async function sql<T = Record<string, unknown>>(q: string, params: unknown[] = []) {
  const c = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await c.connect();
  try {
    return (await c.query(q, params)).rows as T[];
  } finally {
    await c.end();
  }
}

beforeAll(async () => {
  await resetData();
  app = await startApp();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  office = await createStaff(app, owner, 'Ofis Personeli', '0533 715 01 02');
  await createStaff(app, owner, 'Teknisyen', TECH_PHONE);
});
afterAll(async () => {
  await app?.close();
});

describe('guvenlik-01: şifre kodu mesaj kaydında gizli', () => {
  it('ofis personeli başkasının şifre kodunu Mesajlar kaydından okuyamaz; hesap ele geçirilemez', async () => {
    sms(app).outbox.length = 0;
    expect((await client(app).post('/auth/password-reset/request', { phone: TECH_PHONE })).status).toBeLessThan(300);
    const row = ((await office.client.get('/messages?kind=PASSWORD_RESET')).body.items as { id: string }[])[0]!;
    // Gönderilmeden önce (sırada beklerken) de maskeli.
    const queued = (await office.client.get(`/messages/${row.id}`)).body as { body: string };
    expect(queued.body).toContain('******');
    expect(queued.body).not.toMatch(/\d{6}/);
    await flush(app);
    // Kişinin telefonuna gerçek kod gitti.
    const code = /(\d{6})/.exec(sms(app).outbox.at(-1)!.text)![1]!;
    for (const c of [office.client, owner]) {
      const got = (await c.get(`/messages/${row.id}`)).body as { body: string; status: string };
      expect(got.status).toBe('SENT');
      expect(got.body).not.toContain(code);
      expect(got.body).toContain('******');
    }
    // Veritabanındaki kayıtta da kod kalmadı.
    expect((await sql<{ body: string }>('SELECT body FROM message WHERE id = $1', [row.id]))[0]!.body).not.toContain(code);
    // Kodu bilen (telefonun sahibi) şifresini yine değiştirebilir.
    expect((await client(app).post('/auth/password-reset/confirm', { phone: TECH_PHONE, code, newPassword: `${STRONG}9` })).status).toBe(204);
  });

  it('eski kayıt (gövdesi açık duran) yanıtta maskeli döner ve yeniden gönderilemez', async () => {
    const [{ tenant_id }] = await sql<{ tenant_id: string }>(`SELECT tenant_id FROM app_user WHERE id = $1`, [office.id]) as [{ tenant_id: string }];
    const [old] = await sql<{ id: string }>(
      `INSERT INTO message (id, tenant_id, channel, kind, audience, body, status, recipient, urgent)
       VALUES (gen_random_uuid(), $1, 'SMS', 'PASSWORD_RESET', 'SELF', 'Artlift şifre sıfırlama kodunuz: 273715. 5 dakika geçerlidir.', 'FAILED', $2, true) RETURNING id`,
      [tenant_id, TECH_PHONE],
    ) as [{ id: string }];
    const got = (await office.client.get(`/messages/${old.id}`)).body as { body: string };
    expect(got.body).not.toContain('273715');
    expect(got.body).toMatch(/kodunuz: \*{6}\. 5 dakika/);
    const re = await owner.post(`/messages/${old.id}/resend`, { confirm: true });
    expect(re.status).toBe(409);
    expect(re.body.code).toBe('MESSAGE_NOT_RESENDABLE');
  });

  it('e-postadaki sıfırlama bağlantısı da kayıtta gizli; kişiye giden e-postada bağlantı tam', async () => {
    await sql(`UPDATE app_user SET email = 'yetkili@example.com' WHERE phone = $1`, [OWNER.phone]);
    await client(app).post('/auth/password-reset/email', { phone: OWNER.phone });
    const row = ((await office.client.get('/messages?kind=PASSWORD_RESET_EMAIL')).body.items as { id: string }[])[0];
    expect(row).toBeTruthy();
    expect((await office.client.get(`/messages/${row!.id}`)).body.body).not.toMatch(/token=/);
    await flush(app);
    expect(emails(app).outbox.at(-1)!.text).toMatch(/reset-password\?token=[\w-]{20,}/);
    expect((await sql<{ body: string }>('SELECT body FROM message WHERE id = $1', [row!.id]))[0]!.body).not.toMatch(/token=/);
  });

  it('süresi dolup gönderilmeyen kod da kayıttan silinir', async () => {
    await sql(`DELETE FROM verification_code`);
    sms(app).outbox.length = 0;
    await client(app).post('/auth/password-reset/request', { phone: OWNER.phone });
    await flush(app, new Date(Date.now() + 6 * 60_000));
    expect(sms(app).outbox).toHaveLength(0);
    const rows = await sql<{ body: string; status: string }>(`SELECT body, status FROM message WHERE kind = 'PASSWORD_RESET' ORDER BY created_at DESC LIMIT 1`);
    expect(rows[0]!.status).toBe('CANCELLED');
    expect(rows[0]!.body).not.toMatch(/\d{6}/);
  });

  it('diğer mesajların gövdesi değişmedi (yalnız kod/şifre mesajları maskelenir)', async () => {
    const [{ tenant_id }] = await sql<{ tenant_id: string }>(`SELECT tenant_id FROM app_user WHERE id = $1`, [office.id]) as [{ tenant_id: string }];
    const [m] = await sql<{ id: string }>(
      `INSERT INTO message (id, tenant_id, channel, kind, body, status, recipient) VALUES (gen_random_uuid(), $1, 'SMS', 'PAYMENT_RECEIPT', 'Tahsilat 12500 TL https://ornek.test/f/abc', 'SENT', '+905320000000') RETURNING id`,
      [tenant_id],
    ) as [{ id: string }];
    expect((await office.client.get(`/messages/${m.id}`)).body.body).toBe('Tahsilat 12500 TL https://ornek.test/f/abc');
  });
});
