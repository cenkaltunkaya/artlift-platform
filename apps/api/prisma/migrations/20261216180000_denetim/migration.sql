-- Aşama 9 — Yıllık denetim takibi (docs/01 "Aşama 9 kararları", docs/02 "Aşama 9'da eklenenler").
-- Asansör kartındaki etiket bilgisi artık en son onaylı denetim kaydından türetilir (tetikleyici);
-- mevcut kart verileri "Başlangıç kaydı" olarak aktarılır, Aşama 8 iş emrindeki kuruluş muayenesi
-- (work_order_inspection.nb_*) denetim kaydına taşınır ve tek kaynak `inspection` olur.

-- CreateEnum
CREATE TYPE "LabelColor" AS ENUM ('GREEN', 'BLUE', 'YELLOW', 'RED', 'NONE');
CREATE TYPE "InspectionKind" AS ENUM ('ANNUAL', 'FOLLOW_UP', 'BASELINE');
CREATE TYPE "InspectionStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED');
CREATE TYPE "InspectionSource" AS ENUM ('OFFICE', 'TECHNICIAN', 'WORK_ORDER', 'BASELINE');
CREATE TYPE "DefectResponsibility" AS ENUM ('OURS', 'CUSTOMER');
CREATE TYPE "DefectStatus" AS ENUM ('OPEN', 'QUOTED', 'FIXED', 'DECLINED');
CREATE TYPE "AppointmentStatus" AS ENUM ('PLANNED', 'DONE', 'POSTPONED', 'CANCELLED');

-- Etiket rengi düz metinden enum'a (tanınmayan değer "Yok" olur; veri korunur).
ALTER TABLE "elevator" ALTER COLUMN "label_color" DROP DEFAULT;
ALTER TABLE "elevator" ALTER COLUMN "label_color" TYPE "LabelColor"
  USING (CASE WHEN "label_color" IN ('GREEN', 'BLUE', 'YELLOW', 'RED', 'NONE') THEN "label_color" ELSE 'NONE' END)::"LabelColor";
ALTER TABLE "elevator" ALTER COLUMN "label_color" SET DEFAULT 'NONE';

-- CreateTable
CREATE TABLE "inspection" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "elevator_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "kind" "InspectionKind" NOT NULL DEFAULT 'ANNUAL',
    "follows_inspection_id" UUID,
    "inspected_on" DATE,
    "body_name" TEXT NOT NULL DEFAULT '',
    "inspector_name" TEXT NOT NULL DEFAULT '',
    "report_no" TEXT NOT NULL DEFAULT '',
    "label_color" "LabelColor" NOT NULL,
    "valid_until" DATE,
    "fix_deadline" DATE,
    "status" "InspectionStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
    "source" "InspectionSource" NOT NULL,
    "work_order_id" UUID,
    "accompanied_by_id" UUID,
    "created_by_id" UUID,
    "approved_by_id" UUID,
    "approved_at" TIMESTAMPTZ(3),
    "client_id" UUID,
    "note" TEXT NOT NULL DEFAULT '',
    "correction_count" INTEGER NOT NULL DEFAULT 0,
    "last_correction_reason" TEXT NOT NULL DEFAULT '',
    "corrected_at" TIMESTAMPTZ(3),
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inspection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inspection_file" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "inspection_id" UUID NOT NULL,
    "defect_id" UUID,
    "file_id" UUID NOT NULL,
    "client_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inspection_file_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inspection_defect" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "inspection_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "en81_item_id" TEXT,
    "customer_task_id" TEXT,
    "group_title" TEXT NOT NULL DEFAULT '',
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "color" TEXT NOT NULL,
    "responsibility" "DefectResponsibility" NOT NULL DEFAULT 'OURS',
    "status" "DefectStatus" NOT NULL DEFAULT 'OPEN',
    "decline_reason" TEXT NOT NULL DEFAULT '',
    "quote_id" UUID,
    "note" TEXT NOT NULL DEFAULT '',
    "photo_file_id" UUID,
    "fixed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inspection_defect_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inspection_appointment" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "elevator_id" UUID NOT NULL,
    "planned_on" DATE NOT NULL,
    "time_window" TEXT NOT NULL DEFAULT '',
    "body_name" TEXT NOT NULL DEFAULT '',
    "technician_id" UUID,
    "status" "AppointmentStatus" NOT NULL DEFAULT 'PLANNED',
    "postponed_from" DATE,
    "cancel_reason" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "inspection_id" UUID,
    "manager_sms_at" TIMESTAMPTZ(3),
    "created_by_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inspection_appointment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inspection_reminder" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "elevator_id" UUID,
    "ref_date" DATE NOT NULL,
    "kind" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inspection_reminder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "inspection_work_order_id_key" ON "inspection"("work_order_id");

