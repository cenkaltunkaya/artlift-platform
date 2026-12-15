import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';

let app: INestApplication;
let ids: Awaited<ReturnType<typeof resetData>>;
let ownerA: Client;
let ownerB: Client;
let techB: string;

beforeAll(async () => {
  app = await startApp();
  ids = await resetData();
  ownerA = await loginAs(app, OWNER.phone, OWNER.password, 'artlift');
  ownerB = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
  techB = (await createStaff(app, ownerB, 'Teknisyen', '0544 000 00 01')).id;
});
afterAll(async () => {
  await app.close();
});

describe('Firma izolasyonu', () => {
  it('A firmasının oturumu B firmasının adresinde geçersizdir', async () => {
    const cookie = (await ownerA.get('/me')).request.cookies;
    const res = await ownerA.agent.get('/api/v1/me').set('x-tenant', 'baska').set('Cookie', cookie);
    expect(res.status).toBe(401);
  });

  it('A firması B firmasının kullanıcısını göremez (404, varlığı bile sızmaz)', async () => {
    expect((await ownerA.get(`/users/${techB}`)).status).toBe(404);
    const list = await ownerA.get('/users?status=ALL');
    expect(list.body.items.map((u: { id: string }) => u.id)).not.toContain(techB);
    expect((await ownerB.get(`/users/${techB}`)).status).toBe(200);
  });

  it('A firması B firmasının rolünü atayamaz', async () => {
    const rolesB = (await ownerB.get('/roles')).body as { id: string; name: string }[];
    const res = await ownerA.post('/users', {
      firstName: 'X',
      lastName: 'Y',
      phone: '0544 000 00 02',
      roleAssignments: [{ roleId: rolesB.find((r) => r.name === 'Teknisyen')!.id }],
    });
    expect(res.body.code).toBe('ROLE_NOT_FOUND');
  });

  it('veritabanı katmanı (RLS): ham SQL ile bile başka firmanın satırı görünmez ve yazılamaz', async () => {
    const db = new pg.Client({ connectionString: process.env.APP_DATABASE_URL });
    await db.connect();
    try {
      await db.query('BEGIN');
      await db.query(`SELECT set_config('app.tenant_id', $1, true)`, [ids.a.tenantId]);
      const visible = await db.query('SELECT DISTINCT tenant_id FROM app_user');
      expect(visible.rows.map((r) => r.tenant_id)).toEqual([ids.a.tenantId]);
      await expect(
        db.query(
          `INSERT INTO app_user (id, tenant_id, first_name, last_name, phone, password_hash, updated_at)
           VALUES (gen_random_uuid(), $1, 'x', 'y', '+900', 'x', now())`,
          [ids.b.tenantId],
        ),
      ).rejects.toThrow(/row-level security/);
      await db.query('ROLLBACK');

      // Firma bağlamı ayarlanmamış bağlantı hiçbir satır görmez.
      const none = await db.query('SELECT count(*)::int AS n FROM app_user');
      expect(none.rows[0].n).toBe(0);
    } finally {
      await db.end();
    }
  });

  it('tenant_id sütunu olan her tabloda RLS açık ve zorunlu (teklif/sözleşme tabloları dahil)', async () => {
    const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
    await db.connect();
    try {
      const r = await db.query(`
        SELECT c.relname, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r'
          AND EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = c.relname AND k.column_name = 'tenant_id')`);
      const names = r.rows.map((x) => x.relname);
      expect(names).toEqual(expect.arrayContaining(['quote', 'quote_line', 'contract', 'contract_elevator', 'contract_price']));
      expect(r.rows.filter((x) => !x.rls || !x.forced).map((x) => x.relname)).toEqual([]);
    } finally {
      await db.end();
    }
  });
});
