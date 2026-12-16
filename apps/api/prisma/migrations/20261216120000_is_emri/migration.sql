-- CreateEnum
CREATE TYPE "DriveType" AS ENUM ('HYDRAULIC', 'TRACTION_MR', 'TRACTION_MRL');

-- CreateEnum
CREATE TYPE "ElevatorLifecycle" AS ENUM ('ACTIVE', 'INSTALLING');

-- CreateEnum
CREATE TYPE "WorkOrderType" AS ENUM ('REVISION', 'INSTALLATION');

-- CreateEnum
CREATE TYPE "WorkOrderStatus" AS ENUM ('TO_PLAN', 'PLANNED', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED', 'DELIVERED', 'CANCELLED');

-- AlterTable
ALTER TABLE "elevator" ADD COLUMN     "drive_type" "DriveType",
ADD COLUMN     "last_revision_at" DATE,
ADD COLUMN     "last_revision_work_order_id" UUID,
ADD COLUMN     "lifecycle" "ElevatorLifecycle" NOT NULL DEFAULT 'ACTIVE';

-- AlterTable
ALTER TABLE "quote" ADD COLUMN     "work_order_id" UUID,
ADD COLUMN     "work_order_reminder_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "quote_en81_item" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "quote_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "item_id" TEXT,
    "elevator_id" UUID,
    "group_title" TEXT NOT NULL DEFAULT '',
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "color" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "line_position" INTEGER,

    CONSTRAINT "quote_en81_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quote_customer_task" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "quote_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "template_id" TEXT,
    "title" TEXT NOT NULL,

    CONSTRAINT "quote_customer_task_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_order" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "type" "WorkOrderType" NOT NULL,
    "status" "WorkOrderStatus" NOT NULL DEFAULT 'TO_PLAN',
    "hold_reason" TEXT,
    "hold_note" TEXT NOT NULL DEFAULT '',
    "held_at" TIMESTAMPTZ(3),
    "customer_id" UUID NOT NULL,
    "building_id" UUID NOT NULL,
    "elevator_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "quote_id" UUID,
    "title" TEXT NOT NULL DEFAULT '',
    "reason" TEXT NOT NULL DEFAULT '',
    "created_elevator_id" UUID,
    "responsible_id" UUID,
    "planned_start" DATE,
    "planned_end" DATE,
    "started_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "completed_by_id" UUID,
    "delivered_at" TIMESTAMPTZ(3),
    "delivered_by_id" UUID,
    "receiver_name" TEXT NOT NULL DEFAULT '',
    "signature_file_id" UUID,
    "signature_missing_reason" TEXT NOT NULL DEFAULT '',
    "manager_informed" BOOLEAN NOT NULL DEFAULT false,
    "manager_sms_at" TIMESTAMPTZ(3),
    "delivery_note" TEXT NOT NULL DEFAULT '',
    "public_token" TEXT,
    "warranty_until" DATE,
    "ack_at" TIMESTAMPTZ(3),
    "ack_by_id" UUID,
    "maintenance_quote_id" UUID,
    "billing_status" TEXT NOT NULL DEFAULT 'NONE',
    "cancelled_at" TIMESTAMPTZ(3),
    "cancel_reason" TEXT NOT NULL DEFAULT '',
    "start_reminder_for" DATE,
    "overdue_warned_for" DATE,
    "material_warned_at" TIMESTAMPTZ(3),
    "created_by_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "work_order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_order_member" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "work_order_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" TEXT NOT NULL,
    "added_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removed_at" TIMESTAMPTZ(3),

    CONSTRAINT "work_order_member_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_order_step" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "work_order_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT true,
    "source" TEXT NOT NULL,
    "template_id" TEXT,
    "en81_item_id" UUID,
    "elevator_id" UUID,
    "color" TEXT,
    "status" TEXT NOT NULL DEFAULT 'TODO',
    "reason" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "done_by_id" UUID,
    "done_at" TIMESTAMPTZ(3),
    "photo_file_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "work_order_step_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_order_customer_task" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "work_order_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "done_at" TIMESTAMPTZ(3),
    "done_by_id" UUID,

    CONSTRAINT "work_order_customer_task_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_order_material" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "work_order_id" UUID NOT NULL,
    "material_id" UUID NOT NULL,
    "quoted_qty" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "dispatched_qty" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "returned_qty" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "vehicle_used_qty" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "out_of_quote" BOOLEAN NOT NULL DEFAULT false,
    "unit_cost" DECIMAL(18,2),
    "currency" TEXT NOT NULL DEFAULT 'TRY',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "work_order_material_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_order_inspection" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "work_order_id" UUID NOT NULL,
    "elevator_id" UUID NOT NULL,
    "drive_type" "DriveType" NOT NULL,
    "items" JSONB NOT NULL,
    "answers" JSONB NOT NULL DEFAULT '{}',
    "override_reason" TEXT NOT NULL DEFAULT '',
    "override_by_id" UUID,
    "override_at" TIMESTAMPTZ(3),
    "nb_date" DATE,
    "nb_body_name" TEXT NOT NULL DEFAULT '',
    "nb_result" TEXT,
    "nb_note" TEXT NOT NULL DEFAULT '',
    "nb_file_id" UUID,
    "started_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "work_order_inspection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_order_entry" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "work_order_id" UUID NOT NULL,
    "client_id" UUID,
    "kind" TEXT NOT NULL,
    "text" TEXT NOT NULL DEFAULT '',
    "data" JSONB NOT NULL DEFAULT '{}',
    "step_id" UUID,
    "photo_file_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "latitude" DECIMAL(10,7),
    "longitude" DECIMAL(10,7),
    "accuracy_m" INTEGER,
    "distance_m" INTEGER,
    "location_status" TEXT,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "work_order_entry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "quote_en81_item_tenant_id_quote_id_idx" ON "quote_en81_item"("tenant_id", "quote_id");

-- CreateIndex
CREATE INDEX "quote_customer_task_tenant_id_quote_id_idx" ON "quote_customer_task"("tenant_id", "quote_id");

-- CreateIndex
CREATE UNIQUE INDEX "work_order_quote_id_key" ON "work_order"("quote_id");

-- CreateIndex
CREATE UNIQUE INDEX "work_order_public_token_key" ON "work_order"("public_token");

-- CreateIndex
CREATE INDEX "work_order_tenant_id_status_type_idx" ON "work_order"("tenant_id", "status", "type");

-- CreateIndex
CREATE INDEX "work_order_tenant_id_building_id_idx" ON "work_order"("tenant_id", "building_id");

-- CreateIndex
CREATE INDEX "work_order_tenant_id_responsible_id_idx" ON "work_order"("tenant_id", "responsible_id");

-- CreateIndex
CREATE INDEX "work_order_tenant_id_planned_start_idx" ON "work_order"("tenant_id", "planned_start");

-- CreateIndex
CREATE UNIQUE INDEX "work_order_tenant_id_number_key" ON "work_order"("tenant_id", "number");

-- CreateIndex
CREATE INDEX "work_order_member_tenant_id_user_id_idx" ON "work_order_member"("tenant_id", "user_id");

-- CreateIndex
CREATE INDEX "work_order_member_tenant_id_work_order_id_idx" ON "work_order_member"("tenant_id", "work_order_id");

-- CreateIndex
CREATE INDEX "work_order_step_tenant_id_work_order_id_idx" ON "work_order_step"("tenant_id", "work_order_id");

-- CreateIndex
CREATE INDEX "work_order_customer_task_tenant_id_work_order_id_idx" ON "work_order_customer_task"("tenant_id", "work_order_id");

-- CreateIndex
CREATE INDEX "work_order_material_tenant_id_work_order_id_idx" ON "work_order_material"("tenant_id", "work_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "work_order_material_work_order_id_material_id_key" ON "work_order_material"("work_order_id", "material_id");

-- CreateIndex
CREATE UNIQUE INDEX "work_order_inspection_work_order_id_key" ON "work_order_inspection"("work_order_id");

-- CreateIndex
CREATE INDEX "work_order_inspection_tenant_id_work_order_id_idx" ON "work_order_inspection"("tenant_id", "work_order_id");

-- CreateIndex
CREATE INDEX "work_order_entry_tenant_id_work_order_id_created_at_idx" ON "work_order_entry"("tenant_id", "work_order_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "work_order_entry_tenant_id_client_id_key" ON "work_order_entry"("tenant_id", "client_id");

-- CreateIndex
CREATE INDEX "elevator_tenant_id_lifecycle_idx" ON "elevator"("tenant_id", "lifecycle");

-- CreateIndex
CREATE INDEX "quote_tenant_id_work_order_id_idx" ON "quote"("tenant_id", "work_order_id");

-- AddForeignKey
ALTER TABLE "quote" ADD CONSTRAINT "quote_work_order_id_fkey" FOREIGN KEY ("work_order_id") REFERENCES "work_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_en81_item" ADD CONSTRAINT "quote_en81_item_quote_id_fkey" FOREIGN KEY ("quote_id") REFERENCES "quote"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_en81_item" ADD CONSTRAINT "quote_en81_item_elevator_id_fkey" FOREIGN KEY ("elevator_id") REFERENCES "elevator"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_customer_task" ADD CONSTRAINT "quote_customer_task_quote_id_fkey" FOREIGN KEY ("quote_id") REFERENCES "quote"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_building_id_fkey" FOREIGN KEY ("building_id") REFERENCES "building"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_quote_id_fkey" FOREIGN KEY ("quote_id") REFERENCES "quote"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_responsible_id_fkey" FOREIGN KEY ("responsible_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_member" ADD CONSTRAINT "work_order_member_work_order_id_fkey" FOREIGN KEY ("work_order_id") REFERENCES "work_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_member" ADD CONSTRAINT "work_order_member_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_step" ADD CONSTRAINT "work_order_step_work_order_id_fkey" FOREIGN KEY ("work_order_id") REFERENCES "work_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_step" ADD CONSTRAINT "work_order_step_done_by_id_fkey" FOREIGN KEY ("done_by_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_customer_task" ADD CONSTRAINT "work_order_customer_task_work_order_id_fkey" FOREIGN KEY ("work_order_id") REFERENCES "work_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_material" ADD CONSTRAINT "work_order_material_work_order_id_fkey" FOREIGN KEY ("work_order_id") REFERENCES "work_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_material" ADD CONSTRAINT "work_order_material_material_id_fkey" FOREIGN KEY ("material_id") REFERENCES "material"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_inspection" ADD CONSTRAINT "work_order_inspection_work_order_id_fkey" FOREIGN KEY ("work_order_id") REFERENCES "work_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_entry" ADD CONSTRAINT "work_order_entry_work_order_id_fkey" FOREIGN KEY ("work_order_id") REFERENCES "work_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_entry" ADD CONSTRAINT "work_order_entry_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;




-- Belge sıraları: revizyon RVZ-YYYY-NNNN (doc_type WORK_ORDER_REVISION), montaj MNT-YYYY-NNNN (WORK_ORDER_INSTALLATION);
-- document_sequence satırları ilk numarada kendiliğinden açılır.

-- Ekipte bir kişi bir iş emrinde tek aktif satır; aktif sorumlu tektir.
CREATE UNIQUE INDEX "work_order_member_active" ON "work_order_member"("work_order_id", "user_id") WHERE "removed_at" IS NULL;
CREATE UNIQUE INDEX "work_order_member_one_responsible" ON "work_order_member"("work_order_id") WHERE "removed_at" IS NULL AND "role" = 'RESPONSIBLE';

ALTER TABLE "work_order" ADD CONSTRAINT "work_order_hold_reason" CHECK ("hold_reason" IS NULL OR "hold_reason" IN ('CUSTOMER', 'MATERIAL', 'OTHER'));
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_billing_status" CHECK ("billing_status" IN ('NONE', 'PENDING'));
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_dates" CHECK ("planned_end" IS NULL OR "planned_start" IS NULL OR "planned_end" >= "planned_start");
ALTER TABLE "work_order_member" ADD CONSTRAINT "work_order_member_role" CHECK ("role" IN ('RESPONSIBLE', 'HELPER'));
ALTER TABLE "work_order_step" ADD CONSTRAINT "work_order_step_status" CHECK ("status" IN ('TODO', 'DONE', 'NOT_NEEDED'));
ALTER TABLE "work_order_step" ADD CONSTRAINT "work_order_step_source" CHECK ("source" IN ('TEMPLATE', 'EN81', 'EXTRA'));
ALTER TABLE "work_order_step" ADD CONSTRAINT "work_order_step_photos" CHECK (cardinality("photo_file_ids") <= 5);
ALTER TABLE "work_order_customer_task" ADD CONSTRAINT "work_order_customer_task_status" CHECK ("status" IN ('PENDING', 'DONE'));
ALTER TABLE "work_order_material" ADD CONSTRAINT "work_order_material_non_negative"
  CHECK ("quoted_qty" >= 0 AND "dispatched_qty" >= 0 AND "returned_qty" >= 0 AND "vehicle_used_qty" >= 0 AND "returned_qty" <= "dispatched_qty");
ALTER TABLE "quote_en81_item" ADD CONSTRAINT "quote_en81_item_color" CHECK ("color" IN ('BLUE', 'YELLOW', 'RED'));

-- Teklifin EN 81-20 maddeleri ve müşteriye ait işleri de yalnızca taslakta değişir (Aşama 7 tetikleyicisi).
CREATE TRIGGER quote_en81_item_draft_only BEFORE INSERT OR UPDATE OR DELETE ON "quote_en81_item"
  FOR EACH ROW EXECUTE FUNCTION quote_line_draft_only();
CREATE TRIGGER quote_customer_task_draft_only BEFORE INSERT OR UPDATE OR DELETE ON "quote_customer_task"
  FOR EACH ROW EXECUTE FUNCTION quote_line_draft_only();

-- Teslim edilen iş emri değişmez: yalnızca portal onayı ("Teslim aldım"), SMS zamanı ve borç işareti yazılabilir.
CREATE OR REPLACE FUNCTION work_order_delivered_locked() RETURNS trigger AS $$
DECLARE keep text[] := ARRAY['ack_at', 'ack_by_id', 'manager_sms_at', 'billing_status', 'updated_at', 'version'];
BEGIN
  IF OLD.status = 'DELIVERED' AND (to_jsonb(NEW) - keep) IS DISTINCT FROM (to_jsonb(OLD) - keep) THEN
    RAISE EXCEPTION 'WORK_ORDER_DELIVERED' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER work_order_delivered_locked BEFORE UPDATE ON "work_order"
  FOR EACH ROW EXECUTE FUNCTION work_order_delivered_locked();

-- Alt kayıtlar (adım, malzeme, müşteri işi, muayene, ekip) teslimden sonra eklenemez/değişemez.
CREATE OR REPLACE FUNCTION work_order_child_locked() RETURNS trigger AS $$
DECLARE s text;
BEGIN
  SELECT status::text INTO s FROM work_order WHERE id = COALESCE(NEW.work_order_id, OLD.work_order_id);
  IF s = 'DELIVERED' THEN
    RAISE EXCEPTION 'WORK_ORDER_DELIVERED' USING ERRCODE = 'check_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['work_order_step', 'work_order_customer_task', 'work_order_material', 'work_order_inspection', 'work_order_member'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION work_order_child_locked()', t || '_locked', t);
  END LOOP;
END $$;

-- Kayıtlar yalnızca eklenir; teslimden sonra yalnızca gerekçeli ek kayıt (ADDENDUM).
CREATE OR REPLACE FUNCTION work_order_entry_locked() RETURNS trigger AS $$
DECLARE s text;
BEGIN
  SELECT status::text INTO s FROM work_order WHERE id = NEW.work_order_id;
  IF s = 'DELIVERED' AND NEW.kind <> 'ADDENDUM' THEN
    RAISE EXCEPTION 'WORK_ORDER_DELIVERED' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER work_order_entry_locked BEFORE INSERT ON "work_order_entry"
  FOR EACH ROW EXECUTE FUNCTION work_order_entry_locked();

-- Satır düzeyi güvenlik (RLS)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['quote_en81_item', 'quote_customer_task', 'work_order', 'work_order_member', 'work_order_step', 'work_order_customer_task',
                           'work_order_material', 'work_order_inspection', 'work_order_entry'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant())', t);
  END LOOP;
END $$;

-- Taslak teklifin maddeleri liste olarak değiştirilir (silinip yeniden yazılır, tetikleyici taslağı denetler).
-- İş emri kayıtları silinmez; kayıt defteri (entry) değiştirilemez.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON quote_en81_item, quote_customer_task TO artlift_app;
    GRANT SELECT, INSERT, UPDATE ON work_order, work_order_member, work_order_step, work_order_customer_task, work_order_material, work_order_inspection TO artlift_app;
    GRANT SELECT, INSERT ON work_order_entry TO artlift_app;
    REVOKE UPDATE, DELETE ON work_order_entry FROM artlift_app;
  END IF;
END $$;

-- Hazır rollere Aşama 8 izinleri (yetkili zaten tüm izinlere sahiptir) ve mevcut asansörlerde tahrik tipi:
-- Liftdesk'ten "Hidrolik" / "Makine dairesiz" tipiyle gelenler (veya aktarım verisinde tahrik bilgisi olanlar).
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, p.permission
      FROM role r CROSS JOIN (VALUES ('workorder.read'), ('workorder.manage'), ('workorder.deliver')) AS p(permission)
      WHERE r.tenant_id = t.id AND r.system_key = 'office'
    ON CONFLICT DO NOTHING;
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, 'workorder.perform' FROM role r WHERE r.tenant_id = t.id AND r.system_key = 'technician'
    ON CONFLICT DO NOTHING;
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, 'portal.workorder' FROM role r WHERE r.tenant_id = t.id AND r.system_key = 'building_manager'
    ON CONFLICT DO NOTHING;
    UPDATE elevator SET drive_type = CASE
        WHEN import_data->>'driveType' IN ('HYDRAULIC', 'TRACTION_MR', 'TRACTION_MRL') THEN (import_data->>'driveType')::"DriveType"
        WHEN type = 'HYDRAULIC' THEN 'HYDRAULIC'::"DriveType"
        WHEN type = 'MRL' THEN 'TRACTION_MRL'::"DriveType"
      END
      WHERE tenant_id = t.id AND drive_type IS NULL
        AND (import_data->>'driveType' IN ('HYDRAULIC', 'TRACTION_MR', 'TRACTION_MRL') OR type IN ('HYDRAULIC', 'MRL'));
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
