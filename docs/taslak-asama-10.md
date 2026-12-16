# Aşama 10 Taslağı — Cari, tahsilat, online ödeme, BAYT aktarımı

Durum: **Taslak (16.12.2026)** · Hazırlayan: ürün analisti · Proje sahibinin onayını bekliyor.
Onaylanınca "Aşama 10 kararları" bölümü `docs/01-gereksinimler.md`'ye, ekip notları `docs/02-mimari.md`'ye taşınır; bu dosya silinir.

> Liftdesk cari/tahsilat ekranları henüz gelmedi; bu taslak varsayımlarla yazıldı. Ekranlar gelince alanlar ve ekran akışı karşılaştırılıp güncellenir (Liftdesk'teki zayıflıklar o zaman eklenecek).

---

## A. Proje sahibine sorular (8 soru)

Her soruya tek kelimeyle cevap verebilirsiniz ("Evet", "A", "3 gün" gibi). Önerimiz kalın yazılı.

1. **Bakım borcu ne zaman yazılsın?**
   A) Bakım tamamlandığı anda, o asansörün o tarihteki ücretiyle · B) Ay sonunda toplu.
   **Öneri: A.** Yapılmayan bakım borç olmaz, bakiye her an doğru görünür; BAYT'a giden fatura listesi yine aylık ve cari başına toplu hazırlanır.

2. **Faturayı kim keser?**
   A) Fatura BAYT'ta kesilir; sistem "faturalanacaklar" listesini ve aktarım dosyasını hazırlar, kesilen fatura numarası sisteme geri yazılır · B) Sistem kendisi e-fatura keser.
   **Öneri: A.** Resmi muhasebe zaten BAYT'ta; B ayrı bir e-fatura aracı firmasıyla sözleşme ve ek ücret ister, iki yerde fatura kesme riski doğar.

3. **Hangi ödeme türleri ve hesaplar olsun?**
   Öneri: **Nakit, Havale/EFT, Kredi kartı (POS), Çek ve Online ödeme. Senet yok.** Hesaplar: 1 merkez kasa + bankalarınızı siz eklersiniz + her teknisyene kendiliğinden bir "personel kasası".
   Cevap: "Evet" veya eklemek/çıkarmak istediğiniz türü yazın. Gerekçe: Senet bu sektörde nadir; çek vade takibiyle birlikte gelir.

4. **Teknisyen sahada nakit/çek alabilsin mi? Ofise kaç gün içinde teslim etmeli?**
   **Öneri: Evet, 3 gün.** Teknisyen yetkisi olan kişi tahsil eder; para "personel üzerinde" görünür, 3 günü geçince size ve ofise uyarı gider. Makbuz kâğıt değil, müşteriye SMS ve portaldan gider (makine dairesinde yazıcı yok, çekim olmayabilir).

5. **Online ödeme (iyzico) bu aşamada nasıl kurulsun?**
   **Öneri: Şimdi deneme modunda kurulsun, sizin iyzico hesabınız açılınca canlıya alınsın.** Cevap: "Evet" / "Hayır, sonra". Gerekçe: Yazılım hazır bekler, hesap onayı gelince tek ayarla açılır; kart bilgisi bizde hiç tutulmaz, komisyon firmaya yazılır.

6. **Geçmiş borçlar nasıl başlasın?**
   **Öneri: Her cari için BAYT'taki güncel bakiye, cari girilirken "açılış bakiyesi" olarak elle yazılsın; bu tarihten önceki bakımlar borç yazılmasın.** Cevap: "Evet" / "Hayır".
   Gerekçe: Carileri programın sonunda elle gireceğiniz için sistemde gerçek geçmiş bakım yok; geçmiş bakımları tek tek borçlandırmak hem eksik hem çift borç riski taşır. (Bu, 08.12.2026'daki "geçmiş bakımlar borç olarak aktarılır" kararını değiştirir; onayınız gerekir.)

7. **Carinin "KDV ekle" ayarı kapalıysa bu ne demek?**
   A) Fiyat KDV dahildir, KDV fiyatın içinden ayrılır ve fatura kesilir · B) Bu cariye fatura kesilmiyor.
   **Öneri: A.** Açık söylemek gerekirse B (faturasız satış) vergi açısından risklidir; sistem bunu ayrıca kolaylaştırmamalı. B seçilirse bu cariler BAYT aktarımına girmez, konuyu mutlaka muhasebecinizle konuşun.

