-- Denetim 24.12.2026, guvenlik-23: işlem geçmişi (audit_log) veritabanı düzeyinde "eklenir, değiştirilemez".
-- Uygulama rolü satır SİLEMEZ; kim / ne zaman / hangi işlem / hangi kayıt alanlarını DEĞİŞTİREMEZ.
-- Tek istisna KVKK anonimleştirmesidir (guvenlik-06): işlem, aynı transaction içinde
--   SET LOCAL app.audit_redact = 'on'
-- dedikten sonra yalnız "before", "after" (kişisel veri taşıyabilen içerik) ve "ip" alanlarını değiştirebilir.
-- Tablo sahibi (migration / bakım / geri yükleme bağlantısı) kısıtlanmaz; o zaten tetikleyiciyi kaldırabilir.
CREATE OR REPLACE FUNCTION audit_log_immutable() RETURNS trigger AS $$
DECLARE fixed text[] := ARRAY['id', 'tenant_id', 'user_id', 'action', 'entity_type', 'entity_id', 'created_at'];
DECLARE k text;
BEGIN
  IF current_user = (SELECT tableowner FROM pg_tables WHERE schemaname = TG_TABLE_SCHEMA AND tablename = TG_TABLE_NAME) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'AUDIT_LOG_IMMUTABLE' USING ERRCODE = 'check_violation';
  END IF;
  IF COALESCE(current_setting('app.audit_redact', true), '') <> 'on' THEN
    RAISE EXCEPTION 'AUDIT_LOG_IMMUTABLE' USING ERRCODE = 'check_violation';
  END IF;
  FOREACH k IN ARRAY fixed LOOP
    IF (to_jsonb(NEW) -> k) IS DISTINCT FROM (to_jsonb(OLD) -> k) THEN
      RAISE EXCEPTION 'AUDIT_LOG_IMMUTABLE' USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_log_immutable ON "audit_log";
CREATE TRIGGER audit_log_immutable BEFORE UPDATE OR DELETE ON "audit_log"
  FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();
