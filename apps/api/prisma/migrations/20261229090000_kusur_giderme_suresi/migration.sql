-- Ar-Ge mevzuat turu (19.12.2026): kusur giderme süresi renge göre ayrı (sarı 120, kırmızı 60 gün; Periyodik Kontrol
-- Yön. md. 11), kusurlu etiket listede en üstte, asansör kartında kusur giderme son tarihi.

-- 1) Firma ayarı: tek `fixDeadlineDays` → `yellowFixDays` + `redFixDays`.
-- Kayıtlı değer sarıya taşınır; eski varsayılan 60 kayıtlıysa (ayar kartı her kayıtta tüm alanları yazar, yani
-- bilinçli seçim olduğu ayırt edilemez) sarı yasal süre olan 120 olur. Kırmızı 60 başlar.
UPDATE tenant
   SET settings = jsonb_set(
         settings::jsonb,
         '{inspection}',
         ((settings::jsonb -> 'inspection') - 'fixDeadlineDays')
           || jsonb_build_object(
                'yellowFixDays',
                CASE WHEN (settings::jsonb #>> '{inspection,fixDeadlineDays}') ~ '^[0-9]+$'
                      AND (settings::jsonb #>> '{inspection,fixDeadlineDays}')::int NOT IN (60)
                      AND (settings::jsonb #>> '{inspection,fixDeadlineDays}')::int BETWEEN 1 AND 365
                     THEN (settings::jsonb #>> '{inspection,fixDeadlineDays}')::int
                     ELSE 120 END,
                'redFixDays', 60))
 WHERE jsonb_typeof(settings::jsonb -> 'inspection') = 'object'
   AND (settings::jsonb -> 'inspection') ? 'fixDeadlineDays';

-- 2) Asansör kartı önbelleği: en son onaylı kaydın kusur giderme son tarihi (yalnız sarı/kırmızıda).
ALTER TABLE "elevator" ADD COLUMN "label_fix_deadline" DATE;
-- Etiket listesinin varsayılan sırası: kırmızı 0, sarı 1, diğerleri 2 (uygulama yazmaz).
ALTER TABLE "elevator" ADD COLUMN "label_rank" SMALLINT GENERATED ALWAYS AS (
  CASE "label_color" WHEN 'RED' THEN 0 WHEN 'YELLOW' THEN 1 ELSE 2 END
) STORED;
CREATE INDEX "elevator_tenant_id_label_rank_idx" ON "elevator" ("tenant_id", "label_rank", "label_fix_deadline", "label_valid_until");

CREATE OR REPLACE FUNCTION inspection_refresh_label(p_elevator uuid) RETURNS void AS $$
DECLARE r record;
  fix date;
BEGIN
  SELECT label_color, inspected_on, valid_until, fix_deadline INTO r FROM inspection
   WHERE elevator_id = p_elevator AND status = 'APPROVED' AND archived_at IS NULL
   ORDER BY inspected_on DESC NULLS LAST, created_at DESC, id DESC
   LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  fix := CASE WHEN r.label_color IN ('YELLOW', 'RED') THEN r.fix_deadline END;
  UPDATE elevator SET label_color = r.label_color, label_date = r.inspected_on, label_valid_until = r.valid_until, label_fix_deadline = fix
   WHERE id = p_elevator
     AND (label_color, label_date, label_valid_until, label_fix_deadline) IS DISTINCT FROM (r.label_color, r.inspected_on, r.valid_until, fix);
END;
$$ LANGUAGE plpgsql;

-- Firma ayarındaki renk süresi (gün); ayar yoksa yasal varsayılan.
CREATE OR REPLACE FUNCTION inspection_fix_days(p_tenant uuid, p_color "LabelColor") RETURNS integer AS $$
DECLARE
  s jsonb;
  v text;
BEGIN
  IF p_color NOT IN ('YELLOW', 'RED') THEN RETURN NULL; END IF;
  SELECT settings::jsonb -> 'inspection' INTO s FROM tenant WHERE id = p_tenant;
  v := s ->> (CASE p_color WHEN 'RED' THEN 'redFixDays' ELSE 'yellowFixDays' END);
  IF v ~ '^[0-9]+$' AND v::int BETWEEN 1 AND 365 THEN RETURN v::int; END IF;
  RETURN CASE p_color WHEN 'RED' THEN 60 ELSE 120 END;
END;
$$ LANGUAGE plpgsql STABLE;

-- Başlangıç kaydı: sarı/kırmızı etikette etiket tarihi biliniyorsa kusur giderme son tarihi renge göre yazılır
-- (önceden boş kalıyordu; "kusur son tarihi geçenler" süzgeci bu kayıtları yakalamıyordu).
CREATE OR REPLACE FUNCTION inspection_baseline(p_elevator uuid DEFAULT NULL) RETURNS integer AS $$
DECLARE
  t uuid := app_current_tenant();
  e record;
  n integer := 0;
  c integer;
BEGIN
  IF t IS NULL THEN RETURN 0; END IF;
  FOR e IN
    SELECT el.id, el.label_color, el.label_date, el.label_valid_until FROM elevator el
     WHERE el.tenant_id = t
       AND (p_elevator IS NULL OR el.id = p_elevator)
       AND (el.label_color <> 'NONE' OR el.label_date IS NOT NULL OR el.label_valid_until IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM inspection i WHERE i.elevator_id = el.id)
     ORDER BY el.created_at, el.id
  LOOP
    INSERT INTO inspection (id, tenant_id, elevator_id, number, kind, inspected_on, label_color, valid_until, fix_deadline, status, source, approved_at)
    VALUES (gen_random_uuid(), t, e.id, inspection_next_number(t), 'BASELINE', e.label_date, e.label_color, e.label_valid_until,
            e.label_date + inspection_fix_days(t, e.label_color), 'APPROVED', 'BASELINE', now())
    ON CONFLICT (elevator_id) WHERE kind = 'BASELINE' DO NOTHING;
    GET DIAGNOSTICS c = ROW_COUNT;
    n := n + c;
  END LOOP;
  RETURN n;
END;
$$ LANGUAGE plpgsql;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT EXECUTE ON FUNCTION inspection_fix_days(uuid, "LabelColor") TO artlift_app;
  END IF;
END $$;

-- 3) Mevcut başlangıç kayıtları (sistemin aktardığı, rapora dayanmayan kayıtlar): sarı/kırmızı ve son tarihi boş olanlara
-- son tarih yazılır. Onaylı kayıt kilidi işlem içinde açılır; her değişiklik audit_log'a yazılır.
DO $$
DECLARE
  t record;
  r record;
  fix date;
BEGIN
  PERFORM set_config('app.inspection_correction', 'on', true);
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    FOR r IN
      SELECT i.id, i.number, i.label_color, i.inspected_on FROM inspection i
       WHERE i.tenant_id = t.id AND i.kind = 'BASELINE' AND i.status = 'APPROVED' AND i.archived_at IS NULL
         AND i.label_color IN ('YELLOW', 'RED') AND i.fix_deadline IS NULL AND i.inspected_on IS NOT NULL
    LOOP
      fix := r.inspected_on + inspection_fix_days(t.id, r.label_color);
      UPDATE inspection SET fix_deadline = fix, updated_at = now() WHERE id = r.id;
      INSERT INTO audit_log (id, tenant_id, user_id, action, entity_type, entity_id, before, after, ip)
      VALUES (gen_random_uuid(), t.id, NULL, 'inspection.fix_deadline_backfill', 'inspection', r.id::text,
              jsonb_build_object('fixDeadline', NULL),
              jsonb_build_object('fixDeadline', fix, 'number', r.number, 'labelColor', r.label_color), '');
    END LOOP;
  END LOOP;
  PERFORM set_config('app.inspection_correction', '', true);
  PERFORM set_config('app.tenant_id', '', true);
END $$;

-- 4) Önbelleği doldur (sarı/kırmızıda son onaylı kaydın son tarihi).
DO $$
DECLARE
  t record;
  e record;
BEGIN
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    FOR e IN SELECT DISTINCT elevator_id FROM inspection WHERE tenant_id = t.id AND status = 'APPROVED' AND archived_at IS NULL LOOP
      PERFORM inspection_refresh_label(e.elevator_id);
    END LOOP;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
