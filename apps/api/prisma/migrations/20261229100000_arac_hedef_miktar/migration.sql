-- Araç donanım listesi: her araçta bulunması gereken miktar (boş = hedef yok).
ALTER TABLE "stock_balance" ADD COLUMN "target_quantity" DECIMAL(18,3);
