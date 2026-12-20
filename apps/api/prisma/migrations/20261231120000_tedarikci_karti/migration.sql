-- 20.12.2026 (kullanıcı denemesi): tedarikçi kartı. Ad serbest yazı alanlarıyla (giriş, malzeme, sipariş) ad anahtarıyla eşleşir.
CREATE TABLE "supplier" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "contact_name" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "tax_office" TEXT,
    "tax_number" TEXT,
    "address" TEXT,
    "note" TEXT,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT "supplier_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "supplier_tenant_id_name_key_key" ON "supplier"("tenant_id", "name_key");

ALTER TABLE "supplier" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "supplier" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "supplier" USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON supplier TO artlift_app;
    REVOKE DELETE ON supplier FROM artlift_app;
  END IF;
END $$;
