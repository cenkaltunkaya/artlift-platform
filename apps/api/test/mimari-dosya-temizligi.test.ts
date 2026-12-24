import type { INestApplication } from '@nestjs/common';
import { existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { QUARANTINE_DIR } from '../src/storage/storage.service.js';
import { StorageSweepService } from '../src/storage/storage-sweep.service.js';
import { resetData, startApp } from './helpers.js';

/**
 * Denetim 24.12.2026, mimari-15: işlem geri alındığında diskte kalan, kaydı olmayan dosya karantinaya alınır;
 * kaydı olan dosyaya, yeni dosyaya ve başka firmanın klasörüne dokunulmaz.
 */
let app: INestApplication;
let tenantId: string;
let otherId: string;
const root = resolve(process.env.STORAGE_DIR ?? './storage');
const DAY = 86_400_000;

function write(key: string, ageMs: number) {
  const p = join(root, key);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, 'x'.repeat(10));
  const t = new Date(Date.now() - ageMs);
  utimesSync(p, t, t);
}
async function sql<T = Record<string, unknown>>(q: string, p: unknown[] = []) {
  const c = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await c.connect();
  try {
    return (await c.query(q, p)).rows as T[];
  } finally {
    await c.end();
  }
}

beforeAll(async () => {
  const { a, b } = await resetData();
  tenantId = a.tenantId;
  otherId = b.tenantId;
  app = await startApp();
});
afterAll(async () => {
  await app.close();
});

describe('mimari-15: sahipsiz dosya taraması', () => {
  it('kaydı olmayan eski dosya karantinaya taşınır; kayıtlı, yeni ve başka firmanın dosyası yerinde kalır', async () => {
    const run = `t${Date.now()}`;
    const orphan = `${tenantId}/faults/${run}/sahipsiz.jpg`;
    const fresh = `${tenantId}/faults/${run}/yeni.jpg`;
    const known = `${tenantId}/faults/${run}/kayitli.jpg`;
    const report = `${tenantId}/report-exports/${run}.xlsx`;
    const other = `${otherId}/faults/${run}/baska-firma.jpg`;
    write(orphan, 2 * DAY);
    write(fresh, 3_600_000);
    write(known, 2 * DAY);
    write(report, 2 * DAY);
    write(other, 2 * DAY);
    await sql(`INSERT INTO stored_file (id, tenant_id, storage_key, name, mime, size) VALUES (gen_random_uuid(), $1, $2, 'kayitli', 'image/jpeg', 10)`, [tenantId, known]);
    await sql(
      `INSERT INTO report_export (id, tenant_id, user_id, report_key, status, file_key)
       SELECT gen_random_uuid(), $1, u.id, 'faults', 'READY', $2 FROM app_user u WHERE u.tenant_id = $1 LIMIT 1`,
      [tenantId, report],
    );

    const r = await app.get(StorageSweepService).sweepTenant(tenantId);
    expect(r.quarantined).toBe(1);
    expect(r.bytes).toBe(10);
    expect(existsSync(join(root, orphan))).toBe(false);
    expect(existsSync(join(root, QUARANTINE_DIR, orphan))).toBe(true);
    for (const k of [fresh, known, report, other]) expect(existsSync(join(root, k)), k).toBe(true);

    const audit = await sql<{ after: { files: number } }>(`SELECT after FROM audit_log WHERE tenant_id = $1 AND action = 'system.orphan_files'`, [tenantId]);
    expect(audit).toHaveLength(1);
    expect(audit[0]!.after.files).toBe(1);

    // Yeniden çalışmak bir şey değiştirmez.
    expect((await app.get(StorageSweepService).sweepTenant(tenantId)).quarantined).toBe(0);
  });

  it('karantinadaki dosya 30 gün dolmadan silinmez, dolunca silinir', async () => {
    const svc = app.get(StorageSweepService);
    const before = await svc.purge(new Date());
    expect(before).toBe(0);
    const after = await svc.purge(new Date(Date.now() + 31 * DAY));
    expect(after).toBeGreaterThanOrEqual(1);
  });
});
