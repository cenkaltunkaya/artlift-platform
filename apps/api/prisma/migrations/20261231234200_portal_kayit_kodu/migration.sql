-- Denetim 24.12.2026, guvenlik-02: portal kaydında telefon doğrulama kodu (firma ayarıyla; varsayılan kapalı).
ALTER TYPE "VerificationPurpose" ADD VALUE IF NOT EXISTS 'PORTAL_REGISTER';
