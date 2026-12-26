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

describe('mimari-13 (kalan): para dışındaki bağlar', () => {
  /** Bilerek yabancı anahtarsız bırakılan sütunlar (nedenleri: docs/02-mimari.md, mimari-13). */
  const GENEL = new Set(['tenant_id', 'ref_id', 'used_ref_id', 'linked_id', 'target_id', 'scope_id', 'device_id', 'installation_id', 'transfer_group_id', 'client_request_id']);
  const TEK = new Set(['audit_log.user_id', 'tenant.logo_file_id', 'work_order_step.en81_item_id', 'mobile_device.session_id', 'important_mark.record_id']);

  it('uuid tutan her bağ sütununda yabancı anahtar var (yeni tablo açan kişi kısıtı unutursa kırılır)', async () => {
    const { rows } = await db.query<{ t: string; c: string }>(
      `SELECT c.relname AS t, a.attname AS c FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped AND a.attname LIKE '%\\_id' AND a.atttypid = 'uuid'::regtype
          AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = c.oid AND k.contype = 'f' AND a.attnum = ANY (k.conkey))`,
    );
    expect(rows.filter((r) => !GENEL.has(r.c) && !r.c.endsWith('client_id') && !TEK.has(`${r.t}.${r.c}`)).map((r) => `${r.t}.${r.c}`)).toEqual([]);
  });

  it('eklenen kısıtlar silme davranışını değiştirmez (NO ACTION) ve işlem sonunda denetlenir', async () => {
    const { rows } = await db.query(
      `SELECT confdeltype, condeferrable, condeferred, count(*)::int AS n FROM pg_constraint
        WHERE contype = 'f' AND connamespace = 'public'::regnamespace AND confdeltype = 'a' GROUP BY 1, 2, 3`,
    );
    expect(rows).toEqual([{ confdeltype: 'a', condeferrable: true, condeferred: true, n: 153 }]);
  });

  it('var olmayan kişiye bildirim yazılamaz; kısıttan önceki kopuk satır başka alanı güncellenirken engel olmaz', async () => {
    const tenant = (await db.query(`SELECT id FROM tenant LIMIT 1`)).rows[0] as { id: string };
    const insert = `INSERT INTO notification (id, tenant_id, user_id, type, title) VALUES (gen_random_uuid(), $1, gen_random_uuid(), 'TEST', 'kopuk')`;
    await expect(db.query(insert, [tenant.id])).rejects.toThrow(/notification_user_id_fkey/);
    // Eski kopuk satır: kısıt denetimi kapalıyken yazılır (canlıda migration öncesinden kalmış kayıt gibi).
    await db.query(`SET session_replication_role = replica`);
    await db.query(insert, [tenant.id]);
    await db.query(`SET session_replication_role = origin`);
    expect((await db.query(`UPDATE notification SET read_at = now() WHERE title = 'kopuk'`)).rowCount).toBe(1);
    expect((await db.query(`DELETE FROM notification WHERE title = 'kopuk'`)).rowCount).toBe(1);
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
