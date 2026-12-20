-- "Sil" düğmesi (20.12.2026): silinen kayıt listelerden, aramalardan, sayılardan ve raporlardan kalkar ama saklanır.
ALTER TABLE "quote" ADD COLUMN "deleted_at" TIMESTAMPTZ(3), ADD COLUMN "deleted_by_id" UUID;
ALTER TABLE "work_order" ADD COLUMN "deleted_at" TIMESTAMPTZ(3), ADD COLUMN "deleted_by_id" UUID;
ALTER TABLE "fault" ADD COLUMN "deleted_at" TIMESTAMPTZ(3), ADD COLUMN "deleted_by_id" UUID;
ALTER TABLE "maintenance" ADD COLUMN "deleted_at" TIMESTAMPTZ(3), ADD COLUMN "deleted_by_id" UUID;
ALTER TABLE "fault_part_request" ADD COLUMN "deleted_at" TIMESTAMPTZ(3), ADD COLUMN "deleted_by_id" UUID;
ALTER TABLE "stock_movement" ADD COLUMN "deleted_at" TIMESTAMPTZ(3), ADD COLUMN "deleted_by_id" UUID;
ALTER TABLE "payment" ADD COLUMN "deleted_at" TIMESTAMPTZ(3), ADD COLUMN "deleted_by_id" UUID;
ALTER TABLE "account_entry" ADD COLUMN "deleted_at" TIMESTAMPTZ(3), ADD COLUMN "deleted_by_id" UUID;
ALTER TABLE "advance" ADD COLUMN "deleted_at" TIMESTAMPTZ(3), ADD COLUMN "deleted_by_id" UUID;
ALTER TABLE "expense" ADD COLUMN "deleted_at" TIMESTAMPTZ(3), ADD COLUMN "deleted_by_id" UUID;
ALTER TABLE "inspection_appointment" ADD COLUMN "deleted_at" TIMESTAMPTZ(3), ADD COLUMN "deleted_by_id" UUID;

-- Silinenler listesi (firma + silinme anı) için kısmi indeksler.
CREATE INDEX "quote_deleted_idx" ON "quote"("tenant_id", "deleted_at") WHERE "deleted_at" IS NOT NULL;
CREATE INDEX "work_order_deleted_idx" ON "work_order"("tenant_id", "deleted_at") WHERE "deleted_at" IS NOT NULL;
CREATE INDEX "fault_deleted_idx" ON "fault"("tenant_id", "deleted_at") WHERE "deleted_at" IS NOT NULL;
CREATE INDEX "maintenance_deleted_idx" ON "maintenance"("tenant_id", "deleted_at") WHERE "deleted_at" IS NOT NULL;
CREATE INDEX "fault_part_request_deleted_idx" ON "fault_part_request"("tenant_id", "deleted_at") WHERE "deleted_at" IS NOT NULL;
CREATE INDEX "stock_movement_deleted_idx" ON "stock_movement"("tenant_id", "deleted_at") WHERE "deleted_at" IS NOT NULL;
CREATE INDEX "payment_deleted_idx" ON "payment"("tenant_id", "deleted_at") WHERE "deleted_at" IS NOT NULL;
CREATE INDEX "account_entry_deleted_idx" ON "account_entry"("tenant_id", "deleted_at") WHERE "deleted_at" IS NOT NULL;
CREATE INDEX "advance_deleted_idx" ON "advance"("tenant_id", "deleted_at") WHERE "deleted_at" IS NOT NULL;
CREATE INDEX "expense_deleted_idx" ON "expense"("tenant_id", "deleted_at") WHERE "deleted_at" IS NOT NULL;
CREATE INDEX "inspection_appointment_deleted_idx" ON "inspection_appointment"("tenant_id", "deleted_at") WHERE "deleted_at" IS NOT NULL;

-- Cari hareketi değiştirilemez; "Sil" yalnızca silinme işaretini (deleted_at, deleted_by_id) yazar.
CREATE OR REPLACE FUNCTION account_entry_immutable() RETURNS trigger AS $$
DECLARE keep text[] := ARRAY['invoice_status', 'invoice_no', 'invoiced_at', 'export_batch_id', 'reversed_by_id', 'deleted_at', 'deleted_by_id'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ACCOUNT_ENTRY_IMMUTABLE' USING ERRCODE = 'check_violation';
  END IF;
  IF (to_jsonb(NEW) - keep) IS DISTINCT FROM (to_jsonb(OLD) - keep) THEN
    RAISE EXCEPTION 'ACCOUNT_ENTRY_IMMUTABLE' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.reversed_by_id IS NOT NULL AND NEW.reversed_by_id IS DISTINCT FROM OLD.reversed_by_id THEN
    RAISE EXCEPTION 'ACCOUNT_ENTRY_IMMUTABLE' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- "Sil": yalnız hiç gönderilmemiş ilk taslak teklif gerçekten silinebilir.
CREATE OR REPLACE FUNCTION quote_delete_draft_only() RETURNS trigger AS $$
BEGIN
  IF OLD.status <> 'DRAFT' OR OLD.revision <> 0 OR OLD.sent_at IS NOT NULL THEN
    RAISE EXCEPTION 'QUOTE_NOT_DELETABLE' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER quote_delete_draft_only BEFORE DELETE ON quote
  FOR EACH ROW EXECUTE FUNCTION quote_delete_draft_only();

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT DELETE ON quote TO artlift_app;
  END IF;
END $$;
