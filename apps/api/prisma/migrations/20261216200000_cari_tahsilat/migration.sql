
-- CreateEnum
CREATE TYPE "AccountEntryKind" AS ENUM ('OPENING', 'MAINTENANCE', 'REPAIR', 'WORK_ORDER', 'WORK_ORDER_PARTIAL', 'MANUAL_DEBIT', 'MANUAL_CREDIT', 'PAYMENT', 'REVERSAL');

-- CreateEnum
CREATE TYPE "EntryDirection" AS ENUM ('DEBIT', 'CREDIT');

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('TO_INVOICE', 'EXPORTED', 'INVOICED', 'NOT_INVOICED');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'TRANSFER', 'CARD', 'CHEQUE', 'ONLINE');

-- CreateEnum
CREATE TYPE "PaymentSource" AS ENUM ('OFFICE', 'FIELD', 'PORTAL');

-- CreateEnum
CREATE TYPE "CashAccountType" AS ENUM ('CASH', 'BANK', 'STAFF', 'ONLINE');

-- CreateEnum
CREATE TYPE "CashMovementKind" AS ENUM ('PAYMENT', 'TRANSFER_OUT', 'TRANSFER_IN', 'HANDOVER_OUT', 'HANDOVER_IN', 'REVERSAL');

-- CreateEnum
CREATE TYPE "ChequeStatus" AS ENUM ('IN_PORTFOLIO', 'DEPOSITED', 'COLLECTED', 'BOUNCED');

-- CreateEnum
CREATE TYPE "OnlinePaymentStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED', 'EXPIRED');


