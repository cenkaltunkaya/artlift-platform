-- 20.12.2026 (ofis kullanıcı denemesi): görüşme notu. Yalnız firma içi; portal/PDF/bildirime girmez.
-- CreateTable
CREATE TABLE "call_note" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "direction" TEXT NOT NULL DEFAULT 'IN',
    "topic" TEXT NOT NULL DEFAULT 'OTHER',
    "note" TEXT NOT NULL,
    "customer_id" UUID,
    "building_id" UUID,
    "contact_id" UUID,
    "caller_name" TEXT,
    "caller_phone" TEXT,
    "callback" BOOLEAN NOT NULL DEFAULT false,
    "callback_done_at" TIMESTAMPTZ(3),
    "callback_done_by_id" UUID,
    "callback_result" TEXT,
    "search" TEXT NOT NULL DEFAULT '',
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "call_note_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "call_note_tenant_id_created_at_idx" ON "call_note"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "call_note_tenant_id_callback_callback_done_at_idx" ON "call_note"("tenant_id", "callback", "callback_done_at");

-- CreateIndex
CREATE INDEX "call_note_tenant_id_customer_id_idx" ON "call_note"("tenant_id", "customer_id");

-- CreateIndex
CREATE INDEX "call_note_tenant_id_contact_id_idx" ON "call_note"("tenant_id", "contact_id");

-- AddForeignKey
ALTER TABLE "call_note" ADD CONSTRAINT "call_note_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_note" ADD CONSTRAINT "call_note_building_id_fkey" FOREIGN KEY ("building_id") REFERENCES "building"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_note" ADD CONSTRAINT "call_note_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contact"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_note" ADD CONSTRAINT "call_note_callback_done_by_id_fkey" FOREIGN KEY ("callback_done_by_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_note" ADD CONSTRAINT "call_note_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "call_note" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "call_note" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "call_note" USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON call_note TO artlift_app;
    REVOKE DELETE ON call_note FROM artlift_app;
  END IF;
END $$;

-- Görüşme notu izinleri hazır ofis rolüne (yetkili zaten tüm izinlere sahip).
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, p.perm
      FROM role r CROSS JOIN (VALUES ('call.read'), ('call.manage')) AS p(perm)
      WHERE r.tenant_id = t.id AND r.system_key = 'office'
    ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
