-- Denetim 24.12.2026 (backend-saha-09): aynı asansörde açık arıza varken portaldan gelen yeni bildirim ikinci arıza
-- açmaz; mevcut arızaya "bir kişi daha bildirdi" notu olarak eklenir: [{ at, userId, name, phone, description, trapped }].
ALTER TABLE "fault" ADD COLUMN "repeat_reports" JSONB NOT NULL DEFAULT '[]';
