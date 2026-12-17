-- Aşama 13 (17.12.2026): raporlar ve yönetim paneli — Excel dışa aktarma işi, haftalık özet tekilliği, ay başı
-- anlık görüntüleri (stok değeri, asansör sayıları), rapor sorguları için dizinler, yeni izinler.
-- CreateTable
CREATE TABLE "report_export" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "report_key" TEXT NOT NULL,
    "filters" JSONB NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "row_count" INTEGER,
    "has_contact" BOOLEAN NOT NULL DEFAULT false,
    "has_cost" BOOLEAN NOT NULL DEFAULT false,
    "file_key" TEXT,
    "file_name" TEXT,
    "error" TEXT NOT NULL DEFAULT '',
    "expires_at" TIMESTAMPTZ(3),
    "started_at" TIMESTAMPTZ(3),
    "finished_at" TIMESTAMPTZ(3),
    "downloaded_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "report_export_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_digest" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "period_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "report_digest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_value_snapshot" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "depot_id" UUID NOT NULL,
    "value" DECIMAL(18,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TRY',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_value_snapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "monthly_fleet_snapshot" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "active" INTEGER NOT NULL,
    "installing" INTEGER NOT NULL,
    "archived" INTEGER NOT NULL,
    "uncovered" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "monthly_fleet_snapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "report_export_tenant_id_status_created_at_idx" ON "report_export"("tenant_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "report_export_tenant_id_user_id_created_at_idx" ON "report_export"("tenant_id", "user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "report_digest_tenant_id_user_id_period_key_key" ON "report_digest"("tenant_id", "user_id", "period_key");

-- CreateIndex
CREATE UNIQUE INDEX "stock_value_snapshot_tenant_id_month_depot_id_key" ON "stock_value_snapshot"("tenant_id", "month", "depot_id");

-- CreateIndex
CREATE UNIQUE INDEX "monthly_fleet_snapshot_tenant_id_month_key" ON "monthly_fleet_snapshot"("tenant_id", "month");

-- CreateIndex
CREATE INDEX "account_entry_tenant_id_entry_date_idx" ON "account_entry"("tenant_id", "entry_date");

-- CreateIndex
CREATE INDEX "account_entry_tenant_id_elevator_id_entry_date_idx" ON "account_entry"("tenant_id", "elevator_id", "entry_date");

-- CreateIndex
CREATE INDEX "audit_log_tenant_id_action_created_at_idx" ON "audit_log"("tenant_id", "action", "created_at");

-- CreateIndex
CREATE INDEX "maintenance_tenant_id_completed_at_idx" ON "maintenance"("tenant_id", "completed_at");

-- CreateIndex
CREATE INDEX "payment_tenant_id_paid_on_idx" ON "payment"("tenant_id", "paid_on");

-- CreateIndex
CREATE INDEX "quote_tenant_id_sent_at_status_idx" ON "quote"("tenant_id", "sent_at", "status");

-- CreateIndex
CREATE INDEX "quote_tenant_id_decided_at_idx" ON "quote"("tenant_id", "decided_at");



-- Kayıt silinmez; ay başı anlık görüntüleri ve özet kaydı değiştirilmez.
CREATE OR REPLACE FUNCTION report_snapshot_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'REPORT_SNAPSHOT_IMMUTABLE' USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER stock_value_snapshot_immutable BEFORE UPDATE OR DELETE ON "stock_value_snapshot"
  FOR EACH ROW EXECUTE FUNCTION report_snapshot_immutable();
CREATE TRIGGER monthly_fleet_snapshot_immutable BEFORE UPDATE OR DELETE ON "monthly_fleet_snapshot"
  FOR EACH ROW EXECUTE FUNCTION report_snapshot_immutable();
CREATE TRIGGER report_digest_immutable BEFORE UPDATE OR DELETE ON "report_digest"
  FOR EACH ROW EXECUTE FUNCTION report_snapshot_immutable();

-- Satır düzeyi güvenlik (RLS)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['report_export', 'report_digest', 'stock_value_snapshot', 'monthly_fleet_snapshot'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant())', t);
  END LOOP;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON report_export TO artlift_app;
    GRANT SELECT, INSERT ON report_digest, stock_value_snapshot, monthly_fleet_snapshot TO artlift_app;
    REVOKE DELETE ON report_export, report_digest, stock_value_snapshot, monthly_fleet_snapshot FROM artlift_app;
  END IF;
END $$;

-- Var olan firmalar: ofis rolüne rapor menüsü ve Excel'e aktarma; bina yöneticisine portalda aylık bakım özeti.
-- (Yetkili rolü tüm izinleri zaten alır; yönetim paneli, kârlılık, telefon/e-posta sütunları ve indirme geçmişi yalnız yetkilide.)
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, p.permission
      FROM role r CROSS JOIN (VALUES ('report.read'), ('report.export')) AS p(permission)
      WHERE r.tenant_id = t.id AND r.system_key = 'office'
    ON CONFLICT DO NOTHING;
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, 'portal.report_monthly'
      FROM role r
      WHERE r.tenant_id = t.id AND r.system_key = 'building_manager'
    ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
