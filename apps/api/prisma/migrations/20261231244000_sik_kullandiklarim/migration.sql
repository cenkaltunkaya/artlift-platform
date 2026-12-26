-- Telefon menüsündeki "Sık kullandıklarım" kişiye özel liste (Cenk 26.12.2026): sayfa anahtarları, sırasıyla.
-- Boş (NULL) = role göre başlangıç listesi. Biçim @artlift/shared menuFavoritesSchema ile doğrulanır.
ALTER TABLE "app_user" ADD COLUMN "menu_favorites" JSONB;
