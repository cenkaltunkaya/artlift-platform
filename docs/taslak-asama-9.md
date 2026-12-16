# Aşama 9 Taslağı — Yıllık Denetim Takibi

Durum: **Taslak** (16.12.2026, ürün analisti). Proje sahibi aşağıdaki 6 soruyu cevaplayınca kararlar `docs/01-gereksinimler.md`'ye "Aşama 9 kararları" olarak taşınır; bu dosya o zaman silinir.

Dayanak: 01 §3 (müşteri görünürlüğü: denetim/etiket durumu tüm müşteri rollerine açık), §4 (asansör kartında etiket rengi ve geçerlilik tarihi), §5.6 (etiket bitiş takibi ve hatırlatma; veri modeli kusur girişi ve kusurdan revizyon teklifine hazır), Aşama 7 (tek teklif motoru), Aşama 8 (EN 81-20 madde listesi, onaylanmış kuruluş muayenesi adımı, kapsam dışında "yıllık denetim kusurundan otomatik revizyon teklifi — Aşama 9'da ele alınır").

Mevcut durum (kodda): asansör kartında `labelColor` (GREEN/BLUE/YELLOW/RED/NONE), `labelDate`, `labelValidUntil` elle giriliyor; listede renk noktası ve "süresi geçti" uyarısı var. Geçmiş, kusur, rapor, hatırlatma yok.

> **Liftdesk ekranları:** CLAUDE.md gereği bu modüle başlamadan önce sahipten Liftdesk'in denetim/etiket ekranları (varsa denetim listesi, asansör kartındaki etiket bölümü, hatırlatma ayarı) ve elindeki örnek bir A tipi muayene raporu fotoğrafı istenmelidir. Taslak bunlar gelmeden yazıldı. Bildiğimiz kadarıyla Liftdesk etiketi yalnızca kartta renk + tarih olarak tutuyor; geçmiş, kusur listesi ve tekrar denetim takibi yok. Bu taslak bu zayıflıkları gidermeyi hedefler.

---

## 1. Sahibe sorulacaklar (en fazla 6, tek kelimeyle cevaplanır)

1. **Hatırlatma:** Etiket bitişine **60, 30 ve 7 gün** kala ofise uygulama bildirimi; **30 gün** kala bina yöneticisine SMS gitsin mi (carinin SMS ayarı açıksa)?
   Önerim: **Evet** — 60 gün belediye/kuruluştan randevu almaya yeter; yöneticiye tek SMS rahatsız etmez, ödemeyi o yapacağı için önceden haber almalı.
2. **Sonucu kim girer:** Denetim sonucunu (renk, tarih, rapor fotoğrafı) **teknisyen de sahadan girebilsin**, ofis kontrol edip onaylasın mı? (Hayır derseniz yalnızca ofis girer.)
   Önerim: **Evet** — denetimde teknisyen zaten yanında; raporu ve etiketi o an fotoğraflaması ofisin peşinden koşmasından kolay.
3. **Randevu:** Kuruluşun bildirdiği denetim günü sisteme **randevu** olarak girilsin ve **eşlik edecek teknisyene** atansın mı (bir gün önce hatırlatma ile)?
   Önerim: **Evet** — yönetmelik gereği bakım firması denetimde hazır bulunur; randevu kayıtlı olursa teknisyen unutmaz, kim gittiği belli olur.
