-- Denetim 24.12.2026, mimari-13 (kalan): para dışındaki kayıtlar arası bağlar — saha ve iş kayıtları.
--
-- NOT VALID: kısıt bundan sonraki yazımlarda denetlenir; mevcut satırlar taranmaz. Kilit yalnız an sürer ve (varsa) eski bir
--   kopuk kayıt yayını durdurmaz. Mevcut veri prisma/kontrol/kopuk-kayit-taramasi.sql ile taranır, temizse VALIDATE edilir.
-- DEFERRABLE INITIALLY DEFERRED: denetim işlemin sonunda; aynı işlemde yazım sırası serbest.
-- ON DELETE NO ACTION: silme davranışı değişmez, hiçbir satır kendiliğinden silinmez/boşaltılmaz.
-- Kapsam dışı bırakılanlar ve nedenleri: docs/02-mimari.md (mimari-13).

ALTER TABLE "contract"
  ADD CONSTRAINT "contract_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "contract_quote_id_fkey" FOREIGN KEY ("quote_id") REFERENCES "quote" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "contract_price"
  ADD CONSTRAINT "contract_price_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "contract_price_quote_id_fkey" FOREIGN KEY ("quote_id") REFERENCES "quote" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "elevator"
  ADD CONSTRAINT "elevator_last_revision_work_order_id_fkey" FOREIGN KEY ("last_revision_work_order_id") REFERENCES "work_order" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "fault"
  ADD CONSTRAINT "fault_deleted_by_id_fkey" FOREIGN KEY ("deleted_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "fault_qr_permission_id_fkey" FOREIGN KEY ("qr_permission_id") REFERENCES "qr_permission_request" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "fault_rescued_by_id_fkey" FOREIGN KEY ("rescued_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "fault_signature_file_id_fkey" FOREIGN KEY ("signature_file_id") REFERENCES "stored_file" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "fault_part_request"
  ADD CONSTRAINT "fault_part_request_deleted_by_id_fkey" FOREIGN KEY ("deleted_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "field_charge"
  ADD CONSTRAINT "field_charge_account_entry_id_fkey" FOREIGN KEY ("account_entry_id") REFERENCES "account_entry" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "field_charge_building_id_fkey" FOREIGN KEY ("building_id") REFERENCES "building" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "field_charge_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "field_charge_elevator_id_fkey" FOREIGN KEY ("elevator_id") REFERENCES "elevator" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "field_charge_technician_id_fkey" FOREIGN KEY ("technician_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "field_unprocessed"
  ADD CONSTRAINT "field_unprocessed_resolved_by_id_fkey" FOREIGN KEY ("resolved_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "field_unprocessed_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "inspection"
  ADD CONSTRAINT "inspection_accompanied_by_id_fkey" FOREIGN KEY ("accompanied_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "inspection_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "inspection_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "inspection_appointment"
  ADD CONSTRAINT "inspection_appointment_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "inspection_appointment_deleted_by_id_fkey" FOREIGN KEY ("deleted_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "inspection_appointment_technician_id_fkey" FOREIGN KEY ("technician_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "inspection_defect"
  ADD CONSTRAINT "inspection_defect_photo_file_id_fkey" FOREIGN KEY ("photo_file_id") REFERENCES "stored_file" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "inspection_file"
  ADD CONSTRAINT "inspection_file_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "inspection_file_defect_id_fkey" FOREIGN KEY ("defect_id") REFERENCES "inspection_defect" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "inspection_file_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "stored_file" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "inspection_reminder"
  ADD CONSTRAINT "inspection_reminder_elevator_id_fkey" FOREIGN KEY ("elevator_id") REFERENCES "elevator" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "maintenance"
  ADD CONSTRAINT "maintenance_deleted_by_id_fkey" FOREIGN KEY ("deleted_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "maintenance_qr_permission_id_fkey" FOREIGN KEY ("qr_permission_id") REFERENCES "qr_permission_request" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "maintenance_red_label_decided_by_id_fkey" FOREIGN KEY ("red_label_decided_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "maintenance_signature_file_id_fkey" FOREIGN KEY ("signature_file_id") REFERENCES "stored_file" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "qr_permission_request"
  ADD CONSTRAINT "qr_permission_request_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "qr_permission_request_elevator_id_fkey" FOREIGN KEY ("elevator_id") REFERENCES "elevator" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "qr_permission_request_fault_id_fkey" FOREIGN KEY ("fault_id") REFERENCES "fault" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "qr_permission_request_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "quote"
  ADD CONSTRAINT "quote_decision_file_id_fkey" FOREIGN KEY ("decision_file_id") REFERENCES "stored_file" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "quote_deleted_by_id_fkey" FOREIGN KEY ("deleted_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "quote_sent_by_id_fkey" FOREIGN KEY ("sent_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "rescue_training"
  ADD CONSTRAINT "rescue_training_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "rescue_training_deleted_by_id_fkey" FOREIGN KEY ("deleted_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "rescue_training_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "task" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "work_order"
  ADD CONSTRAINT "work_order_ack_by_id_fkey" FOREIGN KEY ("ack_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "work_order_completed_by_id_fkey" FOREIGN KEY ("completed_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "work_order_created_elevator_id_fkey" FOREIGN KEY ("created_elevator_id") REFERENCES "elevator" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "work_order_deleted_by_id_fkey" FOREIGN KEY ("deleted_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "work_order_delivered_by_id_fkey" FOREIGN KEY ("delivered_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "work_order_maintenance_quote_id_fkey" FOREIGN KEY ("maintenance_quote_id") REFERENCES "quote" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "work_order_signature_file_id_fkey" FOREIGN KEY ("signature_file_id") REFERENCES "stored_file" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "work_order_customer_task"
  ADD CONSTRAINT "work_order_customer_task_done_by_id_fkey" FOREIGN KEY ("done_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "work_order_entry"
  ADD CONSTRAINT "work_order_entry_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "work_order_step" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "work_order_inspection"
  ADD CONSTRAINT "work_order_inspection_elevator_id_fkey" FOREIGN KEY ("elevator_id") REFERENCES "elevator" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "work_order_inspection_override_by_id_fkey" FOREIGN KEY ("override_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "work_order_inspection_started_by_id_fkey" FOREIGN KEY ("started_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "work_order_step"
  ADD CONSTRAINT "work_order_step_elevator_id_fkey" FOREIGN KEY ("elevator_id") REFERENCES "elevator" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
