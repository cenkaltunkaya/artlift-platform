-- Denetim 24.12.2026, backend-para-08: bir kayda (teklif, arıza, bakım…) bağlı stok hareketi tekil kalır, ancak
-- ters kaydı yapılmış (iptal edilmiş) hareket bu tekilliğe girmez. Böylece depo çıkışı geri alınmış bir yedek parça
-- teklifi yeniden "depodan teslim" edilebilir. Veri değişmez; yalnız indeks koşullu hale gelir.
DROP INDEX "stock_movement_tenant_id_ref_type_ref_id_key";

CREATE UNIQUE INDEX "stock_movement_tenant_id_ref_type_ref_id_active_key" ON "stock_movement"("tenant_id", "ref_type", "ref_id") WHERE "reversed_by_id" IS NULL;

CREATE INDEX "stock_movement_tenant_id_ref_type_ref_id_idx" ON "stock_movement"("tenant_id", "ref_type", "ref_id");
