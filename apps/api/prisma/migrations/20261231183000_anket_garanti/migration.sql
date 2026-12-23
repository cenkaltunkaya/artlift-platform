-- Ar-Ge tur 11 (22.12.2026, docs/01 "Ar-Ge tur 11" Anket: / Garanti: maddeleri).
-- 1) Memnuniyet anketi: fault_survey (arıza başına en çok bir anket; tek kullanımlık, kısa ömürlü bağlantı).
-- 2) Garanti takibi: asansöre montaj teslim tarihi ve "garantisi bitiyor" bildiriminin hangi bitiş için gittiği.

-- CreateTable
CREATE TABLE "fault_survey" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "fault_id" UUID NOT NULL,
    "building_id" UUID NOT NULL,
    "token" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "sent_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "answered_at" TIMESTAMPTZ(3),
    "rating" SMALLINT,
    "comment" TEXT NOT NULL DEFAULT '',
    "low_alert_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "fault_survey_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "fault_survey_rating_check" CHECK ("rating" IS NULL OR ("rating" BETWEEN 1 AND 5)),
    CONSTRAINT "fault_survey_answer_check" CHECK (("answered_at" IS NULL) = ("rating" IS NULL))
);

-- CreateIndex
CREATE UNIQUE INDEX "fault_survey_fault_id_key" ON "fault_survey"("fault_id");

-- CreateIndex
CREATE UNIQUE INDEX "fault_survey_token_key" ON "fault_survey"("token");

-- CreateIndex
CREATE INDEX "fault_survey_tenant_id_building_id_sent_at_idx" ON "fault_survey"("tenant_id", "building_id", "sent_at");

-- AddForeignKey
ALTER TABLE "fault_survey" ADD CONSTRAINT "fault_survey_fault_id_fkey" FOREIGN KEY ("fault_id") REFERENCES "fault"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fault_survey" ADD CONSTRAINT "fault_survey_building_id_fkey" FOREIGN KEY ("building_id") REFERENCES "building"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "fault_survey" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "fault_survey" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "fault_survey" USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());

-- Yanıt bir kez yazılır: yanıtlanmış anketin puanı/yorumu/yanıt anı değişmez (uygulama dışından da).
CREATE OR REPLACE FUNCTION fault_survey_answer_locked() RETURNS trigger AS $$
BEGIN
  IF OLD.answered_at IS NOT NULL AND (NEW.answered_at IS DISTINCT FROM OLD.answered_at OR NEW.rating IS DISTINCT FROM OLD.rating OR NEW.comment IS DISTINCT FROM OLD.comment) THEN
    RAISE EXCEPTION 'SURVEY_ANSWERED' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER fault_survey_answer_locked BEFORE UPDATE ON "fault_survey" FOR EACH ROW EXECUTE FUNCTION fault_survey_answer_locked();

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') THEN
    GRANT SELECT, INSERT, UPDATE ON fault_survey TO artlift_app;
    REVOKE DELETE ON fault_survey FROM artlift_app;
  END IF;
END $$;

-- Garanti takibi
ALTER TABLE "elevator" ADD COLUMN "handover_date" DATE;
ALTER TABLE "elevator" ADD COLUMN "warranty_notice_for" DATE;

-- Var olan montajlar: teslim edilmiş (silinmemiş) son montaj iş emrinin teslim günü (Türkiye saati) teslim tarihi olur.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    UPDATE elevator e SET handover_date = x.day
    FROM (
      SELECT DISTINCT ON (el) el AS elevator_id, (w.delivered_at AT TIME ZONE 'Europe/Istanbul')::date AS day
      FROM work_order w CROSS JOIN LATERAL unnest(w.elevator_ids) AS el
      WHERE w.tenant_id = t.id AND w.type = 'INSTALLATION' AND w.status = 'DELIVERED' AND w.delivered_at IS NOT NULL AND w.deleted_at IS NULL
      ORDER BY el, w.delivered_at DESC
    ) x
    WHERE e.id = x.elevator_id AND e.tenant_id = t.id AND e.handover_date IS NULL;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
