# Aşama 7 — Teklif motoru + sözleşmeler (TASLAK)

Durum: **Taslak, proje sahibinin onayı bekleniyor.** Tarih: 15.12.2026.
Bu dosya `docs/01-gereksinimler.md`'yi değiştirmez. Sahip soruları cevaplayınca "Aşama 7 kararları" bölümü 01'e taşınır, bu dosya kaldırılır.

> Liftdesk teklif ekranları ve örnek teklif PDF'leri henüz gelmedi (bkz. `03-yapilacaklar.md` > Aşama 7). Aşağıdakiler sektör bilgisi ve mevcut gereksinimlere dayanır; ekranlar gelince Liftdesk'in iş mantığıyla karşılaştırılıp güncellenir.

---

## 1. Sahibe sorulacaklar (telefondan cevaplanabilir)

Her sorunun altında **önerimiz** var. "Evet" derseniz önerdiğimiz gibi yaparız.

1. **Teklif numarası ve geçerlilik:** Tüm teklifler tek sırayla `TKL-2026-0001` diye numaralansın, her teklif **30 gün** geçerli olsun, cevap gelmezse **7 gün sonra** size hatırlatılsın. Uygun mu?
   - Öneri: Evet. Tek sıra karışıklığı önler (tür zaten teklifin üstünde yazar); 30 gün sektörde yaygın, teklif başına değiştirilebilir.

2. **KDV:** Fiyatları **KDV hariç** yazalım, üzerine **%20 KDV** eklensin; **tevkifat** yalnızca seçtiğiniz teklifte uygulansın (ör. kamu kurumu, büyük firma). Uygun mu?
   - Öneri: Evet. Liftdesk'teki "KDV ekle" ayarı cari kartında zaten var; tevkifatı her teklife varsayılan koymak, apartman tekliflerinde yanlış tutar çıkarır.

3. **Bakım sözleşmesi süresi:** Sözleşme **1 yıllık** olsun ve süre bitince **aynı fiyatla kendiliğinden 1 yıl uzasın**; bitmeden **30 gün önce** ofise uyarı gelsin, oradan tek tıkla zamlı yenileme teklifi hazırlansın. Yoksa süre bitince sözleşme kapansın mı?
   - Öneri: **Kendiliğinden uzasın.** Apartmanlarda bakım sözleşme bitse de sürüyor; kapanırsa her ay yüzlerce "süresi bitti" uyarısı çıkar. Zam, yenileme teklifinde yüzde yazarak yapılır.

4. **Liftdesk'teki bakım ücretleri:** Liftdesk'ten gelen bakım ücreti ve sözleşme tarihleriyle her asansör için **sözleşme otomatik açılsın** mı (siz sonra kontrol edersiniz)?
   - Öneri: Evet. Elle girmek yüzlerce kayıt demek; otomatik açılanlar "Liftdesk'ten aktarıldı" diye işaretlenir, ücreti veya tarihi eksik olanlar ayrı listede gösterilir.

5. **Teklif onayı nasıl alınır:** Bina yöneticisi **portaldan "Onayla"** diyebilsin; ayrıca ofis de "müşteri telefonda/yazılı onayladı" diye **elle işaretleyebilsin** (isterse imzalı kâğıdın fotoğrafını ekler). Uygun mu?
   - Öneri: Evet, ikisi birden. Yöneticilerin çoğu portala girmeyecek; yalnızca portal onayı olursa işler takılır. Elle işaretlemede kimin, ne zaman işaretlediği kayda geçer.

6. **Aday müşteri:** Henüz müşterimiz olmayan yere teklif verirken kişi/bina bilgisi **cari listesinde "Aday" etiketiyle** tutulsun, teklif onaylanınca normal cariye dönsün. Uygun mu?
   - Öneri: Evet. Ayrı bir liste tutmak aynı kişinin iki kez girilmesine yol açar; aday cariler bakım listesine, borca ve portala girmez.

