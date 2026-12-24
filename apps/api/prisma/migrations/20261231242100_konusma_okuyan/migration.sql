-- Denetim 24.12.2026 (backend-saha-17): konuşmayı kimin okuduğu kişi kişi tutulur.
CREATE TABLE "conversation_read" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "read_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "conversation_read_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "conversation_read_tenant_id_conversation_id_user_id_key" ON "conversation_read"("tenant_id", "conversation_id", "user_id");
CREATE INDEX "conversation_read_tenant_id_user_id_idx" ON "conversation_read"("tenant_id", "user_id");
ALTER TABLE "conversation_read" ADD CONSTRAINT "conversation_read_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "conversation_read" ADD CONSTRAINT "conversation_read_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "conversation_read" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "conversation_read" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "conversation_read" USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON conversation_read TO artlift_app;
    REVOKE DELETE ON conversation_read FROM artlift_app;
  END IF;
END $$;
