-- 24.12.2026 denetim (urun-15): hazır "Depo / Satın alma" rolü iş emirlerini görür ve yalnız malzeme sevk/iade eder.
-- Var olan firmalardaki hazır role iki izin eklenir (yalnız ekleme; hiçbir izin kaldırılmaz). Tekrar çalıştırmak güvenli.
INSERT INTO role_permission (tenant_id, role_id, permission)
SELECT r.tenant_id, r.id, p.permission
FROM role r
CROSS JOIN (VALUES ('workorder.read'), ('workorder.dispatch')) AS p(permission)
WHERE r.system_key = 'warehouse'
  AND NOT EXISTS (SELECT 1 FROM role_permission rp WHERE rp.role_id = r.id AND rp.permission = p.permission);
