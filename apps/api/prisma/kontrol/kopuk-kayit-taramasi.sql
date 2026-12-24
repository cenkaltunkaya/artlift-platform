-- mimari-13 (24.12.2026 denetimi): para tablolarında var olmayan bir kayda işaret eden satır var mı?
-- Yalnız okur. Kullanım (sunucuda):  docker compose exec -T postgres psql -U artlift -d artlift -f - < kopuk-kayit-taramasi.sql
-- Her satır 0 dönmeli. Hepsi 0 ise en alttaki VALIDATE komutları (yorumdan çıkarılıp) bir kez çalıştırılır; böylece
-- kısıtlar eski satırlar için de "doğrulanmış" olur.
SELECT 'account_allocation.credit_entry_id' AS bag, count(*) AS kopuk FROM account_allocation a WHERE NOT EXISTS (SELECT 1 FROM account_entry e WHERE e.id = a.credit_entry_id)
UNION ALL SELECT 'account_allocation.debit_entry_id', count(*) FROM account_allocation a WHERE NOT EXISTS (SELECT 1 FROM account_entry e WHERE e.id = a.debit_entry_id)
UNION ALL SELECT 'payment.entry_id', count(*) FROM payment p WHERE p.entry_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM account_entry e WHERE e.id = p.entry_id)
UNION ALL SELECT 'payment.reversal_entry_id', count(*) FROM payment p WHERE p.reversal_entry_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM account_entry e WHERE e.id = p.reversal_entry_id)
UNION ALL SELECT 'cash_movement.payment_id', count(*) FROM cash_movement m WHERE m.payment_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM payment p WHERE p.id = m.payment_id)
UNION ALL SELECT 'staff_ledger.cash_movement_id', count(*) FROM staff_ledger s WHERE s.cash_movement_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM cash_movement m WHERE m.id = s.cash_movement_id);

-- Henüz doğrulanmamış kısıtlar:
SELECT conrelid::regclass AS tablo, conname AS kisit FROM pg_constraint WHERE contype = 'f' AND NOT convalidated ORDER BY 1, 2;

-- ALTER TABLE account_allocation VALIDATE CONSTRAINT account_allocation_credit_entry_id_fkey;
-- ALTER TABLE account_allocation VALIDATE CONSTRAINT account_allocation_debit_entry_id_fkey;
-- ALTER TABLE payment VALIDATE CONSTRAINT payment_entry_id_fkey;
-- ALTER TABLE payment VALIDATE CONSTRAINT payment_reversal_entry_id_fkey;
-- ALTER TABLE cash_movement VALIDATE CONSTRAINT cash_movement_payment_id_fkey;
-- ALTER TABLE staff_ledger VALIDATE CONSTRAINT staff_ledger_cash_movement_id_fkey;
