-- CreateEnum
CREATE TYPE "DepotType" AS ENUM ('CENTRAL', 'VEHICLE');

-- CreateEnum
CREATE TYPE "StockMovementType" AS ENUM ('IN', 'OUT', 'TRANSFER', 'COUNT', 'USAGE', 'REVERSAL');

-- CreateTable
CREATE TABLE "material" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "unit" TEXT NOT NULL DEFAULT 'PIECE',
    "brand" TEXT,
    "model" TEXT,
    "barcode" TEXT,
    "critical_level" DECIMAL(18,3),
    "note" TEXT,
    "purchase_price" DECIMAL(18,2),
    "sale_price" DECIMAL(18,2),
    "vat_rate" DECIMAL(5,2),
    "currency" TEXT NOT NULL DEFAULT 'TRY',
    "search" TEXT NOT NULL DEFAULT '',
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "material_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "depot" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "type" "DepotType" NOT NULL,
    "user_id" UUID,
    "plate" TEXT,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "depot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_balance" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "depot_id" UUID NOT NULL,
    "material_id" UUID NOT NULL,
    "quantity" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_balance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_movement" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "type" "StockMovementType" NOT NULL,
    "source_depot_id" UUID,
    "target_depot_id" UUID,
    "reason" TEXT NOT NULL DEFAULT '',
    "supplier" TEXT,
    "document_no" TEXT,
    "ref_type" TEXT,
    "ref_id" UUID,
    "reversed_by_id" UUID,
    "reversal_of_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_movement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_movement_line" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "movement_id" UUID NOT NULL,
    "material_id" UUID NOT NULL,
    "depot_id" UUID NOT NULL,
    "quantity" DECIMAL(18,3) NOT NULL,
    "unit_cost" DECIMAL(18,2),
    "expected_quantity" DECIMAL(18,3),
    "counted_quantity" DECIMAL(18,3),

    CONSTRAINT "stock_movement_line_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "material_tenant_id_archived_at_idx" ON "material"("tenant_id", "archived_at");

-- CreateIndex
CREATE INDEX "material_tenant_id_category_idx" ON "material"("tenant_id", "category");

-- CreateIndex
CREATE UNIQUE INDEX "material_tenant_id_code_key" ON "material"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "depot_tenant_id_type_idx" ON "depot"("tenant_id", "type");

-- CreateIndex
CREATE INDEX "depot_tenant_id_user_id_idx" ON "depot"("tenant_id", "user_id");

-- CreateIndex
CREATE INDEX "stock_balance_tenant_id_material_id_idx" ON "stock_balance"("tenant_id", "material_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_balance_tenant_id_depot_id_material_id_key" ON "stock_balance"("tenant_id", "depot_id", "material_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_movement_reversed_by_id_key" ON "stock_movement"("reversed_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_movement_reversal_of_id_key" ON "stock_movement"("reversal_of_id");

-- CreateIndex
CREATE INDEX "stock_movement_tenant_id_type_created_at_idx" ON "stock_movement"("tenant_id", "type", "created_at");

-- CreateIndex
CREATE INDEX "stock_movement_tenant_id_created_at_idx" ON "stock_movement"("tenant_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "stock_movement_tenant_id_number_key" ON "stock_movement"("tenant_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "stock_movement_tenant_id_ref_type_ref_id_key" ON "stock_movement"("tenant_id", "ref_type", "ref_id");

-- CreateIndex
CREATE INDEX "stock_movement_line_tenant_id_movement_id_idx" ON "stock_movement_line"("tenant_id", "movement_id");

-- CreateIndex
CREATE INDEX "stock_movement_line_tenant_id_material_id_depot_id_idx" ON "stock_movement_line"("tenant_id", "material_id", "depot_id");

-- CreateIndex
CREATE INDEX "stock_movement_line_tenant_id_depot_id_idx" ON "stock_movement_line"("tenant_id", "depot_id");

-- AddForeignKey
ALTER TABLE "depot" ADD CONSTRAINT "depot_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_balance" ADD CONSTRAINT "stock_balance_depot_id_fkey" FOREIGN KEY ("depot_id") REFERENCES "depot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_balance" ADD CONSTRAINT "stock_balance_material_id_fkey" FOREIGN KEY ("material_id") REFERENCES "material"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_source_depot_id_fkey" FOREIGN KEY ("source_depot_id") REFERENCES "depot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_target_depot_id_fkey" FOREIGN KEY ("target_depot_id") REFERENCES "depot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movement_line" ADD CONSTRAINT "stock_movement_line_movement_id_fkey" FOREIGN KEY ("movement_id") REFERENCES "stock_movement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movement_line" ADD CONSTRAINT "stock_movement_line_material_id_fkey" FOREIGN KEY ("material_id") REFERENCES "material"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movement_line" ADD CONSTRAINT "stock_movement_line_depot_id_fkey" FOREIGN KEY ("depot_id") REFERENCES "depot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Malzeme kodu büyük/küçük harf duyarsız tekil.
CREATE UNIQUE INDEX "material_tenant_code_upper" ON "material"("tenant_id", upper("code"));
-- Bir teknisyenin tek aktif araç deposu; firmada tek varsayılan merkez depo.
CREATE UNIQUE INDEX "depot_one_active_vehicle_per_user" ON "depot"("tenant_id", "user_id") WHERE "type" = 'VEHICLE' AND "archived_at" IS NULL;
CREATE UNIQUE INDEX "depot_one_default" ON "depot"("tenant_id") WHERE "is_default";
ALTER TABLE "depot" ADD CONSTRAINT "depot_vehicle_user" CHECK ("type" <> 'VEHICLE' OR "user_id" IS NOT NULL);
ALTER TABLE "depot" ADD CONSTRAINT "depot_default_central" CHECK (NOT "is_default" OR "type" = 'CENTRAL');

-- Satır düzeyi güvenlik (RLS)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['material', 'depot', 'stock_balance', 'stock_movement', 'stock_movement_line'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant())', t);
  END LOOP;
END $$;

-- Hareket satırları yazıldıktan sonra değiştirilemez (yalnızca ekleme).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON material, depot, stock_balance, stock_movement TO artlift_app;
    GRANT SELECT, INSERT ON stock_movement_line TO artlift_app;
    REVOKE UPDATE, DELETE ON stock_movement_line FROM artlift_app;
  END IF;
END $$;

-- Var olan firmalara varsayılan Merkez Depo ve hazır rollere Aşama 6 izinleri.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    INSERT INTO depot (id, tenant_id, name, type, is_default, updated_at)
      SELECT gen_random_uuid(), t.id, 'Merkez Depo', 'CENTRAL', true, CURRENT_TIMESTAMP
      WHERE NOT EXISTS (SELECT 1 FROM depot d WHERE d.tenant_id = t.id AND d.is_default);
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, p.permission
      FROM role r CROSS JOIN (VALUES ('stock.read'), ('stock.move'), ('stock.count')) AS p(permission)
      WHERE r.tenant_id = t.id AND r.system_key = 'office'
    ON CONFLICT DO NOTHING;
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, 'stock.read_own' FROM role r WHERE r.tenant_id = t.id AND r.system_key = 'technician'
    ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