4. **Kusurdan teklif:** Rapordaki kusurlar madde madde girilsin ve **tek tıkla revizyon teklifi taslağı** açılsın mı (Aşama 8'deki EN 81-20 listesiyle), yoksa **sonraya** mı kalsın?
   Önerim: **Şimdi** — madde listesi ve teklif motoru hazır; sarı/kırmızı etiket en sıcak satış fırsatı, ek iş küçük.
5. **Tekrar denetim takibi:** Sarı veya kırmızı etiketten sonra **kusur giderme son tarihi** (varsayılan **60 gün**, ayardan değişir) tutulsun, son tarihe **15 gün** kala ve geçince ofise uyarı gitsin mi?
   Önerim: **Evet** — süre kaçarsa asansör mühürlenebilir; müşteri bunu bakım firmasından bilir.
6. **Portal:** Bina yöneticisi portalda **rapor fotoğrafını ve kusur listesini** görsün; görevli ve sakin yalnızca **etiket rengi ve bitiş tarihini** görsün mü?
   Önerim: **Evet** — yönetici kusurları görürse teklifi daha kolay onaylar; sakinlere teknik liste gereksiz kaygı yaratır.

---

### Aşama 9 kararları (taslak) — yıllık denetim takibi
> Aşağıdaki maddeler yukarıdaki 6 soruya önerilen cevaplarla yazıldı. Sahip farklı cevap verirse ilgili madde güncellenir. Liftdesk denetim ekranları gelmedi; gelince ayrıntılar güncellenebilir.

- **Denetim kaydı:** her yıllık (periyodik) kontrol asansöre bağlı ayrı bir kayıttır; asansör kartındaki etiket bilgisi artık elle değil **en son onaylanmış denetim kaydından** gelir. Kayıt alanları: denetim tarihi, kuruluş adı (firma ayarlarındaki listeden seçilir veya yazılır), denetçi adı (isteğe bağlı), rapor numarası (isteğe bağlı), **etiket rengi** (Yeşil / Mavi / Sarı / Kırmızı), **etiket geçerlilik bitişi** (varsayılan denetim tarihi + 1 yıl, değiştirilebilir), rapor ve etiket fotoğrafları (en fazla 5; PDF de yüklenebilir), not, denetime eşlik eden teknisyen. Numara `DNT-YYYY-NNNN`, sunucu verir, değiştirilemez.
- **Denetim türü:** Yıllık / Takip (tekrar) denetimi. Takip denetimi önceki sarı/kırmızı kayda bağlanır.
- **Kim girer:** ofis (`inspection.manage`) her asansör için girer. Teknisyen (`inspection.record`) yalnızca bakım teknisyeni olduğu veya randevuya atandığı asansörler için sahadan girer; teknisyen kaydı **"Onay bekliyor"** olarak ofise düşer ve ofis onaylayana kadar asansör kartındaki etiket değişmez. Ofisin girdiği kayıt doğrudan onaylıdır. Onaylı kayıt düzenlenemez; hata **gerekçeli düzeltme** ile giderilir (eski değer işlem geçmişinde kalır).
- **Saha:** teknisyen ekranı telefonda çalışır; makine dairesinde çekim yoksa kayıt ve fotoğraflar telefonda bekler, çekim gelince bir kez gönderilir (bakım formundaki gibi). Zorunlu olan yalnızca renk + tarih + en az bir fotoğraf; kuruluş adı ve kusurlar sonradan ofiste tamamlanabilir (teknisyenin zaman baskısı). İmza istenmez.
- **Randevu:** ofis denetim randevusu girer: tarih, saat aralığı (isteğe bağlı), kuruluş, eşlik edecek teknisyen. Durumlar: **Planlandı → Yapıldı** (denetim kaydı girilince kendiliğinden) / **Ertelendi** (yeni tarih) / **İptal** (gerekçeli). Randevu bina yöneticisine bildirilebilir (SMS, carinin ayarı açıksa; ofis gönderirken seçer). Randevu bir günden fazla geçip kayıt girilmezse ofise "sonuç girilmedi" uyarısı.
- **Etiket durumu (hesaplanan):** her asansör için: **Geçerli** (bitişe 60 günden fazla) / **Yaklaşıyor** (60 gün ve altı) / **Süresi geçti** / **Etiket yok** (hiç kayıt yok veya renk "Yok"). Liste bu duruma ve renge göre süzülür ve sıralanır. Montajdaki asansör takibe girmez; arşivdeki asansör hatırlatma almaz.
- **Hatırlatmalar:** etiket bitişine **60, 30 ve 7 gün** kala ve **bitiş günü** ofise uygulama içi bildirim (her asansör ve eşik için bir kez; aynı gün birden çok asansör varsa tek toplu bildirim). **30 gün** kala bina yöneticisine (carinin SMS ayarı açıksa) "etiket süresi yaklaşıyor, randevu için bizi arayın" SMS'i. Süresi geçmiş ve randevusu olmayan asansörler için ofise **haftalık** özet. Gün eşikleri firma ayarından değişir. Randevusu girilmiş asansör için 30/7 gün hatırlatmaları "randevu var" notuyla gider, müşteri SMS'i gitmez.
- **Kusurlar:** denetim kaydına rapordaki kusurlar madde madde girilir: EN 81-20 listesinden seçilir (Aşama 8 listesi; renk listeden gelir, değiştirilebilir) veya serbest yazılır; her kusurda renk (mavi/sarı/kırmızı), not, isteğe bağlı fotoğraf, **sorumlu** (Bizim işimiz / Müşteriye ait) ve durum: **Açık → Teklif verildi → Giderildi** veya **Müşteri yaptırmıyor** (gerekçeli). Müşteriye ait kusur, Aşama 8 müşteriye ait işler listesinden seçilebilir.
- **Kusurdan revizyon teklifi:** denetim kaydından "Revizyon teklifi hazırla" ile seçilen kusurlar dolu bir **taslak revizyon teklifi** açılır: cari, bina, asansör, EN 81-20 maddeleri renkleriyle, müşteriye ait işler. Fiyat boş gelir; maddeye bağlı fiyat kalemi varsa (Aşama 8) o kalem öneri olarak eklenir. Taslak kendiliğinden gönderilmez. Teklif kusurlara bağlı kalır; teklif gönderilince kusur "Teklif verildi", iş emri teslim edilince "Giderildi" olur (ofis elle de işaretleyebilir). Aynı kusurdan ikinci teklif açılırken uyarı verilir.
- **Sarı/kırmızı sonrası takip:** sarı veya kırmızı etiket onaylanınca **kusur giderme son tarihi** yazılır (varsayılan denetim + **60 gün**, ayardan değişir, kayıtta değiştirilebilir) ve asansör "Takip denetimi bekliyor" listesine girer. Son tarihe **15 gün** kala ve geçince ofise uyarı. Takip denetimi girilince liste kapanır. Yasal süreler sahip/kuruluşla teyit edilene kadar ayar olarak tutulur, kodda sabit değildir.
- **Kırmızı etiket:** onaylanınca ofise "asansörü kullanım dışı işaretle?" sorulur (kendiliğinden yapılmaz); evet denirse asansör durumu "Çalışmıyor" olur ve portalda görünür. Aylık bakım açılmaya devam eder (Aşama 7 kuralındaki gibi), ofis gerekirse "kullanım dışı" gerekçesiyle kapatır.
- **Montaj ve revizyon bağlantısı:** Aşama 8 iş emrindeki onaylanmış kuruluş muayenesi adımı girilince aynı bilgilerle bir denetim kaydı da oluşur (tek kez girilir, iki yerde görünür). Revizyon iş emri teslim edilince bağlı kusurlar "Giderildi" olur ve takip denetimi randevusu önerilir.
- **Mevcut veriler:** asansör kartlarındaki mevcut renk ve tarihler (elle girilmiş veya Liftdesk'ten gelmiş) aşama açılırken her asansör için **"Başlangıç kaydı"** olarak denetim geçmişine aktarılır (fotoğrafsız, "aktarıldı" işaretli). Tekrar çalıştırmak mükerrer kayıt açmaz. Kart üzerindeki elle etiket düzenleme kaldırılır; yerine "Denetim kaydı ekle" gelir. "Tespit raporu yapıldı" alanı olduğu gibi kalır.
- **Portal:** tüm müşteri rolleri etiket rengi, bitiş tarihi ve durumunu (Geçerli/Yaklaşıyor/Süresi geçti) görür. Bina yöneticisi ek olarak denetim geçmişini, rapor/etiket fotoğraflarını, kusur listesini (renk + başlık + durum), randevu tarihini ve bağlı teklifi (teklif görünürlük kuralıyla) görür. Onay bekleyen kayıt, iç not, eşlik eden teknisyen notu ve "Müşteri yaptırmıyor" gerekçesi portalda görünmez.
- **Bildirimler (uygulama içi):** etiket eşikleri (ofis), randevuya atama ve bir gün önce hatırlatma (teknisyen), "onay bekleyen denetim kaydı" (ofis), sarı/kırmızı etiket girildi (ofis + yetkili), takip son tarihi yaklaşıyor/geçti (ofis), randevu sonrası sonuç girilmedi (ofis). SMS (carinin ayarı açıksa): bina yöneticisine 30 gün hatırlatması ve ofisin seçerse randevu bilgisi. E-posta/WhatsApp Aşama 11'de.
- **Yetkiler:** `inspection.read` (denetim listesi ve kayıtlar), `inspection.manage` (kayıt girme/onaylama/düzeltme, randevu, kusur, ayarlar), `inspection.record` (sahadan kayıt ve fotoğraf; kapsam: bakım teknisyeni olduğu veya randevuya atandığı asansörler). Teklif hazırlamak ayrıca teklif yetkisi ister. Ofis şablonu: read + manage; teknisyen: read (kendi kapsamı) + record; yetkili: hepsi. Müşteri tarafı yalnızca `portal.*` üzerinden salt okur.
- **Raporlar (liste filtreleriyle):** bitişi yaklaşan / süresi geçen etiketler (gün sayısıyla, bina ve teknisyene göre), renklere göre asansör dağılımı, takip denetimi bekleyenler (son tarihe göre), açık kusurlar ve tekliflendirilmemiş kusurlar, kusurdan açılan tekliflerin kabul oranı, randevusu girilip sonucu girilmeyenler. Excel çıktısı Aşama 13'te.

**Aşama 9 kabul kriterleri**
1. **Verildiğinde** bir asansörün etiket bitişi bugünden 60 gün sonra, **günlük tarama çalıştığında**, **o zaman** ofise bir kez "etiket süresi yaklaşıyor" bildirimi gider; tarama aynı gün tekrar çalışsa da ikinci bildirim oluşmaz.
2. **Verildiğinde** etiket bitişine 30 gün kaldı ve carinin SMS ayarı açık, randevu yok, **tarama çalıştığında**, **o zaman** bina yöneticisine tek SMS gider; SMS ayarı kapalıysa veya randevu girilmişse gitmez.
3. **Verildiğinde** teknisyen makine dairesinde çekimsiz, **renk "Sarı", tarih ve rapor fotoğrafıyla denetim kaydı girdiğinde**, **o zaman** kayıt telefonda bekler, çekim gelince bir kez gönderilir ve ofise "Onay bekliyor" olarak düşer; ofis onaylayana kadar asansör kartındaki etiket değişmez.
4. **Verildiğinde** teknisyen o asansörün bakım teknisyeni değil ve randevuya atanmamış, **denetim kaydı girmeye çalıştığında**, **o zaman** istek reddedilir (403/404).
5. **Verildiğinde** ofis onaylı bir denetim kaydını yanlış girdiğini fark etti, **düzeltmek istediğinde**, **o zaman** gerekçe istenir; eski ve yeni değer işlem geçmişine yazılır, kayıt silinmez.
6. **Verildiğinde** sarı etiketli kayıt onaylandı, **o zaman** kusur giderme son tarihi denetim + 60 gün yazılır, asansör "Takip denetimi bekliyor" listesine girer ve son tarihe 15 gün kala ofise uyarı gider; takip denetimi girilince listeden çıkar.
7. **Verildiğinde** denetim kaydında 3 kusur var (2'si EN 81-20 listesinden, 1'i serbest), **ofis 2'sini seçip "Revizyon teklifi hazırla" dediğinde**, **o zaman** cari, bina, asansör ve seçilen maddeler renkleriyle dolu, fiyatı boş bir **taslak** revizyon teklifi açılır, gönderilmez; teklif gönderilince bu iki kusur "Teklif verildi" olur.
8. **Verildiğinde** kusurdan açılan revizyon teklifi iş emrine dönüştü ve teslim edildi, **o zaman** bağlı kusurlar "Giderildi" olur ve ofise takip denetimi randevusu önerilir.
9. **Verildiğinde** kırmızı etiket onaylandı, **o zaman** ofise "kullanım dışı işaretle?" sorusu çıkar; evet denmedikçe asansörün çalışma durumu değişmez.
10. **Verildiğinde** bina yöneticisi portalda asansörünü açtı, **o zaman** etiket rengi, bitiş tarihi, denetim geçmişi, rapor fotoğrafları ve kusur listesini görür; onay bekleyen kayıt, iç not ve "Müşteri yaptırmıyor" gerekçesi yanıtta **hiç yer almaz**. Sakin aynı asansörde yalnızca renk, bitiş tarihi ve durumu görür.
11. **Verildiğinde** asansör "Montajda" veya arşivde, **tarama çalıştığında**, **o zaman** etiket hatırlatması oluşmaz.
12. **Verildiğinde** Aşama 8 montaj iş emrinde onaylanmış kuruluş muayenesi "yeşil" olarak girildi, **o zaman** asansör için aynı bilgilerle tek bir denetim kaydı oluşur; aynı adım tekrar kaydedilirse ikinci denetim kaydı açılmaz.
13. **Verildiğinde** Aşama 9 açılışında asansör kartında renk ve tarih dolu, **başlangıç aktarımı çalıştığında**, **o zaman** her asansör için bir "Başlangıç kaydı" oluşur; aktarım tekrar çalıştırılınca mükerrer kayıt oluşmaz.

**Aşama 9 kapsam dışı**
- A tipi muayene kuruluşu, belediye veya bakanlık sistemleriyle (e-Devlet, asansör kayıt sistemleri) entegrasyon; randevu sistemden alınmaz, kuruluşla telefonla konuşulur, sonuç elle girilir.
- Rapor PDF'inden/fotoğrafından kusurları otomatik okuma (OCR, yapay zekâ).
- Denetim ücretinin takibi, müşteriye yansıtılması veya cariye borç yazılması (Aşama 10'da gerekirse ele alınır).
- Kusurdan teklifin **kendiliğinden** gönderilmesi; fiyatların otomatik doldurulması (yalnızca maddeye bağlı kalem öneri olarak gelir).
- Yönetmelik metinlerinin ve yasal sürelerin sistemde hukuki referans olarak tutulması; süreler yalnızca firma ayarıdır.
- Takvim görünümü ve teknisyen rota planlaması (Aşama 12/13).
- Müşterinin portaldan denetim kaydı girmesi veya randevu istemesi.
- E-posta/WhatsApp ile gönderim (Aşama 11), Excel çıktısı (Aşama 13).

---

## 2. Ekip notları (yazilim-mimari, backend, web, test)

**Veri modeli (öneri; mimar karar verir)**
- `inspection`: `tenant_id`, `elevator_id`, `number` (`DNT-YYYY-NNNN`, sunucu), `kind` (`ANNUAL`/`FOLLOW_UP`/`BASELINE`), `follows_inspection_id`, `inspected_on` (date), `body_name`, `inspector_name`, `report_no`, `label_color` (`GREEN`/`BLUE`/`YELLOW`/`RED`/`NONE`), `valid_until` (date), `fix_deadline` (date, sarı/kırmızıda), `status` (`PENDING_APPROVAL`/`APPROVED`), `source` (`OFFICE`/`TECHNICIAN`/`WORK_ORDER`/`BASELINE`), `work_order_id` (Aşama 8 bağlantısı, tekil), `accompanied_by_id`, `created_by_id`, `approved_by_id/at`, `client_id` (çevrimdışı tekilleştirme, tekil), `note` (iç), `archived_at`, `version`. Onaylıdan sonra değişiklik yalnızca düzeltme yoluyla (tetikleyici + `audit_log`).
- `inspection_file`: fotoğraf/PDF (S3), en fazla 5, `client_id` tekil.
- `inspection_defect`: `inspection_id`, `position`, `en81_item_id` (firma listesi, boş olabilir), `group_title`, `title`, `color` (`BLUE`/`YELLOW`/`RED`), `responsibility` (`OURS`/`CUSTOMER`), `status` (`OPEN`/`QUOTED`/`FIXED`/`DECLINED`), `decline_reason` (iç), `quote_id`, `note`. Alan adları `quote_en81_item` ile hizalı tutulmalı; kusurdan teklif açılırken `quote_en81_item` satırlarına kopyalanır ve `inspection_defect.quote_id` yazılır.
- `inspection_appointment`: `elevator_id`, `planned_on`, `time_window`, `body_name`, `technician_id`, `status` (`PLANNED`/`DONE`/`POSTPONED`/`CANCELLED`), `cancel_reason`, `inspection_id`.
- `inspection_reminder` (gönderim günlüğü): tekil anahtar (`elevator_id`, `valid_until`, `kind`) — `kind`: `D60`/`D30`/`D7`/`D0`/`SMS_D30`/`FIX_D15`/`FIX_OVERDUE`/`NO_RESULT`. Eşik ayarı değişse de aynı bitiş için aynı tür ikinci kez gönderilmez.
- `elevator.label_color/label_date/label_valid_until` kalır ama **türetilmiş önbellek** olur: yalnızca onaylı en son denetim kaydından (veya düzeltmeden) güncellenir; elle güncelleme ucu kaldırılır. Etiket durumu (Geçerli/Yaklaşıyor/Süresi geçti/Yok) sorgu anında Europe/Istanbul tarihine göre hesaplanır, saklanmaz. `labelColor` şu an düz `String`; enum'a çevrilmesi önerilir.
- Firma ayarları: hatırlatma eşikleri (60/30/7), müşteri SMS eşiği (30), kusur giderme süresi (60), takip uyarısı (15), kuruluş adı listesi.

**İzinler** (`packages/shared/src/permissions.ts`): `inspection.read`, `inspection.manage`, `inspection.record`. Kapsam: `inspection.record` ve teknisyenin `inspection.read`'i → bakım teknisyeni olduğu asansörler ∪ atandığı randevular. Kusurdan teklif ucu hem `inspection.manage` hem teklif oluşturma iznini ister. Portal DTO'su ayrı: `note`, `decline_reason`, `PENDING_APPROVAL` kayıtlar, `accompanied_by` portal yanıtına girmez. Yetki testleri zorunlu: teknisyen başka asansöre kayıt giremez; sakin kusur listesini alamaz; görevli/sakin rapor dosyası bağlantısını alamaz.

**Taramalar** (mevcut desen: `contract.service.ts` saatlik `setInterval` + açılışta 30 sn gecikme; ileride kuyruğa taşınabilir):
- Günlük etiket taraması (Istanbul saatiyle sabah, ör. 08:00 sonrası ilk çalışma): aktif + arşivde olmayan + `lifecycle = ACTIVE` asansörler; eşik bildirimleri ve müşteri SMS'i `inspection_reminder` tekil anahtarıyla idempotent. Aynı gün birden çok asansör için ofise tek toplu bildirim.
- Haftalık özet: süresi geçmiş ve randevusuz asansörler (pazartesi).
- Takip taraması: `fix_deadline` −15 gün ve geçen gün.
- Randevu taraması: bir gün önce teknisyene hatırlatma; `planned_on` + 1 gün geçip `DONE` olmayan randevu için ofise "sonuç girilmedi".
- Başlangıç aktarımı: tek seferlik migration/komut; `kind = BASELINE`, tekil anahtar (`elevator_id`, `kind = BASELINE`).

**Çeviri ve arayüz:** metinler tr/en çeviri dosyasından (16.12.2026 kararıyla Arapça kaldırılıyor). Etiket renkleri tasarım sistemindeki TSE etiket token'larından; `label-badge.tsx` içindeki sabit hex değerler token'a taşınmalı. Renk yalnızca renkle anlatılmaz, adı da yazılır (renk körlüğü). Teknisyen ekranında büyük renk düğmeleri ve doğrudan kamera açılışı; tarih varsayılanı bugün.

**Bağımlılıklar ve riskler:**
- Yasal süreler (sarı etiket kusur giderme süresi, kırmızıda kullanım yasağı ayrıntıları) ayar olarak tutuluyor; sahip yerel kuruluş uygulamasıyla teyit etmeli.
- Bina yöneticisi SMS'i Verimor üzerinden; maliyet asansör sayısıyla artar (yılda asansör başı 1 SMS + isteğe bağlı randevu SMS'i).
- Aşama 8'in `work_order_inspection.nb_*` alanlarıyla çift kayıt riski: tek kaynak `inspection` olmalı, iş emri ona bağlanmalı (`work_order_id` tekil).
