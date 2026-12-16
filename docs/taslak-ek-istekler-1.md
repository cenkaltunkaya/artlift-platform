# Ek İstekler 1 — Taslak

Tarih: 16.12.2026 · Durum: **Taslak, Cenk'in onayını bekliyor** · Hazırlayan: ürün analisti

İki istek:
1. **Sahadan acil parça talebi** (teknisyen parça ister → ofis fiyatlar → müşteri onaylar → teknisyen takar).
2. **Ana sayfada "en çok arıza yapan asansörler"** (ilk 5 + "Tümünü göster" sayfası).

---

## Kısaca (Cenk için)

**1. Acil parça talebi**
- Teknisyen arıza ekranında **"Parça ekle"** der, parçayı listeden seçer (fiyat görmez), isterse fotoğraf ekler, **"Onaya gönder"** der.
- Size ve ofise **hemen sesli bildirim** gider: telefonda ve bilgisayarda. Ana sayfanın en üstünde kırmızı bir şerit çıkar: **"Sahadan acil parça talebi — teknisyen onay bekliyor"**. İş bitene kadar şerit kalkmaz.
- Yetkili kişi tek ekranda fiyatı görür (malzeme kartındaki satış fiyatı hazır gelir), gerekirse değiştirir, **"Teklifi gönder"** der.
- Bina yöneticisine SMS ve e-posta gider, bağlantıya dokunup **Onayla** der. (Müşterinin telefonuna uygulama bildirimi, iOS/Android uygulaması çıkınca — 14. aşama — gelir. O zamana kadar SMS bağlantısı aynı işi görür.)
- Müşteriye ulaşamazsanız telefonla ararsınız, ekranda **"Telefonla onay aldım"** dersiniz: **kimden** onay aldığınızı (ad) yazarsınız; sistem **kimin, ne zaman** girdiğini kendisi kaydeder. Sonradan "ben onay vermedim" denirse kayıt elinizde olur.
- Onay gelince teknisyenin telefonuna **"Onaylandı, parçayı takabilirsiniz"** bildirimi düşer. Teknisyen arızayı kapatırken parça hazır gelir, aracındaki stoktan düşer, müşteriye borç kendiliğinden yazılır.

**2. En çok arıza yapan asansörler**
- Ana sayfada bir kart: ilk 5 asansör, yanında arıza sayısı (ör. "Gül Apt. – A asansörü: 7 arıza").
- "Tümünü göster" ile tüm asansörlerin listesi: dönem, bölge, cari, teknisyen seçilebilir; mahsur kalma ve kullanıcı hatası ayrı sütunlarda. Satıra dokununca o asansörün arızaları tek tek açılır.

**Hazır olanlar:** arızadan teklif açma, teklif fiyatlama ve gönderme, portaldan onay, ofisin "müşteri onayladı" kaydı, telefonda/bilgisayarda anlık bildirim, araç stoğundan düşme, borç yazma. **Eksik olan:** bunları birbirine bağlayan "parça talebi" adımı, acil uyarı, teknisyene "onaylandı" haberi ve "en çok arıza" sayımı.

Aşağıdaki 6 soruya tek kelimeyle cevap vermeniz yeterli.

---

## A. Sorular

**Soru 1 — Onay beklerken teknisyen binadan ayrılabilsin mi?** (Evet / Hayır)
**Önerimiz: Evet.** Müşteri bazen saatlerce cevap vermiyor; teknisyen o sırada başka arızaya gidebilmeli. Arıza kapanmaz, "Parça onayı bekliyor" olarak açık kalır; onay gelince teknisyen aynı arızaya geri döner (yeni kayıt açılmaz). İsterse sahada bekler, o da serbest.

**Soru 2 — Acil parça bildirimi kimlere gitsin?** (Herkes / Yalnız ben)
**Önerimiz: Herkes** — yani teklif gönderme yetkisi olan herkes (siz + ofis). Siz sahadayken ofis fiyatlayabilsin, iş beklemesin. Biri ekranı açıp "Ben bakıyorum" dediğinde diğerlerinde "Ayşe fiyatlıyor" yazar, iki kişi aynı teklifi göndermez.

**Soru 3 — Küçük tutarlı parçada müşteri onayı atlanabilsin mi?** (Evet / Hayır)
**Önerimiz: Hayır (şimdilik).** Örneğin "500 TL altı onay gerekmez" kuralı işi hızlandırır ama faturada itiraz çıkarır ("bana sormadan taktınız"). Telefonla onay yolu zaten hızlı. İleride isterseniz ayar olarak ekleriz.

