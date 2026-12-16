# Aşama 11 Taslağı — Bildirim kanalları (e-posta, SMS, WhatsApp, anlık bildirim)

> Hazırlayan: ürün analisti · 16.12.2026 · **Taslaktır, proje sahibinin onayı bekleniyor.**
> Liftdesk'in bildirim ekranlarının görüntüsü yok; bu taslak **varsayımla** yazıldı. Liftdesk'in hangi olayda ne gönderdiğini bilmiyoruz; görüntü gelirse karşılaştırıp güncelleriz.
> Kaynaklar: `docs/01-gereksinimler.md` (§5.10 ve Aşama 3–10 kararlarındaki SMS/bildirim maddeleri), `docs/02-mimari.md`, `docs/03-yapilacaklar.md` ve şu anki kod (`apps/api/src/field/manager-notify.service.ts`, `sms-texts.ts`, `auth/sms/*`, `notifications`, `notification-bell.tsx`).

## Kısaca (Cenk için)

Bugün sistem **yalnızca iki yoldan** haber veriyor: programın içindeki **zil** ve **SMS**. E-posta, WhatsApp ve telefona düşen anlık bildirim (push) **hiç yok**.

En önemli eksik: mesai içinde "içeride mahsur var" arızası teknisyene **yalnızca zil** olarak gidiyor. Zil, program ekranda açıkken görünür; telefon cepteyse **teknisyen duymaz**. Bu aşamanın bir numaralı işi bunu kapatmak.

Diğer eksikler: SMS gitmediğinde kimse fark etmiyor (yalnızca sunucu kaydında kalıyor), tekrar denenmiyor, ayda kaç SMS gittiği görünmüyor, gece saatinde müşteriye mesaj gidebiliyor, mesaj metinleri değiştirilemiyor.

---

## A. Proje sahibine sorular

Her soru tek kelimeyle cevaplanabilir. **Kalın** olan bizim önerimiz.

**1. E-postalar hangi yoldan gitsin? → Servis / Turhost**
Önerimiz **Servis**: e-posta gönderimi için yapılmış bir hizmet (ör. Amazon SES, Brevo, Postmark), `bildirim@artlift.com.tr` adresinden. Gerekçe: Turhost'un posta kutusundan otomatik toplu gönderim saatlik sınıra takılır, Gmail/Outlook'ta spama düşme ihtimali yüksektir ve "ulaştı mı?" bilgisi vermez. Servis aylık birkaç bin e-postada ücretsiz ya da çok ucuzdur. Not: servislerin çoğu yurt dışındadır; KVKK açısından servisle standart sözleşme imzalanır (avukat teyidi gerekir).

**2. Telefona anlık bildirim (push) şimdi mi gelsin, mobil uygulamada mı? → Şimdi / Mobilde**
Önerimiz **Şimdi**: tarayıcı üzerinden çalışan anlık bildirim bu aşamada kurulur; mahsur kalma ve yeni arıza teknisyenin kilitli telefonunda ses ve titreşimle görünür. Mobil uygulamayı (Aşama 14) beklemek, mahsur kalma açığını aylarca açık bırakır. Not: iPhone'da çalışması için teknisyen programı bir kez **"Ana Ekrana Ekle"** ile eklemeli; Android'de ek bir şey gerekmez.

**3. WhatsApp bu aşamada mı kurulsun? → Şimdi / Sonra**
Önerimiz **Sonra**: Meta işletme doğrulaması henüz yok; her mesaj şablonu Meta'ya ayrıca onaylatılır ve mesaj başına ücret alınır. SMS bugün çalışıyor. Bu aşamada altyapıyı WhatsApp'ın sonradan "takılacağı" şekilde kurarız, Meta doğrulaması bitince ayrı küçük bir iş olarak açarız. Ayarlarda kapalı görünür.

**4. Gece müşteriye mesaj gitmesin mi (sessiz saat)? → Evet / Hayır**
Önerimiz **Evet**: varsayılan 21:00–08:30 arası müşteriye giden normal mesajlar (etiket hatırlatması, imzasız form, teklif, ödeme hatırlatması) sabaha bekletilir. **Acil olanlar her saatte gider:** "ekip yolda", şifre kodu, mahsur kalma ve sahada o an alınan tahsilatın makbuzu. Saatler firma ayarından değişir. Gerekçe: makine dairesinde çekimsiz kalan bir form gece 02:00'de gönderilince yöneticinin telefonu çalmasın.