-- CreateIndex
CREATE INDEX "inspection_tenant_id_elevator_id_inspected_on_idx" ON "inspection"("tenant_id", "elevator_id", "inspected_on");

-- CreateIndex
CREATE INDEX "inspection_tenant_id_status_idx" ON "inspection"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "inspection_tenant_id_number_key" ON "inspection"("tenant_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "inspection_tenant_id_client_id_key" ON "inspection"("tenant_id", "client_id");

-- CreateIndex
CREATE INDEX "inspection_file_tenant_id_inspection_id_idx" ON "inspection_file"("tenant_id", "inspection_id");

-- CreateIndex
CREATE UNIQUE INDEX "inspection_file_tenant_id_client_id_key" ON "inspection_file"("tenant_id", "client_id");

-- CreateIndex
CREATE INDEX "inspection_defect_tenant_id_inspection_id_idx" ON "inspection_defect"("tenant_id", "inspection_id");

-- CreateIndex
CREATE INDEX "inspection_defect_tenant_id_quote_id_idx" ON "inspection_defect"("tenant_id", "quote_id");

-- CreateIndex
CREATE INDEX "inspection_appointment_tenant_id_elevator_id_status_idx" ON "inspection_appointment"("tenant_id", "elevator_id", "status");

-- CreateIndex
CREATE INDEX "inspection_appointment_tenant_id_planned_on_idx" ON "inspection_appointment"("tenant_id", "planned_on");

-- CreateIndex
CREATE INDEX "inspection_appointment_tenant_id_technician_id_idx" ON "inspection_appointment"("tenant_id", "technician_id");

-- CreateIndex
CREATE INDEX "inspection_reminder_tenant_id_elevator_id_idx" ON "inspection_reminder"("tenant_id", "elevator_id");

-- AddForeignKey
ALTER TABLE "inspection" ADD CONSTRAINT "inspection_elevator_id_fkey" FOREIGN KEY ("elevator_id") REFERENCES "elevator"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection" ADD CONSTRAINT "inspection_follows_inspection_id_fkey" FOREIGN KEY ("follows_inspection_id") REFERENCES "inspection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection" ADD CONSTRAINT "inspection_work_order_id_fkey" FOREIGN KEY ("work_order_id") REFERENCES "work_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_file" ADD CONSTRAINT "inspection_file_inspection_id_fkey" FOREIGN KEY ("inspection_id") REFERENCES "inspection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_defect" ADD CONSTRAINT "inspection_defect_inspection_id_fkey" FOREIGN KEY ("inspection_id") REFERENCES "inspection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_defect" ADD CONSTRAINT "inspection_defect_quote_id_fkey" FOREIGN KEY ("quote_id") REFERENCES "quote"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_appointment" ADD CONSTRAINT "inspection_appointment_elevator_id_fkey" FOREIGN KEY ("elevator_id") REFERENCES "elevator"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_appointment" ADD CONSTRAINT "inspection_appointment_inspection_id_fkey" FOREIGN KEY ("inspection_id") REFERENCES "inspection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Ek kurallar
ALTER TABLE "inspection" ADD CONSTRAINT "inspection_date_required" CHECK ("kind" = 'BASELINE' OR "inspected_on" IS NOT NULL);
ALTER TABLE "inspection_defect" ADD CONSTRAINT "inspection_defect_color" CHECK ("color" IN ('BLUE', 'YELLOW', 'RED'));
-- Başlangıç kaydı asansör başına tek: aktarım tekrar çalışınca mükerrer kayıt açmaz.
CREATE UNIQUE INDEX "inspection_baseline_once" ON "inspection" ("elevator_id") WHERE "kind" = 'BASELINE';
-- Asansör başına tek açık randevu.
CREATE UNIQUE INDEX "inspection_appointment_active_once" ON "inspection_appointment" ("elevator_id") WHERE "status" IN ('PLANNED', 'POSTPONED');
-- Hatırlatma günlüğü: aynı (asansör, tarih, tür) ikinci kez yazılmaz; firma düzeyi kayıtlarda asansör boştur.
CREATE UNIQUE INDEX "inspection_reminder_key" ON "inspection_reminder" ("tenant_id", "elevator_id", "ref_date", "kind") NULLS NOT DISTINCT;

-- Denetim numarası (DNT-YYYY-NNNN): uygulamadaki belge sırasıyla aynı sıra (document_sequence, doc_type = INSPECTION).
CREATE OR REPLACE FUNCTION inspection_next_number(p_tenant uuid) RETURNS text AS $$
DECLARE
  y int := extract(year FROM (now() AT TIME ZONE 'Europe/Istanbul'))::int;
  n int;
BEGIN
  INSERT INTO document_sequence (tenant_id, doc_type, year, last_no) VALUES (p_tenant, 'INSPECTION', y, 1)
  ON CONFLICT (tenant_id, doc_type, year) DO UPDATE SET last_no = document_sequence.last_no + 1
  RETURNING last_no INTO n;
  RETURN 'DNT-' || y || '-' || lpad(n::text, 4, '0');
END;
$$ LANGUAGE plpgsql;

-- Asansör kartındaki etiket önbelleği: en son onaylı (arşivde olmayan) denetim kaydı. Onaylı kayıt yoksa dokunulmaz.
CREATE OR REPLACE FUNCTION inspection_refresh_label(p_elevator uuid) RETURNS void AS $$
DECLARE r record;
BEGIN
  SELECT label_color, inspected_on, valid_until INTO r FROM inspection
   WHERE elevator_id = p_elevator AND status = 'APPROVED' AND archived_at IS NULL
   ORDER BY inspected_on DESC NULLS LAST, created_at DESC, id DESC
   LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE elevator SET label_color = r.label_color, label_date = r.inspected_on, label_valid_until = r.valid_until
   WHERE id = p_elevator
     AND (label_color, label_date, label_valid_until) IS DISTINCT FROM (r.label_color, r.inspected_on, r.valid_until);
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION inspection_after_write() RETURNS trigger AS $$
BEGIN
  PERFORM inspection_refresh_label(NEW.elevator_id);
  IF TG_OP = 'UPDATE' AND OLD.elevator_id IS DISTINCT FROM NEW.elevator_id THEN
    PERFORM inspection_refresh_label(OLD.elevator_id);
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER inspection_label_cache AFTER INSERT OR UPDATE ON "inspection"
  FOR EACH ROW EXECUTE FUNCTION inspection_after_write();

-- Onaylı kayıt değişmez; değişiklik yalnızca gerekçeli düzeltmeyle (uygulama işlem içinde app.inspection_correction = on yapar
-- ve eski/yeni değeri audit_log'a yazar).
CREATE OR REPLACE FUNCTION inspection_approved_locked() RETURNS trigger AS $$
DECLARE keep text[] := ARRAY['updated_at'];
BEGIN
  IF OLD.status = 'APPROVED'
     AND COALESCE(current_setting('app.inspection_correction', true), '') <> 'on'
     AND (to_jsonb(NEW) - keep) IS DISTINCT FROM (to_jsonb(OLD) - keep) THEN
    RAISE EXCEPTION 'INSPECTION_LOCKED' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER inspection_approved_locked BEFORE UPDATE ON "inspection"
  FOR EACH ROW EXECUTE FUNCTION inspection_approved_locked();

-- Başlangıç aktarımı: kartında renk veya tarih dolu olup hiç denetim kaydı olmayan asansör için onaylı "Başlangıç kaydı"
-- (fotoğrafsız, kaynak BASELINE). Geçerli firma (app.tenant_id) için çalışır; tekrar çalıştırmak mükerrer kayıt açmaz.
-- p_elevator verilirse yalnızca o asansör (yeni asansör/aktarım sonrası). Dönen değer: açılan kayıt sayısı.
CREATE OR REPLACE FUNCTION inspection_baseline(p_elevator uuid DEFAULT NULL) RETURNS integer AS $$
DECLARE
  t uuid := app_current_tenant();
  e record;
  n integer := 0;
  c integer;
BEGIN
  IF t IS NULL THEN RETURN 0; END IF;
  FOR e IN
    SELECT el.id, el.label_color, el.label_date, el.label_valid_until FROM elevator el
     WHERE el.tenant_id = t
       AND (p_elevator IS NULL OR el.id = p_elevator)
       AND (el.label_color <> 'NONE' OR el.label_date IS NOT NULL OR el.label_valid_until IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM inspection i WHERE i.elevator_id = el.id)
     ORDER BY el.created_at, el.id
  LOOP
    INSERT INTO inspection (id, tenant_id, elevator_id, number, kind, inspected_on, label_color, valid_until, status, source, approved_at)
    VALUES (gen_random_uuid(), t, e.id, inspection_next_number(t), 'BASELINE', e.label_date, e.label_color, e.label_valid_until, 'APPROVED', 'BASELINE', now())
    ON CONFLICT (elevator_id) WHERE kind = 'BASELINE' DO NOTHING;
    GET DIAGNOSTICS c = ROW_COUNT;
    n := n + c;
  END LOOP;
  RETURN n;
END;
$$ LANGUAGE plpgsql;

-- Satır düzeyi güvenlik (RLS)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['inspection', 'inspection_file', 'inspection_defect', 'inspection_appointment', 'inspection_reminder'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant())', t);
  END LOOP;
END $$;

-- Kayıtlar silinmez (arşiv); hatırlatma günlüğü yalnızca eklenir.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON inspection, inspection_file, inspection_defect, inspection_appointment TO artlift_app;
    GRANT SELECT, INSERT ON inspection_reminder TO artlift_app;
    REVOKE DELETE ON inspection, inspection_file, inspection_defect, inspection_appointment, inspection_reminder FROM artlift_app;
    GRANT EXECUTE ON FUNCTION inspection_next_number(uuid), inspection_refresh_label(uuid), inspection_baseline(uuid) TO artlift_app;
  END IF;
END $$;

-- Firma başına: hazır rollere Aşama 9 izinleri, başlangıç kayıtları ve iş emri kuruluş muayenelerinin taşınması.
DO $$
DECLARE
  t record;
  w record;
  fix_days int;
  new_id uuid;
BEGIN
  FOR t IN SELECT id, settings FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, p.permission
      FROM role r CROSS JOIN (VALUES ('inspection.read'), ('inspection.manage')) AS p(permission)
      WHERE r.tenant_id = t.id AND r.system_key = 'office'
    ON CONFLICT DO NOTHING;
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, p.permission
      FROM role r CROSS JOIN (VALUES ('inspection.read'), ('inspection.record')) AS p(permission)
      WHERE r.tenant_id = t.id AND r.system_key = 'technician'
    ON CONFLICT DO NOTHING;
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, 'portal.inspection' FROM role r WHERE r.tenant_id = t.id AND r.system_key = 'building_manager'
    ON CONFLICT DO NOTHING;

    PERFORM inspection_baseline(NULL);

    fix_days := COALESCE(NULLIF(t.settings #>> '{inspection,fixDeadlineDays}', '')::int, 60);
    FOR w IN
      SELECT wi.work_order_id, wi.elevator_id, wi.nb_date, wi.nb_body_name, wi.nb_result, wi.nb_note, wi.nb_file_id, wi.started_by_id
        FROM work_order_inspection wi
       WHERE wi.tenant_id = t.id AND wi.nb_date IS NOT NULL AND wi.nb_result IN ('GREEN', 'BLUE', 'YELLOW', 'RED')
         AND NOT EXISTS (SELECT 1 FROM inspection i WHERE i.work_order_id = wi.work_order_id)
       ORDER BY wi.nb_date, wi.created_at
    LOOP
      new_id := gen_random_uuid();
      INSERT INTO inspection (id, tenant_id, elevator_id, number, kind, inspected_on, body_name, label_color, valid_until, fix_deadline,
                              status, source, work_order_id, created_by_id, approved_at, note)
      VALUES (new_id, t.id, w.elevator_id, inspection_next_number(t.id), 'ANNUAL', w.nb_date, w.nb_body_name, w.nb_result::"LabelColor",
              (w.nb_date + interval '1 year')::date,
              CASE WHEN w.nb_result IN ('YELLOW', 'RED') THEN w.nb_date + fix_days END,
              'APPROVED', 'WORK_ORDER', w.work_order_id, w.started_by_id, now(), w.nb_note);
      IF w.nb_file_id IS NOT NULL THEN
        INSERT INTO inspection_file (id, tenant_id, inspection_id, file_id, created_by_id) VALUES (gen_random_uuid(), t.id, new_id, w.nb_file_id, w.started_by_id);
      END IF;
    END LOOP;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;

-- Kuruluş muayenesinin tek kaynağı artık `inspection` (work_order_id ile bağlı).
ALTER TABLE "work_order_inspection" DROP COLUMN "nb_body_name",
DROP COLUMN "nb_date",
DROP COLUMN "nb_file_id",
DROP COLUMN "nb_note",
DROP COLUMN "nb_result";