8. **Revizyon ve montajda ödeme nasıl alınsın?**
   A) Ofis iş emrinden istediği anda kısmi borç (avans, ara ödeme) yazar, kalanı teslimde kendiliğinden "faturalanacak" listesine düşer · B) Tüm tutar teslimde tek seferde borç yazılır.
   **Öneri: A.** Montajda avans ve ara ödeme sektörde olağan; B'de avans alındığında cari "alacaklı" görünür ve kafa karıştırır.

---

## B. Aşama 10 kararları (taslak)

### Aşama 10 kararları (taslak, 16.12.2026) — cari, tahsilat, online ödeme, BAYT aktarımı
> Sahibin 8 soruya cevabı bekleniyor; aşağıdaki maddeler önerilen cevaplarla yazılmıştır. Liftdesk cari/tahsilat ekranları gelmedi; gelince ayrıntılar güncellenebilir.

- **Sistemdeki cari, işletme carisidir; resmi muhasebe BAYT'tadır.** Sistem borcu (hizmet ve satış) ve tahsilatı tutar, bakiyeyi ve ekstreyi gösterir; faturayı BAYT keser. İki defter arasında fark oluşmaması için her borç ve tahsilat satırı "BAYT'a aktarıldı mı" bilgisini taşır; aktarılmamış kayıtlar ayrı listede görünür.
- **Cari hareketi (borç/alacak satırı):** her satır bir cariye bağlıdır; bina ve asansör bilgisi isteğe bağlıdır. Alanlar: tarih, vade (varsayılan işlem tarihi; cari kartında "vade günü" ayarı, varsayılan 0), tür, açıklama, matrah, KDV, tevkifat, toplam, kaynak kayıt, fatura durumu (Faturalanacak / Aktarıldı / Faturalandı / Fatura kesilmeyecek), BAYT fatura numarası. Numara `CH-YYYY-NNNN`, sunucu verir. **Satır silinmez ve değiştirilemez;** hata **ters kayıtla** (gerekçeli) düzeltilir. Bakiye = satırların toplamı.
- **Borç kaynakları ve zamanı:**
  - **Bakım:** bakım tamamlandığı anda, bakım kaydına yazılmış o tarihteki ücretle borç yazılır (Soru 1). Bir bakım için yalnızca bir borç satırı olur (çevrimdışı tekrar gönderimde ikinci kez yazılmaz). Ücreti boş bakım borç yazmaz, ofiste **"ücreti eksik bakımlar"** listesine düşer; ofis ücreti girince borç yazılır. Ofisin "revizyonda / kullanım dışı" gerekçesiyle kapattığı bakım, montajdaki asansör ve aday cari borç yazmaz.
  - **Tamirat / yedek parça teklifi:** onaylanan teklifin işi yapıldığında (bağlı arıza kapatılınca veya ofis "iş yapıldı" deyince) teklif toplamı borç yazılır. Ofis kısmen yapılan işte tutarı düşürebilir (gerekçeli).
  - **Revizyon / montaj iş emri:** ofis istediği anda **kısmi borç** yazar (avans, ara ödeme; toplamı teklif + onaylı ek teklif toplamını geçemez). Teslimde kalan tutar kendiliğinden "faturalanacak" olur (Soru 8). İş emrindeki "borç yazılacak" işareti (Aşama 8) bu listeye bağlanır.
  - **Elle borç/alacak:** denetim ücreti, nakliye, iskonto, iade gibi kalemler ofis tarafından gerekçeyle yazılır (yetki: `account.manage`).
  - **Açılış bakiyesi:** her cariye bir kez, tarihli "açılış bakiyesi" satırı (borç veya alacak) elle girilir (Soru 6). Açılış tarihinden önceki bakımlar borç yazılmaz. Açılış satırı BAYT'a aktarılmaz (orada zaten var).
