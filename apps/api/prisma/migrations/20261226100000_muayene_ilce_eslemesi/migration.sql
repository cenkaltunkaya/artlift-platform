-- Muayene kuruluşu ilçe eşlemesi (19.12.2026 sahip kararı; docs/01 "Muayene kuruluşu ilçe eşlemesi").
-- Yalnızca Artlift firması için bir kerelik başlangıç: eşleme henüz yoksa iki kuruluş listeye eklenir
-- (mevcutlar korunur, aynı ad iki kez eklenmez) ve üç ilçe eşlenir. Sonrası Ayarlar > Denetim'den yönetilir.
UPDATE tenant t
SET settings = jsonb_set(
  COALESCE(t.settings, '{}'::jsonb),
  '{inspection}',
  COALESCE(t.settings->'inspection', '{}'::jsonb) || jsonb_build_object(
    'bodies',
    b.existing || (
      SELECT COALESCE(jsonb_agg(n ORDER BY ord), '[]'::jsonb)
      FROM unnest(ARRAY['Netaş Belgelendirme', 'RoyalCert Belgelendirme']) WITH ORDINALITY AS x(n, ord)
      WHERE NOT b.existing @> jsonb_build_array(n)
    ),
    'districtBodies',
    jsonb_build_object('Nilüfer', 'Netaş Belgelendirme', 'Mudanya', 'Netaş Belgelendirme', 'Kestel', 'RoyalCert Belgelendirme')
  )
)
FROM (
  SELECT id,
    CASE WHEN jsonb_typeof(settings->'inspection'->'bodies') = 'array' THEN settings->'inspection'->'bodies' ELSE '[]'::jsonb END AS existing
  FROM tenant
) b
WHERE b.id = t.id
  AND t.slug = 'artlift'
  AND NOT (COALESCE(t.settings->'inspection', '{}'::jsonb) ? 'districtBodies');
