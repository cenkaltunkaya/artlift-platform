import { execSync } from 'node:child_process';
import pg from 'pg';

/** Test veritabanını sıfırdan kurar: şemayı temizler ve tüm migration'ları uygular. */
export default async function setup() {
  const url = process.env.TEST_OWNER_DATABASE_URL ?? 'postgresql://artlift:artlift@localhost:5432/artlift_test';
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  await client.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  await client.end();
  execSync('npx prisma migrate deploy', { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' });
}
