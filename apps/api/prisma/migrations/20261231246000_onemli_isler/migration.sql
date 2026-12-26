-- 26.12.2026 (Cenk): "Önemli işler". Yıldızlanan kayıtlar ana sayfanın en üstünde listelenir (firma geneli).
CREATE TABLE "important_mark" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "record_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(3),
    CONSTRAINT "important_mark_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "important_mark_live_key" ON "important_mark"("tenant_id", "kind", "record_id") WHERE "deleted_at" IS NULL;
ALTER TABLE "important_mark"
  ADD CONSTRAINT "important_mark_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE "important_mark" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "important_mark" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "important_mark" USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON important_mark TO artlift_app;
    REVOKE DELETE ON important_mark FROM artlift_app;
  END IF;
END $$;
