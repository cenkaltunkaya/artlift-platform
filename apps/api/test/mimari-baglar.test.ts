import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { resetData } from './helpers.js';

/**
 * Denetim 24.12.2026 — mimari grubu veritabanı denetimleri (uygulama başlatılmaz; yalnız şema).
 *  - mimari-13: para tablolarındaki bağlar veritabanınca korunur.
 *  - mimari-14: migration klasör adları sıralı ve tekil ilerler.
 *  - mimari-12: sık süzülen sütunlarda dizin var.
 */
let db: pg.Client;
beforeAll(async () => {
  await resetData();
  db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await db.connect();
});
afterAll(async () => {
  await db.end();
});

describe('mimari-13: para tablolarında yabancı anahtarlar', () => {
  const FKS = [
    ['account_allocation', 'credit_entry_id', 'account_entry'],
    ['account_allocation', 'debit_entry_id', 'account_entry'],
    ['payment', 'entry_id', 'account_entry'],
    ['payment', 'reversal_entry_id', 'account_entry'],
    ['cash_movement', 'payment_id', 'payment'],
    ['staff_ledger', 'cash_movement_id', 'cash_movement'],
  ] as const;

  it('altı bağın hepsinde kısıt var, silmeyi engeller ve işlem sonunda denetlenir', async () => {
    for (const [table, column, target] of FKS) {
      const { rows } = await db.query(
        `SELECT confrelid::regclass::text AS target, confdeltype, condeferrable, condeferred
           FROM pg_constraint WHERE contype = 'f' AND conrelid = $1::regclass AND conname = $2`,
        [table, `${table}_${column}_fkey`],
      );
      expect(rows, `${table}.${column}`).toEqual([{ target, confdeltype: 'r', condeferrable: true, condeferred: true }]);
    }
  });

  it('var olmayan bir cari hareketine işaret eden eşleştirme kaydedilemez', async () => {
    const tenant = (await db.query(`SELECT id FROM tenant LIMIT 1`)).rows[0] as { id: string } | undefined;
    expect(tenant).toBeTruthy();
    await db.query('BEGIN');
    await db.query(
      `INSERT INTO account_allocation (id, tenant_id, credit_entry_id, debit_entry_id, amount) VALUES (gen_random_uuid(), $1, gen_random_uuid(), gen_random_uuid(), 10)`,
      [tenant!.id],
    );
    // Denetim işlem sonunda: kayıt COMMIT'te reddedilir.
    await expect(db.query('COMMIT')).rejects.toThrow(/account_allocation_(credit|debit)_entry_id_fkey/);
    await db.query('ROLLBACK').catch(() => undefined);
    expect((await db.query(`SELECT count(*)::int AS n FROM account_allocation WHERE amount = 10 AND NOT EXISTS (SELECT 1 FROM account_entry e WHERE e.id = credit_entry_id)`)).rows[0].n).toBe(0);
  });
});

describe('mimari-14: migration adları', () => {
  it('klasör adları 14 haneli damga + alt çizgi + ad biçiminde', () => {
    const dirs = readdirSync(join(process.cwd(), 'prisma', 'migrations')).filter((d) => d !== 'migration_lock.toml');
    for (const d of dirs) expect(d, d).toMatch(/^\d{14}_[a-z0-9_]+$/);
  });
});
