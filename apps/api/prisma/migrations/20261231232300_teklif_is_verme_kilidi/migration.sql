-- Denetim 24.12.2026, backend-para-21: onaylı teklifin işi teknisyene verilirken (arıza açılırken) teklif kısa süreli
-- "işleniyor" işaretlenir; aynı anda gelen ikinci istek arıza açmadan reddedilir (teklife bağlanmayan sahipsiz arıza kalmaz).
ALTER TABLE "quote" ADD COLUMN "schedule_lock_at" TIMESTAMPTZ(3);
