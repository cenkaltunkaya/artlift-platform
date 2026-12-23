-- Hızlı oluştur menüsü kişiye özel düzen (Cenk 23.12.2026): açık/kapalı maddeler, kişisel başlıklar, sıra.
-- Boş (NULL) = varsayılan düzen. Biçim @artlift/shared quickMenuSchema ile doğrulanır.
ALTER TABLE "app_user" ADD COLUMN "quick_menu" JSONB;
