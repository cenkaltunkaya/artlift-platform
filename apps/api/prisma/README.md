# Veritabanı değişiklik dosyaları (migration)

Klasörler `migrations/` altında, **ad sırasıyla** uygulanır. Canlıda uygulanmış bir klasör yeniden adlandırılmaz, içeriği değiştirilmez.

## Adlandırma kuralı
- Biçim: `YYYYAAGGSSDDss_kisa_ad` (14 haneli damga, alt çizgi, küçük harf/rakam/alt çizgi).
- **Yeni klasörün damgası, ana daldaki (main) son klasörün damgasından büyük olmalıdır.** Damga gerçek tarih değildir, yalnız sıra numarasıdır:
  mevcut klasörler ileri tarihli adlandırıldı (2026-12-31 …), bu yüzden `prisma migrate dev` aracının verdiği gerçek tarihli ad
  sıranın ortasına düşer. Aracın ürettiği klasörü **elle yeniden adlandırın**: son klasörün damgasına küçük bir sayı ekleyin
  (ör. son `20261231241100_…` ise yeni `20261231241200_…`).
- Aynı damga iki klasörde kullanılmaz. (Tek istisna geçmişte kaldı: `20261229140000_*` üç klasör; dokunulmaz.)
- Aynı anda birkaç dal çalışıyorsa her dala ayrı damga aralığı verilir; birleştirmeden önce sıra yeniden denetlenir.

## Otomatik denetim
`node infra/ci/migration-sira.mjs --taban origin/main` (CI'da "Migration sırası" adımı) biçimi, tekilliği ve yeni klasörlerin
sıranın sonunda olduğunu denetler. Aynı kural `apps/api/test/mimari-baglar.test.ts` içinde de sınanır.

## Canlıyı durdurmayan değişiklik
- Sütun eklerken boş bırakılabilir ya da varsayılanlı ekleyin; sütun/tablo silme ve büyük tablo yeniden yazımı ayrı, planlı iştir.
- Mevcut veride bozuk satır olabilecek kısıtlar `NOT VALID` eklenir, veri tarandıktan sonra `VALIDATE CONSTRAINT` yapılır
  (bkz. `kontrol/kopuk-kayit-taramasi.sql`).

## Elle yönetilen nesneler
Migration'lar elle yazılır; bazı nesneler `schema.prisma`'da tanımlı değildir (kısmi/ifade dizinleri, `pg_trgm` arama dizinleri,
para tablolarındaki `NOT VALID` yabancı anahtarlar, tetikleyiciler, RLS kuralları). Bu yüzden `prisma migrate dev`'in
"fark" olarak önerdiği `DROP INDEX` / `DROP CONSTRAINT` satırları **kabul edilmez**; üretilen SQL her zaman gözden geçirilir.
