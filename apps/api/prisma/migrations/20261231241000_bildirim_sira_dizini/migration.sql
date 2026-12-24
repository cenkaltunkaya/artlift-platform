-- Denetim 24.12.2026, mimari-11: zil her 30 saniyede kişinin son bildirimlerini id sırasıyla ister; eski dizin
-- (tenant_id, user_id, read_at) bu sıralamayı karşılamıyordu (kişinin bütün bildirimleri sıralanıyordu).
CREATE INDEX IF NOT EXISTS "notification_tenant_id_user_id_id_idx" ON "notification" ("tenant_id", "user_id", "id" DESC);

-- Okunmuş eski bildirimlerin temizliği (firma ayarı retentionNotificationMonths; varsayılan 0 = kapalı) için silme izni.
-- Firma yalıtımı (RLS tenant_isolation) silmede de geçerlidir.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT DELETE ON notification TO artlift_app;
  END IF;
END $$;
