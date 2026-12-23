-- Ar-Ge tur 6 kalanları (23.12.2026, Cenk): mahsur arızada "Yolcular kurtarıldı" ve QR okunmuyorsa ofisten izin.

-- 1) Yolcular kurtarıldı: an ve işaretleyen. Tekrar uyarıları kurtarılınca durur.
ALTER TABLE "fault" ADD COLUMN "rescued_at" TIMESTAMPTZ(3);
ALTER TABLE "fault" ADD COLUMN "rescued_by_id" UUID;

-- 2) QR izni: başlatmanın hangi izinle yapıldığı.
ALTER TABLE "fault" ADD COLUMN "qr_permission_id" UUID;
ALTER TABLE "maintenance" ADD COLUMN "qr_permission_id" UUID;

CREATE TABLE "qr_permission_request" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "elevator_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "fault_id" UUID,
    "reason" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "decision_note" TEXT NOT NULL DEFAULT '',
    "used_at" TIMESTAMPTZ(3),
    "used_ref_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "qr_permission_request_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "qr_permission_request_kind_check" CHECK ("kind" IN ('MAINTENANCE', 'FAULT')),
    CONSTRAINT "qr_permission_request_reason_check" CHECK ("reason" IN ('NO_LABEL', 'DAMAGED', 'CAMERA')),
    CONSTRAINT "qr_permission_request_status_check" CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED', 'USED'))
);
CREATE INDEX "qr_permission_request_tenant_id_status_created_at_idx" ON "qr_permission_request"("tenant_id", "status", "created_at");
CREATE INDEX "qr_permission_request_tenant_id_user_id_created_at_idx" ON "qr_permission_request"("tenant_id", "user_id", "created_at");

ALTER TABLE "qr_permission_request" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "qr_permission_request" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "qr_permission_request" USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());

-- Kayıt silinmez (durum değişir).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON "qr_permission_request" TO artlift_app;
    REVOKE DELETE ON "qr_permission_request" FROM artlift_app;
  END IF;
END $$;