**5. Aylık SMS sınırı dolunca ne olsun? → Uyarı / Durdur**
Önerimiz **Uyarı**: ayarlardan aylık SMS sınırı girilir (ör. 1.000). %80'de ve sınırda yetkiliye uyarı gider; gönderim **durmaz**. Gerekçe: durdurmak, müşteriye giden makbuzu veya "imza alınamadı" mesajını sessizce keser. "Durdur" seçilirse yalnızca müşteriye giden normal mesajlar durur; acil SMS'ler (mahsur, nöbet, şifre kodu) hiçbir zaman durmaz.

**6. Müşteriye giden mesaj metinlerini Firma ayarlarından değiştirebilmek ister misin? → Evet / Hayır**
Önerimiz **Evet**: SMS ve e-posta metinleri ayarlardan düzenlenir; "bina adı, tarih, bağlantı" gibi yerler kutucuk olarak kalır, silinemez. SMS'te karakter sayacı "bu metin 2 SMS tutar" diye uyarır. "Varsayılana dön" düğmesi vardır. Personele giden acil metinler (mahsur, nöbet) değiştirilemez.

**7. İmzalı bakım/arıza formu da yöneticiye e-postayla gitsin mi? → Evet / Hayır**
Önerimiz **Evet**: bugün imza alınan bakım ve arızada yöneticiye **hiçbir mesaj gitmiyor**; form yalnızca portalda duruyor. E-posta ücretsiz sayılır; formun PDF'i e-postaya eklenir. Yalnızca e-posta adresi kayıtlı ve carinin e-posta ayarı açık olanlara gider. SMS ile **gönderilmez** (her ay her asansör için SMS maliyeti doğar).

**8. Mesai içinde mahsur arıza 10 dakikada üstlenilmezse yetkililere SMS gitsin mi? → Evet / Hayır**
Önerimiz **Evet**. 09.12.2026'da "mesai içinde personele SMS gitmesin" kararı verilmişti; bunu bozmuyoruz, yalnızca bir **emniyet kemeri** ekliyoruz: anlık bildirim de telefona ulaşmayabilir (internet kapalı, telefon sessizde, iPhone'da ana ekrana eklenmemiş). Mahsur kalma nadir olur, maliyeti çok düşüktür; kaçırılmasının bedeli ise yüksektir. Süre ayardan değişir.

---

## B. Aşama 11 kararları (taslak)

### B.0 Bugünkü durum: hangi olay hangi kanaldan gidiyor?

E-posta, WhatsApp ve anlık bildirim (push) **hiçbir olayda yok**. Zil, program açıkken her 30 saniyede bir yenilenir; kapalıyken kimseye ulaşmaz.

| Olay | Zil | SMS | Alıcı |
|---|---|---|---|
| Yeni arıza, mesai içi (havuz) | Var | — | Tüm teknisyenler |
| Arıza ofisçe atandı / üstlenildi | Var | — | Atanan teknisyen |
| Mesai dışı arıza, nöbetçi var | Var | Var | Nöbetçi |
| Mesai dışı arıza, nöbetçi yok | Var (tüm teknisyen) | Var | Seçili yetkililer |
| **Mahsur kalma, mesai içi** | Var | **—** | Tüm teknisyenler |
| Mahsur kalma, mesai dışı | Var | Var | Nöbetçi + seçili yetkililer |
| Mahsur, 5 dk üstlenilmedi (tekrar) | Var | Mesai dışında | Aynı kişiler |
| Mahsur arıza üstlenildi ("ekip yolda") | — | Var* | Bina yöneticisi (yoksa cari) |
| Portaldan arıza bildirildi | (yukarıdaki gibi) | — | **Bildiren kişiye hiçbir şey gitmiyor** |
| Bakım/arıza imzasız kapandı | — | Var* | Bina yöneticisi (yoksa cari) |
| **Bakım/arıza imzalı kapandı** | — | **—** | **Kimseye gitmiyor** (yalnız portalda) |
| Portal kaydı onay bekliyor | Var | — | Ofis / binanın yöneticisi |
| Portal kaydı onaylandı | — | Var | Kaydolan kişi |
| **Portal kaydı reddedildi** | — | **—** | **Kimseye gitmiyor** |
| Teklif gönderildi | — | Var* | Bina yöneticisi / cari (aday cariye gitmez) |
| Teklif portaldan onaylandı/reddedildi | Var | — | Hazırlayan + ofis |
| Teklif 7 gündür cevapsız | Var | — | Hazırlayan + ofis (müşteriye hatırlatma yok) |
| Sözleşme bitişine 30 gün | Var | — | Ofis (müşteriye yok) |
| Stok eksiye düştü | Var | — | Stok yöneticileri |
| İş emri: atama, başlangıçtan 1 gün önce | Var | — | Ekip |
| İş emri: malzeme eksik, ek iş, bitiş geçti, onaylı teklif 3 gün | Var | — | Ofis |
| İş emri "müşteri bekleniyor" | — | Var* | Bina yöneticisi |
| İş emri teslim edildi (imzalı/imzasız) | — | Var* | Bina yöneticisi |
| Etiket bitişine 60/30/7/0 gün, haftalık özet | Var | — | Ofis |
| Etiket bitişine 30 gün (randevu yoksa) | — | Var* | Bina yöneticisi |
| Denetim randevusu (ofis seçerse) | — | Var* | Bina yöneticisi |
| Randevu atama ve 1 gün önce | Var | — | Teknisyen |
| Denetim onay bekliyor, kötü etiket, kusur süresi, sonuç girilmedi | Var | — | Ofis |
| Tahsilat makbuzu | — | Var* | Cari / bina yöneticisi |
| Ödeme hatırlatması (ofis elle) | — | Var* | Cari / bina yöneticisi |
| Online ödeme geldi, çek vadesi, karşılıksız çek | Var | — | Ofis |
| Tahsilat 3 gündür teslim edilmedi | Var | — | Teknisyen + ofis |
| Ücreti eksik bakım, faturalanacaklar hazır, BAYT düzeltme | Var | — | Ofis |
| Şifre sıfırlama kodu | — | Var | Kişinin kendisi |