**Soru 4 — Ana sayfadaki "en çok arıza" sayımı hangi dönemi kapsasın?** (3 ay / 12 ay)
**Önerimiz: 3 ay.** Ana sayfa "şu an sorunlu olanı" göstermeli; 12 ay eski, çözülmüş sorunları öne çıkarır. "Tümünü göster" sayfasında dönemi siz seçersiniz (1 ay, 3 ay, 12 ay, bu yıl, tarih aralığı).

**Soru 5 — Sayım asansöre göre mi, binaya göre mi olsun?** (Asansör / Bina)
**Önerimiz: Asansör.** Arıza asansöre aittir; 4 asansörlü bir site, tek asansörlü apartmana göre haksız yere üstte çıkar. Satırda bina adı da yazar ("Gül Apt. – A"). "Tümünü göster" sayfasında "Binaya göre topla" düğmesi olur; ikisini de görürsünüz.

**Soru 6 — "Kullanıcı hatası" sebebiyle kapanan arızalar sayıya girsin mi?** (Girsin / Girmesin)
**Önerimiz: Girmesin**, ama ayrı sütunda görünsün. Kapıyı zorlayan sakin yüzünden asansör "arızalı" görünmesin; yine de çok kullanıcı hatası olan binayı görüp yöneticiyle konuşabilirsiniz. (Personel performansında da aynı kural var.)

---

## B. Kararlar (taslak)

### B.1 Acil parça talebi

#### Akış

```
Teknisyen sahada  ──"Onaya gönder"──▶  FİYAT BEKLİYOR  ──ofis "Teklifi gönder"──▶  MÜŞTERİ ONAYI BEKLİYOR
                                                                                        │
                                   ┌───────── müşteri portaldan Onayla ─────────────────┤
                                   ├───────── ofis "Telefonla onay aldım" ──────────────┤
                                   ▼                                                    ▼
                               ONAYLANDI ──teknisyen parçayı takıp arızayı kapatır──▶ TAKILDI
                                                                     (stoktan düşer, borç yazılır)
Yan çıkışlar: REDDEDİLDİ (müşteri/ofis), İPTAL (teknisyen veya ofis, gerekçeli)
```

#### Teknisyen tarafı (telefon)
- Arıza ekranında, arıza "sahada" (varış yapılmış) iken **"Parça ekle"** düğmesi.
- Parça seçici bugünkü seçicinin aynısıdır: önce **kendi aracındakiler** (adediyle), sonra "Arıza ve bakım listesinde göster" işaretliler, sonra tüm katalog. **Fiyat görünmez.** Listede yoksa elle yazılır ("kayıtsız parça", ofis karşılığını seçer).
- Her satır: parça, adet. Talep geneli: kısa not (isteğe bağlı, ör. "kapı dedektörü yanmış"), en fazla 3 fotoğraf (isteğe bağlı).
- Teknisyenin zaman baskısı için: **zorunlu olan yalnızca en az bir parça.** Not ve fotoğraf isteğe bağlı.
- **"Onaya gönder"** → ekranda "Gönderildi, ofis fiyatlıyor" yazar ve talebin durumu canlı görünür (Fiyat bekliyor → Müşteriye gönderildi → Onaylandı/Reddedildi).
- **Çekim yoksa** (makine dairesi): talep telefonda bekler, ekranda "Çekim gelince gönderilecek" yazar; çekim gelince bir kez gönderilir, tekrar gönderilirse ikinci talep oluşmaz.
- Bir arızada birden fazla talep olabilir (ilk parçadan sonra ikinci sorun çıkarsa).
- Ofis henüz fiyatlamadıysa teknisyen talebi **geri çekebilir** ("yanlış parça seçtim"); fiyatlandıktan sonra yalnızca ofis iptal eder.
- Soru 1 "Evet" ise: talep bekliyorken teknisyen **"Sonra döneceğim"** der; arıza "Parça onayı bekliyor" olarak açık kalır, başka arızayı üstlenebilir. Onay gelince bildirimle aynı arızaya döner, QR ile yeniden varış yapar.

