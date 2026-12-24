-- Personele özel mesai saati (24.12.2026, Cenk): bazı personel 08:00–17:00, bazısı 09:00–18:00 çalışır.
-- İkisi boş = firmanın mesai saatleri. Ana sayfadaki "Günü başlat / bitir" hatırlatması ve bildirimler bu saate göre.
ALTER TABLE "app_user" ADD COLUMN "work_start" TEXT;
ALTER TABLE "app_user" ADD COLUMN "work_end" TEXT;
ALTER TABLE "app_user" ADD CONSTRAINT "app_user_work_hours_check" CHECK (
  ("work_start" IS NULL AND "work_end" IS NULL)
  OR ("work_start" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "work_end" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "work_start" < "work_end")
);