\* Carinin "SMS gönderilsin" ayarı kapalıysa gitmez.

**Görülen boşluklar**
1. **Anlık bildirim yok:** mesai içindeki mahsur kalma, cepteki telefona ulaşmıyor. En büyük risk.
2. **E-posta yok:** carinin e-posta adresi ve "e-posta gönderilsin" ayarı kayıtta duruyor ama hiç kullanılmıyor. Bina kartında yöneticinin e-postası için alan yok.
3. **Gönderim kaydı yok:** SMS gitmezse yalnızca sunucu kaydına düşüyor; ofis görmüyor, tekrar denenmiyor. Verimor'un "kabul ettim" demesi "telefona ulaştı" demek değil; ulaşıp ulaşmadığını bilmiyoruz.
4. **Maliyet görünmüyor:** ayda kaç SMS gittiği, hangi olayın ne kadar SMS harcadığı bilinmiyor.
5. **Sessiz saat yok:** çekimsiz kalan bir form gece gönderilince müşteriye gece SMS'i gidebilir.
6. **Metinler kodda sabit**, firma değiştiremiyor. Mesaj dili alıcıya göre değil, firmanın varsayılan diline göre.
7. **Kişisel tercih yok:** personel ve portal kullanıcısı hangi bildirimi alacağını seçemiyor.
8. **Müşteri tarafında sessiz kalan anlar:** portaldan arıza bildiren kişiye "aldık" ya da "ekip yolda" gitmiyor (ekip yolda yalnız bina kartındaki yöneticiye gidiyor); reddedilen portal kaydına haber verilmiyor; imzalı form müşteriye gitmiyor.
9. **Teklif ve ekstre** sistemden e-postayla gönderilemiyor (yalnızca indirip telefondan paylaşma).
10. **Teknik:** SMS, işlemin cevabını bekletiyor (birden çok alıcıda her biri 15 saniyeye kadar sürebilir).

### B.1 Kanallar

- **Zil (uygulama içi):** kalır. Her bildirim önce zile yazılır; diğer kanallar onun üstüne eklenir.
- **Anlık bildirim (push):** personel için tarayıcı üzerinden (soru 2). Telefonda ses/titreşim ile görünür, dokununca ilgili kayıt açılır. Portal kullanıcılarına anlık bildirim bu aşamada yok (mobil uygulamada).
- **SMS (Verimor):** mevcut olaylar korunur; gönderim kaydı, tekrar deneme, sessiz saat ve aylık sınır eklenir.
- **E-posta:** müşteriye form, teslim tutanağı, teklif, makbuz, ekstre ve hatırlatmalar; personele şifre sıfırlama. Gönderen: "Firma adı <bildirim@artlift.com.tr>"; yanıtla denince firmanın ofis e-postasına gider (firma ayarı).
- **WhatsApp:** altyapıda yeri ayrılır, ayarda kapalı durur (soru 3).

### B.2 Önerilen olay → kanal tablosu (Aşama 11 sonrası)

"Acil" işaretliler sessiz saatte de gider, kişi tarafından kapatılamaz.

