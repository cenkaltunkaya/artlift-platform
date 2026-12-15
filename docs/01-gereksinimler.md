# Artlift Platform — Gereksinim ve Karar Dokümanı

Sürüm: 1.0 · Tarih: 06.12.2026 · Durum: Onaya hazır

Bu doküman, yazılımın kapsamını ve proje sahibiyle birlikte verilen kararları kayıt altına alır. Her yeni aşamada güncellenir. Kod yazan herkes (Claude ajanları veya dışarıdan bir yazılımcı) önce bu dokümanı okur.

---

## 1. Amaç

Artlift'in asansör bakım, arıza, revizyon, montaj, teklif, stok, personel ve cari süreçlerini tek bir sistemde yönetmek. Şirket personeli ve müşteri tarafı kullanıcılar (bina yöneticisi, görevli, sakin) yetkileri ölçüsünde aynı sistemi kullanır.

- Önce web, sonra iOS ve Android uygulaması.
- Şimdilik tek firma (Artlift). İleride başka firmalara satılabilecek şekilde **çok firmalı (multi-tenant)** altyapı.
- Diller: Türkçe, İngilizce, Arapça (sağdan sola yazım dahil).

## 2. Teknik Mimari

| Katman | Teknoloji |
|---|---|
| Dil | TypeScript (tüm katmanlar) |
| Backend API | NestJS + PostgreSQL (Prisma) |
| Arka plan işleri | Redis kuyruğu (bildirim, SMS, e-posta, PDF) |
| Web | Next.js — personel paneli ve müşteri portalı |
| Saha ekranları | Mobil uyumlu web uygulaması (PWA), QR ve konum dahil |
| Mobil | React Native (Expo) — son aşamada |
| Dosyalar | S3 uyumlu depolama (foto, imza, PDF) |
| Kurulum | Docker; hedef sunucu Turhost Linux VPS |
| Kod deposu | GitHub `cenkaltunkaya/artlift-platform` |

İlkeler:
- Her kayıt bir firmaya (`tenant`) bağlıdır.
- Roller ve yetkiler panelden yönetilir, kodda sabit değildir.
- Silme yerine pasife alma/arşiv; her işlemde değişiklik geçmişi tutulur.
- Belge numaraları otomatik ve kilitlidir (örn. `RVZ-2026-0004`).
- İç maliyet ve kâr bilgisi müşteriye giden hiçbir çıktıda yer almaz.

## 3. Kullanıcılar ve Roller

**Şirket tarafı:** Yetkili (her şey), Yönetici/Ofis personeli, Teknisyen.
**Müşteri tarafı:** Bina yöneticisi, Görevli, Sakin (asansör kullanıcısı).

Roller şablondur; kişi bazında yetki eklenip çıkarılabilir. Web ve mobil yetkileri ayrı tanımlanabilir.

### Müşteri tarafı kayıt
- Asansördeki QR veya binaya özel davet kodu ile kayıt; kullanıcı otomatik o binaya bağlanır.
- Bina yöneticisini Artlift onaylar; görevli ve sakinleri bina yöneticisi onaylar.
- Giriş telefon numarası + şifre ile yapılır; e-posta isteğe bağlıdır. Kayıtta ad, soyad, telefon (zorunlu), e-posta (isteğe bağlı) istenir. KVKK aydınlatma metni ve açık rıza alınır.

### Müşteri tarafı görünürlük
- Bakım geçmişi ve formları, arıza geçmişi ve formları, denetim/etiket durumu: tüm müşteri rolleri.
- Faturalar ve ödemeler: bina yöneticisi; sakinler için **bina bazında açılıp kapatılan ayar, varsayılan kapalı**.
- Teklifler: yalnızca bina yöneticisi görür ve portaldan onaylar/reddeder.

## 4. Kayıt Yapısı

`Cari (fatura kesilen) → Bina → Asansör`

