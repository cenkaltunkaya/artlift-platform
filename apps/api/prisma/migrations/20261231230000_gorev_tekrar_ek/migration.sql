-- 24.12.2026 Görevler 3. adım: tekrarlayan görev ve görev ekleri (fotoğraf / PDF).
ALTER TABLE "task" ADD COLUMN "recurrence" TEXT, ADD COLUMN "recurred_from_id" UUID;
ALTER TABLE "task" ADD CONSTRAINT "task_recurrence_check" CHECK ("recurrence" IS NULL OR "recurrence" IN ('DAILY', 'WEEKDAYS', 'WEEKLY', 'MONTHLY', 'YEARLY'));
ALTER TABLE "task" ADD CONSTRAINT "task_recurred_from_id_fkey" FOREIGN KEY ("recurred_from_id") REFERENCES "task"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "task_tenant_id_recurred_from_id_idx" ON "task"("tenant_id", "recurred_from_id");

CREATE TABLE "task_file" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removed_at" TIMESTAMPTZ(3),
    "removed_by_id" UUID,
    CONSTRAINT "task_file_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "task_file_tenant_id_task_id_idx" ON "task_file"("tenant_id", "task_id");
ALTER TABLE "task_file" ADD CONSTRAINT "task_file_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "task"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "task_file" ADD CONSTRAINT "task_file_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "stored_file"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "task_file" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "task_file" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "task_file" USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON task_file TO artlift_app;
    REVOKE DELETE ON task_file FROM artlift_app;
  END IF;
END $$;
