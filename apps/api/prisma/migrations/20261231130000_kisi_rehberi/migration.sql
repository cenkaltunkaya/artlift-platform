-- 20.12.2026 (Cenk isteği): kişi rehberi. Cari yetkilisi ve bina yöneticisi rehberdeki kişiye bağlanır.
CREATE TABLE "contact" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'OTHER',
    "organization" TEXT,
    "note" TEXT,
    "search" TEXT NOT NULL DEFAULT '',
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "contact_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "contact_tenant_id_archived_at_idx" ON "contact"("tenant_id", "archived_at");
CREATE INDEX "contact_tenant_id_phone_idx" ON "contact"("tenant_id", "phone");

ALTER TABLE "contact" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "contact" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "contact" USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());

ALTER TABLE "customer" ADD COLUMN "contact_id" UUID, ADD COLUMN "contact_role" TEXT;
ALTER TABLE "building" ADD COLUMN "manager_contact_id" UUID;
ALTER TABLE "customer" ADD CONSTRAINT "customer_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contact"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "building" ADD CONSTRAINT "building_manager_contact_id_fkey" FOREIGN KEY ("manager_contact_id") REFERENCES "contact"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON contact TO artlift_app;
    REVOKE DELETE ON contact FROM artlift_app;
  END IF;
END $$;

-- Mevcut cari yetkililerini ve bina yöneticilerini rehbere bir kez aktar (aynı ad + telefon tek kişi).
-- Arama metni sunucudaki searchKey ile aynı kurala yakın: küçük harf, Türkçe harfler sadeleşir.
CREATE OR REPLACE FUNCTION pg_temp.contact_key(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $f$
  SELECT btrim(regexp_replace(replace(translate(lower(replace(replace(coalesce(t, ''), 'I', 'ı'), 'İ', 'i')), 'çğıöşüâîû', 'cgiosuaiu'), chr(775), ''), '\s+', ' ', 'g'))
$f$;

DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);

    CREATE TEMP TABLE src ON COMMIT DROP AS
      SELECT 'customer'::text AS src_type, c.id AS src_id, btrim(regexp_replace(c.contact_name, '\s+', ' ', 'g')) AS name,
             c.phone AS phone, c.email AS email, 'CUSTOMER_CONTACT'::text AS kind
      FROM customer c WHERE c.tenant_id = t.id AND coalesce(btrim(c.contact_name), '') <> ''
      UNION ALL
      SELECT 'building', b.id, btrim(regexp_replace(b.manager_name, '\s+', ' ', 'g')), b.manager_phone, b.manager_email, 'BUILDING_MANAGER'
      FROM building b WHERE b.tenant_id = t.id AND coalesce(btrim(b.manager_name), '') <> '';

    CREATE TEMP TABLE grp ON COMMIT DROP AS
      SELECT gen_random_uuid() AS id, k.key, k.phone, k.name, k.email, k.kind
      FROM (
        SELECT pg_temp.contact_key(name) AS key, phone,
               -- Büyük harfle yazılmış biçim tercih edilir ("İsmail Öztürk" > "ismail öztürk")
               (array_agg(name ORDER BY (name = lower(name)), length(name) DESC, name))[1] AS name,
               min(email) AS email,
               -- Bir yerde bina yöneticisiyse türü o olur
               CASE WHEN bool_or(kind = 'BUILDING_MANAGER') THEN 'BUILDING_MANAGER' ELSE 'CUSTOMER_CONTACT' END AS kind
        FROM src GROUP BY 1, 2
      ) k;

    INSERT INTO contact (id, tenant_id, name, phone, email, kind, search, updated_at)
      SELECT g.id, t.id, g.name, g.phone, g.email, g.kind,
             pg_temp.contact_key(concat_ws(' ', g.name, regexp_replace(coalesce(g.phone, ''), '^\+90', '0'), g.email)), now()
      FROM grp g;

    UPDATE customer c SET contact_id = g.id, contact_role = 'CUSTOMER_CONTACT'
      FROM src s JOIN grp g ON g.key = pg_temp.contact_key(s.name) AND g.phone IS NOT DISTINCT FROM s.phone
      WHERE s.src_type = 'customer' AND c.id = s.src_id;
    UPDATE building b SET manager_contact_id = g.id
      FROM src s JOIN grp g ON g.key = pg_temp.contact_key(s.name) AND g.phone IS NOT DISTINCT FROM s.phone
      WHERE s.src_type = 'building' AND b.id = s.src_id;

    DROP TABLE src;
    DROP TABLE grp;

    -- Rehber izinleri hazır ofis rolüne (yetkili zaten tüm izinlere sahip).
    INSERT INTO role_permission (tenant_id, role_id, permission)
      SELECT r.tenant_id, r.id, p.perm
      FROM role r CROSS JOIN (VALUES ('contact.read'), ('contact.manage')) AS p(perm)
      WHERE r.tenant_id = t.id AND r.system_key = 'office'
    ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
