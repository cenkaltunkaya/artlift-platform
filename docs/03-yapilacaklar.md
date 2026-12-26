# Yapılacaklar Listesi

Proje sahibinin ve Claude'un bekleyen işleri. **Tek doğruluk kaynağı budur**: her iş verildiğinde buraya eklenir, bitince işaretlenir.
Proje sahibi "bana düşen işler", "sıradaki işler", "yapacaklarım" gibi bir şey sorduğunda bu liste madde madde verilir.
İşaretler: 📱 telefondan yapılabilir · 💻 bilgisayar gerekir.

## Sahibin yapacakları

### Canlıya geçiş için ŞART olanlar (önce bunlar)
Gerçek iş girilmeye başlamadan önce bitmesi gereken kısa liste (24.12.2026 denetimi, mimari-21: bu maddeler "dene" maddelerinin arasından buraya alındı). İlk dördü yapılmadan yedek gerçekten işe yaramaz.
- [ ] 📱 **Bitwarden'ı telefona kur** (ücretsiz şifre yöneticisi). İçinde "Artlift yedek parolası" kaydını oluştur, parolayı Bitwarden'ın "parola üret" düğmesiyle üret (en az 32 karakter). Aynı parolayı GitHub'da `BACKUP_PASSPHRASE` gizli ayarına yapıştır (adımları Claude telefon ekranına göre yazar). **Parola sohbete yazılmaz.**
- [ ] 📱 **Yedek parolasının kâğıt çıktısını şirket kasasına koy** (el yazısıyla da olur). Bu parola kaybolursa yedekler hiçbir şekilde açılamaz.
- [ ] 📱 **Yedeğin ikinci kopyası nereye gitsin (24.12.2026 denetimi, mimari-01 — canlıya geçiş için ŞART):** bugün yedekler yalnız programın sunucusunda; "Yedekler" sayfasında "Sunucu dışındaki kopya: Yok" yazıyor. Seçenekler: (a) Turhost'un sunucu yedeği hizmeti (üstteki madde; ücretini Turhost söyler, Türkiye'de kalır), (b) Hetzner Storage Box (ayda yaklaşık 4 €, Almanya), (c) Türkiye'de ikinci küçük bir sunucu/depolama. Seçince Claude adresi ve anahtarı GitHub ayarlarına (`BACKUP_COPY_TARGET`, `BACKUP_COPY_SSH_KEY`) nasıl gireceğini adım adım yazar; kod hazır.
- [ ] 📱 **Turhost'a sor ve aç:** sunucu (VPS4) için **günlük otomatik sunucu yedeği** hizmeti var mı, ücreti ne, kaç gün saklıyor, yedek başka bir diskte/veri merkezinde mi duruyor, geri yükleme nasıl isteniyor. Varsa açtır; yanıtları Claude'a yaz (yedek saklama süresi aydınlatma metnine girecek).
- [ ] 📱 **UptimeRobot'ta ücretsiz hesap aç**, uygulamasını telefona kur. Adımlar ve iki izleme adresi "Artlift acil durum el kitabı"nda (UptimeRobot kurulumu bölümü); uyarılar telefona bildirim + e-posta olarak gelecek.
- [ ] 📱 **Canlıya geçişten bir hafta önce:** "Yedekler" sayfasından birlikte bir geri dönüş denemesi (test sırasında, 10 dakika).
- [ ] 📱 Sunucuya şimdiye kadar **gerçek iş** (gerçek bakım, tahsilat) girildi mi, Claude'a yaz (girilmediyse geçiş günü veritabanı sıfırlanır; girildiyse test kaydı listesi telefonuna gelir, onaylarsın).
- [ ] 📱 **Avukata tek paket gönder (KVKK):** `docs/hukuk/kvkk-metin-taslaklari.md` dosyasını ilet ve şu başlıkları birlikte sor (24.12.2026'da 7 ayrı madde tek maddede birleştirildi):
  - Müşteri ve personel aydınlatma metni, gizlilik politikası; müşterilere açmadan önce kontrol.
  - Saklama süreleri: oturum/giriş kayıtları, mesajlar, işlem geçmişi, indirme kayıtları, yedekler (gelince Ayarlar > Güvenlik > "Kişisel veri saklama süreleri"ne girilir; şimdilik süresiz).
  - İletişim: aydınlatma metnine iletişim maddesi, bilgilendirme / ticari ileti ayrımı; aylık özetteki teknisyen adı.
  - Çalışanlar: çalışan aydınlatma metni, fazla çalışma onay yazısı, VERBİS gerekliliği.
  - Mobil uygulama (mağazaya gönderimden önce şart): gizlilik politikası, hesap silme sayfası metni; bildirim, konum (yalnız iş anında), kamera ve yurt dışı aktarım (Apple, Google, Expo) maddeleri.
  - Toplu dışa aktarılan müşteri listeleri için iç kural ("şirket dışına paylaşılmaz").
- [ ] 📱 **Karar (24.12.2026 denetimi, mimari-16 — canlıya geçişten önce):** ayrı bir deneme adresi (`deneme.artlift.com.tr`) kurulsun mu? Öneri: evet. Yeni sürüm önce orada denenir, gerçek veriye gece 22:30'da geçer; telefon uygulamasının deneme sürümleri de oraya bağlanır. Senden gereken: "kur" demen ve alan adı panelinde `deneme` için bir A kaydı (aynı sunucu IP'si). Gece yayını için ayrıca aşağıdaki "GitHub'da yayın onayı" maddesi.

