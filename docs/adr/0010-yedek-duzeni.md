# ADR-0010: Yedek düzeni — sunucuda şifreli gece yedeği, sunucu dışı ikinci kopya

- Tarih: 24.12.2026 (kararlar 18.12.2026 Aşama 15; kayıt denetim mimari-20 ile yazıldı) · Durum: Kabul (ikinci kopyanın hedefi sahibin kararını bekliyor)
- Ayrıntı: `docs/02-mimari.md` "Aşama 15 — Canlıya geçiş"; betikler `deploy/yedek/`

## Karar
- Her gece 02:30'da tam yedek: veritabanı dökümü (`pg_dump -Fc`) + dosyalar + anahtarlar tek arşivde, `gpg` ile simetrik şifreli (`BACKUP_PASSPHRASE`), SHA-256 özetli.
- Her yedek alındıktan sonra doğrulanır (özet, şifre çözme, `pg_restore --list`); tam doğrulama (`yedek-dogrula.sh --tam`) yedeği geçici veritabanına geri yükleyip satır sayılarını karşılaştırır.
- Saklama: 14 gece; yayın/acil/elle alınanlardan son 3. Her yayından ve her geri dönüşten önce ayrıca yedek alınır.
- Geri dönüş panelden ("Yedekler" sayfası, iki adımlı onay) ya da sunucudan tek komutla; bütün firmaları birlikte geri alır.
- **İkinci kopya sunucu dışına** gider (`BACKUP_COPY_TARGET`: ssh/rsync hedefi ya da bağlı disk); gönderilemezse yetkiliye zil gider, "Yedekler" sayfası durumu gösterir (mimari-01).
- Dosyalar için artımlı düzen (taban + fark) hazırdır, varsayılan kapalıdır (`BACKUP_FILES_MODE=artimli`, mimari-02).

## Sonuçlar
- (+) Yedek tek başına taşınabilir ve şifrelidir; parolası olmadan açılamaz (parola kaybı = yedek kaybı; kâğıt kopyası şirket kasasında).
- (−) İkinci kopya hedefi girilene kadar yedekler yalnız programın sunucusundadır: sunucu giderse yedek de gider. Canlıya geçiş için şarttır.
- (−) Firma başına geri dönüş yoktur (çok firmalı kullanımda ayrıca ele alınır).
