-- Denetim 24.12.2026 (urun-18): firmanın kendi belgeleri ve bitiş tarihleri.
CREATE TABLE "company_document" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "doc_no" TEXT NOT NULL DEFAULT '',
    "valid_until" DATE,
    "note" TEXT NOT NULL DEFAULT '',
    "task_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "created_by_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "deleted_by_id" UUID,
    CONSTRAINT "company_document_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "company_document_tenant_id_valid_until_idx" ON "company_document"("tenant_id", "valid_until");
ALTER TABLE "company_document" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "company_document" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "company_document" USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON company_document TO artlift_app;
    REVOKE DELETE ON company_document FROM artlift_app;
  END IF;
END $$;
