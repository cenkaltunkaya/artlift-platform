-- Kurucunun "kullanıcı gözüyle bak" kipi (20.12.2026): oturumda bakılan kişi.
ALTER TABLE "session" ADD COLUMN "view_as_user_id" UUID;
