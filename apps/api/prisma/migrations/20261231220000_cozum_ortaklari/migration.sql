-- 24.12.2026 (Cenk isteği): Çözüm ortakları. Tedarikçi kartı büyür (tür, ilçe, web, IBAN, bölüm bölüm kişiler);
-- görevde "Nerede / kimin için" (cari ya da serbest yazı) ve "Çözüm ortağı".
ALTER TABLE "supplier"
  ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'SUPPLIER',
  ADD COLUMN "district" TEXT,
  ADD COLUMN "website" TEXT,
  ADD COLUMN "iban" TEXT;
ALTER TABLE "supplier" ADD CONSTRAINT "supplier_kind_check" CHECK ("kind" IN ('SUPPLIER', 'SUBCONTRACTOR', 'INSPECTION', 'OTHER'));

CREATE TABLE "supplier_contact" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "department" TEXT NOT NULL DEFAULT 'OTHER',
    "phone" TEXT,
    "email" TEXT,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT "supplier_contact_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "supplier_contact_department_check" CHECK ("department" IN ('TECHNICAL', 'SALES', 'ACCOUNTING', 'MANAGEMENT', 'OTHER'))
);
CREATE INDEX "supplier_contact_tenant_id_supplier_id_idx" ON "supplier_contact"("tenant_id", "supplier_id");
ALTER TABLE "supplier_contact" ADD CONSTRAINT "supplier_contact_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "supplier_contact" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "supplier_contact" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "supplier_contact" USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());

-- Eski tek "yetkili kişi" alanı kişiler listesine taşınır (alan kalır, kartta artık kişiler gösterilir).
INSERT INTO "supplier_contact" ("id", "tenant_id", "supplier_id", "name", "department", "phone", "email")
  SELECT gen_random_uuid(), s.tenant_id, s.id, btrim(s.contact_name), 'OTHER', NULL, NULL
  FROM "supplier" s WHERE coalesce(btrim(s.contact_name), '') <> '';

ALTER TABLE "task" ADD COLUMN "place_text" TEXT, ADD COLUMN "partner_id" UUID;
ALTER TABLE "task" ADD CONSTRAINT "task_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "task_tenant_id_partner_id_idx" ON "task"("tenant_id", "partner_id");

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON supplier_contact TO artlift_app;
    REVOKE DELETE ON supplier_contact FROM artlift_app;
  END IF;
END $$;