- **Vergi:** fiyatlar KDV hariç tutulur, KDV oranı varsayılan %20 (Aşama 7 ile aynı). Carinin "KDV ekle" ayarı kapalıysa fiyat KDV dahil sayılır ve KDV içinden ayrılır (Soru 7, öneri A). **Cari kartına "varsayılan tevkifat" alanı eklenir** (yok / 2/10 / 5/10 / 7/10 / 9/10, varsayılan yok); bakım borcunda bu oran uygulanır, teklif kaynaklı borçta teklifteki oran geçerlidir. Tutarlar satır bazında 2 haneye yuvarlanır, sunucuda hesaplanır.
- **Tahsilat:** türler Nakit, Havale/EFT, Kredi kartı (POS), Çek, Online ödeme (Soru 3). Alanlar: cari, tarih, tutar, tür, giriş yapılan hesap (kasa/banka/personel kasası), ödeyen kişinin adı, not; havalede dekont fotoğrafı, çekte banka, çek no, vade, keşideci isteğe bağlı/zorunlu (çekte vade ve no zorunlu). Her tahsilata makbuz numarası `MKB-YYYY-NNNN` verilir (sunucu). Tahsilat iptal edilmez, **gerekçeli ters kayıtla** geri alınır; makbuz "iptal" damgasıyla görünür kalır.
- **Eşleştirme:** tahsilat varsayılan olarak carinin en eski açık borcunu kapatır; ofis isterse belirli borçlara elle dağıtır. Fazla ödeme carinin alacağı olarak kalır (avans), sonraki borçla kendiliğinden kapanır.
- **Kasa ve banka hesapları:** 1 merkez kasa kurulumda açılır; bankaları ofis ekler (ad, IBAN isteğe bağlı, BAYT muhasebe kodu). Tahsilat yetkisi olan her teknisyene kendiliğinden bir **personel kasası** açılır. Hesaplar arası virman yapılır (ör. personelden merkez kasaya teslim, kasadan bankaya yatırma). Gider/masraf girişi bu aşamada yok (Aşama 12 harcama).
- **Saha tahsilatı (Soru 4):** teknisyen bakım/arıza ekranından veya cari adından "Tahsilat al" der: tutar, tür (nakit/çek; havale sahada alınmaz), ödeyen adı — **üç alan, bir ekran**. İmza istenmez. Çekim yoksa kayıt telefonda bekler, çekim gelince bir kez gönderilir; makbuz numarası o anda verilir ve müşteriye (carinin SMS ayarı açıksa) makbuz bağlantılı SMS gider. Teknisyen ekranında "kaydedildi, makbuz çekim gelince gönderilecek" yazar. Para teknisyenin personel kasasında görünür; ofis **"teslim aldım"** deyince merkez kasaya geçer. **3 gün** içinde teslim edilmezse teknisyene, ofise ve yetkiliye uyarı (gün ayardan değişir).
- **Teknisyen ne görür:** tahsilat ekranında yalnızca carinin **toplam açık bakiyesini** görür (ne alacağını bilsin diye); borç satırlarını, fiyatları, ekstreyi görmez. Yalnızca kendi personel kasasını ve kendi aldığı tahsilatları görür.
- **Çek takibi:** çek durumları Portföyde → Bankaya verildi → Tahsil edildi / Karşılıksız. Karşılıksız çekte tahsilat ters kaydedilir ve borç geri açılır. Vadesine 3 gün kala ofise hatırlatma. Çekin tedarikçiye cirosu kapsam dışı.
- **Online ödeme (Soru 5):** bina yöneticisi portalda bakiyesini görür, "Öde" ile tutarı (bakiyenin tamamı veya kendisinin yazdığı tutar) iyzico'nun güvenli ödeme sayfasında kartla öder (3D Secure). Kart bilgisi sistemimizden geçmez ve saklanmaz. Ödeme sonucu iyzico'dan doğrulanınca tahsilat kendiliğinden yazılır (tür Online, hesap "Online ödeme" banka hesabı), makbuz SMS'i gider. Ödeme yarıda kalır veya reddedilirse borç değişmez. Komisyon firmaya aittir, müşteriye yansıtılmaz. Altyapı bu aşamada **deneme modunda** kurulur; canlı anahtar gelince ayardan açılır. Kapalıyken portalda "Öde" düğmesi görünmez, yerine firmanın IBAN bilgisi gösterilir.
- **BAYT aktarımı (Soru 2):** ofis "Faturalanacaklar" ekranında dönem (varsayılan geçen ay) ve carileri seçer; sistem cari başına toplu fatura satırlarını (bakımlar asansör ve ay bilgisiyle) gösterir. "Aktarım dosyası oluştur" ile **Excel** dosyası üretilir; aktarılan satırlar "Aktarıldı" olur ve aynı satır ikinci kez aktarılmaz (gerekirse aktarım gerekçeyle geri alınır). Tahsilatlar ve yeni/değişen cari kartları da ayrı sayfalarda aynı dosyaya girer. BAYT'ta fatura kesildikten sonra fatura numarası tek tek veya BAYT'tan alınan liste yüklenerek sisteme yazılır, satır "Faturalandı" olur. **Dosya biçimi BAYT dokümanı gelince kesinleşir;** API dokümanı gelirse aynı ekran dosya yerine doğrudan gönderim yapar. Aktarılmış bir satır ters kaydedilirse ofise "BAYT'ta iade/düzeltme faturası gerekir" uyarısı çıkar.
- **Muhasebe kodları:** carinin mevcut "cari kodu" BAYT cari kodu olarak kullanılır (boşsa aktarımda uyarı). Malzemenin muhasebe kodu Aşama 6'da var. Firma ayarlarına hizmet kodları eklenir: bakım, tamirat işçiliği, revizyon, montaj, diğer.
- **Ekstre:** cari kartında hareketler (tarih, açıklama, borç, alacak, kalan bakiye), tarih aralığı süzgeci, PDF ekstre (logo, cari bilgisi, dönem başı bakiye, hareketler, dönem sonu bakiye; iç not ve maliyet yok). PDF indirilir veya telefonun paylaş menüsüyle gönderilir.
- **Hatırlatma SMS'i:** otomatik borç SMS'i **yok**. Ofis bakiye listesinden carileri seçip "Ödeme hatırlatması gönder" der: bakiye tutarı + portal ödeme bağlantısı (carinin SMS ayarı açıksa). Aynı cariye 7 gün içinde ikinci hatırlatma uyarıyla gönderilir. İleride ayardan aylık otomatik hatırlatma açılabilir (varsayılan kapalı).
- **Portal:** bina yöneticisi bakiyeyi, hareketleri, makbuzları ve ekstre PDF'ini görür; online ödeme yapar. **Tek binalı caride** bina yöneticisi görür; **birden çok binası olan caride** (site, fabrika) cari düzeyindeki yönetici görür, tek bina yöneticisi görmez (bakiye cari düzeyindedir, bina başına bölünmez). Sakin için bina bazında ayar (varsayılan kapalı, §3); görevli görmez. Fatura numarası görünür, iç not ve maliyet görünmez.
- **Bakiyesi olan cari** arşivlenmez, pasife alınır (§4 kuralı artık bakiyeyle çalışır).
- **Bildirimler (uygulama içi):** personel üzerindeki tahsilat süresi doldu (teknisyen + ofis + yetkili); karşılıksız çek ve çek vadesi (ofis); online ödeme geldi (ofis); ücreti eksik bakım (ofis, günlük toplu); ayın ilk iş günü "geçen ayın faturalanacakları hazır" (ofis). SMS (carinin ayarı açıksa): makbuz, ofisin gönderdiği hatırlatma. E-posta/WhatsApp Aşama 11'de.
- **Yetkiler:** `account.read` (bakiye, ekstre, faturalanacaklar), `account.manage` (elle borç/alacak, açılış bakiyesi, ters kayıt, kısmi borç), `account.export` (BAYT aktarımı, fatura numarası yazma), `payment.read` (tahsilat ve kasa/banka listeleri), `payment.collect` (tahsilat girme; teknisyende kapsam: yalnızca kendi personel kasası ve bakım/arıza kapsamındaki cariler), `payment.manage` (hesaplar, virman, teslim alma, tahsilat ters kaydı, çek durumu), `payment.settings` (online ödeme ayarları ve anahtar; yalnızca yetkili). Portal: `portal.account` (ekstre), `portal.pay` (online ödeme). Ofis şablonu: account.read/manage/export, payment.read/collect/manage; teknisyen: payment.collect; yetkili hepsi; bina yöneticisi: portal.account + portal.pay.
- **Raporlar (liste süzgeçleriyle):** cari bakiye listesi ve **yaşlandırma** (0–30 / 31–60 / 61–90 / 90+ gün), tahsilat listesi (türe, hesaba, personele, döneme göre), personel üzerindeki teslim edilmemiş tahsilatlar (gün sayısıyla), kasa/banka hareketleri ve bakiyeleri, faturalanacaklar ve BAYT'a aktarılmamışlar, aktarım geçmişi, vadesi yaklaşan çekler, ücreti eksik bakımlar. Genel Excel çıktısı Aşama 13'te (BAYT aktarım dosyası bu aşamada).

