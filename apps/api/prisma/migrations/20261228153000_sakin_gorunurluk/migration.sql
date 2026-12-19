-- Sakin görünürlüğü (19.12.2026, Cenk): sakin ve görevli, bina ayarı açıksa ve cari tek binalıysa hesap ekstresini görür.
-- 1) Bina ayarı artık varsayılan açık; mevcut binalar da açılır (ofis bina kartından kapatabilir).
-- 2) Görevli ve Sakin şablon rollerine `portal.account` eklenir (ödeme izni `portal.pay` eklenmez).
ALTER TABLE "building" ALTER COLUMN "residents_see_balance" SET DEFAULT true;

DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    UPDATE building SET residents_see_balance = true WHERE tenant_id = t.id AND residents_see_balance = false;
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, 'portal.account'
      FROM role r
      WHERE r.tenant_id = t.id AND r.system_key IN ('resident', 'building_staff')
    ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
