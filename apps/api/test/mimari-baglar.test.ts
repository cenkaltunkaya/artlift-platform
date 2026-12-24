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
  const dirs = readdirSync(join(process.cwd(), 'prisma', 'migrations'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);

  it('depodaki klasörler biçime uyar ve damgalar tekildir', async () => {
    const { migrationHatalari } = await import('../../../infra/ci/migration-sira.mjs');
    expect(dirs.length).toBeGreaterThan(50);
    expect(migrationHatalari(dirs)).toEqual([]);
  });

  it('gerçek tarihle üretilmiş (eskilerin arasına giren) yeni klasör reddedilir', async () => {
    const { migrationHatalari } = await import('../../../infra/ci/migration-sira.mjs');
    const araya = '20261224120000_yeni_ozellik';
    const hatalar = migrationHatalari([...dirs, araya], dirs);
    expect(hatalar).toHaveLength(1);
    expect(hatalar[0]).toContain(araya);
    // Sona eklenen kabul edilir; aynı damga ve bozuk ad reddedilir.
    expect(migrationHatalari([...dirs, '20270101000000_sonda'], dirs)).toEqual([]);
    expect(migrationHatalari(['20270101000000_a', '20270101000000_b'])).toHaveLength(1);
    expect(migrationHatalari(['2027_kisa'])).toHaveLength(1);
  });

  it('veritabanına uygulanma sırası ad sırasıyla aynıdır', async () => {
    const { rows } = await db.query(`SELECT migration_name FROM _prisma_migrations WHERE rolled_back_at IS NULL ORDER BY started_at, migration_name`);
    const applied = rows.map((r: { migration_name: string }) => r.migration_name);
    expect(applied).toEqual([...applied].sort());
  });
});

describe('mimari-12: sık süzülen sütunlarda dizin', () => {
  it('teknisyen, depo, cari, arıza, kasa ve bina sütunları dizinli', async () => {
    const want = [
      ['elevator', 'maintenance_technician_id'], ['elevator', 'fault_technician_id'],
      ['stock_movement', 'source_depot_id'], ['stock_movement', 'target_depot_id'],
      ['work_order', 'customer_id'], ['quote', 'fault_id'], ['payment', 'cash_account_id'], ['call_note', 'building_id'],
      ['conversation', 'building_id'], ['conversation', 'technician_id'], ['conversation', 'assignee_id'],
    ];
    for (const [table, column] of want) {
      const { rows } = await db.query(`SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = $1 AND indexdef LIKE $2`, [table, `%(tenant_id, ${column})%`]);
      expect(rows.length, `${table}.${column}`).toBe(1);
    }
  });

  it('arama sütunlarında "içinde geçen" arama dizini (pg_trgm) var ve sorgu onu kullanabiliyor', async () => {
    for (const table of ['customer', 'building', 'elevator', 'material', 'contact', 'call_note']) {
      const { rows } = await db.query(`SELECT indexdef FROM pg_indexes WHERE indexname = $1`, [`${table}_search_trgm_idx`]);
      expect(rows[0]?.indexdef, table).toContain('gin_trgm_ops');
    }
    await db.query('BEGIN');
    await db.query('SET LOCAL enable_seqscan = off');
    const plan = (await db.query(`EXPLAIN SELECT id FROM customer WHERE search LIKE '%yildiz%'`)).rows.map((r: Record<string, string>) => r['QUERY PLAN']).join('\n');
    await db.query('ROLLBACK');
    expect(plan).toContain('customer_search_trgm_idx');
  });
});