#### Ofis tarafı (web ve telefon)
- **Ana sayfa şeridi** (kırmızı, en üstte): **"Sahadan acil parça talebi"** — alt satır: "{Bina} – {asansör} · {teknisyen} onay bekliyor · {kaç dakikadır}". Birden fazlaysa "3 acil parça talebi". Dokununca talep ekranı açılır. Talep fiyatlanana kadar şerit kalkmaz.
- **Bildirim:** zil + telefona/bilgisayara sesli anlık bildirim. Metin: **"Acil parça talebi · ARZ-2026-0123 · Gül Apt. A asansörü — teknisyen sahada onay bekliyor."** (Anlık bildirimde kişi adı ve telefon olmaz, Aşama 11 kuralı.) Bu bildirim **acil** sayılır: kişi kapatamaz, gece de sesli gelir. **SMS gitmez** (maliyet).
- Program açıkken ekranın köşesinde ayrıca kısa bir uyarı kutusu çıkar (hangi sayfada olursanız olun).
- **15 dakika** içinde kimse fiyatlamazsa uyarı yetkililere tekrar gider (süre firma ayarı).
- **Talep ekranı (tek ekran):** solda teknisyenin talebi (parçalar, not, fotoğraflar, asansör ve arıza bilgisi, asansörün son arızaları); sağda teklif: kalemler talepten gelir, **satış fiyatı ve KDV malzeme kartından hazır gelir**; ofis değiştirebilir, işçilik kalemi ekleyebilir (ör. "Kapı dedektörü değişim işçiliği"). Teklif tipi **Yedek parça**. Altta toplam ve tek düğme: **"Teklifi gönder"**. Gönderimden önce "SMS şu numaraya gidecek: 0532 *** ** 12" bilgisi çıkar; numara yoksa **"SMS gidemeyecek — müşteriyi telefonla arayın"** uyarısı.
- Kayıtsız parça varsa ofis önce katalogdan karşılığını seçer veya serbest kalem olarak fiyatlar.
- **"Ben bakıyorum"**: talebi açan kişinin adı diğer ofis ekranlarında görünür (iki kişi aynı anda fiyatlamasın).