**Aşama 10 kabul kriterleri (taslak)**
1. **Verildiğinde** sözleşmeli bir asansörün bakımı 15.01.2027'de tamamlandı ve o tarihte geçerli ücret 1.500 TL, **o zaman** cariye 1.500 TL + KDV borç satırı yazılır, "Faturalanacak" olur; form çekimsiz telefondan ikinci kez gönderilse de ikinci borç oluşmaz.
2. **Verildiğinde** bakımın ücreti boş (sözleşme yok), **bakım tamamlandığında**, **o zaman** borç yazılmaz, bakım "ücreti eksik bakımlar" listesine düşer; ofis ücreti girince tek borç satırı yazılır.
3. **Verildiğinde** carinin açılış tarihi 01.02.2027 ve açılış bakiyesi 4.000 TL, **o zaman** ekstrenin ilk satırı açılış bakiyesidir; bu tarihten önce tamamlanmış bakımlar borç yazılmaz ve açılış satırı BAYT aktarımına girmez.
4. **Verildiğinde** carinin "KDV ekle" ayarı kapalı ve bakım ücreti 1.200 TL, **o zaman** borç 1.200 TL olarak yazılır, KDV içinden ayrılır (matrah 1.000, KDV 200); carinin varsayılan tevkifatı 7/10 ise tevkifat bu tutar üzerinden hesaplanır.
5. **Verildiğinde** teknisyen makine dairesinde çekimsiz, **2.000 TL nakit tahsilat girdiğinde**, **o zaman** kayıt telefonda bekler; çekim gelince bir kez yazılır, `MKB-YYYY-NNNN` numarası verilir, carinin SMS ayarı açıksa makbuz SMS'i gider ve para teknisyenin personel kasasında görünür.
6. **Verildiğinde** personel kasasındaki tahsilat 3 gündür teslim edilmedi, **günlük tarama çalıştığında**, **o zaman** teknisyene, ofise ve yetkiliye bir kez uyarı gider; ofis "teslim aldım" deyince para merkez kasaya geçer ve uyarı kapanır.
7. **Verildiğinde** teknisyen tahsilat ekranını açtı, **o zaman** yalnızca carinin toplam açık bakiyesini görür; borç satırları, fiyatlar, ekstre ve başka teknisyenin kasası yanıtta **hiç yer almaz**. Başka bir teknisyenin tahsilatını açmaya çalışırsa 404 alır.
8. **Verildiğinde** carinin 3 açık borcu var, **ofis eşleştirme seçmeden tahsilat girdiğinde**, **o zaman** tahsilat en eski borçtan başlayarak kapatır; fazla tutar carinin alacağı olarak kalır.
9. **Verildiğinde** bir tahsilat yanlış girildi, **ofis geri almak istediğinde**, **o zaman** gerekçe istenir, ters kayıt yazılır, makbuz "iptal" görünür; hiçbir kayıt silinmez ve işlem geçmişine yazılır.
10. **Verildiğinde** online ödeme deneme modunda açık, **bina yöneticisi portalda 1.000 TL ödediğinde ve ödeme sağlayıcısı başarılı dediğinde**, **o zaman** sonuç sunucuda sağlayıcıdan doğrulandıktan sonra tek tahsilat yazılır; aynı bildirim ikinci kez gelse de ikinci tahsilat oluşmaz. Ödeme reddedilirse bakiye değişmez.
11. **Verildiğinde** ofis ocak ayı faturalanacaklarını seçti, **"Aktarım dosyası oluştur" dediğinde**, **o zaman** Excel dosyası üretilir, satırlar "Aktarıldı" olur ve sonraki aktarımda tekrar gelmez; cari kodu boş olan cariler için uyarı gösterilir.
12. **Verildiğinde** birden çok binası olan bir cari, **yalnızca tek binanın yöneticisi portalı açtığında**, **o zaman** bakiye ve ekstre görünmez; cari düzeyindeki yönetici görür. Sakin, bina ayarı kapalıyken bakiye göremez. Portal yanıtında iç not ve maliyet yoktur.
13. **Verildiğinde** montaj iş emrinin teklif toplamı 500.000 TL ve ofis 200.000 TL avans borcu yazdı, **iş emri teslim edildiğinde**, **o zaman** kalan 300.000 TL kendiliğinden "faturalanacak" olur; kısmi borçların toplamı teklif + onaylı ek teklif toplamını geçemez.
14. **Verildiğinde** bakiyesi olan bir cari, **ofis arşivlemeye çalıştığında**, **o zaman** sistem izin vermez, "pasife al" önerir.

