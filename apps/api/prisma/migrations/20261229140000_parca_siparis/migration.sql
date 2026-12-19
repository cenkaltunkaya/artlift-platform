-- Yedek parça teklifi: onaydan sonra "Sipariş verildi" işareti (Cenk 19.12.2026).
ALTER TABLE "quote" ADD COLUMN "ordered_at" TIMESTAMPTZ(3);
