# Aşama 13 Taslağı — Raporlar ve yönetim paneli

Tarih: 17.12.2026 · Durum: **Taslak, sahibin cevabını bekliyor** · Hazırlayan: ürün analisti

> Liftdesk rapor ekranlarının görüntüsü elimizde yok. Bu taslak **varsayımla** yazıldı: Liftdesk'te de arıza/bakım listesi, cari bakiye ve basit Excel çıktısı olduğunu varsaydık. Görüntü gelirse eksik bir rapor varsa ekleriz.

---

## Kısaca (Cenk için)

- Raporların **çoğu zaten var**: önceki aşamalarda her listeye süzgeç koyduk (ör. "bu ay bitmemiş bakımlar", "90 günü geçmiş borçlar", "süresi geçen etiketler"). Bu aşamada bunlara **"Excel'e aktar"** düğmesi eklenir; tek tek yeniden yazılmaz.
- **Gerçekten eksik olanlar** az ama önemli: (1) yalnız sizin göreceğiniz **yönetim paneli** (bu ay ne kadar iş yaptık, ne kadar tahsil ettik, geçen aya göre nasıl), (2) **kârlılık** (hangi asansör/cari bize kazandırıyor, hangisi kaybettiriyor), (3) **firma geneli arıza süreleri**, (4) **en çok kullanılan parçalar**, (5) **müşteriye aylık bakım özeti**, (6) **pazartesi sabahı özet e-postası**.
- Menüye tek bir **"Raporlar"** sayfası gelir: tüm raporlar tek yerde, her biri telefonda okunur, her birinden Excel alınır.
- **Maliyet ve kâr** yalnız sizde (ve sizin izin verdiğiniz kişide) görünür; Excel'e de yalnız size çıkar. Müşteriye giden hiçbir şeye girmez.
- **Kişisel veri:** kim hangi listeyi Excel'e aldıysa kayda geçer (kim, ne zaman, hangi liste, kaç satır).
- Sizden **8 kısa cevap** istiyoruz (A bölümü). Hepsine "önerdiğiniz gibi" diyebilirsiniz.

---

## A. Proje sahibine sorular

Her soruya tek kelimeyle cevap verebilirsiniz. **Kalın** olan önerimizdir.

**1. Yönetim panelini (ciro, tahsilat, kâr) kim görsün?**
- **Yetkili** — yalnız siz (ve "Yetkili" rolü verdiğiniz kişi).
- Ofis — ofis personeli de görsün.
> Neden: ciro ve kâr şirketin en hassas bilgisi. Ofis bugünkü ana sayfayı (açık arıza, bakım, teklif sayıları) görmeye devam eder; isterseniz bir kişiye sonradan tek tek izin verilir.

**2. Panelde "ciro" deyince hangi sayıyı görmek istersiniz?**
- **Borç** — o ay müşterilere borç yazılan tutar (yapılan bakım, onaylı tamirat, iş emri). İşi yaptığınız ay görünür.
- Fatura — BAYT'ta faturası kesilen tutar (fatura kesildikten sonra görünür, gecikmeli).
- Tahsilat — kasaya giren para.
> Neden: "Borç" işin yapıldığı ayı gösterir ve hemen görünür. Tahsilat zaten yanında ayrı kutucuk olarak durur; fatura BAYT'ta takip ediliyor.

**3. Rakamlar neyle karşılaştırılsın?**
- Geçen ay
- Geçen yılın aynı ayı
- **İkisi**
> Neden: bakım işinde mevsim etkisi var (ör. ağustos tatili, kış arızaları). İlk yıl geçen yıl verisi olmadığı için o sütun boş kalır, sorun olmaz.

**4. Kârlılık raporunda maliyete ne girsin?**
- **Malzeme** — yalnız kullanılan parçaların alış fiyatı (+ iş emrine bağlı harcamalar).
- İşçilik de — buna ek olarak teknisyen başına sabit bir "saat/gün maliyeti" ayarı girersiniz.
> Neden: sistemde maaş tutulmuyor (KVKK ve sizin kararınız). Uydurma bir işçilik rakamı kârı yanlış gösterir. Önce malzemeyle başlayıp güvendiğinizde işçiliği ekleriz.

**5. Her pazartesi sabah size özet e-postası gelsin mi?**
- **Haftalık** — pazartesi 08:30, geçen haftanın özeti.
- Aylık — her ayın 1'inde, geçen ayın özeti.
- Hayır
> Neden: sahadayken paneli açmadan durumu görürsünüz. E-postada yalnız sayılar olur; müşteri adı/telefonu ve Excel eki olmaz (e-posta kaybolursa kişisel veri sızmasın).

**6. Bina yöneticisine aylık bakım özeti verelim mi?**
- Otomatik e-posta — her ay yöneticiye e-postayla gider.
- **Portal** — yönetici portalda "Aylık özet" sayfasını görür ve PDF indirir; ofis isterse tek tıkla e-postalar.
- Hayır
> Neden: her ay yüzlerce e-posta çoğunlukla okunmadan gider ve "istenmeyen" klasörüne düşme riski artar. Yönetici apartman toplantısından önce portaldan indirir. İleride otomatik gönderim ayardan açılabilir.

**7. Listeleri Excel'e kim aktarabilsin?**
- Yetkili — yalnız siz.
- **Ofis de** — ofis kendi görebildiği listeleri Excel'e alabilir (maliyet/kâr sütunları hariç).
> Neden: ofisin günlük işi (ör. borç listesini muhasebeciye göndermek) Excel'e bağlı. Her indirme kayda geçer; maliyet sütunları yalnız size çıkar.

