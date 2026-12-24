-- Denetim 24.12.2026, backend-para-22: program yalnız TL ile çalışır (docs/01: "para birimi TL"). Teklif, teklif kalemi,
-- tahsilat ve sözleşme fiyatındaki para birimi alanına hiçbir ekrandan değer girilmez; raporların bir kısmı "yalnız TL"
-- diye süzer, bir kısmı süzmez. İleride biri bu alana güvenip dövizli kayıt açarsa toplamlar karışmasın diye kural tek
-- yerde, veritabanında sabitlenir. NOT VALID: yalnız yeni/değişen satırlar denetlenir (kurulum eski veriye takılmaz).
-- Döviz gündeme gelirse bu kısıtlar ayrı bir işle (kur, rapor ayrımı) birlikte kaldırılır.
ALTER TABLE "quote" ADD CONSTRAINT "quote_currency_try" CHECK ("currency" = 'TRY') NOT VALID;
ALTER TABLE "quote_line" ADD CONSTRAINT "quote_line_currency_try" CHECK ("currency" = 'TRY') NOT VALID;
ALTER TABLE "payment" ADD CONSTRAINT "payment_currency_try" CHECK ("currency" = 'TRY') NOT VALID;
ALTER TABLE "contract_price" ADD CONSTRAINT "contract_price_currency_try" CHECK ("currency" = 'TRY') NOT VALID;