| Olay | Personel | Müşteri |
|---|---|---|
| Mahsur kalma | Zil + **push (acil)**; mesai dışında SMS (bugünkü gibi); mesai içinde 10 dk üstlenilmezse yetkililere SMS (soru 8) | Üstlenilince "ekip yolda" SMS'i bina yöneticisine **ve portaldan bildiren kişiye** (acil) |
| Yeni arıza / atama / nöbet arızası | Zil + push; nöbette SMS (bugünkü gibi) | Portaldan bildirene "arızanız alındı, no: …" e-postası (e-postası varsa) |
| Bakım/arıza imzasız kapandı | — | SMS (bugünkü gibi) + e-posta (PDF ekli) |
| Bakım/arıza imzalı kapandı | — | E-posta (PDF ekli) (soru 7) |
| Teklif gönderildi | — | SMS (bugünkü gibi) + e-posta (PDF ekli) |
| Teklif kararı, teklif/sözleşme hatırlatmaları | Zil + push | — |
| İş emri müşteri bekleniyor / teslim | Zil | SMS + e-posta (tutanak PDF ekli) |
| Etiket 30 gün, randevu bilgisi | Zil | SMS + e-posta |
| Makbuz | Zil (ofis) | SMS + e-posta |
| Ödeme hatırlatması (elle) | — | SMS + e-posta; ofis gönderirken kanalı seçer |
| Ekstre / teklif PDF'i | — | Ofis "E-postayla gönder" der (elle) |
| Portal kaydı onaylandı | — | SMS (bugünkü gibi) |
| Portal kaydı reddedildi | — | SMS: "kaydınız onaylanmadı, bilgi için firmayı arayın" (gerekçe yazılmaz) |
| Şifre sıfırlama | — | SMS kodu (acil); e-postası olan kişi e-postayla da sıfırlayabilir |
| Ofise giden diğer uyarılar | Zil + push (kişi kapatabilir) | — |

Kural: müşteri tarafında **SMS bugün gittiği yerden fazlasına gitmez** (maliyet artmasın); yeni eklenen her şey e-postadır.

### B.3 Alıcı ve tercih kuralları

- **Müşteri SMS'i:** bina kartındaki yönetici telefonu, yoksa carinin telefonu (bugünkü gibi). Carinin "SMS gönderilsin" ayarı kapalıysa gitmez.
- **Müşteri e-postası:** bina kartındaki **yönetici e-postası** (yeni alan), yoksa carinin e-postası. Carinin "E-posta gönderilsin" ayarı kapalıysa gitmez. Aday cariye otomatik e-posta gitmez; ofis teklifi elle e-postalayabilir.
- **Portal kullanıcısı** (yönetici, görevli, sakin) "Bildirim ayarlarım" ekranından kendine giden e-postaları kapatabilir. Carinin ayarı her zaman üst sınırdır.
- **Personel** "Profilim > Bildirimler"den kategori bazında push'u kapatabilir. Acil olanlar (mahsur, nöbet arızası, kendisine atanan arıza) kapatılamaz.
- Mesajın dili: alıcı sistemde kayıtlıysa onun dili, değilse firmanın varsayılan dili.
- Her müşteri e-postasının altında tek tıkla "bu e-postaları almak istemiyorum" bağlantısı vardır; tıklanınca o adres için e-posta kapanır ve cari kartında görünür.

### B.4 Sessiz saat, acil mesaj ve maliyet

- Sessiz saat (soru 4): varsayılan 21:00–08:30, firma ayarı. Bekletilen mesaj sabah ilk gönderimde gider; gönderim kaydında "sessiz saat nedeniyle bekletildi" yazar.
- Acil mesajlar: mahsur kalma, nöbet arızası, "ekip yolda", şifre kodu, o an alınan tahsilatın makbuzu. Çekimsiz kalıp saatler sonra gönderilen makbuz acil sayılmaz.
- Aylık SMS sınırı (soru 5): firma ayarı (boş = sınır yok). Ayarlar ekranında bu ayın SMS sayısı ve olay türüne göre dağılımı görünür. Uzun mesaj 2 SMS sayılır; sayaç buna göre hesaplar.
- Verimor bakiyesi okunabiliyorsa ekranda gösterilir ve azalınca yetkiliye uyarı gider.

### B.5 Mesaj metinleri (soru 6)

- Firma ayarları > Mesaj metinleri: olay listesi; her olay için SMS metni, e-posta konusu ve gövdesi (TR ve EN).
- Değişken yerleri kutucuk olarak görünür, silinemez. Bağlantı içeren mesajda bağlantı kutucuğu zorunludur.
- SMS'te canlı karakter sayacı ve "kaç SMS tutar" bilgisi; Türkçe harfler gönderimde düz harfe çevrildiği için önizleme de öyle gösterir.
- "Varsayılana dön" ve "Kendime deneme gönder" düğmeleri. Değişiklik işlem geçmişine yazılır.
- Hiçbir metne fiyat dışı iç bilgi, maliyet veya iç not konamaz; değişken listesinde bunlar zaten yoktur.

