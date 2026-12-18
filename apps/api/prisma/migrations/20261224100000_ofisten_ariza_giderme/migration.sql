-- 18.12.2026 (Cenk): ofisten "Arızayı gider" (asansör çalışıyor / servis dışı / parça bekleniyor); kapatan kişi kaydı.
-- AlterTable
ALTER TABLE "fault" ADD COLUMN     "office_closed_by_id" UUID;

-- AddForeignKey
ALTER TABLE "fault" ADD CONSTRAINT "fault_office_closed_by_id_fkey" FOREIGN KEY ("office_closed_by_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
