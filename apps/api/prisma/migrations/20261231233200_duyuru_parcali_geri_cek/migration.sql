-- Denetim 24.12.2026 (backend-saha-16): duyuru önce kaydedilir, alıcılara parça parça gönderilir; gönderilen duyuru geri çekilebilir.
-- delivered_at: alıcının zil/uygulama bildirimi (ve varsa SMS'i) kuyruğa yazıldı. Eski duyuruların alıcıları gönderilmiş sayılır
-- (yarım kalan gönderimi tamamlayan tarama onlara yeniden göndermesin).
ALTER TABLE "announcement_recipient" ADD COLUMN "delivered_at" TIMESTAMPTZ(3);
UPDATE "announcement_recipient" SET "delivered_at" = "created_at";
CREATE INDEX "announcement_recipient_pending_idx" ON "announcement_recipient"("tenant_id", "announcement_id") WHERE "delivered_at" IS NULL;

ALTER TABLE "announcement" ADD COLUMN "withdrawn_at" TIMESTAMPTZ(3);
ALTER TABLE "announcement" ADD COLUMN "withdrawn_by_id" UUID;
ALTER TABLE "announcement" ADD COLUMN "withdraw_reason" TEXT NOT NULL DEFAULT '';
