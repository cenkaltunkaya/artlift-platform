-- CreateEnum
CREATE TYPE "CustomerType" AS ENUM ('CORPORATE', 'INDIVIDUAL');

-- CreateTable
CREATE TABLE "customer" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "type" "CustomerType" NOT NULL DEFAULT 'CORPORATE',
    "name" TEXT NOT NULL,
    "code" TEXT,
    "contact_name" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "city" TEXT,
    "district" TEXT,
    "address" TEXT,
    "tax_number" TEXT,
    "tax_office" TEXT,
    "sms_enabled" BOOLEAN NOT NULL DEFAULT true,
    "email_enabled" BOOLEAN NOT NULL DEFAULT true,
    "e_invoice" BOOLEAN NOT NULL DEFAULT false,
    "add_vat" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "search" TEXT NOT NULL DEFAULT '',
    "import_ref" TEXT,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "customer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "building" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "region" TEXT,
    "city" TEXT,
    "district" TEXT,
    "address" TEXT,
    "latitude" DECIMAL(10,7),
    "longitude" DECIMAL(10,7),
    "manager_name" TEXT,
    "manager_phone" TEXT,
    "notes" TEXT,
    "search" TEXT NOT NULL DEFAULT '',
    "import_ref" TEXT,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "building_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "elevator" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "building_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'PASSENGER',
    "identity_no" TEXT,
    "brand" TEXT,
    "install_year" INTEGER,
    "capacity_kg" INTEGER,
    "stop_count" INTEGER,
    "installer_company" TEXT,
    "label_color" TEXT NOT NULL DEFAULT 'NONE',
    "label_date" DATE,
    "label_valid_until" DATE,
    "detection_report_done" BOOLEAN NOT NULL DEFAULT false,
    "warranty_status" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "warranty_until" DATE,
    "maintenance_technician_id" UUID,
    "fault_technician_id" UUID,
    "notes" TEXT,
    "search" TEXT NOT NULL DEFAULT '',
    "import_ref" TEXT,
    "import_data" JSONB,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "elevator_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "customer_tenant_id_archived_at_idx" ON "customer"("tenant_id", "archived_at");

-- CreateIndex
CREATE INDEX "building_tenant_id_customer_id_idx" ON "building"("tenant_id", "customer_id");

-- CreateIndex
CREATE INDEX "building_tenant_id_region_idx" ON "building"("tenant_id", "region");

-- CreateIndex
CREATE INDEX "elevator_tenant_id_building_id_idx" ON "elevator"("tenant_id", "building_id");

-- CreateIndex
CREATE INDEX "elevator_tenant_id_identity_no_idx" ON "elevator"("tenant_id", "identity_no");

-- CreateIndex
CREATE UNIQUE INDEX "elevator_tenant_id_code_key" ON "elevator"("tenant_id", "code");

-- AddForeignKey
ALTER TABLE "building" ADD CONSTRAINT "building_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "elevator" ADD CONSTRAINT "elevator_building_id_fkey" FOREIGN KEY ("building_id") REFERENCES "building"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "elevator" ADD CONSTRAINT "elevator_maintenance_technician_id_fkey" FOREIGN KEY ("maintenance_technician_id") REFERENCES "app_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "elevator" ADD CONSTRAINT "elevator_fault_technician_id_fkey" FOREIGN KEY ("fault_technician_id") REFERENCES "app_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Cari kodu doluysa firmada benzersizdir (büyük/küçük harf duyarsız). Boş kod serbest.
CREATE UNIQUE INDEX "customer_tenant_code_unique" ON "customer"("tenant_id", lower("code")) WHERE "code" IS NOT NULL;

-- Aynı kaynaktan ikinci kez içe aktarmada mükerrer kayıt oluşmasın.
CREATE UNIQUE INDEX "customer_tenant_import_ref_unique" ON "customer"("tenant_id", "import_ref") WHERE "import_ref" IS NOT NULL;
CREATE UNIQUE INDEX "building_tenant_import_ref_unique" ON "building"("tenant_id", "import_ref") WHERE "import_ref" IS NOT NULL;
CREATE UNIQUE INDEX "elevator_tenant_import_ref_unique" ON "elevator"("tenant_id", "import_ref") WHERE "import_ref" IS NOT NULL;

-- Satır düzeyi güvenlik (RLS): her firma yalnızca kendi kayıtlarını görür.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['customer', 'building', 'elevator'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant())',
      t);
  END LOOP;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON customer, building, elevator TO artlift_app;
  END IF;
END $$;
