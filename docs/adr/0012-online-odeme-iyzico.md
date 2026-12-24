# ADR-0012: Online ödeme — iyzico, barındırılan ödeme sayfası

- Tarih: 24.12.2026 (karar 16.12.2026 Aşama 10; kayıt denetim mimari-20 ile yazıldı) · Durum: Kabul
- Ayrıntı: `docs/02-mimari.md` "Aşama 10'da eklenenler"; `apps/api/src/account/online-payment.service.ts`

## Karar
- Kart ödemesi iyzico'nun **barındırdığı ödeme sayfasında** alınır; kart bilgisi Artlift sunucusuna hiç gelmez, saklanmaz (PCI kapsamı dışında kalınır).
- Her deneme `online_payment` satırıdır; sonuç iyzico'dan **sunucudan sunucuya sorgulanarak** doğrulanır (tarayıcıdan gelen "başarılı" bilgisine güvenilmez). Yarıda kalan denemeleri zamanlanmış iş yeniden sorgular.
- Başarılı ödeme tek bir işlemde tahsilat (`payment`) + cari hareketi + eşleştirme olarak yazılır; aynı ödeme iki kez yazılamaz (`payment.online_payment_id` tekil).
- Anahtarlar ortam değişkenidir (`IYZICO_*`); boşsa online ödeme düğmeleri görünmez.

## Sonuçlar
- (+) Kart verisi sorumluluğu yok; çifte tahsilat veritabanı kısıtıyla engellenir.
- (−) Hesap tektir: çok firmalı kullanımda para tek iyzico hesabına gider. İkinci firmadan önce firma başına ödeme ayarı gerekir (`docs/02-mimari.md` §4).
