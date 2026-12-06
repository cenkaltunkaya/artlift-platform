// Testler ayrı veritabanında çalışır; .env'deki geliştirme veritabanına dokunulmaz.
process.env.NODE_ENV = 'test';
process.env.APP_DATABASE_URL ??= 'postgresql://artlift_app:artlift_app@localhost:5432/artlift_test';
process.env.TEST_OWNER_DATABASE_URL ??= 'postgresql://artlift:artlift@localhost:5432/artlift_test';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-00';
process.env.ENCRYPTION_KEY = 'test-encryption-key-test-encryption-key';
process.env.DEFAULT_TENANT_SLUG = 'artlift';
process.env.THROTTLE_DISABLED = 'true';
process.env.STORAGE_DIR = './.test-storage';
