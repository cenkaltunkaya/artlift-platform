-- CreateEnum
CREATE TYPE "MaintenanceStatus" AS ENUM ('PLANNED', 'IN_PROGRESS', 'COMPLETED');

-- CreateTable
CREATE TABLE "maintenance" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT,
    "elevator_id" UUID NOT NULL,
    "period" DATE NOT NULL,
    "status" "MaintenanceStatus" NOT NULL DEFAULT 'PLANNED',
    "performed_by_id" UUID,
    "started_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "received_at" TIMESTAMPTZ(3),
    "start_method" TEXT,
    "qr_skip_reason" TEXT NOT NULL DEFAULT '',
    "latitude" DECIMAL(10,7),
    "longitude" DECIMAL(10,7),
    "accuracy_m" INTEGER,
    "distance_m" INTEGER,
    "location_status" TEXT,
    "checklist" JSONB,
    "answers" JSONB,
    "fault_count" INTEGER NOT NULL DEFAULT 0,
    "parts" JSONB NOT NULL DEFAULT '[]',
    "note" TEXT NOT NULL DEFAULT '',
    "photo_file_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "signature_file_id" UUID,
    "signer_name" TEXT NOT NULL DEFAULT '',
    "signature_missing_reason" TEXT NOT NULL DEFAULT '',
    "price" DECIMAL(18,2),
    "currency" TEXT NOT NULL DEFAULT 'TRY',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "maintenance_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "maintenance_tenant_id_period_status_idx" ON "maintenance"("tenant_id", "period", "status");

-- CreateIndex
CREATE INDEX "maintenance_tenant_id_performed_by_id_idx" ON "maintenance"("tenant_id", "performed_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "maintenance_tenant_id_elevator_id_period_key" ON "maintenance"("tenant_id", "elevator_id", "period");

-- AddForeignKey
ALTER TABLE "maintenance" ADD CONSTRAINT "maintenance_elevator_id_fkey" FOREIGN KEY ("elevator_id") REFERENCES "elevator"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance" ADD CONSTRAINT "maintenance_performed_by_id_fkey" FOREIGN KEY ("performed_by_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Bakım dönemi ayın ilk günüdür; numara tamamlanınca verilir ve firmada tekildir.
ALTER TABLE "maintenance" ADD CONSTRAINT "maintenance_period_first_day" CHECK (EXTRACT(DAY FROM "period") = 1);
CREATE UNIQUE INDEX "maintenance_tenant_number_unique" ON "maintenance"("tenant_id", "number") WHERE "number" IS NOT NULL;

-- Satır düzeyi güvenlik (RLS)
ALTER TABLE "maintenance" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "maintenance" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "maintenance" USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON maintenance TO artlift_app;
  END IF;
END $$;

-- Var olan firmaların hazır rollerine Aşama 3 izinleri.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, p.permission
      FROM role r CROSS JOIN (VALUES ('maintenance.read'), ('maintenance.manage')) AS p(permission)
      WHERE r.tenant_id = t.id AND r.system_key = 'office'
    ON CONFLICT DO NOTHING;
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, 'maintenance.perform' FROM role r
      WHERE r.tenant_id = t.id AND r.system_key = 'technician'
    ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
