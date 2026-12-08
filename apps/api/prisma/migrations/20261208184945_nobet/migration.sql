-- CreateTable
CREATE TABLE "on_call_week" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "week_start" DATE NOT NULL,
    "user_id" UUID,
    "note" TEXT NOT NULL DEFAULT '',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "on_call_week_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "on_call_week_tenant_id_user_id_idx" ON "on_call_week"("tenant_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "on_call_week_tenant_id_week_start_key" ON "on_call_week"("tenant_id", "week_start");

-- AddForeignKey
ALTER TABLE "on_call_week" ADD CONSTRAINT "on_call_week_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Nöbet haftası pazartesi olmalı (ISODOW 1).
ALTER TABLE "on_call_week" ADD CONSTRAINT "on_call_week_monday" CHECK (EXTRACT(ISODOW FROM "week_start") = 1);

-- Satır düzeyi güvenlik (RLS): her firma yalnızca kendi nöbet listesini görür.
ALTER TABLE "on_call_week" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "on_call_week" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "on_call_week" USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON on_call_week TO artlift_app;
  END IF;
END $$;

-- Var olan firmaların hazır rollerine Aşama 2 izinleri eklenir (firma bazında, RLS altında).
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, p.permission
      FROM role r
      CROSS JOIN (VALUES ('elevator.assign_technician'), ('oncall.read'), ('oncall.manage')) AS p(permission)
      WHERE r.tenant_id = t.id AND r.system_key = 'office'
    ON CONFLICT DO NOTHING;
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, 'oncall.read'
      FROM role r
      WHERE r.tenant_id = t.id AND r.system_key = 'technician'
    ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
