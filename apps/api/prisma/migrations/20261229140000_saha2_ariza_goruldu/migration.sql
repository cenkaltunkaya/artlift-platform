-- 19.12.2026 (Ar-Ge hızlı kazanımlar): teknisyenin arızayı "Gördüm" anı. Ofis arıza ayrıntısında
-- "Teknisyen gördü 14:02 · yola çıktı 14:05" görür. Mevcut kayıtlarda yola çıkış veya üstlenme varsa
-- o an "gördü" sayılır (satır güvenliği nedeniyle firma firma).
ALTER TABLE "fault" ADD COLUMN "seen_at" TIMESTAMPTZ(3);

DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    UPDATE "fault" SET "seen_at" = COALESCE("departed_at", CASE WHEN "assign_method" = 'CLAIM' THEN "assigned_at" END)
    WHERE "tenant_id" = t.id AND "seen_at" IS NULL AND ("departed_at" IS NOT NULL OR "assign_method" = 'CLAIM');
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
