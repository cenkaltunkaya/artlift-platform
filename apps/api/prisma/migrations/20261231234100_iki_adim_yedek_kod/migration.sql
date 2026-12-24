-- Denetim 24.12.2026, guvenlik-18: iki adımlı doğrulama yedek kodları (tek kullanımlık; yalnız özetleri saklanır).
ALTER TABLE "app_user" ADD COLUMN "totp_recovery_hashes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
