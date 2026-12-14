-- Aşama 5: müşteri portalı izinleri var olan firmaların hazır rollerine eklenir.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, 'portal.manage' FROM role r WHERE r.tenant_id = t.id AND r.system_key = 'office'
    ON CONFLICT DO NOTHING;
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, p.permission
      FROM role r CROSS JOIN (VALUES ('portal.read'), ('portal.report')) AS p(permission)
      WHERE r.tenant_id = t.id AND r.system_key IN ('building_manager', 'building_staff', 'resident')
    ON CONFLICT DO NOTHING;
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, 'portal.approve' FROM role r WHERE r.tenant_id = t.id AND r.system_key = 'building_manager'
    ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;

-- Davet kodu firmada büyük/küçük harf duyarsız tekil; aynı kişinin aynı kapsama ikinci kez bağlanması engellenir.
CREATE UNIQUE INDEX IF NOT EXISTS "invite_code_tenant_code_upper" ON "invite_code"("tenant_id", upper("code"));
