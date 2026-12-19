-- Hata 6 (19.12.2026, ekip önerisi; sahip kararı bekleniyor): kırmızı etiketli asansörde bakım borcu sessizce yazılmaz.
-- Bakım "onay bekleyen" olur; ofis "yine de yaz" (CHARGE) veya "yazma" (WAIVE) seçer. Karar bir kez verilir.
ALTER TABLE "maintenance" ADD COLUMN "red_label_decision" TEXT,
ADD COLUMN "red_label_decided_by_id" UUID,
ADD COLUMN "red_label_decided_at" TIMESTAMPTZ(3);

ALTER TABLE "maintenance" ADD CONSTRAINT "maintenance_red_label_decision_check"
  CHECK ("red_label_decision" IS NULL OR "red_label_decision" IN ('CHARGE', 'WAIVE'));
