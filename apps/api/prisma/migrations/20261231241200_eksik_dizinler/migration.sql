-- Denetim 24.12.2026, mimari-12: sık süzülen ama dizini olmayan sütunlar.
-- Yalnız dizin ekler; veri ve davranış değişmez.
CREATE INDEX "elevator_tenant_id_maintenance_technician_id_idx" ON "elevator" ("tenant_id", "maintenance_technician_id");
CREATE INDEX "elevator_tenant_id_fault_technician_id_idx" ON "elevator" ("tenant_id", "fault_technician_id");
CREATE INDEX "stock_movement_tenant_id_source_depot_id_idx" ON "stock_movement" ("tenant_id", "source_depot_id");
CREATE INDEX "stock_movement_tenant_id_target_depot_id_idx" ON "stock_movement" ("tenant_id", "target_depot_id");
CREATE INDEX "work_order_tenant_id_customer_id_idx" ON "work_order" ("tenant_id", "customer_id");
CREATE INDEX "quote_tenant_id_fault_id_idx" ON "quote" ("tenant_id", "fault_id");
CREATE INDEX "payment_tenant_id_cash_account_id_idx" ON "payment" ("tenant_id", "cash_account_id");
CREATE INDEX "call_note_tenant_id_building_id_idx" ON "call_note" ("tenant_id", "building_id");
CREATE INDEX "conversation_tenant_id_building_id_idx" ON "conversation" ("tenant_id", "building_id");
CREATE INDEX "conversation_tenant_id_technician_id_idx" ON "conversation" ("tenant_id", "technician_id");
CREATE INDEX "conversation_tenant_id_assignee_id_idx" ON "conversation" ("tenant_id", "assignee_id");

-- "İçinde geçen" aramalar (search LIKE '%kelime%') için üçlü harf (pg_trgm) dizinleri.
-- Hataya dayanıklı: eklenti kurulamıyorsa (yetki yok / sunucuda paket yok) bu blok atlanır, yayın DURMAZ;
-- aramalar eskisi gibi (dizinsiz) çalışmaya devam eder. Prisma şemasında tanımlı değildir (elle yönetilen dizin).
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
  CREATE INDEX IF NOT EXISTS "customer_search_trgm_idx" ON "customer" USING gin ("search" gin_trgm_ops);
  CREATE INDEX IF NOT EXISTS "building_search_trgm_idx" ON "building" USING gin ("search" gin_trgm_ops);
  CREATE INDEX IF NOT EXISTS "elevator_search_trgm_idx" ON "elevator" USING gin ("search" gin_trgm_ops);
  CREATE INDEX IF NOT EXISTS "material_search_trgm_idx" ON "material" USING gin ("search" gin_trgm_ops);
  CREATE INDEX IF NOT EXISTS "contact_search_trgm_idx" ON "contact" USING gin ("search" gin_trgm_ops);
  CREATE INDEX IF NOT EXISTS "call_note_search_trgm_idx" ON "call_note" USING gin ("search" gin_trgm_ops);
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_trgm dizinleri kurulamadı (%); aramalar dizinsiz sürer.', SQLERRM;
END $$;
