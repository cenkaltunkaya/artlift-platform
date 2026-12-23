-- Arıza erteleme (Cenk 23.12.2026): ofis açık arızayı bir güne erteler. Hedef süre ertelenen günün 09:00'ından
-- (Türkiye) sayılır; gün gelince atanan teknisyene ve ofise bir kez bildirim gider (postpone_notified_at).
ALTER TABLE "fault" ADD COLUMN "postponed_until" DATE;
ALTER TABLE "fault" ADD COLUMN "postpone_reason" TEXT NOT NULL DEFAULT '';
ALTER TABLE "fault" ADD COLUMN "postpone_notified_at" TIMESTAMPTZ(3);

-- Gün geldi taraması: ertelenmiş, bildirimi gitmemiş arızalar.
CREATE INDEX "fault_postponed_due_idx" ON "fault"("tenant_id", "postponed_until") WHERE "postponed_until" IS NOT NULL AND "postpone_notified_at" IS NULL;
