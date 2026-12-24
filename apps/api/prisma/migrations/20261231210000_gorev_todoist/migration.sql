-- Görevler Todoist düzeni (24.12.2026, Cenk): öncelik (4 kademe), tarihsiz görev, alt görev, "Sil" (listeden kalkar,
-- Silinenler'den geri gelir).
ALTER TABLE "task" ADD COLUMN "priority" TEXT NOT NULL DEFAULT 'NORMAL';
ALTER TABLE "task" ADD CONSTRAINT "task_priority_check" CHECK ("priority" IN ('VERY_URGENT', 'URGENT', 'IMPORTANT', 'NORMAL'));
ALTER TABLE "task" ALTER COLUMN "due_at" DROP NOT NULL;
-- Saatsiz görev: yalnız gün verildi (due_at o günün 09:00'ı; bildirim 09:00'da). Ekranda saat yazmaz.
ALTER TABLE "task" ADD COLUMN "all_day" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "task" ADD COLUMN "deleted_at" TIMESTAMPTZ(3), ADD COLUMN "deleted_by_id" UUID;
-- Alt görev tek kademe: alt görevin alt görevi olmaz (sunucu denetler).
ALTER TABLE "task" ADD COLUMN "parent_id" UUID;
ALTER TABLE "task" ADD CONSTRAINT "task_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "task"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "task" ADD CONSTRAINT "task_parent_not_self" CHECK ("parent_id" IS NULL OR "parent_id" <> "id");

CREATE INDEX "task_tenant_id_parent_id_idx" ON "task"("tenant_id", "parent_id");
CREATE INDEX "task_deleted_idx" ON "task"("tenant_id", "deleted_at") WHERE "deleted_at" IS NOT NULL;
-- Tamamlananlar arşivi en yeni tamamlanandan sıralanır.
CREATE INDEX "task_tenant_id_status_completed_at_idx" ON "task"("tenant_id", "status", "completed_at");
