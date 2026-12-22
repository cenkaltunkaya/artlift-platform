-- 22.12.2026 (Cenk): panelden müşterilere duyuru. Alıcı satırları okundu bilgisini tutar; müşteri yalnız kendi satırını görür.
CREATE TABLE "announcement" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "target" JSONB NOT NULL DEFAULT '{}',
    "sms" BOOLEAN NOT NULL DEFAULT false,
    "recipient_count" INTEGER NOT NULL DEFAULT 0,
    "sms_count" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived_at" TIMESTAMPTZ(3),
    CONSTRAINT "announcement_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "announcement_tenant_id_created_at_idx" ON "announcement"("tenant_id", "created_at");
ALTER TABLE "announcement" ADD CONSTRAINT "announcement_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "announcement_recipient" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "announcement_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "customer_id" UUID,
    "building_id" UUID,
    "role_key" TEXT,
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "announcement_recipient_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "announcement_recipient_announcement_id_user_id_key" ON "announcement_recipient"("announcement_id", "user_id");
CREATE INDEX "announcement_recipient_tenant_id_user_id_read_at_idx" ON "announcement_recipient"("tenant_id", "user_id", "read_at");
ALTER TABLE "announcement_recipient" ADD CONSTRAINT "announcement_recipient_announcement_id_fkey" FOREIGN KEY ("announcement_id") REFERENCES "announcement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "announcement_recipient" ADD CONSTRAINT "announcement_recipient_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "announcement" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "announcement" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "announcement" USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());
ALTER TABLE "announcement_recipient" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "announcement_recipient" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "announcement_recipient" USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON announcement, announcement_recipient TO artlift_app;
    REVOKE DELETE ON announcement, announcement_recipient FROM artlift_app;
  END IF;
END $$;

-- Duyuru izni hazır ofis rolüne (yetkili zaten tüm izinlere sahip).
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, 'announcement.manage'
      FROM role r
      WHERE r.tenant_id = t.id AND r.system_key = 'office'
    ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
