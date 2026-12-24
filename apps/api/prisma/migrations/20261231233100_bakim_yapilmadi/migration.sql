-- Denetim 24.12.2026 (backend-saha-14): ofisin "yapılmadı olarak kapat"tığı eski ay bakımı. Kayıt silinmez; "Sil" ile
-- aynı şekilde listelerden gizlenir (deleted_at) ve ayrıca yapılmadı olarak işaretlenir (borç yazılmaz, gerekçe saklanır).
ALTER TABLE "maintenance" ADD COLUMN "skipped_at" TIMESTAMPTZ(3);
ALTER TABLE "maintenance" ADD COLUMN "skip_reason" TEXT NOT NULL DEFAULT '';
