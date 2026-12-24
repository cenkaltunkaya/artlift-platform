-- Denetim 24.12.2026, mimari-13 (kalan): para dışındaki kayıtlar arası bağlar — cari, tahsilat, stok ve evrak.
--
-- NOT VALID: kısıt bundan sonraki yazımlarda denetlenir; mevcut satırlar taranmaz. Kilit yalnız an sürer ve (varsa) eski bir
--   kopuk kayıt yayını durdurmaz. Mevcut veri prisma/kontrol/kopuk-kayit-taramasi.sql ile taranır, temizse VALIDATE edilir.
-- DEFERRABLE INITIALLY DEFERRED: denetim işlemin sonunda; aynı işlemde yazım sırası serbest.
-- ON DELETE NO ACTION: silme davranışı değişmez, hiçbir satır kendiliğinden silinmez/boşaltılmaz.
-- Kapsam dışı bırakılanlar ve nedenleri: docs/02-mimari.md (mimari-13).

ALTER TABLE "account_entry"
  ADD CONSTRAINT "account_entry_building_id_fkey" FOREIGN KEY ("building_id") REFERENCES "building" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "account_entry_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "account_entry_deleted_by_id_fkey" FOREIGN KEY ("deleted_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "account_entry_elevator_id_fkey" FOREIGN KEY ("elevator_id") REFERENCES "elevator" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "account_entry_export_batch_id_fkey" FOREIGN KEY ("export_batch_id") REFERENCES "export_batch" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "account_entry_reversal_of_id_fkey" FOREIGN KEY ("reversal_of_id") REFERENCES "account_entry" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "account_entry_reversed_by_id_fkey" FOREIGN KEY ("reversed_by_id") REFERENCES "account_entry" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "account_entry_work_order_id_fkey" FOREIGN KEY ("work_order_id") REFERENCES "work_order" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "account_reminder"
  ADD CONSTRAINT "account_reminder_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "account_reminder_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "cash_account"
  ADD CONSTRAINT "cash_account_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "cash_movement"
  ADD CONSTRAINT "cash_movement_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "company_document"
  ADD CONSTRAINT "company_document_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "company_document_deleted_by_id_fkey" FOREIGN KEY ("deleted_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "export_batch"
  ADD CONSTRAINT "export_batch_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "export_batch_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "stored_file" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "export_batch_reverted_by_id_fkey" FOREIGN KEY ("reverted_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "online_payment"
  ADD CONSTRAINT "online_payment_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payment" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "online_payment_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "opening_import"
  ADD CONSTRAINT "opening_import_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "opening_import_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "stored_file" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "payment"
  ADD CONSTRAINT "payment_collected_by_id_fkey" FOREIGN KEY ("collected_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "payment_deleted_by_id_fkey" FOREIGN KEY ("deleted_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "payment_export_batch_id_fkey" FOREIGN KEY ("export_batch_id") REFERENCES "export_batch" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "payment_fault_id_fkey" FOREIGN KEY ("fault_id") REFERENCES "fault" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "payment_handed_over_by_id_fkey" FOREIGN KEY ("handed_over_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "payment_handover_account_id_fkey" FOREIGN KEY ("handover_account_id") REFERENCES "cash_account" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "payment_maintenance_id_fkey" FOREIGN KEY ("maintenance_id") REFERENCES "maintenance" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "payment_online_payment_id_fkey" FOREIGN KEY ("online_payment_id") REFERENCES "online_payment" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "payment_reversal_export_batch_id_fkey" FOREIGN KEY ("reversal_export_batch_id") REFERENCES "export_batch" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "payment_reversed_by_id_fkey" FOREIGN KEY ("reversed_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "stock_movement"
  ADD CONSTRAINT "stock_movement_deleted_by_id_fkey" FOREIGN KEY ("deleted_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "stock_movement_reversal_of_id_fkey" FOREIGN KEY ("reversal_of_id") REFERENCES "stock_movement" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "stock_movement_reversed_by_id_fkey" FOREIGN KEY ("reversed_by_id") REFERENCES "stock_movement" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "stock_value_snapshot"
  ADD CONSTRAINT "stock_value_snapshot_depot_id_fkey" FOREIGN KEY ("depot_id") REFERENCES "depot" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
