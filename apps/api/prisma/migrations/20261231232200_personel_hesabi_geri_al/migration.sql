-- Denetim 24.12.2026, backend-para-14: onayı geri alınan harcama / ödemesi geri alınan avans yeniden onaylanıp
-- ödenebilsin diye tekillik yalnız ters kaydı yapılmamış satırlar için geçerlidir (harcama/avans başına tek GEÇERLİ satır).
DROP INDEX "staff_ledger_expense_key";

CREATE UNIQUE INDEX "staff_ledger_expense_key" ON "staff_ledger"("tenant_id", "kind", "ref_id") WHERE "kind" IN ('EXPENSE_OWED', 'ADVANCE') AND "reversed_by_id" IS NULL;
