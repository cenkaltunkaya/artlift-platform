-- Sorunları tara (21.12.2026, mimari 15.10): "bekleyen/başarısız güncelleme" kontrolü uygulamanın migration kaydını
-- okuyabilsin. Yalnız okuma; tabloda firma verisi yok (migration adları ve zamanları).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT ON "_prisma_migrations" TO artlift_app;
  END IF;
END $$;
