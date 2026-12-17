-- Ek istekler 1 (17.12.2026): sahadan acil parça talebi, müşteri adına onayda onay veren kişi, en çok arıza sayımı.
-- CreateEnum
CREATE TYPE "PartRequestStatus" AS ENUM ('AWAITING_PRICE', 'QUOTED', 'APPROVED', 'REJECTED', 'WITHDRAWN', 'CANCELLED', 'INSTALLED');

-- AlterTable
ALTER TABLE "fault" ADD COLUMN     "awaiting_parts" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "left_site_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "quote" ADD COLUMN     "decision_by_name" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "decision_by_role" TEXT,
ADD COLUMN     "decision_phone" TEXT,
ADD COLUMN     "urgent" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "fault_part_request" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "fault_id" UUID NOT NULL,
    "requested_by_id" UUID NOT NULL,
    "requested_at" TIMESTAMPTZ(3) NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "client_request_id" UUID NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "photo_file_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "status" "PartRequestStatus" NOT NULL DEFAULT 'AWAITING_PRICE',
    "quote_id" UUID,
    "claimed_by_id" UUID,
    "claimed_at" TIMESTAMPTZ(3),
    "escalated_at" TIMESTAMPTZ(3),
    "quoted_at" TIMESTAMPTZ(3),
    "decided_at" TIMESTAMPTZ(3),
    "silent_alert_at" TIMESTAMPTZ(3),
    "late" BOOLEAN NOT NULL DEFAULT false,
    "cancelled_by_id" UUID,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancel_reason" TEXT NOT NULL DEFAULT '',
    "installed_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "fault_part_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fault_part_request_line" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "material_id" UUID,
    "name" TEXT NOT NULL,
    "quantity" DECIMAL(18,3) NOT NULL,
    "unit" TEXT,

    CONSTRAINT "fault_part_request_line_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "fault_part_request_quote_id_key" ON "fault_part_request"("quote_id");

-- CreateIndex
CREATE INDEX "fault_part_request_tenant_id_status_idx" ON "fault_part_request"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "fault_part_request_tenant_id_fault_id_idx" ON "fault_part_request"("tenant_id", "fault_id");

-- CreateIndex
CREATE UNIQUE INDEX "fault_part_request_tenant_id_client_request_id_key" ON "fault_part_request"("tenant_id", "client_request_id");

-- CreateIndex
CREATE INDEX "fault_part_request_line_tenant_id_request_id_idx" ON "fault_part_request_line"("tenant_id", "request_id");

-- CreateIndex
CREATE INDEX "fault_tenant_id_created_at_elevator_id_idx" ON "fault"("tenant_id", "created_at", "elevator_id");

-- AddForeignKey
ALTER TABLE "fault_part_request" ADD CONSTRAINT "fault_part_request_fault_id_fkey" FOREIGN KEY ("fault_id") REFERENCES "fault"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fault_part_request" ADD CONSTRAINT "fault_part_request_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fault_part_request" ADD CONSTRAINT "fault_part_request_quote_id_fkey" FOREIGN KEY ("quote_id") REFERENCES "quote"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fault_part_request" ADD CONSTRAINT "fault_part_request_claimed_by_id_fkey" FOREIGN KEY ("claimed_by_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fault_part_request" ADD CONSTRAINT "fault_part_request_cancelled_by_id_fkey" FOREIGN KEY ("cancelled_by_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fault_part_request_line" ADD CONSTRAINT "fault_part_request_line_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "fault_part_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fault_part_request_line" ADD CONSTRAINT "fault_part_request_line_material_id_fkey" FOREIGN KEY ("material_id") REFERENCES "material"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Teknisyenin gönderdiği talep alanları değiştirilemez; kayıt silinmez (durum, teklif bağı, "ben bakıyorum" ve uyarı alanları değişir).
CREATE OR REPLACE FUNCTION fault_part_request_immutable() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'PART_REQUEST_IMMUTABLE' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.fault_id IS DISTINCT FROM OLD.fault_id
     OR NEW.requested_by_id IS DISTINCT FROM OLD.requested_by_id OR NEW.requested_at IS DISTINCT FROM OLD.requested_at
     OR NEW.received_at IS DISTINCT FROM OLD.received_at OR NEW.client_request_id IS DISTINCT FROM OLD.client_request_id
     OR NEW.note IS DISTINCT FROM OLD.note OR NEW.photo_file_ids IS DISTINCT FROM OLD.photo_file_ids THEN
    RAISE EXCEPTION 'PART_REQUEST_IMMUTABLE' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER fault_part_request_immutable BEFORE UPDATE OR DELETE ON "fault_part_request"
  FOR EACH ROW EXECUTE FUNCTION fault_part_request_immutable();

CREATE OR REPLACE FUNCTION fault_part_request_line_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'PART_REQUEST_IMMUTABLE' USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER fault_part_request_line_immutable BEFORE UPDATE OR DELETE ON "fault_part_request_line"
  FOR EACH ROW EXECUTE FUNCTION fault_part_request_line_immutable();

-- Teklif kararı (kim, ne zaman, hangi yoldan, onay veren kişi) kaydedildikten sonra değişmez.
CREATE OR REPLACE FUNCTION quote_decision_immutable() RETURNS trigger AS $$
BEGIN
  IF OLD.decided_at IS NOT NULL AND (
       NEW.decided_at IS DISTINCT FROM OLD.decided_at OR NEW.decided_by_id IS DISTINCT FROM OLD.decided_by_id
    OR NEW.decision_source IS DISTINCT FROM OLD.decision_source OR NEW.decision_channel IS DISTINCT FROM OLD.decision_channel
    OR NEW.decision_note IS DISTINCT FROM OLD.decision_note OR NEW.decision_by_name IS DISTINCT FROM OLD.decision_by_name
    OR NEW.decision_by_role IS DISTINCT FROM OLD.decision_by_role OR NEW.decision_phone IS DISTINCT FROM OLD.decision_phone
    OR NEW.decision_file_id IS DISTINCT FROM OLD.decision_file_id) THEN
    RAISE EXCEPTION 'QUOTE_DECISION_IMMUTABLE' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER quote_decision_immutable BEFORE UPDATE ON "quote"
  FOR EACH ROW EXECUTE FUNCTION quote_decision_immutable();

-- Satır düzeyi güvenlik (RLS)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['fault_part_request', 'fault_part_request_line'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant())', t);
  END LOOP;
END $$;

-- Kayıtlar silinmez; talep satırları yalnızca eklenir.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON fault_part_request TO artlift_app;
    GRANT SELECT, INSERT ON fault_part_request_line TO artlift_app;
    REVOKE DELETE ON fault_part_request, fault_part_request_line FROM artlift_app;
  END IF;
END $$;

-- Var olan firmalar: hazır teknisyen rolüne acil parça talebi izni.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, 'fault.request_parts'
      FROM role r
      WHERE r.tenant_id = t.id AND r.system_key = 'technician'
    ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
