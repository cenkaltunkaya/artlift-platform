-- Tasarım 34. tur (18.12.2026): arıza önceliği. Mahsur (trapped) zaten var; ofis "Acil" işaretleyebilir.
-- Açık arızalar mahsur > acil > açılış sırasıyla listelenir.
-- AlterTable
ALTER TABLE "fault" ADD COLUMN     "urgent" BOOLEAN NOT NULL DEFAULT false;