7. **Revizyon (EN 81-20) madde listesi:** Revizyon tekliflerinde kullandığınız madde listesi (Liftdesk'teki veya bir Excel) elinizde **var mı**?
   - Öneri: Varsa gönderin, onu başlangıç listesi yaparız. Yoksa bu aşamada revizyon teklifi serbest kalemlerle hazırlanır, renkli (mavi/sarı/kırmızı) madde listesi revizyon iş emri aşamasına (8) kalır.

8. **Teklifi müşteriye gönderme:** Şimdilik teklif **PDF olarak indirilsin / telefonun paylaş menüsünden (WhatsApp, e-posta) gönderilsin** ve bina yöneticisine portal bağlantısıyla **SMS** gitsin; sistemin kendisinin e-posta atması bildirim aşamasına (11) kalsın. Uygun mu?
   - Öneri: Evet. Sistemden e-posta için firma adına e-posta hesabı ve ayarı gerekir; bu bekletmesin. SMS altyapısı (Verimor) zaten hazır.

---

## 2. Taslak karar metni (01-gereksinimler.md'ye eklenecek)

Aşağıdaki metin yukarıdaki **önerilerin kabul edildiği** varsayımıyla yazıldı. **[V]** işaretli maddeler sahibin cevabına bağlı varsayımdır; cevap farklıysa o madde değişir.

### Aşama 7 kararları (taslak)
> Liftdesk teklif ekranları ve örnek teklif PDF'leri henüz gelmedi; aşağıdakiler varsayımdır, ekranlar gelince güncellenir.
- **Tek teklif motoru:** tipler Bakım, Revizyon, Tamirat, Montaj, Yedek parça. Hepsi aynı ekran ve aynı kalem yapısıyla hazırlanır; tipe göre ek bölümler açılır (bakım: asansör başına aylık ücret; revizyon: müşteriye ait işler listesi).
- **Numara** `TKL-YYYY-NNNN`, tüm tipler tek sırada; sunucu verir, değiştirilemez. **[V1]** Gönderilmiş teklif düzenlenemez; değişiklik gerekiyorsa **yeni revizyon** açılır (`TKL-2026-0012 / Rev.1`), eskisi "Yerine yenisi geldi" olur ve görünür kalır.
- **Durumlar:** Hazırlanıyor → Gönderildi → Onaylandı / Reddedildi / **Süresi doldu** → İşe dönüştü. Ayrıca İptal (gerekçeli). "Süresi doldu" geçerlilik tarihi geçince kendiliğinden konur; ofis süreyi uzatıp yeniden gönderebilir. (5.3'teki akışa "Süresi doldu" ve "İptal" eklenmesi önerilir.)
- **Geçerlilik** varsayılanı **30 gün**, teklif başına değişir; firma ayarından değişir. Cevapsız teklif için gönderimden **7 gün** sonra hazırlayana ve ofise hatırlatma. **[V1]**
- **Kalemler:** malzeme kartından seçilir (satış fiyatı ve KDV oranı karttan gelir, teklifte değiştirilebilir) veya serbest yazılır (işçilik, hizmet). Kalemde miktar, birim, birim fiyat, indirim (yüzde veya tutar), KDV oranı. Teklif altında genel indirim.
- **Para ve vergi:** para birimi TL. Fiyatlar **KDV hariç** girilir, varsayılan KDV **%20** (kalemde değişir). **Tevkifat** teklif bazında seçilir (yok / 2/10 / 5/10 / 7/10 / 9/10), varsayılan **yok**; carinin "KDV ekle" ayarı kapalıysa teklif KDV'siz hazırlanır. **[V2]** Tutarlar kalem bazında hesaplanır ve 2 haneye yuvarlanır; toplamlar sunucuda hesaplanır.
- **İç maliyet ve kâr:** her kalemde maliyet (malzemede alış fiyatından gelir) ve işçilik maliyeti girilebilir; kâr tutarı ve oranı hesaplanır. Bu alanlar yalnızca maliyet yetkisi olana görünür; **PDF'e, portala ve SMS'e asla girmez.**
- **Onay yolları:** (1) bina yöneticisi portaldan Onayla / Reddet (red gerekçesi isteğe bağlı); onaylayanın adı, zamanı ve cihaz bilgisi kaydedilir. (2) Ofis "müşteri onayladı / reddetti" diye elle işaretler; nasıl onaylandığı (telefon, yazılı, e-posta, yüz yüze) seçilir, isteğe bağlı imzalı belge fotoğrafı eklenir. Kim, ne zaman işaretledi işlem geçmişine yazılır. **[V5]** Cari düzeyindeki yönetici carinin tüm binalarının tekliflerini görür. Görevli ve sakin teklif görmez.
- **Gönderim:** teklif PDF'i indirilir veya telefonun paylaş menüsüyle gönderilir. "Gönderildi" işaretlenince bina yöneticisine (carinin SMS ayarı açıksa) portal bağlantılı SMS gider. Sistemden e-posta Aşama 11'de. **[V8]**
- **Aday müşteri:** cari kaydında **"Aday"** durumu. Aday cari ad + telefonla açılabilir (vergi bilgisi sonra), bina ve asansör bilgisi kabaca girilebilir. Aday cariler bakım listesine, borca, portala ve QR etiketine girmez. Teklif onaylanınca ofis eksik bilgileri tamamlayıp "Müşteriye dönüştür" der; mükerrer kayıt uyarısı burada da çalışır. **[V6]**
- **Onaydan sonra:** onaylanan **bakım teklifi** tek tıkla sözleşmeye dönüşür (asansörler ve aylık ücretler tekliften gelir). **Revizyon/montaj** teklifi "İş emri bekliyor" listesine düşer; iş emri Aşama 8'de açılır. **Tamirat/yedek parça** teklifi onaylanınca ilgili arızaya/asansöre bağlı "yapılacak iş" olarak görünür; cariye borç yazılması Aşama 10'da.
- **Arızadan teklif:** arıza kaydından "Parça teklifi hazırla" ile asansör, cari ve kullanılan/gereken parçalar dolu bir taslak açılır (5.2: ücretli parça önce teklif). **Teknisyen teklif hazırlamaz, fiyat görmez;** sahadan yalnızca "teklif gerekiyor" notu ve fotoğraf gönderir, ofise taslak olarak düşer.
- **Sözleşme kaydı:** cari, sözleşme numarası `SZL-YYYY-NNNN`, başlangıç, bitiş, süre (varsayılan **1 yıl**), **kendiliğinden uzama** (varsayılan açık), ödeme şekli notu, şartlar metni; altında asansör satırları ve her asansörün **aylık bakım ücreti**. Bir asansörün aynı anda tek aktif sözleşmesi olur. **[V3]**
- **Fiyat geçmişi:** ücret değişikliği eski fiyatın üzerine yazılmaz; "şu tarihten itibaren geçerli" yeni fiyat satırı eklenir. Bakım tamamlandığında **o tarihte geçerli** ücret bakım kaydına yazılır (bugüne kadar Liftdesk değeri kullanılıyordu).
- **Sözleşme durumları:** Taslak → Aktif → Süresi doldu (uzamayan) / Feshedildi. Kendiliğinden uzayan sözleşme bitişte aynı fiyatla 1 yıl uzar ve işlem geçmişine yazılır. Fesihte (tarih + gerekçe) ofise o asansörleri **arşive alma önerisi** gösterilir; otomatik arşivlenmez.
- **Süresi biten sözleşmede** aylık bakım açılmaya **devam eder**; ofis listesinde "sözleşmesiz/süresi bitmiş" işareti görünür.
- **Yenileme:** bitişe **30 gün** kala ofise uyarı ve "bitişi yaklaşanlar" listesi. Listeden tek tıkla yenileme teklifi: mevcut asansörler ve ücretler gelir, **artış yüzdesi** yazılır (toplu seçimle birden fazla sözleşmeye aynı yüzde uygulanabilir). Onaylanınca yeni fiyat yeni dönem başından geçerli olur. **[V3]**
- **Liftdesk aktarımı:** aktarımda saklanan bakım ücreti ve sözleşme tarihleriyle her aktif asansör için sözleşme **otomatik açılır**, "Liftdesk'ten aktarıldı" işaretlenir. Aynı carinin aynı başlangıç/bitiş tarihli asansörleri tek sözleşmede toplanır. Bitiş tarihi yoksa 1 yıl varsayılır; ücreti olmayanlar "ücreti eksik" listesinde gösterilir. Tekrar çalıştırmak mükerrer sözleşme açmaz. **[V4]**
- **Revizyon madde listesi (EN 81-20):** sahibin listesi gelirse firma ayarında başlangıç listesi olur (madde, mavi/sarı/kırmızı önem, varsayılan fiyat). Gelmezse bu aşamada revizyon teklifi serbest kalemle hazırlanır; renkli liste Aşama 8'e kalır. **[V7]**
- **PDF:** firma logosu ve bilgileri, müşteri, bina/asansörler, kalemler, KDV ve tevkifat dökümü, genel toplam, geçerlilik tarihi, şartlar metni (firma ayarında tipe göre şablon), imza/kaşe alanı. İç maliyet ve kâr yok.
- **Raporlar:** cevap bekleyen teklifler (gün sayısıyla), duruma ve tipe göre teklif listesi, kabul oranı, bitişi yaklaşan/biten sözleşmeler, asansör başı aylık bakım geliri. Excel çıktısı Aşama 13'te.

---

## 3. Kabul kriterleri (taslak, örnekler)

- **Verilen** Teknisyen rolündeki kullanıcı, **olduğunda** teklif listesini veya bir teklifi istediğinde, **o zaman** erişim reddedilir; bakım ekranında ücret görünmez.
- **Verilen** iç maliyet ve kâr girilmiş bir teklif, **olduğunda** PDF'i alındığında veya bina yöneticisi portalda açtığında, **o zaman** maliyet/kâr alanları hiçbir yerde yer almaz.
- **Verilen** gönderilmiş bir teklif, **olduğunda** ofis kalem fiyatını değiştirmek istediğinde, **o zaman** değişiklik ancak yeni revizyonla yapılır, eski sürüm okunur kalır.
- **Verilen** geçerlilik tarihi geçmiş ve cevap gelmemiş bir teklif, **olduğunda** gün değiştiğinde, **o zaman** teklif "Süresi doldu" olur ve portalda onay düğmesi görünmez.
- **Verilen** iki ayrı binanın yöneticisi, **olduğunda** A binasının yöneticisi B binasının teklif bağlantısını açtığında, **o zaman** kayıt bulunamadı (404) döner.
- **Verilen** 1 Ocak'tan geçerli yeni fiyatı olan sözleşme, **olduğunda** 30 Aralık'ta başlatılıp çekimsizlik yüzünden 2 Ocak'ta sunucuya ulaşan bakım, **o zaman** bakımın **yapıldığı tarihteki** (eski) fiyatı yazılır.
- **Verilen** onaylanmış bakım teklifi, **olduğunda** ofis "Sözleşmeye dönüştür" dediğinde, **o zaman** asansörler ve ücretler tekliften gelen aktif sözleşme oluşur; teklif "İşe dönüştü" olur, iki kez dönüştürülemez.
- **Verilen** Liftdesk aktarımı yapılmış firma, **olduğunda** sözleşme aktarımı iki kez çalıştırıldığında, **o zaman** ikinci çalıştırma yeni sözleşme açmaz.

---

## 4. Kapsam dışı (bu aşamada yok)

- Sistemden e-posta gönderimi (Aşama 11), WhatsApp API (Aşama 11).
- Cariye borç yazma, faturalama, BAYT (Aşama 10).
- Revizyon/montaj iş emri, son muayene formu (Aşama 8).
- Denetim kusurundan otomatik revizyon teklifi (Aşama 9 sonrası).
- Döviz (EUR/USD) teklif: gereksinim yalnızca TL diyor. Montaj tekliflerinde döviz ihtiyacı çıkarsa ayrıca konuşulur.
- Elektronik imza (e-imza / KEP).

## 5. Mimara ve geliştiriciye notlar

- Bakım tamamlamada ücret bugün `elevator.import_data.maintenancePrice`'tan okunuyor (`apps/api/src/maintenance/maintenance.service.ts`). Sözleşme gelince **o tarihte geçerli sözleşme fiyatından** okunmalı; sözleşmesi olmayan asansörde geçiş dönemi için Liftdesk değerine düşülmesi önerilir.
- `import_data` içinde mevcut alanlar: `maintenancePrice` (metin, 2 hane), `contractStart`, `contractEnd`, `nextMaintenanceDate`, `previousMaintenanceDate`. Liftdesk'te sözleşme ayrı kayıt değil, asansör satırında; gruplama kuralı yukarıda.
- Cari tablosunda `addVat` (KDV ekle) ve `eInvoice` alanları var; teklif varsayılanları buradan beslenir. "Aday" durumu için cari tablosunda durum alanı gerekir.
- Malzemede `salePrice`, `vatRate`, `purchasePrice` (iç) mevcut; kalemde fiyatlar **anlık görüntü** olarak saklanmalı (karttaki fiyat sonra değişse de teklif değişmez).
- İzin önerisi (adlar mimarda kesinleşir): `quote.read`, `quote.create`, `quote.send`, `quote.record_decision` (müşteri adına onay/red işaretleme), `quote.view_cost`, `contract.read`, `contract.manage`; portal tarafı için bina yöneticisine özel `portal.quote`.
- Belge sıraları: `TKL`, `SZL` mevcut `belge_sirasi` yapısıyla.
