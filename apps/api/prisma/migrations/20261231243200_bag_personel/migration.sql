-- Denetim 24.12.2026, mimari-13 (kalan): para dışındaki kayıtlar arası bağlar — personel kayıtları.
--
-- NOT VALID: kısıt bundan sonraki yazımlarda denetlenir; mevcut satırlar taranmaz. Kilit yalnız an sürer ve (varsa) eski bir
--   kopuk kayıt yayını durdurmaz. Mevcut veri prisma/kontrol/kopuk-kayit-taramasi.sql ile taranır, temizse VALIDATE edilir.
-- DEFERRABLE INITIALLY DEFERRED: denetim işlemin sonunda; aynı işlemde yazım sırası serbest.
-- ON DELETE NO ACTION: silme davranışı değişmez, hiçbir satır kendiliğinden silinmez/boşaltılmaz.
-- Kapsam dışı bırakılanlar ve nedenleri: docs/02-mimari.md (mimari-13).

ALTER TABLE "advance"
  ADD CONSTRAINT "advance_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "advance_deleted_by_id_fkey" FOREIGN KEY ("deleted_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "advance_paid_by_id_fkey" FOREIGN KEY ("paid_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "advance_paid_from_account_id_fkey" FOREIGN KEY ("paid_from_account_id") REFERENCES "cash_account" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "advance_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "advance_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "asset"
  ADD CONSTRAINT "asset_depot_id_fkey" FOREIGN KEY ("depot_id") REFERENCES "depot" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "asset_assignment"
  ADD CONSTRAINT "asset_assignment_given_by_id_fkey" FOREIGN KEY ("given_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "asset_assignment_in_signature_file_id_fkey" FOREIGN KEY ("in_signature_file_id") REFERENCES "stored_file" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "asset_assignment_out_signature_file_id_fkey" FOREIGN KEY ("out_signature_file_id") REFERENCES "stored_file" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "asset_assignment_received_by_id_fkey" FOREIGN KEY ("received_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "asset_assignment_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "attendance_event"
  ADD CONSTRAINT "attendance_event_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "attendance_event_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "attendance_event_supersedes_id_fkey" FOREIGN KEY ("supersedes_id") REFERENCES "attendance_event" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "attendance_event_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "expense"
  ADD CONSTRAINT "expense_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "expense_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "expense_deleted_by_id_fkey" FOREIGN KEY ("deleted_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "expense_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "leave_ledger"
  ADD CONSTRAINT "leave_ledger_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "leave_ledger_leave_request_id_fkey" FOREIGN KEY ("leave_request_id") REFERENCES "leave_request" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "leave_ledger_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "leave_request"
  ADD CONSTRAINT "leave_request_cancelled_by_id_fkey" FOREIGN KEY ("cancelled_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "leave_request_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "leave_request_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "leave_request_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "staff_document"
  ADD CONSTRAINT "staff_document_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "staff_document_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "staff_ledger"
  ADD CONSTRAINT "staff_ledger_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "staff_ledger_reversed_by_id_fkey" FOREIGN KEY ("reversed_by_id") REFERENCES "staff_ledger" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "staff_ledger_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "staff_profile"
  ADD CONSTRAINT "staff_profile_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "timesheet_month"
  ADD CONSTRAINT "timesheet_month_locked_by_id_fkey" FOREIGN KEY ("locked_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "timesheet_month_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
