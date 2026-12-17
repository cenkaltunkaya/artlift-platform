# Yapılacaklar Listesi

Proje sahibinin ve Claude'un bekleyen işleri. **Tek doğruluk kaynağı budur**: her iş verildiğinde buraya eklenir, bitince işaretlenir.
Proje sahibi "bana düşen işler", "sıradaki işler", "yapacaklarım" gibi bir şey sorduğunda bu liste madde madde verilir.
İşaretler: 📱 telefondan yapılabilir · 💻 bilgisayar gerekir.

## Sahibin yapacakları

### Şimdi
- [ ] 📱 **Personel > Ata Test Altunkaya: şifreyi sıfırla, rolüne Yetkili (yönetici) ekle ve geçici şifreyi Claude'a yaz.** (Hesap şu an teknisyen rolünde; teklif/sözleşme ve ayar ekranlarını görmüyor.) Canlı uçtan uca testler (Aşama 6, 7) ve tasarım biriminin canlı kontrolleri bunu bekliyor.
- [ ] 📱 Firma ayarları > Logo: logoyu bir kez yeniden yükle (beyaz kenarlar artık otomatik kırpılıyor)
- [ ] 📱 Giriş ekranında "Şifremi unuttum" ile SMS'i dene; kod **Artlift** başlığıyla geldi mi, Claude'a yaz (giriş yaptıktan sonra Firma ayarları > SMS denemesi düğmesi de var)
- [ ] 📱 İlk girişi yap (GitHub'a girilen telefon + geçici şifre), kalıcı şifreni belirle
- [ ] 📱 Google Cloud'da harita anahtarının izinli adreslerine `panel.artlift.com.tr/*` ekle (telefondan Google Cloud Console uygulaması veya tarayıcı)
- [ ] 📱 Bir bina kartında haritayı dene (açılıyor mu)
- [ ] 📱 Firma ayarları > Arıza ayarları: "Mahsur kalmada SMS alacak yetkililer"i seç
- [ ] 📱 Firma ayarları > Mesai saatleri: 2027 dini bayram tarihlerini ekle (her yıl tekrar)
- [ ] 📱 Firma ayarları: telefon, adres, e-posta, vergi dairesi ve vergi no alanlarını doldur (şu an boş; teklif ve form PDF'lerinin başlığında yalnız firma adı çıkıyor)
- [ ] 📱 GitHub'da `claude/teshis-sms` dalını sil (isteğe bağlı, zararsız)

### Aşama 6 (stok) için — modül canlıda, kararlar onaylandı (16.12.2026)
- [x] 📱 Liftdesk stok ekranları (16.12.2026 geldi; eksik alanlar eklendi)

### Aşama 14 (iOS ve Android uygulaması) için — kararlar onaylandı (18.12.2026)
- [x] 📱 8 soruyu cevapla (18.12.2026, hepsi onaylandı)
- [ ] 📱/💻 **D-U-N-S numarası başvurusu — ilk yapılacak iş.** Şirketin ücretsiz uluslararası kimlik numarası; Apple ve Google şirket hesabı bunu istiyor. 1–2 hafta sürebiliyor. Apple'ın D-U-N-S sorgulama sayfasından telefonla da yapılabilir. Şirket şahıs şirketiyse Claude'a yazın: o zaman Apple hesabı sizin adınıza kişisel açılır.
- [ ] 📱 Teknisyenlerin telefonlarının **marka/model listesi** (şirket telefonu mu, kişisel mi; Huawei var mı). Google servisi olmayan telefona acil durumda SMS de gidecek.
- [ ] 📱 **Liftdesk mobil uygulamasının ekran görüntüleri** (teknisyen ekranları; varsa müşteri ekranları). Fikir için, kopya yok.
- [ ] 📱 **Deneme telefonları ve kişiler** (2 haftalık iç deneme): sizin telefonunuz + iPhone kullanan bir teknisyen + Android kullanan bir teknisyen + gönüllü bir bina yöneticisi. İsimlerini Claude'a yazın.
- [ ] 📱 **Avukata** (mevcut KVKK işiyle birlikte): uygulamanın gizlilik politikası, hesap silme sayfası metni ve saklama süreleri; KVKK aydınlatma metnine mobil uygulama, anlık bildirim, konum (yalnız iş anında), kamera ve yurt dışı aktarım (Apple, Google, Expo bildirim servisi) maddeleri. Mağazaya gönderimden önce şart. Metin taslaklarını ekip hazırlar.
- [ ] 📱 **Destek adresi:** mağazada görünecek destek e-postası (ör. destek@artlift.com.tr) ve gizlilik sayfası adresi (ör. artlift.com.tr/gizlilik) için karar.
- [ ] 📱 **Mağaza görsellerini onayla:** uygulama simgesi (mevcut logodan), iPhone ve Android ekran görüntüleri, Google tanıtım görseli, kısa ve uzun açıklama (TR + EN). Tasarım birimi hazırlayıp telefonunuza gönderir.
- [ ] 💻 **Apple Developer hesabı** (şirket adına, 99 $/yıl, her yıl yenilenir): D-U-N-S gelince. İmza yetkisi olan kişi açar; Apple kimliğinde iki adımlı doğrulama açık olmalı, şirketin web sitesi gerekir. Onay birkaç gün sürer.
- [ ] 💻 **Google Play geliştirici hesabı** (şirket/kuruluş adına, bir kez 25 $): kimlik ve adres doğrulaması, birkaç gün.
- [ ] 💻 **Firebase projesi** (ücretsiz, Android bildirimleri için): proje açıp Claude'un ekibini davet edin; anahtar dosyası sohbete yazılmaz, ekip doğrudan bildirim servisine yükler.
- [ ] 💻 **Expo hesabı** (uygulamanın bulut derlemesi; Mac gerekmez; ücretsiz katman çoğunlukla yeter, gerekirse aylık ~19 $): hesabı şirket e-postasıyla açın, Claude'un ekibini ekleyin.
- [ ] 💻 **Apple bildirim anahtarı:** Apple hesabı açılınca ekip adım adım yönlendirir (süresizdir). Anahtar gizli ayara girer, sohbete yazılmaz.
- [ ] 💻 **Apple kritik uyarı izni başvurusu** (mahsur kalma bildiriminin sessizde de çalması için): ekip metni hazırlar, siz Apple hesabından gönderirsiniz. Haftalar sürebilir, onay garantisi yok; onaylanmazsa SMS emniyeti aynen sürer.
- [ ] 📱 **Aşama sonunda:** teknisyenlerin telefonuna sahada birlikte kurulum, bildirim izinlerinin açılması (Android'de "Acil arızalar" için rahatsız etme izni, iPhone'da kritik uyarı izni geldiyse o).
- Bu aşamayı etkileyen, önceki aşamalardan bekleyenler: e-posta servisi hesabı (müşteri e-postaları), KVKK aydınlatma metninin avukat kontrolü; Claude tarafında VAPID anahtarları (web bildirimi yedek olarak kalıyor).

### Aşama 13 (raporlar ve yönetim paneli) için
- [x] 📱 8 soruyu cevapla (17.12.2026, hepsi onaylandı)
- [ ] 📱/💻 Liftdesk'te rapor ekranı varsa (ör. "Raporlar" menüsü, Excel çıktısı) ekran görüntüleri; yoksa "yok" demesi yeterli.
- [ ] 📱 Muhasebeci/mali müşavirle: panelde "ciro"nun KDV hariç gösterilmesi uygun mu; puantajın Excel mi PDF mi istendiği (Aşama 12 listesinde zaten var, bu aşamada kesinleşmeli).
- [ ] 📱 Avukata (mevcut KVKK işiyle birlikte): toplu dışa aktarılan müşteri listeleri için iç kural ("şirket dışına paylaşılmaz"), indirme kayıtlarının saklama süresi, bina yöneticisine giden aylık özetteki teknisyen adının aydınlatma metnine eklenmesi.
- [ ] 💻 E-posta servisi hesabı (Aşama 11'den bekliyor): zamanlanmış özet ve müşteri aylık özet e-postası buna bağlı. Kurulmazsa bu iki özellik yalnız ekranda çalışır.
- [ ] 📱 Malzeme kartlarında **alış fiyatlarının** dolu olması (malzemeler zaten "program bitince elle girilecekler" listesinde): boş alış fiyatı kârlılıkta "maliyet eksik" olarak görünür.
- [ ] 📱 Cariler girilirken bakım sözleşmelerinin (ücretleriyle) girilmesi: asansör başı gelir ve kârlılık buna dayanır.
- [x] 💻 (Claude) Sunucu tarafı: panel, raporlar, Excel/PDF, indirme geçmişi, aylık özet, haftalık özet (17.12.2026).
- [ ] 💻 (Claude) Web ekranları: Raporlar menüsü, panel, yeni rapor sayfaları, "Excel'e aktar" düğmeleri, indirme geçmişi, portal aylık özet.

### Aşama 12 (personel: izin, mesai, avans, zimmet, performans) için
- [x] 📱 8 soruyu cevapla (16.12.2026, hepsi onaylandı)
- [ ] 📱 Her personel için işe giriş tarihi, (aynı işverende önceki çalışma varsa) kıdem başlangıcı, doğum tarihi ve **bugünkü kalan izin günü** — mali müşavirden veya özlük dosyasından. Program bitince elle girilecekler listesine eklenebilir.
- [ ] 📱 Mali müşavirle: izin sayımında cumartesi, haftalık çalışma süresi ve ara dinlenme, fazla mesai ve nöbet ücreti uygulaması, avans kesintisinin bordroda gösterilişi, puantajı hangi biçimde istediği.
- [ ] 📱 Avukata (mevcut KVKK işiyle birlikte): çalışan aydınlatma metni, fazla çalışma onay yazısı, VERBİS gerekliliği, saklama süreleri.
- [ ] 📱 Mevcut zimmet listesi: aletler ve ölçü cihazları (kalibrasyon tarihleriyle), araç plakaları (muayene/sigorta/kasko tarihleriyle), şirket telefonları, iş güvenliği malzemeleri. Program bitince elle girilecek.
- [ ] 📱 personelin MYK belgesi, İSG eğitimi ve ehliyet bitiş tarihleri.
- [ ] 📱/💻 Liftdesk'te personel, izin veya zimmet ekranı varsa ekran görüntüleri (yoksa "yok" demen yeterli).

### Aşama 11 (bildirim kanalları: e-posta, SMS, anlık bildirim, WhatsApp) için
- [x] 📱 8 soruyu cevapla (16.12.2026, hepsi onaylandı)
- [ ] 💻 E-posta servisi hesabını aç (soru 1 "Servis" ise; ekip adım adım tarif eder; kart bilgisi gerekebilir). Anahtar GitHub gizli ayarına girilir, sohbete yazılmaz.
- [ ] 📱 Turhost DNS: ekibin vereceği SPF, DKIM, DMARC kayıtlarını ekle. Önce mevcut DNS kayıtlarının ekran görüntüsünü gönder (alan adında e-posta kullanılıyor mu görmek için).
- [ ] 📱 Firma ayarlarına ofis e-posta adresini yaz (müşteri "yanıtla" deyince buraya gelir).
- [ ] 💻 Meta işletme doğrulaması (WhatsApp; soru 3 "Sonra" ise acelesi yok ama uzun sürebildiği için erken başlanması iyi olur).
- [ ] 📱 Avukata: aydınlatma metnine iletişim maddesi + bilgilendirme/ticari ayrımı.
- [ ] 📱 Paralel dönemde Liftdesk'in müşteriye SMS gönderip göndermediğini bildir.
- [ ] 📱 Aşama bitince: teknisyenlerin telefonunda bildirim iznini sahada birlikte aç (özellikle iPhone'larda ana ekrana ekleme).

### Aşama 10 (cari, tahsilat, online ödeme, BAYT) için
- [x] 📱 8 soruyu cevapla (16.12.2026; 6. madde: BAYT bakiye Excel'i Açılış Fişi olarak yüklenecek)
- [ ] 📱/💻 iyzico üye işyeri başvurusu (vergi levhası, imza sirküleri, IBAN; sitede mesafeli satış/iade/KVKK sayfaları istenir). Canlı anahtarlar GitHub gizli ayarına girilir, sohbete yazılmaz.
- [ ] 💻 BAYT bayisinden API/web servis dokümanı; olmazsa BAYT'ın içe aldığı örnek Excel/XML (fatura, tahsilat, cari kartı)
- [ ] 📱 Muhasebeciyle: "KDV ekle" kapalı carilerin durumu ve tevkifat uygulanan kurumsal cariler
- [ ] 📱 Banka hesap listesi (banka, IBAN, BAYT muhasebe kodu) ve BAYT hizmet kodları (bakım, tamirat, revizyon, montaj)
- [ ] 📱/💻 Liftdesk cari, tahsilat ve ekstre ekran görüntüleri (varsa)

### Aşama 8 (revizyon + montaj iş emri) için
- [x] 📱 8 soruyu cevapla (16.12.2026, hepsi onaylandı)
- [ ] 📱/💻 Liftdesk revizyon/montaj ekranları ve örnek bir teslim tutanağı (varsa)

### Aşama 7 (teklif + sözleşme) için — kararlar onaylandı (16.12.2026)
- [ ] 📱 Firma ayarları > Teklif ayarları: teklif tiplerine göre şartlar metnini yaz (PDF'in altına basılır)
- [ ] 📱/💻 Liftdesk teklif ekranlarının görüntüleri: teklif listesi, teklif hazırlama, teklif PDF'i, sözleşme kartı
- [ ] 💻 Örnek bir bakım, revizyon ve yedek parça teklifi PDF'i (Liftdesk'ten veya Word'den)

### En son: program bitince elle girilecek veriler (16.12.2026 kararı)
Sahip bu verileri dosyadan yüklemeyecek; program tamamlanınca tek tek elle girecek. Bunlar girilmeden de geliştirme sürer; bir aşama gerçekten bu veriye takılırsa Claude ayrıca haber verir.
- [ ] 📱/💻 Cariler (müşteriler) ve binalar
- [ ] 📱/💻 Asansörler (Liftdesk dosyası yüklenmeyecek)
- [ ] 📱/💻 Malzemeler ve açılış stok miktarları (Excel yüklenmeyecek; malzeme kartından tek tek, miktarlar Stok > Sayım ile)
- [ ] 📱 Personel: Liftdesk teknisyenleri (Nihat Kürşat, Onur Durdu vb.)
- [ ] 📱 Teknisyenlere araç deposu (Stok > Depolar > Yeni depo > Araç deposu)
- [ ] 📱 Bakım sözleşmeleri (Sözleşmeler > Yeni sözleşme; Liftdesk'ten otomatik üretim kullanılmayacak)
- [ ] 💻 Cariler girildikten sonra BAYT'tan güncel cari bakiyeleri Excel'i alınıp Cari ve tahsilat > Açılış Fişi yükle ekranından yüklenecek (Claude eşleştirmeye yardım eder)
- [ ] 📱 Carileri girerken "Cari kodu" alanına BAYT'taki cari kodunu yaz (Açılış Fişi eşleştirmesi buna göre yapılır)

### Daha sonra
- [ ] Programı satmadan önce: yedek bir insan geliştirici/sistem yöneticisiyle (serbest çalışan da olur) acil durum anlaşması; müşterilerle hizmet sözleşmesi ve KVKK veri işleyen sözleşmesi
- [ ] KVKK aydınlatma metnini avukata kontrol ettir (müşterilere açmadan önce)
- [ ] BAYT API/web servis dokümanı (Aşama 10'dan önce)
- [ ] Meta (WhatsApp Business) işletme doğrulaması (Aşama 11'den önce)

### Biten
- [x] Turhost sunucu alındı (92.119.79.183)
- [x] Verimor: API kullanıcısı, izinli IP, onaylı başlık (Artlift)
- [x] Turhost DNS: `panel` A kaydı
- [x] GitHub gizli ayarları (5 adet)

## Claude'un yapacakları
- [x] Ayarlara "Deneme SMS'i gönder" düğmesi (Verimor hatasını ekranda gösterir)
- [x] Yayın iş akışında sunucu SSH anahtarı sabitlendi
- [x] Aşama 6: malzeme ve stok (PR #14, 15.12.2026; ekran görüntüleri ve Excel gelince uyarlanacak)
- [x] Aşama 7: teklif ve sözleşme (PR #16)
- [x] Aşama 8: revizyon ve montaj iş emirleri (PR #22)
- [x] Arapçanın kaldırılması ve canlı test düzeltmeleri (PR #25)
- [x] Aşama 6, 7, 8 canlı uçtan uca testi (16.12.2026)
- [x] Aşama 9: yıllık denetim takibi (PR #25)
- [ ] Aşama 9 canlı uçtan uca testi
- [x] Aşama 10 sunucu (cari, tahsilat, kasa/banka, çek, Açılış Fişi, online ödeme altyapısı, BAYT aktarımı)
- [x] Aşama 10 web ekranları: ofis (Cari ve tahsilat menüsü), saha (Tahsilatlarım / Tahsilat al), portal (Hesabım); sahibin telefondan bakıp onaylaması bekleniyor
- [x] Aşama 11 sunucu (giden kutusu, e-posta, anlık bildirim, mesaj geçmişi, mesaj metinleri, bildirim tercihleri; WhatsApp kapalı yer tutucu)
- [x] Aşama 11 web ekranları (mesaj geçmişi, mesaj ayarları ve metinleri, bildirim tercihleri, anlık bildirim izni, şifre sıfırlama ve abonelikten çıkış sayfaları); sahibin telefondan bakıp onaylaması bekleniyor
- [x] 💻 Aşama 12 sunucu (izin, giriş-çıkış ve puantaj, avans ve personel hesabı, harcama, zimmet, personel belgeleri, performans; günlük taramalar)
- [ ] 💻 Aşama 12 web ekranları (ofis personel menüsü, saha "Günü başlat/bitir", İzinlerim, Harcamalarım, Zimmetlerim, Performansım)
- [x] 💻 Ek istekler 1 sunucu (acil parça talebi, müşteri adına onayda onay veren kişi, en çok arıza yapan asansörler; 17.12.2026)
- [x] 💻 Ek istekler 1 web ekranları (17.12.2026): saha "Parça ekle / Onaya gönder / Sonra döneceğim" (çekimsiz kuyruk), ofis talep ekranı (`/part-requests/:id`) ve listesi, ana sayfa kırmızı şeridi + açık ekranda uyarı kutusu, "Müşteri kararını işle" penceresine onay veren ad/sıfat/numara, arıza ayarlarına iki süre, ana sayfa "En çok arıza yapan asansörler" kartı ve `/faults/stats` sayfası, arıza listesine tarih/sebep/parça onayı süzgeci, portalda "Parça onayı bekleniyor"
- [ ] 📱 Ek istekler 1 ekranlarına telefondan bakıp onay ver (saha parça talebi, ofis talep ekranı, ana sayfa şeridi ve "En çok arıza" kartı, "Tümünü göster" sayfası)
- [ ] Canlı sunucuda anlık bildirim için VAPID anahtarlarını üret ve GitHub gizli ayarına ekle (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`); yoksa "Bildirimleri aç" düğmesi "hazır değil" der
- [ ] Verimor dokümanından "ticari değil" alanının adını ve teslim raporu yöntemini doğrula
- [ ] Satış öncesi destek hazırlığı (Aşama 15'e kadar): kalıcı "sunucu teşhis" ve "önceki sürüme geri dön" iş akışları, dışarıdan erişim izleme (site çökünce sahibin telefonuna bildirim), yedeklerin sunucu dışı kopyası ve geri yükleme denemesi, arıza durumunda ne yapılacağını anlatan kısa el kitabı
- [ ] 💻 Aşama 14 sunucu: cihaz kaydı, saha veri paketi, işlenemeyen saha kayıtları, uygulama bildirimi kanalı (Expo), müşteri bildirimleri, hesap silme, sürüm denetimi, teknisyen kapsamı (`ASSIGNED`), konum işareti
- [ ] 💻 Aşama 14 mobil uygulama (`apps/mobile`): teknisyen, ofis ve müşteri ekranları, çevrimdışı paket ve gönderim kuyruğu, bildirimler, yüz/parmak iziyle açma
- [ ] 💻 Aşama 14 web: hesap silme sayfası, uygulama bağlantı dosyaları, QR sayfasında "Uygulamayı indir", web saha ekranında "uygulamayı kullanın" uyarısı, ofis "Telefonlar" ve "İşlenemeyen saha kayıtları" ekranları
- [ ] 💻 Aşama 14 mağaza hazırlığı: görseller ve açıklamalar (tasarım birimi), Apple/Google gizlilik formları taslağı, kritik uyarı başvuru metni, inceleme ekibi için deneme hesapları
- [ ] Aşama 15: anahtarlı SSH girişi (şifreli girişi kapat), yedeklerin sunucu dışı kopyası, erişim izleme, test verisinin temizlenmesi
