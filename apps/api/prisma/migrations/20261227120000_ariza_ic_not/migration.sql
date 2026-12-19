-- Gizlilik turu (19.12.2026): ofisin arızaya yazdığı iç not ayrı alanda tutulur.
-- Açıklama (description) müşteri tarafına (bina yöneticisi, görevli; sakin yalnız kendi bildirdiğinde) ve forma gider;
-- iç not hiçbir müşteri yanıtına, PDF'e, SMS'e girmez. Tablo zaten tenant_id + RLS altında; yalnız sütun eklenir.
ALTER TABLE "fault" ADD COLUMN "internal_note" TEXT NOT NULL DEFAULT '';
