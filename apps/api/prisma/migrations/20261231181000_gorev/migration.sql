-- Ar-Ge tur 11 (22.12.2026): görev ve hatırlatma. Yalnız firma içi; portal/PDF'e girmez. Kayıt silinmez (iptal / archived_at).
-- CreateTable
CREATE TABLE "task" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "note" TEXT,
    "assignee_id" UUID NOT NULL,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "ref_type" TEXT,
    "ref_id" UUID,
    "customer_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "notified_at" TIMESTAMPTZ(3),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(3),
    "completed_by_id" UUID,
    "completion_note" TEXT,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by_id" UUID,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "task_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "task_status_check" CHECK ("status" IN ('OPEN', 'DONE', 'CANCELLED')),
    CONSTRAINT "task_ref_check" CHECK (("ref_type" IS NULL) = ("ref_id" IS NULL) AND ("ref_type" IS NULL OR "ref_type" IN ('CUSTOMER', 'QUOTE', 'FAULT', 'CONTRACT', 'MAINTENANCE', 'CALL')))
);

-- CreateIndex
CREATE INDEX "task_tenant_id_assignee_id_status_due_at_idx" ON "task"("tenant_id", "assignee_id", "status", "due_at");

-- CreateIndex
CREATE INDEX "task_tenant_id_status_due_at_idx" ON "task"("tenant_id", "status", "due_at");

-- CreateIndex
CREATE INDEX "task_tenant_id_ref_type_ref_id_idx" ON "task"("tenant_id", "ref_type", "ref_id");

-- CreateIndex
CREATE INDEX "task_tenant_id_customer_id_idx" ON "task"("tenant_id", "customer_id");

-- CreateIndex
CREATE INDEX "task_tenant_id_created_by_id_idx" ON "task"("tenant_id", "created_by_id");

-- AddForeignKey
ALTER TABLE "task" ADD CONSTRAINT "task_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task" ADD CONSTRAINT "task_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task" ADD CONSTRAINT "task_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task" ADD CONSTRAINT "task_completed_by_id_fkey" FOREIGN KEY ("completed_by_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task" ADD CONSTRAINT "task_cancelled_by_id_fkey" FOREIGN KEY ("cancelled_by_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "task" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "task" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "task" USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON task TO artlift_app;
    REVOKE DELETE ON task FROM artlift_app;
  END IF;
END $$;

-- Görev izinleri hazır rollere: ofis görür ve yönetir; teknisyen yalnız görür (kapsamı gereği yalnız kendine atananları).
-- Yetkili zaten tüm izinlere sahip.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, p.perm
      FROM role r CROSS JOIN (VALUES ('task.read'), ('task.manage')) AS p(perm)
      WHERE r.tenant_id = t.id AND r.system_key = 'office'
    ON CONFLICT DO NOTHING;
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, 'task.read'
      FROM role r
      WHERE r.tenant_id = t.id AND r.system_key = 'technician'
    ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
