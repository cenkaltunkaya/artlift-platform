-- Yenileme teklifi tarihi (24.12.2026 denetim, backend-para-03; docs/01 "Yenileme"): sözleşme kendiliğinden
-- uzadığında içinde bulunulan dönemin başı saklanır. Uzamadan sonra açılan yenileme (zam) teklifi bir yıl
-- sonraya değil bu dönem başına tarihlenir. Yenileme teklifi işlenince alan boşalır.
ALTER TABLE "contract" ADD COLUMN "auto_renewed_from" DATE;

-- Geriye dönük: son işlemi kendiliğinden uzama olan aktif sözleşmeler (işlem geçmişindeki bitiş = bugünkü bitiş).
-- Tablolar RLS altında: firma firma çalışır.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);

    UPDATE "contract" c
    SET "auto_renewed_from" = (c."end_date" + 1 - INTERVAL '1 year')::date
    WHERE c."tenant_id" = t.id
      AND c."status" = 'ACTIVE'
      AND EXISTS (
        SELECT 1 FROM "audit_log" a
        WHERE a."tenant_id" = t.id
          AND a."entity_type" = 'contract'
          AND a."entity_id" = c."id"::text
          AND a."action" = 'contract.auto_renew'
          AND a."after"->>'endDate' = to_char(c."end_date", 'YYYY-MM-DD')
      );
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
