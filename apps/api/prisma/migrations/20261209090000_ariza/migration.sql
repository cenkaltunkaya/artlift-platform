-- CreateEnum
CREATE TYPE "RunState" AS ENUM ('WORKING', 'WAITING_PARTS', 'NOT_WORKING');

-- CreateEnum
CREATE TYPE "FaultStatus" AS ENUM ('OPEN', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'CANCELLED');

-- AlterTable
ALTER TABLE "elevator" ADD COLUMN     "run_state" "RunState" NOT NULL DEFAULT 'WORKING';

-- AlterTable
ALTER TABLE "maintenance" ADD COLUMN     "manager_informed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "manager_sms_at" TIMESTAMPTZ(3),
ADD COLUMN     "public_token" TEXT;

-- CreateTable
CREATE TABLE "fault" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "elevator_id" UUID NOT NULL,
    "status" "FaultStatus" NOT NULL DEFAULT 'OPEN',
    "trapped" BOOLEAN NOT NULL DEFAULT false,
    "description" TEXT NOT NULL DEFAULT '',
    "reporter_name" TEXT NOT NULL DEFAULT '',
    "reporter_phone" TEXT,
    "source" TEXT NOT NULL DEFAULT 'OFFICE',
    "out_of_hours" BOOLEAN NOT NULL DEFAULT false,
    "opened_by_id" UUID NOT NULL,
    "assignee_id" UUID,
    "assign_method" TEXT,
    "assigned_at" TIMESTAMPTZ(3),
    "arrived_at" TIMESTAMPTZ(3),
    "resolved_at" TIMESTAMPTZ(3),
    "received_at" TIMESTAMPTZ(3),
    "cancelled_at" TIMESTAMPTZ(3),
    "cancel_reason" TEXT NOT NULL DEFAULT '',
    "start_method" TEXT,
    "qr_skip_reason" TEXT NOT NULL DEFAULT '',
    "latitude" DECIMAL(10,7),
    "longitude" DECIMAL(10,7),
    "accuracy_m" INTEGER,
    "distance_m" INTEGER,
    "location_status" TEXT,
    "checklist" JSONB,
    "faulty_items" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "run_state" "RunState",
    "cause" TEXT,
    "parts" JSONB NOT NULL DEFAULT '[]',
    "note" TEXT NOT NULL DEFAULT '',
    "photo_file_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "signature_file_id" UUID,
    "signer_name" TEXT NOT NULL DEFAULT '',
    "manager_informed" BOOLEAN NOT NULL DEFAULT false,
    "manager_sms_at" TIMESTAMPTZ(3),
    "public_token" TEXT,
    "alert_count" INTEGER NOT NULL DEFAULT 0,
    "last_alert_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "fault_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "fault_public_token_key" ON "fault"("public_token");

-- CreateIndex
CREATE INDEX "fault_tenant_id_status_idx" ON "fault"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "fault_tenant_id_elevator_id_created_at_idx" ON "fault"("tenant_id", "elevator_id", "created_at");

-- CreateIndex
CREATE INDEX "fault_tenant_id_assignee_id_status_idx" ON "fault"("tenant_id", "assignee_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "fault_tenant_id_number_key" ON "fault"("tenant_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "maintenance_public_token_key" ON "maintenance"("public_token");

-- AddForeignKey
ALTER TABLE "fault" ADD CONSTRAINT "fault_elevator_id_fkey" FOREIGN KEY ("elevator_id") REFERENCES "elevator"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fault" ADD CONSTRAINT "fault_opened_by_id_fkey" FOREIGN KEY ("opened_by_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fault" ADD CONSTRAINT "fault_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Satır düzeyi güvenlik (RLS)
ALTER TABLE "fault" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "fault" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "fault" USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON fault TO artlift_app;
  END IF;
END $$;

-- Var olan firmaların hazır rollerine Aşama 4 izinleri.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, p.permission
      FROM role r CROSS JOIN (VALUES ('fault.read'), ('fault.open'), ('fault.assign'), ('fault.manage')) AS p(permission)
      WHERE r.tenant_id = t.id AND r.system_key = 'office'
    ON CONFLICT DO NOTHING;
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, p.permission
      FROM role r CROSS JOIN (VALUES ('fault.open'), ('fault.claim')) AS p(permission)
      WHERE r.tenant_id = t.id AND r.system_key = 'technician'
    ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
