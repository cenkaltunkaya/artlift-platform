# Kabul maddeleri ↔ test eşlemesi ve elle kontrol listeleri

24.12.2026 denetimi (test-05, test-07, test-19). Amaç: "hangi söz otomatik sınanıyor, hangisi elle denenmeli, hangisi hiç
denenmedi" sorusuna tek sayfadan yanıt. Bir kabul maddesi değişince ya da testi yazılınca bu tablo da güncellenir.

Durumlar: **Otomatik** (test adı yazılı) · **Kısmen** (kuralın sunucu/hesap kısmı otomatik, ekran/cihaz kısmı elle) ·
**Elle** (yalnız gerçek cihazda/sunucuda denenebilir; "Son elle deneme" sütunu boşsa kayıtlı deneme yok demektir).

Numarasıyla testlerde anılan bölümler (ayrıca tablo tutulmaz; test başlığında "K<no>" ya da "kabul <no>" yazar):
iş emri K1–K17 (`work-order.test.ts`), denetim K1–K13 (`inspection.test.ts`; K8 24.12.2026'da eklendi), cari K1–K14
(`account.test.ts`), raporlar K1–K17 (`reports.test.ts`), parça talebi K1–K14 (`part-request.test.ts`), arıza
istatistiği K1–K7 (`fault-stats.test.ts`), bildirimler kabul 1–15 (`messaging.test.ts`), personel kabul 1–21
(`staff-*.test.ts`).

## Aşama 14 — telefon uygulaması (docs/01 "Kabul kriterleri (Verildiğinde / o zaman)", 22 madde)

Dosya yolları: `apps/api/test/…` (sunucu), `apps/mobile/src/…` (uygulamanın hesap/kuyruk mantığı). Uygulamanın
ekranları otomatik denenmiyor (aşağıda "Uygulama ekran testleri").

| No | Konu | Durum | Otomatik test | Son elle deneme |
|---|---|---|---|---|
| 1 | Kilitli telefonda sesli acil bildirim, dokununca arıza ekranı | Kısmen | `mobile/src/push/channels.test.ts` (kanal ve hedef ekran seçimi) | |
| 2 | Uygulama + aynı telefonda web: tek bildirim | Otomatik | `mobile.test.ts` "uygulaması olan kişinin telefon tarayıcısına ikinci kez gönderilmez" | |
| 3 | Çekimsiz QR okutma, bakım başlatma; veride fiyat yok | Kısmen | `mobile.test.ts` "paket yalnız kişinin işlerini içerir, fiyat/maliyet yok", "katalog fiyatsızdır"; `mobile/src/field/scan-lookup.test.ts` | |
| 4 | Çekimsiz 2 bakım + fotoğraflar; çekim gelince birer kez gider | Kısmen | `mobile/src/offline/outbox.test.ts` (sıra, tekrar gönderim, dosyalar); `cevrimdisi.test.ts` (aynı kimlik ikinci kez yazılmaz) | |
| 5 | 6 dakikalık önceki konum kabul, 10 dakikadan eskisi ret | Otomatik | `mobile.test.ts` "önceki konum 6 dakikalıksa kabul edilir (kaynak PREVIOUS); 11 dakikalıksa yok sayılır"; `mobile/src/location/location.test.ts` | |
| 6 | Çekimsizken "Üstlen" çalışmaz, açıklama yazar | Elle | — (ekran davranışı) | |
| 7 | Ofisin kapattığı bakımın çevrimdışı formu kaybolmaz, "işlenemeyen" listesine düşer | Otomatik | `mobile/src/offline/outbox.test.ts` "400/403/404/409/422 kayıt işlenemedi olur, ofise iletilir"; `mobile.test.ts` "teknisyen gönderir (tekrar gönderim tek satır), ofis görür ve bağlar" | |
| 8 | Gönderilmemiş kayıt varken çıkış uyarısı | Kısmen | `mobile/src/field/logout-risk.test.ts` (sayım); uyarı penceresi elle | |
| 9 | 12 saat bekleyen kayıt hatırlatması; ofis listesinde bekleyen sayısı | Otomatik | `mobile/src/offline/outbox.test.ts` "12 saat hatırlatması en eski bekleyen kayda göre"; `mobile.test.ts` "personel listesindeki telefon özeti" | |
| 10 | Ofis oturumları kapatınca telefondaki veri silinir | Otomatik | `mobile.test.ts` "yönetici oturumu kapatınca telefon SESSION_WIPE alır"; `outbox.test.ts` "401 SESSION_WIPE yerel veriyi siler" | |
| 11 | Mobil erişimi kapalı rol uygulamaya giremez; web etkilenmez | Otomatik | `mobile.test.ts` "rolün mobil erişimi kapatılınca uygulama oturumu yenilenemez (403 NO_CLIENT_ACCESS); web devam eder" | |
| 12 | Teknisyen kendisine bağlı olmayan asansörü göremez (404) | Otomatik | `mobile.test.ts` "teknisyen yalnız kendisine bağlı asansör/bina/cariyi görür", "paket yalnız kişinin işlerini içerir" | |
| 13 | Yöneticiye teklif bildirimi, uygulamada onay | Kısmen | `mobile.test.ts` "SMS yerine uygulama açıkken…" (bildirim kuralı); dokununca açılma elle | |
| 14 | Sessiz saatte "bakım yapıldı" sabaha kalır, "ekip yolda" hemen gider | Otomatik | `mobile.test.ts` "müşteriye sessiz saatte acil olmayan uygulama bildirimi sabaha kalır" | |
| 15 | Müşteri bildirim metninde ad, telefon, fiyat, iç not yok | Elle | — (bu maddeyi adıyla sınayan otomatik test bulunamadı; eklenmeli) | |
| 16 | QR: uygulama varsa uygulama, yoksa web + "Uygulamayı indir" | Elle | — (uygulama bağlantısı gerçek cihazda denenir) | |
| 17 | Sakin hesabını siler: anonimleşir, yeniden kaydolabilir | Otomatik | `mobile.test.ts` "sakin hesabını siler: anonimleşir, giriş yapamaz, aynı numara yeniden kaydolabilir; iş kaydı kalır" | |
| 18 | Tek yönetici silerse uyarı ve ofise bildirim | Otomatik | `mobile.test.ts` "binanın tek yöneticisi silerse uyarı görür ve ofise bildirim düşer" | |
| 19 | Eski sürüm: "Lütfen güncelleyin", bekleyen kayıtlar yine gider | Otomatik | `mobile.test.ts` "eski sürüm yeni iş başlatamaz (426), ama bekleyen saha kaydını gönderebilir"; `mobile/src/lib/update-view.test.ts`, `outbox.test.ts` "426 gelirse kayıt silinmez" | |
| 20 | Bildirim izni yoksa kalıcı uyarı; ofis listesinde işaret | Kısmen | `mobile.test.ts` "personel listesindeki telefon özeti: … bildirim durumu"; uygulamadaki uyarı şeridi elle | |
| 21 | Ofis personeli uygulamada parça talebini fiyatlar; teknisyen 403 | Kısmen | `part-request.test.ts` (aynı uçlar, rol reddi); uygulama ekranı elle | |
| 22 | Çekilen fotoğraf galeride görünmez, gönderilince silinir | Kısmen | `outbox.test.ts` "kayıtlar … gönderilir, dosyalar silinir"; galeri kontrolü elle | |

Özet: 22 maddenin 11'i otomatik, 8'i kısmen, 3'ü yalnız elle. Kayıtlı elle deneme yok (sütun boş).

## Aşama 15 — canlıya geçiş (docs/01 "C. Kabul kriterleri", 10 madde)

| No | Konu | Durum | Otomatik test | Son elle deneme |
|---|---|---|---|---|
| 1 | Gece yedeği; yedek → geri yükleme → satır sayıları aynı | Otomatik | CI "Yedek betikleri" adımı (`deploy/yedek/test-yerel.sh`); `backup.test.ts` "liste yeniden eskiye…" | |
| 2 | Yedek parolasız açılamaz; parola sahipte | Elle | — | |
| 3 | "Geri yükle": ilerleme, acil yedek, sonuç bildirimi | Kısmen | `backup.test.ts` "şifreyle onaylanan istek imzalı dosya olarak bırakılır", "başarılı dönüş: işlem geçmişi + sahibe zil ve SMS"; web `e2e/backups.spec.ts`; gerçek geri dönüş elle | |
| 4 | Yedekler sayfasını yalnız sahip görür; belirteç tek kullanımlık | Otomatik | `backup.test.ts` "teknisyen ve ofis personeli … (403)", "başka firmanın sahibi göremez", "yanlış şifre reddedilir ve belirteç tükenir" | |
| 5 | Yedek alınamazsa 26 saatte uyarı; disk %80 | Kısmen | `backup.test.ts` "26 saattir gece yedeği yoksa … uyarı; disk %80 uyarısı"; dış nabız servisi elle | |
| 6 | Her yayından önce yedek; başarısızsa önceki sürüme dönüş | Elle | — (`deploy/deploy.sh`; yalnız shellcheck) | |
| 7 | Şifreli/root SSH reddi | Elle | — | |
| 8 | `DEPLOY_MODE=nightly` | Elle | — (GitHub ayarı; docs/03'te bekliyor) | |
| 9 | Güvenlik başlıkları, kayıt sınırı, güncellemeler | Kısmen | web `e2e/csp.spec.ts`, `apps/web/src/lib/csp.test.ts`; sunucu ayarları elle | |
| 10 | Test verisi temizliği sonrası tarama sıfır | Kısmen | `data-cleanup.test.ts` (tarama ve yetki); canlı sayılar elle | |

Özet: 10 maddenin 2'si otomatik, 4'ü kısmen, 4'ü yalnız elle.

## Elle kontrol listesi — gerçek iPhone (her sürümden önce, yaklaşık 10 dakika)

Otomatik ekran testleri Chrome ile koşar; Safari'ye özgü hatalar ancak gerçek cihazda görülür. Deneyen kişi tarihi ve
sürümü not eder.

1. Safari'de giriş yap; şifre alanında "göster" düğmesi ve klavye "ileri" tuşu çalışıyor.
2. Bir cari → bina → asansör aç; ekranın sol kenarından çekerek geri dön: bir önceki sayfa geliyor, giriş ekranına düşmüyor.
3. Ayarlar'da bir alt sayfaya gir, üstteki geri düğmesiyle dön.
4. Bir teklifin PDF'ini aç: önizleme görünüyor; "Paylaş" ve "İndir" çalışıyor; geri dönünce sayfa yerinde.
5. Bir arızadaki fotoğrafı aç: beyaz sayfa yok; iki parmakla büyüt, kapat.
6. Listede bir kayda basılı tut: işlem menüsü açılıyor; Safari'nin kendi bağlantı önizlemesi çıkmıyor.
7. Yeni arıza formunu doldur: klavye açıkken "Kaydet" düğmesi görünür kalıyor, sayfa yana kaymıyor.
8. Bakım formunda fotoğraf çek ve imza at; kaydet.
9. Uçak moduna al, bir bakım formu kaydet; "Bekleyen işlemler"de görünüyor; uçak modunu kapat: kendiliğinden gidiyor.
10. Ana ekrana eklenmiş simgeden aç: oturum duruyor, üst çentik ve alt çubuk içerikle çakışmıyor.

## Elle kontrol listesi — telefon uygulaması (mağazaya her sürüm gönderilmeden önce)

1. Giriş; "Bugün" listesi geliyor. 2. QR okut → asansör açılıyor. 3. Bakım formu: madde işaretle, fotoğraf, imza, gönder.
4. Havuzdan arıza üstlen; yola çık / vardım / tamamla. 5. Uçak modunda bakım formu → kuyruğa giriyor → çekim gelince
gidiyor. 6. Uçak modunda "Üstlen": işlem yapılmıyor, açıklama görünüyor (madde 6). 7. Bildirim: ofisten arıza ata →
bildirim geliyor, dokununca arıza açılıyor (madde 1). 8. Bildirim iznini kapat → üstte kalıcı uyarı (madde 20).
9. Gönderilmemiş kayıt varken çıkış → uyarı (madde 8). 10. Çekilen fotoğraf telefonun galerisinde yok (madde 22).

## Uygulama ekran testleri (test-07)

`apps/mobile/e2e/duman.spec.ts` uygulamanın web çıktısını telefon boyutunda, gerçek API ile dener (CI'da "Ekran testleri
1/4" içinde): giriş, bugünkü işler, bakım formu ve imza, çekimsiz arıza, çekimsiz iş emri kayıtları, müşteri kayıt onayı ve
teklif PDF'i. Yerelde: `pnpm --filter mobile export:web` (`EXPO_PUBLIC_API_URL=/api/v1`), `node e2e/sunucu.mjs dist 8081
<API adresi>`, `pnpm --filter mobile e2e`.

Bunlar tarayıcıda çalışır; kamera, QR okuma, konum, bildirim, uçak modunda uygulamanın baştan açılması ve şifreli yerel
veritabanı gerçek telefon ister. Bu yüzden yukarıdaki elle kontrol listesi geçerliliğini korur.
