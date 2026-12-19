-- Liftdesk'ten toplu sözleşme üretimi ayrı izin (19.12.2026, Cenk): `contract.import`.
-- Hazır ofis rolüne eklenir (yetkili zaten tüm izinlere sahip); firma sahibi Roller ekranından değiştirebilir.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, 'contract.import'
      FROM role r
      WHERE r.tenant_id = t.id AND r.system_key = 'office'
    ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
