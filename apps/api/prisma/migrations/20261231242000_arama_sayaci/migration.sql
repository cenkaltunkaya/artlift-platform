-- Denetim 24.12.2026 (guvenlik-04): "yalnız kendi işleri" kapsamındaki kişinin gün içindeki farklı arama sayısı.
CREATE TABLE "scoped_search_day" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "last_term" TEXT NOT NULL DEFAULT '',
    "alerted_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "scoped_search_day_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "scoped_search_day_tenant_id_user_id_day_key" ON "scoped_search_day"("tenant_id", "user_id", "day");
ALTER TABLE "scoped_search_day" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "scoped_search_day" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "scoped_search_day" USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON scoped_search_day TO artlift_app;
    REVOKE DELETE ON scoped_search_day FROM artlift_app;
  END IF;
END $$;
