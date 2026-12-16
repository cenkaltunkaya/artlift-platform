-- CreateEnum
CREATE TYPE "MessageChannel" AS ENUM ('PUSH', 'SMS', 'EMAIL', 'WHATSAPP');

-- CreateEnum
CREATE TYPE "MessageStatus" AS ENUM ('QUEUED', 'SENDING', 'SENT', 'DELIVERED', 'UNDELIVERED', 'SKIPPED', 'FAILED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "VerificationPurpose" ADD VALUE 'PASSWORD_RESET_EMAIL';

-- AlterTable
ALTER TABLE "building" ADD COLUMN     "manager_email" TEXT;

-- AlterTable
ALTER TABLE "fault" ADD COLUMN     "unclaimed_sms_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "notification" ADD COLUMN     "urgent" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "message" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "channel" "MessageChannel" NOT NULL,
    "kind" TEXT NOT NULL,
    "urgent" BOOLEAN NOT NULL DEFAULT false,
    "audience" TEXT NOT NULL DEFAULT 'CUSTOMER',
    "recipient_user_id" UUID,
    "customer_id" UUID,
    "building_id" UUID,
    "recipient" TEXT NOT NULL DEFAULT '',
    "locale" TEXT NOT NULL DEFAULT 'tr',
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "data" JSONB NOT NULL DEFAULT '{}',
    "attachments" JSONB NOT NULL DEFAULT '[]',
    "ref_type" TEXT,
    "ref_id" UUID,
    "dedupe_key" TEXT,
    "not_before" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "hold_reason" TEXT,
    "expires_at" TIMESTAMPTZ(3),
    "status" "MessageStatus" NOT NULL DEFAULT 'QUEUED',
    "skip_reason" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "provider" TEXT,
    "provider_message_id" TEXT,
    "error" TEXT,
    "segments" INTEGER NOT NULL DEFAULT 0,
    "resend_of_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ(3),
    "delivered_at" TIMESTAMPTZ(3),

    CONSTRAINT "message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "push_subscription" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "platform" TEXT NOT NULL DEFAULT 'WEB',
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "user_agent" TEXT NOT NULL DEFAULT '',
    "last_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(3),
    "revoke_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "push_subscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_preference" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "category" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_preference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "message_template" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_by_id" UUID,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "message_template_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_suppression" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "detail" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lifted_at" TIMESTAMPTZ(3),
    "lifted_by_id" UUID,

    CONSTRAINT "email_suppression_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "message_status_next_attempt_at_idx" ON "message"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "message_tenant_id_created_at_idx" ON "message"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "message_tenant_id_ref_type_ref_id_idx" ON "message"("tenant_id", "ref_type", "ref_id");

-- CreateIndex
CREATE INDEX "message_tenant_id_customer_id_created_at_idx" ON "message"("tenant_id", "customer_id", "created_at");

-- CreateIndex
CREATE INDEX "message_tenant_id_channel_created_at_idx" ON "message"("tenant_id", "channel", "created_at");

-- CreateIndex
CREATE INDEX "message_provider_message_id_idx" ON "message"("provider_message_id");

-- CreateIndex
CREATE UNIQUE INDEX "message_tenant_id_dedupe_key_key" ON "message"("tenant_id", "dedupe_key");

-- CreateIndex
CREATE INDEX "push_subscription_tenant_id_user_id_idx" ON "push_subscription"("tenant_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "push_subscription_tenant_id_endpoint_key" ON "push_subscription"("tenant_id", "endpoint");

-- CreateIndex
CREATE UNIQUE INDEX "notification_preference_tenant_id_user_id_category_channel_key" ON "notification_preference"("tenant_id", "user_id", "category", "channel");

-- CreateIndex
CREATE INDEX "message_template_tenant_id_kind_channel_locale_idx" ON "message_template"("tenant_id", "kind", "channel", "locale");

-- CreateIndex
CREATE INDEX "email_suppression_tenant_id_email_idx" ON "email_suppression"("tenant_id", "email");


-- Etkin şablon (kind, kanal, dil) başına tek; "Varsayılana dön" arşivler.
CREATE UNIQUE INDEX "message_template_active_key" ON "message_template"("tenant_id", "kind", "channel", "locale") WHERE "archived_at" IS NULL;
-- Etkin engel (adres başına tek); kaldırılan engel geçmişte kalır.
CREATE UNIQUE INDEX "email_suppression_active_key" ON "email_suppression"("tenant_id", lower("email")) WHERE "lifted_at" IS NULL;
-- Mesai içi mahsur arıza taraması: üstlenilmemiş, uyarısı yazılmamış mahsur arızalar.
CREATE INDEX "fault_trapped_unclaimed_idx" ON "fault"("tenant_id", "created_at") WHERE "trapped" AND "status" = 'OPEN' AND "unclaimed_sms_at" IS NULL;

-- Satır düzeyi güvenlik (RLS)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['message', 'push_subscription', 'notification_preference', 'message_template', 'email_suppression'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant())', t);
  END LOOP;
END $$;

-- Kayıtlar silinmez (abonelik iptali, şablon arşivi, engel kaldırma birer alan güncellemesidir).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON message, push_subscription, notification_preference, message_template, email_suppression TO artlift_app;
    REVOKE DELETE ON message, push_subscription, notification_preference, message_template, email_suppression FROM artlift_app;
  END IF;
END $$;

-- Var olan firmalar: Ofis rolüne mesaj geçmişi ve yeniden gönderme izinleri (yetkili zaten tüm izinlere sahip).
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, p.permission
      FROM role r CROSS JOIN (VALUES ('message.read'), ('message.resend')) AS p(permission)
      WHERE r.tenant_id = t.id AND r.system_key = 'office'
    ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
