-- CreateEnum
CREATE TYPE "LeaveType" AS ENUM ('ANNUAL', 'EXCUSE', 'SICK', 'UNPAID', 'ADMIN');

-- CreateEnum
CREATE TYPE "LeaveStatus" AS ENUM ('REQUESTED', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LeaveLedgerKind" AS ENUM ('OPENING', 'ACCRUAL', 'USAGE', 'ADJUSTMENT', 'REVERSAL');

-- CreateEnum
CREATE TYPE "AttendanceKind" AS ENUM ('CHECK_IN', 'CHECK_OUT');

-- CreateEnum
CREATE TYPE "AdvanceStatus" AS ENUM ('REQUESTED', 'APPROVED', 'REJECTED', 'PAID', 'CLOSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "StaffLedgerKind" AS ENUM ('ADVANCE', 'DEDUCTION', 'CASH_REPAY', 'EXPENSE_OWED', 'REIMBURSED', 'OFFSET', 'ASSET_DAMAGE', 'ADJUSTMENT', 'REVERSAL');

-- CreateEnum
CREATE TYPE "ExpenseStatus" AS ENUM ('SUBMITTED', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ExpensePaymentSource" AS ENUM ('OWN', 'COLLECTION_CASH', 'COMPANY_CARD');

-- CreateEnum
CREATE TYPE "AssetType" AS ENUM ('TOOL', 'MEASURING', 'VEHICLE', 'PHONE', 'SAFETY', 'OTHER');

-- CreateEnum
CREATE TYPE "AssetStatus" AS ENUM ('IN_STOCK', 'ASSIGNED', 'IN_REPAIR', 'LOST', 'SCRAPPED');

-- CreateEnum
CREATE TYPE "StaffDocumentType" AS ENUM ('MYK', 'ISG', 'DRIVING_LICENSE', 'WORK_AT_HEIGHT', 'HEALTH_CHECK', 'OTHER');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "CashMovementKind" ADD VALUE 'ADVANCE_OUT';
ALTER TYPE "CashMovementKind" ADD VALUE 'EXPENSE';
ALTER TYPE "CashMovementKind" ADD VALUE 'REIMBURSE_OUT';
ALTER TYPE "CashMovementKind" ADD VALUE 'CASH_REPAY_IN';

-- AlterTable
ALTER TABLE "cash_movement" ADD COLUMN     "ref_id" UUID,
ADD COLUMN     "ref_type" TEXT;

-- AlterTable
ALTER TABLE "fault" ADD COLUMN     "departed_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "maintenance" ADD COLUMN     "assigned_technician_id" UUID,
ADD COLUMN     "reassigned_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "payment" ADD COLUMN     "spent_amount" DECIMAL(18,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "staff_profile" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "hire_date" DATE NOT NULL,
    "seniority_start" DATE NOT NULL,
    "birth_date" DATE,
    "job_title" TEXT NOT NULL DEFAULT '',
    "employment_type" TEXT NOT NULL DEFAULT 'FULL_TIME',
    "extra_leave_days" DECIMAL(5,1) NOT NULL DEFAULT 0,
    "emergency_name" TEXT,
    "emergency_phone" TEXT,
    "terminated_on" DATE,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "staff_profile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_request" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "type" "LeaveType" NOT NULL,
    "subtype" TEXT NOT NULL DEFAULT '',
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "start_half" BOOLEAN NOT NULL DEFAULT false,
    "end_half" BOOLEAN NOT NULL DEFAULT false,
    "days" DECIMAL(5,1) NOT NULL,
    "status" "LeaveStatus" NOT NULL DEFAULT 'REQUESTED',
    "note" TEXT NOT NULL DEFAULT '',
    "requested_by_id" UUID NOT NULL,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "decision_note" TEXT NOT NULL DEFAULT '',
    "oncall_decision" TEXT NOT NULL DEFAULT 'NONE',
    "cancelled_by_id" UUID,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancel_reason" TEXT NOT NULL DEFAULT '',
    "client_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "leave_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_ledger" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" "LeaveLedgerKind" NOT NULL,
    "days" DECIMAL(5,1) NOT NULL,
    "effective_on" DATE NOT NULL,
    "leave_request_id" UUID,
    "reason" TEXT NOT NULL DEFAULT '',
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_event" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" "AttendanceKind" NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "work_date" DATE NOT NULL,
    "latitude" DECIMAL(10,7),
    "longitude" DECIMAL(10,7),
    "accuracy_m" INTEGER,
    "source" TEXT NOT NULL DEFAULT 'BUTTON',
    "estimated" BOOLEAN NOT NULL DEFAULT false,
    "clock_skew" BOOLEAN NOT NULL DEFAULT false,
    "supersedes_id" UUID,
    "reason" TEXT NOT NULL DEFAULT '',
    "created_by_id" UUID,
    "client_id" UUID,
    "approved_at" TIMESTAMPTZ(3),
    "approved_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "timesheet_month" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "locked_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_by_id" UUID,
    "snapshot" JSONB NOT NULL,

    CONSTRAINT "timesheet_month_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "advance" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TRY',
    "reason" TEXT NOT NULL DEFAULT '',
    "installments" INTEGER NOT NULL DEFAULT 1,
    "status" "AdvanceStatus" NOT NULL DEFAULT 'REQUESTED',
    "requested_by_id" UUID NOT NULL,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "decision_note" TEXT NOT NULL DEFAULT '',
    "paid_from_account_id" UUID,
    "paid_by_id" UUID,
    "paid_at" TIMESTAMPTZ(3),
    "paid_on" DATE,
    "first_deduction_month" DATE,
    "closed_at" TIMESTAMPTZ(3),
    "client_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "advance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_ledger" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" "StaffLedgerKind" NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TRY',
    "entry_date" DATE NOT NULL,
    "ref_type" TEXT,
    "ref_id" UUID,
    "period" DATE,
    "cash_movement_id" UUID,
    "reason" TEXT NOT NULL DEFAULT '',
    "created_by_id" UUID,
    "reversed_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "spent_on" DATE NOT NULL,
    "category" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "vat_amount" DECIMAL(18,2),
    "currency" TEXT NOT NULL DEFAULT 'TRY',
    "payment_source" "ExpensePaymentSource" NOT NULL,
    "cash_part" DECIMAL(18,2),
    "own_part" DECIMAL(18,2),
    "ref_type" TEXT,
    "ref_id" UUID,
    "file_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "no_receipt_reason" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "status" "ExpenseStatus" NOT NULL DEFAULT 'SUBMITTED',
    "created_by_id" UUID NOT NULL,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "decision_note" TEXT NOT NULL DEFAULT '',
    "client_id" UUID,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "expense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "AssetType" NOT NULL,
    "serial" TEXT,
    "plate" TEXT,
    "purchased_on" DATE,
    "value" DECIMAL(18,2),
    "currency" TEXT NOT NULL DEFAULT 'TRY',
    "calibration_until" DATE,
    "vehicle_inspection_until" DATE,
    "insurance_until" DATE,
    "casco_until" DATE,
    "status" "AssetStatus" NOT NULL DEFAULT 'IN_STOCK',
    "note" TEXT NOT NULL DEFAULT '',
    "photo_file_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "depot_id" UUID,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "asset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_assignment" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "asset_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "given_at" TIMESTAMPTZ(3) NOT NULL,
    "given_by_id" UUID NOT NULL,
    "condition_out" TEXT NOT NULL DEFAULT '',
    "out_file_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "out_signature_file_id" UUID,
    "out_signer_name" TEXT NOT NULL DEFAULT '',
    "out_signed_at" TIMESTAMPTZ(3),
    "out_client_id" UUID,
    "returned_at" TIMESTAMPTZ(3),
    "received_by_id" UUID,
    "condition_in" TEXT,
    "in_note" TEXT NOT NULL DEFAULT '',
    "in_file_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "in_signature_file_id" UUID,
    "in_signer_name" TEXT NOT NULL DEFAULT '',
    "in_signature_missing" TEXT NOT NULL DEFAULT '',
    "in_client_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "asset_assignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_document" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" "StaffDocumentType" NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "doc_no" TEXT NOT NULL DEFAULT '',
    "issued_on" DATE,
    "valid_until" DATE,
    "file_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "created_by_id" UUID,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "staff_document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_reminder" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "ref_id" UUID,
    "ref_date" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_reminder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "staff_profile_tenant_id_user_id_key" ON "staff_profile"("tenant_id", "user_id");

-- CreateIndex
CREATE INDEX "leave_request_tenant_id_user_id_start_date_idx" ON "leave_request"("tenant_id", "user_id", "start_date");

-- CreateIndex
CREATE INDEX "leave_request_tenant_id_status_idx" ON "leave_request"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "leave_request_tenant_id_number_key" ON "leave_request"("tenant_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "leave_request_tenant_id_client_id_key" ON "leave_request"("tenant_id", "client_id");

-- CreateIndex
CREATE INDEX "leave_ledger_tenant_id_user_id_idx" ON "leave_ledger"("tenant_id", "user_id");

-- CreateIndex
CREATE INDEX "attendance_event_tenant_id_user_id_work_date_idx" ON "attendance_event"("tenant_id", "user_id", "work_date");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_event_tenant_id_client_id_key" ON "attendance_event"("tenant_id", "client_id");

-- CreateIndex
CREATE UNIQUE INDEX "timesheet_month_tenant_id_user_id_month_key" ON "timesheet_month"("tenant_id", "user_id", "month");

-- CreateIndex
CREATE INDEX "advance_tenant_id_user_id_status_idx" ON "advance"("tenant_id", "user_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "advance_tenant_id_number_key" ON "advance"("tenant_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "advance_tenant_id_client_id_key" ON "advance"("tenant_id", "client_id");

-- CreateIndex
CREATE INDEX "staff_ledger_tenant_id_user_id_idx" ON "staff_ledger"("tenant_id", "user_id");

-- CreateIndex
CREATE INDEX "staff_ledger_tenant_id_ref_type_ref_id_idx" ON "staff_ledger"("tenant_id", "ref_type", "ref_id");

-- CreateIndex
CREATE INDEX "expense_tenant_id_user_id_spent_on_idx" ON "expense"("tenant_id", "user_id", "spent_on");

-- CreateIndex
CREATE INDEX "expense_tenant_id_status_idx" ON "expense"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "expense_tenant_id_number_key" ON "expense"("tenant_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "expense_tenant_id_client_id_key" ON "expense"("tenant_id", "client_id");

-- CreateIndex
CREATE INDEX "asset_tenant_id_type_idx" ON "asset"("tenant_id", "type");

-- CreateIndex
CREATE UNIQUE INDEX "asset_tenant_id_code_key" ON "asset"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "asset_assignment_tenant_id_user_id_idx" ON "asset_assignment"("tenant_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "asset_assignment_tenant_id_number_key" ON "asset_assignment"("tenant_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "asset_assignment_tenant_id_out_client_id_key" ON "asset_assignment"("tenant_id", "out_client_id");

-- CreateIndex
CREATE UNIQUE INDEX "asset_assignment_tenant_id_in_client_id_key" ON "asset_assignment"("tenant_id", "in_client_id");

-- CreateIndex
CREATE INDEX "staff_document_tenant_id_user_id_idx" ON "staff_document"("tenant_id", "user_id");

-- CreateIndex
CREATE INDEX "staff_document_tenant_id_valid_until_idx" ON "staff_document"("tenant_id", "valid_until");

-- CreateIndex
CREATE INDEX "staff_reminder_tenant_id_kind_idx" ON "staff_reminder"("tenant_id", "kind");

-- AddForeignKey
ALTER TABLE "asset_assignment" ADD CONSTRAINT "asset_assignment_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- ============================================================
-- Aşama 12 — elle eklenenler: kısmi tekil indeksler, değiştirilemezlik tetikleyicileri, RLS, yetkiler, geriye dönük doldurma
-- ============================================================

-- Yıl dönümü hakkı kişi başına bir kez (tarama aynı gün tekrar çalışsa da ikinci kez yazılmaz); açılış bakiyesi bir kez.
CREATE UNIQUE INDEX "leave_ledger_accrual_key" ON "leave_ledger"("tenant_id", "user_id", "effective_on") WHERE "kind" = 'ACCRUAL';
CREATE UNIQUE INDEX "leave_ledger_opening_key" ON "leave_ledger"("tenant_id", "user_id") WHERE "kind" = 'OPENING';
-- Bir giriş-çıkış kaydı en fazla bir kez düzeltilir (düzeltmenin düzeltmesi yeni satırı hedefler).
CREATE UNIQUE INDEX "attendance_event_supersedes_key" ON "attendance_event"("tenant_id", "supersedes_id") WHERE "supersedes_id" IS NOT NULL;
-- Aynı avans için aynı ayın maaş kesintisi bir kez (ters kaydedilen hariç).
CREATE UNIQUE INDEX "staff_ledger_deduction_key" ON "staff_ledger"("tenant_id", "ref_id", "period") WHERE "kind" = 'DEDUCTION' AND "reversed_by_id" IS NULL;
-- Harcamanın onay satırları bir kez.
CREATE UNIQUE INDEX "staff_ledger_expense_key" ON "staff_ledger"("tenant_id", "kind", "ref_id") WHERE "kind" IN ('EXPENSE_OWED', 'ADVANCE') ;
-- Demirbaşın aynı anda tek açık zimmeti.
CREATE UNIQUE INDEX "asset_assignment_open_key" ON "asset_assignment"("tenant_id", "asset_id") WHERE "returned_at" IS NULL;
-- Tarama günlüğü: aynı uyarı (tür + kayıt + gün) bir kez.
CREATE UNIQUE INDEX "staff_reminder_key" ON "staff_reminder"("tenant_id", "kind", "ref_id", "ref_date") NULLS NOT DISTINCT;
CREATE INDEX "maintenance_assigned_idx" ON "maintenance"("tenant_id", "assigned_technician_id", "period");

-- Bakiye/hesap hareketleri yalnızca eklenir.
CREATE OR REPLACE FUNCTION leave_ledger_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'LEAVE_LEDGER_IMMUTABLE' USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER leave_ledger_immutable BEFORE UPDATE OR DELETE ON "leave_ledger"
  FOR EACH ROW EXECUTE FUNCTION leave_ledger_immutable();

-- Giriş-çıkış kaydında yalnızca onay alanları yazılabilir (tahmini çıkışı ofis onaylar).
CREATE OR REPLACE FUNCTION attendance_event_immutable() RETURNS trigger AS $$
DECLARE keep text[] := ARRAY['approved_at', 'approved_by_id'];
BEGIN
  IF TG_OP = 'DELETE' OR (to_jsonb(NEW) - keep) IS DISTINCT FROM (to_jsonb(OLD) - keep) THEN
    RAISE EXCEPTION 'ATTENDANCE_EVENT_IMMUTABLE' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER attendance_event_immutable BEFORE UPDATE OR DELETE ON "attendance_event"
  FOR EACH ROW EXECUTE FUNCTION attendance_event_immutable();

-- Kilitli ayın giriş-çıkışı ofis düzeltmesiyle değişmez.
CREATE OR REPLACE FUNCTION attendance_event_locked() RETURNS trigger AS $$
BEGIN
  IF NEW.source = 'OFFICE' AND EXISTS (
    SELECT 1 FROM timesheet_month t
    WHERE t.tenant_id = NEW.tenant_id AND t.user_id = NEW.user_id AND t.month = date_trunc('month', NEW.work_date)::date
  ) THEN
    RAISE EXCEPTION 'TIMESHEET_LOCKED' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER attendance_event_locked BEFORE INSERT ON "attendance_event"
  FOR EACH ROW EXECUTE FUNCTION attendance_event_locked();

-- Kilit kaydı (anlık görüntü) değişmez ve silinmez.
CREATE OR REPLACE FUNCTION timesheet_month_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'TIMESHEET_LOCKED' USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER timesheet_month_immutable BEFORE UPDATE OR DELETE ON "timesheet_month"
  FOR EACH ROW EXECUTE FUNCTION timesheet_month_immutable();

-- Personel hesabı satırı değişmez; yalnızca ters kayıt bağlantısı bir kez yazılır.
CREATE OR REPLACE FUNCTION staff_ledger_immutable() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' OR (to_jsonb(NEW) - 'reversed_by_id') IS DISTINCT FROM (to_jsonb(OLD) - 'reversed_by_id') OR OLD.reversed_by_id IS NOT NULL THEN
    RAISE EXCEPTION 'STAFF_LEDGER_IMMUTABLE' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER staff_ledger_immutable BEFORE UPDATE OR DELETE ON "staff_ledger"
  FOR EACH ROW EXECUTE FUNCTION staff_ledger_immutable();

-- Satır düzeyi güvenlik (RLS)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['staff_profile', 'leave_request', 'leave_ledger', 'attendance_event', 'timesheet_month', 'advance', 'staff_ledger',
                           'expense', 'asset', 'asset_assignment', 'staff_document', 'staff_reminder'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant())', t);
  END LOOP;
END $$;

-- Kayıtlar silinmez; hareketler yalnızca eklenir.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON staff_profile, leave_request, attendance_event, advance, staff_ledger, expense, asset, asset_assignment, staff_document TO artlift_app;
    GRANT SELECT, INSERT ON leave_ledger, timesheet_month, staff_reminder TO artlift_app;
    REVOKE DELETE ON staff_profile, leave_request, leave_ledger, attendance_event, timesheet_month, advance, staff_ledger, expense, asset, asset_assignment, staff_document, staff_reminder FROM artlift_app;
  END IF;
END $$;

-- Var olan firmalar: hazır rollere Aşama 12 izinleri; bakım kayıtlarına atanmış teknisyen (geriye dönük:
-- tamamlanmışta yapan, açıkta bugünkü atama).
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, p.permission
      FROM role r CROSS JOIN (VALUES ('staff.read'), ('leave.request'), ('leave.read'), ('attendance.record'), ('attendance.read'), ('advance.request'),
                                     ('expense.approve'), ('asset.read'), ('asset.manage')) AS p(permission)
      WHERE r.tenant_id = t.id AND r.system_key = 'office'
    ON CONFLICT DO NOTHING;
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, p.permission
      FROM role r CROSS JOIN (VALUES ('leave.request'), ('attendance.record'), ('advance.request'), ('expense.submit'), ('performance.read_own')) AS p(permission)
      WHERE r.tenant_id = t.id AND r.system_key = 'technician'
    ON CONFLICT DO NOTHING;
    UPDATE maintenance m SET assigned_technician_id = COALESCE(m.performed_by_id, e.maintenance_technician_id)
      FROM elevator e
      WHERE e.id = m.elevator_id AND m.tenant_id = t.id AND m.assigned_technician_id IS NULL;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
