# ADR-0006: Mobil uygulama — Expo, çevrimdışı depo, uygulama bildirimi

- Tarih: 18.12.2026 · Durum: Kabul
- İlgili: ADR-0001 (monorepo; `packages/ui` ve `packages/api-client` sözü), ADR-0002 (`X-Tenant`), ADR-0003 (mobil Bearer token)
- Ayrıntı: `docs/02-mimari.md` "Aşama 14 — Mobil uygulama"; iş kuralları `docs/01-gereksinimler.md` "Aşama 14 kararları"

## Bağlam
Proje sahibi 18.12.2026'da Aşama 14'ün 8 kararını onayladı: personel ve müşteri için tek uygulama, teknisyenin işleri
çevrimdışı telefona iner, mahsur kalma bildirimi sessizde de çalar, SMS'ler aynen sürer. Mac yok; ekipte tek dil
TypeScript. Uygulamayı dışarıdan bir yazılımcı da devralabilmeli. Bildirim gönderim yolu taslakta mimara bırakılmıştı.

## Karar
1. **Expo (React Native, TypeScript strict)**, `apps/mobile`, expo-router. Derleme ve mağazaya gönderim **EAS Build/Submit**
   (Mac gerekmez), küçük düzeltmeler **EAS Update** (kanallar `preview`, `production`).
2. **Ortak kod:** `packages/shared` (zod şemaları, izin anahtarları, saf hesaplar) ve `packages/i18n` (tr/en JSON, ICU)
   aynen kullanılır; mobilde çeviri `use-intl` ile (web'deki next-intl'in çekirdeği, aynı ICU metinleri).
   Yeni `packages/api-client`: istek sarmalayıcı (Bearer, yenileme, `X-Tenant`, `X-Client: mobile`, `X-App-Version`) ve hata biçimi.
   **`packages/ui` açılmaz** (ADR-0001'deki sözden sapma): React Native ve web bileşenleri ortak yazılamaz; yalnız tasarım
   token'ları (`packages/shared/src/design-tokens.ts`, saf sabitler) paylaşılır.
3. **Çevrimdışı depo:** telefonda SQLite (expo-sqlite) — indirilen paket + gönderim kuyruğu; fotoğraf/imza dosya sisteminde
   (galeriye yazılmaz). İndirme **tam paket + ETag** ile (fark/"since" eşitlemesi yok): teknisyen başına veri küçük
   (yüzlerce asansör ≈ yüzlerce KB), kapsamdan çıkan kayıt sorunu kendiliğinden çözülür, kod basit kalır.
4. **Sunucunun kabul etmediği saha kaydı** silinmez: telefon onu ham hâliyle `POST /field/unprocessed`'e gönderir,
   ofis `field.unprocessed` yetkisiyle görür ve bağlar/kapatır. İş kuralı uçlarına yakalama katmanı eklenmez.
5. **Uygulama bildirimi Expo Push Service üzerinden** (`MobilePushProvider` arayüzü: `expo` | `fake` | `none`).
   Aşama 11 giden kutusuna yeni kanal `APP` eklenir; mevcut `notifyUsers` ve müşteri mesaj akışı bu kanala da yazar.
   Cihaz bilgisi ayrı tabloda (`mobile_device`), web aboneliğinden (`push_subscription`) ayrı.
6. **Kimlik:** mevcut mobil yol (gövdede token, `Authorization: Bearer`). Token'lar expo-secure-store'da.
   Yüz/parmak izi uygulama içi kilittir (token'ı sunucuya taşımaz). Ofisin "tüm oturumları kapat"ı telefona
   "verini sil" sinyali olarak gider (`session.revoke_reason`).

## Neden bu seçimler
- **Expo:** tek dil, tek monorepo, bulut derleme, havadan güncelleme, kamera/QR/konum/bildirim/biyometri için hazır modüller.
  Saf yerel (Swift/Kotlin) iki ayrı kod tabanı demek; Flutter ikinci dil demek.
- **Tam paket + ETag:** fark eşitlemesi her tabloya "değişme zamanı" ve "silinenler" takibi ister; bugünkü ölçekte gereksiz.
  1000+ asansörlü firmada bile tek teknisyenin kapsamı küçüktür. Paket büyürse aynı uç `since` parametresi alacak şekilde genişler.
- **Expo Push (doğrudan FCM v1 + APNs yerine):** tek HTTP isteğiyle iki platform, token yönetimi ve sertifikalar EAS'ta,
  sunucuda Google/Apple kütüphanesi yok; dışarıdan gelen yazılımcı için en az parça. Kanal, öncelik, ses, kritik uyarı ve
  rozet alanlarını destekler. Bedeli: bir aracı daha (ABD) — bildirim içeriği zaten adsız ve fiyatsız (Aşama 11 kuralı),
  KVKK aydınlatma metnine yurt dışı aktarım maddesi eklenir. Uygulama yerel (FCM/APNs) token'ı da gönderir ve saklanır;
  Expo'dan çıkmak gerekirse yalnız sağlayıcı sınıfı değişir, telefonlar yeniden kayıt gerektirmez.
- **Ayrı `mobile_device` tablosu:** web aboneliğinin zorunlu alanları (`p256dh`, `auth`) uygulamada yok; ayrıca bildirim izni
  hiç verilmemiş telefonun da sürümü, son görülmesi ve bekleyen kayıt sayısı tutulmalı (ofis "Telefonlar" listesi).
- **İşlenemeyen kaydı telefonun göndermesi:** çok parçalı (fotoğraflı) istekleri sunucuda her uçta yakalayıp saklamak
  karmaşık ve hataya açık. Telefon zaten ham kaydı ve dosyaları elinde tutuyor.

## Sonuçlar
- Giden kutusu, bildirim tercihleri, sessiz saat ve tekilleştirme kuralları mobil için yeniden yazılmaz; yalnız kanal eklenir.
- Teknisyen rolünün kapsamı `ASSIGNED`'a geçer; cari/bina/asansör okumaları bu kapsamı uygular (web saha ekranları da etkilenir).
- Expo hesabı, Apple/Google geliştirici hesapları ve Firebase projesi dış bağımlılıktır (`docs/03-yapilacaklar.md`).
- iOS arka plan gönderimi garanti edilmez; kuyruk ön planda ve sistemin verdiği arka plan fırsatlarında boşalır.
- Web saha kuyruğu (`localStorage`) bu aşamada değişmez; IndexedDB'ye geçiş ayrı iş olarak değerlendirilir.
