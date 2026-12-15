-- CreateEnum
CREATE TYPE "CustomerStatus" AS ENUM ('ACTIVE', 'PROSPECT');

-- CreateEnum
CREATE TYPE "QuoteType" AS ENUM ('MAINTENANCE', 'REVISION', 'REPAIR', 'INSTALLATION', 'PARTS');

-- CreateEnum
CREATE TYPE "QuoteStatus" AS ENUM ('DRAFT', 'SENT', 'APPROVED', 'REJECTED', 'EXPIRED', 'CONVERTED', 'CANCELLED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "ContractStatus" AS ENUM ('DRAFT', 'ACTIVE', 'EXPIRED', 'TERMINATED');

-- CreateEnum
CREATE TYPE "ContractSource" AS ENUM ('QUOTE', 'LIFTDESK', 'MANUAL');

-- AlterTable
ALTER TABLE "customer" ADD COLUMN     "status" "CustomerStatus" NOT NULL DEFAULT 'ACTIVE';

-- CreateTable
CREATE TABLE "quote" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "type" "QuoteType" NOT NULL,
    "status" "QuoteStatus" NOT NULL DEFAULT 'DRAFT',
    "customer_id" UUID NOT NULL,
    "building_id" UUID,
    "elevator_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "fault_id" UUID,
    "title" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "terms" TEXT NOT NULL DEFAULT '',
    "currency" TEXT NOT NULL DEFAULT 'TRY',
    "add_vat" BOOLEAN NOT NULL DEFAULT true,
    "withholding_tenths" INTEGER NOT NULL DEFAULT 0,
    "discount_type" TEXT,
    "discount_value" DECIMAL(18,2),
    "validity_days" INTEGER NOT NULL DEFAULT 30,
    "valid_until" DATE,
    "sent_at" TIMESTAMPTZ(3),
    "sent_by_id" UUID,
    "reminder_sent_at" TIMESTAMPTZ(3),
    "net_total" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "vat_total" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "withholding_total" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "grand_total" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "cost_total" DECIMAL(18,2),
    "decision_source" TEXT,
    "decision_channel" TEXT,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "decision_note" TEXT NOT NULL DEFAULT '',
    "decision_user_agent" TEXT NOT NULL DEFAULT '',
    "decision_ip" TEXT NOT NULL DEFAULT '',
    "decision_file_id" UUID,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancel_reason" TEXT NOT NULL DEFAULT '',
    "converted_at" TIMESTAMPTZ(3),
    "contract_id" UUID,
    "renewal_period_start" DATE,
    "created_by_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "quote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quote_line" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "quote_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "material_id" UUID,
    "elevator_id" UUID,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "quantity" DECIMAL(18,3) NOT NULL,
    "unit" TEXT NOT NULL DEFAULT 'PIECE',
    "unit_price" DECIMAL(18,2) NOT NULL,
    "discount_type" TEXT,
    "discount_value" DECIMAL(18,2),
    "vat_rate" DECIMAL(5,2) NOT NULL,
    "unit_cost" DECIMAL(18,2),
    "labor_cost" DECIMAL(18,2),
    "currency" TEXT NOT NULL DEFAULT 'TRY',

    CONSTRAINT "quote_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contract" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "status" "ContractStatus" NOT NULL DEFAULT 'DRAFT',
    "source" "ContractSource" NOT NULL DEFAULT 'MANUAL',
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "auto_renew" BOOLEAN NOT NULL DEFAULT true,
    "payment_note" TEXT NOT NULL DEFAULT '',
    "terms" TEXT NOT NULL DEFAULT '',
    "quote_id" UUID,
    "activated_at" TIMESTAMPTZ(3),
    "terminated_on" DATE,
    "termination_reason" TEXT NOT NULL DEFAULT '',
    "renewal_warned_for" DATE,
    "created_by_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "contract_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contract_elevator" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "elevator_id" UUID NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "removed_on" DATE,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contract_elevator_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contract_price" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "contract_elevator_id" UUID NOT NULL,
    "valid_from" DATE NOT NULL,
    "monthly_price" DECIMAL(18,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TRY',
    "reason" TEXT NOT NULL DEFAULT 'INITIAL',
    "quote_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contract_price_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "quote_tenant_id_status_type_idx" ON "quote"("tenant_id", "status", "type");

-- CreateIndex
CREATE INDEX "quote_tenant_id_customer_id_idx" ON "quote"("tenant_id", "customer_id");

-- CreateIndex
CREATE INDEX "quote_tenant_id_building_id_idx" ON "quote"("tenant_id", "building_id");

-- CreateIndex
CREATE INDEX "quote_tenant_id_contract_id_idx" ON "quote"("tenant_id", "contract_id");

-- CreateIndex
CREATE UNIQUE INDEX "quote_tenant_id_number_revision_key" ON "quote"("tenant_id", "number", "revision");

-- CreateIndex
CREATE INDEX "quote_line_tenant_id_quote_id_idx" ON "quote_line"("tenant_id", "quote_id");

-- CreateIndex
CREATE INDEX "contract_tenant_id_status_end_date_idx" ON "contract"("tenant_id", "status", "end_date");

-- CreateIndex
CREATE INDEX "contract_tenant_id_customer_id_idx" ON "contract"("tenant_id", "customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "contract_tenant_id_number_key" ON "contract"("tenant_id", "number");

-- CreateIndex
CREATE INDEX "contract_elevator_tenant_id_elevator_id_idx" ON "contract_elevator"("tenant_id", "elevator_id");

-- CreateIndex
CREATE UNIQUE INDEX "contract_elevator_contract_id_elevator_id_key" ON "contract_elevator"("contract_id", "elevator_id");

-- CreateIndex
CREATE INDEX "contract_price_tenant_id_contract_elevator_id_idx" ON "contract_price"("tenant_id", "contract_elevator_id");

-- CreateIndex
CREATE UNIQUE INDEX "contract_price_contract_elevator_id_valid_from_key" ON "contract_price"("contract_elevator_id", "valid_from");

-- CreateIndex
CREATE INDEX "customer_tenant_id_status_idx" ON "customer"("tenant_id", "status");

-- AddForeignKey
ALTER TABLE "quote" ADD CONSTRAINT "quote_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote" ADD CONSTRAINT "quote_building_id_fkey" FOREIGN KEY ("building_id") REFERENCES "building"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote" ADD CONSTRAINT "quote_fault_id_fkey" FOREIGN KEY ("fault_id") REFERENCES "fault"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote" ADD CONSTRAINT "quote_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote" ADD CONSTRAINT "quote_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote" ADD CONSTRAINT "quote_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_line" ADD CONSTRAINT "quote_line_quote_id_fkey" FOREIGN KEY ("quote_id") REFERENCES "quote"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_line" ADD CONSTRAINT "quote_line_material_id_fkey" FOREIGN KEY ("material_id") REFERENCES "material"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_line" ADD CONSTRAINT "quote_line_elevator_id_fkey" FOREIGN KEY ("elevator_id") REFERENCES "elevator"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract" ADD CONSTRAINT "contract_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract_elevator" ADD CONSTRAINT "contract_elevator_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract_elevator" ADD CONSTRAINT "contract_elevator_elevator_id_fkey" FOREIGN KEY ("elevator_id") REFERENCES "elevator"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract_price" ADD CONSTRAINT "contract_price_contract_elevator_id_fkey" FOREIGN KEY ("contract_elevator_id") REFERENCES "contract_elevator"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- Asansörün aynı anda tek aktif sözleşmesi (active = sözleşme ACTIVE ve asansör çıkarılmamış).
CREATE UNIQUE INDEX "contract_elevator_one_active" ON "contract_elevator"("tenant_id", "elevator_id") WHERE "active";
ALTER TABLE "quote" ADD CONSTRAINT "quote_withholding_tenths" CHECK ("withholding_tenths" IN (0, 2, 5, 7, 9));
ALTER TABLE "quote" ADD CONSTRAINT "quote_discount_type" CHECK ("discount_type" IS NULL OR "discount_type" IN ('PERCENT', 'AMOUNT'));
ALTER TABLE "quote_line" ADD CONSTRAINT "quote_line_discount_type" CHECK ("discount_type" IS NULL OR "discount_type" IN ('PERCENT', 'AMOUNT'));
ALTER TABLE "quote_line" ADD CONSTRAINT "quote_line_quantity_positive" CHECK ("quantity" > 0);
ALTER TABLE "contract" ADD CONSTRAINT "contract_dates" CHECK ("end_date" >= "start_date");
ALTER TABLE "contract_price" ADD CONSTRAINT "contract_price_non_negative" CHECK ("monthly_price" >= 0);

-- Teklif kalemleri yalnızca taslak teklifte eklenir/değişir/silinir (gönderilmiş teklif değiştirilemez).
CREATE OR REPLACE FUNCTION quote_line_draft_only() RETURNS trigger AS $$
DECLARE s text;
BEGIN
  SELECT status::text INTO s FROM quote WHERE id = COALESCE(NEW.quote_id, OLD.quote_id);
  IF s IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION 'QUOTE_NOT_DRAFT' USING ERRCODE = 'check_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER quote_line_draft_only BEFORE INSERT OR UPDATE OR DELETE ON "quote_line"
  FOR EACH ROW EXECUTE FUNCTION quote_line_draft_only();

-- Satır düzeyi güvenlik (RLS)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['quote', 'quote_line', 'contract', 'contract_elevator', 'contract_price'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant())', t);
  END LOOP;
END $$;

-- Fiyat geçmişi yalnızca eklenir; taslak teklif kalemleri silinebilir (tetikleyici taslağı denetler).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON quote, quote_line, contract, contract_elevator TO artlift_app;
    GRANT DELETE ON quote_line TO artlift_app;
    GRANT SELECT, INSERT ON contract_price TO artlift_app;
    REVOKE UPDATE, DELETE ON contract_price FROM artlift_app;
  END IF;
END $$;

-- Hazır rollere Aşama 7 izinleri (yetkili zaten tüm izinlere sahiptir).
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, p.permission
      FROM role r CROSS JOIN (VALUES ('quote.read'), ('quote.create'), ('quote.send'), ('quote.record_decision'), ('contract.read'), ('contract.manage')) AS p(permission)
      WHERE r.tenant_id = t.id AND r.system_key = 'office'
    ON CONFLICT DO NOTHING;
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, 'portal.quote' FROM role r WHERE r.tenant_id = t.id AND r.system_key = 'building_manager'
    ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