### Şimdi
- [ ] 📱 **Personel > Ata Test Altunkaya: şifreyi sıfırla, rolüne Yetkili (yönetici) ekle ve geçici şifreyi Claude'a yaz.** (Hesap şu an teknisyen rolünde; teklif/sözleşme ve ayar ekranlarını görmüyor.) Canlı uçtan uca testler (Aşama 6, 7) ve tasarım biriminin canlı kontrolleri bunu bekliyor.
- [ ] 📱 Firma ayarları > Logo: logoyu bir kez yeniden yükle (beyaz kenarlar artık otomatik kırpılıyor)
- [ ] 📱 Giriş ekranında "Şifremi unuttum" ile SMS'i dene; kod **Artlift** başlığıyla geldi mi, Claude'a yaz (giriş yaptıktan sonra Firma ayarları > SMS denemesi düğmesi de var)
- [x] 📱 İlk girişi yap (GitHub'a girilen telefon + geçici şifre), kalıcı şifreni belirle — 24.12.2026 denetimi (mimari-21): çoktan yapıldı, kapatıldı.
- [ ] 📱 Google Cloud'da harita anahtarının izinli adreslerine `panel.artlift.com.tr/*` ekle (telefondan Google Cloud Console uygulaması veya tarayıcı)
- [ ] 📱 Bir bina kartında haritayı dene (açılıyor mu)
- [ ] 📱 Firma ayarları > Arıza ayarları: "Mahsur kalmada SMS alacak yetkililer"i seç
- [ ] 📱 Firma ayarları > Mesai saatleri: 2027 dini bayram tarihlerini ekle (her yıl tekrar)
- [ ] 📱 Firma ayarları: telefon, adres, e-posta, vergi dairesi ve vergi no alanlarını doldur (şu an boş; teklif ve form PDF'lerinin başlığında yalnız firma adı çıkıyor)
- [ ] 📱 GitHub'da `claude/teshis-sms` dalını sil (isteğe bağlı, zararsız)
- [ ] 📱 **Muayene kuruluşuna (veya avukata) sor:** sarı etikette kusur giderme süresi 120 gün, kırmızıda 60 gün mü? (19.12.2026'dan beri Ayarlar > Yıllık denetim'de iki ayrı süre; varsayılan 120/60, farklıysa oradan değiştir.)

- [ ] 📱 **Karar ver (ana sayfa, 19.12.2026):** "Günü başlat" kartı artık yalnız puantajı tutulanlarda çıkıyor; firma sahibinde (Yetkili) hiç çıkmıyor. Ofis çalışanlarının puantajı tutulacak mı? Tutulmayacaksa Roller > Ofis Personeli'nden "Kendi giriş-çıkışı" yetkisini kaldır; kart da sabah hatırlatması da kalkar. Yetkiliye giden sabah "mesaini başlat" hatırlatması da kapatılsın mı?
- [ ] 📱 **Karar ver (memnuniyet anketi, Ar-Ge tur 11):** Ayarlar > Mesaj ayarları > "Memnuniyet anketi" varsayılan kapalı (her anket bir SMS; aynı binaya en çok 30 günde bir). Açmak istersen oradan aç; metni Ayarlar > Mesaj metinleri > "Memnuniyet anketi SMS'i"nden değiştirebilirsin.
- [ ] 📱 **Dene (kırmızı etiket takibi, 26.12.2026):** İdari işler > Teklif takip > "Kırmızı etiket" sekmesinde kırmızı etiketli asansörler kalan günüyle doğru görünüyor mu? Son tarihi yanlış olanı Denetim ve etiketler'den düzelt.
- [ ] 📱 **Kontrol et (garanti takibi, Ar-Ge tur 11):** Asansörler listesinde "Garanti: Garantisi bitenler (60 gün)" süzgecini aç; montajı teslim edilmiş asansörlerin "Montaj teslim tarihi" ve "Garanti bitişi" doğru mu? Garanti süresi İş emri ayarlarında (varsayılan 24 ay).
- [x] 📱 **Karar ver (profil fotoğrafı, 22.12.2026):** teknisyen fotoğrafı müşteriye (portalda "teknisyen yolda" vb.) gösterilsin mi? Karar 23.12.2026: **gösterilir** (portalda; SMS/PDF'e girmez).
- [ ] 📱 Profilim'den kendi fotoğrafını yükle, Ayarlar > Kişisel > Dil'i dene; avatardan Profilim'e girip üstteki "‹ Geri" ile çık (22.12.2026)
- [ ] 📱 Ayarlar > Roller ve yetkiler'e gir, üstteki "‹ Ayarlar" ya da soldan çekme ile dön (23.12.2026)
- [ ] 📱 Ayarlar > Kişisel > Hızlı menü'yü dene: bir maddeyi kapat, "Sık kullanılanlar" başlığı ekle, maddeleri tutup sürükleyerek sırala, ortadaki + ile kontrol et (23.12.2026)
- [ ] 📱 **Dene (cari kartında İş geçmişi, 24.12.2026):** bir carinin sayfasını aç, Binalar'ın altındaki **İş geçmişi**'ne dokun. İçinde Aktif şantiyeler, Tamamlanan revizyonlar/montajlar, Tamirat işleri, Parça değişimleri ve Yedek parça satışları başlıkları sayılarıyla görünüyor mu? Bir başlığa dokununca açılıp kapanıyor mu, satıra dokununca kaydın kendisi açılıyor mu? Onayladığın bir revizyon teklifi "Aktif şantiyeler"de "Planlanacak" olarak duruyor mu? Eksik gördüğün bir iş türü varsa yaz.
- [ ] 📱 **Dene (dağıtım panosundan atama, 23.12.2026):** Saha işleri > Dağıtım panosu'nda havuzdaki bir arızada "Ata"ya bas, bir teknisyen seç; altta 5 saniye "Geri al" çıkar (basarsan hiçbir şey kaydedilmez, teknisyene bildirim gitmez). Bilgisayarda kartı tutup teknisyenin satırına sürükle. Günün bakımında da aynı "Ata".
- [ ] 📱 **Dene (yeni menü ve Teklif takip, 24.12.2026):** Sol menüde Ana sayfa'nın altında **Aktif şantiyeler** (eski İş emirleri), Saha işleri'nin üstünde **İdari işler** (Onaylar, Teklifler, Teklif takip, Sözleşmeler, Raporlar, Nöbet takvimi, Parça talepleri) var mı? İdari işler > **Teklif takip**'i aç: Beklemede / Gönderildi / Reddedilenler / İptal edilenler sekmelerine bak; bir taslakta satırdaki durum düğmesinden **Gönderildi olarak işaretle**'yi dene (müşteriye SMS gitmez), gönderilmiş bir teklifte **Onaylandı** ya da **Reddedildi** seç (reddedilen "Reddedilenler"e düşüyor mu?). Asansör adedi, durak ve kapasite doğru mu? **Karar ver:** tutar sütununda tevkifat düşülmüş "Genel toplam" gösteriliyor; KDV dahil tevkifatsız tutar mı görmek istersin?
- [ ] 📱 **Dene (Hızlı menüye sayfa ekleme, 23.12.2026):** Ayarlar > Kişisel > Hızlı menü > **Sayfa ekle**'ye bas, aramaya "çek" yaz, Çekler'i ekle (istersen "Yeni personel" gibi bir işlemi de); ortadaki + ile aç, Çekler'e dokununca Çekler sayfası açılıyor mu? Gereksizse satırdaki ✕ ile sil.
- [ ] 📱 **Dene ve karar ver (bağlı kayıtlar, 22.12.2026):** TKL-2026-0004 ve TKL-2026-0012 ayrıntısındaki "Bağlı kayıtlar" bandından "Zincirle iptal et / sil"i dene (pencere önce stok ve borç geri alımlarını gösterir, onaylamadan hiçbir şey değişmez). Karar: teslim edilmiş iş emri, çözülmüş arıza, tamamlanmış bakım ve takılmış parça normal kullanımda zinciri durduruyor; bunlar yalnız Veri temizliği > toplu temizlikte gizleniyor. Böyle kalsın mı?
- [ ] 📱 **Dene (görevler, Ar-Ge tur 11):** bir teklifin ayrıntısında "Görevler > Görev ekle" ile kendine bugün için görev aç; ana sayfada "Bugünkü görevlerim" kutusunda görünüyor mu, saati gelince telefona bildirim geldi mi, "Tamamla" çalışıyor mu? Bir teknisyene görev verip onun yalnız kendi görevini gördüğünü kontrol et.

- [x] 📱 **Karar verildi (23.12.2026):** arızada "Ertele" olsun, tarih açılan takvimden seçilsin. Claude ekledi (kurallar docs/01 "Arıza erteleme").
- [ ] 📱 **Dene (arıza erteleme, 23.12.2026):** Arızalar listesinde mahsur olmayan açık bir arızaya basılı tut → **Ertele** → takvimden bir gün seç → listede "Ertelendi: …" rozeti çıkıyor mu? Arıza sayfasından **Ertelemeyi kaldır**'ı da dene.
- [ ] 📱 **Dene (saha kalanları, 23.12.2026):** (1) Mahsur bir arızada teknisyen olarak **Yolcular kurtarıldı**'ya bas; arıza sayfasının "Süreç" kısmında ve portalda "Yolcular kurtarıldı" satırı çıkıyor mu, tekrar eden mahsur uyarısı duruyor mu? (2) QR'ı zorunlu bir işte "QR okunmuyor → ofisten izin iste" de; **Onaylar** kutusunda "QR izni"ni onayla, teknisyen bir kez QR'sız başlatabiliyor mu? (3) Onaylı parçası olan arızayı telefonda kapatırken "Kullanılan malzeme" listesi dolu mu geliyor? (4) Başka arıza sürerken "Sahaya vardım" de: telefonda ne yapılacağı yazıyor, ofisin "İşlenemeyen saha kayıtları"na düşmüyor mu?

### Denetim raporu (24.12.2026): kararını bekleyenler
Maddelerin tamamı denetim raporunda işaretli; burada yalnız senden cevap ya da iş bekleyenler var. Cevap gelmeden ilgili ayar kapalı kalır, eski davranış sürer.
- [ ] 📱 **guvenlik-12** (Yedekler en çok 14 gün saklanıyor; daha eski bir hata geri alınamaz): Aylık yedekleri 12 ay saklama hazır ama kapalı. Açılsın mı? Önerim: evet.
- [ ] 📱 **guvenlik-02** (Portala kayıtta telefon doğrulanmıyor; başkasının numarasıyla kayıt açılabiliyor): Portal kaydında SMS koduyla doğrulama hazır ama kapalı. Her kayıt bir SMS ücreti demek. Açılsın mı? Önerim: evet.
- [ ] 📱 **guvenlik-07** (Kişisel veriler için saklama süresi uygulanmıyor; kayıtlar süresiz birikiyor): Kişisel verileri süresi dolunca gizleyen iş hazır ama kapalı. Süreleri avukatın belirlemeli.
- [ ] 📱 **guvenlik-17** (Sunucuya hâlâ en yetkili hesapla ve şifreyle girilebiliyor (22.12 raporu, madde 16)): Sunucuya şifre yerine anahtarla bağlanma hazır. Bilgisayar başında birlikte yapacağız.
- [ ] 📱 **ekran-masaustu-para-01** (Tahsilat kaydedilince müşteriye sormadan SMS gidiyor; geri alınınca düzeltme gitmiyor): Tahsilatta makbuz SMS'i seçimi düzeldi. Makbuz iptal edilince müşteriye SMS gitsin mi? Bu senin kararın.
- [ ] 📱 **ekran-masaustu-para-11** (Tahsilatta hem "Geri al" hem "Sil" var; iptal edilmiş tahsilatta bile "Sil" duruyor): Para kayıtlarında "Sil" yalnız Yetkili'de mi olsun? Şu an izinler değişmedi.
- [ ] 📱 **ekran-masaustu-para-08** (Stok girişinde alış fiyatı sorulmuyor): Stok girişinde kart fiyatını güncelleme kutusu var ve kapalı geliyor. Açık mı gelsin?
- [ ] 📱 **mobil-14** (Tablet düzeni yok: iPad'de büyütülmüş telefon, Android tablette boydan boya kartlar): Tablette içerik ortalandı. Tablete özel iki sütunlu uygulama ister misin?
- [ ] 📱 **mobil-15** (Uygulama her gün kullanılsa da 30 günde bir yeniden giriş istiyor; bildirim de kesiliyor): Uygulamayı kullandıkça uzayan oturum hazır ama kapalı. Açılsın mı?
- [ ] 📱 **mobil-22** (Yönetici oturumu kapatınca telefondaki gönderilmemiş formlar da geri dönüşsüz siliniyor): Uzaktan çıkış yaptırılan telefonda gönderilmemiş kayıt varsa ne olsun? Bugün güvenlik için siliniyor.
- [ ] 📱 **backend-para-11** ("KDV ekle" kapalı caride teklif borcu KDV'siz, bakım borcu KDV'li yazılıyor): "KDV ekle" kapalıyken onaylanan teklifin borcu KDV dahil mi yazılsın? Mali müşavirine sorup karar vermelisin; kod değişmedi.
- [ ] 📱 **urun-05** (Vadesi geçen borca kendiliğinden hatırlatma gitmiyor): Vadesi geçen borca kendiliğinden hatırlatma hazır ama kapalı. SMS ücretli. Önerim: bir ay sonra açalım.
- [ ] 📱 **urun-08** (BAYT aktarım dosyası örnek dosyayla doğrulanmadı; e-fatura bağlantısı yok): BAYT bayisinden örnek içe aktarım dosyası gerekiyor.
- [ ] 📱 **urun-13** (Telefon uygulaması mağazada değil; gerçek telefona bildirim gitmiyor): D-U-N-S numarası, Apple ve Google geliştirici hesapları gerekiyor.
- [ ] 📱 **urun-07** (Senet takibi yok; yalnız müşteriden alınan çek izleniyor): Müşteriden senet alıyor musun? Alıyorsan çek ekranına ekleyeceğim.
- [ ] 📱 **urun-16** (Ofis personeli yeni malzeme kartı açamıyor, satın alma siparişi veremiyor): Ofis malzeme kartı açabilsin mi? Bu izin toplu fiyat değiştirmeyi de açar; istersen Roller'den açabilirsin.
- [ ] 📱 **urun-09** (Portaldan kartla ödeme hazır ama gerçek para çekemiyor (iyzico başvurusu bekliyor)): iyzico üye işyeri başvurusu sende.
- [ ] 📱 **urun-12** (SMS'in müşteriye ulaşıp ulaşmadığı bilinmiyor): Verimor'dan teslim raporunun nasıl alındığı öğrenilmeli.
- [ ] 📱 **urun-23** (Karar dokümanı geçmiş bakım ve arızaların taşınacağını söylüyor; programda yok): Liftdesk'teki eski bakım ve arıza kayıtları taşınsın mı? Önerim: hayır.
- [ ] 📱 **urun-26** (Aynı cari iki kez açılmışsa birleştirilemiyor): Çift açılmış carileri birleştirme yazılsın mı? Geri alınamayan bir işlem olacak.
- [ ] 📱 **urun-31** (Bina yöneticisinin menüsünde 9 madde var; üçü aynı belgeleri gösteriyor): Aylık özet ve Karne menüden kalkıp Belgelerim içine girsin mi? Henüz yapılmadı.
- [ ] 📱 **urun-32** (Programda olmayan, istenirse eklenebilecek dört küçük konu): Araç km/yakıt, teknisyen primi, banka ekstresi eşleştirme, tedarikçi borcu: hangilerini istiyorsun?
- [ ] 📱 **mimari-18** (Telefon uygulaması yalnız Artlift'e bağlanacak şekilde derleniyor): Mağazada tek ortak uygulama mı, her firmaya ayrı uygulama mı? Önerim: tek ortak uygulama.
- [ ] 📱 **ekran-portal-02** (QR okutan kayıtsız kişi arıza bildiremiyor; kayıt onay beklediği için o an işe yaramıyor): Kayıtsız kişi asansördeki QR'dan arıza bildirebilsin mi? Önerim: SMS koduyla evet.
- [ ] 📱 **gorsel-15** (Acil uyarı şeridi ilgisiz sayfalarda da büyük hâliyle üstte duruyor): Acil parça uyarısı ilgisiz sayfalarda ince şerit olsun mu? Önerim: evet, kırmızı kalsın.
- [ ] 📱 **gorsel-19** (Sakin, site yönetiminin hesap bakiyesini görüyor): Sakinler site yönetiminin bakiyesini görsün mü? Önerim: varsayılan kapalı.
- [ ] 📱 **test-03** (Yeni sürüm canlıya çıkarken testlerin bitmesini beklemiyor olabilir): Testler geçmeden birleştirme yapılamasın kuralı açılsın mı? Önerim: evet.
- [ ] 📱 **guvenlik-19** (Başkasının numarasıyla 5 yanlış şifre o kişiyi 15 dk kilitliyor (22.12, madde 13)): Hesap kilitlenmesi kaydediliyor ve bildiriliyor. Kilit yerine her hatada uzayan bekleme senin kararını bekliyor.
- [ ] 📱 **backend-para-15** (Vadesi gelmemiş çek, alındığı gün kasada nakit gibi görünüyor): Kasa ekranı çekleri ve nakdi ayrı gösteriyor. Ayrı bir çek portföyü hesabı açmak senin kararını bekliyor.
- [ ] 📱 **backend-saha-12** (Resmi tatiller her yıl elle ekleniyor; 1 Ocak girilmezse arıza nöbetçiye gitmez): Bayram hatırlatması hazır ama kapalı. Sabit resmî tatillerin kendiliğinden sayılması senin kararını bekliyor.
- [ ] 📱 **ekran-telefon-13** (Ana sayfa telefonda 4,5 ekran uzunluğunda; karşılama kartı en değerli yeri tutuyor): Ana sayfa telefonda yaklaşık dörtte bir kısaldı. "Dikkat isteyenler" bölümünü en üste almak senin kararını bekliyor.
- [ ] 📱 **ekran-telefon-20** (Ana işlem düğmeleri ve geri düğmesi başparmağın ulaşamadığı üst köşede): Dokunma alanı büyüdü, alt sayfalarda geri çekme zaten vardı. "Yeni" düğmelerinin yeri senin kararını bekliyor.
- [ ] 📱 **urun-01** (Sahada teklifsiz kullanılan parça ve servis müşteriye borç yazılmıyor): Sahada teklifsiz kullanılan parça ofisin "faturalanacak" listesine düşüyor, borcu ofis onaylıyor. Onaysız yazılsın mı? Önerim: hayır.
- [ ] 📱 **urun-17** (Yönetmeliğin istediği kurtarma eğitimi ve yazılı risk bildirimi için kayıt yok): Kurtarma eğitimi kaydı ve hatırlatması var. Yöneticiye risk bildirimi SMS'i gitsin mi? Önerim: ofis düğmesiyle evet.
- [ ] 📱 **urun-06** (Kasa ve bankalar yalnız tahsilatı görüyor; gider girilemediği için bakiye gerçek değil): Kasa ekranına "giderler tutulmaz" notu eklendi. Giderleri burada mı BAYT'ta mı tutacaksın? Önerim: BAYT.
- [ ] 📱 **urun-22** (Excel'le toplu aktarım yalnız birkaç kayıt türünde var; cari için boş şablon yok): Boş cari ve asansör Excel şablonu var. Sözleşme ücretleri de Excel'den yüklensin mi?
- [ ] 📱 **ekran-portal-16** (Bildirim tercihlerinde yalnız e-posta var; SMS ve uygulama bildirimi yönetilemiyor): Hangi SMS'lerin geldiği yazıyor. Müşteri duyuru SMS'ini kapatabilsin mi? Önerim: yalnız duyuruyu.
- [ ] 📱 **test-01** (Programda hata çıkınca kimsenin haberi olmuyor): Hatalarda "Hata no" görünüyor. Hatalar programda mı toplansın, dış serviste mi? Önerim: programda.
- [ ] 📱 **test-04** (Yayından sonra yapılan kontrol yalnız "site açılıyor mu" diye bakıyor): Yayından sonra site dışarıdan deneniyor ve uyarıyor. Hata olursa kendiliğinden geri dönsün mü? Önerim: şimdilik hayır.
- [ ] 📱 **marka-01** (Uygulama simgesi Artlift logosu değil; mavi karede "LI" harfleri): Logonu bekliyorum. Gelince bütün simgeler tek komutla üretilecek.
- [ ] 📱 **urun-10** (E-posta servisi kurulmadığı için müşteriye hiçbir e-posta gitmiyor): E-posta kurulu değilken program uyarıyor. E-posta hesabını açmak ve alan adı ayarı sende.
- [ ] 📱 **urun-02** (sözleşme yenileme): Eski fiyatla uzayan sözleşmeler için teklif taslağı kendiliğinden hazırlanabiliyor. Yenileme oranı yüzde kaç olsun? Boş kaldıkça kapalı.
- [ ] 📱 **urun-18** (firma belgeleri): Belge numaraları sözleşme PDF'ine basılsın mı?
- [ ] 📱 **ekran-masaustu-saha-09** (cari, bina, asansör kartı): Bilgisayarda kart önce bilgileri gösteriyor, "Düzenle" pencerede açılıyor. Böyle kalsın mı? Önerim: evet.

### Aşama 15 (canlıya geçiş: yedek, tek tuşla geri dönüş, güvenlik) için — kararlar onaylandı (18.12.2026)
Yedeğin işe yaraması için şart olan maddeler en üstteki "Canlıya geçiş için ŞART olanlar" başlığına taşındı; buradakiler onların ardından gelir.
- [x] 📱 8 soruyu cevapla (18.12.2026: yedek Turhost'ta, diğerleri önerildiği gibi)
- [ ] 📱 **Karar (24.12.2026 denetimi, mimari-02):** gece yedeğinde fotoğraflar her gece baştan kopyalanmasın, yalnız yeni eklenenler kopyalansın mı? Disk ihtiyacı 14 kat yerine 1–2 kat olur. Hazır ve denenmiş, kapalı duruyor; açmak için GitHub'da `BACKUP_FILES_MODE` = `artimli` değişkeni eklenir. Öneri: canlıya geçişten önceki geri dönüş denemesiyle birlikte aç.
- [ ] 📱 **Karar (24.12.2026 denetimi, mimari-11):** zildeki okunmuş bildirimler kaç ay sonra silinsin? Öneri 6 ay. Ayarlar > Güvenlik > "Okunmuş bildirimler (ay)" alanına yazman yeterli (şimdi 0 = hiç silinmez).
- [ ] 📱 (İsteğe bağlı, önerilir) **Healthchecks.io'da ücretsiz hesap aç**, "Artlift gece yedeği" adında bir kontrol oluştur (süre 1 gün, tolerans 2 saat), verdiği adresi GitHub'da `BACKUP_PING_URL` değişkenine yaz. Yedek bir gece alınmazsa sunucu çökmüş olsa bile uyarı gelir.
- [ ] 📱 **GitHub'da yayın onayı:** Settings > Environments > `canli` > "Required reviewers" → kendini ekle; telefona GitHub uygulamasını kur ve hesabında iki adımlı doğrulamayı aç. Bunu yaptıktan sonra Settings > Variables'a `DEPLOY_MODE` = `nightly` ekle (yayınlar her gece 22:30'a geçer). O zamana kadar yayınlar bugünkü gibi hemen olur.
- [ ] 💻 **Anahtarlı yayın (sunucu şifresi yerine):** "Artlift acil durum el kitabı"ndaki adımlarla (Anahtarlı yayın bölümü) bir SSH anahtarı üret, özel anahtarı GitHub'da `DEPLOY_SSH_KEY` gizli ayarına ekle. Bir yayın anahtarla başarılı olunca `SSH_SIFRE_KAPAT` = `true` değişkenini ekle; bir sonraki yayından sonra `SERVER_ROOT_PASSWORD` gizli ayarını sil ve Turhost'tan root şifresini değiştirip yalnız Bitwarden'a kaydet.
- [ ] 📱 **24.12.2026 denetimi (güvenlik) — kararların:** (1) Portala kayıtta telefona doğrulama kodu açılsın mı (kayıt başına 1 SMS; Ayarlar > Güvenlik'te hazır, kapalı)? (2) Aylık yedekler 12 ay saklansın mı (GitHub'da `BACKUP_MONTHLY_KEEP_MONTHS` = `12`; hazır, kapalı)? (3) Hatalı girişte 15 dakikalık kilit, artan bekleme süresine çevrilsin mi? (4) Yedek kodunu aldıktan sonra Yetkili rolünde iki adımlı doğrulama zorunlu olsun mu?
- [ ] 💻 **Derlemenin GitHub tarafına alınması (denetim guvenlik-16):** yayın sırasında sitenin yavaşlamaması için. Yayın düzenini değiştirdiği için bilgisayar başında, birlikte ve sakin bir saatte denenmeli; Claude hazırlar, sen onaylarsın.
- [ ] 📱 **Turhost web konsoluna girmeyi bir kez dene** (SSH kapalıyken tek acil giriş yolu).
- [ ] 💻 **Serbest sistem yöneticisiyle anlaşma** (aylık sabit ücretli acil durum desteği; canlıya geçişten önce). El kitabı ve Bitwarden'da paylaşılan bir klasör ona da verilir.
- [ ] 📱 Geçiş tarihini (Ocak 2027 ortası, salı) ekibe duyur; Liftdesk aboneliğinin bitiş tarihine bak (iptal etme, 1 ay salt okunur açık kalacak).

### Aşama 6 (stok) için — modül canlıda, kararlar onaylandı (16.12.2026)
- [x] 📱 Liftdesk stok ekranları (16.12.2026 geldi; eksik alanlar eklendi)

### Aşama 14 (iOS ve Android uygulaması) için — kararlar onaylandı (18.12.2026)
- [x] 📱 8 soruyu cevapla (18.12.2026, hepsi onaylandı)
- [ ] 📱/💻 **D-U-N-S numarası başvurusu — ilk yapılacak iş.** Şirketin ücretsiz uluslararası kimlik numarası; Apple ve Google şirket hesabı bunu istiyor. 1–2 hafta sürebiliyor. Apple'ın D-U-N-S sorgulama sayfasından telefonla da yapılabilir. Şirket şahıs şirketiyse Claude'a yazın: o zaman Apple hesabı sizin adınıza kişisel açılır.
- [ ] 📱 Teknisyenlerin telefonlarının **marka/model listesi** (şirket telefonu mu, kişisel mi; Huawei var mı). Google servisi olmayan telefona acil durumda SMS de gidecek.
- [ ] 📱 **Liftdesk mobil uygulamasının ekran görüntüleri** (teknisyen ekranları; varsa müşteri ekranları). Fikir için, kopya yok.
- [ ] 📱 **Deneme telefonları ve kişiler** (2 haftalık iç deneme): sizin telefonunuz + iPhone kullanan bir teknisyen + Android kullanan bir teknisyen + gönüllü bir bina yöneticisi. İsimlerini Claude'a yazın.
- [ ] 📱 **Destek adresi:** mağazada görünecek destek e-postası (ör. destek@artlift.com.tr) ve gizlilik sayfası adresi (ör. artlift.com.tr/gizlilik) için karar.
- [ ] 📱 **Mağaza görsellerini onayla:** uygulama simgesi (mevcut logodan), iPhone ve Android ekran görüntüleri, Google tanıtım görseli, kısa ve uzun açıklama (TR + EN). Tasarım birimi hazırlayıp telefonunuza gönderir.
- [ ] 💻 **Apple Developer hesabı** (şirket adına, 99 $/yıl, her yıl yenilenir): D-U-N-S gelince. İmza yetkisi olan kişi açar; Apple kimliğinde iki adımlı doğrulama açık olmalı, şirketin web sitesi gerekir. Onay birkaç gün sürer.
- [ ] 💻 **Google Play geliştirici hesabı** (şirket/kuruluş adına, bir kez 25 $): kimlik ve adres doğrulaması, birkaç gün.
- [ ] 💻 **Firebase projesi** (ücretsiz, Android bildirimleri için): proje açıp Claude'un ekibini davet edin; anahtar dosyası sohbete yazılmaz, ekip doğrudan bildirim servisine yükler.
- [ ] 💻 **Expo hesabı** (uygulamanın bulut derlemesi; Mac gerekmez; ücretsiz katman çoğunlukla yeter, gerekirse aylık ~19 $): hesabı şirket e-postasıyla açın, Claude'un ekibini ekleyin.
- [ ] 💻 **Apple bildirim anahtarı:** Apple hesabı açılınca ekip adım adım yönlendirir (süresizdir). Anahtar gizli ayara girer, sohbete yazılmaz.
- [ ] 💻 **Apple kritik uyarı izni başvurusu** (mahsur kalma bildiriminin sessizde de çalması için): ekip metni hazırlar, siz Apple hesabından gönderirsiniz. Haftalar sürebilir, onay garantisi yok; onaylanmazsa SMS emniyeti aynen sürer.
- [ ] 📱 **Aşama sonunda:** teknisyenlerin telefonuna sahada birlikte kurulum, bildirim izinlerinin açılması (Android'de "Acil arızalar" için rahatsız etme izni, iPhone'da kritik uyarı izni geldiyse o).
- Bu aşamayı etkileyen, önceki aşamalardan bekleyenler: e-posta servisi hesabı (müşteri e-postaları), KVKK aydınlatma metninin avukat kontrolü. (Web bildirimi VAPID anahtarları sunucuda ilk yayında kendiliğinden üretiliyor; sahibe veya GitHub'a düşen iş yok.)

### Aşama 13 (raporlar ve yönetim paneli) için
- [x] 📱 8 soruyu cevapla (17.12.2026, hepsi onaylandı)
- [ ] 📱/💻 Liftdesk'te rapor ekranı varsa (ör. "Raporlar" menüsü, Excel çıktısı) ekran görüntüleri; yoksa "yok" demesi yeterli.
- [ ] 📱 Muhasebeci/mali müşavirle: panelde "ciro"nun KDV hariç gösterilmesi uygun mu; puantajın Excel mi PDF mi istendiği (Aşama 12 listesinde zaten var, bu aşamada kesinleşmeli).
- [ ] 💻 E-posta servisi hesabı (Aşama 11'den bekliyor): zamanlanmış özet ve müşteri aylık özet e-postası buna bağlı. Kurulmazsa bu iki özellik yalnız ekranda çalışır.
- [ ] 📱 Malzeme kartlarında **alış fiyatlarının** dolu olması (malzemeler zaten "program bitince elle girilecekler" listesinde): boş alış fiyatı kârlılıkta "maliyet eksik" olarak görünür.
- [ ] 📱 Cariler girilirken bakım sözleşmelerinin (ücretleriyle) girilmesi: asansör başı gelir ve kârlılık buna dayanır.
- [x] 💻 (Claude) Sunucu tarafı: panel, raporlar, Excel/PDF, indirme geçmişi, aylık özet, haftalık özet (17.12.2026).
- [x] 💻 (Claude) Web ekranları: Raporlar menüsü, panel, yeni rapor sayfaları, "Excel'e aktar" düğmeleri, indirme geçmişi, portal aylık özet.

### Aşama 12 (personel: izin, mesai, avans, zimmet, performans) için
- [x] 📱 8 soruyu cevapla (16.12.2026, hepsi onaylandı)
- [ ] 📱 Her personel için işe giriş tarihi, (aynı işverende önceki çalışma varsa) kıdem başlangıcı, doğum tarihi ve **bugünkü kalan izin günü** — mali müşavirden veya özlük dosyasından. Program bitince elle girilecekler listesine eklenebilir.
- [ ] 📱 Mali müşavirle: izin sayımında cumartesi, haftalık çalışma süresi ve ara dinlenme, fazla mesai ve nöbet ücreti uygulaması, avans kesintisinin bordroda gösterilişi, puantajı hangi biçimde istediği.
- [ ] 📱 Mevcut zimmet listesi: aletler ve ölçü cihazları (kalibrasyon tarihleriyle), araç plakaları (muayene/sigorta/kasko tarihleriyle), şirket telefonları, iş güvenliği malzemeleri. Program bitince elle girilecek.
- [ ] 📱 personelin MYK belgesi, İSG eğitimi ve ehliyet bitiş tarihleri.
- [ ] 📱/💻 Liftdesk'te personel, izin veya zimmet ekranı varsa ekran görüntüleri (yoksa "yok" demen yeterli).

### Aşama 11 (bildirim kanalları: e-posta, SMS, anlık bildirim, WhatsApp) için
- [x] 📱 8 soruyu cevapla (16.12.2026, hepsi onaylandı)
- [ ] 💻 E-posta servisi hesabını aç (soru 1 "Servis" ise; ekip adım adım tarif eder; kart bilgisi gerekebilir). Anahtar GitHub gizli ayarına girilir, sohbete yazılmaz.
- [ ] 📱 Turhost DNS: ekibin vereceği SPF, DKIM, DMARC kayıtlarını ekle. Önce mevcut DNS kayıtlarının ekran görüntüsünü gönder (alan adında e-posta kullanılıyor mu görmek için).
- [ ] 📱 Firma ayarlarına ofis e-posta adresini yaz (müşteri "yanıtla" deyince buraya gelir).
- [ ] 💻 Meta işletme doğrulaması (WhatsApp; soru 3 "Sonra" ise acelesi yok ama uzun sürebildiği için erken başlanması iyi olur).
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
- [ ] 📱 **Karar (24.12.2026 denetimi, mimari-17 ve mimari-18):** programı başka firmalara satmayı ne zaman düşünüyorsun? Satış kararı verilince önce bir "ikinci firma hazırlığı" işi açılacak (firma başına SMS/e-posta/ödeme hesabı, firma açma aracı, logo ve adın firma ayarından gelmesi). Telefon uygulaması için öneri: **tek ortak uygulama, girişte firma kodu** (her firmaya ayrı uygulama çıkarmak ayrı mağaza kaydı ve onay demek). Uygulamayı mağazaya göndermeden önce bu ikinci soruya "tek uygulama" ya da "ayrı uygulama" demen yeterli.
- [ ] Programı satmadan önce: yedek bir insan geliştirici/sistem yöneticisiyle (serbest çalışan da olur) acil durum anlaşması; müşterilerle hizmet sözleşmesi ve KVKK veri işleyen sözleşmesi

### Biten
- [x] Turhost sunucu alındı (92.119.79.183)
- [x] Verimor: API kullanıcısı, izinli IP, onaylı başlık (Artlift)
- [x] Turhost DNS: `panel` A kaydı
- [x] GitHub gizli ayarları (5 adet)

## Claude'un yapacakları
- [x] 💻 Kişi rehberi (20.12.2026, Cenk isteği; PR 107 canlıda)
- [x] 💻 Portala ekleme (20.12.2026, Cenk onayı; PR 108 canlıda): kişi kartından "Portala ekle" (onaysız, şifre SMS koduyla belirlenir) ve onaylanan bakım/revizyon/montaj teklifinde portalda kimsesi olmayan carinin yetkilisini kendiliğinden ekleme
- [x] 💻 Geri düğmesi gelinen yere döner (22.12.2026, Cenk'in videosu: cariden çekince Tekliflere atıyordu; çift geri adımı giderildi, tüm alt sayfalar ortak yapıda)
- [x] 💻 Ar-Ge tur 6 saha kalanları (23.12.2026, Cenk "bana kalan her şeyi bitir"): mahsur arızada "Yolcular kurtarıldı" (süreç, işlem geçmişi, portal, tekrar uyarısı durur), QR okunmuyorsa ofisten tek seferlik izin (Onaylar kutusu), onaylı parçalar telefonda kapanış formuna dolu gelir, beklenen kural retleri ofise düşmez (teknisyene açıklama)
- [x] 💻 (23.12.2026, ortak `useSearchInUrl`; Kişiler, Görüşme notları, Müşteri mesajları, Sözleşmesiz asansörler de eklendi) Arama kutusu ekranda kalan listelerde aramayı adrese yaz (geri dönünce boşalmasın): Personel, Giriş ve rol, Cari bakiyeleri, Demirbaş, Denetim ve etiketler, Mesaj geçmişi, Portal kullanıcıları, Satın alma, Tedarikçiler, Bakımlarım, Denetimlerim, Aracımdaki stok
- [ ] 📱 Geri düğmesini telefonda dene: Cariler → cari → Pasife al → soldan çek; teklif içinden açılan cari → üst çubukta teklif numarası
- [x] Ayarlara "Deneme SMS'i gönder" düğmesi (Verimor hatasını ekranda gösterir)
- [x] Yayın iş akışında sunucu SSH anahtarı sabitlendi
- [x] Aşama 6: malzeme ve stok (PR #14, 15.12.2026; ekran görüntüleri ve Excel gelince uyarlanacak)
- [x] Aşama 7: teklif ve sözleşme (PR #16)
- [x] Aşama 8: revizyon ve montaj iş emirleri (PR #22)
- [x] Arapçanın kaldırılması ve canlı test düzeltmeleri (PR #25)
- [x] Aşama 6, 7, 8 canlı uçtan uca testi (16.12.2026)
- [x] Aşama 9: yıllık denetim takibi (PR #25)
- [x] Aşama 9 canlı uçtan uca testi (23.12.2026: DNT-2026-0002 test kaydı AL-00001 üzerinde; sarı etiket 120 gün, kusur giderildi. Denetim silinmez, yalnız "Düzeltme yap"; ayrı denetim PDF'i yok, yüklenen rapor belgedir)
- [x] Aşama 10 sunucu (cari, tahsilat, kasa/banka, çek, Açılış Fişi, online ödeme altyapısı, BAYT aktarımı)
- [x] Aşama 10 web ekranları: ofis (Cari ve tahsilat menüsü), saha (Tahsilatlarım / Tahsilat al), portal (Hesabım); sahibin telefondan bakıp onaylaması bekleniyor
- [x] Aşama 11 sunucu (giden kutusu, e-posta, anlık bildirim, mesaj geçmişi, mesaj metinleri, bildirim tercihleri; WhatsApp kapalı yer tutucu)
- [x] Aşama 11 web ekranları (mesaj geçmişi, mesaj ayarları ve metinleri, bildirim tercihleri, anlık bildirim izni, şifre sıfırlama ve abonelikten çıkış sayfaları); sahibin telefondan bakıp onaylaması bekleniyor
- [x] 💻 Aşama 12 sunucu (izin, giriş-çıkış ve puantaj, avans ve personel hesabı, harcama, zimmet, personel belgeleri, performans; günlük taramalar)
- [x] 💻 Aşama 12 web ekranları (ofis personel menüsü, saha "Günü başlat/bitir", İzinlerim, Harcamalarım, Zimmetlerim, Performansım)
- [x] 💻 Ek istekler 1 sunucu (acil parça talebi, müşteri adına onayda onay veren kişi, en çok arıza yapan asansörler; 17.12.2026)
- [x] 💻 Ek istekler 1 web ekranları (17.12.2026): saha "Parça ekle / Onaya gönder / Sonra döneceğim" (çekimsiz kuyruk), ofis talep ekranı (`/part-requests/:id`) ve listesi, ana sayfa kırmızı şeridi + açık ekranda uyarı kutusu, "Müşteri kararını işle" penceresine onay veren ad/sıfat/numara, arıza ayarlarına iki süre, ana sayfa "En çok arıza yapan asansörler" kartı ve `/faults/stats` sayfası, arıza listesine tarih/sebep/parça onayı süzgeci, portalda "Parça onayı bekleniyor"
- [ ] 📱 Ek istekler 1 ekranlarına telefondan bakıp onay ver (saha parça talebi, ofis talep ekranı, ana sayfa şeridi ve "En çok arıza" kartı, "Tümünü göster" sayfası)
- [x] Web bildirimi VAPID anahtarları: GitHub'a eklenmesi gerekmiyor; yayın betiği sunucuda ilk yayında bir kez üretip `/opt/artlift/.env.secrets`'e yazıyor (düzeltildi 18.12.2026; önceki not yanlıştı). Kopyaları her gece yedeğin içinde.
- [ ] Verimor dokümanından "ticari değil" alanının adını ve teslim raporu yöntemini doğrula
- [x] Satış öncesi destek hazırlığı: GitHub > Actions > "Sunucu bakımı" (teşhis / önceki sürüme dön; 20.12.2026), acil durum el kitabına eklendi. (Yedek, geri yükleme ve izleme Aşama 15'te.)
- [x] 💻 Aşama 14 sunucu: cihaz kaydı, saha veri paketi, işlenemeyen saha kayıtları, uygulama bildirimi kanalı (Expo), müşteri bildirimleri, hesap silme, sürüm denetimi, teknisyen kapsamı (`ASSIGNED`), konum işareti
- [x] 💻 Aşama 14 mobil uygulama (`apps/mobile`): teknisyen, ofis ve müşteri ekranları, çevrimdışı paket ve gönderim kuyruğu, bildirimler, yüz/parmak iziyle açma
- [x] 💻 Aşama 14 web: hesap silme sayfası, uygulama bağlantı dosyaları, QR sayfasında "Uygulamayı indir", web saha ekranında "uygulamayı kullanın" uyarısı, ofis "Telefonlar" ve "İşlenemeyen saha kayıtları" ekranları
- [ ] 💻 Aşama 14 mağaza hazırlığı: görseller ve açıklamalar (tasarım birimi), Apple/Google gizlilik formları taslağı, kritik uyarı başvuru metni, inceleme ekibi için deneme hesapları
- [x] 💻 Aşama 15 kod (18.12.2026): şifreli gece yedeği + doğrulama, "Yedekler" sayfası ve tek tuşla geri dönüş, yedek uyarıları, yayın öncesi yedek ve başarısız yayında geri dönüş, anahtarlı yayına kilitlenmesiz geçiş, güvenlik duvarı/fail2ban/otomatik güncelleme/kayıt sınırları, güvenlik başlıkları, eksik ortam değişkenleri, 22:30 toplu yayın seçeneği
- [ ] 💻 Aşama 15 sunucuda ilk çalıştırma sonrası kontrol: gece yedeği "Doğrulandı" mı, `systemctl list-timers` çıktısı, güvenlik başlıkları dış testi, disk durumu
- [x] 💻 Aşama 15: UptimeRobot izleme adreslerini sahibe ver; SSH anahtarı üretme adımlarını telefon/bilgisayar ekranına göre yaz (19.12.2026, el kitabında)
- [x] 💻 Aşama 15: test verisi tarama listesi (yalnız okur; PR 74) ve sahibe onay tablosu (Ayarlar > Veri temizliği: seç, önizle, onayla; PR 126)
- [ ] 💻 Aşama 15 geçiş günü: veritabanını sıfırlama ya da Veri temizliği'nden onaylı test temizliği (Cenk'in "gerçek iş girildi mi" cevabına göre; geçiş günü yapılır)
- [x] 💻 Aşama 15: el kitabı (1 sayfa): Turhost konsolu, yedekten dönüş, kimi aramalı, hangi parola nerede (19.12.2026: "Artlift acil durum el kitabı", https://claude.ai/artifact/RMc2V14rXLHFAszmUsLCJJ)
- [x] 💻 Cenk 22.12.2026 üç istek: dil seçimi Ayarlar > Dil ve Profilim > Dil'e (üst çubuk ve kişi menüsünden kalktı, hesaba kaydedilir), Profilim'den profil fotoğrafı, avatardan açılan Profilim'de "‹ Geri"
- [x] 💻 Mobil uygulamada (apps/mobile) profil fotoğrafı yükleme ve fotoğrafların gösterimi (23.12.2026: "Ben"de kamera/galeri, kare, 512 px, kaldır; teknisyen seçici ve ofis arıza listesinde yuvarlak resim)
- [x] 💻 Cenk 23.12.2026: portalda (arıza, bakım, Mesajlar) personelin fotoğrafı; müşteri yalnız kendi kaydındaki personelin fotoğrafını imzalı adresle görür
- [x] 💻 Mobil uygulamanın müşteri ekranlarında (Mesajlar, arıza, bakım, yeni mesaj) personel fotoğrafı (23.12.2026, imzalı adresle)
- [x] 💻 Profil fotoğrafı dosya temizliği (23.12.2026): değiştirince/kaldırınca ve hesap silinince hemen; işten ayrılışta 30 gün sonra gece taraması (30 gün varsayım, avukat metniyle teyit)
- [x] 💻 Cenk 23.12.2026: Ayarlar (ve Raporlar, Onaylar) alt sayfalarında üst çubukta "‹ Ayarlar" ve soldan çekme; Ayarlar > Hızlı menü (aç/kapat, kişisel başlık, sürükle-sırala, varsayılana dön)
- [x] 💻 Cenk 23.12.2026: Dağıtım panosu ikinci adım: işi teknisyene sürükle-bırak (masaüstü) / "Ata" seçici (telefon, klavye, harita), 5 sn "Geri al"
- [ ] 💻 Dağıtım panosu üçüncü adım: zaman çizelgesi (teknisyen başına saat şeridi) ve harita işaretini listeye sürükleme (Cenk isterse)
- [x] 💻 Cenk 23.12.2026: Hızlı menüye programdaki herhangi bir sayfayı ya da "yeni kayıt" işlemini ekleme (Sayfa ekle; arama, grup başlıkları, izne göre süzme, eklenen madde silinebilir)
- [x] 💻 Mobil uygulamada (apps/mobile) Hızlı menü düzeninin kullanılması (23.12.2026: üst çubukta "+"; uygulamada ekranı olmayan madde web'de açılır, bilinmeyen madde atlanır)
- [x] 💻 Cenk 26.12.2026: telefon menüsü yeniden tasarlandı (kendin düzenlediğin Sık kullandıklarım, yazısız bölüm satırları, temaya uyan renk) ve alt çubuk iPhone köşesinde kesilmiyor
- [ ] 📱 **Dene (Sık kullandıklarım, 26.12.2026):** alttaki Menü'yü aç, bir simgeye basılı tut, birini sil, artıyla yenisini ekle, sürükleyip sırala, Bitti'ye bas; alttaki "Ana sayfa" ve "Menü" yazıları tam okunuyor mu bak
- [x] 💻 Cenk 26.12.2026: tek apartmanda bina ayrıca açılmıyor; yeni caride "Kaç asansör var?", cari sayfasında "Asansörler" kartı ve "Asansör ekle" (1. parça)
- [ ] 📱 **Dene (tek apartman, 26.12.2026):** Cariler > Yeni cari, adını yaz, "Kaç asansör var?" 2 yap, kaydet; cari sayfasında "Asansörler" bölümünde 2 asansör çıkıyor mu, "Asansör ekle" ile bir tane daha eklenebiliyor mu bak
- [x] 💻 Yönetim şirketi (2. parça): cari türü üç kart, şirkete bağlı cariler, "Yönetilen binalar" ve toplam bakiye
- [x] 💻 Yönetim şirketi (3. parça): müşteri portalında şirketin tüm binaları görmesi, bina yöneticisinin yalnız kendi binasını görmesi (sunucu; web ve telefon uygulaması aynı uçları kullanır)
- [ ] 📱 **Dene (yönetim şirketi, 26.12.2026):** Cariler > Yeni cari > "Yönetim şirketi" kartını seç, kaydet; sayfasında "Bina ekle" ile bir apartman ekle; şirket sayfasında bina, asansör sayısı ve bakiyesiyle görünüyor mu bak
- [ ] 💻 Telefon uygulamasında (apps/mobile) şirket yöneticisi hesabıyla çok binalı görünümü gerçek cihazda dene
