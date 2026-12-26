-- Yönetim şirketi (Cenk 26.12.2026, ADR-0013): apartman yönetim şirketi ayrı caridir; yönettiği her apartman kendi
-- carisi olarak ona bağlanır (tek seviye). Hesaplar cari düzeyinde kaldığı için para tablolarına dokunulmaz.
ALTER TABLE "customer" ADD COLUMN "is_management_company" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "customer" ADD COLUMN "parent_customer_id" UUID;
ALTER TABLE "customer" ADD CONSTRAINT "customer_parent_customer_id_fkey" FOREIGN KEY ("parent_customer_id") REFERENCES "customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- Cari kendine bağlanamaz; yönetim şirketi başka şirkete bağlanamaz (tek seviye; üst carinin şirket olduğu serviste denetlenir).
ALTER TABLE "customer" ADD CONSTRAINT "customer_parent_not_self" CHECK ("parent_customer_id" IS NULL OR "parent_customer_id" <> "id");
ALTER TABLE "customer" ADD CONSTRAINT "customer_company_has_no_parent" CHECK (NOT ("is_management_company" AND "parent_customer_id" IS NOT NULL));
CREATE INDEX "customer_tenant_id_parent_customer_id_idx" ON "customer"("tenant_id", "parent_customer_id");
