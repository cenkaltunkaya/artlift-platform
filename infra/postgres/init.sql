-- Geliştirme ve CI için veritabanı rolleri.
-- artlift      : tabloların sahibi, yalnızca migration çalıştırır.
-- artlift_app  : uygulamanın bağlandığı rol; satır düzeyi güvenliğe (RLS) tabidir, tablo sahibi değildir.
-- Üretimde şifreler farklı ve güçlü olmalıdır.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    CREATE ROLE artlift_app LOGIN PASSWORD 'artlift_app';
  END IF;
END $$;

SELECT 'CREATE DATABASE artlift_test OWNER artlift'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'artlift_test')\gexec

GRANT CONNECT ON DATABASE artlift TO artlift_app;
GRANT CONNECT ON DATABASE artlift_test TO artlift_app;