**8. Excel'de müşteri telefonu ve e-postası olsun mu?**
- Hayır — hiç olmasın.
- **Yetkili** — yalnız yetkilinin Excel'inde olsun, ofisinkinde olmasın.
- Herkes — Excel'e aktarabilen herkesinkinde olsun.
> Neden: telefon listesi dışarı çıktığında en çok zarar veren kişisel veridir (KVKK). Ofis ekranda telefonu görmeye devam eder; yalnız toplu dosyaya girmez.

---

## B. Aşama 13 kararları (taslak)

### B.1 Bugün ne var, ne eksik?

"Var" = liste ekranında süzgeçle bugün alınabiliyor. "Kısmen" = bir parçası var. Excel çıktısı **hiçbirinde yok** (yalnız BAYT aktarım dosyası ve şablonlar var).

| Rapor | Söz verildiği yer | Bugün | Bu aşamada eklenen |
|---|---|---|---|
| Açık arızalar (duruma, teknisyene, bölgeye; mahsur; parça onayı bekleyen) | Aşama 4, Ek 1 | **Var** (arıza listesi süzgeçleri, ana sayfa) | Excel |
| En çok arıza yapan asansörler / binalar | Ek istekler 1 | **Var** (ana sayfa kartı + "Tümünü göster") | Excel, Raporlar menüsüne bağlanır, basit çubuk grafik |
| Arıza süreleri (bildirim → üstlenme → varış → çözüm), firma geneli | §5.2 | **Kısmen** — yalnız personel performansında kişi bazında | Firma geneli ortalama ve orta değer, aya göre, mahsur kalma ayrı, mesai içi/dışı ayrı |
| Tekrar eden arızalar (7/30 gün) | §5.2 | **Kısmen** — yalnız kişi performansında | Asansör bazında liste |
| Aylık bakım tamamlama | Aşama 3 | **Var** (bakım listesi: ay, durum, teknisyen, bölge; ana sayfa yüzdesi) | Ay ay karşılaştırma (son 12 ay), Excel |
| İmzasız / QR'sız / binadan uzak bakımlar | §5.1 | **Var** (bakım listesi "işaret" süzgeci) | Oranlar panelde, Excel |
| Cevap bekleyen teklifler, duruma/tipe göre | Aşama 7 | **Var** | Excel |
| Teklif kabul oranı | Aşama 7 | **Kısmen** — tek sayı, tüm zamanlar; dönem ve tip yok | Döneme, tipe ve hazırlayana göre |
| Kusurdan açılan tekliflerin kabul oranı | Aşama 9 | **Doğrulanamadı** (kodda ayrı sayı bulamadık) | Teklif kabul oranı raporunda "kaynak: kusur" süzgeci |
| Bitişi yaklaşan / biten sözleşmeler, sözleşmesiz asansörler | Aşama 7 | **Var** | Excel |
| Asansör başı aylık bakım geliri | Aşama 7 | **Kısmen** — sözleşme detayında aylık toplam var, toplu liste yok | Tüm asansörler tek listede |
| İş emirleri: açık, gecikmiş, beklemede | Aşama 8 | **Var** | Excel |
| İş emri bazında teklif tutarı ve gerçekleşen maliyet | Aşama 8 | **Kısmen** — her iş emrinin kendi ekranında (maliyet yetkisiyle) | Tüm iş emirleri tek listede (kârlılık raporunun parçası) |
| Teklif dışı malzeme kullanımı | Aşama 8 | **Kısmen** — iş emri içinde işaretli | Toplu liste |
| Etiket: yaklaşan, süresi geçen, renk dağılımı, takip bekleyen, açık kusurlar, sonucu girilmeyen randevu | Aşama 9 | **Var** (denetim listesi süzgeçleri, sayılar) | Excel |
| Cari bakiye ve yaşlandırma (0–30 / 31–60 / 61–90 / 90+) | Aşama 10 | **Var** | Excel |
| Tahsilatlar (türe, hesaba, personele, döneme), teslim edilmemiş tahsilat, kasa/banka, çek vadesi | Aşama 10 | **Var** | Excel; dönem toplamları panelde |
| Faturalanacaklar, BAYT aktarım geçmişi, ücreti eksik bakımlar | Aşama 10 | **Var** (BAYT dosyası zaten Excel) | Değişiklik yok |
| **Dönem cirosu ve tahsilat toplamı** (ay ay) | §5.11 | **Yok** | Yönetim paneli |
| Kritik stok, stok hareketleri | Aşama 6 | **Var** | Excel |
| **Toplam stok değeri** (depo depo) | Aşama 6 | **Kısmen** — malzeme başına değer var, toplam yok | Depo ve firma toplamı (maliyet yetkisiyle) |
| **En çok kullanılan / en çok bozulan parçalar** | Ek 1 kapsam dışı notu | **Yok** | Yeni rapor |
| Personel: izin bakiyesi, izin listesi, puantaj özeti, avans, harcama, zimmet, belge bitişleri, performans karşılaştırması | Aşama 12 B.13 | **Var** (sunucu ve sayfalar mevcut) | Excel (puantaj, avans kesintileri, harcamalar öncelikli) |
| Puantaj PDF'i (mali müşavire) | Aşama 12 B.4 | **Doğrulanamadı** — kararlarda var, kodda PDF uç noktası bulamadık | Bu aşamada tamamlanır (bkz. C.6) |
| SMS kullanımı (ay, olaya göre) | Aşama 11 | **Var** (mesaj ayarları) | Panelde tek satır |
| **Kârlılık** (asansör / cari / iş emri başına gelir − maliyet) | Ek 1 kapsam dışı notu | **Yok** | Yeni rapor |
| **Müşteriye aylık bakım özeti** | — (yeni) | **Yok** | Soru 6'ya göre |
| **Zamanlanmış özet e-postası** | Aşama 11 kapsam dışı | **Yok** | Soru 5'e göre |
| **Excel indirme kaydı** | KVKK | **Kısmen** — yalnız BAYT aktarımı kayda geçiyor | Her Excel/PDF rapor indirmesi kayda geçer |

