// Testler ayrı veritabanında çalışır; .env'deki geliştirme veritabanına dokunulmaz.
process.env.NODE_ENV = 'test';
// Ortamdaki APP_DATABASE_URL (geliştirme/üretim) bilerek ezilir: testler asla gerçek veritabanına bağlanmamalı.
process.env.APP_DATABASE_URL =
  process.env.TEST_APP_DATABASE_URL ?? 'postgresql://artlift_app:artlift_app@localhost:5432/artlift_test';
process.env.TEST_OWNER_DATABASE_URL ??= 'postgresql://artlift:artlift@localhost:5432/artlift_test';
const isTestDb = (u: string) => new URL(u).pathname.endsWith('_test');
if (!isTestDb(process.env.APP_DATABASE_URL) || !isTestDb(process.env.TEST_OWNER_DATABASE_URL)) {
  throw new Error('Testler yalnızca adı _test ile biten bir veritabanında çalışır.');
}
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-00';
process.env.ENCRYPTION_KEY = 'test-encryption-key-test-encryption-key';
process.env.DEFAULT_TENANT_SLUG = 'artlift';
process.env.THROTTLE_DISABLED = 'true';
process.env.STORAGE_DIR = './.test-storage';
// Aşama 11: e-posta ve anlık bildirim testte sahte sağlayıcıyla (gönderilmez, kayda yazılır).
process.env.EMAIL_PROVIDER = 'fake';
process.env.PUSH_PROVIDER = 'fake';
process.env.EMAIL_WEBHOOK_SECRET = 'test-webhook-secret-0123456789';
