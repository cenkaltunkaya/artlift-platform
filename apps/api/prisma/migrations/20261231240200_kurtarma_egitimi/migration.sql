-- Denetim 24.12.2026 (urun-17): bina görevlisine verilen kurtarma eğitimi kaydı.
CREATE TABLE "rescue_training" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "building_id" UUID NOT NULL,
    "trained_on" DATE NOT NULL,
    "trainer_name" TEXT NOT NULL,
    "trainee_name" TEXT NOT NULL,
    "trainee_role" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "task_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(3),
    "deleted_by_id" UUID,
    CONSTRAINT "rescue_training_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "rescue_training_tenant_id_building_id_trained_on_idx" ON "rescue_training"("tenant_id", "building_id", "trained_on");
ALTER TABLE "rescue_training" ADD CONSTRAINT "rescue_training_building_id_fkey" FOREIGN KEY ("building_id") REFERENCES "building"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "rescue_training" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rescue_training" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "rescue_training" USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON rescue_training TO artlift_app;
    REVOKE DELETE ON rescue_training FROM artlift_app;
  END IF;
END $$;
