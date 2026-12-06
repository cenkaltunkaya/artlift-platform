import { defineConfig, env } from 'prisma/config';
import { existsSync } from 'node:fs';

if (existsSync('.env')) process.loadEnvFile('.env');

// Migration'lar tablo sahibi rolle (DATABASE_URL) çalışır.
// Uygulama çalışma anında RLS'e tabi kısıtlı rolle (APP_DATABASE_URL) bağlanır.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: env('DATABASE_URL') },
});
