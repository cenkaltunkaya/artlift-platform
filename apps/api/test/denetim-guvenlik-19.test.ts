import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createStaff, loginAs, OWNER, resetData, startApp, STRONG, type Client } from './helpers.js';

/**
 * Denetim 24.12.2026, guvenlik-19 (güvenli kısım): kilitlenme işlem geçmişine yazılır, kişiye bildirim düşer;
 * aynı hesap 24 saatte 3 kez kilitlenirse firma sahibine bildirim gider. Kilit kuralının kendisi (5 deneme / 15 dk) değişmedi.
 */
let app: INestApplication;
let owner: Client;
let tech: { id: string; client: Client };
const PHONE = '+905337151901';

async function sql<T = Record<string, unknown>>(q: string, p: unknown[] = []) {
  const c = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await c.connect();
  try {
    return (await c.query(q, p)).rows as T[];
  } finally {
    await c.end();
  }
}
const lockOnce = async () => {
  let last = '';
  for (let i = 0; i < 5; i++) last = (await client(app).post('/auth/login', { phone: PHONE, password: 'yanlis-sifre-1' })).body.code;
  expect(last).toBe('ACCOUNT_LOCKED');
  await sql(`UPDATE app_user SET locked_until = NULL, failed_login_count = 0 WHERE id = $1`, [tech.id]);
};
const bells = (userId: string, type: string) => sql(`SELECT data FROM notification WHERE user_id = $1 AND type = $2`, [userId, type]);

beforeAll(async () => {
  await resetData();
  app = await startApp();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  tech = await createStaff(app, owner, 'Teknisyen', PHONE);
});
afterAll(async () => {
  await app?.close();
});

describe('guvenlik-19: kilitlenme iz bırakır', () => {
  it('4 hatalı denemede kayıt yok; 5.de kilitlenme işlem geçmişine yazılır ve kişiye bildirim düşer', async () => {
    for (let i = 0; i < 4; i++) await client(app).post('/auth/login', { phone: PHONE, password: 'yanlis-sifre-1' });
    expect((await sql(`SELECT 1 FROM audit_log WHERE action = 'auth.account_locked'`)).length).toBe(0);
    expect((await client(app).post('/auth/login', { phone: PHONE, password: 'yanlis-sifre-1' })).status).toBe(423);
    const rows = await sql<{ after: { attempts: number; minutes: number } }>(`SELECT after FROM audit_log WHERE action = 'auth.account_locked' AND entity_id = $1`, [tech.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.after).toMatchObject({ attempts: 5, minutes: 15 });
    expect(await bells(tech.id, 'security.account_locked')).toHaveLength(1);
    // Kilitliyken yapılan denemeler yeni kayıt üretmez.
    await client(app).post('/auth/login', { phone: PHONE, password: STRONG });
    expect((await sql(`SELECT 1 FROM audit_log WHERE action = 'auth.account_locked'`)).length).toBe(1);
    await sql(`UPDATE app_user SET locked_until = NULL, failed_login_count = 0 WHERE id = $1`, [tech.id]);
  });

  it('aynı hesap 24 saatte 3. kez kilitlenince firma sahibine bir kez bildirim gider', async () => {
    const ownerId = (await owner.get('/me')).body.user.id as string;
    await lockOnce();
    expect(await bells(ownerId, 'security.account_locked_repeat')).toHaveLength(0);
    await lockOnce();
    const b = await bells(ownerId, 'security.account_locked_repeat');
    expect(b).toHaveLength(1);
    expect(b[0]!.data).toMatchObject({ count: 3 });
    await lockOnce();
    expect(await bells(ownerId, 'security.account_locked_repeat')).toHaveLength(1);
    // Kayıtlı olmayan numara iz bırakmaz (numara var/yok ayrımı sızmasın diye cevap da aynı kalır).
    expect((await client(app).post('/auth/login', { phone: '+905330000999', password: 'yanlis-sifre-1' })).body.code).toBe('INVALID_CREDENTIALS');
  });
});
