# ADR-0007: Dosyalar sunucunun diskinde tutulur

- Tarih: 24.12.2026 (karar Aşama 3'te, 09.12.2026'da fiilen alındı; kayıt denetim mimari-20 ile yazıldı) · Durum: Kabul
- İlgili: mimari dokümanın ilk sürümündeki "S3 uyumlu depolama" planı (bu kayıt onun yerine geçer), ADR-0010 (yedek)

## Bağlam
İlk planda fotoğraf, imza ve belgeler S3 uyumlu bir depoda (MinIO) duracaktı. Uygulama tek bir sunucuda çalışıyor; ikinci
bir servis (MinIO) işletmek, yedeklemek ve izlemek küçük bir ekip için fazladan yüktü ve hiçbir somut ihtiyacı karşılamıyordu.

## Karar
- Dosyalar API kapsayıcısına bağlı bir dizinde (`STORAGE_DIR`, canlıda `/data/storage`) durur. Anahtar: `<firma kimliği>/<klasör>/<dosya kimliği>.<uzantı>`.
- Her dosyanın `stored_file` tablosunda bir satırı vardır; indirme her zaman bu satır ve yetki denetimi üzerinden yapılır (dizin dışarıya açık değildir).
- Tüm erişim `StorageService` (`put / read / remove / list / quarantine`) üzerindendir; başka kod dosya sistemine dokunmaz.
- İşlem geri alınırsa dosya kalmasın diye yazımlar `withCleanup` ile yapılır; kaydı olmayan dosyaları 6 saatlik tarama karantinaya alır (mimari-15).

## Sonuçlar
- (+) Tek bileşen, tek yedek: gece yedeği veritabanı + dosyaları aynı arşive koyar; geri dönüş tek adımdır.
- (−) API tek sunucuya bağlıdır; ikinci API sunucusu için ortak depo gerekir. Disk büyümesi izlenir (yedek betiği yer kontrolü yapar).
- (−) Sunucuda fotoğraf küçültme/önizleme yoktur; istemciler yüklemeden önce küçültür (sınır 5 MB).
- Geçiş yolu: `StorageService` S3 sürücüsüyle değiştirilir; anahtar biçimi aynen kalır, dosyalar `rsync`/`mc mirror` ile taşınır.
