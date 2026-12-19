-- 19.12.2026 (kullanıcı denemesi): satın alma siparişi. Teslim alınan miktar siparişe bağlı stok girişlerinden hesaplanır.
CREATE TABLE "purchase_order" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "supplier" TEXT NOT NULL,
    "depot_id" UUID NOT NULL,
    "expected_date" DATE,
    "note" TEXT NOT NULL DEFAULT '',
    "currency" TEXT NOT NULL DEFAULT 'TRY',
    "closed_at" TIMESTAMPTZ(3),
    "close_reason" TEXT,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT "purchase_order_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "purchase_order_line" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "purchase_order_id" UUID NOT NULL,
    "material_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "quantity" DECIMAL(18,3) NOT NULL,
    "unit_price" DECIMAL(18,2),
    CONSTRAINT "purchase_order_line_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "stock_movement" ADD COLUMN "purchase_order_id" UUID;

CREATE UNIQUE INDEX "purchase_order_tenant_id_number_key" ON "purchase_order"("tenant_id", "number");
CREATE INDEX "purchase_order_tenant_id_closed_at_created_at_idx" ON "purchase_order"("tenant_id", "closed_at", "created_at");
CREATE UNIQUE INDEX "purchase_order_line_purchase_order_id_material_id_key" ON "purchase_order_line"("purchase_order_id", "material_id");
CREATE INDEX "purchase_order_line_tenant_id_material_id_idx" ON "purchase_order_line"("tenant_id", "material_id");
CREATE INDEX "stock_movement_tenant_id_purchase_order_id_idx" ON "stock_movement"("tenant_id", "purchase_order_id");

ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_depot_id_fkey" FOREIGN KEY ("depot_id") REFERENCES "depot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_order_line" ADD CONSTRAINT "purchase_order_line_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_order_line" ADD CONSTRAINT "purchase_order_line_material_id_fkey" FOREIGN KEY ("material_id") REFERENCES "material"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Satır düzeyi güvenlik (RLS)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['purchase_order', 'purchase_order_line'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant())', t);
  END LOOP;
END $$;

-- Kayıt silinmez (kapatılır).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON purchase_order, purchase_order_line TO artlift_app;
    REVOKE DELETE ON purchase_order, purchase_order_line FROM artlift_app;
  END IF;
END $$;
