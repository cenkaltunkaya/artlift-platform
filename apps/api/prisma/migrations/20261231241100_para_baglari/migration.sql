-- Denetim 24.12.2026, mimari-13: para tablolarındaki kayıtlar arası bağlar artık veritabanınca da korunur.
--
-- NOT VALID: kısıt bundan sonraki her yazımda denetlenir, ama mevcut satırlar bu migration sırasında taranmaz;
--   böylece canlıda (varsa) eski bir kopuk kayıt yayını durdurmaz. Mevcut veri ayrıca taranır ve temizse
--   `ALTER TABLE ... VALIDATE CONSTRAINT ...` ile doğrulanır (prisma/kontrol/kopuk-kayit-taramasi.sql).
-- DEFERRABLE INITIALLY DEFERRED: denetim işlemin sonunda yapılır; aynı işlemde tahsilat ↔ cari hareketi hangi sırayla
--   yazılırsa yazılsın çalışır.
-- ON DELETE RESTRICT: bu tablolar zaten değiştirilemez/silinemez (tetikleyici); kısıt ikinci emniyettir.
ALTER TABLE "account_allocation"
  ADD CONSTRAINT "account_allocation_credit_entry_id_fkey" FOREIGN KEY ("credit_entry_id") REFERENCES "account_entry" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "account_allocation_debit_entry_id_fkey" FOREIGN KEY ("debit_entry_id") REFERENCES "account_entry" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "payment"
  ADD CONSTRAINT "payment_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "account_entry" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED NOT VALID,
  ADD CONSTRAINT "payment_reversal_entry_id_fkey" FOREIGN KEY ("reversal_entry_id") REFERENCES "account_entry" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "cash_movement"
  ADD CONSTRAINT "cash_movement_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payment" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE "staff_ledger"
  ADD CONSTRAINT "staff_ledger_cash_movement_id_fkey" FOREIGN KEY ("cash_movement_id") REFERENCES "cash_movement" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED NOT VALID;
