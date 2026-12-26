# Mimari Karar Kayıtları (ADR)

Her önemli teknik karar burada kısa bir kayıtla tutulur: bağlam, karar, sonuçlar.
Bir karar değişirse eski kayıt silinmez; yeni kayıt "yerine geçer" diye işaretlenir.

| No | Karar | Durum |
|---|---|---|
| [0001](0001-teknoloji-yigini.md) | Teknoloji yığını ve monorepo | Kabul |
| [0002](0002-firma-izolasyonu-rls.md) | Firma izolasyonu: PostgreSQL satır düzeyi güvenlik | Kabul |
| [0003](0003-kimlik-dogrulama.md) | Kimlik doğrulama: telefon + şifre, çerez/token oturumları | Kabul |
| [0004](0004-yetki-modeli.md) | Yetki modeli: izin anahtarları + rol + kişisel istisna + kapsam | Kabul |
| [0005](0005-coklu-dil-rtl.md) | Çoklu dil ve sağdan sola yazım | Kısmen yerine geçti (16.12.2026: Arapça/RTL kaldırıldı) |
| [0006](0006-mobil-uygulama.md) | Mobil uygulama: Expo, çevrimdışı depo, uygulama bildirimi | Kabul |
| [0007](0007-dosyalar-sunucu-diskinde.md) | Dosyalar sunucunun diskinde (S3/MinIO yerine) | Kabul |
| [0008](0008-kuyruk-veritabaninda.md) | Arka plan işleri API sürecinde, kuyruk veritabanında (Redis/BullMQ yerine) | Kabul |
| [0009](0009-pdf-pdfkit.md) | PDF'ler pdfkit ile (Chromium yerine) | Kabul |
| [0010](0010-yedek-duzeni.md) | Yedek düzeni: şifreli gece yedeği + sunucu dışı ikinci kopya | Kabul |
| [0011](0011-sil-dugmesi.md) | "Sil" gizler; para ve stok ters kayıtla geri alınır | Kabul |
| [0012](0012-online-odeme-iyzico.md) | Online ödeme: iyzico barındırılan ödeme sayfası | Kabul |
| [0013](0013-cari-hesap-birimi-yonetim-sirketi.md) | Cari hesap birimidir; tek apartmanda bina gizlenir, yönetim şirketi bağlı carilerle kurulur | Kabul |

Mimari dokümanın ilk sürümündeki Redis/BullMQ, S3 ve Chromium planlarının yerine 0007–0009 geçmiştir.