### B.2 Raporlar menüsü

- Sol menüye **"Raporlar"** gelir. Açılınca konu başlıkları: **Yönetim paneli** (yetkiye bağlı), Bakım, Arıza, Teklif ve sözleşme, İş emri, Denetim, Cari ve tahsilat, Stok, Personel, Kârlılık (yetkiye bağlı).
- Her başlığın altında raporların adı ve tek satırlık açıklaması. Dokununca rapor açılır.
- **Mevcut listeler yeniden yazılmaz:** "Süresi geçen etiketler" gibi bir rapora dokununca bugünkü liste ekranı, süzgeçleri dolu olarak açılır. Böylece tek bir ekran, tek bir doğru sayı.
- Kişi yalnız görme yetkisi olduğu raporları görür; yetkisi olmayan başlık menüde hiç çıkmaz.
- Telefonda tablo yerine kart listesi (bugünkü "en çok arıza" sayfasındaki gibi).

### B.3 Yönetim paneli (yalnız yetkili — Soru 1)

Tek sayfa, telefonda yukarıdan aşağı okunur. Üstte dönem seçici: **Bu ay** (varsayılan) / Geçen ay / Bu çeyrek / Bu yıl / Tarih aralığı. Her kutucukta: sayı, karşılaştırma (Soru 3: geçen ay ve/veya geçen yılın aynı dönemi, ok ve yüzde), dokununca ayrıntı listesi.

