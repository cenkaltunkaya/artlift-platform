-- 22.12.2026 (Cenk): müşteri mesajları (konuşma + mesaj). İç not (internal) müşteriye dönmez; kayıt silinmez.
CREATE TABLE "conversation" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "technician_id" UUID,
    "customer_id" UUID NOT NULL,
    "building_id" UUID,
    "created_by_id" UUID NOT NULL,
    "assignee_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "resolved_at" TIMESTAMPTZ(3),
    "resolved_by_id" UUID,
    "last_message_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_customer_message_at" TIMESTAMPTZ(3),
    "last_staff_message_at" TIMESTAMPTZ(3),
    "customer_read_at" TIMESTAMPTZ(3),
    "staff_read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT "conversation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "conversation_tenant_id_number_key" ON "conversation"("tenant_id", "number");
CREATE INDEX "conversation_tenant_id_status_last_message_at_idx" ON "conversation"("tenant_id", "status", "last_message_at");
CREATE INDEX "conversation_tenant_id_customer_id_idx" ON "conversation"("tenant_id", "customer_id");
CREATE INDEX "conversation_tenant_id_created_by_id_idx" ON "conversation"("tenant_id", "created_by_id");
ALTER TABLE "conversation" ADD CONSTRAINT "conversation_technician_id_fkey" FOREIGN KEY ("technician_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "conversation" ADD CONSTRAINT "conversation_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "conversation" ADD CONSTRAINT "conversation_building_id_fkey" FOREIGN KEY ("building_id") REFERENCES "building"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "conversation" ADD CONSTRAINT "conversation_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "conversation" ADD CONSTRAINT "conversation_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "conversation_message" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "side" TEXT NOT NULL,
    "internal" BOOLEAN NOT NULL DEFAULT false,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "conversation_message_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "conversation_message_tenant_id_conversation_id_created_at_idx" ON "conversation_message"("tenant_id", "conversation_id", "created_at");
ALTER TABLE "conversation_message" ADD CONSTRAINT "conversation_message_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "conversation_message" ADD CONSTRAINT "conversation_message_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "conversation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "conversation" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "conversation" USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());
ALTER TABLE "conversation_message" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "conversation_message" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "conversation_message" USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON conversation, conversation_message TO artlift_app;
    REVOKE DELETE ON conversation, conversation_message FROM artlift_app;
  END IF;
END $$;

-- Hazır rollere izinler: ofis (gör, yanıtla, ata), teknisyen (yanıtla; yalnız kendi konuşmaları),
-- müşteri rolleri (bina yöneticisi, görevli, sakin: Mesajlar'dan yazma).
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, p.perm
      FROM role r
      JOIN (VALUES ('office', 'conversation.read'), ('office', 'conversation.reply'), ('office', 'conversation.manage'),
                   ('technician', 'conversation.reply'),
                   ('building_manager', 'portal.message'), ('building_staff', 'portal.message'), ('resident', 'portal.message')) AS p(role_key, perm)
        ON p.role_key = r.system_key
      WHERE r.tenant_id = t.id
    ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
