-- Aşama 14 (18.12.2026): mobil uygulama — cihaz kaydı (mobile_device), işlenemeyen saha kayıtları (field_unprocessed),
-- personel hesap silme talepleri (account_deletion_request), oturum kapanma sebebi (telefona "verini sil" sinyali),
-- web aboneliğinin telefon/bilgisayar ayrımı, uygulama bildirimi kanalı (APP), "önceki konum" işareti,
-- teknisyen kapsamı (ASSIGNED) ve "işlenemeyen saha kayıtları" izni. Ayrıntı: docs/02-mimari.md M.10.
-- AlterEnum
ALTER TYPE "MessageChannel" ADD VALUE 'APP';

-- AlterTable
ALTER TABLE "attendance_event" ADD COLUMN     "location_captured_at" TIMESTAMPTZ(3),
ADD COLUMN     "location_source" TEXT;

-- AlterTable
ALTER TABLE "fault" ADD COLUMN     "location_captured_at" TIMESTAMPTZ(3),
ADD COLUMN     "location_source" TEXT;

-- AlterTable
ALTER TABLE "maintenance" ADD COLUMN     "location_captured_at" TIMESTAMPTZ(3),
ADD COLUMN     "location_source" TEXT;

-- AlterTable
ALTER TABLE "push_subscription" ADD COLUMN     "form_factor" TEXT NOT NULL DEFAULT 'DESKTOP';

-- AlterTable
ALTER TABLE "session" ADD COLUMN     "revoke_reason" TEXT;

-- AlterTable
ALTER TABLE "work_order_entry" ADD COLUMN     "location_captured_at" TIMESTAMPTZ(3),
ADD COLUMN     "location_source" TEXT;

-- CreateTable
CREATE TABLE "mobile_device" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "session_id" UUID,
    "installation_id" UUID NOT NULL,
    "platform" TEXT NOT NULL,
    "app_version" TEXT NOT NULL,
    "os_version" TEXT NOT NULL DEFAULT '',
    "model" TEXT NOT NULL DEFAULT '',
    "push_provider" TEXT NOT NULL DEFAULT 'EXPO',
    "push_token" TEXT,
    "native_token" TEXT,
    "push_status" TEXT NOT NULL DEFAULT 'NOT_ASKED',
    "critical_alerts" BOOLEAN NOT NULL DEFAULT false,
    "dnd_override" BOOLEAN NOT NULL DEFAULT false,
    "pending_count" INTEGER NOT NULL DEFAULT 0,
    "oldest_pending_at" TIMESTAMPTZ(3),
    "last_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(3),
    "revoke_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mobile_device_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "field_unprocessed" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "device_id" UUID,
    "client_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "target_type" TEXT,
    "target_id" UUID,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "file_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "error_status" INTEGER NOT NULL,
    "error_code" TEXT NOT NULL DEFAULT '',
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "resolved_by_id" UUID,
    "resolved_at" TIMESTAMPTZ(3),
    "resolution_note" TEXT NOT NULL DEFAULT '',
    "linked_type" TEXT,
    "linked_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "field_unprocessed_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account_deletion_request" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'APP',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "handled_by_id" UUID,
    "handled_at" TIMESTAMPTZ(3),
    "note" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "account_deletion_request_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "mobile_device_tenant_id_user_id_idx" ON "mobile_device"("tenant_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "mobile_device_tenant_id_installation_id_key" ON "mobile_device"("tenant_id", "installation_id");

-- CreateIndex
CREATE INDEX "field_unprocessed_tenant_id_status_created_at_idx" ON "field_unprocessed"("tenant_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "field_unprocessed_tenant_id_user_id_created_at_idx" ON "field_unprocessed"("tenant_id", "user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "field_unprocessed_tenant_id_client_id_key" ON "field_unprocessed"("tenant_id", "client_id");

-- CreateIndex
CREATE INDEX "account_deletion_request_tenant_id_status_created_at_idx" ON "account_deletion_request"("tenant_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "account_deletion_request_tenant_id_user_id_idx" ON "account_deletion_request"("tenant_id", "user_id");


-- Satır düzeyi güvenlik (RLS)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['mobile_device', 'field_unprocessed', 'account_deletion_request'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant())', t);
  END LOOP;
END $$;

-- Kayıt silinmez (cihaz iptal edilir, işlenemeyen kayıt kapatılır, talep sonuçlandırılır).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON mobile_device, field_unprocessed, account_deletion_request TO artlift_app;
    REVOKE DELETE ON mobile_device, field_unprocessed, account_deletion_request FROM artlift_app;
  END IF;
END $$;

-- Var olan firmalar:
-- 1) Hazır Teknisyen rolünün atamaları ASSIGNED kapsamına geçer (cari/bina/asansör okumaları kişinin işleriyle sınırlanır).
-- 2) Ofis rolüne "işlenemeyen saha kayıtları" izni (Yetkili tüm izinlere zaten sahip).
-- 3) Mevcut web abonelikleri tarayıcı bilgisinden telefon/bilgisayar olarak işaretlenir (uygulamayla aynı kural).
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    UPDATE role_assignment ra SET scope_type = 'ASSIGNED'
      FROM role r
      WHERE ra.role_id = r.id AND ra.tenant_id = t.id AND r.system_key = 'technician' AND ra.scope_type = 'TENANT';
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, 'field.unprocessed'
      FROM role r
      WHERE r.tenant_id = t.id AND r.system_key = 'office'
    ON CONFLICT DO NOTHING;
    UPDATE push_subscription SET form_factor = 'MOBILE'
      WHERE tenant_id = t.id AND user_agent ~* '(mobi|android|iphone|ipad|ipod)';
  END LOOP;
END $$;