**Para**
- **Ciro** (Soru 2'ye göre; önerimiz: dönemde yazılan borç, KDV hariç) — tür kırılımı: bakım, tamirat/parça, revizyon, montaj, elle borç. Ters kayıtlar düşülür. Açılış Fişi ciroya **girmez**.
- **Tahsilat** — dönemde giren para, türe göre (nakit, havale, kart, çek, online). Ters kayıtlar düşülür.
- **Açık bakiye** — bugünkü toplam alacak ve yaşlandırma çubuğu (0–30 / 31–60 / 61–90 / 90+). En çok borçlu 5 cari.
- **Personelde bekleyen para** — teslim edilmemiş tahsilat toplamı, en eskisi kaç günlük.
- **Faturalanmayı bekleyen** — BAYT'a aktarılmamış borç toplamı.

**İş**
- **Bakım tamamlama oranı** — dönemde açılan bakımların tamamlanma yüzdesi; ayrıca imzasız, QR'sız ve binadan uzak oranları. Son 12 ayın küçük çizgisi.
- **Arıza** — açılan arıza sayısı, mahsur kalma sayısı; **ortalama üstlenme süresi** (mesai içi), **ortalama varış süresi** (mahsur kalma ayrı), **ortalama çözüm süresi**. Ortalamanın yanında "orta değer" de yazar (bir uzun arıza ortalamayı bozmasın).
- **Teklif** — gönderilen teklif sayısı ve tutarı, **dönüşüm oranı** (onaylanan ÷ karara bağlanan), tipe göre; cevap bekleyen tutar.
- **İş emirleri** — devam eden, gecikmiş, bu dönem teslim edilen.
- **Denetim** — süresi geçen etiket sayısı, kırmızı/sarı etiketli asansör sayısı.

**Varlık**
- **Stok değeri** — depo depo ve toplam (alış fiyatıyla; yalnız maliyet yetkisiyle). Kritik stoktaki malzeme sayısı.
- **Asansör sayısı** — aktif, montajda, arşivde; sözleşmesiz olanlar.

**Personel özeti** (yalnız `performance.read`)
- Teknisyen başına tek satır: tamamlanan bakım, çözülen arıza, ortalama varış süresi, imzasız kapatma oranı, izinli gün. **Sıralama ve puan yok** (Aşama 12 kararı); bağlam (sorumlu asansör sayısı, nöbet haftası) yanında görünür.

Kurallar:
- Paneldeki her sayı, dokununca o sayıyı oluşturan kayıtları listeler; listedeki toplam paneldekiyle **aynı** olmalıdır.
- Para tutarları KDV hariç gösterilir; "KDV dahil göster" anahtarı vardır.
- Hesap Türkiye saatine göre yapılır (ayın son günü 23:30'daki bakım o aya sayılır).
- Paneldeki sayılar en fazla birkaç dakika eskidir; sayfanın altında "Son güncelleme: 14:32" yazar.

### B.4 Kârlılık raporu (yalnız maliyet yetkisi)

- **Üç görünüm:** asansör başına, cari başına, iş emri başına. Dönem seçilir (varsayılan son 12 ay).
- **Gelir:** dönemde o asansöre/cariye yazılan borçlar (KDV hariç; ters kayıtlar düşülmüş).
- **Maliyet (Soru 4 "Malzeme" ise):** o asansörde bakım, arıza ve iş emrinde kullanılan malzemenin alış maliyeti + iş emrine bağlanmış harcamalar (Aşama 12). Soru 4 "İşçilik de" ise ek olarak ayardaki adam-gün/saat maliyeti × harcanan süre.
- **Kâr = gelir − maliyet**, ve kâr oranı. Satıra dokununca kalem kalem döküm.
- Liste en az kârlıdan başlar ("zarar eden asansörler" ilk bakılacak şey).
- Maliyeti bilinmeyen parça (alış fiyatı boş malzeme veya kayıtsız parça) varsa satırda **"maliyet eksik"** uyarısı çıkar; o satırın kârı "en az şu kadar" diye değil, eksik işaretiyle gösterilir.
- Bu aşamadan önceki kullanımlarda o anki alış fiyatı kayıtlı değildir; bugünkü alış fiyatıyla hesaplanır ve **"tahmini"** işaretlenir (bkz. C.5).
- Hiçbir kârlılık bilgisi portala, müşteri PDF'ine, SMS'e veya e-postaya girmez.

### B.5 Yeni raporlar (eksik olanlar)

- **Arıza süreleri:** ay ay; mesai içi / mesai dışı (nöbet) / mahsur kalma ayrı; bölgeye ve teknisyene göre süzülür. Firma ayarına isteğe bağlı **hedef süre** girilebilir (ör. mahsur kalmada 30 dk varış); hedefi aşanlar kırmızı görünür. Hedef boşsa renk yok.
- **En çok kullanılan parçalar:** dönemde bakım/arıza/iş emrinde kullanılan malzemeler, adet ve (maliyet yetkisiyle) tutar; "yalnız arızalar" süzgeciyle **"en çok bozulan parçalar"** olur. Asansör tahrik tipine göre süzülür.
- **Tekrar eden arızalar:** kapanıştan sonra 7/30 gün içinde aynı asansörde yeni arıza (kullanıcı hatası hariç; Aşama 12 kuralı), asansör bazında.
- **Asansör başı bakım geliri:** tüm aktif asansörler, geçerli aylık ücret, sözleşme bitişi; ücreti boş olanlar en üstte.
- **Teklif dönüşüm raporu:** döneme, tipe, hazırlayana ve kaynağa (arıza, kusur, yenileme, elle) göre gönderilen / onaylanan / reddedilen / süresi dolan sayı ve tutar.

### B.6 Excel dışa aktarma

- B.1 tablosundaki her listede ve her raporda **"Excel'e aktar"** düğmesi. Ekrandaki süzgeçler aynen uygulanır; dosya ekranda gördüğünüzün tamamıdır (sayfa sayfa değil).
- Dosya adı: `rapor-adi_2026-12-17.xlsx`. İlk sayfa veri; ikinci sayfa "Bilgi": rapor adı, süzgeçler, kim indirdi, ne zaman. Para hücreleri sayı olarak yazılır (Excel'de toplanabilir).
- **Maliyet, alış fiyatı, kâr** sütunları yalnız ilgili maliyet yetkisi olana çıkar (ekranla aynı kural, ayrı veri yapısı).
- **Telefon ve e-posta** sütunları Soru 8'e göre.
- Kimin aktarabileceği Soru 7'ye göre. Teknisyen ve müşteri tarafı hiçbir Excel'e erişemez.
- Çok büyük listede (ör. 5.000 satırdan fazla) dosya arka planda hazırlanır; hazır olunca zil bildirimi gelir, 7 gün içinde indirilir, sonra silinir.
- **Her indirme kayda geçer** (B.9).

### B.7 PDF rapor

- **Yönetim paneli PDF'i:** paneldeki sayıların tek sayfalık özeti (logo, dönem, karşılaştırma). Yalnız yetkili. Toplantıya ya da ortağa göndermek için.
- **Puantaj PDF'i** (Aşama 12'de söz verildi; kodda bulunamadı, bu aşamada tamamlanır).
- **Müşteri aylık bakım özeti PDF'i** (B.8).
- Diğer listeler için PDF yapılmaz; Excel yeterli (gereksiz iş ve bakım yükü).

### B.8 Müşteriye aylık bakım özeti (Soru 6)

- **İçerik (bina bazında, bir ay):** her asansör için bakım tarihi ve teknisyen adı, bakımda "uygun değil" çıkan madde sayısı, o ay açılan arızalar (tarih, kısa sebep, kapanış), mahsur kalma sayısı, etiket rengi ve bitiş tarihi, açık kusur sayısı, bekleyen teklif (yalnız yöneticiye). Her bakım ve arıza formuna bağlantı.
- **Girmeyenler:** fiyat, borç, maliyet, iç not, teknisyen telefonu.
- **Kim görür:** bina yöneticisi (cari düzeyindeki yönetici tüm binalarını). Görevli ve sakin görmez (bakım/arıza geçmişini zaten portalda görüyorlar; özet yöneticiye yönelik).
- Soru 6 "Portal": portalda "Aylık özet" sayfası, ay seçilir, PDF indirilir. Ofis bina kartından "Bu ayın özetini e-postala" diyebilir (Aşama 11 e-posta kuralları ve carinin e-posta ayarı geçerli).
- Soru 6 "Otomatik e-posta": ayın 2'sinde, carinin e-posta ayarı açık ve yönetici e-postası kayıtlıysa gider; sessiz saat ve "almak istemiyorum" bağlantısı geçerli.
- Liftdesk'te müşteri portalı olmadığı için bu tamamen yeni bir hizmettir; satış argümanı olarak da kullanılabilir.

### B.9 KVKK ve indirme kaydı

- Her Excel ve PDF rapor indirmesi işlem geçmişine (`audit_log`) yazılır: **kim, ne zaman, hangi rapor, hangi süzgeçler, kaç satır, kişisel veri sütunu var mıydı, maliyet sütunu var mıydı, IP**. Dosyanın içeriği kayda yazılmaz.
- Yetkili, Raporlar > **"İndirme geçmişi"** ekranında bu kayıtları görür (kim ne indirmiş).
- Bir kişi kısa sürede çok sayıda dışa aktarma yaparsa (ör. 1 saatte 20) yetkiliye bir kez uyarı gider. (İşten ayrılmadan önce toplu müşteri listesi çekilmesine karşı.)
- Excel'in ilk satırında değil, "Bilgi" sayfasında: "Bu dosya kişisel veri içerir; şirket dışına paylaşmayın" notu.
- Arka planda hazırlanan dosyalar 7 gün sonra sunucudan silinir.
- Zamanlanmış e-postada ve yönetim paneli PDF'inde kişi adı/telefonu olmaz; yalnız sayılar (cari adı en çok borçlu listesinde geçer; bu yalnız yetkiliye gider).
- Personel performans verisi: otomatik değerlendirme yok, sıralama yok (Aşama 12 kuralı); panelde yalnız sayı.

### B.10 Zamanlanmış özet e-postası (Soru 5)

- Alıcı: yönetim paneli yetkisi olan ve e-postası kayıtlı kişiler; her kişi "Profilim > Bildirimler"den kapatabilir.
- İçerik: paneldeki ana sayılar (ciro, tahsilat, açık bakiye, bakım tamamlama, arıza sayısı ve süreleri, cevap bekleyen teklif, süresi geçen etiket, personelde bekleyen para) + karşılaştırma + "Paneli aç" bağlantısı. Ek yok.
- Gönderim Aşama 11 giden kutusundan; gönderilemezse mesaj geçmişinde görünür. Aynı hafta için ikinci kez gitmez.

### B.11 Yetkiler (öneri)

| Yetki | Ne sağlar | Varsayılan |
|---|---|---|
| `report.read` | Raporlar menüsü (kişi yalnız ilgili modül yetkisi olduğu raporları görür) | Ofis, yetkili |
| `report.dashboard` | Yönetim paneli ve panel PDF'i, zamanlanmış özet | Yetkili (Soru 1) |
| `report.export` | Excel'e aktarma | Soru 7'ye göre (önerimiz: ofis + yetkili) |
| `report.export_contact` | Excel'de telefon/e-posta sütunları | Soru 8'e göre (önerimiz: yetkili) |
| `report.profit` | Kârlılık raporu (ayrıca `quote.view_cost` / `stock.view_cost` / `workorder.view_cost` kuralları geçerli) | Yetkili |
| `report.audit_exports` | İndirme geçmişi | Yetkili |
| `portal.report_monthly` | Portalda aylık bakım özeti | Bina yöneticisi |

Mevcut modül yetkileri aynen geçerlidir: ör. `account.read` olmayan kişi cari raporlarını hiç görmez; `performance.read` olmayan personel özetini görmez.

### Kabul kriterleri (Verildiğinde / o zaman)

1. **Verildiğinde** ofis kullanıcısında `report.dashboard` yok, **yönetim paneli adresini açtığında**, **o zaman** 403 alır; menüde "Yönetim paneli" görünmez. Bugünkü ana sayfa kartları aynen görünür.
2. **Verildiğinde** ocak ayında 3 bakım borcu (toplam 4.500 TL), 1 tamirat borcu (2.000 TL) ve 1.000 TL'lik bir ters kayıt var, **yetkili ocak panelini açtığında**, **o zaman** ciro 5.500 TL (KDV hariç) görünür; Açılış Fişi ciroya girmez. Ciroya dokununca açılan listenin toplamı da 5.500 TL'dir.
3. **Verildiğinde** geçen ay ciro 10.000 TL, bu ay 12.000 TL, **o zaman** kutucukta "+%20, geçen aya göre" yazar; geçen yılın aynı ayına ait veri yoksa o karşılaştırma "—" görünür, hata vermez.
4. **Verildiğinde** bir bakım 31 Ocak 23:30'da (Türkiye saati) tamamlandı, **o zaman** ocak ayının bakım ve ciro sayısına girer, şubata girmez.
5. **Verildiğinde** dönemde 4 arıza var, varış süreleri 20, 25, 30 ve 180 dakika, **o zaman** ortalama 64 dk, orta değer 27,5 dk görünür; mahsur kalmalı arızalar ayrıca listelenir. İptal edilen arıza sürelere girmez.
6. **Verildiğinde** ofis kullanıcısında `report.export` var ama `stock.view_cost` yok, **malzeme listesini Excel'e aktardığında**, **o zaman** dosyada alış fiyatı ve stok değeri sütunları **hiç yoktur**; yetkili aynı listeyi aktarınca bu sütunlar vardır.
7. **Verildiğinde** Soru 8 "Yetkili" ve ofis kullanıcısı cari bakiye listesini Excel'e aktardı, **o zaman** dosyada telefon ve e-posta sütunları yoktur; ekranda telefon görmeye devam eder.
8. **Verildiğinde** herhangi bir kullanıcı bir raporu Excel'e aktardı, **o zaman** işlem geçmişine kim, ne zaman, hangi rapor, hangi süzgeçler, kaç satır ve kişisel veri sütunu olup olmadığı yazılır; dosyanın içeriği yazılmaz. Yetkili bunu "İndirme geçmişi"nde görür.
9. **Verildiğinde** teknisyen rolündeki kullanıcı, **herhangi bir rapor veya Excel adresini doğrudan açtığında**, **o zaman** 403 alır; kendi "Performansım" ekranı bundan etkilenmez.
10. **Verildiğinde** ekranda "süresi geçen etiketler" süzgeci 37 asansör gösteriyor, **Excel'e aktarıldığında**, **o zaman** dosyada tam 37 satır vardır ve "Bilgi" sayfasında süzgeç yazılıdır.
11. **Verildiğinde** liste 8.000 satır, **Excel'e aktar dendiğinde**, **o zaman** ekran beklemez; "Hazırlanıyor, hazır olunca haber vereceğiz" yazar, dosya hazır olunca zil bildirimi gelir; 7 gün sonra dosya indirilemez.
12. **Verildiğinde** bir asansöre dönemde 12.000 TL borç yazıldı ve 3.000 TL'lik parça kullanıldı, **yetkili kârlılık raporunu açtığında**, **o zaman** kâr 9.000 TL (%75) görünür; kullanılan parçalardan birinin alış fiyatı boşsa satırda "maliyet eksik" uyarısı çıkar.
13. **Verildiğinde** `report.profit` olmayan bir kullanıcı, **kârlılık raporu adresini açtığında**, **o zaman** 403 alır; hiçbir başka rapor yanıtında kâr veya maliyet alanı yer almaz.
14. **Verildiğinde** bina yöneticisi portalda kasım ayı özetini açtı, **o zaman** binasındaki her asansörün bakım tarihi, arızaları, etiket durumu ve açık kusur sayısını görür; yanıtta fiyat, borç, maliyet ve iç not **hiç yer almaz**. Aynı binadaki sakin bu sayfayı açarsa 403/404 alır.
15. **Verildiğinde** Soru 5 "Haftalık" ve yetkilinin e-postası kayıtlı, **pazartesi 08:30 olduğunda**, **o zaman** tek özet e-postası gider; tarama aynı gün tekrar çalışsa da ikinci e-posta gitmez; e-postada ek dosya ve müşteri telefonu yoktur.
16. **Verildiğinde** bir kullanıcı 1 saat içinde 20'den fazla dışa aktarma yaptı, **o zaman** yetkiliye bir kez uyarı gider; dışa aktarma engellenmez.
17. **Verildiğinde** panelde "bakım tamamlama %92" yazıyor, **yetkili sayıya dokunduğunda**, **o zaman** bakım listesi aynı ay ve süzgeçle açılır ve oradaki sayı ile panel aynıdır.

### Kapsam dışı

- Kendi raporunu tasarlama (sürükle-bırak rapor yapıcı), özel formül/sütun ekleme.
- Bütçe/hedef girme ve bütçe-gerçekleşen karşılaştırması (arıza hedef süresi hariç).
- Resmi muhasebe raporları: bilanço, gelir tablosu, KDV beyannamesi, mizan (BAYT'ta).
- Maaş ve bordroya dayalı gerçek işçilik maliyeti.
- Tahmin/yapay zekâ ("gelecek ay şu kadar arıza olur"), otomatik "revizyon teklifi ver" önerisi.
- Müşteriye otomatik e-posta (Soru 6 "Portal" ise; ayar olarak sonra açılabilir).
- Excel'den veri geri yükleme (dışa aktarılan dosyayı düzenleyip içeri alma).
- Rapor e-postasına Excel/PDF eki.
- Harita üzerinde ısı haritası, rota analizi.
- Birden çok firmayı (tenant) birlikte gösteren rapor.
- Mobil uygulamaya özel rapor ekranları (Aşama 14; web ekranları telefonda çalışır).

---

## C. Ekip notları

### C.1 Mevcut koddan yeniden kullanılacaklar

| Ne | Nerede | Nasıl kullanılır |
|---|---|---|
| Excel üretici (`buildWorkbook`, çok sayfa, sayı hücreleri metin ondalıkla, float yok) | `apps/api/src/stock/xlsx.ts` | Ortak yere taşınır (`apps/api/src/common/xlsx.ts`); tarih hücresi ve sütun biçimi eklenir. Yeni kütüphane gerekmez. |
| Dosya gönderimi (`sendFile`, `Content-Disposition`) | `account.controller.ts` | Ortak yardımcıya alınır. |
| BAYT aktarım kaydı + `audit.log('account.export')` deseni | `account/export.service.ts` | İndirme kaydı için aynı desen (`report.export`). |
| Liste süzgeç şemaları (`faultListSchema`, `maintenanceListSchema`, `quoteListSchema`, `contractListSchema`, `workOrderListSchema`, `inspectionListSchema`, `balanceListSchema`, `paymentListSchema`, `chequeListSchema`, `materialListSchema`, `movementListSchema`, `expenseListSchema`, `advanceListSchema`, `assetListSchema`, `leaveListSchema`) | `packages/shared/src/*` | Excel uç noktası aynı şemayı alır, `limit/cursor` yerine "tamamı". Liste servis fonksiyonları sayfasız çağrılabilecek şekilde ayrılır (aynı süzgeç → aynı sayı, kabul 10 ve 17). |
| Ayrı DTO'lar (maliyet alanları) | `quotes/quote-views.ts`, `stock/views.ts`, `work-orders/views.ts` | Excel satırları **aynı görünüm fonksiyonlarından** üretilir; maliyet sütunu ayrı yazılmaz. |
| Yaşlandırma (`agingOf`, `agingBucket`) | `account/account.service.ts` | Panelde aynen. |
| Teklif istatistiği (`QuoteService.stats`) | `quotes/quote.service.ts` | Dönem (`from/to`), tip ve hazırlayan süzgeciyle genişletilir; bugün tüm zamanlar. |
| En çok arıza (`/faults/stats/top`, `/faults/stats/elevators`, dönem tipleri `FAULT_STATS_PERIODS`) | `faults/`, `packages/shared/src/fault-parts.ts` | Dönem seçici tüm raporlarda bu tiplerle ortaklaştırılır. Excel buradan başlar. |
| Performans ölçütleri (üstlenme, varış, çözüm, tekrar eden arıza) | `staff/` `PerformanceService` | Firma geneli süreler aynı hesaptan (kişi filtresiz) türetilir; iki yerde farklı formül olmamalı. |
| Puantaj özeti (`/attendance/summary`) | `staff/staff.controller.ts` | Excel ve PDF kaynağı. |
| Ana sayfa (`DashboardOverview`, `TopFaultsCard`, `StatTile`) | `apps/web/src/components/dashboard/` | Yönetim paneli aynı bileşen diliyle ayrı sayfa; ana sayfa ofis için değişmez. Tasarım birimi panel düzenini öneriyle getirir. |
| Giden kutusu + e-posta + sessiz saat | `messaging/` | Zamanlanmış özet ve müşteri aylık özet e-postası. |
| PDF (pdfkit + DejaVu) | `account-pdf.service.ts` vb. | Panel PDF'i, puantaj PDF'i, müşteri aylık özeti. |
| Tarama deseni (tekil hatırlatma anahtarı) | `inspection_reminder`, `staff_reminder` | Haftalık özetin "bir kez" garantisi için `report_digest(tenant_id, user_id, period_key)` tekil anahtar. |

### C.2 Veri modeli ve performans: özet tablo mı, canlı sorgu mu?

**Öneri: canlı sorgu + kısa önbellek; özet tablo yalnız iki yerde.**

- Ölçek: tek firma, yüzlerce asansör, ayda birkaç yüz bakım/arıza, birkaç bin cari satırı. Doğru indekslerle canlı `GROUP BY` sorguları milisaniyeler içinde döner. Özet tablo, "panel ile liste farklı sayı gösteriyor" türünden hatanın en sık kaynağıdır (kabul 2 ve 17). Ayrıca cari satırları değiştirilemez, ters kayıtla düzeltilir; geçmiş ayın cirosu canlı sorguyla da sabit kalır.
- Panel uç noktası tek istekte tüm kutucukları döner (`GET /reports/dashboard?period=…&compare=…`), sonuç firma+dönem anahtarıyla **2–5 dakika** bellekte tutulur ("Son güncelleme" saati yanıtta). Redis henüz yok; süreç içi önbellek yeterli, Redis gelince taşınır.
- **Özet tablo gereken yerler:**
  1. **Ay sonu stok değeri:** geçmiş bir tarihteki stok değeri hareketlerden yeniden hesaplanabilir ama malzemenin alış fiyatı tek ve günceldir (geçmiş fiyat yok). Karşılaştırma için her ayın 1'inde `stock_value_snapshot(tenant_id, month, depot_id, value)` yazılır (tarama, tekil anahtar).
  2. **Ay başı asansör/sözleşme sayısı:** arşiv ve sözleşme değişiklikleri geçmişi bozar; `monthly_fleet_snapshot(tenant_id, month, active, installing, archived, uncovered)`.
  İkisi de yalnız "geçmişle karşılaştırma" için; bugünün değeri her zaman canlı.
- **Gerekebilecek indeksler** (explain ile doğrulanır): `account_entry(tenant_id, entry_date)`, `account_entry(tenant_id, elevator_id, entry_date)`, `payment(tenant_id, paid_at)`, `fault(tenant_id, created_at)`, `maintenance(tenant_id, period, status)`, `stock_movement_line(tenant_id, material_id)` + hareket tarihi, `quote(tenant_id, sent_at, status)`.
- **Excel büyük dosya:** 5.000 satıra kadar istek içinde akışla üretilir; üstü `report_export` tablosuna iş olarak yazılır ve mesaj işçisiyle aynı desende (`FOR UPDATE SKIP LOCKED`) bir işçi üretir, S3'e koyar, 7 gün sonra siler. Tablo: `report_export(id, tenant_id, user_id, report_key, filters jsonb, status, row_count, has_contact, has_cost, file_key, expires_at, created_at)`; indirme kaydı `audit_log`'a ayrıca yazılır.
- **Kârlılık için yeni alan:** `stock_movement_line.unit_cost` bugün yalnız **girişte** dolu; kullanım (bakım/arıza/iş emri) satırlarında maliyet anlık görüntüsü yok. Bu aşamada kullanım satırına o anki alış fiyatı yazılmaya başlanır. Geçmiş satırlar güncel alış fiyatıyla hesaplanır ve yanıtta `estimated: true` döner (B.4). İş emri malzemesinde (`work_order` satırları) birim maliyet anlık görüntüsü zaten var.
- **Asansöre gelir bağlama:** `account_entry` üzerinde asansör isteğe bağlı. Bakım ve tamirat borçlarında dolu olmalı; revizyon/montaj kısmi borçlarında iş emrinden doldurulmalı. Asansörsüz borçlar (elle borç, cari geneli) kârlılıkta "cari geneli" satırında toplanır, asansörlere dağıtılmaz. Doluluk oranı geliştirme başında veriyle kontrol edilmeli.
- **Müşteri aylık özeti:** canlı sorgu (bina × ay), PDF istek anında; önbellek gerekmez.

### C.3 Yetkiler ve sızıntı riskleri

- Yeni izinler `PERMISSION_CATALOG`'a `report: ['read', 'dashboard', 'export', 'export_contact', 'profit', 'audit_exports']` ve `portal` altına `report_monthly` olarak eklenir; `owner` zaten hepsini alır. Ofis şablonuna Soru 1/7/8 sonucuna göre `report.read` (+ `report.export`) eklenir. Migration'da mevcut rollere varsayılanlar yazılır.
- Excel uç noktası **ilgili liste uç noktasının modül iznini de** ister (ör. cari bakiye Excel'i = `account.read` + `report.export`). Tek bir genel "export" izniyle her listeye erişim açılmamalı.
- Maliyet sütunları satır görünüm fonksiyonundan gelir; Excel sütun listesi elle yazılırsa `view_cost` kontrolü atlanabilir — **en büyük risk**. Yetki testleri: her Excel raporu için "maliyet yetkisi olmayan dosyasında maliyet başlığı yok" testi.
- Teknisyen kapsamı: `assertCompanyUser` + modül izni; teknisyende `report.*` yok. "Performansım" ayrı uç noktada kalır.
- Portal aylık özeti kişinin bina kümesiyle süzülür (Aşama 5 kapsam kuralı); kapsam dışı bina 404. Sakin/görevli 403.
- Panel önbelleği **firma + izin kümesi** anahtarıyla tutulmalı (maliyet yetkisi olanla olmayanın yanıtı karışmasın) ya da önbellek yalnız ham sayılarda tutulup DTO her istekte süzülmeli.
- İndirme kaydı, dışa aktarma başarısız olsa da "denendi" olarak yazılmalı mı? Öneri: yalnız dosya kullanıcıya verildiğinde yazılır; arka plan işinde dosya indirildiğinde ayrıca `report.download` yazılır.

### C.4 Riskler ve dikkat edilecekler

- **Tek doğru sayı:** panel, Excel ve liste aynı sorgu fonksiyonunu kullanmazsa sayılar ayrışır ve sahibin güveni kaybolur. Her panel sayısı için "dokununca açılan liste toplamı = panel" testi (kabul 2, 17).
- **Ciro tanımı:** Soru 2 cevabı tüm raporlarda tutarlı uygulanmalı; KDV hariç/dahil ve tevkifat ayrımı açık yazılmalı. Açılış Fişi her zaman ciro dışı.
- **Zaman dilimi:** dönem sınırları Europe/Istanbul gününe göre (`timestamptz`); ay sonu ve yaz saati yok ama yine de sınır testleri yazılmalı.
- **Arıza süreleri:** çevrimdışı gelen kayıtlarda telefon saati ile sunucu saati farkı; Aşama 12'deki "10 dakikadan fazla fark" işaretli kayıtlar ortalamaya girmeli mi? Öneri: girer ama orta değer de gösterilir; işaretli kayıt sayısı dipnotta.
- **Personel verisi:** panelde personel satırları sıralanmamalı (Aşama 12 kararı); varsayılan sıralama ada göre.
- **Kârlılık yanıltabilir:** işçilik yok (Soru 4 "Malzeme" ise), geçmiş parça maliyeti tahmini. Ekranda kalıcı bir açıklama satırı: "Kâr = gelir − malzeme maliyeti; işçilik dahil değildir."
- **Puantaj PDF'i** Aşama 12 kararlarında var, kodda uç nokta bulunamadı; Aşama 12 web ekranları `03-yapilacaklar.md`'de hâlâ açık görünüyor ama sayfalar repoda var. Durum ana oturumda netleştirilmeli.
- **Kusurdan teklif kabul oranı** (Aşama 9 raporu) için ayrı sayı bulunamadı; teklifin kusura bağlantısı varsa süzgeç olarak eklenir.
- **Excel'de formül enjeksiyonu:** `=`, `+`, `-`, `@` ile başlayan metin hücreleri (ör. müşterinin yazdığı not) Excel'de formül gibi çalışabilir. Üretici satır içi metin (`inlineStr`) yazdığı için risk düşük; yine de bu karakterlerle başlayan metinlerin başına `'` eklenmesi ve testi önerilir.

### C.5 Sahibe düşecek dış işler

- 📱 A bölümündeki 8 soruyu cevaplamak.
- 📱/💻 Liftdesk'te rapor ekranı varsa (ör. "Raporlar" menüsü, Excel çıktısı) ekran görüntüleri; yoksa "yok" demesi yeterli.
- 📱 Muhasebeci/mali müşavirle: panelde "ciro"nun KDV hariç gösterilmesi uygun mu; puantajın Excel mi PDF mi istendiği (Aşama 12 listesinde zaten var, bu aşamada kesinleşmeli).
- 📱 Avukata (mevcut KVKK işiyle birlikte): toplu dışa aktarılan müşteri listeleri için iç kural ("şirket dışına paylaşılmaz"), indirme kayıtlarının saklama süresi, bina yöneticisine giden aylık özetteki teknisyen adının aydınlatma metnine eklenmesi.
- 💻 E-posta servisi hesabı (Aşama 11'den bekliyor): zamanlanmış özet ve müşteri aylık özet e-postası buna bağlı. Kurulmazsa bu iki özellik yalnız ekranda çalışır.
- 📱 Malzeme kartlarında **alış fiyatlarının** dolu olması (malzemeler zaten "program bitince elle girilecekler" listesinde): boş alış fiyatı kârlılıkta "maliyet eksik" olarak görünür.
- 📱 Cariler girilirken bakım sözleşmelerinin (ücretleriyle) girilmesi: asansör başı gelir ve kârlılık buna dayanır.

Bekleyen dış bağımlılık hatırlatması: BAYT API dokümanı bu aşamayı engellemez (rapor sistemdeki borç/tahsilattan çıkar), Meta doğrulaması ve SMS sağlayıcı bu aşamada gerekmez.
