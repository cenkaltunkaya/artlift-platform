-- Denetim 24.12.2026, mimari-13 (kalan): para dışındaki kayıtlar arası bağlar — mesaj, bildirim, hesap ve oturum.
--
-- NOT VALID: kısıt bundan sonraki yazımlarda denetlenir; mevcut satırlar taranmaz. Kilit yalnız an sürer ve (varsa) eski bir
--   kopuk kayıt yayını durdurmaz. Mevcut veri prisma/kontrol/kopuk-kayit-taramasi.sql ile taranır, temizse VALIDATE edilir.
-- DEFERRABLE INITIALLY DEFERRED: denetim işlemin sonunda; aynı işlemde yazım sırası serbest.
-- ON DELETE NO ACTION: silme davranışı değişmez, hiçbir satır kendiliğinden silinmez/boşaltılmaz.
-- Kapsam dışı bırakılanlar ve nedenleri: docs/02-mimari.md (mimari-13).

ALTER TABLE "account_deletion_request"
  ADD CONSTRAINT "account_deletion_request_handled_by_id_fkey" FOREIGN KEY ("handled_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "account_deletion_request_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "announcement"
  ADD CONSTRAINT "announcement_withdrawn_by_id_fkey" FOREIGN KEY ("withdrawn_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "announcement_recipient"
  ADD CONSTRAINT "announcement_recipient_building_id_fkey" FOREIGN KEY ("building_id") REFERENCES "building" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "announcement_recipient_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "app_user"
  ADD CONSTRAINT "app_user_photo_file_id_fkey" FOREIGN KEY ("photo_file_id") REFERENCES "stored_file" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "conversation"
  ADD CONSTRAINT "conversation_resolved_by_id_fkey" FOREIGN KEY ("resolved_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "email_suppression"
  ADD CONSTRAINT "email_suppression_lifted_by_id_fkey" FOREIGN KEY ("lifted_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "invite_code"
  ADD CONSTRAINT "invite_code_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "role" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "message"
  ADD CONSTRAINT "message_building_id_fkey" FOREIGN KEY ("building_id") REFERENCES "building" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "message_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "message_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "message_recipient_user_id_fkey" FOREIGN KEY ("recipient_user_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "message_resend_of_id_fkey" FOREIGN KEY ("resend_of_id") REFERENCES "message" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "message_template"
  ADD CONSTRAINT "message_template_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "mobile_device"
  ADD CONSTRAINT "mobile_device_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "notification"
  ADD CONSTRAINT "notification_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "notification_preference"
  ADD CONSTRAINT "notification_preference_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "push_subscription"
  ADD CONSTRAINT "push_subscription_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "report_digest"
  ADD CONSTRAINT "report_digest_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "report_export"
  ADD CONSTRAINT "report_export_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "saved_view"
  ADD CONSTRAINT "saved_view_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "scoped_search_day"
  ADD CONSTRAINT "scoped_search_day_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "session"
  ADD CONSTRAINT "session_view_as_user_id_fkey" FOREIGN KEY ("view_as_user_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "task"
  ADD CONSTRAINT "task_deleted_by_id_fkey" FOREIGN KEY ("deleted_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "task_file"
  ADD CONSTRAINT "task_file_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "task_file_removed_by_id_fkey" FOREIGN KEY ("removed_by_id") REFERENCES "app_user" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