- Bir carinin birden fazla binası, bir binanın birden fazla asansörü olabilir.
- Konum: bina ve asansör seviyesinde harita konumu.
- Asansör kartı: kimlik/seri no, tip, tahrik, kapasite, durak, yönetmelik, etiket rengi ve geçerlilik tarihi, bakım teknisyeni, arıza teknisyeni, QR kodu.
- Sözleşmesi feshedilen asansör **arşive** alınır; müşteri kaydı kalır; yeniden sözleşmede arşivden geri alınır, geçmişi korunur.
- Bakım ücreti asansör kartında değil **sözleşme kaydında** tutulur (fiyat geçmişi ve yenileme takibi için).
- Bakım periyodu: tüm asansörler aylık. Veri modelinde periyot alanı bulunur, varsayılan aylık.
- Bakiyesi olan cari silinemez, pasife alınır. Aynı vergi no/telefonla mükerrer kayıt uyarısı verilir.

### Aşama 1 kararları (06.12.2026)
- **Harita: Google Haritalar** (adres arama + konum işaretleme). API anahtarı firma adına Google Cloud'dan alınır, repoya girmez (ortam değişkeni); anahtar alan adıyla kısıtlanır ve aylık bütçe uyarısı kurulur. Anahtar gelene kadar konum elle (enlem/boylam veya harita bağlantısı) girilebilir.
- **Cari türleri: Kurumsal ve Şahıs.** Kurumsal: unvan, vergi dairesi, vergi no. Şahıs/apartman yönetimi: ad soyad, vergi no isteğe bağlı. **TC kimlik no tutulmaz** (KVKK; resmi fatura BAYT'ta).
- **QR etiketi: sisteme özel, değişmeyen kısa kod** (ör. `AL-00123`). Okutunca asansör kartı açılır; etiket yazdırma ekranı eklenir. Liftdesk QR'ları kullanılmaz.
- Oturumu olmayan kişi QR'ı okutunca yalnızca bakım firmasının adı ve telefonu görünür (bina/müşteri bilgisi gösterilmez). Arıza bildirim formu müşteri portalı aşamasında eklenir.
- Etiket kâğıdı: A4, 3 × 8 (70 × 37 mm); yarım kullanılmış kâğıt için baştan etiket atlanabilir.
- Arşivleme zincirlidir: cari arşivlenince binaları ve asansörleri de arşivlenir; geri alınca aynı anda arşivlenenler geri gelir.
- Sözleşme ve bakım bilgileri (bakım ücreti, sözleşme tarihleri, sonraki bakım) asansör kartında **tutulmaz**; ilgili aşamalarda kendi kayıtlarına girer. Liftdesk'ten gelen bu değerler aktarımda saklanır (`import_data`) ve o aşamalarda taşınır.

### Liftdesk aktarım kuralları (08.12.2026, proje sahibiyle)
- Tüm müşteri ve asansörler olduğu gibi aktarılır; **"P" ile başlayan (pasif) kodlar dahil hiçbiri otomatik arşivlenmez.** Proje sahibi sonradan tek tek kontrol edip gerekmeyenleri arşivler.
- Aynı cari kodlu satırlar **tek cari** olur (ör. TOFAŞ 2192: Ölçüm Merkezi ve Pres Birimi aynı carinin iki binası).
- Kodu yalnızca "P" olan satırlar farklı firmalardır: ada göre ayrı cari olur, kod boş bırakılır, nota "Liftdesk cari kodu: P" yazılır.
- Bina = asansör listesindeki "Bina Adı" + adres. Tanınmayan telefon (ör. 444 numaraları) ve ikinci e-postalar kaybolmaz, kaydın notuna yazılır. Hatalı tarihler (ör. "08.07.0202") boş bırakılır ve önizlemede uyarı olarak listelenir.
- Bakım/arıza personeli adları sistemdeki personelle eşleşirse atanır; eşleşmeyenler önizlemede uyarı olur (önce personel eklenip aktarım tekrarlanabilir; tekrar aktarım mükerrer kayıt oluşturmaz).

### Aşama 2 kararları (08.12.2026, proje sahibiyle)
- **Mesai saatleri ayardan değiştirilebilir.** Başlangıç: hafta içi 09:00–19:00; cumartesi ve pazar mesai yok. Her gün ayrı açılıp kapatılabilir, saatleri ayrı girilir. Resmi tatil/özel kapalı günler listesi tutulur; bu günler tamamen mesai dışıdır.
- **Nöbet haftalıktır ve tek kişidir** (yedek yok). Nöbetçi o haftanın mesai dışı saatlerinin tamamından sorumludur.
- Nöbet devri: hafta, pazartesi **devir saatinde** (varsayılan 09:00, ayardan değişir) el değiştirir. Pazartesi sabah 03:00'te açılan arıza önceki haftanın nöbetçisine düşer.
- Nöbet listesi elle doldurulabilir veya sıralı personel listesiyle **otomatik dönüşümlü** üretilir; tek tek haftalar sonradan değiştirilebilir (izin/takas). Her değişiklik denetim kaydına yazılır.
- Mesai içinde arızalar havuza düşer; nöbetçinin kullanımı arıza aşamasında (4) bağlanır. Nöbetçi atanmamış haftada mesai dışı arıza yetkililere gider.
- Liftdesk'ten gelen bakım/arıza personeli adları, sistemdeki personelle **sonradan eşleştirilebilir**; eşleştirince teknisyeni boş olan asansörlere atanır. Asansör listesinden seçilenlere toplu teknisyen atanabilir.

### Aşama 3 kararları (08.12.2026, proje sahibiyle)
- **Aylık bakım listesi otomatik açılır:** her ayın 1'inde aktif (arşivde olmayan) her asansör için o ayın bakım kaydı oluşur ve asansörün bakım teknisyenine düşer. Teknisyen telefonunda "bu ay yapılacaklar" listesini görür.
- **Konum doğrulama:** teknisyen binaya **150 metreden** yakınsa "binada" sayılır; mesafe ayardan değişir. Konumu olmayan binada teknisyenin **ilk bakımdaki konumu binanın konumu olarak kaydedilir**, sonraki bakımlar buna göre kontrol edilir.
- **"Konum zorunlu" anahtarı (08.12.2026, proje sahibinin Liftdesk'teki "Bakım Konumu" alışkanlığı):** açıkken konumu alınamayan veya binadan uzak teknisyen bakım başlatamaz. Teknisyenin telefonunda konum sorunu olduğunda ofis tek tıkla geçici kapatır, iş bitince açar. Kapalıyken başlatılan bakımlar "binadan uzak" veya "konumsuz" olarak işaretlenir. Anahtar Firma ayarları > Bakım ayarları'nda ve Bakım listesi ekranının üstündedir; her değişiklik işlem geçmişine yazılır.
- **"QR zorunlu" anahtarı:** açıkken bakım yalnızca QR okutularak başlar (kodla başlatma `QR okutmadan başlatma` yetkisi ve gerekçe ister). Kapalıyken her teknisyen asansör kodunu yazarak veya listeden "Başlat" ile başlatır; bu bakımlar "QR okutulmadı" olarak işaretlenir.
- Kontrol listesindeki "—" (bu asansörde yok) seçeneği kalır; grup başındaki düğmeyle tek dokunuşta geçilir.
- Kontrol listesi Liftdesk'teki maddelerle başlar (8 grup, 56 madde); her madde Uygun / Uygun değil / Yok. Firma ayarlarından değiştirilir; değişiklik yeni başlayan bakımlara uygulanır.
- Kullanılan parçalar stok aşamasına (6) kadar elle yazılır (ad + adet); stok gelince depodan seçilecek.
- **Bakım ücreti:** her bakımda o anki bakım ücreti bakım kaydına yazılır (Liftdesk'ten gelen ücretler başlangıç değeridir). Cariye borç yazılması cari aşamasında (10) yapılır; o zaman geçmiş bakımlar da borç olarak aktarılır.

### Aşama 4 kararları (09.12.2026, proje sahibiyle)
- **SMS sağlayıcı: Verimor.** API kullanıcı adı/şifresi ve onaylı başlık repoya girmez; sunucu ortam değişkeni olarak tanımlanır. Geliştirme ve testte SMS gönderilmez, kayda yazılır.
- **Arızayı açabilenler:** uygulamaya girebilen herkes — ofis (sekreter, yönetici; web veya mobil) ve sahadaki teknisyen (telefonla bildirim gelince veya sahada QR ile). Müşteri tarafı (bina yöneticisi, görevli) müşteri portalı aşamasında (5) eklenir.
- **Havuz:** mesai içinde açık arızayı tüm teknisyenler görür, ilk "Üstlen" diyen alır; ofis isterse doğrudan birine atar. Mesai dışında arıza o haftanın nöbetçisine düşer; nöbetçi yoksa yetkililere SMS gider.
- **Mahsur kalma:** tüm teknisyenlere yüksek öncelikli uygulama içi bildirim. **Personele SMS yalnızca mesai dışında** gider (nöbetçi + ayarlarda seçilen yetkililer); mesai içinde SMS gönderilmez (09.12.2026). 5 dakika içinde üstlenilmezse uyarı tekrarlanır (mesai dışında SMS, mesai içinde uygulama bildirimi). Üstlenilince bina yöneticisine "ekip yolda" SMS'i gider.
- **Arıza formu (Liftdesk'teki gibi):** sahada QR (+ konum ayarları bakımla aynı) ile başlar; arıza kontrol listesinde sorunlu maddeler işaretlenir; asansör durumu (Çalışıyor / Parça bekliyor / Çalışmıyor) ve arıza sebebi (Kullanıcı hatası / Olağan / Olağan dışı) seçilir; parça, en fazla 3 fotoğraf, not. Arıza kontrol listesi başlangıçta Liftdesk'teki 15 maddedir, ayarlardan değişir.
- **Asansör durumu** son kapatılan arızada seçilen durumdur; açık arıza açılırken ofis "çalışmıyor" işaretleyebilir.
- **Müşteri imzası zorunlu değil** (bakımda da arızada da): gündüz apartmanlarda yönetici/görevli çoğu zaman yok.
- **"Yönetici bilgilendirildi" zorunlu** (bakımda da arızada da): teknisyen bina yöneticisini veya sorumluyu arayıp bilgi vermeden kaydı kapatamaz. Ekranda yöneticinin numarası tek dokunuşla aranır.
- **İmza alınamadıysa** bina yöneticisine SMS gider: bakım/arıza yapıldı, imzası alınamadı, formuna bağlantıdan ulaşabilir (bağlantı süreli ve tahmin edilemez). Carinin "SMS gönderilsin" ayarı kapalıysa gönderilmez. E-posta gönderimi bildirim aşamasında (11) eklenir.

### Aşama 5 kararları (09.12.2026, proje sahibiyle) — müşteri portalı
- Liftdesk'te müşteri portalı yok; tamamen yeni tasarlanır.
- **Kayıt yolları:** (1) asansördeki QR → "Kayıt ol" (kişi rolünü seçer: sakin / görevli / bina yöneticisi; o binaya bağlanır), (2) ofisin ürettiği **davet kodu** (rol ve kapsam kodda sabit). Davet kodu **bina** veya **cari** düzeyinde olabilir; cari düzeyindeki yönetici carinin tüm binalarını görür (site yönetimi, fabrika).
- **Telefon SMS koduyla doğrulanmaz**; kayıt onaylanana kadar giriş yapılamaz, onaylayan kişi kontrol eder.
- **Onay:** bina yöneticisini Artlift ofisi onaylar; görevli ve sakinleri o binanın (veya carinin) onaylı yöneticisi onaylar, **yönetici yoksa ofis** onaylar. Onaylanan kişiye SMS gider.
- **Arıza bildirimi:** bina yöneticisi, görevli ve sakin bildirebilir ("İçeride mahsur kalan var" dahil); arıza normal akışa (havuz / nöbetçi) düşer. Kayıtlı olmayan biri QR okutursa yalnızca firma adı ve telefonu görünür.
- **Görünürlük (bu aşama):** kendi binalarının asansörleri, çalışma durumu, etiket durumu, bakım ve arıza geçmişi ile formların PDF'leri. Fatura/ödeme ve teklifler ilgili aşamalarda (7, 10) eklenir.
- Müşteri kullanıcıları şirket ekranlarını görmez; yalnızca portal ekranlarını görür (yetkiler ayrı: `portal.*`).

### Aşama 6 kararları (15.12.2026) — malzeme ve stok
> Liftdesk stok ekranları ve stok Excel'i henüz gelmediği için aşağıdakiler **varsayımdır**; proje sahibi gördükten sonra değişebilir. Değişen maddeler burada güncellenir.
- **Malzeme kartı:** kod (firma içinde tekil; boş bırakılırsa sistem `MZ-0001` verir), ad, kategori (serbest), birim (adet, metre, kg, litre, takım, paket), marka/model, barkod (isteğe bağlı), kritik stok seviyesi, not. Fiyat: alış fiyatı (**iç bilgi**, yalnızca `stock.view_cost` görür), satış fiyatı ve KDV oranı (teklif aşamasında kullanılacak). Malzeme silinmez, arşivlenir.
- **Depolar:** firma kurulurken bir **Merkez Depo** açılır; istenirse başka merkez depolar eklenir. **Araç deposu** bir teknisyene bağlıdır (plaka isteğe bağlı); bir teknisyenin tek aktif araç deposu olur.
- **Hareketler** (silinmez, değiştirilemez, numarası `SH-YYYY-NNNN`): **Giriş** (alım; tedarikçi ve belge no isteğe bağlı), **Çıkış** (gerekçe zorunlu: fire, iade, kayıp vb.), **Transfer** (depodan araca, araçtan depoya, depodan depoya), **Sayım** (sayılan miktar girilir, fark hareket olarak yazılır), **Kullanım** (bakım/arıza formundan otomatik). Hatalı hareket silinmez; **iptal** edilir ve ters hareket yazılır (gerekçeli).
- **Açılış:** Liftdesk stok verisi taşınmaz. Malzeme listesi Excel şablonuyla yüklenebilir (isteğe bağlı merkez depo açılış miktarıyla); miktarlar ilk **sayım** ile girilir.
- **Saha kullanımı:** bakım ve arıza formunda parça artık listeden seçilir (teknisyenin araç stoğundakiler önce, sonra tüm katalog); seçilen parça **o teknisyenin araç deposundan** düşer, aracı yoksa merkez depodan. Listede olmayan parça yine elle yazılabilir (stoktan düşmez, ofise "kayıtsız parça" olarak görünür).
- **Eksi stok:** firma ayarıyla açılıp kapanır (varsayılan kapalı). Kapalıyken ofisteki çıkış/transfer stoğu eksiye düşüremez. **Saha formu stok yüzünden asla reddedilmez** (form çekimsiz telefonda bekliyor olabilir): kullanım yine yazılır, stok eksiye düşerse ofise uyarı gider ve stok ekranında işaretlenir.
- **Kritik stok:** bakiyesi kritik seviyenin altına düşen malzeme listede işaretlenir ve filtrelenir.
- **Kim ne görür:** ofis tüm depoları görür, hareket ve sayım yapar; alış fiyatı ve stok değeri yalnızca yetkiliye görünür. Teknisyen yalnızca **kendi aracının stoğunu** görür (salt okunur).

## 5. Modüller ve İş Kuralları

### 5.1 Bakım
- Her asansöre bakım teknisyeni **elle** atanır (bölgeye göre otomatik atama yok).
- Saha kanıtı: **QR okutma + konum doğrulama + müşteri imzası** zorunlu.
  - İmza alınamazsa "İmza alınamadı" ve zorunlu gerekçe; ayrıca raporlanır.
  - QR atlama, yetkiye bağlı ve gerekçeli.
- Bakım tamamlanınca o asansörün bakım ücreti cariye **otomatik borç** yazılır.
- Başlangıç/bitiş saati kaydedilir; çekim yokken form telefonda taslak olarak saklanır, çekim gelince gönderilir.
- Form PDF'i: portal + e-posta + WhatsApp + uygulama bildirimi (WhatsApp ayardan açılıp kapatılır).

### 5.2 Arıza
- Açabilenler: ofis (tüm asansörler) ve müşteri tarafı kullanıcılar (yalnızca kendi asansörleri).
- Atama: **havuz sistemi** (ilk üstlenen alır) + ofisten elle atama.
- Mesai dışı: **nöbet takvimi**; arızalar nöbetçi teknisyene düşer.
- Alanlar: bildiren, öncelik, açıklama, foto, "içeride mahsur kalan var" işareti.
- **Mahsur kalma:** tüm teknisyenlere yüksek öncelikli bildirim + nöbetçi ve yetkililere SMS (5 dk içinde üstlenilmezse tekrar) + bina yöneticisine "ekip yolda" bilgisi.
- Asansör durumu (çalışıyor/çalışmıyor/parça bekliyor) açık arıza kayıtlarından otomatik hesaplanır.
- Süreler ölçülür: bildirim → üstlenme → varış → çözüm; tekrar eden arıza tespiti.
- Ücretli parça gerekiyorsa **önce teklif**, onaydan sonra takılır ve cariye borç yazılır.

### 5.3 Teklifler (tek motor)
- Tipler: bakım, revizyon, tamirat, montaj, yedek parça.
- Akış: Hazırlanıyor → Gönderildi → Onaylandı/Reddedildi → İşe dönüştü.
- Onaylanan bakım teklifi sözleşmeye, revizyon/montaj teklifi iş emrine otomatik dönüşür.
- Cari kaydı olmayanlar için **aday müşteri** kaydı; kabul edilince müşteriye dönüşür.
- Revizyon: EN 81-20 madde listesi (mavi/sarı/kırmızı), müşteriye ait işler listesi, işçilik/maliyet/kâr (iç bilgi, PDF'e girmez).
- Para birimi: TL. KDV ve KDV tevkifatı desteklenir.
- Cevap gelmeyen teklifler için hatırlatma ve rapor.

### 5.4 Sözleşmeler
- Bitişi yaklaşan/biten sözleşme uyarısı ve tek tıkla yenileme teklifi.

### 5.5 Revizyon ve Montaj
- Teklif onayından sonra iş emri: adımlar, atanan ekip, kullanılan malzeme, tamamlama ve teslim.
- Montajda tahrik tipine göre son muayene formu.

### 5.6 Yıllık Denetim
- Etiket bitiş tarihi takibi ve hatırlatma (müşteri + ofis).
- Veri modeli, ileride denetim sonucu/kusur girişi ve kusurdan revizyon teklifi üretimine uygun kurulur (şimdilik kapsam dışı).

### 5.7 Malzeme ve Stok
- **Merkez depo + her teknisyenin araç stoku**; depodan araca transfer.
- Bakım/arızada kullanılan parça teknisyenin araç stoğundan düşer.
- Açılış sayımıyla başlanır (Liftdesk stok verisi taşınmaz).
- Eksi stoka izin ayarı.

### 5.8 Cari ve Muhasebe
- Cari hesap, borç/alacak, tahsilat, kasa/banka, ekstre, saha tahsilatı (personel üzerindeki tahsilat süresi aşılınca uyarı).
- Resmi muhasebe **BAYT**'ta kalır; sistem verileri BAYT'a aktarır (API veya Excel/XML — BAYT bayisinden API dokümanı bekleniyor).
- Online ödeme: iyzico veya Türkiye'de lisanslı başka bir ödeme kuruluşu.

### 5.9 Personel
- Kullanıcı ve yetki, izin/mesai takibi, avans/harcama/zimmet, performans (bakım/arıza sayısı, müdahale süresi, imzasız kapatma oranı).

### 5.10 Bildirimler
- Uygulama içi/push, e-posta, SMS, WhatsApp Business API (Meta işletme doğrulaması ve mesaj başı ücret gerekir).

### 5.11 Raporlar
- Yönetim paneli, finans, tahsilat, personel, bakım/arıza performansı; Excel çıktısı.

## 6. Veri Taşıma (Liftdesk + Excel)
- Cariler, binalar, asansörler, arşivdeki asansörler.
- Geçmiş bakım ve arıza kayıtları (Liftdesk Excel/CSV dışa aktarımı).
- Taşıma sırasında temizlik: hatalı tarihler (örn. "1.01.203"), mükerrer cariler.
- Stok verisi taşınmaz; açılış sayımı yapılır.

## 7. Geçiş Stratejisi
Kademeli. Bakım + arıza modülleri ve mobil uyumlu saha ekranları tamamlanınca bir süre Liftdesk ile paralel çalışılır, sorun yoksa Liftdesk bırakılır.

## 8. Aşama Planı

| # | Aşama |
|---|---|
| 0 | Altyapı: proje iskeleti, giriş/kayıt, rol-yetki, çoklu dil (RTL), tasarım sistemi, çok firmalı yapı |
| 1 | Cari > Bina > Asansör, harita, arşiv, Liftdesk/Excel veri aktarımı |
| 2 | Personel (kullanıcı, yetki, nöbet takvimi) |
| 3 | Aylık bakım + mobil uyumlu saha ekranı (QR, konum, imza, PDF) |
| 4 | Arıza yönetimi (havuz, mahsur kalma, SMS) |
| 5 | Müşteri portalı kayıt/onay akışı (QR/davet kodu) — **Liftdesk paralel kullanım başlar**. Liftdesk'te müşteri portalı yok; tamamen yeni tasarlanır. |
| 6 | Malzeme ve stok (merkez + araç) |
| 7 | Teklif motoru + sözleşmeler |
| 8 | Revizyon ve montaj iş emirleri |
| 9 | Yıllık denetim takibi |
| 10 | Cari, tahsilat, iyzico, BAYT aktarımı |
| 11 | Bildirim kanalları (e-posta, SMS, WhatsApp) tamamlanması |
| 12 | Personel: izin/mesai, avans/zimmet, performans |
| 13 | Raporlar ve yönetim paneli |
| 14 | iOS/Android uygulaması |
| 15 | Canlıya geçiş (sunucu Aralık 2026'da test ortamı olarak kuruldu; bu aşamada sertleştirme, sunucu dışı yedek, izleme ve veri temizliği) |

Her modül başlamadan önce ilgili Liftdesk ekran görüntüleri istenir.

## 9. Kurumsal Kimlik
- Ana renk: `#3E6CBD` (mavi) · Yazı rengi: `#231F20` (antrasit)
- Logo: Artlift (açık zemin ve mavi zemin üzerinde beyaz sürüm)
- Ürün adı şimdilik "Artlift"; firma bazında logo/renk değiştirilebilir altyapı.

## 10. Bekleyen Konular
- [x] GitHub: Claude GitHub App'in `artlift-platform` deposuna yazma izni
- [ ] BAYT API/web servis dokümanı (10. aşamadan önce)
- [ ] WhatsApp Business API için Meta işletme doğrulaması (11. aşamadan önce)
- [x] SMS sağlayıcı seçimi: Verimor (09.12.2026)
- [x] Verimor: API kullanıcı adı 908505321616, onaylı başlık Artlift (büyük-küçük harf önemli), izinli IP 92.119.79.183 (14.12.2026). API şifresi yalnızca GitHub gizli ayarında (`VERIMOR_PASSWORD`).
- [x] Sunucu: Turhost bulut sunucu, IP 92.119.79.183, SSH portu 23422 (10.12.2026). Adres: `panel.artlift.com.tr` (Turhost DNS'te A kaydı). `srv.artlift.com.tr` sunucunun teknik adıdır.
- [ ] Test sunucusu için GitHub gizli ayarları: `SERVER_ROOT_PASSWORD`, `VERIMOR_PASSWORD`, `OWNER_PHONE`, `OWNER_FIRST_PASSWORD`, `GOOGLE_MAPS_API_KEY`
- [ ] Google Cloud'da harita anahtarının alan adı kısıtlamasına `panel.artlift.com.tr` eklenmeli
- [ ] Yedeklerin sunucu dışına kopyası (Aşama 15'ten önce)
- [x] Liftdesk müşteri ve asansör dışa aktarımları (08.12.2026 alındı; repoya konmaz)
- [ ] Excel stok dosyaları ve Liftdesk stok ekran görüntüleri (Aşama 6 varsayımla başladı; gelince uyarlanır)
- [x] Liftdesk ekran görüntüleri: cari, bina, asansör kartları
- [x] Google Haritalar API anahtarı (08.12.2026 alındı; site kısıtlamalı tarayıcı anahtarı). Repoya girmez; canlı sunucuda `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` ortam değişkeni olarak tanımlanır (Aşama 15). Google Cloud'da alan adı kısıtlaması ve aylık bütçe uyarısı açık tutulmalı.
- [ ] Liftdesk'teki bakım personeli (ör. Nihat Kürşat, Onur Durdu) sisteme personel olarak eklenmeli; sonra Veri aktarımı ekranındaki "Liftdesk personelini eşleştirin" kartından eşleştirilir (aktarımı tekrarlamaya gerek yok).
- [ ] Dini bayram tarihleri her yıl Firma ayarları > Mesai saatleri > Tatil ve kapalı günler'e eklenmeli.
