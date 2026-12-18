-- Kullanıcı denemesi düzeltmeleri (18.12.2026).
--
-- Teklif kaleminin işçilik maliyeti artık birim başınadır (birim maliyet gibi): kalem maliyeti = miktar × (birim maliyet
-- + birim işçilik maliyeti). Eskiden işçilik maliyeti kalem toplamı sayılıyordu (yetkili-derya F2). Kayıtlı teklifler
-- o gün görülen maliyet/kârla kalsın diye mevcut değerler birime çevrilir (toplam ÷ miktar, 2 haneye yuvarlanır;
-- kuruş farkı olabilir) ve teklifin maliyet toplamı yeniden hesaplanır. Gönderilmiş tekliflerin kalemleri normalde
-- değiştirilemez (quote_line_draft_only); bu tek seferlik veri düzeltmesi için tetikleyici geçici kapatılır. Müşteriye
-- giden tutarlar (fiyat, KDV, toplam) değişmez; yalnızca iç maliyet alanı. Tablolar RLS altında: firma firma çalışır.

ALTER TABLE "quote_line" DISABLE TRIGGER "quote_line_draft_only";

DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);

    UPDATE "quote_line"
    SET "labor_cost" = ROUND("labor_cost" / "quantity", 2)
    WHERE "tenant_id" = t.id AND "labor_cost" IS NOT NULL AND "quantity" > 0 AND "quantity" <> 1;

    UPDATE "quote" q
    SET "cost_total" = c.total
    FROM (
      SELECT "quote_id",
             SUM(ROUND("quantity" * COALESCE("unit_cost", 0), 2) + ROUND("quantity" * COALESCE("labor_cost", 0), 2)) AS total
      FROM "quote_line"
      WHERE "tenant_id" = t.id AND ("unit_cost" IS NOT NULL OR "labor_cost" IS NOT NULL)
      GROUP BY "quote_id"
    ) c
    WHERE q."tenant_id" = t.id AND q."id" = c."quote_id" AND q."cost_total" IS DISTINCT FROM c.total;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;

ALTER TABLE "quote_line" ENABLE TRIGGER "quote_line_draft_only";