#### Müşteri onayı
- **Portaldan:** bina yöneticisi (veya carinin yöneticisi) SMS/e-postadaki bağlantıdan teklifi açar, **Onayla / Reddet**. Bugünkü portal onayı aynen kullanılır; kim, ne zaman, hangi cihazdan kaydedilir. Görevli ve sakin teklif görmez (mevcut kural).
- **Müşteri telefonuna uygulama bildirimi** iOS/Android uygulamasıyla (Aşama 14) gelir. O zamana kadar SMS + e-posta bağlantısı.
- Teklif SMS'i **sessiz saatte** (21:00–08:30) bekletilir; gece nöbetinde çıkan talepte ofis/nöbetçi yetkili müşteriyi telefonla arar.
- **Ofisin "Telefonla onay aldım" kaydı** (Cenk'in örneği): teklifte **"Müşteri adına onayla"** düğmesi. Doldurulanlar:
  - **Onay veren kişinin adı** — zorunlu (ör. "Mehmet Yılmaz").
  - **Sıfatı** — Bina yöneticisi / Görevli / Cari yetkilisi / Diğer (zorunlu).
  - **Nasıl** — Telefon (varsayılan) / Yüz yüze / Yazılı / E-posta.
  - **Aranan numara** — bina kartındaki numaralardan seçilir veya yazılır (isteğe bağlı).
  - Not ve belge fotoğrafı (isteğe bağlı).
  - Sistem kendisi yazar: **kaydı giren kişi, tarih ve saat**. Bu kayıt değiştirilemez, silinemez; işlem geçmişinde ve teklif ekranında "Onay: Mehmet Yılmaz (Bina yöneticisi), telefonla · Kaydeden: Ayşe K. · 16.12.2026 14:32" şeklinde görünür.
  - Aynı şekilde **"Müşteri adına reddet"** vardır.
  - Kayıt bina yöneticisinin portalında da görünür ("Telefonla onayladınız · 16.12.2026 14:32"). E-postası varsa bilgi e-postası gider; **SMS gitmez** (maliyet kuralı).
- Bu yetki (`quote.record_decision`) **teknisyende yoktur.** Teknisyen müşteriyle sahada konuştuysa ofisi arar, ofis girer. (Bkz. C.5 risk notu.)

#### Onaydan sonra
- Teknisyene **acil anlık bildirim** + zil: **"Parça onaylandı · ARZ-2026-0123 · Gül Apt. A — değişimi yapabilirsiniz."** Kendisine atanmış arıza olduğu için kapatılamaz.
- Ofisin şeridi kapanır; talep "Onaylandı" listesine geçer.
- Arıza kapatma formunda onaylanan parçalar **hazır doldurulmuş** gelir. Teknisyen gerçekten taktığını işaretler (adedi azaltabilir; taktığı başka bir parça varsa ekler). Kapatınca parçalar **aracının deposundan** düşer (aracı yoksa merkez depodan; eksi stok kuralı Aşama 6'daki gibi: form reddedilmez, ofise uyarı).
- Arıza kapanınca bağlı onaylı teklif **"iş yapıldı"** olur ve toplamı cariye borç yazılır (mevcut Aşama 10 kuralı). Daha az parça takıldıysa ofis tutarı gerekçeyle düşürür.
- **Parça araçta yoksa:** talep ekranında teknisyenin aracındaki adet görünür. Onaylanan parça araçta yoksa ofise "Parça araçta yok — depodan transfer edin" uyarısı çıkar; ofis transfer yapar, teknisyen depodan alır.

#### Reddedilirse / cevap gelmezse
- **Reddedildi:** teknisyene bildirim: "Müşteri parçayı onaylamadı." Teknisyen arızayı parçasız kapatır; asansör durumu **"Parça bekliyor"** veya **"Çalışmıyor"** seçilir ve not zorunludur. **Güvenlikle ilgili parçada** (kapı kilidi, dedektör, fren vb.) asansörü kullanıma kapatma kararı teknisyenindir; sistem yalnızca "Çalışmıyor" seçeneğini öne getirir, zorlamaz.
- **Cevap yok:** müşteriye gönderimden **2 saat** sonra (mesai içinde) ofise "Müşteri cevap vermedi — telefonla arayın" uyarısı (süre ayar). Teklifin normal 30 günlük geçerliliği aynen kalır; 7 günlük hatırlatma da mevcut kuraldır.

#### Arızanın durumu
- Arıza listesinde ve detayında yeni rozet: **"Parça onayı bekliyor"** (fiyat bekliyor veya müşteri bekliyor iken). Ofis arıza listesinde bu rozetle süzebilir.
- Portalda bina yöneticisi ve görevli asansörü **"Parça onayı bekleniyor"** olarak görür (fiyat görmeden). Sakin yalnızca "Arızalı" görür.

#### Kabul kriterleri

1. **Verildiğinde** teknisyen bir arızada sahada (varış yapılmış), **"Parça ekle"den kapı dedektörü seçip "Onaya gönder" dediğinde**, **o zaman** talep "Fiyat bekliyor" olur; teklif gönderme yetkisi olan herkese acil anlık bildirim gider ve ana sayfalarında kırmızı "Sahadan acil parça talebi" şeridi görünür.
2. **Verildiğinde** teknisyen parça seçicisini açtı, **o zaman** yanıtta hiçbir fiyat, maliyet veya tutar yer almaz; talep ekranında da göremez.
3. **Verildiğinde** teknisyen makine dairesinde çekimsiz, **"Onaya gönder" dediğinde**, **o zaman** talep telefonda bekler ve "Çekim gelince gönderilecek" yazar; çekim gelince bir kez gönderilir, aynı talep tekrar gönderilirse ikinci kez oluşmaz.
4. **Verildiğinde** talep "Fiyat bekliyor", **ofis talep ekranını açtığında**, **o zaman** kalemler talepten, satış fiyatları ve KDV malzeme kartından dolu gelir; ofis fiyatı değiştirip işçilik ekleyebilir ve tek düğmeyle gönderir.
5. **Verildiğinde** binada yönetici telefonu kayıtlı değil, **ofis "Teklifi gönder" dediğinde**, **o zaman** "SMS gidemeyecek — müşteriyi telefonla arayın" uyarısı çıkar; teklif yine gönderilmiş sayılır.
6. **Verildiğinde** talep 15 dakikadır fiyatlanmadı, **o zaman** yetkililere bir kez tekrar uyarı gider.
7. **Verildiğinde** bina yöneticisi teklifi portaldan onayladı, **o zaman** teknisyene "Parça onaylandı" acil bildirimi gider, ofis şeridi kapanır ve arızanın rozeti kalkar.
8. **Verildiğinde** ofis müşteriyi telefonla aradı, **"Müşteri adına onayla" dediğinde ve onay verenin adını boş bıraktığında**, **o zaman** kaydedemez. Ad ve sıfat girilince teklif "Onaylandı" olur; onay veren, yol (telefon), kaydeden kişi, tarih ve saat işlem geçmişine yazılır ve değiştirilemez.
9. **Verildiğinde** teknisyen rolündeki kullanıcı, **"Müşteri adına onayla"yı çağırmaya çalıştığında**, **o zaman** 403 alır.
10. **Verildiğinde** teklif onaylandı, **teknisyen arızayı kapatırken**, **o zaman** onaylı parçalar formda dolu gelir; kapatınca aracının deposundan düşer ve teklif toplamı cariye bir kez borç yazılır.
11. **Verildiğinde** onaylanan parça teknisyenin aracında yok, **o zaman** ofise "Parça araçta yok" uyarısı gider; teknisyen yine de arızayı kapatabilir (stok eksiye düşer, Aşama 6 kuralı).
12. **Verildiğinde** müşteri reddetti, **o zaman** teknisyene bildirim gider; arıza parçasız kapatılabilir, not zorunludur ve borç yazılmaz.
13. **Verildiğinde** Soru 1 "Evet" ve talep onay bekliyor, **teknisyen "Sonra döneceğim" dediğinde**, **o zaman** arıza açık kalır, "Parça onayı bekliyor" rozetiyle görünür; teknisyen başka arıza üstlenebilir ve onaydan sonra aynı arızaya QR ile yeniden varış yapar.
14. **Verildiğinde** bina yöneticisi portalda asansörü açtı, **o zaman** "Parça onayı bekleniyor" durumunu görür; görevli de görür, sakin yalnızca "Arızalı" görür; hiçbirinin yanıtında maliyet ve iç not yoktur.

#### Kapsam dışı
- Müşterinin telefonuna uygulama bildirimi (Aşama 14, iOS/Android).
- Tedarikçiden parça siparişi, parça rezervasyonu.
- Belli tutarın altında onaysız takma (Soru 3 "Evet" olursa ayar olarak eklenir).
- Telefon görüşmesinin ses kaydı.
- Teknisyenin fiyat görmesi veya müşteriye sahada fiyat söylemesi.
- Bakım formundan parça talebi (bu taslak yalnızca arıza için; aynı yapı sonra bakıma da açılabilir).

### B.2 En çok arıza yapan asansörler

#### Ana sayfa kartı
- Başlık: **"En çok arıza yapan asansörler"**, alt satırda dönem ("son 3 ay").
- İlk **5** satır: sıra, "{Bina} – {asansör adı/kodu}", arıza sayısı; içinde mahsur kalma varsa küçük kırmızı "2 mahsur" etiketi; açık arızası varsa "açık" etiketi.
- Altta **"Tümünü göster"** (5'ten az asansör olsa da görünür; boş dönemde "Bu dönemde arıza yok").
- Satıra dokununca o asansörün arıza listesi açılır.
- Kartı **arıza görme yetkisi olan** (ofis, yetkili) görür. Teknisyen görmez.

#### Sayım kuralları
- Sayılan: dönem içinde **açılan** arızalar. **İptal edilen arızalar sayılmaz** (yanlış açılan, mükerrer).
- "Kullanıcı hatası" ile kapananlar: Soru 6'ya göre (önerimiz: toplama girmez, ayrı sütunda).
- Henüz kapanmamış arızanın sebebi belli değildir; toplama girer.
- Mahsur kalma ayrı sayılır ve gösterilir (toplamın içindedir).
- Arşivdeki asansörler varsayılan olarak listede yoktur (süzgeçle açılır).
- Eşit sayıda olanlar: önce mahsur sayısı fazla olan, sonra son arızası daha yeni olan üstte.

#### "Tümünü göster" sayfası
- **Süzgeçler:** dönem (1 ay / 3 ay / 12 ay / bu yıl / tarih aralığı), bölge, cari, bina, bakım teknisyeni, yalnız mahsur kalmalı, arşivdekileri de göster.
- **Sütunlar:** sıra, asansör (kod + ad), bina, cari, bölge, **toplam arıza**, mahsur kalma, olağan, olağan dışı, kullanıcı hatası, açık arıza, son arıza tarihi, bakım teknisyeni, asansör durumu (çalışıyor / çalışmıyor / parça bekliyor).
- **"Binaya göre topla"** düğmesi: aynı tablo bina satırlarıyla (binadaki asansör sayısı ayrıca yazılır).
- Sütun başlığına dokununca sıralanır. Tüm asansörler listelenir (arızası 0 olanlar en sonda, "0 arıza olanları gizle" seçeneğiyle).
- **"En detayına kadar":** satıra dokununca o asansörün o dönemdeki **arıza listesi** açılır (mevcut arıza listesi, asansör + dönem süzgeci dolu); oradan her arızanın formu, fotoğrafları, kullanılan parçaları, teknisyeni ve süreleri açılır.
- Telefonda tablo yerine kart listesi görünür (asansör, bina, toplam, mahsur).
- **Excel çıktısı** 13. aşamada (raporlar) eklenir; bu sayfa o aşamada raporlar menüsüne de bağlanır.

#### Kabul kriterleri
1. **Verildiğinde** son 3 ayda A asansörü 7, B asansörü 4 arıza yaptı ve A'nın arızalarından 1'i iptal edildi, **ana sayfa açıldığında**, **o zaman** A 6, B 4 arızayla bu sırada görünür.
2. **Verildiğinde** C asansörünün 5 arızasından 3'ü "Kullanıcı hatası" ile kapandı ve Soru 6 "Girmesin", **o zaman** C'nin toplamı 2'dir; "Tümünü göster" sayfasında kullanıcı hatası sütununda 3 görünür.
3. **Verildiğinde** dönemde 12 asansör arıza yaptı, **o zaman** ana sayfa kartında yalnız ilk 5 görünür; "Tümünü göster" ile tüm asansörler listelenir.
4. **Verildiğinde** ofis "Tümünü göster" sayfasında dönemi 12 ay ve bölgeyi "Nilüfer" seçti, **o zaman** yalnız o bölgenin asansörleri, 12 aylık sayılarla listelenir.
5. **Verildiğinde** ofis bir satıra dokundu, **o zaman** o asansörün aynı dönemdeki arızaları listelenir; listedeki sayı ile satırdaki toplam aynıdır.
6. **Verildiğinde** "Binaya göre topla" seçildi, **o zaman** 2 asansörlü bir binanın satırında iki asansörün toplamı ve "2 asansör" yazar.
7. **Verildiğinde** teknisyen rolündeki kullanıcı ana sayfayı açtı, **o zaman** kart görünmez; sayfanın adresini doğrudan açarsa 403 alır.

#### Kapsam dışı
- Arızaların parçaya/maddeye göre analizi ("en çok hangi parça bozuluyor") — 13. aşamada önerilir.
- Grafik/çizelge görünümü, Excel çıktısı (13. aşama).
- Asansör başına arıza maliyeti ve kârlılık (maliyet yetkisiyle, 13. aşama).
- Otomatik "bu asansör çok arıza yapıyor, revizyon teklifi ver" önerisi (ileride düşünülebilir).

---

## C. Ekip notları

### C.1 Mevcut durum (kod incelemesi, 16.12.2026)

**Hazır ve yeniden kullanılacak:**
- `POST /quotes/from-fault/:faultId` (`quote.service.ts › fromFault`): arızadan PARTS/REPAIR taslak teklif; `quote.faultId` bağı var. Ofis arıza detayında "Parça teklifi hazırla" düğmesi var (`apps/web/src/app/(panel)/faults/[id]/page.tsx`).
- Teklif kalemi malzeme kartından satış fiyatı/KDV ile dolar; `send` → `QUOTE_SENT` SMS + PDF'li e-posta (bina yöneticisi, cari ayarı, sessiz saat); `sendPreview` "SMS gidecek mi, hangi numaraya" bilgisini zaten veriyor.
- Portal onayı: `portalDecide` (karar veren, zaman, cihaz, IP). Ofis kararı: `POST /quotes/:id/decision` (`recordDecision`; `quote.record_decision`; kanal PHONE/WRITTEN/EMAIL/IN_PERSON, not, belge, `decidedById`, `decidedAt`, IP, audit).
- Arıza kapanınca bağlı onaylı teklif borcu: `account.chargeFaultQuotesSafe` → `chargeQuoteTx` (teklif CONVERTED + `workDoneAt`).
- Saha parça seçici `GET /stock/parts` (`stock.service.ts › parts`): araç stoğu önce, **fiyat dönmüyor**. Kullanım: `stock.recordUsage` (FAULT kaynaklı, araç deposu, eksi stok kuralı).
- Bildirim: `notifyUsers` (zil + web push, aynı işlemde), kategoriler `URGENT_FAULTS` (kilitli) / `MY_WORK` / `OFFICE_ALERTS`; `isUrgentNotification`. `usersWithPermission`.
- Ana sayfa `DashboardOverview` (`apps/web/src/components/dashboard/overview.tsx`): kutucuklar + "dikkat gerektirenler" listesi; yeni kart ve şerit buraya eklenir (tasarım biriminin özet paneli düzeniyle uyumlu).
- Arıza listesi `elevatorId` süzgeci var; `recentCounts` (son 30 gün, asansör başı, iptaller hariç) tekrar eden arıza için var — sayım mantığı genelleştirilebilir.

**Eksikler / boşluklar:**
1. **Parçalar yalnızca kapatmada yazılıyor** (`completeFaultSchema.parts`). Açık arızada `fromFault` boş kalemli teklif açar → teknisyenin kapanmadan önce parça bildirebileceği bir kayıt yok.
2. **Teknisyenin talep gönderme ucu ve izni yok.** Aşama 7'deki "teknisyen teklif gerekiyor notu + fotoğraf gönderir" kuralı kodda yok (fault servisinde teklif notu bulunmuyor).
3. **Arıza durumu yok:** `FAULT_STATUSES` içinde onay bekleme yok; `RUN_STATES.WAITING_PARTS` yalnızca kapanışta seçiliyor. Teknisyenin "sonra döneceğim" ile sahadan ayrılması (IN_PROGRESS → ASSIGNED, varış bilgisi korunarak) yok; mevcut `undoArrive` varış bilgisini siliyor, bu iş için kullanılamaz.
4. **Teknisyene karar bildirimi yok:** `portalDecide` ve `recordDecision` yalnızca hazırlayan + `quote.send` sahiplerine `quote.decided` (OFFICE_ALERTS, acil değil) gönderiyor; `recordDecision` hiç bildirim göndermiyor.
5. **Telefonla onayda "onay veren kişi" alanı yok:** yalnızca kanal + serbest not. Kaydeden (`decidedById`) ve zaman var; onay verenin adı/sıfatı yapısal değil.
6. **Acil parça bildirim türü, şerit, 15 dk tekrar uyarısı, "ben bakıyorum" kilidi yok.**
7. **Onaylı parçaların kapanış formuna ön doldurulması yok.**
8. **"En çok arıza" için uç ve ekran yok;** arıza listesinde tarih aralığı ve sebep süzgeci yok.
9. Portal kullanıcılarına anlık bildirim yok (Aşama 11 kapsam dışı, Aşama 14).

### C.2 Veri modeli değişiklikleri (öneri)
- **Yeni tablo `fault_part_request`:** `id`, `tenant_id`, `fault_id`, `requested_by_id`, `requested_at` (telefondaki an), `received_at`, `client_request_id` (tekil; çevrimdışı tekrar gönderim), `note`, `photo_file_ids[]`, `status` (`AWAITING_PRICE` / `QUOTED` / `APPROVED` / `REJECTED` / `WITHDRAWN` / `CANCELLED` / `INSTALLED`), `quote_id` (null olabilir), `claimed_by_id` + `claimed_at` ("ben bakıyorum"), `escalated_at`, `cancel_reason`, `version`, zaman damgaları.
- **Yeni tablo `fault_part_request_line`:** `material_id` (null → kayıtsız parça), `name`, `quantity numeric(18,3)`, `unit`. **Fiyat sütunu yok.**
- Teknisyenin talebi değiştirilemez kayıt olarak kalır; ofisin fiyat/kalem değişiklikleri teklif tarafında (revizyonlarla) yaşar. Durum, bağlı teklifin durumundan güncellenir (send/decide/cancel/revise sırasında aynı işlem içinde).
- **`quote` tablosuna:** `decision_by_name` (text), `decision_by_role` (enum: BUILDING_MANAGER / CARETAKER / CUSTOMER_CONTACT / OTHER), `decision_phone` (text, isteğe bağlı), `urgent` (bool; talepten açılanlar). `quoteDecisionSchema`'ya ad + sıfat eklenir: kanal PHONE/IN_PERSON iken **zorunlu**. Mevcut ofis kararları için alanlar boş kalır.
- **`fault` tablosuna:** `awaiting_parts` (bool, hızlı süzgeç/rozet için; talep durumlarından türetilir) ve "sonra dönerim" için `left_site_at` (varış verisi silinmeden). Durum listesine yeni değer eklemek yerine rozet önerilir: mevcut OPEN/ASSIGNED/IN_PROGRESS mantığına (havuz, nöbet, süre ölçümü) dokunmamak için.
- **Sayım için:** `fault(tenant_id, created_at, elevator_id)` dizini; sorgu `status <> 'CANCELLED'`, sebep ve mahsur ayrımıyla `GROUP BY elevator_id` (bina modu `GROUP BY building_id`). Ana sayfa sorgusu 5 satır + kısa önbellek (1–5 dk).
- Belge numarası gerekmez (talep, arıza numarası ile anılır). Para alanı eklenmiyor.

### C.3 Yetkiler
- **Yeni `fault.request_parts`** (teknisyen şablonu; kapsam: yalnızca kendisine atanmış ve sahada olduğu arıza). Talep yanıtı fiyatsız ayrı DTO.
- **Yeni `fault.parts_request.manage`** veya mevcut `quote.create` + `quote.send` ile fiyatlama (öneri: mevcut izinler yeter; talep listesi `quote.create` ile görülür, bildirim `quote.send` sahiplerine gider).
- Müşteri adına onay: mevcut `quote.record_decision` (ofis + yetkili). Teknisyende yok.
- "En çok arıza" kartı ve sayfası: `fault.read`. Yeni izin gerekmiyor. Teknisyende 403.
- Portal: bina yöneticisi/görevli asansörde "Parça onayı bekleniyor" durumunu görür; teklif yalnız `portal.quote`.
- Zorunlu yetki testleri: teknisyen parça seçici ve talep yanıtında fiyat yok; teknisyen başkasının arızasına talep açamaz (404); teknisyen `decision` çağıramaz (403); teknisyen sayım ucuna erişemez (403); görevli teklifi göremez (403).

### C.4 Bildirim türleri (Aşama 11 tablosuna eklenecek)
| Olay | Kanal | Alıcı | Kategori |
|---|---|---|---|
| `fault.parts_requested` | Zil + push (acil) + ana sayfa şeridi + açık ekranda uyarı kutusu | `quote.send` sahipleri (Soru 2'ye göre) | `URGENT_FAULTS` (kilitli) |
| `fault.parts_request_escalated` (15 dk) | Zil + push (acil) | Arıza ayarlarındaki yetkililer | `URGENT_FAULTS` |
| `fault.parts_approved` | Zil + push (acil) | Arızanın teknisyeni | `URGENT_FAULTS` |
| `fault.parts_rejected` | Zil + push | Arızanın teknisyeni | `MY_WORK` |
| `fault.parts_customer_silent` (2 saat) | Zil + push | Teklifi gönderen + ofis | `OFFICE_ALERTS` |
| Ofisin müşteri adına kaydı | E-posta (varsa) + portalda görünür | Bina yöneticisi | — (SMS yok) |
| `QUOTE_SENT` | SMS + e-posta (mevcut, sessiz saate tabi) | Bina yöneticisi | — |

`isUrgentNotification` ve `notificationCategory` güncellenir; push metninde kişi adı/telefon yok (yalnızca arıza no + bina/asansör). Çeviri anahtarları tr/en.

### C.5 Riskler ve dikkat
- **Telefonla onay itirazı:** en güçlü kanıt yapısal kayıt (ad, sıfat, numara, kaydeden, zaman). Ofisin müşteri adına onayından sonra yöneticiye bilgi SMS'i göndermemek maliyet kuralından geliyor; itiraz yaşanırsa bu SMS'in açılması (ayar) düşünülmeli — Cenk'e ileride sorulabilir.
- **Kimin onayı geçerli:** portalda yalnız bina yöneticisi onaylayabiliyor; telefonda ofis "görevli" sıfatıyla da girebiliyor. Bu bilinçli bir esneklik; sıfat kaydedildiği için sonradan görülebilir.
- **Bina yöneticisinin portal hesabı yoksa** SMS bağlantısı giriş ekranında takılır. Başlangıçta portal kayıtlı yönetici az olacak; gerçekte çoğu onay telefon yoluyla gelecek. "Onay için tek kullanımlık, girişsiz bağlantı" ileride ele alınabilir (güvenlik değerlendirmesi gerekir; bu taslağın kapsamında değil).
- **Çifte borç:** aynı arızaya iki onaylı teklif olursa kapanışta ikisi de borç yazar (bugünkü davranış). Talep başına tek teklif kuralı + revizyon zinciri korunmalı.
- **Kapanış sırası:** teknisyen arızayı onaydan **önce** kapatırsa teklif otomatik "iş yapıldı" olmaz, ofisin "onaylı işler" listesinde kalır. Talep bekliyorken kapatma uyarı vermeli ("Parça talebi onay bekliyor; parçasız mı kapatıyorsunuz?").
- **Çevrimdışı:** talep gönderimi ve kapanış ayrı kuyruk kayıtlarıdır; sıralama korunmalı (talep sunucuya ulaşmadan kapanış gelirse talep kapalı arızaya düşer → reddedilmez, ofise "geç gelen talep" olarak görünür).
- **Gece nöbeti:** acil push sesli gelir; ofis kimse yoksa yalnızca yetkili (Cenk) uyanır. Soru 2 "Herkes" olsa bile gece yalnızca nöbet sorumlusu yetkililere gitmesi ayrıca değerlendirilebilir.
- **Liftdesk:** bu iki iş için Liftdesk ekran görüntüsü istenmedi; Liftdesk'te benzer bir "parça onayı" veya "arıza istatistiği" ekranı varsa fikir için istenebilir.
- **Aşama 13 ilişkisi:** "en çok arıza" sayfası raporlar aşamasının ilk parçasıdır; Excel çıktısı ve grafikler orada eklenir, sorgu ve süzgeçler orada yeniden kullanılır.
- **Doküman:** onaydan sonra kararlar `docs/01-gereksinimler.md`'ye (Aşama 4/7 eki ve 13'e not), bildirim satırları Aşama 11 tablosuna, bekleyen işler `docs/03-yapilacaklar.md`'ye işlenir.
