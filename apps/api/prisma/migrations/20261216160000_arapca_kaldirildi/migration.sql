-- Arapça dil desteği kaldırıldı (docs/01 "Diller: Türkçe ve İngilizce", docs/02 §9).
-- Arapça seçmiş kullanıcılar ve firmalar Türkçeye geçirilir; bundan sonra yalnızca tr/en kabul edilir.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    UPDATE app_user SET locale = 'tr' WHERE tenant_id = t.id AND locale NOT IN ('tr', 'en');
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;

UPDATE tenant SET settings = jsonb_set(settings, '{defaultLocale}', '"tr"')
  WHERE settings ? 'defaultLocale' AND settings->>'defaultLocale' NOT IN ('tr', 'en');

ALTER TABLE app_user ADD CONSTRAINT app_user_locale_check CHECK (locale IN ('tr', 'en'));