### B.6 Gönderim kaydı ve yeniden deneme

- **Ekran: Ayarlar > Mesaj geçmişi.** Süzgeçler: tarih, kanal, olay, durum, cari. Sütunlar: zaman, kanal, olay, alıcı, ilgili kayıt (tıklanır), durum, deneme sayısı.
- **Durumlar:** Sırada → Gönderildi → Ulaştı / Ulaşmadı; ayrıca **Atlandı** (sebebiyle: carinin SMS ayarı kapalı, numara yok, e-posta yok, kişi kapattı, sınır) ve **Hata**.
- İlgili kaydın ekranında da kısa bilgi görünür: ör. bakım detayında "Yöneticiye SMS: 14:32, ulaştı".
- **Otomatik tekrar:** geçici hatada (bağlantı kesildi, sağlayıcı meşgul) en fazla 4 deneme (1 dk, 5 dk, 30 dk, 2 saat). Kalıcı hatada (numara hatalı) tekrar denenmez. Şifre kodu 5 dakikadan sonra tekrar gönderilmez.
- **Acil mesaj gitmezse** yetkiliye hemen zil + push uyarısı: "Mahsur kalma SMS'i nöbetçiye gidemedi".
- **Elle "Yeniden gönder":** ulaşmayan veya hatalı mesajda, yetkisi olan kişi tek tıkla tekrar gönderir. Aynı mesaj kısa sürede iki kez gönderilmez (uyarı verir).
- Hatalı bulunan e-posta adresi cari kartında "e-posta adresi hatalı" diye işaretlenir.

### B.7 İzinler (öneri)

- `message.log.read`: mesaj geçmişini görme (ofis + yetkili).
- `message.resend`: elle yeniden gönderme (ofis + yetkili).
- `message.settings`: sessiz saat, SMS sınırı, mesaj metinleri, e-posta gönderen bilgileri, WhatsApp anahtarı (yalnızca yetkili).
- Teknisyen mesaj geçmişini görmez. Portal kullanıcısı yalnızca kendi bildirim ayarlarını görür.

### B.8 KVKK ve ticari ileti (İYS)

- Bu aşamada gönderilen her şey **bilgilendirme mesajıdır**: verilen hizmetle ilgili (bakım yapıldı, teklif hazır, makbuz, etiket süresi, ödeme hatırlatması). Bunlar için ticari ileti onayı ve İYS kaydı gerekmez. Verimor'a her mesajda "ticari değil" bilgisi açıkça gönderilir.
- Metinlerde satış/kampanya dili kullanılmaz ("indirim", "fırsat" gibi). Etiket hatırlatmasındaki "randevu için bizi arayın" hizmet hatırlatmasıdır; avukat teyidiyle kesinleşir.
- Kampanya, duyuru, toplu tanıtım mesajı **kapsam dışıdır** (onay toplama ve İYS kaydı gerektirir).
- KVKK aydınlatma metnine SMS, e-posta ve anlık bildirim ile iletişim maddesi eklenir; e-posta servisi yurt dışındaysa yurt dışı aktarım maddesi de. Avukat kontrolü bekleyen işe eklenir.
- Anlık bildirimin içeriğinde kişi adı ve telefon olmaz; yalnızca bina/asansör adı ve arıza numarası.

### Aşama 11 kabul kriterleri

