-- Denetim 24.12.2026 (urun-18): firma belgesinin taranmış dosyası.
ALTER TABLE "company_document" ADD COLUMN "file_id" UUID;
ALTER TABLE "company_document" ADD CONSTRAINT "company_document_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "stored_file"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
