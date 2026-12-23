-- Profil fotoğrafı temizliği (23.12.2026, docs/01 "Profil fotoğrafı"): kullanılmayan fotoğraf dosyası diskten silinir,
-- stored_file satırı kalır (kayıt silinmez) ve silindiği an `removed_at`'e yazılır (aynı dosya tekrar taranmaz).
ALTER TABLE "stored_file" ADD COLUMN "removed_at" TIMESTAMPTZ(3);