1. **Verildiğinde** mesai içi ve teknisyenin telefonu kilitli, program kapalı, **portaldan "içeride mahsur var" arızası açıldığında**, **o zaman** anlık bildirimi açık her teknisyenin telefonunda sesli bildirim çıkar; dokununca arıza ekranı açılır.
2. **Verildiğinde** mesai içinde mahsur arıza 10 dakikadır üstlenilmedi (soru 8 "Evet"), **tarama çalıştığında**, **o zaman** seçili yetkililere bir kez SMS gider; arıza üstlenilmişse gitmez.
3. **Verildiğinde** bir teknisyen mahsur arızayı üstlendi ve arızayı portaldan bir sakin bildirdi, **o zaman** "ekip yolda" SMS'i hem bina yöneticisine hem bildiren sakine gider; aynı numaraya iki kez gitmez.
4. **Verildiğinde** Verimor geçici olarak cevap vermiyor, **imzasız bakım SMS'i gönderilirken**, **o zaman** bakım kaydı bozulmaz, mesaj "Sırada" kalır ve tekrar denenir; dördüncü denemede de gidemezse "Hata" olur ve mesaj geçmişinde görünür.
5. **Verildiğinde** imzalı bir bakım tamamlandı, carinin e-posta ayarı açık ve bina kartında yönetici e-postası var, **o zaman** yöneticiye formun PDF'i ekli tek e-posta gider; form çekimsiz telefondan ikinci kez gönderilse de ikinci e-posta gitmez. E-postada fiyat, maliyet ve iç not yoktur.
6. **Verildiğinde** carinin "E-posta gönderilsin" ayarı kapalı, **o zaman** o cariye hiçbir otomatik e-posta gitmez ve mesaj geçmişinde "Atlandı: cari e-postayı kapattı" görünür.
7. **Verildiğinde** sessiz saat 21:00–08:30 ve çekimsiz kalan imzasız bakım formu 23:40'ta sunucuya ulaştı, **o zaman** yöneticiye SMS 08:30'da gider; aynı saatte gelen mahsur kalma "ekip yolda" SMS'i ise hemen gider.
8. **Verildiğinde** aylık SMS sınırı 1.000 ve bu ay 800 SMS gitti, **o zaman** yetkiliye bir kez "SMS sınırının %80'i doldu" uyarısı gider; "Uyarı" seçiliyse 1.000'den sonra da gönderim sürer.
9. **Verildiğinde** ofis teklif SMS metnini ayarlardan değiştirdi, **bağlantı kutucuğunu silmeye çalıştığında**, **o zaman** kaydedemez; metin 160 karakteri aşınca "2 SMS tutar" uyarısı görünür.
10. **Verildiğinde** ofis ekstreyi "E-postayla gönder" dedi, **o zaman** PDF ekli e-posta carinin e-postasına gider, mesaj geçmişine yazılır ve cari kartında görünür.
11. **Verildiğinde** teknisyen rolündeki kullanıcı, **mesaj geçmişini açmaya çalıştığında**, **o zaman** 403 alır; ofis kullanıcısı görür; yetkili olmayan sessiz saat ve SMS sınırını değiştiremez.
12. **Verildiğinde** teknisyen "Profilim > Bildirimler"de "Ofis uyarıları"nı kapattı, **o zaman** bu uyarılar ona push olarak gelmez ama zilde görünür; mahsur kalma ve kendisine atanan arıza bildirimi kapatılamaz.
13. **Verildiğinde** bina yöneticisi bir sakinin portal kaydını reddetti, **o zaman** sakine "kaydınız onaylanmadı" SMS'i gider; gerekçe SMS'te yer almaz.
14. **Verildiğinde** e-posta servisi bir adresin hatalı olduğunu bildirdi, **o zaman** cari kartında "e-posta adresi hatalı" uyarısı çıkar ve o adrese yeni otomatik e-posta denenmez.
15. **Verildiğinde** e-postası kayıtlı bir personel "Şifremi unuttum" dedi, **o zaman** SMS koduna ek olarak e-postayla da sıfırlayabilir; bağlantı tek kullanımlık ve kısa sürelidir.

### Aşama 11 kapsam dışı

- WhatsApp ile gerçek gönderim (soru 3 "Sonra" ise; Meta doğrulamasından sonra ayrı iş).
- Portal kullanıcılarına anlık bildirim ve mobil uygulama bildirimleri (Aşama 14).
- Kampanya, duyuru, toplu tanıtım mesajları; İYS'ye onay kaydı.
- SMS ile ikinci adım doğrulama (uygulamayla ikinci adım zaten var; SMS hem pahalı hem daha zayıf).
- Sesli arama ile uyarı (mahsur kalmada otomatik telefon araması); ileride düşünülebilir.
- Ofise günlük/haftalık özet e-postası, yönetim raporları (Aşama 13).
- Müşterinin e-postaya yanıt verip sistemde kayıt açması (gelen e-postanın okunması).
- Birden çok SMS sağlayıcısı arasında otomatik geçiş.
- Otomatik borç SMS'i (Aşama 10 kararıyla yok).

---

## C. Ekip notları

### C.1 Veri modeli (öneri; adlar mimaride kesinleşir)

