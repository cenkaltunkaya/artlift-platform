-- Denetim 24.12.2026 (urun-01): sahada teklifsiz kullanılan parça / sözleşme dışı arıza servisi ofis onay kuyruğu.
CREATE TABLE "field_charge" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "ref_type" TEXT NOT NULL,
    "ref_id" UUID NOT NULL,
    "ref_number" TEXT NOT NULL DEFAULT '',
    "customer_id" UUID NOT NULL,
    "building_id" UUID NOT NULL,
    "elevator_id" UUID NOT NULL,
    "technician_id" UUID,
    "lines" JSONB NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "note" TEXT NOT NULL DEFAULT '',
    "account_entry_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT "field_charge_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "field_charge_ref_type_check" CHECK ("ref_type" IN ('FAULT', 'MAINTENANCE')),
    CONSTRAINT "field_charge_status_check" CHECK ("status" IN ('PENDING', 'CHARGED', 'WAIVED'))
);
CREATE UNIQUE INDEX "field_charge_tenant_id_ref_type_ref_id_key" ON "field_charge"("tenant_id", "ref_type", "ref_id");
CREATE INDEX "field_charge_tenant_id_status_created_at_idx" ON "field_charge"("tenant_id", "status", "created_at");
ALTER TABLE "field_charge" ADD CONSTRAINT "field_charge_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "field_charge" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "field_charge" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "field_charge" USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON field_charge TO artlift_app;
    REVOKE DELETE ON field_charge FROM artlift_app;
  END IF;
END $$;
