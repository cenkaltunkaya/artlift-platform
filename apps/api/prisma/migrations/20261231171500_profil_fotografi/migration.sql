-- Profil fotoğrafı (Cenk 22.12.2026): kişi Profilim'den kendi fotoğrafını yükler. Dosya stored_file'da durur;
-- kullanıcıda yalnız geçerli dosyanın kimliği tutulur (kaldırınca boşalır, eski dosya denetim kaydı için kalır).
ALTER TABLE "app_user" ADD COLUMN "photo_file_id" UUID;