- **`message`** (gönderim kuyruğu + kaydı, tek tablo): `tenant_id`, `channel` (`PUSH`/`SMS`/`EMAIL`/`WHATSAPP`), `kind` (mevcut `SmsKind` + yeni e-posta olayları), `urgent` (bool), `recipient_user_id?`, `customer_id?`, `building_id?`, `to` (telefon/e-posta/abonelik kimliği), `locale`, `subject?`, `body` (oluşturulmuş metin), `attachment_file_ids`, `ref_type` + `ref_id`, `dedupe_key` (firma içinde tekil; ör. `MAINTENANCE_UNSIGNED:<id>:SMS`), `not_before` (sessiz saat), `status` (`QUEUED`/`SENDING`/`SENT`/`DELIVERED`/`UNDELIVERED`/`SKIPPED`/`FAILED`/`CANCELLED`), `skip_reason`, `attempts`, `next_attempt_at`, `provider`, `provider_message_id`, `error` (kısa), `segments` (SMS parça sayısı), `created_by_id?`, `created_at`, `sent_at`, `delivered_at`.
- **`push_subscription`**: `user_id`, `platform` (`WEB`; Aşama 14'te `FCM`/`APNS`), `endpoint`, anahtarlar, cihaz bilgisi, `last_seen_at`, `revoked_at`. Sağlayıcı "abonelik geçersiz" derse iptal edilir.
- **`notification_preference`**: `user_id`, `category`, `channel`, `enabled`. Acil kategoriler kodda kilitli.
- **`message_template`**: `tenant_id`, `kind`, `channel`, `locale`, `subject?`, `body`, `updated_by_id`, `version`. Kayıt yoksa koddaki varsayılan (`sms-texts.ts` buraya taşınır).
- **`email_suppression`**: `tenant_id`, adres, sebep (`BOUNCE`/`COMPLAINT`/`UNSUBSCRIBE`), zaman.
- Mevcut tablolara: `building.manager_email`; `notification.urgent` (zilde öne çıkarmak için); firma ayarı `tenant.settings.messaging` → `quietHours {start,end}`, `smsMonthlyLimit`, `smsLimitAction` (`WARN`/`STOP`), `trappedSmsInHoursMinutes` (10), `replyToEmail`, `whatsappEnabled` (false).
- Mevcut idempotency alanları (`maintenance.manager_sms_at`, `fault.manager_sms_at`, `work_order.manager_sms_at`, `payment.sms_at`, `account_reminder`, `inspection_reminder`) **kalır**; mesaj satırı ek olarak yazılır. İleride `*_sms_at` alanları mesaj tablosundan türetilebilir; bu aşamada dokunmayın (teslimden sonraki iş emri tetikleyicisi `manager_sms_at`'e izin veriyor).

### C.2 Kurallar ve riskler

- **Giden kutusu deseni:** mesaj satırı, olayı yazan işlemle **aynı işlemde** `QUEUED` olarak yazılır; gönderimi ayrı bir işçi yapar. Bu, bugünkü "SMS hatası kaybolur" ve "istek SMS'i bekler" sorunlarını birlikte çözer. Mimari BullMQ + Redis öngörüyor ama Redis henüz kurulu değil. Öneri: önce veritabanı tabanlı işçi (`FOR UPDATE SKIP LOCKED`, birkaç saniyede bir); yük artarsa BullMQ'ya geçilir. Karar yazılım mimarının; mimari dokümanı buna göre güncellenmeli.
- **Firma izolasyonu:** işçi tüm firmaları tarar; her firmanın satırları o firmanın `tenant_id` bağlamında işlenmeli (RLS). Tenant filtresi elle yazılmamalı.
- **Çift gönderim:** `dedupe_key` tekil. Sağlayıcı kabul edip cevap zaman aşımına düşerse aynı mesaj iki kez gidebilir; Verimor'un özel kimlik alanı varsa kullanılmalı (doğrulanacak). Acil SMS'te çift gönderim, hiç gitmemesinden iyidir.
- **Teslim durumu:** Verimor şu an yalnızca kampanya numarası dönüyor. Teslim raporu için Verimor'un rapor sorgusu ya da geri bildirim adresi kullanılır (Verimor dokümanından doğrulanacak; panelde ayar gerekiyorsa sahibe iş çıkar). E-posta servisinde ulaşmadı/şikâyet bildirimi geri bildirim adresiyle alınır; adres tahmin edilemez anahtarlı ve imza doğrulamalı olmalı.
- **Anlık bildirim sınırları:** tarayıcı push'u telefonun sessiz/rahatsız etme modunu delemez. iPhone'da iOS 16.4 ve üstü + ana ekrana ekleme gerekir. Bu yüzden soru 8'deki SMS emniyet kemeri önemli. Uygulama ilk açılışta izin ister; izin verilmemişse teknisyenin ekranında kalıcı uyarı ("Acil arıza bildirimi kapalı") görünmeli, ofis de personel listesinde kimin push'unun kapalı olduğunu görmeli.
- **Push anahtarları** (VAPID) sunucu ortam değişkeni; `.env.example` güncellenir. E-posta servisi anahtarı da öyle; repoya girmez.
- **İçerik güvenliği:** e-posta ve PDF müşteri DTO'sundan üretilir; maliyet, kâr, iç not asla girmez (yetki testi gibi içerik testi yazılmalı). E-posta HTML'i kaçışlı oluşturulur; kullanıcı metni (bina adı, not) HTML olarak yorumlanmaz. Düz metin sürümü de gönderilir.
- **Metin düzenleme:** şablon değişkenleri beyaz listeli; kullanıcı yeni değişken ekleyemez. Bağlantı içeren olaylarda bağlantı değişkeni zorunlu.
- **SMS uzunluğu:** Türkçe harf GSM'e çevrildiği için 160 karakter = 1 SMS; Unicode'a düşerse 70. Sayaç sunucudaki çeviriyle aynı fonksiyonu kullanmalı (`toGsm`).
- **Ek boyutu:** e-posta eki en fazla ~5 MB; büyük PDF'te yalnızca süreli bağlantı gönderilir. Bağlantılar mevcut `/f/<anahtar>` desenini kullanır.
- **Saklama süresi:** mesaj gövdesi kişisel veri içerir. Öneri: gövde 1 yıl, özet bilgiler (tür, alıcı maskeli, durum) 3 yıl; KVKK silme talebinde alıcı bilgisi anonimleştirilir. Avukatla teyit.
- **Yetki testleri zorunlu:** teknisyen mesaj geçmişini alamaz; portal kullanıcısı başkasının bildirim tercihini değiştiremez; `message.settings` olmayan sessiz saat/sınır/şablon değiştiremez; mesaj geçmişi başka firmanın kaydını göstermez.
- **Liftdesk paralel kullanımı:** Liftdesk de SMS gönderiyorsa müşteri aynı olay için iki SMS alabilir. Paralel dönemde hangi sistemin hangi mesajı gönderdiği netleştirilmeli (sahibe sorulacak bilgi, karar değil).

### C.3 Bağımlılıklar

- **E-posta servisi hesabı** (soru 1'e göre) ve Turhost DNS'te `artlift.com.tr` için **SPF, DKIM, DMARC** kayıtları. Alan adında zaten e-posta kullanılıyorsa mevcut SPF kaydıyla birleştirilmeli; bozulursa firmanın kendi e-postaları da spama düşer. Kayıt değerlerini ekip hazırlar, sahip Turhost panelinden girer.
- **Meta (WhatsApp Business) doğrulaması:** Meta işletme hesabı, işletme belgeleri, alan adı doğrulaması, WhatsApp'ta kullanılmayan ayrı bir telefon numarası, görünen ad onayı; her şablonun Meta onayı; mesaj başı ücret için ödeme yöntemi. Soru 3 "Sonra" ise Aşama 11'i beklemez.
- **Verimor:** teslim raporu yöntemi ve "ticari değil" işaretinin API'deki adı dokümandan doğrulanacak; aylık tahmini SMS sayısına göre paket.
- **Avukat:** KVKK aydınlatma metnine iletişim kanalları ve yurt dışı aktarım maddesi; bilgilendirme/ticari ayrımının teyidi (mevcut "aydınlatma metnini avukata kontrol ettir" işiyle birleştirilebilir).
- **Sahada:** iPhone kullanan teknisyenlerin programı ana ekrana eklemesi ve bildirim iznini vermesi (kısa anlatım ekranı hazırlanır).
- Liftdesk bildirim/SMS ayar ekranlarının görüntüsü (varsa): hangi olayda müşteriye ne gittiğini karşılaştırmak için.

### C.4 Sahibe düşecek dış işler (`docs/03-yapilacaklar.md`'ye eklenecek, onaydan sonra)

- 📱 8 soruyu cevapla (bu dosya).
- 💻 E-posta servisi hesabını aç (soru 1 "Servis" ise; ekip adım adım tarif eder; kart bilgisi gerekebilir). Anahtar GitHub gizli ayarına girilir, sohbete yazılmaz.
- 📱 Turhost DNS: ekibin vereceği SPF, DKIM, DMARC kayıtlarını ekle. Önce mevcut DNS kayıtlarının ekran görüntüsünü gönder (alan adında e-posta kullanılıyor mu görmek için).
- 📱 Firma ayarlarına ofis e-posta adresini yaz (müşteri "yanıtla" deyince buraya gelir).
- 💻 Meta işletme doğrulaması (WhatsApp; soru 3 "Sonra" ise acelesi yok ama uzun sürebildiği için erken başlanması iyi olur).
- 📱 Avukata: aydınlatma metnine iletişim maddesi + bilgilendirme/ticari ayrımı.
- 📱 Paralel dönemde Liftdesk'in müşteriye SMS gönderip göndermediğini bildir.
- 📱 Aşama bitince: teknisyenlerin telefonunda bildirim iznini sahada birlikte aç (özellikle iPhone'larda ana ekrana ekleme).