**Aşama 10 kapsam dışı**
- Sistemden fatura/e-fatura/e-arşiv kesilmesi ve GİB entegrasyonu (fatura BAYT'ta kesilir).
- Tedarikçi carileri, alış faturası, tedarikçiye ödeme, çek cirosu.
- Gider/masraf, personel avansı ve harcama (Aşama 12).
- Senet takibi; taksitli satış / ödeme planı ve vade farkı hesaplama.
- Döviz ve kur farkı (yalnızca TL).
- BAYT'tan bakiye/fatura çekip otomatik mutabakat (API dokümanı gelirse ayrıca ele alınır).
- Banka hesap hareketlerinin bankadan otomatik çekilmesi (açık bankacılık).
- Sahada kartla tahsilat cihazı (POS) entegrasyonu; sahada kart için müşteriye ödeme bağlantısı gönderilir.
- Kayıtlı kart, otomatik aylık kart çekimi (abonelik).
- Otomatik borç SMS'i ve otomatik aylık hatırlatma (ayar olarak sonra açılabilir).
- Geçmiş bakımların tek tek borçlandırılması (açılış bakiyesiyle başlanır).
- E-posta/WhatsApp ile gönderim (Aşama 11), genel Excel raporları ve yönetim paneli (Aşama 13).

---

## C. Ekip notları (yazılım mimarı ve geliştiriciler için)

**Veri modeli (öneri; adlar mimaride kesinleşir)**
- `account_entry` (cari hareket): `tenant_id`, `number` (`CH-YYYY-NNNN`), `customer_id`, `building_id?`, `elevator_id?`, `entry_date` (date), `due_date` (date), `kind` (`OPENING`, `MAINTENANCE`, `REPAIR`, `WORK_ORDER`, `WORK_ORDER_PARTIAL`, `MANUAL_DEBIT`, `MANUAL_CREDIT`, `PAYMENT`, `REVERSAL`), `direction` (`DEBIT`/`CREDIT`), `net_amount`, `vat_amount`, `withholding_amount`, `total_amount` (hepsi `numeric(18,2)`), `currency` (TRY), `vat_rate`, `withholding_tenths`, `description`, `ref_type` + `ref_id` (**tekil**: bir bakım/teklif/iş emri kısmı için tek satır; çevrimdışı tekrar ve tarama tekrarı güvenli), `invoice_status` (`TO_INVOICE`/`EXPORTED`/`INVOICED`/`NOT_INVOICED`), `invoice_no`, `export_batch_id`, `reversed_by_id`, `reason`, `created_by_id`, `created_at`. Değiştirme/silme veritabanı tetikleyicisiyle reddedilir (yalnızca `invoice_status`, `invoice_no`, `export_batch_id`, `reversed_by_id` güncellenebilir). Bakiye sorguyla hesaplanır; gerekirse önbellek tablosu aynı işlemde güncellenir (stok bakiyesi deseni).
- `payment` (tahsilat): `number` (`MKB-YYYY-NNNN`, sunucu, sırada boşluk olmaz), `customer_id`, `paid_on`, `amount`, `currency`, `method` (`CASH`/`TRANSFER`/`CARD`/`CHEQUE`/`ONLINE`), `cash_account_id`, `payer_name`, `collected_by_id`, `source` (`OFFICE`/`FIELD`/`PORTAL`), `client_id` (firma içinde tekil; çevrimdışı), `maintenance_id?`/`fault_id?` (sahadan girildiyse), `file_ids` (dekont), `note`, `reversed_at`, `reverse_reason`. Her tahsilat aynı işlemde bir `account_entry` (CREDIT) ve bir `cash_movement` yazar.
- `payment_allocation`: `payment_id`, `account_entry_id`, `amount` (eşleştirme; varsayılan en eski açık borç).
- `cash_account`: `type` (`CASH`/`BANK`/`STAFF`/`ONLINE`), `name`, `iban?`, `user_id?` (STAFF için tekil aktif), `accounting_code`, `archived_at`.
- `cash_movement`: `cash_account_id`, `amount` (imzalı), `kind` (`PAYMENT`, `TRANSFER_OUT`, `TRANSFER_IN`, `HANDOVER`, `REVERSAL`), `ref_type/ref_id`, `transfer_group_id`. Değiştirilemez; personel kasasındaki tahsilatın teslim yaşı buradan hesaplanır.
- `cheque`: `payment_id`, `bank`, `cheque_no`, `due_on`, `drawer`, `status` (`IN_PORTFOLIO`/`DEPOSITED`/`COLLECTED`/`BOUNCED`), durum geçmişi `audit_log`'a.
- `online_payment` (ödeme girişimi): `customer_id`, `user_id` (portal), `amount`, `provider` (`IYZICO`), `provider_token`, `conversation_id` (tekil), `status` (`PENDING`/`SUCCEEDED`/`FAILED`/`EXPIRED`), `payment_id?`, `raw_result` (kart verisi içermez), `mode` (`SANDBOX`/`LIVE`). Sonuç yalnızca sunucudan sağlayıcıya yapılan doğrulama sorgusuyla kabul edilir; geri dönüş (callback) tekrarına karşı `conversation_id` tekil.
- `export_batch` (BAYT aktarımı): `number` (`AKT-YYYY-NNNN`), dönem, oluşturan, dosya (S3), `format_version`, satır sayısı, `reverted_at/reason`. **Biçim yer tutucusu:** sayfa 1 "Faturalar" (cari kodu, unvan, vergi no/dairesi, e-fatura işareti, fatura tarihi, hizmet/malzeme kodu, açıklama, miktar, birim fiyat, KDV oranı, tevkifat, toplam, kaynak no); sayfa 2 "Tahsilatlar" (makbuz no, tarih, cari kodu, tür, hesap muhasebe kodu, tutar); sayfa 3 "Cariler" (yeni/değişen kartlar). Gerçek sütunlar BAYT dokümanı/örnek içe aktarım dosyası gelince `format_version` ile kesinleşir; sağlayıcı arayüzü (`AccountingExporter`) Excel ve ileride API için ortak.
- Mevcut tablolara eklemeler: `customer.default_withholding_tenths` (0), `customer.payment_term_days` (0), `customer.opening_date?`; `maintenance` için borç bağlantısı `ref_type=MAINTENANCE`; `work_order.billing_status` (`NONE`/`PENDING`) → `NONE`/`PARTIAL`/`PENDING`/`DONE`; tamirat/yedek parça teklifine "iş yapıldı" zamanı (`quote.work_done_at`) — Quote'ta şu an borç durumu alanı yok.
- Firma ayarları (`tenant.settings.account`): hizmet muhasebe kodları, personel teslim günü (3), çek vade hatırlatma günü (3), hatırlatma SMS aralığı (7), otomatik hatırlatma (kapalı), online ödeme açık/kapalı + mod; **iyzico API anahtarı ve gizli anahtarı repoya/ayar JSON'una düz yazılmaz** — sunucu ortam değişkeni veya şifreli alan; ekranda yalnızca son 4 hane.

**Kurallar ve riskler**
- Borç yazımı kaynağın tamamlandığı işlemle **aynı işlemde** veya idempotent bir arka plan işiyle yapılmalı; bakım tamamlama hiçbir zaman cari yüzünden reddedilmez (saha formu reddedilmez kuralı).
- Bakım ücreti şu an `maintenance.read` ile dönüyor ve "iç bilgi" etiketi taşıyor; artık müşteriye borç olarak gidecek. Teknisyene dönmemesi korunmalı; ekstre/portal DTO'su ayrı olmalı.
- Fiyat/KDV/tevkifat hesabı `packages/shared` içindeki teklif hesabıyla aynı fonksiyonu kullanmalı (KDV dahil fiyattan içinden ayırma eklenmeli).
- Online ödeme: yalnızca sağlayıcının barındırdığı ödeme sayfası/formu; kart numarası sunucuya hiç gelmez (PCI kapsamını dar tutmak için). Geri dönüş adresi tahmin edilemez anahtar + sunucu tarafı doğrulama. Deneme ve canlı anahtarlar ayrı ortam değişkenleri; `.env.example` güncellenir.
- Belge sıraları: `CH`, `MKB`, `AKT` ayrı sıralar (mevcut `document_sequence`). Çevrimdışı tahsilatta numara sunucuda, kayıt geldiğinde verilir; telefon numara üretmez.
- Yetki testleri zorunlu: teknisyen borç satırlarını/ekstreyi alamaz; teknisyen başka personelin kasasını göremez; tek bina yöneticisi çok binalı carinin bakiyesini alamaz; sakin bina ayarı kapalıyken bakiye alamaz; görevli hiçbir zaman alamaz; `payment.settings` olmayan anahtarı göremez.
- Mutabakat riski: iki defter (sistem + BAYT) ayrışabilir. "BAYT'a aktarılmamışlar" listesi ve aktarılmış satırın ters kaydında uyarı bu riski azaltır; tam çözüm BAYT API'siyle.

**Bağımlılıklar**
- BAYT: örnek içe aktarım dosyası veya API dokümanı (dosya biçimi buna bağlı). Gelmezse aşama yer tutucu biçimle teslim edilir, biçim sonradan değişir.
- iyzico (veya başka lisanslı kuruluş) üye işyeri hesabı ve canlı anahtarlar; deneme anahtarları iyzico deneme panelinden ekip tarafından alınabilir.
- Verimor SMS (mevcut): makbuz ve hatırlatma SMS'leri maliyeti tahsilat sayısıyla artar.
- Liftdesk cari/tahsilat ekran görüntüleri.
