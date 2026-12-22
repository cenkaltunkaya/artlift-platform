-- Ar-Ge tur 8 (22.12.2026): arızada hedef süre. "Hedef süreyi aştı" bildirimi arıza başına bir kez gider;
-- gönderim anı burada tutulur. Hedef süreler firma ayarında (tenant.settings.fault.targets) durur, tablo gerekmez.
ALTER TABLE "fault" ADD COLUMN "target_alert_at" TIMESTAMPTZ(3);

-- Gecikenler taraması / süzgeci: açık ve sahaya varılmamış arızalar.
CREATE INDEX "fault_target_open_idx" ON "fault"("tenant_id", "created_at") WHERE "arrived_at" IS NULL AND "status" IN ('OPEN', 'ASSIGNED', 'IN_PROGRESS');