-- AlterTable
ALTER TABLE "building" ADD COLUMN     "residents_see_balance" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "customer" ADD COLUMN     "accounting_exported_at" TIMESTAMPTZ(3),
ADD COLUMN     "deactivated_at" TIMESTAMPTZ(3),
ADD COLUMN     "default_withholding_tenths" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "opening_date" DATE,
ADD COLUMN     "payment_term_days" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "quote" ADD COLUMN     "work_done_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "account_entry" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "building_id" UUID,
    "elevator_id" UUID,
    "work_order_id" UUID,
    "entry_date" DATE NOT NULL,
    "due_date" DATE NOT NULL,
    "kind" "AccountEntryKind" NOT NULL,
    "direction" "EntryDirection" NOT NULL,
    "net_amount" DECIMAL(18,2) NOT NULL,
    "vat_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "withholding_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "total_amount" DECIMAL(18,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TRY',
    "vat_rate" DECIMAL(5,2),
    "withholding_tenths" INTEGER NOT NULL DEFAULT 0,
    "description" TEXT NOT NULL DEFAULT '',
    "ref_type" TEXT,
    "ref_id" UUID,
    "invoice_status" "InvoiceStatus" NOT NULL DEFAULT 'TO_INVOICE',
    "invoice_no" TEXT,
    "invoiced_at" TIMESTAMPTZ(3),
    "export_batch_id" UUID,
    "reversed_by_id" UUID,
    "reversal_of_id" UUID,
    "reason" TEXT NOT NULL DEFAULT '',
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "account_entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account_allocation" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "credit_entry_id" UUID NOT NULL,
    "debit_entry_id" UUID NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "manual" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "released_at" TIMESTAMPTZ(3),

    CONSTRAINT "account_allocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_account" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "type" "CashAccountType" NOT NULL,
    "name" TEXT NOT NULL,
    "iban" TEXT,
    "user_id" UUID,
    "accounting_code" TEXT,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cash_account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_movement" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "cash_account_id" UUID NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "kind" "CashMovementKind" NOT NULL,
    "payment_id" UUID,
    "transfer_group_id" UUID,
    "moved_on" DATE NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cash_movement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "paid_on" DATE NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TRY',
    "method" "PaymentMethod" NOT NULL,
    "cash_account_id" UUID NOT NULL,
    "payer_name" TEXT NOT NULL DEFAULT '',
    "collected_by_id" UUID,
    "source" "PaymentSource" NOT NULL,
    "client_id" UUID,
    "maintenance_id" UUID,
    "fault_id" UUID,
    "file_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "note" TEXT NOT NULL DEFAULT '',
    "entry_id" UUID,
    "reversal_entry_id" UUID,
    "reversed_at" TIMESTAMPTZ(3),
    "reversed_by_id" UUID,
    "reverse_reason" TEXT NOT NULL DEFAULT '',
    "handed_over_at" TIMESTAMPTZ(3),
    "handed_over_by_id" UUID,
    "handover_account_id" UUID,
    "export_batch_id" UUID,
    "public_token" TEXT,
    "sms_at" TIMESTAMPTZ(3),
    "online_payment_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cheque" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "bank" TEXT NOT NULL DEFAULT '',
    "cheque_no" TEXT NOT NULL,
    "due_on" DATE NOT NULL,
    "drawer" TEXT NOT NULL DEFAULT '',
    "status" "ChequeStatus" NOT NULL DEFAULT 'IN_PORTFOLIO',
    "status_changed_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cheque_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "online_payment" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TRY',
    "provider" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "callback_key" TEXT NOT NULL,
    "provider_token" TEXT,
    "status" "OnlinePaymentStatus" NOT NULL DEFAULT 'PENDING',
    "payment_id" UUID,
    "raw_result" JSONB,
    "error_code" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(3),

    CONSTRAINT "online_payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "opening_import" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "file_id" UUID,
    "file_name" TEXT NOT NULL DEFAULT '',
    "headers" JSONB NOT NULL DEFAULT '[]',
    "raw" JSONB NOT NULL DEFAULT '[]',
    "mapping" JSONB,
    "opening_date" DATE,
    "rows" JSONB NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "created_by_id" UUID NOT NULL,
    "committed_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "opening_import_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "export_batch" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "period_from" DATE NOT NULL,
    "period_to" DATE NOT NULL,
    "customer_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "format_version" TEXT NOT NULL,
    "file_id" UUID,
    "entry_count" INTEGER NOT NULL DEFAULT 0,
    "payment_count" INTEGER NOT NULL DEFAULT 0,
    "customer_count" INTEGER NOT NULL DEFAULT 0,
    "total" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "warnings" JSONB NOT NULL DEFAULT '[]',
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reverted_at" TIMESTAMPTZ(3),
    "reverted_by_id" UUID,
    "revert_reason" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "export_batch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account_reminder" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "ref_id" UUID,
    "ref_date" DATE,
    "customer_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "account_reminder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "account_entry_reversed_by_id_key" ON "account_entry"("reversed_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "account_entry_reversal_of_id_key" ON "account_entry"("reversal_of_id");

-- CreateIndex
CREATE INDEX "account_entry_tenant_id_customer_id_entry_date_idx" ON "account_entry"("tenant_id", "customer_id", "entry_date");

-- CreateIndex
CREATE INDEX "account_entry_tenant_id_invoice_status_entry_date_idx" ON "account_entry"("tenant_id", "invoice_status", "entry_date");

-- CreateIndex
CREATE INDEX "account_entry_tenant_id_ref_type_ref_id_idx" ON "account_entry"("tenant_id", "ref_type", "ref_id");

-- CreateIndex
CREATE INDEX "account_entry_tenant_id_work_order_id_idx" ON "account_entry"("tenant_id", "work_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "account_entry_tenant_id_number_key" ON "account_entry"("tenant_id", "number");

-- CreateIndex
CREATE INDEX "account_allocation_tenant_id_credit_entry_id_idx" ON "account_allocation"("tenant_id", "credit_entry_id");

-- CreateIndex
CREATE INDEX "account_allocation_tenant_id_debit_entry_id_idx" ON "account_allocation"("tenant_id", "debit_entry_id");

-- CreateIndex
CREATE INDEX "cash_account_tenant_id_type_idx" ON "cash_account"("tenant_id", "type");

-- CreateIndex
CREATE INDEX "cash_movement_tenant_id_cash_account_id_moved_on_idx" ON "cash_movement"("tenant_id", "cash_account_id", "moved_on");

-- CreateIndex
CREATE INDEX "cash_movement_tenant_id_payment_id_idx" ON "cash_movement"("tenant_id", "payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_entry_id_key" ON "payment"("entry_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_reversal_entry_id_key" ON "payment"("reversal_entry_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_public_token_key" ON "payment"("public_token");

-- CreateIndex
CREATE UNIQUE INDEX "payment_online_payment_id_key" ON "payment"("online_payment_id");

-- CreateIndex
CREATE INDEX "payment_tenant_id_customer_id_paid_on_idx" ON "payment"("tenant_id", "customer_id", "paid_on");

-- CreateIndex
CREATE INDEX "payment_tenant_id_collected_by_id_idx" ON "payment"("tenant_id", "collected_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_tenant_id_number_key" ON "payment"("tenant_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "payment_tenant_id_client_id_key" ON "payment"("tenant_id", "client_id");

-- CreateIndex
CREATE UNIQUE INDEX "cheque_payment_id_key" ON "cheque"("payment_id");

-- CreateIndex
CREATE INDEX "cheque_tenant_id_status_due_on_idx" ON "cheque"("tenant_id", "status", "due_on");

-- CreateIndex
CREATE UNIQUE INDEX "online_payment_conversation_id_key" ON "online_payment"("conversation_id");

-- CreateIndex
CREATE UNIQUE INDEX "online_payment_callback_key_key" ON "online_payment"("callback_key");

-- CreateIndex
CREATE INDEX "online_payment_tenant_id_customer_id_idx" ON "online_payment"("tenant_id", "customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "opening_import_tenant_id_number_key" ON "opening_import"("tenant_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "export_batch_tenant_id_number_key" ON "export_batch"("tenant_id", "number");

-- CreateIndex
CREATE INDEX "account_reminder_tenant_id_kind_customer_id_created_at_idx" ON "account_reminder"("tenant_id", "kind", "customer_id", "created_at");

-- AddForeignKey
ALTER TABLE "account_entry" ADD CONSTRAINT "account_entry_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_movement" ADD CONSTRAINT "cash_movement_cash_account_id_fkey" FOREIGN KEY ("cash_account_id") REFERENCES "cash_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_cash_account_id_fkey" FOREIGN KEY ("cash_account_id") REFERENCES "cash_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cheque" ADD CONSTRAINT "cheque_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "online_payment" ADD CONSTRAINT "online_payment_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ============================================================
-- Aşama 10 — elle yazılan kurallar
-- ============================================================

-- İş emri borç durumu: NONE / PARTIAL / PENDING / DONE
ALTER TABLE "work_order" DROP CONSTRAINT "work_order_billing_status";
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_billing_status" CHECK ("billing_status" IN ('NONE', 'PARTIAL', 'PENDING', 'DONE'));
ALTER TABLE "customer" ADD CONSTRAINT "customer_withholding" CHECK ("default_withholding_tenths" IN (0, 2, 5, 7, 9));
ALTER TABLE "customer" ADD CONSTRAINT "customer_payment_term" CHECK ("payment_term_days" BETWEEN 0 AND 365);

-- Cari hareketi: tutarlar eksi olamaz; ödenecek = matrah + KDV − tevkifat.
ALTER TABLE "account_entry" ADD CONSTRAINT "account_entry_amounts"
  CHECK ("net_amount" >= 0 AND "vat_amount" >= 0 AND "withholding_amount" >= 0 AND "total_amount" > 0
         AND "total_amount" = "net_amount" + "vat_amount" - "withholding_amount");
ALTER TABLE "account_entry" ADD CONSTRAINT "account_entry_withholding" CHECK ("withholding_tenths" IN (0, 2, 5, 7, 9));
-- Kaynak kayıt başına tek etkin satır (bakım, teklif, iş emri kısmı, cari açılışı, tahsilat, ters kayıt).
-- Ters kaydedilen satırın kaynağına yenisi yazılabilir (ör. düzeltilmiş Açılış Fişi).
CREATE UNIQUE INDEX "account_entry_ref_active" ON "account_entry"("tenant_id", "ref_type", "ref_id")
  WHERE "ref_type" IS NOT NULL AND "reversed_by_id" IS NULL;
ALTER TABLE "account_allocation" ADD CONSTRAINT "account_allocation_amount" CHECK ("amount" > 0);
ALTER TABLE "payment" ADD CONSTRAINT "payment_amount" CHECK ("amount" > 0);
ALTER TABLE "online_payment" ADD CONSTRAINT "online_payment_amount" CHECK ("amount" > 0);
ALTER TABLE "opening_import" ADD CONSTRAINT "opening_import_status" CHECK ("status" IN ('DRAFT', 'PREVIEWED', 'COMMITTED'));

-- Hesaplar: teknisyen başına tek aktif personel kasası; firmada tek merkez kasa ve tek online ödeme hesabı.
ALTER TABLE "cash_account" ADD CONSTRAINT "cash_account_staff_user" CHECK (("type" = 'STAFF') = ("user_id" IS NOT NULL));
ALTER TABLE "cash_account" ADD CONSTRAINT "cash_account_default_cash" CHECK (NOT "is_default" OR "type" = 'CASH');
CREATE UNIQUE INDEX "cash_account_one_staff_per_user" ON "cash_account"("tenant_id", "user_id") WHERE "type" = 'STAFF' AND "archived_at" IS NULL;
CREATE UNIQUE INDEX "cash_account_one_default" ON "cash_account"("tenant_id") WHERE "is_default";
CREATE UNIQUE INDEX "cash_account_one_online" ON "cash_account"("tenant_id") WHERE "type" = 'ONLINE' AND "archived_at" IS NULL;

-- Tarama günlüğü: aynı uyarı ikinci kez yazılmaz (SMS hatırlatmasında ref_id kaydın kendisidir).
CREATE UNIQUE INDEX "account_reminder_key" ON "account_reminder"("tenant_id", "kind", "ref_id", "ref_date") NULLS NOT DISTINCT;

-- Cari hareketi değiştirilemez ve silinmez: yalnızca fatura durumu/no, aktarım ve ters kayıt bağlantısı yazılabilir.
CREATE OR REPLACE FUNCTION account_entry_immutable() RETURNS trigger AS $$
DECLARE keep text[] := ARRAY['invoice_status', 'invoice_no', 'invoiced_at', 'export_batch_id', 'reversed_by_id'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ACCOUNT_ENTRY_IMMUTABLE' USING ERRCODE = 'check_violation';
  END IF;
  IF (to_jsonb(NEW) - keep) IS DISTINCT FROM (to_jsonb(OLD) - keep) THEN
    RAISE EXCEPTION 'ACCOUNT_ENTRY_IMMUTABLE' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.reversed_by_id IS NOT NULL AND NEW.reversed_by_id IS DISTINCT FROM OLD.reversed_by_id THEN
    RAISE EXCEPTION 'ACCOUNT_ENTRY_IMMUTABLE' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER account_entry_immutable BEFORE UPDATE OR DELETE ON "account_entry"
  FOR EACH ROW EXECUTE FUNCTION account_entry_immutable();

-- Eşleştirme satırı yalnızca serbest bırakılabilir (released_at), tutarı değişmez.
CREATE OR REPLACE FUNCTION account_allocation_immutable() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' OR (to_jsonb(NEW) - 'released_at') IS DISTINCT FROM (to_jsonb(OLD) - 'released_at') OR OLD.released_at IS NOT NULL THEN
    RAISE EXCEPTION 'ACCOUNT_ENTRY_IMMUTABLE' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER account_allocation_immutable BEFORE UPDATE OR DELETE ON "account_allocation"
  FOR EACH ROW EXECUTE FUNCTION account_allocation_immutable();

-- Kasa hareketi yalnızca eklenir.
CREATE OR REPLACE FUNCTION cash_movement_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'CASH_MOVEMENT_IMMUTABLE' USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER cash_movement_immutable BEFORE UPDATE OR DELETE ON "cash_movement"
  FOR EACH ROW EXECUTE FUNCTION cash_movement_immutable();

-- Tahsilatın tutarı, carisi, türü ve numarası değişmez (iptal yerine ters kayıt).
CREATE OR REPLACE FUNCTION payment_immutable() RETURNS trigger AS $$
DECLARE fixed text[] := ARRAY['number', 'customer_id', 'paid_on', 'amount', 'currency', 'method', 'cash_account_id', 'collected_by_id', 'source', 'client_id', 'created_at'];
DECLARE k text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'PAYMENT_IMMUTABLE' USING ERRCODE = 'check_violation';
  END IF;
  FOREACH k IN ARRAY fixed LOOP
    IF (to_jsonb(NEW) -> k) IS DISTINCT FROM (to_jsonb(OLD) -> k) THEN
      RAISE EXCEPTION 'PAYMENT_IMMUTABLE' USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER payment_immutable BEFORE UPDATE OR DELETE ON "payment"
  FOR EACH ROW EXECUTE FUNCTION payment_immutable();

-- Satır düzeyi güvenlik (RLS)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['account_entry', 'account_allocation', 'cash_account', 'cash_movement', 'payment', 'cheque', 'online_payment',
                           'opening_import', 'export_batch', 'account_reminder'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant())', t);
  END LOOP;
END $$;

-- Kayıtlar silinmez; hareketler yalnızca eklenir.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON account_entry, account_allocation, cash_account, payment, cheque, online_payment, opening_import, export_batch TO artlift_app;
    GRANT SELECT, INSERT ON cash_movement, account_reminder TO artlift_app;
    REVOKE DELETE ON account_entry, account_allocation, cash_account, cash_movement, payment, cheque, online_payment, opening_import, export_batch, account_reminder FROM artlift_app;
  END IF;
END $$;

-- Var olan firmalar: merkez kasa + online ödeme hesabı, hazır rollere Aşama 10 izinleri ve cari başlangıç tarihi
-- (bugün, Türkiye saati): bu tarihten önce tamamlanan işler kendiliğinden borç yazılmaz; geçmiş borç BAYT Açılış Fişiyle gelir.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    INSERT INTO cash_account (id, tenant_id, type, name, is_default, updated_at)
      SELECT gen_random_uuid(), t.id, 'CASH', 'Merkez Kasa', true, CURRENT_TIMESTAMP
      WHERE NOT EXISTS (SELECT 1 FROM cash_account c WHERE c.tenant_id = t.id AND c.is_default);
    INSERT INTO cash_account (id, tenant_id, type, name, updated_at)
      SELECT gen_random_uuid(), t.id, 'ONLINE', 'Online ödeme', CURRENT_TIMESTAMP
      WHERE NOT EXISTS (SELECT 1 FROM cash_account c WHERE c.tenant_id = t.id AND c.type = 'ONLINE' AND c.archived_at IS NULL);
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, p.permission
      FROM role r CROSS JOIN (VALUES ('account.read'), ('account.manage'), ('account.export'), ('payment.read'), ('payment.collect'), ('payment.manage')) AS p(permission)
      WHERE r.tenant_id = t.id AND r.system_key = 'office'
    ON CONFLICT DO NOTHING;
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, 'payment.collect' FROM role r WHERE r.tenant_id = t.id AND r.system_key = 'technician'
    ON CONFLICT DO NOTHING;
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, p.permission
      FROM role r CROSS JOIN (VALUES ('portal.account'), ('portal.pay')) AS p(permission)
      WHERE r.tenant_id = t.id AND r.system_key = 'building_manager'
    ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
  UPDATE tenant SET settings = jsonb_set(
      COALESCE(settings, '{}'::jsonb), '{account}',
      COALESCE(settings->'account', '{}'::jsonb) || jsonb_build_object('startDate', to_char((now() AT TIME ZONE 'Europe/Istanbul')::date, 'YYYY-MM-DD')))
    WHERE NOT (COALESCE(settings->'account', '{}'::jsonb) ? 'startDate');
END $$;
