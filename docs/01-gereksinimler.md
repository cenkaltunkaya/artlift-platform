# Artlift Platform — Gereksinim ve Karar Dokümanı

Sürüm: 1.0 · Tarih: 06.12.2026 · Durum: Onaya hazır

Bu doküman, yazılımın kapsamını ve proje sahibiyle birlikte verilen kararları kayıt altına alır. Her yeni aşamada güncellenir. Kod yazan herkes (Claude ajanları veya dışarıdan bir yazılımcı) önce bu dokümanı okur.

---

## 1. Amaç

Artlift'in asansör bakım, arıza, revizyon, montaj, teklif, stok, personel ve cari süreçlerini tek bir sistemde yönetmek. Şirket personeli ve müşteri tarafı kullanıcılar (bina yöneticisi, görevli, sakin) yetkileri ölçüsünde aynı sistemi kullanır.

- Önce web, sonra iOS ve Android uygulaması.
- Şimdilik tek firma (Artlift). İleride başka firmalara satılabilecek şekilde **çok firmalı (multi-tenant)** altyapı.
- Diller: Türkçe ve İngilizce (16.12.2026 kararı: Arapça kaldırıldı).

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
- **İşlem geçmişi ekranı (19.12.2026 Ar-Ge düzeltmesi, hata avı H1):** her işlem türü Türkçe/İngilizce okunur adla gösterilir ("İş emri teslim edildi"); ham kod ("workorder.deliver") gösterilmez. Adı eksik eski bir kayıt çıkarsa modül adıyla genel bir ad gösterilir ("İş emri: diğer işlem"). Koda yeni işlem türü eklenip adı yazılmazsa otomatik denetim kırılır.
- Belge numaraları otomatik ve kilitlidir (örn. `RVZ-2026-0004`).
- İç maliyet ve kâr bilgisi müşteriye giden hiçbir çıktıda yer almaz.

## 3. Kullanıcılar ve Roller

**Şirket tarafı:** Yetkili (her şey), Yönetici/Ofis personeli, Teknisyen.
**Müşteri tarafı:** Bina yöneticisi, Görevli, Sakin (asansör kullanıcısı).

Roller şablondur; kişi bazında yetki eklenip çıkarılabilir. Web ve mobil yetkileri ayrı tanımlanabilir.

**Yetki yükseltme koruması (22.12.2026, güvenlik incelemesi):** Yetkili olmayan biri (ör. kullanıcı ve rol yönetme izni verilmiş bir müdür) kendisinde olmayan bir yetkiyi ne bir role ne bir kişiye (kendisine de) verebilir; ancak kendisinde olan yetkileri dağıtabilir. Yetkili hesabının telefonu, e-postası, rolleri, şifre sıfırlaması, oturumları ve pasife alınması yalnız bir Yetkili tarafından değiştirilir. Personel rolü de olan kişi portal ekranından pasife alınamaz (Personel sayfasındaki ayrılış akışı kullanılır). Kişi kendi e-postasını değiştirirken mevcut şifresini yazar.

### "Sil" düğmesi (20.12.2026, proje sahibi kararı)
- İptali olan her kaydın ayrıntısında **"Sil"** düğmesi de vardır: teklif, iş emri, arıza, bakım, parça talebi, stok hareketi (ve fişi), tahsilat, cari hareketi (elle borç/alacak), personel avansı ve harcaması, denetim randevusu.
- **Taslak** (hiç gönderilmemiş/işlenmemiş "Hazırlanıyor" teklif) tamamen silinir.
- Diğerleri **listelerden, aramalardan, sayılardan ve raporlardan kalkar ama saklanır:** silinmeden önce kaydın stok/para etkisi bugünkü iptal/ters kayıt kuralıyla otomatik geri alınır (stok geri döner, cari bakiye düzelir; zaten iptalse yalnız gizlenir). Ters kayıt da asıl kayıtla birlikte gizlenir. Belge numarası tekrar kullanılmaz.
- Silme yetkisi o bölümün iptal/ters kayıt yetkisiyle aynıdır. Onay penceresi sorar ("Silinsin mi? Listelerden kalkar; Yönetim > Silinenler'den geri getirilebilir"), gerekçe isteğe bağlıdır. İşlem geçmişine yazılır.
- **Yönetim > Silinenler:** silinen kayıtlar (tür, numara, başlık, kim, ne zaman); "Geri getir" kaydı listelere döndürür (iptal edilmiş haliyle; stok/para etkisi yeniden oluşmaz). Sayfayı işlem geçmişini görme yetkisi olan görür; geri getirmek için o bölümün silme yetkisi gerekir.
- Silinmiş kaydın adresi açılırsa "Bu kayıt silindi" bandı ve "Geri getir" görünür. Müşteri portalı silinen kaydı hiç görmez.
- **Ek (22.12.2026):** parça talebi silinince iptal edilen bağlı teklifi de birlikte gizlenir; talep geri getirilince teklif de döner. Cari hareketi (borç/alacak satırı) ve denetim randevusunun da ayrıntı sayfası vardır; Sil ve Geri getir orada da durur.

### Bağlı kayıtlar ve zincirle iptal (22.12.2026, Cenk isteği)
Cenk: "Teklife bağlı iş emri, teslim, borç var; nereden başlayacağımı bilemiyorum, iptal edemiyorum." Kural:
- **Bağlı kayıtlar bandı:** teklif, iş emri, sözleşme, parça talebi, arıza ve bakım ayrıntısının üstünde, kayda bağlı her şey numarası, durumu ve bağlantısıyla görünür: *Kaynak* (bu kaydın geldiği yer: teklifin arızası/parça talebi, iş emrinin teklifi, sözleşmenin teklifi), *Bağlı* (bu kayıttan doğan: iş emri, sözleşme, teslim stok çıkışı, cari borcu, ek teklif) ve *İlgili*. Bağlı kaydı olmayan sayfada bant görünmez. Tutarlar yalnız cari görme yetkisi olana görünür.
- **"Hangi sırayla geri alınır?"**: kayıt tek başına iptal/silinemiyorsa önce geri alınacak halkalar sırasıyla listelenir (önce en uçtaki: stok çıkışı → borç → iş emri → teklif).
- **"Zincirle iptal et / sil":** onay penceresi her adımı tek tek gösterir: hangi kayıt iptal edilip listelerden kalkar, hangi stok hangi depoya kaç adet geri girer, hangi borcun/alacağın ters kaydı kaç TL yazılır, hangi sözleşme feshedilir. Onaylanınca **tek seferde** yapılır: ya hepsi ya hiçbiri.
- Para ve stok kuralları aynıdır: **kayıt silinmez**; ters kayıt + iptal + listelerden kaldırma (Sil düğmesinin kuralı). Hiç gönderilmemiş taslak teklif yine tamamen silinir. Sözleşme silinmez, **bugünden feshedilir**. İşe dönüşmüş teklif, bağlı halkaları geri alındıktan sonra iptal edilip gizlenebilir (yalnız bu akışta).
- **Para kayıtlarında "Sil" düğmesinin yeri (24.12.2026 denetim, ekran-masaustu-para-11).** Tahsilat ve cari hareketinde asıl yol **"Geri al"** (ters kayıt) düğmesidir. "Sil" ana düğmelerin yanında durmaz: tahsilat ve hareket sayfasında **"Diğer işlemler" (üç nokta) menüsünün** içindedir; ekstre satırlarında çöp kutusu yoktur (satırda yalnız "ters kaydet"). Yetki ve silmenin etkisi değişmedi (`payment.manage` / cari hesap yönetimi); "Sil yalnız Yetkili'de olsun" kararı Cenk'e soruldu, cevap gelene kadar izinler aynıdır.
- **Geri alınamayan halka varsa akış durur ve nedenini söyler:** teslim edilmiş iş emri (imzalı tutanak), kapanmış arıza, tamamlanmış bakım, takılmış parça, BAYT'a aktarılmış/faturası kesilmiş borç ("önce muhasebede iade faturası"), tahsilat eşleşmiş borç ("önce MKB-… tahsilatını geri alın", bağlantısıyla), sözleşmeye işlenmiş yenileme teklifi. Hiçbir şey değişmez.
- **Yetki:** her halkanın kendi iptal/silme yetkisi gerekir (teklif, iş emri, sözleşme, stok hareketi, cari hareketi, tahsilat…). Eksikse pencere hangi yetkinin eksik olduğunu yazar, onay düğmesi kapalıdır; sunucu da reddeder.
- Pencere açıkken başkası zinciri değiştirirse işlem yapılmaz ("Bağlı kayıtlar siz bakarken değişti"). Her adım ve zincirin kendisi işlem geçmişine yazılır. Geri getirme Silinenler'den her kayıt için ayrı yapılır (iptal edilmiş haliyle).

### Basılı tutma menüsü (22.12.2026, Cenk isteği)
- Listelerde bir kaydın (satır/kart) üzerine **parmakla basılı tutunca** (~0,45 sn) telefonun kendi "Aç / Okuma Listesine Ekle / Bağlantıyı Kopyala / Paylaş" menüsü yerine o kayda ait **hızlı işlemler** alttan açılan sayfada çıkar; üstte kaydın adı ve numarası yazar, telefon destekliyorsa hafif titreşir. Parmak kayarsa (liste kaydırılırken) menü açılmaz; kısa dokunma kaydı açmaya devam eder.
- Bilgisayarda aynı menü **sağ tıkla** imlecin yanında, klavyede **Menü tuşu / Shift+F10** ile açılır; her satırdaki **"⋯" düğmesi** (telefonda da) aynı menüyü açar. Esc kapatır.
- Menüde yalnız kaydın sayfasında da bulunan işlemler vardır; aynı yetki ve durum kurallarıyla görünür (ör. kapanmış arızada atama yok, mahsur arızanın önceliği değişmez). Yapabileceği işlem olmayan kişide menü ve "⋯" çıkmaz. Sunucu her işlemi yine kendisi denetler.
- Geri dönülmez işlemler (Sil, İptal et, Arşivle, Pasife al, Kopyala) kayıt sayfasındaki onay penceresinin aynısıyla sorulur. Pencere isteyen bazı işlemler (teklifte Paylaş / Müşteri kararı, iş emrinde Planla) kaydın sayfasını o pencere açık olarak açar.
- İlk sürümde menü olan listeler: Rehber, Arızalar, Bakım planı, Cariler, Asansörler, Teklifler, İş emirleri, Malzemeler, Personel, Tahsilatlar.
- **Arızada "Ertele" vardır** (23.12.2026 kararı; kurallar aşağıda "Arıza erteleme").

### Arıza erteleme (23.12.2026, Cenk kararı)
Cenk: "Arıza ertele için tarih sorulsun. Popup takvim açılsın tarihi seçeyim." Kural:
- **Kim, hangi arızada:** yalnız **açık ve henüz sahaya gidilmemiş** arıza (durum *Açık* ya da *Atandı*) ertelenir; teknisyen yola çıkmış/sahadaysa (*Sahada*), kapanmış ya da iptal edilmiş arıza ertelenmez. Yetki: arıza atama (`fault.assign`, öncelik değiştirmeyle aynı). **Mahsur kalma olan arıza ertelenemez** (sunucu da reddeder: "Mahsur kalma olan arıza ertelenemez"). Teknisyen ertelemez; telefon uygulamasında bu turda Ertele yoktur.
- **Nereden:** arıza ayrıntısındaki işlem düğmeleri ve arıza listesindeki basılı tutma menüsü ("⋯") → **Ertele**. Açılan pencere telefonda alttan açılan sayfa, bilgisayarda ortada pencere; düzen Cenk'in iOS örneğine göre (23.12.2026): üst satırda solda yuvarlak **✕** (kapat), ortada **Ertele** başlığı, sağda yuvarlak **✓** (onayla; gün seçilmeden soluk). Altında gri kutuda seçilen gün ("27 Ara Paz"; seçim yoksa "Gün seçin"). Kısayol satırları (solda renkli ikon, sağda gün kısaltması): **Yarın**, **Bu hafta içinde** (bu haftanın cuması; bugün cuma ya da sonrasıysa gösterilmez), **Bu hafta sonu** (cumartesi; bugün cumartesi/pazarsa gösterilmez), **Gelecek hafta** (gelecek pazartesi); arıza zaten ertelenmişse **Tarih yok** satırı da çıkar ve ertelemeyi kaldırır. Altında **aşağı kayan takvim**: bu haftadan başlayarak 90. günün ayına kadar aylar alt alta, her ayın başında "Oca 2027" gibi başlık, Pazartesi ile başlayan gün başlıkları üstte sabit; bugün halkalı, geçmiş günler, bugün ve 90 gün sonrası seçilemez, seçilen gün marka renginde dolu daire. En altta tek satırlık isteğe bağlı **neden** (en çok 500 karakter) ve kısa bilgi notu.
- **Tarih:** Türkiye günü; **yarından** başlayarak **en çok 90 gün** sonrası seçilebilir. Ertelenmiş arıza yeniden ertelenebilir (yeni tarih eskisinin yerine geçer). **Ertelemeyi kaldır** ile arıza normale döner.
- **Görünüm:** arıza listede **kendi sırasında kalır, gizlenmez**; listede ve ayrıntıda **"Ertelendi: 27 Ara"** rozeti görünür (ayrıntıda neden de yazar). Rozet ertelenen gün geçince kalkar.
- **Hedef süre ve Gecikenler:** ertelenmiş arıza, ertelenen günün **saat 09:00'ına** (Türkiye) kadar hedef süre sayacına, "Gecikenler" süzgecine/sayımına ve "hedef süreyi aştı" bildirimine **girmez**. Hedef süre ertelenen günün 09:00'ından itibaren **yeniden sayılır** (normal arıza 8 saat → 17:00'de gecikir). Erteleme önceden gitmiş "hedef aşıldı" bildirimini sıfırlar (gün gelince süre yeniden aşılırsa bir kez daha gider). Ertelemeyi kaldırınca süre yine açılış anından sayılır. Teknisyen ertelenen günden önce gidip varırsa "Hedefte vardı" sayılır. Aylık rapor ve personel karnesindeki geç varış hesabı da aynı kuralı kullanır. Mahsur kalma uyarıları değişmez (mahsur arıza ertelenemez).
- **Gün gelince hatırlatma:** ertelenen günün 09:00'ında **bir kez** uygulama bildirimi (zil + anlık): "Ertelenen arıza bugün: AR-… · bina asansör"; alıcılar atanmış teknisyen ve arıza atama yetkisi olan ofis (hedef süre bildirimiyle aynı kişiler). SMS gitmez; müşteriye bir şey gitmez. Bildirim tercihlerinde "Bana atanan işler" kategorisindedir. Kapanmış/iptal edilmiş/sahaya gidilmiş arızaya gitmez.
- **Nöbet:** erteleme nöbet ve mesai dışı yönlendirmesini değiştirmez (arıza havuzda/atandığı kişide kalır).
- Her erteleme ve kaldırma işlem geçmişine yazılır ("Arıza ertelendi" tarih ve nedenle, "Arıza ertelemesi kaldırıldı").
- Takvim sayfası arıza göstermediği için ertelenen arıza takvimde görünmez (ileride arıza takvime eklenirse ertelenen gününde gösterilir).

### Aktif şantiyeler (24.12.2026, Cenk isteği)
Cenk: "Onaylanan teklif carinin içine aktif şantiye olarak taşınsın; oraya gidince 'İşi planla' desin: hangi tarihte, hangi ekip, öncelik acil / önemli / normal. Ana sayfanın altında Aktif şantiyeler olsun; bitişine 10 günden az kalanlar ana sayfada görünsün." Karar: yeni bir kayıt türü açılmaz; mevcut **iş emri** (Aşama 8) kullanıcıya **"Aktif şantiye"** adıyla görünür (numara, adımlar, malzeme, teslim kuralları aynen kalır).
- **Onayda kendiliğinden şantiye:** onaylanan **revizyon** ve **montaj** teklifi (müşteri portaldan onayladığında da, ofis müşteri adına onay girdiğinde de) aynı anda **"Planlanacak"** durumunda bir iş emri açar; teklif "İşe dönüştü" olur. Açma kuralları "İş emri aç" ile aynıdır (adım şablonu, EN 81-20 maddeleri, müşteriye ait işler, malzeme listesi; montajda asansör "Montajda" açılır, adı teklifin konusundan gelir, tahrik tipi son muayeneden önce sorulur). Kendiliğinden açılamıyorsa (aday cari, teklifte bina yok, revizyonda binada aktif asansör yok) onay yine kaydedilir, teklif bugünkü gibi "İş emri bekliyor" listesinde kalır ve oradan elle açılır. Portaldan gelen onayda iş emrini "açan" teklifi hazırlayan personel yazılır; işlem geçmişinde "onayla kendiliğinden açıldı" notu bulunur.
- **Eski onaylı teklifler (24.12.2026 Cenk onayı):** bu kuraldan önce onaylanmış ve iş emri açılmamış revizyon/montaj teklifleri (onaylı, işe dönüşmemiş, silinmemiş; carisi arşivli/silinmiş değil) **bir kerelik** aynı kuralla "Planlanacak" iş emrine çevrilir. Yayından sonra sunucu açılırken her firma için bir kez kendiliğinden çalışır (firma başına bir kez; tekrar çalışsa da ikinci iş emri açmaz). Açılamayanlar (aday cari, binasız teklif, aktif asansörü olmayan bina) yine "İş emri bekliyor" listesinde kalır. İptal edilmiş, reddedilmiş, süresi geçmiş ya da silinmiş teklifler atlanır. İş emrini "açan" teklifi onaylayan personel (portal onayında teklifi hazırlayan) yazılır; işlem geçmişinde "eski onaylı tekliften toplu açıldı" notu bulunur.
- **Tamirat ve yedek parça teklifleri iş emrine dönüşmez** (parça teslimi, stok çıkışı ve borç kuralları bozulmasın). Arızaya bağlı olanlar arıza akışında kalır. Arızaya bağlı olmayan onaylı tamirat/parça teklifleri Aktif şantiyeler ekranının **"Tamirat / Parça"** sekmesinde satır olarak bekler; satırdan teklifin sayfası, "İşi teknisyene ver" (arıza açar, teknisyen seçilir) ve parça teklifinde "Teslim edildi / takıldı" açılır (kurallar "Onaydan sonra" maddesindeki gibi). İşe dönüşünce satır kalkar.
- **Öncelik:** her şantiyede öncelik vardır: **Acil** (kırmızı rozet), **Önemli** (turuncu rozet), **Normal** (rozetsiz; varsayılan). "İşi planla" penceresinde başlangıç ve bitiş tarihi, sorumlu, yardımcılar ve öncelik seçilir. Öncelik yalnız sıralamayı ve rozeti etkiler; bildirim kurallarını değiştirmez. İş emri yönetme izni (`workorder.manage`) gerekir; teknisyen önceliği değiştirmez ama görür.
- **Aktif şantiyeler ekranı** (sol menüde Ana sayfanın altında; eski "İş emirleri" sayfası): üstte tür sekmeleri **Tümü / Revizyon / Montaj / Tamirat-Parça** (Tamirat-Parça yalnız teklif görme izni olana). Ardından sırasıyla:
  1. **Bitişi yaklaşanlar:** planlanan bitişine **10 günden az** kalan ya da bitişi geçmiş açık işler (bitişe en yakın önce); en çok 5 satır, fazlası için **"Tümünü göster"** aynı ekranı bu süzgeçle açar.
  2. **Başlamış işler:** başlangıç günü gelmiş (bugün ya da önce) açık işler, alt alta; önce öncelik (Acil → Önemli → Normal), sonra başlangıç tarihi.
  3. **Planlanacaklar:** tarihi/ekibi girilmemiş işler (önce öncelik, sonra açılış).
  4. Başlangıcı ileride olan planlanmış işler en altta "İleri tarihli" başlığıyla.
  Bir iş yalnız bir bölümde görünür (bitişi yaklaşan iş, "Başlamış işler" ya da "İleri tarihli"de tekrar edilmez). Kayıtlar kullanıcı bir işlem yapmadıkça listede bekler (kendiliğinden kapanmaz, gizlenmez). Bu düzen **"Genel bakış"** görünümüdür (varsayılan). Yanında "Bitişi yaklaşanlar" (tam liste) ve eski durum görünümleri (Açık, Planlanacak, Planlandı, Devam ediyor, Beklemede, Bitişi geçenler, Tamamlandı, Teslim edildi, Tümü, İş emri bekleyen teklifler) durur: bilgisayarda sekme satırı, telefonda görünüm seçici; seçilince bugünkü liste görünür. Sorumlu süzgeci ve arama her görünümde çalışır.
- **Satır menüsü** (basılı tutma / "⋯"; kayıt sayfasında da aynı işlemler): **Personele ata** ve **Tarihi değiştir** (ikisi de planla penceresini açar; ekip seçici ve tarihler), **Ertele**, **Beklemeye al** (sebep zorunlu, mevcut kural), **Devam ettir**, **İptal et** (gerekçeli, mevcut kural), **Sil** ("Sil" düğmesi kuralı: teslim edilmemiş iş emri listelerden kalkar, Silinenler'den geri getirilir), teklifine ve asansör kartına git. Hepsi `workorder.manage` ister (beklemeye alma ekipteki sorumlu teknisyende de vardır).
- **Şantiyeyi ertele:** arıza "Ertele" penceresinin aynısı açılır (kısayollar, aşağı kayan takvim, isteğe bağlı neden; yarından itibaren en çok 90 gün). Seçilen gün **yeni başlangıç** olur; planlanan bitiş aynı gün sayısı kadar ileri kayar (iş süresi korunur). Yalnız **planlanmış ve henüz başlamamış** (ilk adım işaretlenmemiş) işte; "Beklemede" olup hiç başlamamış iş de ertelenebilir. Başlamış işin bitişi "Tarihi değiştir" ile uzatılır. Ekibe "planlanan başlangıç değişti" bildirimi gider; başlangıçtan 1 gün önceki hatırlatma yeni güne göre yeniden çalışır. İşlem geçmişine "Şantiye ertelendi" (eski ve yeni tarihler, neden) yazılır.
- **Ana sayfa kartı "Bitişi yaklaşan şantiyeler":** iş emri görme izni (`workorder.read`) olana ve listede kayıt varken, sayı kutularının altında görünür (teknisyende yok; teknisyen işlerini kendi saha ekranında görür). Her satırda tür adı (Revizyon/Montaj), cari, bina ve kalan gün ("5 gün kaldı", "bugün bitiyor", "3 gün geçti"); en çok 5 satır, **"Tümünü göster"** Aktif şantiyeler'i "Bitişi yaklaşanlar" süzgeciyle açar.
- **Cari kartı — İş geçmişi (24.12.2026, Cenk: "carinin içinde yapılan bütün parça değişiklikleri, revizyon, tamir işleri, yedek parçalar komple listelensin; açılır-kapanır menülerle"):** cari kartında tek bir **"İş geçmişi"** bölümü vardır (eski "Aktif şantiyeler" ve "Tamamlanan şantiyeler" bölümlerinin yerine; Binalar'ın hemen altında; telefonda diğer bölümler gibi akordeon). İçinde açılır-kapanır alt gruplar, her birinin başlığında kayıt sayısı rozeti:
  - **Aktif şantiyeler:** açık iş emirleri (Planlanacak dahil): numara, tür, öncelik, durum, planlanan tarihler; Planlanacak'ta "İşi planla" düğmesi planla penceresini açar. Planlanmamış iş burada "Planlanacak" bekler; planlanınca tarihine göre Aktif şantiyeler ekranının ilgili bölümüne geçer.
  - **Tamamlanan revizyonlar / Tamamlanan montajlar:** tamamlanan ve teslim edilen iş emirleri: numara, durum, konu, asansör, teslim (yoksa tamamlanma) tarihi, garanti bitişi.
  - **Tamirat işleri:** onaylanmış ve işi yapılmış tamirat teklifleri ("Yapılacak" / "Yapıldı"), asansör, onay ya da yapıldı tarihi, bağlı arıza numarası (arıza görme yetkisi olana), teklif toplamı.
  - **Arızalar (24.12.2026 Cenk onayı; eski ayrı "Geçmiş arızalar" kartının yerine):** giderilmiş (kapanmış) arızalar: numara, bina – asansör, asansörün kapanıştaki durumu (çalışıyor / servis dışı / parça bekleniyor), kısa açıklama, giderilme tarihi ve saati, kim giderdi (gideren teknisyen; yoksa ofisten kapatan). Arıza görme izni (`fault.read`) olana. Açık arızalar kartı ayrı kart olarak yerinde kalır.
  - **Parça değişimleri:** arıza kapanışında ve bakımda takılan parçalar (kapanıştaki parça listesi: ad, miktar, birim), kaynağı (Arıza AR-… / Bakım BK-…), asansör, tarih, teknisyen adı. **Fiyat ve maliyet yoktur.**
  - **Yedek parça satışları:** teslim edilmiş (işi yapılmış) yedek parça teklifleri: kalemler (ad, miktar), teslim tarihi, teklif toplamı.
  - Sıralama en yeni üstte (aktiflerde önce öncelik, sonra başlangıç; tamiratta yapılacaklar üstte). İlk 5 satır görünür, "Tümünü göster (N)" grubun içinde açar (en yeni 50 kayıt). Boş grup gösterilmez; hiç kayıt yoksa "Bu cariye henüz yapılmış bir iş yok." Satıra dokununca kaydın sayfası açılır. İlk açılışta Aktif şantiyeler (yoksa ilk dolu grup) açık gelir.
  - **Yetki:** her grup kendi okuma iznine bağlıdır ve sunucuda uygulanır: şantiyeler `workorder.read`/`workorder.manage`, arızalar ve arıza parçaları `fault.read`, bakım parçaları `maintenance.read`, tamirat ve yedek parça satışı `quote.read` (tutarlar yalnız bu gruplarda). İzni olmayan grup hiç görünmez; hiçbir grup izni olmayan rol (ör. hazır Teknisyen, Depo) bölümü görmez. İç maliyet ve alış fiyatı hiçbir grupta yoktur; müşteri tarafında (portal) bu bölüm yoktur. Kapsamlı kişi (teknisyen kapsamı) yalnız kapsamındaki asansörlerin kayıtlarını görür.
- **Teknisyen:** yalnız ekibinde olduğu şantiyeleri görür (Aşama 8 kuralı); fiyat, maliyet görmez; ekranında menü olarak yalnız açma ve (sorumluysa) beklemeye alma vardır.

### Kullanıcı gözüyle bakma (20.12.2026, kurucu isteği)
- Programın kurucusu (Cenk Altunkaya; ana firmada yetkili rolündeki, sunucu ayarındaki kurucu telefonuyla eşleşen tek hesap) sağ üstteki profil menüsünden **"Kullanıcı gözüyle bak"** der, önce rolü (Yönetici, Teknisyen, Bina yöneticisi, Görevli, Sakin, İdari işler…), sonra o roldeki kişiyi seçer. Program o kişinin menüsü, yetkisi ve veri kapsamıyla açılır (ana sayfa, menü, listeler, portal).
- Ekranın en üstünde sabit turuncu bant: "{Kişi} ({rol}) gözüyle bakıyorsunuz · Salt okunur · Kendi hesabıma dön".
- **Salt okunur:** bu kipte hiçbir kayıt oluşturulamaz, değiştirilemez, gönderilemez (sunucu her yazma isteğini reddeder; ekranda "Kullanıcı gözüyle bakarken değişiklik yapılamaz" yazar). Böylece o kişi adına SMS, bildirim, onay ya da borç oluşmaz.
- Başka hiç kimse (diğer yetkililer dahil) bu seçeneği görmez ve kullanamaz; sunucu da reddeder. Başlatma ve bitirme işlem geçmişine kurucunun adıyla yazılır. Kişinin şifresi ve oturumları etkilenmez, kişi haberdar edilmez.
- Kurucu kendi hesabına dönmek için banttaki düğmeye basar; çıkış yaparsa kip de biter.

### Profil fotoğrafı ve dil tercihi (22.12.2026, Cenk isteği)
- Herkes (personel ve müşteri tarafı kişi) **Profilim**'den kendi fotoğrafını yükler, değiştirir, kaldırır (telefonda kamera veya galeri; kare kırpılır, 512 px'e küçültülür). Başkası adına fotoğraf yüklenemez; personel yöneticisi (kullanıcı düzenleme veya personel yönetimi izni) başkasının fotoğrafını yalnız **kaldırabilir**. Fotoğraf üst çubuktaki yuvarlakta, personel/kullanıcı listesinde ve kartında, teknisyen seçicide baş harflerin yerine görünür.
- **Görme:** firmadaki personel firmadaki herkesin fotoğrafını görür. Müşteri tarafı kişi kendi fotoğrafını ve **kendisine görünen bir kayıtta yer alan personelin** fotoğrafını görür (Cenk 23.12.2026 kararı: teknisyen fotoğrafı müşteriye gösterilir). Portalda personelin göründüğü yerler: arıza satırı ve zaman çizelgesi ("Teknisyen görevlendirildi · Emre K."), bakım kaydı satırı (bakımı yapan), Mesajlar'da personel yanıtları ve konuşmanın ustası, yeni mesajda ustanın adı. Fotoğraf yoksa baş harfler görünür; ad gösterimi "Emre K." kuralı aynen kalır.
- **Müşteriye giden fotoğraf adresi:** portal yanıtları personel için yalnız o kişiye ve o firmaya bağlı, 1–2 gün geçerli imzalı bir fotoğraf adresi (`photoUrl`) döndürür. Müşteri tarafı kişi fotoğrafı yalnız bu adresle açar; kimlikle (imzasız) başka bir kişinin, başka bir müşterinin, kendisiyle ilgisi olmayan personelin veya başka firmanın fotoğrafını açamaz (403/404). İmza başka bir hesaba geçmez; fotoğraf değişir ya da kaldırılırsa eski adres açılmaz.
- **Bu turda yok:** SMS'lere, e-postalara ve PDF'lere (servis/bakım formu, teklif, tutanak) fotoğraf eklenmez. Telefon uygulamasında (23.12.2026) aynı kurallar geçerlidir: "Ben" ekranında kişi kendi fotoğrafını kameradan (ön kamera) ya da galeriden seçer, telefonun kare kırpma ekranından sonra 512 px'e küçültülüp yüklenir, kaldırabilir; galeri izni istenmez (sistemin fotoğraf seçicisi yalnız seçilen fotoğrafı verir) ve fotoğraf galeriye yazılmaz. Fotoğraf teknisyen seçicide, ofis arıza listesinde, müşteri ekranlarında (arıza, bakım, Mesajlar, yeni mesajda usta) baş harflerin yerine görünür.
- **KVKK:** fotoğraf kişisel veridir (biyometrik veri olarak işlenmez; yüz tanıma yok). Yüklemek isteğe bağlıdır, kişi istediği an kaldırır; kaldırılınca hiçbir ekranda görünmez. Aydınlatma metnine "profil fotoğrafı (isteğe bağlı, kişinin kendisi yükler; firma içinde tanınma amacıyla)" maddesi eklenir (avukat kontrolü). **Dosya temizliği (23.12.2026):** fotoğraf değiştirilince ya da kaldırılınca eski dosya hemen diskten silinir. Müşteri tarafı kişi hesabını silince fotoğrafı da hemen silinir. İşten ayrılan (arşivlenen) personelin ve pasife alınan kişinin fotoğrafı **30 gün** kalır (yanlışlıkla arşivlenip geri alınırsa kaybolmasın), sonra gece taramasıyla silinir ve işlem geçmişine "Profil fotoğrafı silindi (arşivde 30 gün doldu)" yazılır. Dosyanın kayıt satırı kalır, yalnız içeriği diskten gider (kayıt silinmez kuralı). Bu süre bir varsayımdır; avukat aydınlatma metninde başka süre isterse yalnız bu sayı değişir.
- **Dil:** kişisel tercihtir, kişinin hesabına kaydedilir (başka cihazdan girişte de aynı dil). Seçim yeri: **Ayarlar > Kişisel > Dil** (Ayarlar'ı görenler; Kişisel bölümü sayfanın en altındadır, Dil kapalı açılır-kapanır bölümdür, Cenk 23.12.2026: dil bir kez seçilir, ortalıkta durmasın) ve herkes için **Profilim > Dil** (teknisyen, müşteri portalı dahil). Üst çubukta ve kişi menüsünde dil seçimi yoktur. Giriş ekranının altında küçük bir dil bağlantısı kalır (giriş öncesi hesap bilinmez); orada seçilen dil oturum açılınca hesaba yazılır. Firmanın varsayılan dili (Ayarlar > Görünüm) yalnız yeni kişiler ve giriş öncesi ekranlar içindir.

### Hızlı menü: Hızlı oluştur'u kişiye göre düzenleme (23.12.2026, Cenk isteği)
- **Yer:** Ayarlar > Kişisel > **Hızlı menü** (Ayarlar'ı göremeyen teknisyen Profilim'den açar). Yalnız şirket tarafı kişilere; müşteri tarafında Hızlı oluştur yoktur.
- Ortadaki "+" (ve Alt+N) ile açılan **Hızlı oluştur** menüsündeki her madde anahtarla açılır/kapatılır. Kişi kendi liste başlıklarını ekler (ör. "Sık kullanılanlar"), yeniden adlandırır, siler; maddeleri istediği başlığın altına taşır. Maddeler ve başlıklar **tutup sürüklenerek** (telefonda parmakla) ya da her satırdaki **yukarı/aşağı** düğmeleriyle (klavye, ekran okuyucu) sıralanır; Hızlı oluştur aynı sırayı gösterir. Sistem başlıkları (Kayıt aç, Teklif hazırla, Kendim için) yeniden adlandırılabilir, silinemez; maddesi kalmayan başlık menüde görünmez. Kişisel başlık silinince maddeleri varsayılan başlıklarının sonuna döner. **Varsayılana dön** düğmesi düzeni sıfırlar.
- **Alttaki sabit menü (Ana sayfa · Benim işlerim · + · Teklifler · Menü) bu ayardan etkilenmez.** Ctrl+K araması kapatılan maddeleri de bulur (yalnız menüde gizlenir).
- Ayar kişiye özeldir ve hesaba kaydedilir (`app_user.quick_menu`; başka cihazda da aynı). Sunucu doğrular: yalnız bilinen madde anahtarları, her madde ve başlık bir kez, en çok 12 başlık, başlık adı en çok 40 karakter (`PUT /me/quick-menu`; `menu: null` = varsayılan).
- **Telefon uygulaması (23.12.2026):** saha ve ofis ekranlarının üst çubuğundaki "+" aynı düzeni gösterir (aynı başlıklar ve sıra, kapatılan maddeler gizli). Uygulamada ekranı olan madde (saha tarafında Bakım başlat, Arıza aç, Tahsilat al) uygulamada, diğerleri web'de (↗) açılır. Uygulamanın tanımadığı madde (sonradan eklenen bir madde türü) atlanır, düzenin geri kalanı bozulmaz. Düzen uygulamadan değiştirilmez (web Ayarlar > Hızlı menü).
- **Yetki değişmez:** kişinin izni olmayan madde ne ayarda ne Hızlı oluştur'da görünür (açılan sayfanın ucu ayrıca denetler). Sonradan eklenen sistem maddeleri ya da sonradan verilen izinle gelen maddeler varsayılan başlığının sonunda açık görünür.
- **Sayfa ekle (23.12.2026, Cenk: "programın tamamından bir menüyü buraya ekleyeyim"):** düzenleyicideki **Sayfa ekle** düğmesi, programın menüsündeki tüm sayfaları (Genel, Saha işleri, Müşteriler, Satış, Finans, Stok, Personel, Raporlar, Ayarlar gruplarıyla; menüde durmayıp Ayarlar/Onaylar içinden açılan sayfalar dahil) ve bazı sayfaların "yeni kayıt" işlemlerini (Yeni personel, Yeni asansör, Yeni duyuru, Yeni denetim kaydı, Yeni sözleşme, Yeni malzeme, Yeni satın alma siparişi) arama kutusuyla listeler. Listede yalnız kişinin menüde görebildiği (izinli) sayfalar çıkar; müşteri tarafı (portal) sayfaları hiç çıkmaz. Seçilen sayfa kendi ikonu ve adıyla ilk başlığın sonuna eklenir; diğer maddeler gibi açılır/kapatılır, başka başlığa taşınır, sıralanır. **Eklenen sayfa ✕ ile silinir; sabit oluştur maddeleri silinmez, yalnız kapatılır.** Aynı sayfa iki kez eklenemez; kişi başına en çok 40 sayfa. + menüsünde eklenen maddeye dokununca o sayfa açılır.
  - Kayıtta yalnız sayfa anahtarı durur (`p:cheques` gibi); adres her zaman programın bilinen listesinden gelir. Sunucu yalnız bilinen anahtarları kabul eder (rastgele adres, dış bağlantı, betik reddedilir; liste `packages/shared/src/quick-menu.ts` `QUICK_PAGE_KEYS`, menüyle testte karşılaştırılır).
  - İzin sonradan kalkarsa eklenen sayfa menüde ve ayarda gizlenir ama kayıtta korunur; izin geri gelince yerinde görünür. Menüye eklemek yetki vermez: sayfa ve verisi her zamanki izinle denetlenir. Senet takibi programda henüz yok (Aşama 10 kapsam dışı), bu yüzden listede senet sayfası çıkmaz; ileride eklenen her menü sayfası listeye kendiliğinden girer (anahtarı `QUICK_PAGE_KEYS`'e eklenince).

### Müşteri tarafı kayıt
- Asansördeki QR veya binaya özel davet kodu ile kayıt; kullanıcı otomatik o binaya bağlanır.
- Bina yöneticisini Artlift onaylar; görevli ve sakinleri bina yöneticisi onaylar.
- Giriş telefon numarası + şifre ile yapılır; e-posta isteğe bağlıdır. Kayıtta ad, soyad, telefon (zorunlu), e-posta (isteğe bağlı) istenir. KVKK aydınlatma metni ve açık rıza alınır.

### Müşteri tarafı görünürlük
- Bakım geçmişi ve formları, arıza geçmişi ve formları, denetim/etiket durumu: tüm müşteri rolleri.
- Faturalar ve ödemeler: bina yöneticisi; sakin için **bina bazında açılıp kapatılan ayar, varsayılan açık** (19.12.2026 Cenk; ofis bina kartından kapatabilir). Sakin ekstreyi görür, ödeme yapmaz (ödeme yöneticinin işi). Görevli (kapıcı) ekstreyi hiç görmez (19.12.2026 Cenk: "hesap kitap işleri onu ilgilendirmiyor").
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

### Kişi rehberi (20.12.2026, Cenk isteği)
- **Rehber** (Cari ve binalar > Rehber, `/contacts`): firmanın aradığı, SMS/e-posta yazdığı kişilerin tek listesi. Kişi kartında ad soyad (zorunlu), telefon, e-posta, kişi türü, kurum/firma (serbest yazı, ör. "Artlift", "Nilüfer Belediyesi") ve not.
- **Kişi türleri:** Bina yöneticisi, Görevli, Cari yetkilisi, İdari işler, Teknisyen, Artlift ofis, Diğer. Liste türe göre süzülür, ad/telefon/e-posta/kurumla aranır.
- **Kişi kartında düğmeler:** Ara (telefon), WhatsApp'tan yaz (WhatsApp sohbeti açılır, mesaj gönderilmez), E-posta gönder (e-posta uygulaması açılır). Numara/e-posta yoksa ilgili düğme görünmez.
- **Kişi nerede görevli:** kartta bağlı olduğu cariler (sıfatıyla, ör. "Gökçe Apartmanı · Bina yöneticisi") ve yöneticisi olduğu binalar listelenir; tıklayınca cari/bina açılır.
- **Cari formunda yetkili:** "Yetkili kişi" kutusuna yazınca rehberde arar; listeden seçilir ya da "Yeni kişi olarak ekle" ile aynı yerde yeni kişi açılır. Yanına sıfat seçilir (Bina yöneticisi / Görevli / Cari yetkilisi / İdari işler / Diğer). Seçilen kişinin telefonu ve e-postası carinin boş telefon/e-posta alanlarına kendiliğinden yazılır.
- **Bina formunda yönetici:** aynı seçici; seçilen kişi binanın yöneticisi olur, telefon ve e-posta kişiden gelir.
- **Kendiliğinden rehbere girme:** cari veya bina kaydedilirken yetkili/yönetici adı rehberden seçilmeden yazıldıysa sunucu rehberde aynı ad ve aynı telefonlu kişiyi arar; varsa ona bağlar, yoksa yeni kişi açar. Yani cari açınca yetkilisi rehberde de görünür. Mevcut carilerin ve binaların yetkili/yönetici adları geçişte bir kez rehbere aktarılır (aynı ad + telefon tek kişi olur).
- **Kişi düzenlenince:** adı, telefonu veya e-postası değişirse bağlı binaların yönetici bilgileri ve carilerin yetkili adı da güncellenir; carinin telefonu/e-postası yalnız eskiden kişininkiyle aynıysa değişir (carinin kendi santral numarası korunur).
- **Rehber kişisi kendiliğinden programa giriş yapan kullanıcı değildir.** Portala üç yoldan girer: davet kodu (mevcut), kişi kartından "Portala ekle" ve onaylı tekliften kendiliğinden ekleme (aşağıda). "Kullanıcı gözüyle bak"taki müşteri tarafı rolleri bu kullanıcılardır.
- **Kişi kartından "Portala ekle" (20.12.2026, Cenk onayı):** kişi kartında, kişinin bağlı olduğu her cari/bina için "Portala ekle" düğmesi. Pencerede nereye (carinin tüm binaları veya tek bina) ve yetkisi (Bina yöneticisi / Görevli; görevli yalnız tek binaya) seçilir; varsayılan: kişi türü Görevli ise Görevli, diğerlerinde Bina yöneticisi. Kişinin telefonu olmalı. Ofisin eklediği kişi **onay beklemeden** etkin olur ve SMS alır: "{firma}: müşteri portalına eklendiniz. Şifrenizi belirleyip giriş yapın: {bağlantı}". Bağlantı "Şifremi unuttum" sayfasını telefon numarası dolu açar; kişi SMS kodu ile şifresini belirler (şifre SMS'le gönderilmez). Kartta "Portalda: Bina yöneticisi · Gökçe Apartmanı" gibi durum görünür. Aynı telefonla personel hesabı varsa eklenmez (uyarı). Aynı telefonla müşteri hesabı varsa yeni kullanıcı açılmaz, mevcut hesaba yeni yer eklenir; bekleyen kayıt onaylanmış, pasif hesap yeniden açılmış olur. Aday cari portala eklenemez. Yetki: `portal.manage` (Yetkili + Ofis). İşlem geçmişine "Portala eklendi" (kişi, yer, yetki, nasıl) yazılır.
- **Onaylı tekliften kendiliğinden portala ekleme (20.12.2026, Cenk onayı):** bakım, revizyon veya montaj teklifi onaylandığında (ofis müşteri adına işaretlediğinde) ya da bu türden onaylı teklifi olan aday cari "Müşteriye dönüştür" ile müşteri olduğunda, carinin veya binalarının portalda hiç (etkin ya da onay bekleyen) müşteri kullanıcısı yoksa: teklifin binasının yöneticisi (rehber kişisi, telefonu varsa) o binaya, yoksa carinin yetkilisi carinin tüm binalarına "Bina yöneticisi" olarak eklenir ve aynı SMS gider. Telefonu olmayan, personel telefonu taşıyan ya da hiç kişisi olmayan caride hiçbir şey yapılmaz, teklif onayı yine olur. Tamirat ve yedek parça teklifleri kendiliğinden eklemez. Portaldan gelen onay ekleme yapmaz (onaylayan zaten portaldadır).
- **Yetki:** `contact.read` rehberi görme ve seçicide arama; `contact.manage` kişi ekleme, düzenleme, arşiv. Hazır roller: Yetkili ve Ofis Personeli ikisine de sahip; teknisyen ve depo rolünde yok (Roller ekranından verilebilir). Cari/bina yetkisi olan ama rehber yetkisi olmayan kişi yetkili adını yazarak girer; kişi yine rehbere kaydedilir.
- Kayıt silinmez, arşivlenir; ekleme/düzenleme/arşiv işlem geçmişine yazılır. Arşivdeki kişi seçicide çıkmaz, bağlı olduğu kayıtlarda adı kalır.

### Görüşme notları (20.12.2026, ofis kullanıcı denemesi)
- **Amaç:** müşteri arıza dışı bir şey için arayınca (bakım ne zaman, fatura/ödeme, teklif, şikâyet) ofis kısa not düşer; sonra cari kartında geçmiş görülür. Arıza bildirimi bu ekrandan değil, "Arıza aç"tan yapılır. Ses kaydı tutulmaz.
- **Görüşmeler sayfası** (Müşteriler > Görüşmeler, `/calls`): notlar en yeni üstte; "Tümü" ve "Geri dönülecek (N)" sekmeleri, konuya göre süzgeç, notta/kişide/caride arama. Hızlı oluştur menüsünde "Görüşme notu".
- **Not penceresi:** yön (Gelen arama / Biz aradık), telefon, arayan kişi, konu (Bakım, Arıza durumu, Fatura / ödeme, Teklif, Şikâyet, Diğer), not (zorunlu, en çok 2000 harf), "Geri dönülecek" anahtarı. Telefon yazılınca numara rehberde, carilerin telefonunda ve bina yöneticisi telefonlarında aranır; eşleşen kayıt seçilince not ona bağlanır ve o numarayla son 3 görüşme gösterilir. Kayıtlı değilse arayanın adı yazılır, istenirse cari seçilir (ya da aday müşteri açılır). Ad, telefon, cari/bina/kişiden en az biri gerekir.
- **Bağlantı kuralları:** bina seçilirse cari binanın carisidir; tek bir cariye yetkili olan rehber kişisi seçilirse cari kendiliğinden o olur.
- **Geri dönülecek:** işaretli not açık kalır ve "Geri dönülecek" listesinde turuncu işaretle bekler. Satırda "Ara" (telefon) ve "Geri dönüldü" düğmeleri; "Geri dönüldü" isteğe bağlı kısa sonuç notu alır, kimin ne zaman döndüğü notun altında görünür.
- **Cari kartında "Görüşmeler"** bölümü: son 5 not, "Not yaz" (cari ve telefonu hazır gelir) ve "Tüm görüşmeler" bağlantısı. Kapalıyken özet: "N geri dönülecek" ya da son görüşme zamanı.
- **Gizlilik:** notlar yalnız firma içidir; müşteri portalına, PDF'lere ve bildirimlere girmez. Kişi kapsamlı (yalnız kendine atananları gören) kullanıcı notları görmez.
- **Yetki:** `call.read` notları görme; `call.manage` not yazma ve "Geri dönüldü". Hazır roller: Yetkili ve Ofis Personeli; teknisyen ve depo rolünde yok (Roller ekranından verilebilir).
- Not silinmez, yanlışsa arşivlenir; yazma, geri dönüldü ve arşiv işlem geçmişine yazılır.

### Müşteriyle iletişim (22.12.2026, Cenk'in 20.12 istekleri)

#### Ödeme hatırlatmasında uygulama bildirimi
> Cenk (20.12): "Cari bakiyeleri > Ödeme hatırlatması gönder: SMS ve e-postaya ek olarak mobil uygulama bildirimi seçeneği (uygulama kuruluysa)."
- Hatırlatma penceresinde üçüncü seçenek **"Uygulama bildirimi"** (SMS ve e-postanın yanında, birlikte seçilebilir). Ücretsizdir; carinin SMS/e-posta ayarından bağımsızdır (müşteri bildirimleri kuralı, Aşama 14 B.5).
- **Kime:** carinin ödeme yapan portal kullanıcıları (bina yöneticisi: cariye ya da carinin herhangi bir binasına bağlı; portal "Hesabım" kuralıyla aynı, 23.12.2026) içinden **telefon uygulamasına giriş yapmış** olanlar. Sakin ve görevli borç hatırlatması almaz (ödeme yöneticinin işi).
- **Seçenek ne zaman pasif:** seçili carilerin hiçbirinde uygulamaya giriş yapmış ödeme yetkilisi yoksa seçenek soluk ve işaretlenemez; altında nedeni yazar ("seçili carilerin ödeme yetkililerinden kimse telefon uygulamasına giriş yapmamış"). Varsa "N kişi (M cari) · K telefonda bildirim açık" yazar. Yalnız uygulama seçilip carinin uygulaması yoksa cari sonuç penceresinde "uygulama kurulu değil" diye atlanır.
- **Bildirim metni** adsız ve tutarsızdır (kilit ekranında borç görünmez): "Ödenmemiş bakiyeniz var. Hesap ekstrenizi görmek için dokunun." Dokununca telefon uygulamasında **Hesabım** (bakiye ve son hareketler; "Öde" ve ekstre PDF'i web'de) açılır; web portalda zilden "Hesabım" açılır.
- Telefon bildirim hesabı (Expo/Firebase) henüz açılmadıysa hatırlatma yine uygulamanın **Bildirimler** listesine ve web zilinde düşer, telefona sesli bildirim gelmez; pencerede bu not yazar.
- 7 gün içinde ikinci hatırlatma uyarısı, işlem geçmişi ve "son hatırlatma" tarihi önceki gibi (kanaldan bağımsız).

#### Panelden müşterilere duyuru
> Cenk (20.12): "Duyuru gönderme panelde menüde uygun yere. Müşteri tarafı kullanıcılara (yetkili, yönetici, kapıcı vb.) anlık uygulama bildirimi. Hepsine / seçilen kişilere / ilçeye göre (Nilüfer, Yıldırım) süzme. Önem seviyesi: kritik, acil, önemli; bildirim buna göre renkli. Örnek: 'Bölgenizde elektrik kesintisi...'."
- **Yer:** menüde Müşteriler > **Duyurular** (`/announcements`): gönderim geçmişi (seviye, başlık, kaç kişiye gitti, kaçı okudu, SMS sayısı, kim ne zaman gönderdi) ve "Yeni duyuru".
- **Duyuru:** başlık (en çok 80 harf; bildirimde görünür), metin (en çok 1000 harf), önem seviyesi: **Kritik** (kırmızı; gece de hemen gider, kişi kapatamaz), **Acil** (turuncu), **Önemli** (mavi). Acil ve önemli duyurunun telefon bildirimi sessiz saatte (21:00–08:30) bekletilir, sabah gider; zilde ve Mesajlar'da hemen görünür.
- **Kime:** Hepsi / Seçilenler (cari = carinin tüm binaları ve cari yöneticisi; bina = binanın kişileri ve carinin yöneticisi; kişi = adıyla) / İlçeye göre (bina kartındaki ilçe; ilçeler bina sayısıyla listelenir). Her kipte **müşteri rolü** süzgeci: Bina yöneticisi, Görevli, Sakin (hiçbiri seçilmezse hepsi; adıyla seçilen kişiye her zaman gider). Yalnız aktif carilerin etkin portal kullanıcılarına gider; personel ve başka firmanın kullanıcıları hiçbir zaman alıcı olmaz.
- **Kanal:** uygulama bildirimi ve portal (web) bildirimi (zil + Mesajlar'da renkli kart) her zaman, ücretsiz. **SMS** isteğe bağlı ve **varsayılan kapalı** (ücretli; carinin SMS ayarı kapalıysa o kişiye gitmez; metin "{firma}: {başlık} - {metin}"; kritikte gece de gider).
- **Gönderim önizlemesi:** kaç kişiye gideceği, rol dağılımı, uygulamada kaç kişi (kaçında telefon bildirimi açık), SMS seçiliyse kaç kişi ve yaklaşık kaç SMS. Alıcısı yoksa gönderilemez. Gönder düğmesi onay penceresi açar ("N kişiye gönderilsin mi?"; SMS varsa sayısı yazar). Gönderilen duyuru değiştirilemez.
- **Ayrıntı:** alıcı listesi (ad, rol, bina/cari, maskeli telefon) ve okundu bilgisi; "Okudu / Okumadı" süzgeci.
- **Müşteri tarafı:** web portal ve telefon uygulamasında **Mesajlar** bölümü; duyurular seviyeye göre renkli kart, okunmamışta "Yeni" işareti; menüde ve alt çubukta okunmamış sayısı rozeti. Karta dokununca okundu olur (zil bildirimi de okunur). Bildirime dokununca Mesajlar açılır ve o duyuru vurgulanır. Müşteri yalnız kendisine gönderilen duyuruyu görür.
- **Yetki:** `announcement.manage` (Yetkili ve Ofis Personeli hazır rollerinde; teknisyen ve depoda yok, Roller ekranından verilebilir). Gönderim işlem geçmişine yazılır (başlık, seviye, hedef, kişi ve SMS sayısı).
- Telefon bildirim hesabı (Expo/Firebase) henüz açılmadıysa duyuru yine uygulamanın Mesajlar ve Bildirimler bölümünde ve web portalda görünür; yalnız telefona sesli bildirim düşmez.

#### Müşteri mesajları (müşteriden firmaya yazışma)
> Cenk (20.12, özet): "Müşteri uygulamasında Mesajlar: müşteri konu açar, kime yazacağını seçer (Yönetim / İdari-muhasebe / Teknik-usta). Panelde 'Müşteri mesajları' gelen kutusu; yanıt, çözüldü, cari kartında Mesajlar. Teknisyen yalnız kendisine yazılanı görür, yönetici hepsini."
- **Müşteri tarafı (web portal ve telefon uygulaması, Mesajlar bölümü):** üstte **Mesajlarım** (kendi açtığı konular: konu, kime, bina, son mesaj, "Yeni yanıt" / "Çözüldü" işareti), altında ayrı bölümde **Duyurular**. "Yeni mesaj": **kime** (Yönetim = firma yetkilisi; İdari işler / muhasebe = ofis; Teknik / usta = binaya bakan usta), **bina** (birden çok binası varsa seçer), **usta** (binanın asansörlerinde bakım veya arıza teknisyeni olarak kayıtlı etkin personel; tek usta varsa kendiliğinden; usta yoksa "İdari işlere yazabilirsiniz" uyarısı), **konu** (en çok 120 harf), **mesaj** (en çok 2000 harf). Konuşmaya yanıt yazabilir; çözülmüş konuya yazınca konu yeniden açılır. Personel adı müşteriye kısaltılmış görünür ("Emre K."); kimin ilgilendiği (atama) ve iç notlar müşteriye hiç görünmez.
- **Gizlilik (en sıkı kural):** müşteri tarafı kişi yalnız **kendi açtığı** konuşmaları görür. Bina yöneticisi binasındaki sakinlerin, sakin yöneticinin konuşmalarını görmez. *(Karar sorusu Cenk'e: bina yöneticisi kendi binasındaki sakinlerin konuşmalarını görsün mü? Şimdilik hayır.)*
- **Personel tarafı:** menüde Müşteriler > **Müşteri mesajları** (`/customer-messages`), okunmamış müşteri mesajı olan açık konu sayısı rozetle. Üst bantta süzgeç sayıları: **Atanmamış**, **Bana atanan**, **Açık**, **Çözüldü**, **Tümü**; arama (konu, numara MS-YYYY-NNNN, cari, bina); cari süzgeci (cari kartındaki "Tümü"). Ayrıntıda yazan (ad, rol, maskeli telefon), cari, bina; yazışma; **yanıt** ya da **iç not** (müşteri görmez, bildirim gitmez); **Çözüldü / Yeniden aç**; **ilgilenen personel** seçimi (atama). Atanmamış konuya ilk yanıtı yazan kendiliğinden atanır.
- **Kim neyi görür:** Yetkili ve Ofis Personeli (`conversation.read`) hepsini görür; teknisyen (`conversation.reply`) yalnız **kendisine yazılanları, kendisine atananları ve bakımını/arızasını yaptığı binalardaki "Teknik" konuları** görür (Yönetim/İdari konuları görmez; atanırsa görür). Atama `conversation.manage` (Yetkili, Ofis). Cari kartında **Müşteri mesajları** kartı (son 5, açık sayısı) `conversation.read` olana görünür.
- **Bildirimler:** yeni mesaj ve müşteri yanıtı → atanan kişiye; atanmamışsa alıcı grubuna (usta / yetkililer / ofis personeli; ofis personeli yoksa yetkililer). Atama → atanan kişiye. Personel yanıtı → müşteriye ("Mesajınıza yanıt geldi (MS-…)"; dokununca konuşma açılır; sessiz saatte telefon bildirimi sabaha kalır). Bildirim zil + web anlık bildirim (personel) + telefon uygulaması bildirimi; telefon bildirim hesabı açılmadıysa zil/Mesajlar'da görünür. Kilit ekranı metninde ad ve mesaj içeriği yok.
- **Bu turda yok:** fotoğraf/dosya eki (sonraki tur). Mesajlar silinmez; işlem geçmişine yazılır (açma, müşteri yanıtı, personel yanıtı, iç not, çözüldü, yeniden açma, atama).

### Aşama 1 kararları (06.12.2026)
- **Harita: Google Haritalar** (adres arama + konum işaretleme). API anahtarı firma adına Google Cloud'dan alınır, repoya girmez (ortam değişkeni); anahtar alan adıyla kısıtlanır ve aylık bütçe uyarısı kurulur. Anahtar gelene kadar konum elle (enlem/boylam veya harita bağlantısı) girilebilir.
- **Cari türleri: Kurumsal ve Şahıs.** Kurumsal: unvan, vergi dairesi, vergi no. Şahıs/apartman yönetimi: ad soyad, vergi no isteğe bağlı. **TC kimlik no tutulmaz** (KVKK; resmi fatura BAYT'ta).
- **QR etiketi: sisteme özel, değişmeyen kısa kod** (ör. `AL-00123`). Okutunca asansör kartı açılır; etiket yazdırma ekranı eklenir. Liftdesk QR'ları kullanılmaz.
- Oturumu olmayan kişi QR'ı okutunca yalnızca bakım firmasının adı ve telefonu görünür (bina/müşteri bilgisi gösterilmez). Arıza bildirim formu müşteri portalı aşamasında eklenir.
- Etiket kâğıdı: A4, 3 × 8 (70 × 37 mm); yarım kullanılmış kâğıt için baştan etiket atlanabilir.
- Arşivleme zincirlidir: cari arşivlenince binaları ve asansörleri de arşivlenir; geri alınca aynı anda arşivlenenler geri gelir.
- Sözleşme ve bakım bilgileri (bakım ücreti, sözleşme tarihleri, sonraki bakım) asansör kartında **tutulmaz**; ilgili aşamalarda kendi kayıtlarına girer. Liftdesk'ten gelen bu değerler aktarımda saklanır (`import_data`) ve o aşamalarda taşınır. Bakım ücreti Türkçe biçimle okunur ("1.500" ve "1.500,00" → 1.500 TL); okunamayan, eksi, kuruştan fazla haneli ya da belirsiz ("1,500": 1,5 mi 1.500 mü?) ücret boş bırakılır ve önizlemede satır uyarısı olarak gösterilir.

### Liftdesk aktarım kuralları (08.12.2026, proje sahibiyle)
- Tüm müşteri ve asansörler olduğu gibi aktarılır; **"P" ile başlayan (pasif) kodlar dahil hiçbiri otomatik arşivlenmez.** Proje sahibi sonradan tek tek kontrol edip gerekmeyenleri arşivler.
- Aynı cari kodlu satırlar **tek cari** olur (ör. TOFAŞ 2192: Ölçüm Merkezi ve Pres Birimi aynı carinin iki binası).
- Kodu yalnızca "P" olan satırlar farklı firmalardır: ada göre ayrı cari olur, kod boş bırakılır, nota "Liftdesk cari kodu: P" yazılır.
- Bina = asansör listesindeki "Bina Adı" + adres. Tanınmayan telefon (ör. 444 numaraları) ve ikinci e-postalar kaybolmaz, kaydın notuna yazılır. Hatalı tarihler (ör. "08.07.0202") boş bırakılır ve önizlemede uyarı olarak listelenir.
- Bakım/arıza personeli adları sistemdeki personelle eşleşirse atanır; eşleşmeyenler önizlemede uyarı olur (önce personel eklenip aktarım tekrarlanabilir; tekrar aktarım mükerrer kayıt oluşturmaz).

### Aşama 2 kararları (08.12.2026, proje sahibiyle)
- **Mesai saatleri ayardan değiştirilebilir.** Başlangıç: hafta içi 09:00–19:00; cumartesi ve pazar mesai yok. Her gün ayrı açılıp kapatılabilir, saatleri ayrı girilir. Resmi tatil/özel kapalı günler listesi tutulur; bu günler tamamen mesai dışıdır. Bitiş saati 23:59 girilen gün gece yarısına kadar açık sayılır (00:00–23:59 = 24 saat açık).
- **Nöbet haftalıktır ve tek kişidir** (yedek yok). Nöbetçi o haftanın mesai dışı saatlerinin tamamından sorumludur.
- Nöbet devri: hafta, pazartesi **devir saatinde** (varsayılan 09:00, ayardan değişir) el değiştirir. Pazartesi sabah 03:00'te açılan arıza önceki haftanın nöbetçisine düşer.
- Nöbet listesi elle doldurulabilir veya sıralı personel listesiyle **otomatik dönüşümlü** üretilir; tek tek haftalar sonradan değiştirilebilir (izin/takas). Her değişiklik denetim kaydına yazılır.
- Mesai içinde arızalar havuza düşer; nöbetçinin kullanımı arıza aşamasında (4) bağlanır. Nöbetçi atanmamış haftada mesai dışı arıza yetkililere gider.
- Liftdesk'ten gelen bakım/arıza personeli adları, sistemdeki personelle **sonradan eşleştirilebilir**; eşleştirince teknisyeni boş olan asansörlere atanır. Asansör listesinden seçilenlere toplu teknisyen atanabilir.

### Aşama 3 kararları (08.12.2026, proje sahibiyle)
- **Aylık bakım listesi otomatik açılır:** her ayın 1'inde aktif (arşivde olmayan) her asansör için o ayın bakım kaydı oluşur ve asansörün bakım teknisyenine düşer. Teknisyen telefonunda "bu ay yapılacaklar" listesini görür.
- **Konum doğrulama:** teknisyen binaya **150 metreden** yakınsa "binada" sayılır; mesafe ayardan değişir. Konumu olmayan binada teknisyenin **ilk bakımdaki konumu binanın konumu olarak kaydedilir**, sonraki bakımlar buna göre kontrol edilir. (19.12.2026: kayıt artık sessiz değil, onaylı pencereyle yapılır; bkz. "İlk işlemde konum kaydı".)
- **"Konum zorunlu" anahtarı (08.12.2026, proje sahibinin Liftdesk'teki "Bakım Konumu" alışkanlığı):** açıkken konumu alınamayan veya binadan uzak teknisyen bakım başlatamaz. Teknisyenin telefonunda konum sorunu olduğunda ofis tek tıkla geçici kapatır, iş bitince açar. Kapalıyken başlatılan bakımlar "binadan uzak" veya "konumsuz" olarak işaretlenir. Anahtar Firma ayarları > Bakım ayarları'nda ve Bakım listesi ekranının üstündedir; her değişiklik işlem geçmişine yazılır.
- **"QR zorunlu" anahtarı:** açıkken bakım yalnızca QR okutularak başlar (kodla başlatma `QR okutmadan başlatma` yetkisi ve gerekçe ister). Kapalıyken her teknisyen asansör kodunu yazarak veya listeden "Başlat" ile başlatır; bu bakımlar "QR okutulmadı" olarak işaretlenir.
- Kontrol listesindeki "—" (bu asansörde yok) seçeneği kalır; grup başındaki düğmeyle tek dokunuşta geçilir.
- Kontrol listesi Liftdesk'teki maddelerle başlar (8 grup, 56 madde); her madde Uygun / Uygun değil / Yok. Firma ayarlarından değiştirilir; değişiklik yeni başlayan bakımlara uygulanır.
- **Asansöre uymayan bölümler (24.12.2026 denetim, ekran-telefon-18):** asansör kartındaki tahrik tipine göre bakım formu açılırken uymayan standart bölümler **"Bu asansörde yok"** olarak hazır gelir: makine daireli halatlıda "Makine dairesiz ise" ve "Hidrolik kontrolü"; makine dairesizde "Makine daireli ise" ve "Hidrolik kontrolü"; hidrolikte "Makine dairesiz ise". "Kalan maddeler uygun" bu maddelere dokunmaz; teknisyen isterse elle değiştirir. Tahrik tipi girilmemiş asansörde ve firmanın kendi yazdığı bölümlerde hiçbir şey kendiliğinden doldurulmaz. Bölümler formdan gizlenmez ("yok" diye basılır); tamamen gizleme Cenk'in kararına bırakıldı. Web paneli için geçerli; telefon uygulaması ayrıca ele alınır.
- **Telefonda kısa yollar (24.12.2026 denetim, ekran-telefon-06/07):** ofis telefondan arıza açarken 2. adımdan (öncelik + açıklama) doğrudan kaydedebilir; "bildiren kişi ve teknisyen" adımı isteğe bağlıdır (boş geçilirse arıza eskisi gibi havuza/nöbetçiye düşer). Teknisyen bakım/arızadan "Tahsilat al"a geçtiyse ödeyen adı için bina yöneticisinin adı tek dokunuşluk öneri olarak çıkar; kendiliğinden yazılmaz (makbuza yanlış ad geçmesin). Bakım/arıza formunda "Tamamla" çubuğundaki eksik açıklamasına dokununca ekran "Yönetici bilgilendirme"ye iner. Harcama girişinde Gönder düğmesi altta sabittir. Arıza kapatma formunda parça ve fotoğraf bölümleri telefonda kapalı başlar; zorunlu alanlar değişmedi.
- Kullanılan parçalar stok aşamasına (6) kadar elle yazılır (ad + adet); stok gelince depodan seçilecek.
- **Bakım ücreti:** her bakımda o anki bakım ücreti bakım kaydına yazılır (Liftdesk'ten gelen ücretler başlangıç değeridir). Cariye borç yazılması cari aşamasında (10) yapılır. (16.12.2026 kararıyla değişti: geçmiş bakımlar borç olarak aktarılmaz; cariler BAYT bakiyesiyle "Açılış Fişi" üzerinden başlar, bkz. Aşama 10 kararları.)

### Aşama 4 kararları (09.12.2026, proje sahibiyle)
- **SMS sağlayıcı: Verimor.** API kullanıcı adı/şifresi ve onaylı başlık repoya girmez; sunucu ortam değişkeni olarak tanımlanır. Geliştirme ve testte SMS gönderilmez, kayda yazılır.
- **Arızayı açabilenler:** uygulamaya girebilen herkes — ofis (sekreter, yönetici; web veya mobil) ve sahadaki teknisyen (telefonla bildirim gelince veya sahada QR ile). Müşteri tarafı (bina yöneticisi, görevli) müşteri portalı aşamasında (5) eklenir.
- **Havuz:** mesai içinde açık arızayı tüm teknisyenler görür, ilk "Üstlen" diyen alır; ofis isterse doğrudan birine atar. Mesai dışında arıza o haftanın nöbetçisine düşer; nöbetçi yoksa yetkililere SMS gider.
- **Mahsur kalma:** tüm teknisyenlere yüksek öncelikli uygulama içi bildirim. **Personele SMS yalnızca mesai dışında** gider (nöbetçi + ayarlarda seçilen yetkililer); mesai içinde SMS gönderilmez (09.12.2026). 5 dakika içinde üstlenilmezse uyarı tekrarlanır; **tekrarlar yalnız uygulama bildirimidir, SMS bir kez gider** (18.12.2026 Cenk; mesai içinde teknisyenlere, mesai dışında nöbetçi ve yetkililere). Üstlenilince bina yöneticisine "ekip yolda" SMS'i gider. **Nöbetçiye kendiliğinden atama "üstlenme" sayılmaz** (24.12.2026 denetim; ayrıntı: "Mahsur kalmada yanıt vermeyen teknisyen").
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
> Liftdesk stok ekranları ve stok Excel'i henüz gelmediği için varsayımlarla yazıldı; proje sahibi 16.12.2026'da onayladı. Ekranlar/Excel gelince gerekirse güncellenir.
- **Malzeme kartı:** kod (firma içinde tekil; boş bırakılırsa sistem `MZ-0001` verir), ad, kategori (serbest; 20.12.2026'dan beri büyük-küçük harf ve fazla boşluk farkı var olan kategorinin ilk yazımına bağlanır, "KAPI " yazılınca "Kapı" olur; Excel'den aktarımda da aynı; süzgeç listesinde eski yazım farkları tek seçenek görünür), birim (adet, metre, kg, litre, takım, paket), marka/model, barkod (isteğe bağlı), kritik stok seviyesi, not. Fiyat: alış fiyatı (**iç bilgi**, yalnızca `stock.view_cost` görür), satış fiyatı ve KDV oranı (teklif aşamasında kullanılacak). Malzeme silinmez, arşivlenir.
- **Depolar:** firma kurulurken bir **Merkez Depo** açılır; istenirse başka merkez depolar eklenir. **Araç deposu** bir teknisyene bağlıdır (plaka isteğe bağlı); bir teknisyenin tek aktif araç deposu olur.
- **Hareketler** (silinmez, değiştirilemez, numarası `SH-YYYY-NNNN`): **Giriş** (alım; tedarikçi ve belge no isteğe bağlı), **Çıkış** (gerekçe zorunlu: fire, iade, kayıp vb.), **Transfer** (depodan araca, araçtan depoya, depodan depoya), **Sayım** (sayılan miktar girilir, fark hareket olarak yazılır), **Kullanım** (bakım/arıza formundan otomatik). Hatalı hareket silinmez; **iptal** edilir ve ters hareket yazılır (gerekçeli).
- **Açılış:** Liftdesk stok verisi taşınmaz. Malzeme listesi Excel şablonuyla yüklenebilir (isteğe bağlı merkez depo açılış miktarıyla); miktarlar ilk **sayım** ile girilir.
- **Liftdesk'le karşılaştırma (16.12.2026, sahibin ekran görüntülerinden):** malzeme kartına eklenenler: **muhasebe kodu** (Liftdesk'te "Paraşüt ID"; muhasebe programındaki ürün kodu), **fiş kısa adı** (en fazla 30 karakter; fiş/makbuz ve dar PDF satırlarında kullanılır), **garanti (yıl)**, **"Arıza ve bakım listesinde göster"** işareti (işaretli malzemeler sahadaki parça seçicide önce gelir, listede "Bakım" etiketiyle görünür). Liste sütunları: ad, stok kodu, fiyat, miktar, min., birim, garanti. Sahip stoğu Excel'den yüklemeyecek, malzemeleri program bitince tek tek elle girecek; Excel yükleme ekranı yine de kalır.
- **Saha kullanımı:** bakım ve arıza formunda parça artık listeden seçilir (teknisyenin araç stoğundakiler önce, sonra tüm katalog); seçilen parça **o teknisyenin araç deposundan** düşer, aracı yoksa merkez depodan. Listede olmayan parça yine elle yazılabilir (stoktan düşmez, ofise "kayıtsız parça" olarak görünür).
- **Eksi stok:** firma ayarıyla açılıp kapanır (varsayılan kapalı). Kapalıyken ofisteki çıkış/transfer stoğu eksiye düşüremez. **Saha formu stok yüzünden asla reddedilmez** (form çekimsiz telefonda bekliyor olabilir): kullanım yine yazılır, stok eksiye düşerse ofise uyarı gider ve stok ekranında işaretlenir.
- **Kritik stok:** bakiyesi kritik seviyenin altına düşen malzeme listede işaretlenir ve filtrelenir. **19.12.2026 Cenk kararı:** kritik seviye yalnız depolardaki (merkez depo türündeki) stokla karşılaştırılır; araçlardaki malzeme sayılmaz (araçları "araçta bulunması gerekenler" listesi izler). Merkezden araca transfer depodaki stoğu azalttığı için sınırın altına indirirse kritik stok bildirimi açar. Kritik listede "Depolarda" sütunu ve araçlarla toplam ayrıca yazılır; eksik miktar = kritik seviye − depolardaki stok. Malzeme kartında kritik seviyenin altında depolardaki miktar gösterilir. Ana sayfa ve rapordaki kritik sayısı da aynı kurala uyar.
- **Kim ne görür:** ofis tüm depoları görür, hareket ve sayım yapar; alış fiyatı ve stok değeri yalnızca yetkiliye görünür. Teknisyen yalnızca **kendi aracının stoğunu** görür (salt okunur).

### Aşama 7 kararları (16.12.2026, proje sahibiyle) — teklif motoru ve sözleşmeler
> Proje sahibi 16.12.2026'da önerilen 8 maddeyi onayladı. Liftdesk teklif ekranları ve örnek teklif PDF'leri henüz gelmedi; gelince ayrıntılar güncellenebilir.
- **Tek teklif motoru:** tipler Bakım, Revizyon, Tamirat, Montaj, Yedek parça. Hepsi aynı ekran ve aynı kalem yapısıyla hazırlanır; tipe göre ek bölümler açılır (bakım: asansör başına aylık ücret; revizyon: müşteriye ait işler listesi).
- **Numara** `TKL-YYYY-NNNN`, tüm tipler tek sırada; sunucu verir, değiştirilemez. Gönderilmiş teklif düzenlenemez; değişiklik gerekiyorsa **yeni revizyon** açılır (`TKL-2026-0012 / Rev.1`), eskisi "Yerine yenisi geldi" olur ve görünür kalır.
- **Durumlar:** Hazırlanıyor → Gönderildi → Onaylandı / Reddedildi / **Süresi doldu** → İşe dönüştü. Ayrıca İptal (gerekçeli). "Süresi doldu" geçerlilik tarihi geçince kendiliğinden konur; ofis süreyi uzatıp yeniden gönderebilir.
- **Geçerlilik** varsayılanı **30 gün**, teklif başına değişir; firma ayarından değişir. Cevapsız teklif için gönderimden **7 gün** sonra hazırlayana ve ofise hatırlatma.
- **Kalemler:** malzeme kartından seçilir (satış fiyatı ve KDV oranı karttan gelir, teklifte değiştirilebilir) veya serbest yazılır (işçilik, hizmet). Kalemde miktar, birim, birim fiyat, indirim (yüzde veya tutar), KDV oranı. Teklif altında genel indirim.
- **Para ve vergi:** para birimi TL. Fiyatlar **KDV hariç** girilir, varsayılan KDV **%20** (kalemde değişir). **Tevkifat** teklif bazında seçilir (yok / 2/10 / 5/10 / 7/10 / 9/10); varsayılan **carinin kartındaki varsayılan tevkifat** (kartta yoksa "yok"), elle açılan teklifte de arızadan, yenilemeden, denetimden ve iş emrinden açılan teklifte de böyle gelir, kullanıcı değiştirebilir (19.12.2026 Ar-Ge düzeltmesi); carinin "KDV ekle" ayarı kapalıysa teklif KDV'siz hazırlanır. Tutarlar kalem bazında hesaplanır ve 2 haneye yuvarlanır; toplamlar sunucuda hesaplanır.
  - **Yalnız TL (24.12.2026 denetim, backend-para-22):** teklif, teklif kalemi, tahsilat ve sözleşme fiyatında para birimi veritabanında TL olarak sabitlendi (başka değer reddedilir); döviz ihtiyacı doğarsa kur ve rapor ayrımıyla birlikte ayrı bir iş olarak planlanır. Cari ayarlarındaki kullanılmayan "otomatik aylık hatırlatma" alanı kaldırıldı (hiçbir ekranda yoktu, hiçbir iş kullanmıyordu).
- **İç maliyet ve kâr:** her kalemde maliyet (malzemede alış fiyatından gelir) ve işçilik maliyeti girilebilir; kâr tutarı ve oranı hesaplanır. Bu alanlar yalnızca maliyet yetkisi olana görünür; **PDF'e, portala ve SMS'e asla girmez.**
- **Onay yolları:** (1) bina yöneticisi portaldan Onayla / Reddet (red gerekçesi isteğe bağlı); onaylayanın adı, zamanı ve cihaz bilgisi kaydedilir. (2) Ofis "müşteri onayladı / reddetti" diye elle işaretler; nasıl onaylandığı (telefon, yazılı, e-posta, yüz yüze) seçilir, isteğe bağlı imzalı belge fotoğrafı eklenir. Kim, ne zaman işaretledi işlem geçmişine yazılır. Cari düzeyindeki yönetici carinin tüm binalarının tekliflerini görür. Görevli ve sakin teklif görmez.
- **Gönderim:** teklif PDF'i indirilir veya telefonun paylaş menüsüyle gönderilir. "Gönderildi" işaretlenince bina yöneticisine (carinin SMS ayarı açıksa) portal bağlantılı SMS gider. Sistemden e-posta Aşama 11'de.
- **Aday müşteri:** cari kaydında **"Aday"** durumu. Aday cari ad + telefonla açılabilir (vergi bilgisi sonra), bina ve asansör bilgisi kabaca girilebilir. Aday cariler bakım listesine, borca, portala ve QR etiketine girmez. Teklif onaylanınca ofis eksik bilgileri tamamlayıp "Müşteriye dönüştür" der; mükerrer kayıt uyarısı burada da çalışır. **Asansör kaydı olmayan adaya bakım teklifi (19.12.2026 Ar-Ge düzeltmesi):** kalemler serbest yazılır (ör. "A Blok asansörü, 8 durak", birim ay) ve teklif gönderilebilir; etkin (aday olmayan) caride bakım teklifi en az bir asansör kalemi olmadan gönderilemez ve "Gönder" düğmesi baştan kapalı durup nedenini yazar. Onaylanan asansörsüz teklifin sayfasında ofise "önce müşteriye dönüştürün, asansör kayıtlarını açın" hatırlatması çıkar; sözleşmeye dönüştürürken asansöre bağlı olmayan her kalem carinin asansör kaydıyla eşleştirilir (eşleştirilmeyen kalem sözleşmeye girmez).
- **Onaydan sonra:** onaylanan **bakım teklifi** tek tıkla sözleşmeye dönüşür (asansörler ve aylık ücretler tekliften gelir). **Revizyon/montaj** teklifi onayla birlikte kendiliğinden "Planlanacak" iş emri (Aktif şantiye) açar (24.12.2026); aday cari, binasız teklif gibi nedenlerle açılamazsa "İş emri bekliyor" listesine düşer ve oradan açılır. Arızaya bağlı olmayan onaylı **tamirat/parça** teklifi Aktif şantiyeler ekranının "Tamirat / Parça" sekmesinde de görünür. **Tamirat/yedek parça** teklifi onaylanınca ilgili arızaya/asansöre bağlı "yapılacak iş" olarak görünür; cariye borç yazılması Aşama 10'da. **Sıradaki adım (19.12.2026 Ar-Ge düzeltmesi):** arızaya bağlı olmayan onaylı tamirat/parça teklifinin sayfasında "İşi teknisyene ver" düğmesi vardır: yeni kavram açılmaz, mevcut arıza akışı kullanılır. Teklife bağlı bir arıza kaydı açılır (asansör tekliften gelir, birden fazla/hiç yoksa carinin asansörü seçilir), seçilen teknisyene verilir (boşsa havuz / mesai dışında nöbetçi); arıza açıklamasında teklif numarası, konu ve kalem adları/miktarları yazar, **fiyat yazmaz**. Arıza kapatılınca teklif "iş yapıldı" olur ve borç yazılır (mevcut kural). Arıza açma izni (`fault.open`) gerekir, teknisyen seçmek için `fault.assign`. Aday caride önce müşteriye dönüştürme istenir. **İşe dönüşmemiş onaylı teklifler** (bakımda sözleşme, revizyon/montajda iş emri, tamirat/parçada arıza kaydı açılmamış) ana sayfadaki "dikkat isteyenler" listesinde ve Onaylar sayfasında sayıyla görünür; teklif listesinde "İşe dönüşmeyen" görünümü vardır. **Yedek parça satışı (19.12.2026 Cenk kararı):** satış yedek parça teklifiyle yapılır; stok çıkışındaki "Müşteriye satış" gerekçesi kaldırıldı. İki yol vardır: (1) teknisyen arızadan parça talebi açar → ofis teklife dönüştürüp fiyatlar ve müşteriye gönderir → müşteri onaylayınca teknisyene "değişimi yapabilirsiniz", ofise "teklif yanıtlandı" bildirimi gider → borç arıza kapatılınca (parça takılınca) yazılır; (2) ofis sıfırdan yedek parça teklifi hazırlar → müşteriye gönderir → onaylanınca ofise bildirim gelir ve teklif "Onaylanan işler"de görünür. Arızaya bağlı olmayan onaylı yedek parça teklifinde: "Sipariş verildi" işareti (tarihiyle listede rozet; teslime kadar geri alınabilir) ve son adım "Teslim edildi / takıldı". Son adımın penceresinde "Parça nereden geldi?" sorulur: **depodan** seçilirse çıkış yapılacak depo (varsayılan merkez) seçilir, her malzemenin depodaki miktarı gösterilir ve malzeme kartına bağlı kalemler o depodan tek çıkış hareketiyle düşer (hareket teklife bağlı; eksi stoğa izin yoksa yetmeyen stokta hiçbir şey yazılmaz); **doğrudan tedarikçiden** seçilirse stoğa dokunulmaz (siparişi verilmiş teklifte varsayılan budur). İki durumda da teklif toplamı borç tarihiyle cariye borç yazılır (vergiler teklifteki oranlarla; tevkifat cariden; iki hane kuruş; vade borç tarihinden) ve teklif "İşe dönüştü" olup onaylananlardan kalkar; teklif silinmez, listede "Tümü" altında açılır. Stok çıkışı (`stock.move`) ve borç yazma (`account.manage`) izni gerekir; "Sipariş verildi" için `quote.create`. Malzemeli parça teklifi Hesap > Faturalanacaklar'dan yalnız borç yazılarak kapatılamaz; oradaki "Teslim et" teklif penceresini açar. Parçayı teknisyen takacaksa "İşi teknisyene ver" kullanılır; arıza kapanınca borç yazılır. **Borç ters kaydedilip yeniden teslim (24.12.2026 denetim, backend-para-08):** teslim edilmiş parça teklifinin borcu ters kaydedilince teklif "Onaylandı"ya döner ve yeniden teslim edilebilir. Önceki depo çıkışı duruyorsa stok ikinci kez düşmez, yalnız borç yeniden yazılır (teklif penceresinden ya da Hesap > "İş yapıldı"dan); depo çıkışı da geri alınmışsa yeni çıkış yazılır.
- **Arızadan teklif:** arıza kaydından "Parça teklifi hazırla" ile asansör, cari ve kullanılan/gereken parçalar dolu bir taslak açılır (5.2: ücretli parça önce teklif). **Teknisyen teklif hazırlamaz, fiyat görmez;** sahadan yalnızca "teklif gerekiyor" notu ve fotoğraf gönderir, ofise taslak olarak düşer.
- **Sözleşme kaydı:** cari, sözleşme numarası `SZL-YYYY-NNNN`, başlangıç, bitiş, süre (varsayılan **1 yıl**), **kendiliğinden uzama** (varsayılan açık), ödeme şekli notu, şartlar metni; altında asansör satırları ve her asansörün **aylık bakım ücreti**. Bir asansörün aynı anda tek aktif sözleşmesi olur.
- **Fiyat geçmişi:** ücret değişikliği eski fiyatın üzerine yazılmaz; "şu tarihten itibaren geçerli" yeni fiyat satırı eklenir. Bakım tamamlandığında **o tarihte geçerli** ücret bakım kaydına yazılır (bugüne kadar Liftdesk değeri kullanılıyordu).
- **Sözleşme durumları:** Taslak → Aktif → Süresi doldu (uzamayan) / Feshedildi. Kendiliğinden uzayan sözleşme bitişte aynı fiyatla 1 yıl uzar ve işlem geçmişine yazılır. Fesihte (tarih + gerekçe) ofise o asansörleri **arşive alma önerisi** gösterilir; otomatik arşivlenmez.
- **Süresi biten sözleşmede** aylık bakım açılmaya **devam eder**; ofis listesinde "sözleşmesiz/süresi bitmiş" işareti görünür.
- **Yenileme:** bitişe **30 gün** kala ofise uyarı ve "bitişi yaklaşanlar" listesi. Listeden tek tıkla yenileme teklifi: mevcut asansörler ve ücretler gelir, **artış yüzdesi** yazılır (toplu seçimle birden fazla sözleşmeye aynı yüzde uygulanabilir). Onaylanınca yeni fiyat yeni dönem başından geçerli olur. **Yeni dönem başı (24.12.2026 denetim düzeltmesi, backend-para-03):** olağan durumda bitişin ertesi günüdür (31.12.2026'da biten sözleşmede 01.01.2027; süresi dolmuş sözleşmede de aynı). Sözleşme **kendiliğinden uzadıktan sonra** (ör. 2 Ocak 2027'de) açılan yenileme teklifinde ise yeni fiyat bir yıl sonraya değil, **içinde bulunulan (yeni uzamış) dönemin başına** (01.01.2027) tarihlenir; bitiş tarihi değişmez. Bu kural yalnız uzayan dönemin ilk yarısında ve o dönem için henüz ücret belirlenmemişse (yenileme teklifi işlenmemiş, o dönemde "Ücret değişikliği" girilmemiş) geçerlidir; dönemin ikinci yarısında açılan teklif yine bir sonraki dönem başına tarihlenir. Geçerlilik tarihinden önce tamamlanıp borcu yazılmış bakımlar kendiliğinden yeniden fiyatlanmaz.
- **Toplu ücret güncelle (24.12.2026 denetim, backend-para-04):** Sözleşmeler listesinde seçilen sözleşmelere müşteri onayı (teklif) beklenmeden aynı **yüzde** ve **geçerlilik tarihi** ile ücret artışı uygulanır; tek tek "Ücret değişikliği" girmenin toplu halidir, aynı izinle (`contract.manage`) yapılır. Önce **önizleme** gösterilir (her asansörün eski ve yeni ücreti, sözleşme ve genel aylık toplam), onayla hepsi tek işlemde yazılır; yeni ücret eski fiyatı silmez, "şu tarihten itibaren" satırı olarak eklenir ve her sözleşmenin işlem geçmişine yazılır. Yeni ücret, geçerlilik tarihinde yürürlükte olan ücretin yüzde artırılmışıdır (kuruşa yuvarlanır). Atlananlar nedeniyle listelenir: taslak olmayan kapalı (süresi dolmuş/feshedilmiş) sözleşme, o tarihte zaten ücret satırı olan sözleşme, kendiliğinden uzamayan sözleşmenin bitişinden sonraki tarih. Geçerlilik tarihinden sonra **eski fiyattan yazılmış bakımlar** önizlemede ve sonuçta liste halinde gösterilir (bakım no, asansör, yazılan ve olması gereken ücret); bunlar kendiliğinden yeniden fiyatlanmaz, ofis farkı elle borç yazar.
- **Liftdesk aktarımı:** aktarımda saklanan bakım ücreti ve sözleşme tarihleriyle her aktif asansör için sözleşme **otomatik açılır**, "Liftdesk'ten aktarıldı" işaretlenir. Aynı carinin aynı başlangıç/bitiş tarihli asansörleri tek sözleşmede toplanır. Bitiş tarihi yoksa 1 yıl varsayılır; ücreti olmayanlar "ücreti eksik" listesinde gösterilir. Tekrar çalıştırmak mükerrer sözleşme açmaz. **Ön izleme ve onay (19.12.2026 Ar-Ge düzeltmesi, hata avı H3):** toplu ve geri alınamaz olduğu için önce ön izleme gösterilir (kaç sözleşme, hangi cariler, kaç asansör, aylık tutarlar, ücreti eksikler, atlananlar), kayıt "Onayla" ile açılır; ön izlemeden sonra veri değiştiyse onay reddedilir ve yeni ön izleme gösterilir. Yalnız sözleşme yönetimi + toplu sözleşme üretme izni (`contract.manage` + `contract.import`) olan kişi çalıştırabilir; hazır rollerde yetkili ve ofis (idari personel) açık gelir, firma sahibi Roller ekranından istediği role verip alabilir (19.12.2026 Cenk). Teknisyen çalıştıramaz.
- **Revizyon madde listesi (EN 81-20):** sahipte hazır liste yok; bu aşamada revizyon teklifi serbest kalemlerle hazırlanır. Renkli (mavi/sarı/kırmızı) madde listesi Aşama 8'de.
- **PDF:** firma logosu ve bilgileri, müşteri, bina/asansörler, kalemler, KDV ve tevkifat dökümü, genel toplam, geçerlilik tarihi, şartlar metni (firma ayarında tipe göre şablon), imza/kaşe alanı. İç maliyet ve kâr yok.
- **Raporlar:** cevap bekleyen teklifler (gün sayısıyla), duruma ve tipe göre teklif listesi, kabul oranı, bitişi yaklaşan/biten sözleşmeler, asansör başı aylık bakım geliri. Excel çıktısı Aşama 13'te. Bu aşamada raporlar liste ekranlarındaki filtrelerle karşılanır.

## 5. Modüller ve İş Kuralları


### Aşama 8 kararları (16.12.2026, proje sahibiyle) — revizyon ve montaj iş emirleri
> Proje sahibi 16.12.2026'da önerilen 8 maddeyi onayladı. Liftdesk revizyon/montaj ekranları gelmedi; gelince ayrıntılar güncellenebilir.

- **İş emri nereden açılır:** onaylanan **Revizyon** veya **Montaj** teklifi onayla birlikte kendiliğinden iş emri açar (24.12.2026, bkz. "Aktif şantiyeler"); açılamadıysa "İş emri bekliyor" listesindeki tekliften tek tıkla. Teklif "İşe dönüştü" olur, iş emri teklife bağlı kalır. Teklifsiz iş emri yalnızca `workorder.manage` yetkisiyle ve gerekçeyle açılır (ör. garanti kapsamı işi). Aday carinin teklifinden iş emri açılmadan önce "Müşteriye dönüştür" yapılması istenir.
- **Numara:** revizyon `RVZ-YYYY-NNNN`, montaj `MNT-YYYY-NNNN`; ayrı sıralar, sunucu verir, değiştirilemez.
- **Durumlar:** Planlanacak → Planlandı (ekip ve başlangıç tarihi girilince) → Devam ediyor (ilk adım işaretlenince) ↔ Beklemede (sebep zorunlu: **Müşteri bekleniyor / Malzeme bekleniyor / Diğer**) → Tamamlandı (tüm zorunlu adımlar ve montajda son muayene formu bitince, sorumlu işaretler) → Teslim edildi. Ayrıca İptal (gerekçeli, `workorder.manage`). Her durum değişikliği işlem geçmişine yazılır.
- **Adımlar:** revizyon ve montaj için ayrı **adım şablonu** (Firma ayarlarından düzenlenir; değişiklik yeni iş emirlerine uygulanır). Revizyonda teklifte işaretlenen EN 81-20 maddeleri de adım olarak eklenir. Her adım: ad, zorunlu/isteğe bağlı, durum (Yapılacak / Yapıldı / Gerek yok), yapan, zaman, not, en fazla 5 fotoğraf. Adım tek dokunuşla işaretlenir; "Gerek yok" kısa gerekçe ister.
- **Ekip:** bir **sorumlu teknisyen** + yardımcılar. Ekipteki herkes adım işaretler, fotoğraf ve malzeme ekler; "Tamamlandı" ve teslimi yalnızca sorumlu (veya ofis) yapar. Teknisyen yalnızca ekibinde olduğu iş emirlerini görür ve fiyat görmez. Planlanan başlangıç/bitiş tarihi tutulur; takvim görünümü yoktur, liste tarihe göre sıralanır.
- **Saha:** iş emri ekranı telefonda çalışır; çekim yoksa adım işaretleri, fotoğraflar ve malzeme girişleri telefonda bekler, çekim gelince gönderilir (bakım formundaki gibi). Sahaya varış QR + konumla kaydedilir; montajda QR etiketi henüz yoksa konum yeterlidir. Ekranda bina yöneticisinin numarası tek dokunuşla aranır.
- **Malzeme:** iş emrinde **malzeme ihtiyaç listesi** tekliften gelir: teklifteki miktar, merkez depodaki miktar, eksik. Ofis malzemeyi merkez depodan iş emrine **sevk** eder (stok hareketi, kaynak kayıt = iş emri); kısmi sevk yapılabilir. Rezerve/ayırma yapılmaz. Artan malzeme iş bitince depoya **iade** edilir. Küçük sarf malzeme teknisyenin araç deposundan saha kullanımı olarak düşer (Aşama 6 kuralı; saha kaydı stok yüzünden reddedilmez). Teklif dışı kullanılan malzeme "teklif dışı" işaretiyle kaydedilir, maliyete yazılır, cariye kendiliğinden borç yazılmaz.
- **Ek iş:** sahada çıkan teklif dışı ücretli iş için teknisyen "ek iş gerekiyor" notu + fotoğraf gönderir. Ofis bu iş emrine bağlı **ek teklif** hazırlar (aynı teklif motoru). Onaylanan ek teklifin kalemleri iş emrine eklenir; onaylanmayan iş yapılmaz/ücretlendirilmez. İş emri bu sırada devam edebilir.
- **EN 81-20 madde listesi:** firma ayarlarında gruplu madde listesi; her madde: grup, başlık, açıklama, varsayılan renk (**mavi** hafif kusur / **sarı** kusurlu / **kırmızı** güvensiz). İlk liste ekip tarafından EN 81-20 / EN 81-80 başlıklarından hazırlanır (yaklaşık 40 madde), sahip düzenler. Revizyon teklifinde asansör için maddeler işaretlenir, renk teklifte değiştirilebilir, istenirse maddeye fiyat kalemi bağlanır. PDF'te maddeler renkleriyle listelenir. Liste yasal metnin kopyası değildir; madde metinleri firmanın kendi ifadesidir.
- **Müşteriye ait işler:** firma ayarlarında hazır liste (enerji hattı, kuyu dibi su yalıtımı, kuyu aydınlatması, makine dairesi havalandırması/kilidi, inşaat ve kırım işleri vb.). Revizyon/montaj teklifinde seçilir, serbest madde eklenebilir, PDF'e basılır. İş emrinde her madde "Yapıldı / Bekleniyor" işaretlenir; bekleyen varsa iş "Müşteri bekleniyor" durumuna alınabilir ve bina yöneticisine (carinin SMS ayarı açıksa) bekleyen işleri listeleyen SMS gider.
- **Son muayene formu (montaj):** asansör kartına **tahrik tipi** alanı eklenir: Hidrolik / Halatlı – makine daireli / Halatlı – makine dairesiz. Her tip için ayrı form şablonu (ortak maddeler + tipe özel maddeler; ayarlardan düzenlenir). Her madde Uygun / Uygun değil / Yok; ölçüm gereken maddelerde değer alanı (ör. izolasyon direnci, seviyeleme farkı). "Uygun değil" madde varken iş "Tamamlandı" yapılamaz; ya düzeltilip yeniden işaretlenir ya da ofis gerekçeyle onaylar. Onaylanmış kuruluş muayenesi ayrı bir adımdır: tarih, kuruluş adı, sonuç ve belge fotoğrafı girilir. Revizyonda son kontrol isteğe bağlıdır; aynı formlar kullanılabilir.
- **Montajda asansör kaydı:** iş emri açılırken asansör kaydı **"Montajda"** durumunda açılır (teklifteki kaba bilgilerle, sonra tamamlanır); QR kodu o anda verilir. Montajdaki asansör aylık bakım listesine, borca ve sözleşmeye girmez; portalda "Montajda" görünür.
- **Teslim:** "Teslim et" ile **teslim tutanağı** hazırlanır: iş özeti, yapılan adımlar, son muayene sonucu, müşteriye ait işlerin durumu, garanti bitişi, teslim alan kişinin adı. İmza istenir, **zorunlu değildir**; alınamazsa gerekçe yazılır ve bina yöneticisine portal bağlantılı SMS gider; yönetici portaldan "Teslim aldım" diyebilir (kim/ne zaman kaydedilir). "Yönetici bilgilendirildi" işareti bakım/arızadaki gibi zorunludur. Tutanak PDF'inde fiyat, maliyet ve iç not yoktur.
- **Teslimden sonra:** montajda asansör **aktif** olur, garanti bitişi yazılır (varsayılan teslim + 2 yıl, değiştirilebilir) ve ofise **bakım sözleşmesi teklifi taslağı** hazırlanır (asansör ve cari dolu, fiyat boş; kendiliğinden gönderilmez). Revizyonda asansör kartına "son revizyon tarihi" ve iş emri bağlantısı yazılır. Cariye borç yazılması Aşama 10'da (iş emri "borç yazılacak" olarak işaretli kalır).
- **Revizyon sürerken bakım:** aylık bakım normal açılır; ofis gerekirse o ayın bakımını "revizyonda" gerekçesiyle kapatır. Asansör durumu iş emri "Devam ediyor" iken portalda "Revizyonda" görünür.
- **Portal:** bina yöneticisi kendi binalarının iş emirlerinde durum, planlanan tarihler, tamamlanan adım sayısı, kendisinden beklenen işler ve teslim tutanağı PDF'ini görür. Görevli ve sakin yalnızca "Revizyonda / Montajda" durumunu görür. Fiyat, maliyet, malzeme ve iç notlar portalda görünmez.
- **Bildirimler (uygulama içi):** ekibe atama; planlanan başlangıçtan 1 gün önce ekibe hatırlatma; ofise "malzeme eksik", "ek iş gerekiyor", "planlanan bitiş geçti"; onaylı teklif 3 gün iş emrine dönüşmezse ofise hatırlatma. SMS: müşteri bekleniyor ve teslim (carinin SMS ayarı açıksa). E-posta/WhatsApp Aşama 11'de.
- **Yetkiler:** `workorder.read`, `workorder.manage` (açma, planlama, iptal, malzeme sevki), `workorder.perform` (sahada adım/foto/malzeme; kapsam: yalnızca ekibinde olduğu işler), `workorder.deliver` (tamamlama ve teslim), `workorder.view_cost` (malzeme ve işçilik maliyeti, kâr). Ofis şablonu: read/manage/deliver; teknisyen: perform (+ sorumlu olduğu işte deliver); yetkili hepsi. Bina yöneticisi: portal üzerinden salt okuma + "Teslim aldım".
- **Raporlar (liste filtreleriyle):** açık iş emirleri (duruma, tipe, sorumluya göre), planlanan bitişi geçenler, beklemedekiler (sebebe göre), iş emri bazında teklif tutarı ve gerçekleşen malzeme maliyeti (yalnızca maliyet yetkisi), teklif dışı malzeme kullanımı. Excel çıktısı Aşama 13'te.

**Aşama 8 kabul kriterleri**
1. **Verildiğinde** onaylı bir revizyon teklifi "İş emri bekliyor" listesinde, **ofis** "İş emri aç" dediğinde, **o zaman** `RVZ-YYYY-NNNN` numaralı iş emri revizyon adım şablonu + teklifte işaretlenen EN 81-20 maddeleriyle açılır ve teklif "İşe dönüştü" olur.
2. **Verildiğinde** teklif aday cariye ait, **ofis** iş emri açmaya çalıştığında, **o zaman** önce "Müşteriye dönüştür" istenir; dönüştürülmeden iş emri açılmaz.
3. **Verildiğinde** onaylı bir montaj teklifi, **iş emri açıldığında**, **o zaman** "Montajda" durumunda bir asansör kaydı ve QR kodu oluşur; bu asansör o ayın bakım listesine girmez.
4. **Verildiğinde** bir teknisyen iş emrinin ekibinde değil, **iş emrini açmaya çalıştığında**, **o zaman** kayıt bulunamadı yanıtı alır (403/404); ekibe eklenince görür. Teknisyen hiçbir ekranda fiyat, maliyet veya kâr görmez.
5. **Verildiğinde** teknisyen makine dairesinde çekimsiz, **3 adımı işaretleyip fotoğraf eklediğinde**, **o zaman** kayıtlar telefonda bekler; çekim gelince bir kez gönderilir, aynı kayıt tekrar gönderilirse ikinci kez yazılmaz.
6. **Verildiğinde** iş emrinde teklifte 2 adet kapı motoru var, merkez depoda 1 adet, **o zaman** malzeme listesinde "eksik: 1" görünür ve ofise "malzeme eksik" bildirimi gider.
7. **Verildiğinde** ofis 1 adet sevk etti ve iş bitince 0 adet kullanıldı, **iade yapıldığında**, **o zaman** merkez depo bakiyesi eski haline döner; her iki hareket de iş emrine bağlı görünür ve silinmez.
8. **Verildiğinde** teknisyen araç stoğunda olmayan sarf malzemeyi kullandı ve eksi stok kapalı, **form gönderildiğinde**, **o zaman** kayıt reddedilmez; stok eksiye düşer ve ofise uyarı gider (Aşama 6 kuralı).
9. **Verildiğinde** teknisyen "ek iş gerekiyor" gönderdi, **ofis ek teklif hazırladığında**, **o zaman** teklif iş emrine bağlı açılır; onaylanana kadar kalemleri iş emrine eklenmez.
10. **Verildiğinde** müşteriye ait "enerji hattı" maddesi "Bekleniyor", **ofis işi "Müşteri bekleniyor" durumuna aldığında**, **o zaman** carinin SMS ayarı açıksa bina yöneticisine bekleyen işleri listeleyen SMS gider; kapalıysa gitmez.
11. **Verildiğinde** hidrolik bir montajda son muayene formunda "Uygun değil" madde var, **sorumlu "Tamamlandı" demeye çalıştığında**, **o zaman** sistem izin vermez; madde düzeltilir ya da ofis gerekçeyle onaylar (işlem geçmişine yazılır).
12. **Verildiğinde** asansör kartında tahrik tipi "Halatlı – makine dairesiz", **son muayene formu açıldığında**, **o zaman** ortak maddeler + makine dairesiz maddeleri gelir; tahrik tipi boşsa önce seçilmesi istenir.
13. **Verildiğinde** teslim sırasında binada imza verecek kimse yok, **sorumlu "İmza alınamadı" + gerekçe ile teslim ettiğinde**, **o zaman** iş "Teslim edildi" olur, bina yöneticisine portal bağlantılı SMS gider ve yönetici "Teslim aldım" diyebilir.
14. **Verildiğinde** montaj iş emri teslim edildi, **o zaman** asansör aktif olur, garanti bitişi teslim + 2 yıl yazılır, bir sonraki ayın bakım listesine girer ve ofiste fiyatı boş bir bakım teklifi taslağı oluşur (gönderilmez).
15. **Verildiğinde** bina yöneticisi portalda iş emrini açtı, **o zaman** durum, tarihler, tamamlanan adım sayısı, kendisinden beklenen işler ve teslim tutanağını görür; fiyat, maliyet, malzeme ve iç not yanıtta **hiç yer almaz**. Görevli yalnızca "Revizyonda/Montajda" durumunu görür.
16. **Verildiğinde** teslim tutanağı PDF'i üretildi, **o zaman** PDF'te fiyat, maliyet, kâr ve iç not yoktur.
17. **Verildiğinde** iş emri "Teslim edildi", **birisi adım veya malzeme değiştirmeye çalıştığında**, **o zaman** değişiklik reddedilir; düzeltme yalnızca gerekçeli ek kayıtla yapılır.

**Aşama 8 kapsam dışı**
- Cariye borç yazılması, hakediş / kısmi faturalama, avans (Aşama 10).
- Takvim/Gantt görünümü, iş süresi tahmini, personel puantajı ve işçilik saati takibi (Aşama 12).
- Malzeme rezervasyonu ve tedarikçiye satın alma siparişi.
- Taşeron/dış ekip yönetimi.
- Proje çizimi, statik hesap, CE uygunluk beyanı ve tescil dosyası üretimi.
- Onaylanmış kuruluş (A tipi muayene) ile sistem entegrasyonu; yalnızca sonuç ve belge fotoğrafı girilir.
- Yıllık denetim kusurundan otomatik revizyon teklifi (Aşama 9'da ele alınır).
- Müşterinin portaldan iş emrine yorum/fotoğraf eklemesi.
- E-posta/WhatsApp ile gönderim (Aşama 11), Excel çıktısı (Aşama 13).

### 5.1 Bakım
- Her asansöre bakım teknisyeni **elle** atanır (bölgeye göre otomatik atama yok).
- Saha kanıtı: **QR okutma + konum doğrulama + müşteri imzası** zorunlu.
  - İmza alınamazsa "İmza alınamadı" ve zorunlu gerekçe; ayrıca raporlanır.
  - QR atlama, yetkiye bağlı ve gerekçeli.
- Bakım tamamlanınca o asansörün bakım ücreti cariye **otomatik borç** yazılır.
- Başlangıç/bitiş saati kaydedilir; çekim yokken form telefonda taslak olarak saklanır, çekim gelince gönderilir.
- Form PDF'i: portal + e-posta + WhatsApp + uygulama bildirimi (WhatsApp ayardan açılıp kapatılır).
- **Bakım planlama (18.12.2026, kullanıcı denemesi; Cenk onayına sunuldu):**
  - Asansör kartında isteğe bağlı **bakım günü** (her ayın 1-28'i). Ay listesi açılırken o ayın bakımı bu güne planlanır; günü olmayan "Gün verilmemiş" kalır.
  - Bakım listesinde **Plan günü** sütunu; günü geçmiş ve bitmemiş bakım kırmızı **"Gecikti"**. Süzgeçler: Gecikti / Bugün / Bu hafta (bugünden 7 gün) / Gün verilmemiş, sayılarıyla.
  - **Teknisyen yükü** kartı: ayın her teknisyeni için biten/toplam, geciken, bugün, günsüz; "Teknisyeni yok" satırı ayrı. Satıra basınca liste o kişiye süzülür. Telefonda kapalı gelir.
  - Ofis (bakım yönetme yetkisi) bekleyen bakımları seçip toplu **"Gün ver"** (yalnız o ayın günleri) veya **"Teknisyene ver"** yapar. Teknisyen değişikliği yalnız o ay içindir, asansör kartı değişmez; yeni teknisyene bildirim gider. Başlamış/bitmiş bakım değişmez. Her işlem denetim kaydına yazılır. Bakım ayrıntısında da "Planla" düğmesi vardır.
  - Listedeki "Teknisyen" ve teknisyen süzgeci o ayın sorumlusunu gösterir: yapan > devralan > asansör kartındaki teknisyen.
  - Teknisyenin "Bakımlarım" listesi ve ana sayfası planlanan güne göre sıralanır, günü ("Bugün", "Gecikti · 15 Ara") gösterir.
  - Liste süzgeçleri adreste tutulur. "Konum zorunlu / QR zorunlu" anahtarları liste üstünde kalır (08.12 kararı); tıklayınca "Bu ayar tüm firmada geçerli" onayı sorulur (19.12, bkz. "Saha işleyiş düzeltmeleri").

### 5.2 Arıza
- Açabilenler: ofis (tüm asansörler) ve müşteri tarafı kullanıcılar (yalnızca kendi asansörleri).
- Atama: **havuz sistemi** (ilk üstlenen alır) + ofisten elle atama.
- Mesai dışı: **nöbet takvimi**; arızalar nöbetçi teknisyene düşer.
- Alanlar: bildiren, öncelik, açıklama, foto, "içeride mahsur kalan var" işareti.
- **Ofisten "Arızayı gider" (18.12.2026 Cenk):** arıza ayrıntısında (arıza yönetme yetkisi) asansörün son durumu seçilerek arıza kapatılır: **Asansör çalışıyor** (arıza cari kartındaki "İş geçmişi > Arızalar"a düşer), **Servis dışı** (asansör arızalı görünmeye devam eder), **Yedek parça bekleniyor** (asansör "Parça bekleyen asansörler"de görünür). Sebep ve "ne yapıldı" notu zorunlu, gideren teknisyen seçilebilir; kimin kapattığı kayda ve denetime yazılır. Saha formu yoktur: stok düşülmez, müşteriye form gitmez, parça teklifi cariye işlenmez. Ofisten kapatılan arıza teknisyenin performansına ("çözülen arıza" ve diğer arıza göstergeleri, yönetim paneli personel özeti) **yazılmaz**; seçilen gideren teknisyen yalnızca bilgi içindir (19.12.2026 Cenk). Ana sayfada "Parça bekleyen asansörler" kartı yalnız listede asansör varsa görünür; arıza listesi bandında da sayısı vardır.
- **Öncelik (tasarım 34. tur, 18.12.2026 onaylandı):** tek seçim Normal / Acil / İçeride mahsur var. "Acil" yalnızca sırayı değiştirir (ek SMS/bildirim yok); açık arızalar mahsur > acil > açılış sırasıyla listelenir, teknisyen listesinde de. Ofis (atama yetkisi) açık arızada Normal ↔ Acil değiştirebilir, değişiklik denetim kaydına yazılır; mahsur arızanın önceliği değiştirilemez. Arıza listesinde "Acil" sayısı ve süzgeci vardır.
- **Mahsur kalma:** tüm teknisyenlere yüksek öncelikli bildirim + nöbetçi ve yetkililere bir kez SMS (5 dk içinde üstlenilmezse uygulama bildirimi tekrarı) + bina yöneticisine "ekip yolda" bilgisi.
- Asansör durumu (çalışıyor/çalışmıyor/parça bekliyor) açık arıza kayıtlarından otomatik hesaplanır.
- **İptalde asansör durumu (19.12.2026, canlı kontrol bulgusu):** arıza iptal edilirken iki hazır seçenek vardır: **Asansör çalıştı** ve **Hatalı ihbar** (altında isteğe bağlı açıklama; seçenek yoksa en az 3 harfli açıklama zorunlu). Arıza açılırken asansör "Çalışmıyor" yapıldıysa, iptalde asansör arızadan önceki durumuna döner; ancak aynı asansörde başka açık arıza varsa ya da durum arızadan sonra başka bir işlemle (ör. kırmızı etiket "kullanım dışı", ofisten "Servis dışı") değiştiyse dokunulmaz. Değişiklik işlem geçmişine yazılır.
- Süreler ölçülür: bildirim → üstlenme → varış → çözüm; tekrar eden arıza tespiti.
- Ücretli parça gerekiyorsa **önce teklif**, onaydan sonra takılır ve cariye borç yazılır.

### 5.3 Teklifler (tek motor)
- Tipler: bakım, revizyon, tamirat, montaj, yedek parça.
- Akış: Hazırlanıyor → Gönderildi → Onaylandı/Reddedildi/Süresi doldu → İşe dönüştü; ayrıca İptal.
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
- Denetim sonucu ve kusur girişi, kusurdan tek tıkla revizyon teklifi taslağı (Aşama 9 kararlarıyla kapsama alındı).

### 5.7 Malzeme ve Stok
- **Merkez depo + her teknisyenin araç stoku**; depodan araca transfer.
- Bakım/arızada kullanılan parça teknisyenin araç stoğundan düşer.
- Açılış sayımıyla başlanır (Liftdesk stok verisi taşınmaz).
- Eksi stoka izin ayarı.
- **Ekran kolaylıkları (19.12.2026, kullanıcı denemesi):** stok girişinde birim fiyat malzemenin alış fiyatından gelir (maliyet yetkisi olana; değiştirilebilir, kuruştan fazla hane kabul edilmez), her satırda tutar, altta ara toplam + KDV + genel toplam görünür; malzeme seçilince imleç miktar kutusuna geçer. Sayımda arama ve "Sayılmamış / Farkı olan" süzgeçleri vardır; yarıda kalan sayım o cihazda taslak olarak tutulur, sayfa yeniden açılınca geri gelir ("Baştan başla" ile silinir, sayım kaydedilince kendiliğinden silinir). Yeni malzemede "Kaydet ve yenisini ekle": kategori, birim, KDV ve para birimi sonraki malzemede kalır.
- **Stok girişinde alış fiyatı ve malzeme kartı (24.12.2026 denetim, ekran-masaustu-para-08).** Giriş satırındaki "birim alış fiyatı" alanı maliyet yetkisi (`stock.view_cost`) olana görünür ve karttaki fiyatla dolu gelir; yetkisi olmayana alan gösterilmez (iç bilgi). Girilen fiyat karttakinden farklıysa formda **"Değişen alış fiyatlarını malzeme kartına da yaz"** kutucuğu çıkar; **varsayılan işaretsizdir** (eski karar korunur: dolu kart fiyatı değişmez, yalnız boşsa doldurulur). İşaretlenirse kart fiyatı girişteki fiyata çekilir ve işlem geçmişine eski/yeni fiyatla yazılır. Kutucuğun varsayılan işaretli gelmesi Cenk'in kararına bırakıldı.
- **Kritik stok ve sipariş listesi (19.12.2026):** "Kritik altında" görünümünde her malzemenin kritik seviyesi, eksik miktarı (kritik seviye − depolardaki stok), son stok girişinin tedarikçisi ve tarihi görünür; son alış fiyatı yalnız maliyet yetkisi olana. Excel düğmesi bu görünümde "Sipariş listesi" olur (aynı sütunlar). İptal edilmiş giriş "son giriş" sayılmaz. Kritik seviye şimdilik tüm depoların toplamına göredir. Bir hareket (çıkış, sahada kullanım, sayım, iş emri sevki…) malzemeyi kritik seviyenin altına indirdiğinde firma sahibine ve stok yönetimi yetkisi olanlara bir kez uygulama bildirimi gider ("Ofis uyarıları" kategorisi); zaten kritik altındayken yeni düşüş tekrar bildirmez, transfer toplamı değiştirmediği için bildirmez. Bildirime dokununca kritik stok listesi açılır.
- **Malzeme kartında "Satın alma" (19.12.2026, kullanıcı denemesi):** açılır-kapanır bölümde varsayılan tedarikçi, raf yeri ve en az sipariş miktarı. Kritik altı listede tedarikçi olarak varsayılan tedarikçi (yoksa son girişin tedarikçisi) çıkar; sipariş önerisi eksik miktardır, en az sipariş miktarı daha büyükse o önerilir. Sipariş Excel'inde ve malzeme yükleme şablonunda bu üç alan sütun olarak vardır. Stok girişinde tedarikçi kutusu daha önce yazılan tedarikçi adlarını önerir (iptal edilen girişler hariç); tedarikçi boşken eklenen ilk malzemenin varsayılan tedarikçisi kendiliğinden yazılır.
- **Hazır "Depo / Satın alma" rolü (19.12.2026, kullanıcı denemesi):** stok işini yapan kişi için hazır rol: malzeme kartları, stok girişi/çıkışı, transfer, sayım, kritik stok ve sipariş listesi (Excel dahil), alış fiyatlarını görür. Cari, teklif, tahsilat, arıza ve personel ekranlarını görmez. Firma sahibi Roller ekranından değiştirebilir. Yetkisi olmayan kişi "Yeni malzeme", "Malzeme yükle" ve "Stok hareketi" formlarını doldurduktan sonra değil, sayfayı açarken "yetkiniz yok" ekranını görür.
- **Satın alma siparişi (19.12.2026, kullanıcı denemesi; Cenk onayı):** Stok > Satın alma. Sipariş bir tedarikçiye ve bir merkez depoya verilir (araçlar merkezden transferle beslenir); malzeme, miktar, isteğe bağlı beklenen tarih ve not. Numara sunucuda verilir (SAS-2026-0001). Birim alış fiyatı iç bilgidir: yalnız maliyet yetkisi olan yazar ve görür, tedarikçiye giden **sipariş fişi (PDF) fiyat içermez**. Kritik stok listesinde "Sipariş oluştur" kritik altındaki malzemeleri tedarikçiye göre (varsayılan, yoksa son girişin tedarikçisi) ayırır, her tedarikçi için ayrı sipariş açılır. Açık siparişte gelmesi beklenen miktar listede "Siparişte" olarak görünür ve sipariş önerisinden düşülür (aynı eksik ikinci kez önerilmez); sipariş Excel'inde "Siparişte" sütunu vardır. Mal gelince siparişte **"Teslim al"**: stok girişi formu kalan miktarlar, tedarikçi, depo ve fiyatla dolu açılır; irsaliyeye göre düzeltilir, kısmi teslim olabilir. Gelen miktar siparişe bağlı girişlerden hesaplanır; giriş iptal edilirse gelen miktar da geri düşer. Durum: Bekliyor → Kısmen geldi → Geldi. "Siparişi kapat" (gerekçeli) kalan miktarın artık beklenmediğini söyler: bir kısmı geldiyse "Kapatıldı", hiç gelmediyse "İptal edildi"; kapalı siparişe giriş bağlanmaz, kayıt silinmez. Görme stok görme yetkisi, açma/kapatma stok yönetimi, teslim alma stok hareketi yetkisiyle; açma ve kapatma işlem geçmişine yazılır. Beklenen tarihi geçen sipariş "Gecikti" görünür.
  - **Siparişi aşan giriş (24.12.2026 denetim, backend-para-18):** siparişe bağlı girişte bir malzeme, daha önce gelenle birlikte sipariş miktarını **aşıyorsa** ya da **siparişte hiç yoksa** program kaydetmeden önce satır satır gösterip onay ister ("siparişten 45 fazla"); onaylanırsa kaydedilir ve onay işlem geçmişine yazılır. Kısmi ve tam teslim onay istemez; siparişe bağlı olmayan giriş etkilenmez.
- **Çözüm ortakları (24.12.2026, Cenk):** Tedarikçi kartı "Çözüm ortakları" adıyla büyüdü; menüde Genel altında ve Stok > Satın alma sekmesinde. Kartta tür (Tedarikçi / Taşeron / Muayene firması / Diğer; listede türe göre süzülür), ilçe, web sitesi, IBAN (TR + 24 hane, boşluksuz saklanır, 4'erli gösterilir) eklendi. Tek "yetkili kişi" alanı yerine istenildiği kadar kişi: ad soyad, bölüm (Teknik / Satış / Muhasebe / Yönetim / Diğer), telefon, e-posta; her kişide Ara / WhatsApp / E-posta. Eski yetkili kişi adları geçişte kişilere taşındı. Kaldırılan kişi silinmez, arşivlenir. Kartta o firmayla ilgili görevler (görev yöneticisine) ve "Yeni görev" (firma dolu açılır) görünür. Kart (vergi, IBAN) stok görme izniyle; kişi ekleme/düzenleme stok yönetimiyle.
- **Tedarikçi kartı (20.12.2026, kullanıcı denemesi; Cenk onayı):** Stok > Satın alma > Tedarikçiler sekmesi. Kartta firma adı (zorunlu), yetkili kişi, telefon, e-posta, vergi dairesi/no, adres, not. Stok girişi, malzeme kartı ve siparişteki tedarikçi adı serbest yazı olarak kalır; kart bu adla büyük-küçük harf ve boşluk farkı gözetmeden eşleşir, aynı adla ikinci kart açılamaz. Kartta o tedarikçinin siparişleri (durumuyla), son 30 stok girişi ve varsayılan tedarikçisi olduğu malzemeler görünür; "Yeni sipariş" tedarikçi dolu açılır. Girişlerde/siparişlerde/malzemelerde yazılıp kartı olmayan adlar listede ayrıca gösterilir, "Kart aç" ile ad dolu açılır. Kartın adı değişince aynı adı taşıyan malzeme kartları ve siparişler de yeni adı alır; geçmiş stok girişleri değişmez (eski adla yapılan girişler kartta görünmez). Sipariş ayrıntısında kart varsa yetkili, telefon ve e-posta (konu satırı dolu e-posta bağlantısı) görünür. Stok girişi ve siparişteki tedarikçi önerilerinde kart adları önce gelir; arşivdeki kart önerilmez. Görme stok görme yetkisi, ekleme/düzenleme/arşiv stok yönetimi yetkisiyle; işlem geçmişine yazılır. Kayıt silinmez, arşivlenir.
- **Malzeme QR etiketi ve okutma (20.12.2026, kullanıcı denemesi):** Malzeme listesinden (ekrandaki arama/kategoriyle) ya da malzeme kartından A4 raf etiketi basılır (asansör etiketiyle aynı 3×8 yaprak; firma adı, malzeme kodu, ad, raf yeri, birim; raf yerine göre sıralı, en çok 480 etiket; arşivdeki malzeme basılmaz). Etiketi basma stok yönetimi yetkisiyle. QR, panelde `/stock/m/<kod>` adresine gider: telefonun kendi kamerasıyla okutulunca malzeme kartı açılır. Uygulama içinde "Okut" düğmesi (malzeme listesi telefon/tablette; geniş ekranda el barkod okuyucusu zaten arama kutusuna yazar. Stok sayımı, stok hareketi ve satın alma siparişi formunda her ekranda) arka kamerayla QR'ı her telefonda, kutu üstündeki üretici barkodunu destekleyen telefonlarda (Android Chrome) okur; kamera yoksa kod elle yazılır. Arama malzeme kodunda büyük-küçük harf gözetmez, barkodda aynen eşleşir; arşivdeki malzeme de bulunur. Sayımda okutulan malzeme listedeyse miktar kutusuna gidilir, değilse listeye eklenir; harekette zaten eklenmişse o satırın miktarına gidilir. Okutma stok görme yetkisiyle.
- **Depo ve transfer (19.12.2026):** transfer merkez depodan açılınca giren depo boş gelir (yanlış araca gönderme riski); araçtan açılınca giren depo merkezdir. Araç deposu sayfasında "Bu araca gönder" ve "Merkeze iade" düğmeleri vardır. Araç deposu sorumlusu listesinde önce saha personeli gelir. Hareket listesinde malzemeye göre süzgeç vardır; transfer kalem sayısı malzeme başına birdir.
- **Malzeme formu (19.12.2026):** marka, model, barkod, muhasebe kodu, fiş kısa adı ve garanti "Ek bilgiler" bölümünde kapalı gelir (dolu alan varsa ya da hata varsa açık); ad, kod, kategori, birim, kritik seviye, fiyatlar ve not her zaman görünür.
- **Hareket fişi (19.12.2026):** transfer, çıkış ve giriş hareketinin sayfasında PDF fiş alınır ("Sevk fişi" / "Çıkış fişi" / "Giriş fişi"): firma başlığı, fiş no, tarih, depolar ve sorumluları, kalemler (kod, ad, miktar), teslim eden ve teslim alan için ıslak imza alanı. Fiyat ve maliyet fişe hiç girmez. Stok okuma yetkisi gerekir.
- **Araçta bulunması gerekenler (19.12.2026):** her araç deposu için "araçta hep bulunması gereken" malzemeler ve miktarları tutulur (stok yönetimi yetkisi; merkez depoda tutulmaz, orada malzemenin kritik seviyesi kullanılır). Liste stok miktarını değiştirmez. Araç sayfasında her malzeme için "var / gereken" ve eksik miktar görünür; eksik varsa sayfa başında "Eksikleri tamamla (N)" düğmesi merkezden bu araca, eksik miktarlarla dolu transfer formu açar (kaydetmeden önce değiştirilebilir). Liste başka bir araçtan kopyalanabilir. Depolar listesinde aracın eksik sayısı görünür. Teknisyen "Aracımdaki stok" ekranında eksiklerini görür ama listeyi değiştiremez. Liste değişikliği denetim kaydına yazılır. Teknisyen "Eksikleri ofisten iste" ile (isteğe bağlı notla) firma sahibine ve stok yönetimi yetkisi olanlara bildirim gönderir; bildirime dokununca aracın sayfası açılır. Aynı kişi 30 dakikada bir isteyebilir; eksik yoksa istenemez.
- **Malzeme listesi sıralama (19.12.2026):** bilgisayarda Kod, Malzeme ve Toplam stok başlıklarına basınca liste sıralanır (ikinci basış yönü çevirir; Toplam stok önce en çok stoktan başlar). Telefonda "Sırala" seçeneği vardır. Excel'e aktarım ekrandaki sırayla çıkar.
- **Arama:** malzeme aramasında Türkçe ünsüz yumuşaması tanınır ("kontak" → "kontağı", "kilit" → "kilidi").
- **Excel dosyaları (tüm listeler):** dosya adı raporun dilindeki başlıktan gelir (ör. `malzemeler_2026-12-19.xlsx`, `cari-bakiyeleri_…`); başlık satırında süzgeç okları açık gelir.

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


### Aşama 9 kararları (16.12.2026, proje sahibiyle) — yıllık denetim takibi
> Proje sahibi 16.12.2026'da önerilen 6 maddeyi onayladı. Yasal süreler (sarı etiket kusur giderme süresi vb.) firma ayarıdır; sahip yerel kuruluş uygulamasıyla teyit eder. Liftdesk denetim ekranları gelmedi.

- **Denetim kaydı:** her yıllık (periyodik) kontrol asansöre bağlı ayrı bir kayıttır; asansör kartındaki etiket bilgisi artık elle değil **en son onaylanmış denetim kaydından** gelir. Kayıt alanları: denetim tarihi, kuruluş adı (firma ayarlarındaki listeden seçilir; 19.12.2026'dan beri yalnızca açılır listeden, bkz. "Muayene kuruluşu ilçe eşlemesi"), denetçi adı (isteğe bağlı), rapor numarası (isteğe bağlı), **etiket rengi** (Yeşil / Mavi / Sarı / Kırmızı), **etiket geçerlilik bitişi** (varsayılan denetim tarihi + 1 yıl, değiştirilebilir), rapor ve etiket fotoğrafları (en fazla 5; PDF de yüklenebilir), not, denetime eşlik eden teknisyen. Numara `DNT-YYYY-NNNN`, sunucu verir, değiştirilemez.
- **Denetim türü:** Yıllık / Takip (tekrar) denetimi. Takip denetimi önceki sarı/kırmızı kayda bağlanır.
- **Kim girer:** ofis (`inspection.manage`) her asansör için girer. Teknisyen (`inspection.record`) yalnızca bakım teknisyeni olduğu veya randevuya atandığı asansörler için sahadan girer; teknisyen kaydı **"Onay bekliyor"** olarak ofise düşer ve ofis onaylayana kadar asansör kartındaki etiket değişmez. Ofisin girdiği kayıt doğrudan onaylıdır. Onaylı kayıt düzenlenemez; hata **gerekçeli düzeltme** ile giderilir (eski değer işlem geçmişinde kalır).
- **Saha:** teknisyen ekranı telefonda çalışır; makine dairesinde çekim yoksa kayıt ve fotoğraflar telefonda bekler, çekim gelince bir kez gönderilir (bakım formundaki gibi). Zorunlu olan yalnızca renk + tarih + en az bir fotoğraf; kuruluş adı ve kusurlar sonradan ofiste tamamlanabilir (teknisyenin zaman baskısı). İmza istenmez.
- **Randevu:** ofis denetim randevusu girer: tarih, saat aralığı (isteğe bağlı), kuruluş, eşlik edecek teknisyen. Durumlar: **Planlandı → Yapıldı** (denetim kaydı girilince kendiliğinden) / **Ertelendi** (yeni tarih) / **İptal** (gerekçeli). Randevu bina yöneticisine bildirilebilir (SMS, carinin ayarı açıksa; ofis gönderirken seçer). Randevu bir günden fazla geçip kayıt girilmezse ofise "sonuç girilmedi" uyarısı.
- **Etiket durumu (hesaplanan):** her asansör için: **Geçerli** (bitişe 60 günden fazla) / **Yaklaşıyor** (60 gün ve altı) / **Süresi geçti** / **Etiket yok** (hiç kayıt yok veya renk "Yok"). Liste bu duruma ve renge göre süzülür ve sıralanır. Montajdaki asansör takibe girmez; arşivdeki asansör hatırlatma almaz.
  - **24.12.2026 denetim (ekran-masaustu-saha-01):** rengi girilmiş ama geçerlilik tarihi boş olan etiket artık "Etiket yok" sayılmaz; ayrı bir durumdur: **Tarihi girilmemiş**. "Etiket yok" yalnız rengi "Yok" olan asansördür. Liste ve ana sayfa kutusu beş durumu ayrı sayar; tarihi eksik satırda **"Tarih gir"** düğmesi son kayıtta gerekçeli düzeltme yapar (başlangıç kaydında denetim tarihi boş olsa da geçerlilik tarihi girilebilir). Müşteriye görünen yerlerde (portal, karne, aylık özet) ayrım yapılmaz, eskisi gibi kalır.
- **Hatırlatmalar:** etiket bitişine **60, 30 ve 7 gün** kala ve **bitiş günü** ofise uygulama içi bildirim (her asansör ve eşik için bir kez; aynı gün birden çok asansör varsa tek toplu bildirim). **30 gün** kala bina yöneticisine (carinin SMS ayarı açıksa) "etiket süresi yaklaşıyor, randevu için bizi arayın" SMS'i. Süresi geçmiş ve randevusu olmayan asansörler için ofise **haftalık** özet. Gün eşikleri firma ayarından değişir. Randevusu girilmiş asansör için 30/7 gün hatırlatmaları "randevu var" notuyla gider, müşteri SMS'i gitmez.
- **Kusurlar:** denetim kaydına rapordaki kusurlar madde madde girilir: EN 81-20 listesinden seçilir (Aşama 8 listesi; renk listeden gelir, değiştirilebilir) veya serbest yazılır; her kusurda renk (mavi/sarı/kırmızı), not, isteğe bağlı fotoğraf, **sorumlu** (Bizim işimiz / Müşteriye ait) ve durum: **Açık → Teklif verildi → Giderildi** veya **Müşteri yaptırmıyor** (gerekçeli). Müşteriye ait kusur, Aşama 8 müşteriye ait işler listesinden seçilebilir.
- **Kusurdan revizyon teklifi:** denetim kaydından "Revizyon teklifi hazırla" ile seçilen kusurlar dolu bir **taslak revizyon teklifi** açılır: cari, bina, asansör, EN 81-20 maddeleri renkleriyle, müşteriye ait işler. Fiyat boş gelir; maddeye bağlı fiyat kalemi varsa (Aşama 8) o kalem öneri olarak eklenir. Taslak kendiliğinden gönderilmez. Teklif kusurlara bağlı kalır; teklif gönderilince kusur "Teklif verildi", iş emri teslim edilince "Giderildi" olur (ofis elle de işaretleyebilir). Aynı kusurdan ikinci teklif açılırken uyarı verilir.
- **Sarı/kırmızı sonrası takip:** sarı veya kırmızı etiket onaylanınca **kusur giderme son tarihi** yazılır ve asansör "Takip denetimi bekliyor" listesine girer. Süre renge göre ayrıdır (19.12.2026, Ar-Ge mevzuat turu; Periyodik Kontrol Yönetmeliği md. 11): **sarı etikette denetim + 120 gün**, **kırmızı etikette denetim + 60 gün**. İki süre Ayarlar → Denetim'de ayrı ayrı değiştirilir, kayıtta son tarih elle değiştirilebilir. Eski tek "kusur giderme süresi" ayarı sarıya taşınır (eski varsayılan 60 kayıtlıysa sarı 120 olur), kırmızı 60 başlar. Başlangıç kaydında (aktarılan etiket) etiket tarihi biliniyorsa son tarih aynı kuralla yazılır. Son tarihe **15 gün** kala ve geçince ofise uyarı. Takip denetimi girilince liste kapanır. Yasal süreler sahip/kuruluşla teyit edilene kadar ayar olarak tutulur, kodda sabit değildir.
- **Kusurlu etiket görünümü (19.12.2026):** sarı/kırmızı etiket "Geçerli" rozetiyle gösterilmez. Etiket listesinde ve asansör kartında kırmızı etiket kırmızı, sarı etiket sarı rozetle ve kusur giderme son tarihine kalan/geçen günle görünür (ör. "Kırmızı etiket · 12 gün kaldı", "Kırmızı etiket · süresi 3 gün geçti"); etiket geçerliliği bitmişse "Süresi geçti" rozeti ayrıca görünür. Etiket listesinin varsayılan sırası: önce kırmızı, sonra sarı (her biri kusur son tarihine göre), sonra diğerleri etiket bitişine göre. Asansör kartında renk, durum ve kusur giderme son tarihi yazılır.
- **Kırmızı etiket:** onaylanınca ofise "asansörü kullanım dışı işaretle?" sorulur (kendiliğinden yapılmaz); evet denirse asansör durumu "Çalışmıyor" olur ve portalda görünür. Aylık bakım açılmaya devam eder (Aşama 7 kuralındaki gibi), ofis gerekirse "kullanım dışı" gerekçesiyle kapatır. **Bakım borcu kırmızı etikette sessizce yazılmaz (19.12.2026, hata 6; ekip önerisiyle uygulandı, sahip kararı bekleniyor):** yönetmelik kırmızı etiket sürerken bakım ücreti istenmesini yasaklıyor. Bakım tamamlandığında asansörün o günkü etiketi (o güne kadarki en son onaylı denetim kaydı) kırmızıysa borç yazılmaz, bakım **"Kırmızı etiket – onay bekleyen"** listesine (Cari → Borç bekleyenler) düşer ve ofise bir kez bildirim gider. Ofis her bakım için **"Yine de borç yaz"** veya **"Borç yazma"** seçer (isteğe bağlı not; karar işlem geçmişine yazılır, sonradan değişmez). Günlük borç taraması da bu bakımları sessizce yazmaz.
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
6. **Verildiğinde** sarı etiketli kayıt onaylandı, **o zaman** kusur giderme son tarihi denetim + 120 gün (kırmızıda + 60 gün; ikisi ayrı ayar) yazılır, asansör "Takip denetimi bekliyor" listesine girer ve son tarihe 15 gün kala ofise uyarı gider; takip denetimi girilince listeden çıkar.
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

#### Muayene kuruluşu ilçe eşlemesi (19.12.2026, sahip kararı)
- Denetim kaydı, randevu ve saha formunda **muayene kuruluşu** artık yazılmaz, **açılır listeden seçilir** (liste: Ayarlar > Yıllık denetim > Muayene kuruluşları). Eski kayıtlarda yazılmış ve listede olmayan ad kaybolmaz; o kayıtta seçenek olarak görünür. Boş bırakılabilir ("Seçilmedi").
- Ayarlarda **"İlçelere göre muayene kuruluşu"** bölümü: Bursa'nın 17 ilçesi alfabetik sırayla listelenir (Büyükorhan, Gemlik, Gürsu, Harmancık, İnegöl, İznik, Karacabey, Keles, Kestel, Mudanya, Mustafakemalpaşa, Nilüfer, Orhaneli, Orhangazi, Osmangazi, Yenişehir, Yıldırım); her ilçenin yanında kuruluş seçilir, "Kaydet" ile saklanır. Bir ilçenin kuruluşu değişince buradan değiştirilir. Yetki: `settings.manage` veya `inspection.manage` (sunucuda denetlenir).
- Form açıldığında kuruluş alanı boşsa, asansörün **binasının ilçesine** bağlı kuruluş **kendiliğinden seçili** gelir (büyük/küçük harf fark etmez); kullanıcı değiştirebilir. Bu, ofis denetim kaydında, yeni randevuda ve teknisyenin saha formunda geçerlidir; mevcut kaydı düzeltirken uygulanmaz.
- Listeden çıkarılan kuruluşa bağlı ilçeler "Seçilmedi"ye döner (sunucu da temizler).
- Artlift firması için başlangıç eşlemesi (bir kerelik): Nilüfer ve Mudanya → Netaş Belgelendirme, Kestel → RoyalCert Belgelendirme. Diğer ilçeleri sahip ayarlardan girer.

### Aşama 10 kararları (16.12.2026, proje sahibiyle) — cari, tahsilat, online ödeme, BAYT aktarımı
> 8 sorunun 7'si önerildiği gibi onaylandı; 6. soru (açılış bakiyesi) sahibin cevabıyla değişti: bakiyeler BAYT'tan alınan Excel ile toplu "Açılış Fişi" olarak yüklenir. Liftdesk cari/tahsilat ekranları gelmedi; gelince ayrıntılar güncellenebilir.

- **Sistemdeki cari, işletme carisidir; resmi muhasebe BAYT'tadır.** Sistem borcu (hizmet ve satış) ve tahsilatı tutar, bakiyeyi ve ekstreyi gösterir; faturayı BAYT keser. İki defter arasında fark oluşmaması için her borç ve tahsilat satırı "BAYT'a aktarıldı mı" bilgisini taşır; aktarılmamış kayıtlar ayrı listede görünür.
- **Cari hareketi (borç/alacak satırı):** her satır bir cariye bağlıdır; bina ve asansör bilgisi isteğe bağlıdır. Alanlar: tarih, vade (varsayılan işlem tarihi; cari kartında "vade günü" ayarı, varsayılan 0), tür, açıklama, matrah, KDV, tevkifat, toplam, kaynak kayıt, fatura durumu (Faturalanacak / Aktarıldı / Faturalandı / Fatura kesilmeyecek), BAYT fatura numarası. Numara `CH-YYYY-NNNN`, sunucu verir. **Satır silinmez ve değiştirilemez;** hata **ters kayıtla** (gerekçeli) düzeltilir. Bakiye = satırların toplamı.
- **Borç kaynakları ve zamanı:**
  - **Bakım:** bakım tamamlandığı anda, bakım kaydına yazılmış o tarihteki ücretle borç yazılır (Soru 1). Bir bakım için yalnızca bir borç satırı olur (çevrimdışı tekrar gönderimde ikinci kez yazılmaz). Ücreti boş bakım borç yazmaz, ofiste **"ücreti eksik bakımlar"** listesine düşer; ofis ücreti girince borç yazılır. Ofisin "revizyonda / kullanım dışı" gerekçesiyle kapattığı bakım, montajdaki asansör ve aday cari borç yazmaz. Kırmızı etiketli asansörün bakımı ofis "yine de yaz" demedikçe borç yazmaz (bkz. Aşama 9 "Kırmızı etiket").
  - **Tamirat / yedek parça teklifi:** onaylanan teklifin işi yapıldığında (bağlı arıza kapatılınca veya ofis "iş yapıldı" deyince) teklif toplamı borç yazılır. Ofis kısmen yapılan işte tutarı düşürebilir (gerekçeli).
  - **Revizyon / montaj iş emri:** ofis istediği anda **kısmi borç** yazar (avans, ara ödeme; toplamı teklif + onaylı ek teklif toplamını geçemez). Teslimde kalan tutar kendiliğinden "faturalanacak" olur (Soru 8). İş emrindeki "borç yazılacak" işareti (Aşama 8) bu listeye bağlanır. **Kalan tutarı borç yaz (24.12.2026 denetim, backend-para-09):** teslim borcu ters kaydedilirse program onu kendiliğinden yeniden yazmaz (ofis bilerek geri almıştır); iş emri "Borç yazılacak" listesinde kalır ve iş emrinin borç kartındaki **"Kalan tutarı borç yaz"** düğmesiyle (tarih seçilerek, `account.manage`) kalan tutar yeniden yazılır. Ters kaydı yapılmış eski borç sayılmaz; geçerli borç varken ikinci kez yazılamaz.
  - **Elle borç/alacak:** denetim ücreti, nakliye, iskonto, iade gibi kalemler ofis tarafından gerekçeyle yazılır (yetki: `account.manage`). Geçmiş dönemden devreden borç elle borç olarak yazılmaz (ciroya girerdi): pencerede **"Geçmiş dönemden devir (ciroya girmez)"** seçilince kayıt Açılış Fişi penceresine yönlendirilir (tutar KDV dahil bakiye olarak orada yazılır); carinin Açılış Fişi zaten varsa kayıt yapılmaz, düzeltme ters kayıt + yeni fişle (19.12.2026 Cenk).
  - **Açılış Fişi (Soru 6, sahibin kararı):** geçmiş borçlar tek tek girilmez. Sahip BAYT'tan güncel cari bakiyelerini **Excel** olarak alır ve sisteme yükler; sistem her cariye bu tutarı tek bir **"Açılış Fişi"** satırı (borçlu bakiye borç, alacaklı bakiye alacak) olarak yazar. Akış: dosya seç → sütunları eşle (cari kodu, unvan, vergi no, bakiye veya ayrı borç/alacak sütunları; BAYT'ın dosya biçimi bilinmediği için ekran sütun seçtirir ve seçimi hatırlar) → açılış tarihi seç → **önizleme** → onay. Eşleştirme sırası: **cari kodu** (carinin "Cari kodu" alanı BAYT cari koduyla aynı girilmelidir), yoksa vergi no, yoksa unvanın birebir aynısı. Eşleşmeyen satırlar listede kalır, ofis elle bir cari seçer veya satırı atlar; hiçbir satır sessizce atlanmaz. Bir cariye ikinci Açılış Fişi yazılmaz (yeniden yükleme o cariyi "zaten açılışı var" diye gösterir; düzeltme ters kayıt + yeni fişle, gerekçeli). Tutar sıfır olan satır fiş yazmaz. Sonradan eklenen tek bir cari için de aynı fiş cari kartından elle girilebilir. Açılış tarihinden önceki bakımlar borç yazılmaz; Açılış Fişi BAYT'a aktarılmaz (orada zaten var). Açılıştan sonra bakım, arıza, parça, teklif vb. işlemler oluştukça borç anında cariye işlenir. Yükleme `account.manage` yetkisi ister ve işlem geçmişine yazılır.
- **Tarih denetimi (24.12.2026 denetim, backend-para-12):** borç, tahsilat, virman, harcama ve avans ödeme tarihlerinde takvimde olmayan gün (30 Şubat) reddedilir; tarih bugünden en çok **31 gün ileri**, en çok **5 yıl geri** olabilir (yanlış yıl yazımı — 2062, 2206 — kaydedilmez; alanın altında "yılı kontrol edin" uyarısı çıkar). Çek vadesi, sözleşme tarihleri ve Açılış Fişi tarihi bu aralık sınırına girmez (yalnız takvim denetimi).
- **Vergi:** fiyatlar KDV hariç tutulur, KDV oranı varsayılan %20 (Aşama 7 ile aynı). Carinin "KDV ekle" ayarı kapalıysa fiyat KDV dahil sayılır ve KDV içinden ayrılır (Soru 7, öneri A). **Cari kartına "varsayılan tevkifat" alanı eklenir** (yok / 2/10 / 5/10 / 7/10 / 9/10, varsayılan yok); bakım borcunda bu oran uygulanır, teklif kaynaklı borçta teklifteki oran geçerlidir. Elle borç/alacak penceresinde tevkifat carinin varsayılanıyla gelir (değiştirilebilir) ve pencere "net + KDV − tevkifat = toplam" ön izlemesini canlı gösterir. Tutarlar satır bazında 2 haneye yuvarlanır, sunucuda hesaplanır. **Girilen tutar yuvarlanmaz:** kuruştan fazla hane yazılırsa ("10,555", "1.000,005") alan "En fazla 2 kuruş hanesi" hatası verir, sunucu da reddeder (tahsilat, elle borç, açılış, teklif fiyatları; miktar ve oranlar bu kuralın dışında).
- **Tahsilat:** türler Nakit, Havale/EFT, Kredi kartı (POS), Çek, Online ödeme (Soru 3). Alanlar: cari, tarih, tutar, tür, giriş yapılan hesap (kasa/banka/personel kasası; **hesap ödeme türüne uymalı**: nakit → kasa veya kendi personel kasası, havale/EFT ve kart → yalnız banka, çek → kasa/personel kasası veya banka; ekranda yalnız uygun hesaplar listelenir, tek uygun hesap kendiliğinden seçilir, sunucu uyumsuzluğu reddeder), ödeyen kişinin adı, not; havalede dekont fotoğrafı, çekte banka, çek no, vade, keşideci isteğe bağlı/zorunlu (çekte vade ve no zorunlu). Her tahsilata makbuz numarası `MKB-YYYY-NNNN` verilir (sunucu). Tahsilat iptal edilmez, **gerekçeli ters kayıtla** geri alınır; makbuz "iptal" damgasıyla görünür kalır.
- **Eşleştirme:** tahsilat varsayılan olarak carinin en eski açık borcunu kapatır; ofis isterse belirli borçlara elle dağıtır. Fazla ödeme carinin alacağı olarak kalır (avans), sonraki borçla kendiliğinden kapanır.
- **Kasa ve banka hesapları:** 1 merkez kasa kurulumda açılır; bankaları ofis ekler (ad, IBAN isteğe bağlı, BAYT muhasebe kodu). Tahsilat yetkisi olan her teknisyene kendiliğinden bir **personel kasası** açılır. Hesaplar arası virman yapılır (ör. personelden merkez kasaya teslim, kasadan bankaya yatırma). Gider/masraf girişi bu aşamada yok (Aşama 12 harcama).
- **Saha tahsilatı (Soru 4):** teknisyen bakım/arıza ekranından veya cari adından "Tahsilat al" der: tutar, tür (nakit/çek; havale sahada alınmaz), ödeyen adı — **üç alan, bir ekran**. İmza istenmez. Çekim yoksa kayıt telefonda bekler, çekim gelince bir kez gönderilir; makbuz numarası o anda verilir ve müşteriye (carinin SMS ayarı açıksa) makbuz bağlantılı SMS gider. Teknisyen ekranında "kaydedildi, makbuz çekim gelince gönderilecek" yazar. Para teknisyenin personel kasasında görünür; ofis **"teslim aldım"** deyince merkez kasaya geçer. **3 gün** içinde teslim edilmezse teknisyene, ofise ve yetkiliye uyarı (gün ayardan değişir).
- **Teknisyen ne görür:** tahsilat ekranında yalnızca carinin **toplam açık bakiyesini** görür (ne alacağını bilsin diye); borç satırlarını, fiyatları, ekstreyi görmez. Yalnızca kendi personel kasasını ve kendi aldığı tahsilatları görür.
- **Çek takibi:** çek durumları Portföyde → Bankaya verildi → Tahsil edildi / Karşılıksız. Karşılıksız çekte tahsilat ters kaydedilir ve borç geri açılır. Vadesine 3 gün kala ofise hatırlatma. Çekin tedarikçiye cirosu kapsam dışı. **Kasada nakit ve çek ayrımı (24.12.2026 denetim, backend-para-15 — ilk adım):** çekle tahsilat bugün olduğu gibi alındığı gün kasa/personel kasası bakiyesine girer (kural değişmedi); ancak Kasa ekranında bakiyenin altında **"Nakit … · tahsil edilmemiş çek …"** ayrımı gösterilir (portföydeki ve bankaya verilmiş, henüz tahsil edilmemiş çekler). Çeklerin ayrı bir "Çek portföyü" hesabında tutulması ve "kasa eksiye düşmesin" denetiminin çekleri saymaması Cenk'in kararını bekliyor (mevcut kayıtların taşınmasını gerektirir).
- **Online ödeme (Soru 5):** bina yöneticisi portalda bakiyesini görür, "Öde" ile tutarı (bakiyenin tamamı veya kendisinin yazdığı tutar) iyzico'nun güvenli ödeme sayfasında kartla öder (3D Secure). Kart bilgisi sistemimizden geçmez ve saklanmaz. Ödeme sonucu iyzico'dan doğrulanınca tahsilat kendiliğinden yazılır (tür Online, hesap "Online ödeme" banka hesabı), makbuz SMS'i gider. Ödeme yarıda kalır veya reddedilirse borç değişmez. **Geri dönüş gelmezse (24.12.2026 denetim düzeltmesi, backend-para-02):** müşteri kartla ödeyip sayfayı kapatırsa (geri dönüş çağrısı hiç gelmezse) para çekildiği halde tahsilat yazılmıyordu. Artık "bekliyor" durumundaki ödemeler 5 dakikada bir ödeme kuruluşuna sorulur: kuruluş "ödendi" diyorsa (tutar ve işlem kimliği tutuyorsa) tahsilat, geri dönüşle aynı kurallarla **tek kez** yazılır (makbuz ve ofis bildirimi dahil; geri dönüş sonradan gelse de ikinci tahsilat oluşmaz). Ödeme formunun süresi dolana kadar (başlatıldıktan 60 dakika sonra) "henüz ödenmedi / reddedildi" yanıtı girişimi kapatmaz (müşteri hâlâ formda olabilir); süre dolunca son kez sorulur, ödenmemişse girişim "süresi doldu" (kuruluş açıkça red bildirdiyse "başarısız") olarak kapanır, borç değişmez. Kuruluşa ulaşılamazsa girişim beklemede kalır ve sonraki turda yeniden sorulur. Komisyon firmaya aittir, müşteriye yansıtılmaz. Altyapı bu aşamada **deneme modunda** kurulur; canlı anahtar gelince ayardan açılır. Kapalıyken portalda "Öde" düğmesi görünmez, yerine firmanın IBAN bilgisi gösterilir. **Canlıda deneme düzeneği kapalı (24.12.2026 denetim, backend-para-01):** para çekmeyen "deneme" ödeme düzeneği yalnız geliştirme ve testte çalışır; canlı sunucuda hiçbir ayarla seçilemez. iyzico anahtarları sunucuya girilmeden "Online ödeme" anahtarı açılamaz; önceden açık bırakılmış olsa bile kapalı sayılır ve portalda "Öde" görünmez.
  - **Art arda ödeme (24.12.2026 denetim, backend-para-19):** aynı cari için başlatılmış ve henüz sonuçlanmamış online ödeme varken, bekleyen tutar bakiyeden düşülerek sınır hesaplanır; sınırı aşan yeni ödeme başlatılmaz ("sonuçlanmamış ödeme var" yazısı). Yeni ödeme başlatılırken bekleyen girişim önce ödeme şirketine sorulur: ödenmişse tahsilat yazılır, süresi (1 saat) dolmuşsa kapanır. Böylece iki sekmeden ya da geri dönüp yeniden "Öde"ye basarak borçtan fazlası ödenemez. Bedeli: ödeme sayfasını yarıda bırakan yönetici, aynı tutar için en çok 1 saat bekler (kalan tutar kadar kısmi ödeme hemen yapılabilir).
- **Ofis tahsilatında makbuz gönderimi görünür (24.12.2026 denetim, ekran-masaustu-para-01):** ofis tahsilat formunda "Müşteriye makbuz gönder" kutucuğu ve makbuzun gideceği telefon/e-posta kaydetmeden önce yazar. Kutucuk **varsayılan olarak işaretlidir** (eski davranış: her tahsilatta gider); ofis o tahsilat için kapatırsa müşteriye SMS/e-posta gitmez, bu seçim işlem geçmişine yazılır. Saha tahsilatı ve online ödeme değişmedi. Tahsilat geri alınınca müşteriye "makbuz iptal edildi" mesajı gönderilmesi **karar bekliyor** (müşteriye yeni SMS; sahip onayı olmadan açılmaz).
- **"Ödeyen kişi" (24.12.2026 denetim, ekran-masaustu-para-03):** nakit ve çekte zorunludur (makbuzda imza sahibi); **havale ve kartta boş bırakılabilir**. Ofis formunda alan carinin yetkilisi (yoksa tek binanın yöneticisi) adıyla dolu gelir; zorunlu alanlar yıldızla işaretlidir.
- **BAYT aktarımı (Soru 2):** ofis "Faturalanacaklar" ekranında dönem ve carileri seçer (19.12.2026 Ar-Ge düzeltmesi: varsayılan **tüm bekleyenler**, yani faturalanmamış en eski satırdan bugüne; "Geçen ay" kısayolu vardır. Cari kartındaki "N satır faturalanacak" sayısı aynı ölçütle sayılır ve tıklanınca sayfa o carinin satırlarıyla açılır); sistem cari başına toplu fatura satırlarını (bakımlar asansör ve ay bilgisiyle) gösterir. "Aktarım dosyası oluştur" ile **Excel** dosyası üretilir; aktarılan satırlar "Aktarıldı" olur ve aynı satır ikinci kez aktarılmaz (gerekirse aktarım gerekçeyle geri alınır). Tahsilatlar ve yeni/değişen cari kartları da ayrı sayfalarda aynı dosyaya girer. BAYT'ta fatura kesildikten sonra fatura numarası tek tek veya BAYT'tan alınan liste yüklenerek sisteme yazılır, satır "Faturalandı" olur. **Dosya biçimi BAYT dokümanı gelince kesinleşir;** API dokümanı gelirse aynı ekran dosya yerine doğrudan gönderim yapar. Aktarılmış bir satır ters kaydedilirse ofise "BAYT'ta iade/düzeltme faturası gerekir" uyarısı çıkar. **Aktarılmış tahsilat (24.12.2026 denetim, backend-para-13):** muhasebe dosyasına girmiş bir tahsilat ters kaydedilir, silinir ya da çeki karşılıksız çıkarsa aynı uyarı gösterilir ("muhasebede de iptal edilmeli"), aktarım yetkililerine bildirim gider ve tahsilat bir sonraki aktarım dosyasının **"İptal edilen tahsilatlar"** sayfasında (makbuz no, tutar eksi işaretli, iptal tarihi, ilk aktarıldığı dosya, gerekçe) **bir kez** yer alır; dönemde başka satır olmasa da dosya üretilir. O dosya geri alınırsa iptal yeniden bildirilir.
- **Muhasebe kodları:** carinin mevcut "cari kodu" BAYT cari kodu olarak kullanılır (boşsa aktarımda uyarı). Malzemenin muhasebe kodu Aşama 6'da var. Firma ayarlarına hizmet kodları eklenir: bakım, tamirat işçiliği, revizyon, montaj, diğer.
- **Ekstre:** cari kartında hareketler (tarih, açıklama, borç, alacak, kalan bakiye), tarih aralığı süzgeci, PDF ekstre (logo, cari bilgisi, dönem başı bakiye, hareketler, dönem sonu bakiye; iç not ve maliyet yok). PDF indirilir veya telefonun paylaş menüsüyle gönderilir.
- **Hatırlatma SMS'i:** otomatik borç SMS'i **yok**. Ofis bakiye listesinden carileri seçip "Ödeme hatırlatması gönder" der: bakiye tutarı + portal ödeme bağlantısı (carinin SMS ayarı açıksa). Aynı cariye 7 gün içinde ikinci hatırlatma uyarıyla gönderilir. İleride ayardan aylık otomatik hatırlatma açılabilir (varsayılan kapalı).
- **Portal:** bina yöneticisi bakiyeyi, hareketleri, makbuzları ve ekstre PDF'ini görür; online ödeme yapar. Bakiye cari düzeyindedir, bina başına bölünmez: **birden çok binası olan caride de her bina (blok) yöneticisi** carinin bakiyesini, hareketlerini, makbuzlarını, ekstresini ve sözleşmesini görür ve ödeme yapabilir; cari düzeyindeki yönetici de görür (23.12.2026 Cenk: "her binanın yöneticisi kendi carisine ait ekstre ya da diğer detayları görebilir"; önceki "tek bina yöneticisi görmez" kuralı kalktı). Başka carinin bilgisini kimse görmez. Sakin, bina ayarı açıksa (varsayılan açık, §3) yöneticinin gördüğü bakiye, hareketler (fatura numaralı borçlar), makbuzlar ve ekstre PDF'ini aynen görür; online ödeme yapmaz, "Öde" düğmesi ve IBAN bilgisi onlara gösterilmez (19.12.2026 Cenk). Çok binalı caride (site) sakin, kendi binasının ayarı açıksa tüm carinin ekstresini görür (19.12.2026 Cenk);  Görevli ekstreyi hiç görmez. **Her site ayrı cari olarak açılır** (19.12.2026 Cenk): aynı caride birden çok bina = aynı sitenin blokları sayılır; bir sitenin sakini başka sitenin hesabını görmemelidir, bu yüzden aynı firmaya ait iki ayrı site tek cariye girilmez. Fatura numarası görünür, iç not ve maliyet görünmez.
- **Bakiyesi olan cari** arşivlenmez, pasife alınır (§4 kuralı artık bakiyeyle çalışır).
- **Bildirimler (uygulama içi):** personel üzerindeki tahsilat süresi doldu (teknisyen + ofis + yetkili); karşılıksız çek ve çek vadesi (ofis); online ödeme geldi (ofis); ücreti eksik bakım (ofis, günlük toplu); ayın ilk iş günü "geçen ayın faturalanacakları hazır" (ofis). SMS (carinin ayarı açıksa): makbuz, ofisin gönderdiği hatırlatma. E-posta/WhatsApp Aşama 11'de.
- **Yetkiler:** `account.read` (bakiye, ekstre, faturalanacaklar), `account.manage` (elle borç/alacak, açılış bakiyesi, ters kayıt, kısmi borç), `account.export` (BAYT aktarımı, fatura numarası yazma), `payment.read` (tahsilat ve kasa/banka listeleri), `payment.collect` (tahsilat girme; teknisyende kapsam: yalnızca kendi personel kasası ve bakım/arıza kapsamındaki cariler), `payment.manage` (hesaplar, virman, teslim alma, tahsilat ters kaydı, çek durumu), `payment.settings` (online ödeme ayarları ve anahtar; yalnızca yetkili). Portal: `portal.account` (ekstre), `portal.pay` (online ödeme). Ofis şablonu: account.read/manage/export, payment.read/collect/manage; teknisyen: payment.collect; yetkili hepsi; bina yöneticisi: portal.account + portal.pay; sakin: portal.account (bina ayarıyla sınırlı; 19.12.2026); görevli: portal.account yok.
- **Raporlar (liste süzgeçleriyle):** cari bakiye listesi ve **yaşlandırma** (0–30 / 31–60 / 61–90 / 90+ gün), tahsilat listesi (türe, hesaba, personele, döneme göre), personel üzerindeki teslim edilmemiş tahsilatlar (gün sayısıyla), kasa/banka hareketleri ve bakiyeleri, faturalanacaklar ve BAYT'a aktarılmamışlar, aktarım geçmişi, vadesi yaklaşan çekler, ücreti eksik bakımlar. Genel Excel çıktısı Aşama 13'te (BAYT aktarım dosyası bu aşamada).

**Aşama 10 kabul kriterleri**
1. **Verildiğinde** sözleşmeli bir asansörün bakımı 15.01.2027'de tamamlandı ve o tarihte geçerli ücret 1.500 TL, **o zaman** cariye 1.500 TL + KDV borç satırı yazılır, "Faturalanacak" olur; form çekimsiz telefondan ikinci kez gönderilse de ikinci borç oluşmaz.
2. **Verildiğinde** bakımın ücreti boş (sözleşme yok), **bakım tamamlandığında**, **o zaman** borç yazılmaz, bakım "ücreti eksik bakımlar" listesine düşer; ofis ücreti girince tek borç satırı yazılır.
3. **Verildiğinde** BAYT'tan alınan Excel'de 3 cari var (biri cari koduyla, biri vergi numarasıyla eşleşiyor, biri eşleşmiyor) ve açılış tarihi 01.02.2027, **dosya yüklenip önizleme onaylandığında**, **o zaman** eşleşen iki cariye birer "Açılış Fişi" yazılır, eşleşmeyen satır elle eşleştirme için listede kalır; aynı dosya ikinci kez yüklenirse ikinci fiş oluşmaz. Ekstrenin ilk satırı Açılış Fişidir; bu tarihten önce tamamlanmış bakımlar borç yazılmaz ve Açılış Fişi BAYT aktarımına girmez.
4. **Verildiğinde** carinin "KDV ekle" ayarı kapalı ve bakım ücreti 1.200 TL, **o zaman** borç 1.200 TL olarak yazılır, KDV içinden ayrılır (matrah 1.000, KDV 200); carinin varsayılan tevkifatı 7/10 ise tevkifat bu tutar üzerinden hesaplanır.
5. **Verildiğinde** teknisyen makine dairesinde çekimsiz, **2.000 TL nakit tahsilat girdiğinde**, **o zaman** kayıt telefonda bekler; çekim gelince bir kez yazılır, `MKB-YYYY-NNNN` numarası verilir, carinin SMS ayarı açıksa makbuz SMS'i gider ve para teknisyenin personel kasasında görünür.
6. **Verildiğinde** personel kasasındaki tahsilat 3 gündür teslim edilmedi, **günlük tarama çalıştığında**, **o zaman** teknisyene, ofise ve yetkiliye bir kez uyarı gider; ofis "teslim aldım" deyince para merkez kasaya geçer ve uyarı kapanır.
7. **Verildiğinde** teknisyen tahsilat ekranını açtı, **o zaman** yalnızca carinin toplam açık bakiyesini görür; borç satırları, fiyatlar, ekstre ve başka teknisyenin kasası yanıtta **hiç yer almaz**. Başka bir teknisyenin tahsilatını açmaya çalışırsa 404 alır.
8. **Verildiğinde** carinin 3 açık borcu var, **ofis eşleştirme seçmeden tahsilat girdiğinde**, **o zaman** tahsilat en eski borçtan başlayarak kapatır; fazla tutar carinin alacağı olarak kalır.
9. **Verildiğinde** bir tahsilat yanlış girildi, **ofis geri almak istediğinde**, **o zaman** gerekçe istenir, ters kayıt yazılır, makbuz "iptal" görünür; hiçbir kayıt silinmez ve işlem geçmişine yazılır.
10. **Verildiğinde** online ödeme deneme modunda açık, **bina yöneticisi portalda 1.000 TL ödediğinde ve ödeme sağlayıcısı başarılı dediğinde**, **o zaman** sonuç sunucuda sağlayıcıdan doğrulandıktan sonra tek tahsilat yazılır; aynı bildirim ikinci kez gelse de ikinci tahsilat oluşmaz. Ödeme reddedilirse bakiye değişmez.
11. **Verildiğinde** ofis ocak ayı faturalanacaklarını seçti, **"Aktarım dosyası oluştur" dediğinde**, **o zaman** Excel dosyası üretilir, satırlar "Aktarıldı" olur ve sonraki aktarımda tekrar gelmez; cari kodu boş olan cariler için uyarı gösterilir.
12. **Verildiğinde** birden çok binası olan bir cari, **yalnızca tek binanın yöneticisi portalı açtığında**, **o zaman** bakiye ve ekstre görünmez; cari düzeyindeki yönetici görür; bina ayarı açıksa aynı binanın sakini de tüm carinin ekstresini görür. Bina ayarı açıkken sakin ekstreyi, makbuzları ve ekstre PDF'ini görür ama ödeme yapamaz; ayar kapalıyken bakiye ve ekstre alamaz. Görevli hiçbir durumda ekstre alamaz. Portal yanıtında iç not ve maliyet yoktur.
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
- Geçmiş bakımların tek tek borçlandırılması (BAYT Excel'inden Açılış Fişiyle başlanır).
- E-posta/WhatsApp ile gönderim (Aşama 11), genel Excel raporları ve yönetim paneli (Aşama 13).

### Aşama 11 kararları (16.12.2026, proje sahibiyle) — bildirim kanalları
> 8 soru önerildiği gibi onaylandı: e-posta servisi, web push şimdi, WhatsApp sonra (altyapı hazır, kapalı), müşteriye sessiz saat 21:00–08:30, aylık SMS sınırında yalnız uyarı, müşteri mesaj metinleri ayardan düzenlenir, imzalı form e-postayla da gider, mesai içi mahsur arıza 10 dakikada üstlenilmezse yetkililere SMS. Liftdesk bildirim ekranları yok; varsayımla yazıldı.

#### B.0 Bugünkü durum: hangi olay hangi kanaldan gidiyor?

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

#### B.1 Kanallar

- **Zil (uygulama içi):** kalır. Her bildirim önce zile yazılır; diğer kanallar onun üstüne eklenir.
- **Anlık bildirim (push):** personel için tarayıcı üzerinden (soru 2). Telefonda ses/titreşim ile görünür, dokununca ilgili kayıt açılır. Portal kullanıcılarına anlık bildirim bu aşamada yok (mobil uygulamada).
- **SMS (Verimor):** mevcut olaylar korunur; gönderim kaydı, tekrar deneme, sessiz saat ve aylık sınır eklenir.
- **E-posta:** müşteriye form, teslim tutanağı, teklif, makbuz, ekstre ve hatırlatmalar; personele şifre sıfırlama. Gönderen: "Firma adı <bildirim@artlift.com.tr>"; yanıtla denince firmanın ofis e-postasına gider (firma ayarı).
- **WhatsApp:** altyapıda yeri ayrılır, ayarda kapalı durur (soru 3).

#### B.2 Önerilen olay → kanal tablosu (Aşama 11 sonrası)

"Acil" işaretliler sessiz saatte de gider, kişi tarafından kapatılamaz.

| Olay | Personel | Müşteri |
|---|---|---|
| Mahsur kalma | Zil + **push (acil)**; mesai dışında SMS (bugünkü gibi); mesai içinde 10 dk üstlenilmezse yetkililere SMS (soru 8) | Üstlenilince "ekip yolda" SMS'i bina yöneticisine **ve portaldan bildiren kişiye** (acil) |
| Yeni arıza / atama / nöbet arızası | Zil + push; nöbette SMS (bugünkü gibi) | Portaldan bildirene "arızanız alındı, no: …" e-postası (e-postası varsa). **Ofisin panelden açtığı arızada** bina yöneticisine kısa "arızanız alındı" SMS'i (18.12.2026; aşağıdaki istisna) |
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

**İstisna (proje sahibi kararı, 18.12.2026):** ofisin telefonla aldığı ve panelden açtığı her arızada bina yöneticisine kısa bir "arızanız alındı" SMS'i gider (ör. "Artlift: Yıldız Apt. A Blok için arıza kaydınız alındı (AR-…). Ekibimiz en kısa sürede ilgilenecek."). SMS sayısı bu nedenle artar. Koşullar: yalnızca bina kartındaki **yönetici telefonuna** gider (yönetici telefonu yoksa gönderilmez, carinin telefonuna düşmez); portaldan bildirilen arızada gitmez (orada bildirene e-posta gider); mahsur kalma arızasında gitmez (yönetici zaten "ekip yolda" SMS'ini alır, çift SMS olmaz); carinin "SMS gönderilsin" ayarı, sessiz saat ve "uygulamada bildirimi açık olana SMS gönderme" ayarı geçerlidir. Firma bu mesajı Ayarlar > Mesaj metinleri'nden kapatabilir (kapalıyken mesaj geçmişinde "Atlandı: firma bu mesajı kapattı" görünür).

**Arızadan müşteriye elle SMS ve arızanın mesajları (20.12.2026, ofis kullanıcı denemesi):**
- Arıza sayfasında **"Mesajlar"** kartı: bu arıza için giden tüm SMS/e-postalar (müşteriye ve ekibe) gerçek durumuyla: Gönderildi / Ulaştı, sessiz saatteyse "Sessiz saat: sabah 08:30'da gidecek", atlandıysa nedeni ("Carinin SMS ayarı kapalı", "Telefon numarası yok"...). Satıra dokununca mesajın ayrıntısı açılır. Görmek için `message.read`.
- Kartta **"SMS gönder"** (`fault.manage`; hazır rollerde Yetkili ve Ofis): kime (bina yöneticisi, arızayı bildiren, carinin telefonu ya da başka numara; numarası olmayan seçilemez), hazır metin (Arıza alındı, Ekip yolda, Parça bekleniyor, Arıza giderildi, Bizi arayın; seçince kutuya bina adı ve arıza numarasıyla dolar, değiştirilebilir) ya da serbest metin (en çok 300 harf). Başına firma adı eklenir ("Artlift Asansör: ..."); pencerede müşteriye gidecek metin ve SMS sayısı görünür.
- Carinin "SMS gönderilsin" ayarı ve aylık SMS sınırı geçerlidir. Sessiz saatte mesaj sabahı bekler; pencere bunu söyler ve "Beklemeden hemen gönder" seçeneği sunar (yalnız gerçekten gerekiyorsa; bu seçenek sessiz saati ve aylık sınırı beklemez).
- Gönderimden sonra sonuç açıkça yazılır: "SMS gönderiliyor: 0532 ...", "Sessiz saat: sabah 08:30'da gidecek" ya da "Gönderilmedi: neden". Gönderim işlem geçmişine yazılır. Mesaj metni şablon değildir (Mesaj metinleri ekranında çıkmaz).


#### B.3 Alıcı ve tercih kuralları

- **Müşteri SMS'i:** bina kartındaki yönetici telefonu, yoksa carinin telefonu (bugünkü gibi). Carinin "SMS gönderilsin" ayarı kapalıysa gitmez.
- **Müşteri e-postası:** bina kartındaki **yönetici e-postası** (yeni alan), yoksa carinin e-postası. Carinin "E-posta gönderilsin" ayarı kapalıysa gitmez. Aday cariye otomatik e-posta gitmez; ofis teklifi elle e-postalayabilir.
- **Portal kullanıcısı** (yönetici, görevli, sakin) "Bildirim ayarlarım" ekranından kendine giden e-postaları kapatabilir. Carinin ayarı her zaman üst sınırdır.
- **Personel** "Profilim > Bildirimler"den kategori bazında push'u kapatabilir. Acil olanlar (mahsur, nöbet arızası, kendisine atanan arıza) kapatılamaz.
- Mesajın dili: alıcı sistemde kayıtlıysa onun dili, değilse firmanın varsayılan dili.
- Her müşteri e-postasının altında tek tıkla "bu e-postaları almak istemiyorum" bağlantısı vardır; tıklanınca o adres için e-posta kapanır ve cari kartında görünür.

#### B.4 Sessiz saat, acil mesaj ve maliyet

- Sessiz saat (soru 4): varsayılan 21:00–08:30, firma ayarı. Bekletilen mesaj sabah ilk gönderimde gider; gönderim kaydında "sessiz saat nedeniyle bekletildi" yazar.
- Acil mesajlar: mahsur kalma, nöbet arızası, "ekip yolda", şifre kodu, o an alınan tahsilatın makbuzu. Çekimsiz kalıp saatler sonra gönderilen makbuz acil sayılmaz.
- Aylık SMS sınırı (soru 5): firma ayarı (boş = sınır yok). Ayarlar ekranında bu ayın SMS sayısı ve olay türüne göre dağılımı görünür. Uzun mesaj 2 SMS sayılır; sayaç buna göre hesaplar.
- Verimor bakiyesi okunabiliyorsa ekranda gösterilir ve azalınca yetkiliye uyarı gider.

#### B.5 Mesaj metinleri (soru 6)

- Firma ayarları > Mesaj metinleri: olay listesi; her olay için SMS metni, e-posta konusu ve gövdesi (TR ve EN).
- Değişken yerleri kutucuk olarak görünür, silinemez. Bağlantı içeren mesajda bağlantı kutucuğu zorunludur.
- SMS'te canlı karakter sayacı ve "kaç SMS tutar" bilgisi; Türkçe harfler gönderimde düz harfe çevrildiği için önizleme de öyle gösterir.
- "Varsayılana dön" ve "Kendime deneme gönder" düğmeleri. Değişiklik işlem geçmişine yazılır.
- Hiçbir metne fiyat dışı iç bilgi, maliyet veya iç not konamaz; değişken listesinde bunlar zaten yoktur.

#### B.6 Gönderim kaydı ve yeniden deneme

- **Ekran: Ayarlar > Mesaj geçmişi.** Süzgeçler: tarih, kanal, olay, durum, cari. Sütunlar: zaman, kanal, olay, alıcı, ilgili kayıt (tıklanır), durum, deneme sayısı.
- **Durumlar:** Sırada → Gönderildi → Ulaştı / Ulaşmadı; ayrıca **Atlandı** (sebebiyle: carinin SMS ayarı kapalı, numara yok, e-posta yok, kişi kapattı, sınır) ve **Hata**.
- İlgili kaydın ekranında da kısa bilgi görünür: ör. bakım detayında "Yöneticiye SMS: 14:32, ulaştı".
- **Otomatik tekrar:** geçici hatada (bağlantı kesildi, sağlayıcı meşgul) en fazla 4 deneme (1 dk, 5 dk, 30 dk, 2 saat). Kalıcı hatada (numara hatalı) tekrar denenmez. Şifre kodu 5 dakikadan sonra tekrar gönderilmez.
- **Acil mesaj gitmezse** yetkiliye hemen zil + push uyarısı: "Mahsur kalma SMS'i nöbetçiye gidemedi".
- **Elle "Yeniden gönder":** ulaşmayan veya hatalı mesajda, yetkisi olan kişi tek tıkla tekrar gönderir. Aynı mesaj kısa sürede iki kez gönderilmez (uyarı verir).
- Hatalı bulunan e-posta adresi cari kartında "e-posta adresi hatalı" diye işaretlenir.

#### B.7 İzinler (öneri)

- `message.log.read`: mesaj geçmişini görme (ofis + yetkili).
- `message.resend`: elle yeniden gönderme (ofis + yetkili).
- `message.settings`: sessiz saat, SMS sınırı, mesaj metinleri, e-posta gönderen bilgileri, WhatsApp anahtarı (yalnızca yetkili).
- Teknisyen mesaj geçmişini görmez. Portal kullanıcısı yalnızca kendi bildirim ayarlarını görür.

#### B.8 KVKK ve ticari ileti (İYS)

- Bu aşamada gönderilen her şey **bilgilendirme mesajıdır**: verilen hizmetle ilgili (bakım yapıldı, teklif hazır, makbuz, etiket süresi, ödeme hatırlatması). Bunlar için ticari ileti onayı ve İYS kaydı gerekmez. Verimor'a her mesajda "ticari değil" bilgisi açıkça gönderilir.
- Metinlerde satış/kampanya dili kullanılmaz ("indirim", "fırsat" gibi). Etiket hatırlatmasındaki "randevu için bizi arayın" hizmet hatırlatmasıdır; avukat teyidiyle kesinleşir.
- Kampanya, duyuru, toplu tanıtım mesajı **kapsam dışıdır** (onay toplama ve İYS kaydı gerektirir).
- KVKK aydınlatma metnine SMS, e-posta ve anlık bildirim ile iletişim maddesi eklenir; e-posta servisi yurt dışındaysa yurt dışı aktarım maddesi de. Avukat kontrolü bekleyen işe eklenir.
- Anlık bildirimin içeriğinde kişi adı ve telefon olmaz; yalnızca bina/asansör adı ve arıza numarası.

#### Aşama 11 kabul kriterleri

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

#### Aşama 11 kapsam dışı

- WhatsApp ile gerçek gönderim (soru 3 "Sonra" ise; Meta doğrulamasından sonra ayrı iş).
- Portal kullanıcılarına anlık bildirim ve mobil uygulama bildirimleri (Aşama 14).
- Kampanya, duyuru, toplu tanıtım mesajları; İYS'ye onay kaydı.
- SMS ile ikinci adım doğrulama (uygulamayla ikinci adım zaten var; SMS hem pahalı hem daha zayıf).
- Sesli arama ile uyarı (mahsur kalmada otomatik telefon araması); ileride düşünülebilir.
- Ofise günlük/haftalık özet e-postası, yönetim raporları (Aşama 13).
- Müşterinin e-postaya yanıt verip sistemde kayıt açması (gelen e-postanın okunması).
- Birden çok SMS sağlayıcısı arasında otomatik geçiş.
- Otomatik borç SMS'i (Aşama 10 kararıyla yok).

### Aşama 12 kararları (16.12.2026, proje sahibiyle) — personel: izin, mesai, avans, harcama, zimmet, belgeler, performans
> 8 soru önerildiği gibi onaylandı: giriş-çıkış sabah/akşam dokunuşla (konumlu), nöbette arızaya çıkış süresi fazla mesai, teknisyen harcamayı tahsilat parasından ofis onayıyla yapabilir, teknisyen kendi sayılarını + isimsiz firma ortalamasını görür, puan/sıralama yok (sayılar), prim sonra, zimmet teslim/iadede imza zorunlu, personel belgesi bitişine 60/30 gün kala uyarı. Yasal sayılar firma ayarıdır, mali müşavir teyidine bağlıdır. Liftdesk personel ekranı yok; varsayımla yazıldı.

#### B.1 Personel kartı (mevcut kullanıcı kaydına eklenenler)
- **İşe giriş tarihi** (zorunlu, izin hesabı için), **kıdem başlangıcı** (varsayılan işe giriş; aynı işverende önceki çalışma varsa değiştirilir), görev/unvan, çalışma şekli (tam zamanlı / yarı zamanlı), işten çıkış tarihi.
- **Doğum tarihi**: yalnızca yaş kuralı (18 yaş ve altı, 50 yaş ve üstü) için; yalnızca hassas bilgi yetkisi olan görür.
- **Acil durumda aranacak kişi** (ad + telefon, isteğe bağlı): sahada kaza ihtimali için.
- **TC kimlik no, maaş tutarı, banka bilgisi, sağlık bilgisi tutulmaz** (bordro ve özlük dosyası muhasebede; KVKK'da az veri ilkesi).
- **İşten ayrılış kontrol listesi:** personel arşive alınmadan önce ekranda gösterilir: iade edilmemiş zimmet, kalan avans borcu, ödenmemiş harcama, personel kasasında teslim edilmemiş para, araç deposundaki stok (sayım + merkeze transfer önerisi), gelecek nöbet haftaları, kalan izin günü (çıkışta ücreti ödenir, bilgi olarak). Engel değil uyarıdır; arşive alan gerekçe yazar.
- **Ayrılışta işlerin devri (24.12.2026, denetim backend-saha-03):** kontrol listesi ayrıca kişinin üzerindeki **açık arızaları, açık iş emirlerini, sorumlu teknisyeni olduğu asansörleri** gösterir. Pasife alırken (Personel > Ayrılış ve Kullanıcılar ekranı) isteğe bağlı bir **"devralacak kişi"** seçilir (aktif şirket personeli olmalı). Seçilirse: açık arızaları (sahadaki dahil; "Atandı"ya döner, devralan kendi varışını yapar), sorumlusu olduğu iş emirleri, asansör kartlarındaki bakım/arıza teknisyenliği ve bu haftadan itibaren nöbet haftaları ona geçer; kendisine bildirim gider. Seçilmezse: arızalar **havuza döner** (teknisyenlere "yeni arıza" bildirimi), iş emrinin sorumlusu boşalır ("Planlandı" olan "Planlanacak"a döner; tarihleri korunur), asansör kartındaki teknisyen ve nöbet haftaları boşalır; arıza dağıtan ofis personeline ve yetkililere **"sahipsiz kalanlar"** bildirimi gider. Yardımcı olarak yer aldığı açık iş emirlerinin ekibinden çıkarılır. Devir özeti ayrılış kaydıyla, her arıza ve iş emri için de ayrı satırla işlem geçmişine yazılır. Görevler ve müşteri mesajları bu devrin kapsamında değildir (ayrı madde).
- **Nöbet koruması (24.12.2026):** pasif ya da arşivlenmiş kişi nöbetçi sayılmaz; nöbet haftası üzerinde kalmış olsa bile mesai dışı arıza ona atanmaz, "nöbetçi yok" kuralı işler (arıza havuza düşer, yetkililere SMS gider). "Mahsur uyarısı alacak yetkililer" listesindeki pasif kişiler atlanır; listede aktif kimse kalmadıysa uyarı firma yetkililerine gider. Nöbet takviminde böyle bir hafta "pasif personel" uyarısıyla görünür.

#### B.2 Yıllık izin hakkı
- Hak, İş Kanunu md. 53'e göre kıdem başlangıcından itibaren **her yıl dönümünde** kendiliğinden yazılır:
  - 1 yıldan 5 yıla kadar (5 dahil): **14 iş günü**
  - 5 yıldan fazla, 15 yıldan az: **20 iş günü**
  - 15 yıl ve fazlası: **26 iş günü**
  - Hak ediş günü **18 yaşında veya altında, ya da 50 yaşında veya üstünde** olan personel için en az **20 gün**.
  - İlk yıl dolmadan hak yoktur.
- Bu gün sayıları **firma ayarıdır** (sözleşmeyle daha fazlası verilebilir; kişi bazında "ek gün" de girilebilir).
- **İzin günü sayımı:** firmanın mesai takviminde **kapalı günler (hafta sonu) ve resmi tatil/kapalı günler listesi izinden düşülmez**. Cumartesinin sayılıp sayılmayacağı mali müşavirle teyit edilip ayara bağlanır (varsayılan: mesai ayarında kapalıysa sayılmaz). Yarım gün izin vardır.
- **Açılış bakiyesi:** her personelin bugünkü kalan izin günü bir kez elle girilir ("Açılış", tarihli). Sonraki hak edişler kendiliğinden eklenir.
- Kullanılmayan izin sonraki yıla devreder (bakiye birikir); silinmez.
- **Önden izin:** bakiye yetmiyorsa talep yine yapılabilir; onaylayan "bakiye eksiye düşecek" uyarısını görür.
- Bakiye bir hareket listesidir (hak ediş, kullanım, açılış, düzeltme); satır silinmez, hata gerekçeli düzeltmeyle giderilir.

#### B.3 İzin talebi ve onay
- **İzin türleri:** Yıllık ücretli, Mazeret (evlilik, ölüm, babalık vb.; alt tür listesi ayardan), Raporlu (hastalık), Ücretsiz, İdari izin. Yalnızca yıllık izin bakiyeden düşer.
- **Raporlu izinde** yalnızca tarih aralığı girilir; **rapor fotoğrafı ve hastalık bilgisi tutulmaz** (sağlık verisi özel nitelikli kişisel veridir; rapor SGK sisteminde zaten var).
- **Talep:** personel telefondan: tür, başlangıç, bitiş, yarım gün işareti, not. Sistem düşülecek iş gününü ve kalan bakiyeyi anında gösterir. Ofis, personel adına da talep girebilir.
- **Durumlar:** Talep edildi → Onaylandı / Reddedildi; ayrıca **İptal** (personel onaydan önce; onaydan sonra yalnızca onaylayan, gerekçeli). Başlamış izin kısaltılırsa kullanılmayan günler bakiyeye geri döner.
- **Onay:** `leave.approve` yetkisi olan (varsayılan yetkili). Telefondan tek ekranda "Onayla / Reddet"; ret gerekçesi isteğe bağlı. Karar talep edene bildirim olarak gider.
- **Nöbet çakışması:** izin, personelin nöbet haftasıyla çakışıyorsa talepte ve onay ekranında uyarı çıkar. Onaylayan ya **nöbeti başka personele devreder** (nöbet takvimine işlenir, işlem geçmişine yazılır) ya da açıkça **"nöbetsiz kalsın"** der (mevcut kural: nöbetçi yoksa mesai dışı arıza yetkililere gider). Sessizce geçilemez.
- **Aynı anda izin:** aynı günlerde izinli teknisyen sayısı ayardaki sınırı (varsayılan 1) aşıyorsa uyarı (engel değil).
- **İzindeki teknisyen:**
  - Havuz arızası, mahsur kalma bildirimi ve ofis uyarıları ona **gitmez** (tatildeki kişi uyandırılmaz).
  - Ofis arıza atarken listede "izinde" yazar; seçerse uyarı alır.
  - İzin başlamadan 1 gün önce ofise: "Yarın X izinde; bu ay bekleyen N bakımı var". Ofis bu bakımları **o ay için** başka teknisyene toplu devredebilir (asansör kartındaki kalıcı teknisyen değişmez).
- **İzin listesi:** ay seçilerek kim hangi gün izinli, nöbetçi kim; tek liste, telefonda okunur. Ayrı takvim ekranı yok.

#### B.4 Mesai (giriş-çıkış ve fazla mesai)
- **Ofis mesai saati ile çalışma süresi ayrıdır.** Mevcut ayar (hafta içi 09:00–19:00) arızanın havuza mı nöbetçiye mi düşeceğini belirler. Personelin yasal çalışma süresi ayrı ayardır: **haftalık 45 saat**, günlük ara dinlenme (varsayılan 1 saat).
- **Giriş-çıkış (soru 1 "Düğme"):** saha ekranının üstünde **"Günü başlat" / "Günü bitir"**. O andaki konum bir kez alınır (alınamazsa yine kaydedilir, "konumsuz" işaretlenir). Çekim yoksa kayıt telefonda bekler, çekim gelince bir kez gönderilir; telefon saati ile sunucu saati 10 dakikadan fazla farklıysa kayıt işaretlenir.
- **Unutulan çıkış:** gece 23:59'a kadar "Günü bitir" denmemişse sistem o günün son iş kaydının bitişini **önerilen çıkış** olarak yazar ve "tahmini" işaretler; ofis onaylar veya düzeltir. Teknisyene akşam bir kez hatırlatma (mesai bitişi + 2 saat, ayar).
- **Mesai hatırlatmaları (19.12.2026, sahip isteği):** personel "Günü başlat / Günü bitir"i unutmasın diye yalnız iş günlerinde (hafta sonu, kapalı gün ve tatil listesindeki günlerde gitmez) iki bildirim:
  - **Sabah:** mesai başlangıcı + 5 dk (ör. 09:05; ayar 0–120 dk, kapatılabilir) "Günaydın {ad}, mesaini başlatmayı unutma." O gün "Günü başlat" demiş olana ve sabahı onaylı izinli olana (öğleden sonra başlayan yarım gün izin hariç) gitmez. Mesai bitişinden sonra artık gönderilmez.
  - **Akşam:** mesai bitişinde (ör. 19:00; ayar +0–120 dk, kapatılabilir) "İyi akşamlar {ad}, mesaini bitirmeyi unutma." Yalnız günü başlatıp bitirmemiş olana gider. Yukarıdaki geç hatırlatma (bitiş + 2 saat) son uyarı olarak kalır.
  - Kişi başına günde bir kez; dokununca "Profilim" (Günü başlat/bitir düğmesi) açılır. Personel bunları **Profilim > Bildirimler > Mesai hatırlatmaları**'ndan kapatabilir (kapatana zil kaydı da yazılmaz). Tarama 5 dakikada bir çalışır.
- **Ana sayfada "Günü başlat / Günü bitir" hatırlatması (24.12.2026, Cenk):** kart her zaman **Benim işlerim**'de durur; ana sayfada yalnız hatırlatma olarak, karşılama bandının ("İyi günler, …") hemen altında belirgin bir kartla çıkar (aşağıda kaybolmasın).
  - **Sabah:** kişinin mesai başlangıcından **15 dk önce** "Günü başlat" çıkar ve basılana kadar kalır (mesai bitişine kadar). Basınca ana sayfadan kalkar. Kapalı gün, tatil ve sabahı izinli günde çıkmaz.
  - **Akşam:** günü başlatmış kişide mesai bitişinden **15 dk önce** "Günü bitir" çıkar ve basılana kadar kalır (gece yarısını geçse de). Basınca (kısa onayla) kalkar; ertesi sabah yine başlangıçtan 15 dk önce çıkar. Kapalı günde çalışılırsa bitiş saati ilk açık günün bitişidir.
  - Firma sahibinde çıkmaz (puantajı tutulmaz, 19.12.2026 kararı).
- **Personele özel mesai saati (24.12.2026, Cenk):** personel kartı > Genel > **Mesai saatleri**'nden kişiye başlangıç/bitiş girilir (ör. biri 08:00–17:00, biri 09:00–18:00); yalnız personel yönetme izniyle (`staff.manage`) değişir, işlem geçmişine yazılır. Boş = firmanın mesai saati. Hangi günlerin açık olduğu ve tatiller firma ayarından gelir. Ana sayfa hatırlatması, sabah/akşam/"unuttun" bildirimleri bu saate göre çalışır. Arızanın havuza mı nöbetçiye mi düşeceği yine **firmanın** mesai saatine bağlıdır.
- **Düzeltme:** ofis giriş/çıkışı düzeltir; eski değer silinmez, gerekçe ve düzelten kişi işlem geçmişinde kalır. Personel kendi kaydını sonradan değiştiremez, "düzeltme iste" notu yazar.
- **Hafta sonu / tatil çalışması:** kapalı günde "Günü başlat" denirse o gün tamamen fazla çalışma sayılır (resmi tatilde ayrı sütun).
- **Nöbet çağrısı (soru 2 "Evet"):** mesai dışı arızada süre **"Yola çıktım" dokunuşundan arızanın kapanışına** kadardır. Nöbet arızasında arıza ekranına tek dokunuşluk "Yola çıktım" eklenir (o an bina yöneticisine giden "ekip yolda" mesajı da bu dokunuşa bağlanabilir). Dokunulmamışsa varış zamanından ayardaki yol süresi (varsayılan 30 dk) geri sayılır ve "tahmini" işaretlenir. Evde bekleme sayılmaz.
- **Aylık puantaj:** personel başına her gün: giriş, çıkış, ara, çalışılan süre, izin/tatil, nöbet çağrı süresi; ay sonunda toplam normal süre, **haftalık 45 saati aşan fazla çalışma**, tatil çalışması, nöbet çağrı süresi.
  - Uyarılar: günlük 11 saati aşan gün, yıllık 270 saat fazla çalışma sınırına yaklaşma, nöbet haftasında 24 saat kesintisiz dinlenmenin olmadığı hafta.
  - Ay sonunda ofis puantajı **kilitler**; kilitli ay değişmez (düzeltme gerekçeli ek kayıtla). Ekran ve PDF çıktısı mali müşavire verilir (Excel Aşama 13'te).
- **Ücret hesaplanmaz.** Fazla mesai ücreti, nöbet ücreti ve bordro mali müşavirdedir.
- **İş emri işçilik günü (Aşama 8'den devreden):** bir iş emrinde varış kaydı olan her personel için o gün "1 adam-gün" sayılır; iş emri ekranında toplam adam-gün görünür (yalnızca maliyet yetkisi olana; saat ücreti girilmez).

#### B.5 Avans
- **Talep:** personel telefondan tutar, sebep ve önerdiği kesinti şekli (tek seferde / N ayda) yazar. Ofis personel adına da girebilir. Numara `AVN-YYYY-NNNN`.
- **Durumlar:** Talep edildi → Onaylandı / Reddedildi → **Ödendi** (ofis hangi kasa/bankadan ödendiğini seçer; kasadan çıkış hareketi yazılır) → Kapandı (borcu sıfırlanınca).
- **Personel hesabı:** her personelin tek bir hesabı vardır (cari gibi, ama müşteri carisinden ayrı). Avans personeli borçlandırır; maaştan kesinti, iade edilen nakit borcu azaltır; iade edilecek harcamalar firmanın personele borcu olarak yazılır. Bakiye hareketlerin toplamıdır; satır silinmez, ters kayıtla düzeltilir.
- **Maaştan düşme:** sistem bordro yapmaz. Her ay "bu ay maaştan düşülecekler" listesi çıkar (taksit planından). Ofis, maaş ödendikten sonra düşülen tutarı **"maaştan düşüldü"** diye işler; liste kapanır. Mali müşavire verilecek özet aynı ekrandadır.
- Açık avansı olan personele yeni avans verilirken uyarı (engel değil).

#### B.6 Harcama (masraf)
- **Giriş (telefondan, tek ekran):** tutar, tür (Yakıt, Otopark/köprü-otoyol, Malzeme alımı, Yemek, Kargo, Diğer; liste ayardan), **fiş fotoğrafı**, ödeme şekli, isteğe bağlı ilgili iş (arıza / bakım / iş emri) ve not. Fişin fotoğrafı yoksa "fiş yok" + gerekçe. Numara `MSR-YYYY-NNNN`. Çekim yoksa telefonda bekler, bir kez gönderilir.
- **Geri al (24.12.2026 denetim, backend-para-14):** yanlış onaylanan harcama, yanlış ödenen avans, harcama iadesi ve avansın nakit iadesi gerekçeyle **geri alınır**; hiçbir kayıt silinmez, kasa hareketi ve personel hesabı satırı ters kayıtla kapanır, işlem geçmişine yazılır. **Harcama onayını geri al** (harcama sayfası, `expense.approve`; kendi harcaması olamaz): harcama yeniden "onay bekliyor" olur; kendi cebinden kısmı personel alacağından düşer, tahsilat parasından kısmı personel kasasına ve düşüldüğü tahsilatlara geri yazılır. Alacak bu arada personele ödenmiş/mahsup edilmişse önce o ödeme geri alınmalıdır; para düşülen tahsilat ofise teslim edilmişse kendiliğinden geri alınmaz (elle düzeltme). **Avans ödemesini geri al** (personel hesabındaki avans satırından ya da avans kaydından, `advance.manage`): para ödendiği kasaya/bankaya döner, avans yeniden "onaylandı" olur; avansa kesinti, nakit iade ya da mahsup işlenmişse önce onlar geri alınır. **Harcama iadesi** ve **nakit iade** satırları personel hesabından ters kaydedilir: para ilgili kasaya geri girer / kasadan geri çıkar (nakit kasa eksiye düşmez).
- **Harcama listesi toplamı (24.12.2026 denetim, backend-para-17):** Harcamalar sayfasındaki toplam, ekrana gelen satırlardan değil **süzgece uyan tüm kayıtlardan** sunucuda hesaplanır; "Onaylanan" ve "Onay bekleyen" ayrı gösterilir, **reddedilenler toplama girmez** (ayrı satırda yazılır). Liste 200'er kayıt gelir; devamı varsa "N kayıttan ilk M tanesi gösteriliyor" yazısı ve "Daha fazla göster" çıkar.
- **Ödeme şekilleri:**
  - **Kendi cebimden:** onaylanınca firma personele borçlanır; ofis kasadan iade eder veya avans borcundan mahsup eder.
  - **Tahsilat parasından** (soru 3 "Evet"): onaylanınca tutar teknisyenin personel kasasından düşer, teslim edeceği para azalır. Kasadaki paradan fazlası yazılmışsa kayıt **reddedilmez**; aşan kısım "kendi cebimden" sayılır ve ofise uyarı gider.
  - **Firma kartı:** yalnızca kayıt; para hareketi yok.
- **Onay:** `expense.approve` (varsayılan ofis + yetkili). Reddedilen harcama tahsilat parasından düşülmez; teknisyen gerekçeyi görür.
- **İş maliyeti:** iş emrine bağlanan malzeme alımı iş emrinin maliyetine yazılır (yalnızca maliyet yetkisi görür). Alınan malzeme stoğa girecekse ofis aynı ekrandan araç deposuna giriş yapar (isteğe bağlı).
- Harcamaların resmi muhasebe kaydı BAYT'tadır; sistem dönem listesini verir. BAYT'a gider aktarımı bu aşamada yok.

#### B.7 Zimmet
- **Demirbaş kartı:** ad, tür (Alet, Ölçü cihazı, Araç, Telefon/tablet, İş güvenliği malzemesi, Diğer), seri no / IMEI / plaka, alış tarihi, değer (iç bilgi), durum (Depoda / Zimmette / Tamirde / Kayıp / Hurda), not, fotoğraf. Stoktaki sarf malzeme zimmet değildir.
  - **Ölçü cihazında** kalibrasyon bitiş tarihi (izolasyon ölçer, multimetre vb.); bitişe 30 gün kala ofise uyarı.
  - **Araçta** muayene, trafik sigortası ve kasko bitiş tarihleri; 30 gün kala ofise uyarı. Araç, teknisyenin **araç deposuyla** (Aşama 6) plakadan eşlenir.
- **Teslim:** ofis demirbaşı personele verir: tarih, teslim anındaki durum, isteğe bağlı fotoğraf, **personelin imzası** (soru 7 "Evet"; personel kendi telefonundan "Teslim aldım" + imza da atabilir). Numara `ZMT-YYYY-NNNN`, **teslim tutanağı PDF'i** oluşur (değer bilgisi PDF'e girmez).
- **İade:** tarih, iade durumu (Sağlam / Hasarlı / Kayıp), not, fotoğraf, imza; iade tutanağı aynı numaraya eklenir. Hasar ve kayıp ofise bildirilir; bedelin personele yansıtılması ofisin kararıdır (istenirse personel hesabına gerekçeli borç yazılır).
- **Araç el değiştirirse:** sistem araç deposundaki stoğun ne olacağını sorar: yeni sahibine geçsin (önce sayım önerilir) veya merkeze transfer.
- **Teknisyen** "Zimmetlerim" ekranında üzerindeki her şeyi ve tutanakları görür.

#### B.8 Personel belgeleri
- Tür (MYK mesleki yeterlilik, İSG eğitimi, Ehliyet, Yüksekte çalışma eğitimi, Sağlık muayenesi tarihi, Diğer), belge no (isteğe bağlı), veriliş ve bitiş tarihi, fotoğraf.
- Bitişe **60 ve 30 gün** kala ve bitiş günü ofise uyarı (her belge ve eşik için bir kez; günlük tek toplu bildirim). Süresi geçmiş belge personel kartında kırmızı görünür.
- Sağlık muayenesinde **yalnızca tarih** tutulur; sonuç ve içerik tutulmaz.

#### B.9 Performans
- **Puan yok, sayılar var** (soru 5 "Sayı"). Personel kartında "Performans" sekmesi ve yetkili için personel karşılaştırma listesi; dönem seçilir (ay, çeyrek, yıl). Her sayıya dokununca o sayıyı oluşturan kayıtlar listelenir.
- **Mevcut veriden hesaplanan ölçütler:**

| Konu | Ölçüt | Nereden |
|---|---|---|
| Bakım | Tamamlanan bakım sayısı | bakımı yapan + tamamlanma tarihi |
| Bakım | Kendisine atanan bakımların ay içinde tamamlanma oranı | ay başındaki atanmış teknisyen (bu aşamada kayda eklenir, bkz. C) |
| Bakım | Ortalama bakım süresi (ve 10 dakikadan kısa süren bakım sayısı) | başlangıç ve bitiş saatleri |
| Bakım | İmzasız kapatma oranı | imza yok + gerekçe |
| Bakım | QR okutmadan başlatma oranı | başlatma şekli |
| Bakım | Binadan uzak / konumsuz başlatma oranı | konum durumu |
| Bakım | Bakımların ayın son 5 gününe yığılma oranı | tamamlanma tarihleri |
| Bakım | Bakımdan sonraki 7 gün içinde aynı asansörde arıza | bakım + arıza tarihleri |
| Arıza | Çözülen arıza sayısı (havuzdan üstlenme / ofis ataması / nöbet ayrı); yalnız sahada kapatılanlar, ofisten "Arızayı gider" ile kapatılan girmez | atanma şekli |
| Arıza | Havuzdan üstlenme süresi (mesai içi) | açılış → üstlenme |
| Arıza | Varış süresi (mahsur kalma ayrı) | üstlenme → varış |
| Arıza | Sahada çözüm süresi | varış → kapanış |
| Arıza | Tekrar eden arıza: kapattığı arızadan sonraki 7 / 30 gün içinde aynı asansörde yeni arıza ("kullanıcı hatası" sebepliler hariç) | arıza geçmişi |
| Arıza | "Çalışmıyor / parça bekliyor" bırakılan kapanış oranı | asansör durumu |
| Arıza | İmzasız kapatma, QR'sız, binadan uzak oranı | arıza formu |
| Nöbet | Nöbet haftası sayısı, mesai dışı arıza sayısı ve çağrı süresi | nöbet takvimi + arıza |
| İş emri | İşaretlediği adım sayısı, sorumlu olduğu işlerde planlanan bitişi geçme | iş emri kayıtları |
| Tahsilat | Tahsilatı teslim etme süresi, süre aşımı sayısı | personel kasası |
| Stok | Araç deposu sayım farkları, kayıtsız parça kullanımı | stok hareketleri |

- **Hesaplanamayanlar:** müşteri şikâyeti ve memnuniyeti (programda bu kayıt yok), teklif satış başarısı (teknisyen teklif hazırlamaz), parça kalitesi.
- **Bağlam her zaman yanında gösterilir:** sorumlu olduğu asansör sayısı, izinli gün sayısı, nöbet haftası sayısı. Böylece izindeki ya da nöbet yükü fazla olan kişi haksız görünmez.
- **Kim görür:** yetkili hepsini (`performance.read`). Ofis personeli varsayılan olarak görmez (yetki verilebilir). Teknisyen yalnızca **kendi sayılarını ve firma ortalamasını isimsiz** görür (soru 4 "Evet").
- **Otomatik karar yok:** sistem kimseyi "başarısız" diye işaretlemez, uyarı/ceza üretmez; değerlendirmeyi insan yapar (KVKK: yalnızca otomatik analizle kişi aleyhine sonuç çıkarılmamalı).
- **Prim** (soru 6 "Sonra"): bu aşamada yok.

#### B.10 Bildirimler (uygulama içi + anlık bildirim; Aşama 11 kanallarıyla)
- Onaylayana: yeni izin / avans / harcama talebi (harcamalar günde tek toplu bildirim).
- Personele: talebinin kararı, yıllık izin hakkının yazılması, "Günü bitirmeyi unuttun" hatırlatması (akşam bir kez), zimmet teslim imzası bekleniyor.
- Ofise: yarın izne çıkacak personel ve bekleyen işleri, izin onaylandı ama nöbet devri yapılmadı, tahmini çıkış saatleri onay bekliyor, ay sonu puantaj kilitlenmedi, maaştan düşülecek avanslar (ayın son iş günü), kalibrasyon / araç muayene-sigorta / personel belgesi bitişleri.
- Personel bildirimleri SMS'le gitmez (maliyet).
- İzindeki personele iş bildirimi gitmez (B.3).

#### B.11 Ekranlar
- **Saha (teknisyenin telefonu), "Ben" sekmesi:** Günü başlat/bitir, İzin iste + kalan günüm, Harcama gir, Avans iste, Zimmetlerim, Belgelerim, Performansım, Hesabım (avans borcu, iade bekleyen harcama, kasamdaki para). Her biri tek ekran, büyük düğme.
- **Ofis:** "Onay bekleyenler" (izin, avans, harcama, tahmini çıkışlar; telefonda tek liste; satırdan Onayla/Reddet ve toplu onay, bkz. "Ofisin günlük hızı" 19.12.2026), Personel kartı sekmeleri (Genel, İzin, Puantaj, Hesap, Zimmet, Belgeler, Performans), İzin listesi (ay), Aylık puantaj, Demirbaşlar, Harcamalar, Avanslar.

#### B.12 Yetkiler (öneri)
| Yetki | Ne sağlar | Varsayılan |
|---|---|---|
| `staff.read` | Personel kartı (hassas alanlar hariç) | Ofis, yetkili |
| `staff.manage` | Personel kartı, izin açılışı, belgeler, ayrılış | Yetkili |
| `staff.sensitive` | Doğum tarihi, acil durum kişisi | Yetkili |
| `leave.request` | Kendi izin talebi | Herkes |
| `leave.read` / `leave.approve` | Tüm izinler / onay | Ofis: read; yetkili: ikisi |
| `attendance.record` | Kendi giriş-çıkışı | Teknisyen, ofis |
| `attendance.read` / `attendance.manage` | Puantaj / düzeltme, kilit | Ofis: read; yetkili: ikisi |
| `advance.request` / `advance.manage` | Kendi avans talebi / onay, ödeme, kesinti | Herkes / yetkili |
| `expense.submit` / `expense.approve` | Kendi harcaması / onay | Teknisyen / ofis + yetkili |
| `asset.read` / `asset.manage` | Demirbaş ve zimmet | Ofis, yetkili |
| `performance.read_own` / `performance.read` | Kendi sayıları / herkesinki | Teknisyen / yetkili |

Teknisyen başka personelin izin bakiyesini, puantajını, avansını, harcamasını, performansını hiçbir yanıtta almaz. Demirbaş değeri yalnızca `asset.manage` ile döner. Müşteri tarafı bu ekranların hiçbirini görmez.

#### B.13 Raporlar (liste süzgeçleriyle; Excel Aşama 13'te)
İzin bakiyeleri, aylık izin listesi, aylık puantaj özeti (normal / fazla / tatil / nöbet saatleri), avans bakiyeleri ve bu ay düşülecekler, harcamalar (türe, kişiye, döneme, ödeme şekline göre), kimde hangi zimmet, bitişi yaklaşan kalibrasyon / araç / personel belgeleri, performans karşılaştırması.

#### Aşama 12 kabul kriterleri

1. **Verildiğinde** personelin kıdem başlangıcı 01.03.2021 ve doğum tarihi 1990, **01.03.2027'de günlük tarama çalıştığında**, **o zaman** 20 günlük yıllık izin hakkı bir kez yazılır; tarama aynı gün tekrar çalışsa da ikinci kez yazılmaz.
2. **Verildiğinde** personel 52 yaşında ve kıdemi 2 yıl, **hak ediş günü geldiğinde**, **o zaman** 14 değil 20 gün yazılır.
3. **Verildiğinde** işe girişin üzerinden 1 yıl geçmedi, **o zaman** hak yazılmaz; izin talebinde "bakiye eksiye düşecek" uyarısı görünür, talep yine gönderilebilir.
4. **Verildiğinde** teknisyen cuma–salı arası yıllık izin istedi ve arada bir resmi tatil var, **o zaman** hafta sonu ve resmi tatil düşülerek 2 iş günü hesaplanır ve kalan bakiye talep ekranında görünür.
5. **Verildiğinde** izin, teknisyenin nöbet haftasıyla çakışıyor, **yetkili onaylamak istediğinde**, **o zaman** nöbeti başka birine devretmesi veya açıkça "nöbetsiz kalsın" demesi istenir; seçim nöbet takvimine ve işlem geçmişine yazılır.
6. **Verildiğinde** teknisyen bugün onaylı izinde, **mesai içinde mahsur kalma arızası açıldığında**, **o zaman** ona anlık bildirim gitmez; diğer teknisyenlere gider. Ofis arıza atarken adının yanında "izinde" görür.
7. **Verildiğinde** teknisyen makine dairesinde çekimsiz, **"Günü bitir" dediğinde**, **o zaman** kayıt telefonda bekler, çekim gelince bir kez yazılır; telefon saati sunucudan 10 dakikadan fazla farklıysa kayıt işaretli görünür.
8. **Verildiğinde** teknisyen "Günü bitir" demeyi unuttu ve son işi 18:40'ta bitti, **gece taraması çalıştığında**, **o zaman** çıkış 18:40 "tahmini" olarak yazılır ve ofisin onayına düşer.
9. **Verildiğinde** ofis bir giriş saatini düzeltti, **o zaman** gerekçe istenir; eski ve yeni değer işlem geçmişinde kalır. Teknisyen kendi kaydını değiştiremez.
10. **Verildiğinde** gece 02:10'da nöbet arızası, teknisyen 02:25'te "Yola çıktım" dedi ve arıza 04:05'te kapandı, **o zaman** puantajda o güne 1 saat 40 dakika nöbet çağrı süresi yazılır; "Yola çıktım" denmemişse varıştan 30 dakika önce başlatılır ve "tahmini" işaretlenir.
11. **Verildiğinde** personelin o haftaki çalışması 49 saat, **o zaman** aylık puantajda 4 saat fazla çalışma görünür; kilitlenmiş ay sonradan değiştirilemez.
12. **Verildiğinde** 6.000 TL avans 3 ayda düşülecek şekilde onaylanıp merkez kasadan ödendi, **o zaman** kasadan çıkış hareketi ve personel hesabına borç yazılır; sonraki 3 ay "maaştan düşülecekler" listesinde 2.000 TL görünür, ofis işledikçe borç azalır.
13. **Verildiğinde** teknisyenin kasasında 3.000 TL tahsilat var ve çekimsiz yerde fiş fotoğrafıyla 800 TL yakıt harcaması "tahsilat parasından" girdi, **ofis onayladığında**, **o zaman** teslim edilecek para 2.200 TL görünür; harcama reddedilirse 3.000 TL kalır.
14. **Verildiğinde** kasada 500 TL var ve teknisyen 800 TL'lik harcamayı "tahsilat parasından" girdi, **o zaman** kayıt reddedilmez; 500 TL kasadan, 300 TL "kendi cebinden" sayılır ve ofise uyarı gider.
15. **Verildiğinde** teknisyen harcama listesini açtı, **o zaman** yalnızca kendi harcamalarını görür; başka personelin harcamasını, avansını, puantajını veya izin bakiyesini açmaya çalışırsa 404 alır.
16. **Verildiğinde** ofis bir izolasyon ölçerini teknisyene zimmetledi, **teknisyen telefonundan imzaladığında**, **o zaman** `ZMT-YYYY-NNNN` numaralı teslim tutanağı PDF'i oluşur; PDF'te demirbaşın değeri yoktur.
17. **Verildiğinde** iade edilmemiş zimmeti ve 1.000 TL avans borcu olan personel, **arşive alınmak istendiğinde**, **o zaman** ayrılış kontrol listesi bu iki maddeyi gösterir; arşive alan gerekçe yazmadan devam edemez.
18. **Verildiğinde** teknisyen "Performansım"ı açtı, **o zaman** kendi sayılarını ve firma ortalamasını isimsiz görür; başka personelin adı ve sayıları yanıtta **hiç yer almaz**.
19. **Verildiğinde** teknisyen 05.03'te bir arızayı kapattı ve aynı asansörde 20.03'te sebebi "Olağan" yeni arıza açıldı, **o zaman** ilk arıza 30 gün içinde tekrar eden arıza olarak o teknisyenin sayısına girer; ikinci arızanın sebebi "Kullanıcı hatası" ise girmez.
20. **Verildiğinde** asansörün bakım teknisyeni ay ortasında değişti, **o zaman** o ayın "atanan bakımları tamamlama oranı" ay başındaki atamaya göre hesaplanır, değişiklik geçmiş ayları bozmaz.
21. **Verildiğinde** personelin MYK belgesinin bitişine 60 gün kaldı, **tarama çalıştığında**, **o zaman** ofise bir kez uyarı gider.

#### Aşama 12 kapsam dışı
- Bordro, maaş, SGK bildirgesi, e-Bildirge, fazla mesai ve nöbet ücretinin hesaplanması; maaş tutarının sisteme girilmesi.
- Prim hesaplaması (soru 6 "Sonra" ise), puan ve sıralama tablosu.
- Sürekli / arka planda konum takibi, rota kaydı, araç takip cihazı entegrasyonu.
- Parmak izi, kart okuyucu, yüz tanıma ile giriş-çıkış.
- Rapor fotoğrafı, tanı ve sağlık bilgisi saklanması; e-Devlet / SGK rapor sorgusu.
- Müşteri şikâyeti / memnuniyet anketi (veri yok; ileride portaldan eklenebilir).
- Harcamaların BAYT'a gider olarak aktarılması; tedarikçi faturası.
- Araç kilometre, yakıt tüketim ve bakım takibi (yalnızca muayene/sigorta/kasko tarihleri var).
- İşe alım, aday takibi, eğitim yönetimi, vardiya planlama.
- Takvim/Gantt görünümü (izin listesi düz listedir).
- Excel çıktısı ve yönetim paneli (Aşama 13).

---

### Ek istekler 1 kararları (17.12.2026, proje sahibiyle) — acil parça talebi ve en çok arıza yapan asansörler
> Sahibin 16.12 istekleri. Sorular önerildiği gibi onaylandı: onay beklerken teknisyen binadan ayrılabilir (arıza "Parça onayı bekliyor" olarak açık kalır), acil parça bildirimi teklif gönderme yetkisi olan herkese gider ("ben bakıyorum" işaretiyle), küçük tutarda da müşteri onayı atlanmaz (sahibin tarifine uygun), ana sayfa sayımı son 3 ay, sayım asansöre göre (ayrıntıda binaya göre topla), "kullanıcı hatası" arızaları sayıya girmez, ayrı sütunda görünür. Müşterinin telefon uygulamasına bildirim Aşama 14'te; o zamana kadar SMS bağlantısı.

#### B.1 Acil parça talebi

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

- **Arızada teklif süreci görünür (19.12.2026, Cenk):** arıza ekranında (teknisyen ve ofis) arızaya bağlı her parça talebi ve ofisin arızadan "Parça teklifi hazırla" ile açtığı teklif bir adım çizgisiyle görünür: **Talep / Teklif hazırlanıyor → Müşteriye gönderildi → Onaylandı** (ya da Reddedildi / İptal / Süresi doldu). Onaylanınca yeşil kutuda "TKL-… onaylandı: {parçalar} değişimini yapabilirsiniz" yazar ve onaylı parçalar kapatma formunda hazır gelir. Teknisyen fiyat görmez; ofiste teklif numarasına basınca teklif açılır.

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

#### B.2 En çok arıza yapan asansörler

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

### Aşama 13 kararları (17.12.2026, proje sahibiyle) — raporlar ve yönetim paneli
> 8 soru önerildiği gibi onaylandı: yönetim paneli yalnız yetkili; ciro = yazılan borç (tahsilat ayrı kutucuk); karşılaştırma hem geçen ay hem geçen yılın aynı ayı; kârlılıkta maliyet yalnız malzeme; haftalık özet e-postası pazartesi 08:30 (yalnız sayılar); bina yöneticisine aylık bakım özeti portalda (ofis tek tıkla e-postalar); Excel'e ofis de aktarır (maliyet sütunları hariç, her indirme kayda geçer); Excel'de müşteri telefonu/e-postası yalnız yetkiliye. Liftdesk rapor ekranı yok; varsayımla yazıldı.

#### B.1 Bugün ne var, ne eksik?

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

#### B.2 Raporlar menüsü

- Sol menüye **"Raporlar"** gelir. Açılınca konu başlıkları: **Yönetim paneli** (yetkiye bağlı), Bakım, Arıza, Teklif ve sözleşme, İş emri, Denetim, Cari ve tahsilat, Stok, Personel, Kârlılık (yetkiye bağlı).
- Her başlığın altında raporların adı ve tek satırlık açıklaması. Dokununca rapor açılır.
- **Mevcut listeler yeniden yazılmaz:** "Süresi geçen etiketler" gibi bir rapora dokununca bugünkü liste ekranı, süzgeçleri dolu olarak açılır. Böylece tek bir ekran, tek bir doğru sayı.
- Kişi yalnız görme yetkisi olduğu raporları görür; yetkisi olmayan başlık menüde hiç çıkmaz.
- Telefonda tablo yerine kart listesi (bugünkü "en çok arıza" sayfasındaki gibi).

#### B.3 Yönetim paneli (yalnız yetkili — Soru 1)

Tek sayfa, telefonda yukarıdan aşağı okunur. Üstte dönem seçici: **Bu ay** (varsayılan) / Geçen ay / Bu çeyrek / Bu yıl / Tarih aralığı. Her kutucukta: sayı, karşılaştırma (Soru 3: geçen ay ve/veya geçen yılın aynı dönemi, ok ve yüzde), dokununca ayrıntı listesi.

**Para**
- **Ciro** (Soru 2'ye göre; önerimiz: dönemde yazılan borç, KDV hariç) — tür kırılımı: bakım, tamirat/parça, revizyon, montaj, elle borç. Ters kayıtlar düşülür. Açılış Fişi ciroya **girmez** (geçmiş dönemden devreden borç bu yüzden Açılış Fişiyle girilir; bkz. Aşama 10 elle borç).
- **Tahsilat** — dönemde giren para, türe göre (nakit, havale, kart, çek, online). Ters kayıtlar düşülür.
- **Açık bakiye** — bugünkü toplam alacak ve yaşlandırma çubuğu (0–30 / 31–60 / 61–90 / 90+). En çok borçlu 5 cari.
- **Personelde bekleyen para** — teslim edilmemiş tahsilat toplamı, en eskisi kaç günlük.
- **Faturalanmayı bekleyen** — BAYT'a aktarılmamış borç toplamı.

**İş**
- **Bakım tamamlama oranı** — dönemde açılan bakımların tamamlanma yüzdesi; ayrıca imzasız, QR'sız ve binadan uzak oranları. Son 12 ayın küçük çizgisi.
- **Arıza** — açılan arıza sayısı, mahsur kalma sayısı; **ortalama üstlenme süresi** (mesai içi), **ortalama varış süresi** (mahsur kalma ayrı), **ortalama çözüm süresi**. Ortalamanın yanında "orta değer" de yazar (bir uzun arıza ortalamayı bozmasın).
- **Teklif** — gönderilen teklif sayısı ve tutarı, **dönüşüm oranı** (onaylanan ÷ karara bağlanan), tipe göre; cevap bekleyen tutar. "Gönderilen" yalnız müşteriye gerçekten gönderilmiş ve bugün geçerli teklifleri sayar: **iptal edilen** (gönderildikten sonra bile; mükerrer/yanlış kayıt) ve yerine yenisi gelen teklif sayıya, tutara ve orana girmez; onaydan sonra iptal edilen teklif onaylanan sayılmaz. Teklif dönüşüm raporu iptal edilenleri ayrı satırda gösterir (19.12.2026 Cenk).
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

#### B.3a Ofis gün sonu özeti (20.12.2026, kullanıcı denemesi — ofis)

Raporlar > Yönetim paneli başlığında **Gün sonu özeti** (rapor görme yetkisi; kişi kapsamlı kullanıcıda yok). Seçilen Türkiye günü (varsayılan bugün, gelecek gün seçilemez; bugün açıkken dakikada bir yenilenir): **Arıza** — açılan (mahsur sayısı), giderilen (ofisten kapatılan sayısı), iptal edilen; şu an açık (mahsur, acil, havuzda); o gün açılan arızaların listesi (saat, numara, bina, asansör, öncelik, durum, teknisyen; en çok 50). **Bakım** — yapılan, o güne planlanıp yapılmayan, bu ay yapılmamış. **Teklif** — gönderilen, onaylanan, reddedilen. **Tahsilat** — işlem sayısı ve TL toplamı, ödeme türüne göre (döviz ayrı satır, TL toplamına girmez; ters kayıt düşer). **Stok** — hareket ve giriş sayısı. **Görüşmeler** (22.12) — o gün yazılan not, şu an bekleyen geri dönüş (Görüşmeler sayfasına gider), o gün geri dönülen. Geçmiş gün seçilince başlıklar "o gün" der. Telefonda üçlü kutularda ikon gizlenir, sayfa yana taşmaz. Her bölüm yalnız ilgili okuma yetkisi olana görünür; iç maliyet yoktur. "Kopyala" WhatsApp'a yapıştırılacak düz metin üretir, "Yazdır" sayfayı basar. Kayıtlardan okunur, ayrı veri tutulmaz.

#### B.4 Kârlılık raporu (yalnız maliyet yetkisi)

- **Üç görünüm:** asansör başına, cari başına, iş emri başına. Dönem seçilir (varsayılan son 12 ay).
- **Gelir:** dönemde o asansöre/cariye yazılan borçlar (KDV hariç; ters kayıtlar düşülmüş).
- **Maliyet (Soru 4 "Malzeme" ise):** o asansörde bakım, arıza ve iş emrinde kullanılan malzemenin alış maliyeti + iş emrine bağlanmış harcamalar (Aşama 12). Soru 4 "İşçilik de" ise ek olarak ayardaki adam-gün/saat maliyeti × harcanan süre.
- **Yedek parça satışı (24.12.2026 denetim düzeltmesi, backend-para-05):** teslim edilip borcu yazılan yedek parça teklifinin parça maliyeti de maliyete girer (borcun yazıldığı günle; borç ters kaydedilirse maliyet de ters kaydın gününde düşer). Depodan teslimde depo çıkışındaki o günkü alış fiyatı kullanılır (kayıtlı değilse bugünkü alış fiyatı, "tahmini"). Tedarikçiden teslimde ve malzeme kartı olmayan kalemde teklifteki iç birim maliyet kullanılır (yoksa malzemenin bugünkü alış fiyatı, "tahmini"). Hiçbiri yoksa kalem **"maliyet eksik"** işaretlenir; yalnız işçilik maliyeti girilmiş kalem (işçilik rapora dahil değil) sayılmaz. Teklifteki iç maliyet kullanıldığı için rapor `quote.view_cost` iznini de ister. Arızaya bağlı parça teklifinde maliyet eskisi gibi arızadaki kullanım kaydından gelir (çift sayılmaz). Arıza/bakıma bağlı onaylı harcamaların maliyete girip girmeyeceği ayrıca kararlaştırılacak (bugün girmez).
- **Kâr = gelir − maliyet**, ve kâr oranı. Satıra dokununca kalem kalem döküm.
- Liste en az kârlıdan başlar ("zarar eden asansörler" ilk bakılacak şey).
- Maliyeti bilinmeyen parça (alış fiyatı boş malzeme veya kayıtsız parça) varsa satırda **"maliyet eksik"** uyarısı çıkar; o satırın kârı "en az şu kadar" diye değil, eksik işaretiyle gösterilir.
- Bu aşamadan önceki kullanımlarda o anki alış fiyatı kayıtlı değildir; bugünkü alış fiyatıyla hesaplanır ve **"tahmini"** işaretlenir (bkz. C.5).
- Hiçbir kârlılık bilgisi portala, müşteri PDF'ine, SMS'e veya e-postaya girmez.

#### B.5 Yeni raporlar (eksik olanlar)

- **Arıza süreleri:** ay ay; mesai içi / mesai dışı (nöbet) / mahsur kalma ayrı; bölgeye ve teknisyene göre süzülür. Firma ayarına isteğe bağlı **hedef süre** girilebilir (ör. mahsur kalmada 30 dk varış); hedefi aşanlar kırmızı görünür. Hedef boşsa renk yok.
- **En çok kullanılan parçalar:** dönemde bakım/arıza/iş emrinde kullanılan malzemeler, adet ve (maliyet yetkisiyle) tutar; "yalnız arızalar" süzgeciyle **"en çok bozulan parçalar"** olur. Asansör tahrik tipine göre süzülür.
- **Tekrar eden arızalar:** kapanıştan sonra 7/30 gün içinde aynı asansörde yeni arıza (kullanıcı hatası hariç; Aşama 12 kuralı), asansör bazında.
- **Asansör başı bakım geliri:** tüm aktif asansörler, geçerli aylık ücret, sözleşme bitişi; ücreti boş olanlar en üstte.
- **Teklif dönüşüm raporu:** döneme, tipe, hazırlayana ve kaynağa (arıza, kusur, yenileme, elle) göre gönderilen / onaylanan / reddedilen / süresi dolan sayı ve tutar. İptal edilenler gönderilene girmez, ayrıca yazılır (B.3 kuralı).

#### B.6 Excel dışa aktarma

- B.1 tablosundaki her listede ve her raporda **"Excel'e aktar"** düğmesi. Ekrandaki süzgeçler aynen uygulanır; dosya ekranda gördüğünüzün tamamıdır (sayfa sayfa değil).
- Dosya adı: `rapor-adi_2026-12-17.xlsx`. İlk sayfa veri; ikinci sayfa "Bilgi": rapor adı, süzgeçler, kim indirdi, ne zaman. Para hücreleri sayı olarak yazılır (Excel'de toplanabilir).
- **Maliyet, alış fiyatı, kâr** sütunları yalnız ilgili maliyet yetkisi olana çıkar (ekranla aynı kural, ayrı veri yapısı).
- **Telefon ve e-posta** sütunları Soru 8'e göre.
- Kimin aktarabileceği Soru 7'ye göre. Teknisyen ve müşteri tarafı hiçbir Excel'e erişemez.
- Çok büyük listede (ör. 5.000 satırdan fazla) dosya arka planda hazırlanır; hazır olunca zil bildirimi gelir, 7 gün içinde indirilir, sonra silinir.
- **Her indirme kayda geçer** (B.9).

#### B.7 PDF rapor

- **Yönetim paneli PDF'i:** paneldeki sayıların tek sayfalık özeti (logo, dönem, karşılaştırma). Yalnız yetkili. Toplantıya ya da ortağa göndermek için.
- **Puantaj PDF'i** (Aşama 12'de söz verildi; kodda bulunamadı, bu aşamada tamamlanır).
- **Müşteri aylık bakım özeti PDF'i** (B.8).
- Diğer listeler için PDF yapılmaz; Excel yeterli (gereksiz iş ve bakım yükü).

#### B.8 Müşteriye aylık bakım özeti (Soru 6)

- **İçerik (bina bazında, bir ay):** her asansör için bakım tarihi ve teknisyen adı, bakımda "uygun değil" çıkan madde sayısı, o ay açılan arızalar (tarih, kısa sebep, kapanış), mahsur kalma sayısı, etiket rengi ve bitiş tarihi, açık kusur sayısı, bekleyen teklif (yalnız yöneticiye). Her bakım ve arıza formuna bağlantı.
- **Girmeyenler:** fiyat, borç, maliyet, iç not, teknisyen telefonu.
- **Kim görür:** bina yöneticisi (cari düzeyindeki yönetici tüm binalarını). Görevli ve sakin görmez (bakım/arıza geçmişini zaten portalda görüyorlar; özet yöneticiye yönelik).
- Soru 6 "Portal": portalda "Aylık özet" sayfası, ay seçilir, PDF indirilir. Ofis bina kartından "Bu ayın özetini e-postala" diyebilir (Aşama 11 e-posta kuralları ve carinin e-posta ayarı geçerli).
- Soru 6 "Otomatik e-posta": ayın 2'sinde, carinin e-posta ayarı açık ve yönetici e-postası kayıtlıysa gider; sessiz saat ve "almak istemiyorum" bağlantısı geçerli.
- Liftdesk'te müşteri portalı olmadığı için bu tamamen yeni bir hizmettir; satış argümanı olarak da kullanılabilir.

#### B.9 KVKK ve indirme kaydı

- Her Excel ve PDF rapor indirmesi işlem geçmişine (`audit_log`) yazılır: **kim, ne zaman, hangi rapor, hangi süzgeçler, kaç satır, kişisel veri sütunu var mıydı, maliyet sütunu var mıydı, IP**. Dosyanın içeriği kayda yazılmaz.
- Yetkili, Raporlar > **"İndirme geçmişi"** ekranında bu kayıtları görür (kim ne indirmiş).
- Bir kişi kısa sürede çok sayıda dışa aktarma yaparsa (ör. 1 saatte 20) yetkiliye bir kez uyarı gider. (İşten ayrılmadan önce toplu müşteri listesi çekilmesine karşı.)
- Excel'in ilk satırında değil, "Bilgi" sayfasında: "Bu dosya kişisel veri içerir; şirket dışına paylaşmayın" notu.
- Arka planda hazırlanan dosyalar 7 gün sonra sunucudan silinir.
- Zamanlanmış e-postada ve yönetim paneli PDF'inde kişi adı/telefonu olmaz; yalnız sayılar (cari adı en çok borçlu listesinde geçer; bu yalnız yetkiliye gider).
- Personel performans verisi: otomatik değerlendirme yok, sıralama yok (Aşama 12 kuralı); panelde yalnız sayı.

#### B.10 Zamanlanmış özet e-postası (Soru 5)

- Alıcı: yönetim paneli yetkisi olan ve e-postası kayıtlı kişiler; her kişi "Profilim > Bildirimler"den kapatabilir.
- İçerik: paneldeki ana sayılar (ciro, tahsilat, açık bakiye, bakım tamamlama, arıza sayısı ve süreleri, cevap bekleyen teklif, süresi geçen etiket, personelde bekleyen para) + karşılaştırma + "Paneli aç" bağlantısı. Ek yok.
- Gönderim Aşama 11 giden kutusundan; gönderilemezse mesaj geçmişinde görünür. Aynı hafta için ikinci kez gitmez.

#### B.11 Yetkiler (öneri)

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

#### Kabul kriterleri (Verildiğinde / o zaman)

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

#### Kapsam dışı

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

### Aşama 14 kararları (18.12.2026, proje sahibiyle) — iOS ve Android uygulaması
> 8 soru önerildiği gibi onaylandı (18.12.2026, "hepsi tamam"): personel ve müşteri için tek uygulama; geliştirici hesapları şirket adına (D-U-N-S ile); çevrimdışında teknisyenin kendi işleri ve bu işlerin asansör bilgileri telefona iner; ofis/yetkili uygulamada yalnız acil ve hızlı işleri yapar, uzun işler "Web'de aç"; mahsur kalma bildirimi sessiz/rahatsız etme modunu aşar (iPhone'da Apple kritik uyarı izni başvurusuyla); SMS'ler aynen sürer, uygulama bildirimi ektir; web saha ekranları yedek olarak kalır; iOS 16.4+ ve Android 7+ (iOS alt sınırı 18.12'de 16.4'e güncellendi, Karar 8), Google servisi olmayan telefona acil SMS yedeği. Liftdesk mobil ekran görüntüleri henüz gelmedi; varsayımla yazıldı, gelince karşılaştırma eklenir. Teknik ayrıntılar: `docs/02-mimari.md` "Aşama 14 — Mobil uygulama".

#### Onaylanan kararlar

1. **Tek uygulama:** personel ve müşteriler için tek uygulama ("Artlift"; mağazada bu ad alınmışsa "Artlift Asansör"). Giriş yapan kişinin rolüne göre teknisyen, ofis veya müşteri ekranları açılır. Gerekçe: tek mağaza kaydı ve inceleme, yarı maliyet; Apple yalnız çalışanlara yönelik uygulamaları genel mağazada zor kabul ediyor.
2. **Geliştirici hesapları şirket adına:** mağazada yayıncı "Artlift" görünür (ileride satışta gerekir). Bunun için ücretsiz D-U-N-S numarası alınır (1–2 hafta; ilk iş). Şirket şahıs şirketiyse Apple şirket hesabı açtırmaz; o zaman sahibin adına kişisel hesap açılır.
3. **Çevrimdışı kapsam:** teknisyenin bu ayki bakımları, kendisine atanmış arızaları, iş emirleri, denetim randevuları ve bu işlerin asansör bilgileri (adres, yönetici telefonu, kontrol listesi, araç stoğu) çekim varken telefona iner; çekimsiz yerde liste açılır, form doldurulur, kayıt çekim gelince gider. Havuzdan arıza üstlenmek ve ofis/müşteri ekranları çekim ister.
4. **Ofis ve yetkili ekranları:** ilk sürümde yalnız acil ve hızlı işler — bildirimler, arıza listesi ve atama, acil parça talebini fiyatlayıp gönderme ve "müşteri adına onayla", onay bekleyenler (izin, avans, harcama, portal kaydı, denetim), "konum zorunlu"yu geçici kapatma, asansör/cari arama ve arama tuşu. Teklif hazırlama, stok, raporlar, ayarlar gibi uzun işler "Web'de aç" düğmesiyle tarayıcıda açılır.
5. **Mahsur kalma sessizde de çalar:** Android'de teknisyenin bir kez izin vermesiyle "Acil arızalar" kanalı rahatsız etme modunu aşar. iPhone'da Apple'dan "kritik uyarı" özel izni istenir; onaylanmazsa en yüksek öncelikli ("zamana duyarlı") bildirim gider ve bugünkü SMS emniyeti aynen sürer.
6. **SMS aynen sürer, uygulama bildirimi ektir:** uygulaması olan bina yöneticisine SMS'ler bugünkü gibi gider. Firma ayarlarına "Uygulamada bildirimi açık olana SMS gönderme" anahtarı konur, **varsayılan kapalı**; birkaç ay sonra sahip açabilir.
7. **Web saha ekranları yedek olarak kalır:** teknisyenler uygulamayı kullanır; web saha ekranında "Acil bildirimler için uygulamayı kullanın" uyarısı çıkar. Uygulama yükleyemeyen kişi web'le devam eder.
8. **Desteklenen telefonlar:** iOS 16.4 ve üstü, Android 7 ve üstü. (İlk onayda iOS 15 yazıyordu; kullanılan Expo SDK 58 en az iOS 16.4 istiyor. iOS 15 için eski SDK'ya inmek mağaza kurallarına erken takılacağından 18.12.2026'da 16.4 olarak güncellendi; iOS 15 cihaz payı çok düşük.) Sahip teknisyen telefonlarının marka/model listesini verir. Google servisleri olmayan (yeni Huawei) telefonlarda uygulama bildirimi gelmez; bu kişilere acil durumlar için mesai içinde de SMS gider (bugünkü mesai dışı kuralına ek).

#### Kısa özet

- Web'deki saha ekranları telefonda zaten çalışıyor. Uygulama **iş kurallarını değiştirmez**; aynı merkez sistemi, aynı yetkileri kullanır.
- Uygulamanın web'den farkı dört şeydir:
  1. **Acil bildirim gerçekten çalar:** telefon kilitliyken, program kapalıyken, iPhone'da "ana ekrana ekle" gerekmeden.
  2. **Çekimsiz yerde güvenle çalışır:** teknisyenin bu ayki işleri ve asansörleri telefona önceden iner; makine dairesinde liste açılır, form doldurulur, fotoğraflar kaybolmaz.
  3. **Daha hızlı saha:** doğrudan kamera ile QR, yüz/parmak iziyle giriş, tek dokunuşla arama.
  4. **Müşteriye ücretsiz bildirim:** bina yöneticisi ve sakinler teklif, arıza, bakım haberlerini SMS'e ek olarak uygulama bildirimiyle alır.

#### B.1 Kim kullanır?

| Kullanıcı | Uygulamada ne yapar | Not |
|---|---|---|
| **Teknisyen** | Web'deki saha ekranlarının tamamı + çevrimdışı çalışma + acil bildirim | Asıl hedef kitle |
| **Ofis personeli / Yetkili** | Acil ve hızlı işler (Karar 4), geri kalanı "Web'de aç" | Yönetim paneli ve raporlar web'de kalır (Aşama 13 kapsam dışı kararı) |
| **Bina yöneticisi** | Portalın tamamı: asansörlerim, arıza bildir ve takip, bakım/arıza geçmişi ve PDF, teklif onayı, iş emri, denetim, hesabım ve online ödeme, aylık özet, kayıt onayları | Bildirimler uygulamaya gelir |
| **Görevli, sakin** | Asansörlerim, arıza bildir ("içeride mahsur var" dahil) ve takip, bakım/arıza geçmişi | Yetkileri portaldakiyle aynı |

- Rolde mevcut **"mobil erişim"** işareti kapalıysa kişi uygulamaya giremez ("Bu hesap için mobil uygulama kapalı, firmanızla görüşün"); web'i kullanmaya devam eder. Varsayılan: tüm hazır rollerde açık.
- Bir kişinin hem personel hem müşteri rolü varsa (ör. kendi apartmanının yöneticisi olan teknisyen) girişte hangi tarafla devam edeceğini seçer; sonradan profil ekranından değiştirir.

#### B.2 Web saha ekranlarından farkı

| Konu | Web (bugün) | Uygulama |
|---|---|---|
| Acil bildirim | Tarayıcı bildirimi; iPhone'da ana ekrana ekleme ve iOS 16.4+ gerekir; telefon sessizdeyse sessiz | Kilitli/kapalı uygulamada sesli; Android'de "Acil arızalar" kanalı rahatsız etme modunu aşabilir; iPhone'da kritik uyarı (Karar 5) veya "zamana duyarlı" bildirim |
| Çekimsiz çalışma | Yalnız gönderim kuyruğu; liste ve asansör bilgisi önceden açılmadıysa görünmez; tarayıcı belleği küçük (birkaç MB) ve iPhone'da uzun süre açılmayan sitenin verisi silinebilir | İşler ve asansörler telefona iner; fotoğraflar telefonun dosya alanında tutulur, bellek sınırı sorun olmaz |
| QR | Tarayıcı kamerası | Doğrudan kamera, daha hızlı; fener düğmesi (karanlık makine dairesi) |
| Giriş | Telefon + şifre | Telefon + şifre, sonra yüz/parmak izi ile açma (isteğe bağlı) |
| Bağlantılar | SMS'teki bağlantı tarayıcıda açılır | Uygulama yüklüyse uygulamada açılır, değilse yine web |
| Müşteriye haber | SMS + e-posta | + ücretsiz uygulama bildirimi |

Değişmeyenler: tüm iş kuralları, yetkiler, belge numaraları, "imza zorunlu değil", "yönetici bilgilendirildi zorunlu", konum ve QR anahtarları, stok kuralları, fiyatın teknisyene hiç görünmemesi. Uygulama yeni bir iş kuralı **icat etmez**; bir kural uygulamada farklı çalışacaksa önce bu dokümanda yazılır.

#### B.3 İlk sürümdeki ekranlar

**Teknisyen**
- **Bugün:** bu ay yapılacak bakımlarım (yakından uzağa sıralama seçeneğiyle), üstümdeki arızalar, havuzdaki arızalar, iş emirlerim, denetim randevularım, bekleyen gönderimler sayısı. Üstte "Günü başlat / Günü bitir".
- **QR okut:** asansörü açar; oradan bakım başlat, arıza varışı, iş emri varışı, denetim kaydı. *24.12.2026 denetim (mobil-13):* okutulan asansör telefondaki listede yoksa ve çekim varsa önce liste yenilenir, yine yoksa asansör **sunucudan sorulur** (web saha ekranıyla aynı kural ve yetki): bana atanmış arıza, havuzdaki arızayı üstlen, bakımı başlat / devam et sunulur. Çekim yoksa "size atanmamış veya bulunamadı" mesajı kalır.
- **Bakım formu**, **arıza** (üstlen, yola çıktım, varış, form, parça ekle / onaya gönder, sonra döneceğim), **iş emri adımları**, **denetim kaydı**, **tahsilat al / tahsilatlarım**, **araç stoğum** (salt okunur, fiyatsız).
  - *İş emri ekranı (24.12.2026 denetim, mobil-06):* uygulamada varış, adım işaretleme (adım notu ve en çok 5 fotoğrafla; çekimsiz), not, yöneticiyi ara ve yol tarifi vardır. Çekim varken **"İşi tamamla"** ve imzalı **teslim** (web saha ekranıyla aynı kurallar: teslim alan, yönetici bilgilendirildi, imza ya da gerekçe, garanti ayı) uygulamadan yapılır. Müşteri işleri, son muayene (montaj kontrol) formu, araçtan malzeme kullanımı ve ek iş de uygulamadan kaydedilir; çekimsiz çalışır, aynı kayıt iki kez yazılmaz. Formu **başlatmak** ve geçmiş kayıtları görmek çekim ister. Kuruluş muayenesi sonucu ve ofis işleri web'de kalır.
- **Ben:** izin iste + kalan günüm, harcama gir, avans iste, zimmetlerim (imzalı teslim alma), belgelerim, performansım, bildirim tercihlerim.
- **Bekleyen işlemler** (24.12.2026; eski adı "Bekleyen gönderimler"): çekim gelince gidecek kayıtlar, her biri için durum (bekliyor / gönderiliyor / gönderildi / işlenemedi) ve "Yeniden gönder" düğmesi (B.4).

**Ofis ve yetkili** (Karar 4): bildirimler, arıza listesi + aç/ata, acil parça talepleri (fiyatla, gönder, müşteri adına onayla/reddet), onay bekleyenler, bakım listesi (salt okuma) + "konum zorunlu" geçici kapatma, asansör/bina/cari arama (kart özeti + arama tuşu + yol tarifi), "Web'de aç".

**Müşteri**: kayıt (asansör QR'ı veya davet kodu, KVKK onayı), giriş, asansörlerim (çalışma durumu, etiket), arıza bildir + arızalarım (durum: alındı / ekip yolda / sahada / kapandı), bakım ve arıza geçmişi + PDF, aylık özet (yönetici), teklifler + onayla/reddet (yönetici), iş emirleri ve "Teslim aldım" (yönetici), denetim (yönetici), hesabım + öde (yönetici; ödeme iyzico'nun sayfasında açılır), onay bekleyen kayıtlar (yönetici), bildirim ayarlarım, hesabımı sil.

#### B.4 Çevrimdışı çalışma (Karar 3)

- **Telefona inenler (yalnız teknisyen):** bu ayın bakım listesi; kendisine atanmış açık arızalar; ekibinde olduğu iş emirleri ve adımları; denetim randevuları; bu işlerin asansör bilgileri (kod, ad, bina adı, adres, konum, tahrik tipi, bina yöneticisinin adı ve telefonu); bakım ve arıza kontrol listesi şablonları; malzeme kataloğu (**fiyatsız**); kendi araç stoğu; tahsilat ekranı için carinin son bilinen açık bakiyesi ("3 saat önceki bilgi" yazarak).
- **İnmeyenler:** fiyat, maliyet, ekstre, başka teknisyenin işleri, müşteri listesinin tamamı. Teknisyen yalnızca **kendi kapsamındaki** asansörlerin bilgisini alır (bkz. B.10).
- **Yenileme:** uygulama her açılışta ve çekim varken 15 dakikada bir sessizce yeniler; elle "yenile" de vardır. Ekranın üstünde "Son güncelleme: 08:12" yazar. Teknisyen ay başında veya sabah dükkândan çıkmadan bir kez açması yeterli.
  - *Eski liste uyarısı (24.12.2026):* son güncelleme bugün değilse saatle birlikte tarihi de yazılır (dünkü "08:12" bugünkü gibi okunmasın). Liste 3 saattir yenilenemediyse "Telefondaki liste 5 saat önceki" (24 saati geçince "2 gün önceki") uyarısı çıkar.
- **Çekimsiz açılış (24.12.2026):** uygulama internet yokken de açılır: son giriş yapan kişinin bilgisi telefonda durur ve onunla açılır. Sunucuya ulaşılamaması (çekim yok, zayıf sinyal, sunucu arızası) kişiyi giriş ekranına **atmaz**; sinyal "var ama gitmiyor" ise 8 saniye beklenir, sonra çevrimdışı açılır ve çekim gelince kişi bilgisi kendiliğinden tazelenir. Oturumu yalnız sunucunun açık yanıtı kapatır (süresi doldu → yeniden giriş istenir, telefondaki kayıtlar silinmez; yönetici oturumu kapattı → veri silinir).
- **Çevrimdışı yapılabilenler:** QR okutma (asansör telefondaysa), bakım başlatma ve tamamlama, **yeni arıza açma** (24.12.2026, aşağıda), arıza varış ve form, parça talebi, iş emri adımı/fotoğraf/malzeme, denetim kaydı, tahsilat, giriş-çıkış, harcama, zimmet imzası. Bunların hepsi bugün web'de de kuyruğa giriyor; uygulama aynı tekil kimlik kuralını kullanır (bir kayıt iki kez yazılmaz).
  - *Uygulamadaki durum (24.12.2026):* harcama, izin ve zimmet imzası telefonda "Ben" sekmesinden **web sayfasında** açılır; çekim yokken bu düğmeler sönüktür ve "internet gerekli" yazar. Harcamanın uygulama içinde çekimsiz girilmesi açık iştir (harcama kategorileri telefona inen pakette yok).
- **Çekimsiz yeni arıza açma (24.12.2026 kararı — "eleman kuyuda internet çekmeyebiliyor; işlemine aynen devam etsin"):**
  - Teknisyen "Arıza aç"ı çekim yokken de kullanır; düğme sönük değildir. Asansör telefondaki pakette olmalıdır (listeden, QR'dan ya da asansör kartından seçilir).
  - Kayıt telefonda tekil kimlikle bekler ve internet gelince kendiliğinden gider; aynı kimlik ikinci kez gelirse sunucu **yeni arıza açmaz**, ilk açılanı döner. Arıza numarası yine sunucuda üretilir; arızanın açılış anı telefonda kaydedildiği andır.
  - Gidene kadar "Bugün > Üstümdeki arızalar"da geçici satır görünür: **"Gönderilmeyi bekliyor · numara internet gelince verilecek"**. Gönderilince geçici satır gerçek arızayla (numarasıyla) yer değiştirir; aynı arıza iki kez görünmez. Aynı asansör için bekleyen kayıt varken yeni arıza açılırsa "aynı sorunsa yeni kayıt açmayın" uyarısı çıkar.
  - **Mahsur / acil arıza çekimsiz açılırsa (güvenlik):** formda ve listede belirgin kırmızı uyarı çıkar: *"İnternet yok: bu arıza ofise ve nöbetçiye HENÜZ ULAŞMADI. Mahsur varsa hemen ofisi arayın"* ve altında **"Ofisi ara"** düğmesi (mesai dışında nöbet hattı, yoksa firma telefonu; telefondaki son bilinen numara). "Kaydedince haber gider" yazısı çekimsizken gösterilmez.
  - **Kapsam sınırı:** çekimsiz açılan arızada yalnız **açılış** kuyruğa girer. Varış, form ve parça talebi arıza sunucuya gidip numarası verildikten sonra açılır (bu işlemler gerçek arıza kaydına bağlıdır); ekranda bu yazar.
  - Sunucu arızayı kabul etmezse (ör. asansör arşivlenmiş) kayıt her durumda ofisin "İşlenemeyen saha kayıtları" listesine düşer; bildirilen arıza telefonda sessizce kalmaz.
- **Çekim isteyenler:** havuzdan arıza üstlenme (aynı anda iki kişi alamasın diye), QR okutmadan başlatma izni isteme, ofis ekranları, müşteri ekranları, ödeme, web'de açılan işler. Çekim yokken bu düğmeler sönük görünür ve sebebi yazar ("Üstlenmek için çekim gerekli — ofisi arayın"). Havuz listesi de çekim ister; çekimsizken boş görünmez, sebebi yazar.
- **Konum:** GPS çekim istemez. Konum QR okutulduğu veya "Başlat/Varış" denildiği anda alınır. Makine dairesinde uydu görünmezse **son 10 dakika içinde alınmış konum** kullanılır ve kayıtta "önceki konum" işaretlenir (binaya girerken alınan konum). Konum zorunlu anahtarının kuralları değişmez.
- **Gönderilemeyen kayıt:** sunucu bir kaydı kabul edemezse (ör. ofis o bakımı bu arada "revizyonda" diye kapattı, arıza başka teknisyene atandı) kayıt **silinmez**: teknisyenin "Bekleyen işlemler" ekranında "işlenemedi" olarak kalır, fotoğraflarıyla birlikte sunucuda "İşlenemeyen saha kayıtları" listesine düşer ve ofise bildirim gider. Ofis kaydı doğru yere bağlar veya gerekçeyle kapatır. Saha emeği hiçbir durumda sessizce kaybolmaz.
- **"Bekleyen işlemler" ve "Yeniden gönder" (24.12.2026 kararı):** ekranın ve sekmenin adı her yerde **"Bekleyen işlemler"**dir; sekmede bekleyen / işlenemeyen kayıt sayısı rozet olarak görünür, ekranın üstünde "internet gelince kendiliğinden gönderilir" açıklaması yazar. Kayıtlar çekim **geri geldiği anda** ve uygulama öne gelince bekleme süresi beklenmeden gönderilir; gidemeyen kayıt artan aralıkla (30 sn → 15 dk) kendiliğinden yeniden denenir. Yine de gitmeyen her kayıtta **"Yeniden gönder"** düğmesi vardır:
  - *Bekleyen kayıtta* bekleme süresini yok sayıp hemen dener. Sıra bozulmaz (başlatma, tamamlamadan önce gitmelidir): öndeki bekleyen kayıtlar da birlikte gider; öndeki gidemezse hangi kaydın beklettiği yazılır.
  - *"İşlenemedi" kaydında* (ör. "binaya uzaksınız", "QR gerekli" reddi; teknisyen binaya yaklaştı ya da QR izni geldi) kayıt aynı tekil kimlikle yeniden denenir; yeni kayıt açılmaz, iş iki kez yazılmaz.
  - *Ofise iletilmiş "işlenemedi" kaydında düğme yoktur:* o kayıt fotoğraflarıyla ofistedir ve ofis doğru yere bağlar; telefon da yeniden gönderirse aynı iş iki kez yazılabilir.
  - Çekim yokken düğme sönüktür ve sebebi yazar. Aynı kayıt birkaç saniye içinde ikinci kez gönderilmez.
  - Bekleyen kayıtta teknik kod ("Son hata: NETWORK") yazmaz; okunur sebep yazar: "İnternet yok, bekliyor" / "Sunucu yanıt vermedi, yeniden denenecek" / "Oturum yenilenemedi, yeniden giriş yapınca gönderilecek".
- **Ofise de iletilemeyen kayıt (24.12.2026 denetim, mobil-10):** "işlenemedi" kaydı ofise iletilirken kalıcı hata alırsa (kayıt çok büyük vb.) önce dosyasız, o da olmazsa içeriksiz kısa bir uyarı olarak iletilmesi denenir. Hiçbiri olmazsa kayıt telefonda **"Ofise iletilemedi"** olarak kalır: her turda yeniden denenmez, sekmedeki sayıdan düşer, teknisyen yazdıklarını ve fotoğraflarını ekranda görür (ofise telefonla aktarsın diye) ve **onay vererek** listeden kaldırabilir. "Yeniden gönder" yine kullanılabilir.
- **Müşteri teklif onayı uygulamada (24.12.2026 denetim, mobil-18):** müşteri uygulamasında "Tekliflerim" listesi ve teklif ekranı vardır; cevap bekleyen teklif ana ekranda bantla gösterilir, bildirim doğrudan teklifi açar. Onay / red web portalıyla **aynı uç, aynı yetki (`portal.quote`) ve aynı onay metniyle** yapılır (ad, zaman, cihaz kaydı sunucuda); çekim ister. PDF ve müşteri kayıt onayları şimdilik tarayıcıda kalır.
- **Uygulama dili hesabın dilidir (24.12.2026 denetim, mobil-24):** uygulamada dil değiştirilince hesaptaki dil de güncellenir (bildirim ve SMS dili bu kayıtla üretilir; çekim yoksa bağlantı gelince yazılır). Girişte ve web'de dil değiştiğinde uygulama hesaptaki dile uyar; hesapta dil yoksa telefonun dili kullanılır.
- **Sırada takılan kayıt (24.12.2026 denetim, mobil-03):** en öndeki kayıt sunucuya ulaştığı hâlde sürekli **sunucu hatası** alırsa (çekimsizlik, oturum ya da güncelleme beklemesi DEĞİL) arkasındaki kayıtları sonsuza kadar bekletmez: aynı kayıt art arda **10 kez** sunucu hatası alırsa ya da ilk sunucu hatasından beri **2 saat** geçtiyse (en az 3 deneme) "işlenemedi" sayılır, fotoğraflarıyla ofisin "İşlenemeyen saha kayıtları" listesine iletilir ve sıra devam eder. Daha erken devretmek isteyen teknisyen için, 3 sunucu hatasından sonra kayıtta **"Ofise ilet ve devam et"** düğmesi çıkar (onay sorar). Kayıt silinmez; ofise iletilene kadar "Yeniden gönder" ile aynı tekil kimlikle yeniden denenebilir.
- **Uzun süre gönderilemeyen kayıt:** 12 saatten uzun bekleyen kayıt için teknisyene "3 kayıt hâlâ gönderilmedi, çekimli bir yerde uygulamayı açın" hatırlatması. Uygulama her bağlantıda ofise bekleyen kayıt sayısını bildirir; ofis personel listesinde "telefonda bekleyen 3 kayıt, son görülme 14:20" görür.
- **Çıkış ve güncelleme:** bekleyen kaydı olan kişi uygulamadan çıkış yapmak isterse "3 kayıt gönderilmedi, çıkarsanız kaybolur" uyarısı çıkar ve çıkış için ayrıca onay ister. Uygulama güncellemesi bekleyen kayıtları silmez. *24.12.2026 denetim (mobil-05):* "Çıkış yap" **her zaman** onay sorar (eldivenle yanlış dokunma). Bekleyen kayıtların yanında ofise henüz iletilememiş "işlenemedi" kayıtları ve yarıda bırakılmış formlar (bakım, arıza, tahsilat taslağı) da sayılarıyla yazılır; bu durumda onay düğmesi "Sil ve çık"tır.

#### B.5 Bildirimler

- **Personel:** Aşama 11 ve 12'deki olaylar aynen; yalnız kanal tarayıcı yerine uygulama olur. Kategoriler aynı: **Acil arızalar** (kapatılamaz), **İşlerim**, **Ofis uyarıları**. Android'de her kategori ayrı bildirim kanalıdır; "Acil arızalar" alarm sesiyle gelir.
- **Uygulama ve tarayıcı birlikte:** kişinin telefonunda uygulama bildirimi açıksa aynı bildirim o telefonun tarayıcısına ikinci kez gitmez (bilgisayardaki tarayıcıya gitmeye devam eder).
- **Google servisi olmayan telefon (Karar 8):** uygulama bildirimi alamayan kişiye acil arıza bildirimleri (mahsur kalma, kendisine atanan acil arıza) mesai içinde de SMS olarak gider; ofis personel listesinde "bildirim desteklenmiyor" görünür.
- **Bildirim kapalıysa:** teknisyen ekranında kalıcı kırmızı uyarı ("Acil arıza bildirimi kapalı — açmak için dokunun"); ofis personel listesinde kimin bildiriminin kapalı olduğunu görür (Aşama 11 kuralı uygulamaya da uygulanır).
- **Müşteri (yeni):**

| Olay | Kime | Not |
|---|---|---|
| Arızanız alındı (no ile) | Bildiren | |
| Ekip yolda | Bildiren + bina yöneticisi | Acil, sessiz saati aşar |
| Arıza kapandı / bakım yapıldı (form bağlantısıyla) | Bina yöneticisi; bildiren (kendi arızası için) | |
| Teklif geldi, acil parça onayı bekleniyor | Bina yöneticisi | Ek istekler 1'deki "müşteri telefonuna bildirim" sözü burada karşılanır |
| İş emri: müşteri bekleniyor, teslim edildi | Bina yöneticisi | |
| Etiket süresi yaklaşıyor, denetim randevusu | Bina yöneticisi | |
| Kaydınız onaylandı / onaylanmadı | Kaydolan kişi | Gerekçe yazılmaz |
| Onayınızı bekleyen kayıt var | Bina yöneticisi | |
| Makbuz, ödeme alındı | Bina yöneticisi | |
| Ödeme hatırlatması (ofis elle gönderir, 22.12.2026) | Ödeme yapan bina yöneticisi (uygulamaya giriş yapmış) | Tutar yazmaz; dokununca Hesabım açılır |
| Duyuru (panelden, 22.12.2026) | Hedefteki müşteri kişileri | Kritik acil ve kapatılamaz; dokununca Mesajlar açılır |
| Müşteri mesajına yanıt (22.12.2026) | Konuyu açan müşteri kişisi | İç not bildirim üretmez; dokununca konuşma açılır |

- Müşteri bildirimleri **ücretsizdir**; carinin "SMS gönderilsin" ayarı yalnız SMS'i etkiler, bildirimi etkilemez. Kişi "Bildirim ayarlarım"dan kapatabilir ("ekip yolda" hariç).
- **Sessiz saat** (21:00–08:30) müşteriye giden acil olmayan bildirimlere de uygulanır.
- SMS'in yerine geçmez; firma ayarındaki "Uygulamada bildirimi açık olana SMS gönderme" anahtarı varsayılan kapalıdır (Karar 6).
- **İçerik:** kilit ekranında kişi adı ve telefon görünmez; yalnız bina/asansör adı ve kayıt numarası (Aşama 11 kuralı). Fiyat, tutar, maliyet bildirime hiç girmez.
- Uygulama simgesindeki sayı, okunmamış bildirim sayısıdır.

#### B.6 Giriş, oturum ve telefon kaybı

- Giriş telefon + şifre (değişmez). İlk girişten sonra isteğe bağlı **yüz/parmak iziyle açma**. İki adımlı doğrulama kuralları aynen.
- Oturum 30 gün açık kalır (mevcut kural); teknisyen her sabah şifre girmez. *24.12.2026 denetim (mobil-15):* bugünkü kural "girişten tam 30 gün sonra yeniden giriş"tir. Telefon oturumunun **kullanıldıkça uzaması** (son kullanımdan 30 gün; her gün kullanan usta hiç atılmaz, bildirimi kesilmez) sunucu ayarı olarak hazırdır (`MOBILE_SESSION_SLIDING`), **varsayılan kapalıdır**; açılması proje sahibinin kararını bekler.
- **Telefon kaybolursa / personel ayrılırsa:** ofis mevcut "tüm oturumları kapat" düğmesini kullanır. Telefon bir sonraki bağlantıda oturumun kapandığını görür ve **telefondaki iş verisini siler** (indirilen listeler, bekleyen kayıtlar, fotoğraflar). Ofis kapatmadan önce o telefonda bekleyen kayıt sayısını görür (B.4).
- Uygulama fotoğrafları telefonun galerisine **kaydetmez** (müşteri binası, KVKK); yalnız uygulamanın kendi alanında tutar, gönderilince siler.
- Konum yalnızca uygulama açıkken ve yalnızca belirtilen anlarda alınır (QR, başlat, varış, günü başlat/bitir). **Arka planda konum takibi yoktur** (Aşama 12 kapsam dışı kararı). İzin metni bunu açıkça söyler.

#### B.7 Müşteri kaydı ve hesap silme

- Kayıt yolları web'dekiyle aynı: asansör QR'ı veya davet kodu; onay kuralları aynen (yöneticiyi ofis, diğerlerini yönetici onaylar).
- **Mevcut QR etiketleri değişmez.** Etiket bugünkü web adresini taşır; uygulama yüklüyse uygulamada açılır, değilse web sayfası açılır ve sayfada "Uygulamayı indir" bağlantıları görünür. Oturumsuz kişiye yine yalnız firma adı ve telefonu gösterilir.
- **Hesabımı sil (Apple ve Google zorunlu kılıyor):**
  - Müşteri kullanıcısı uygulamadan hesabını siler: ad, telefon, e-posta **anonimleştirilir**, oturumlar kapanır, bildirdiği arızalar "silinmiş kullanıcı" adıyla kayıtta kalır (iş kaydı silinmez; "kayıt silinmez" kuralıyla uyumlu). Tek bina yöneticisiyse önce "binanız yöneticisiz kalacak" uyarısı çıkar ve ofise bildirim gider.
  - Personel uygulamadan **silme talebi** gönderir; talep ofise düşer. Çalışan kaydı yasal saklama süreleri nedeniyle hemen silinmez; ekranda bu açıkça yazar.
  - Aynı işlem için web'de herkese açık bir "hesap silme" sayfası olur (Google istiyor).
  - Saklama süreleri ve metin avukat teyidine bağlıdır.

#### B.8 Sürüm ve güncelleme

- Ekran metni düzeltmesi gibi küçük düzeltmeler mağaza incelemesi beklemeden **havadan güncelleme** ile gelir; uygulama bir sonraki açılışta yenilenir.
- Kamera, bildirim gibi telefon özelliklerine dokunan değişiklikler mağaza incelemesinden geçer (genelde 1–3 gün).
- Sunucu, desteklenen en eski uygulama sürümünü bilir. Daha eski sürümle gelen kişiye "Lütfen uygulamayı güncelleyin" ekranı çıkar; **bekleyen kayıtlar yine gönderilir**, yalnız yeni iş başlatılamaz.

#### B.9 Yayın planı

1. **İç deneme (2 hafta):** iPhone'da TestFlight, Android'de Google iç test; sahip + 2 teknisyen + 1 gönüllü bina yöneticisi. Gerçek sahada, özellikle çekimsiz makine dairesinde ve gece nöbetinde denenir.
2. Sahibin onayı.
3. **Mağaza yayını** (inceleme için Apple'a ve Google'a test firmasında deneme hesapları verilir: bir teknisyen, bir bina yöneticisi).
4. **Duyuru:** teknisyenlerin telefonuna sahada birlikte kurulum ve bildirim izni; bina yöneticilerine "uygulama çıktı" e-postası ve portalda duyuru şeridi. Toplu tanıtım SMS'i gönderilmez (ticari ileti/İYS, Aşama 11 kararı).

#### B.10 Yetkiler

- Saha ve müşteri ekranları için yeni izin anahtarı **gerekmez**; mevcut izinler ve kapsamlar aynen geçerlidir. Rolde "mobil erişim" işareti kullanılır (sunucuda denetlenir).
- Tek yeni ofis yetkisi: `field.unprocessed` — "İşlenemeyen saha kayıtları"nı görme ve çözme (varsayılan ofis + yetkili).
- Teknisyen kapsamı (ASSIGNED) cari/bina/asansör okumalarında da uygulanır: teknisyen yalnızca bakım teknisyeni, arıza teknisyeni olduğu, açık arızası olan, iş emri ekibinde olduğu veya denetim randevusu olan asansörleri okur. Havuzdaki arızanın asansörü, arıza açıkken okunabilir.

#### B.11 Raporlar

Yeni rapor yok. Ofis için iki küçük liste: **Telefonlar** (personel, uygulama sürümü, son görülme, bildirim açık mı, bekleyen kayıt sayısı) ve **İşlenemeyen saha kayıtları**. Müşteri tarafında uygulamayı kullanan yönetici sayısı Ayarlar > Mesajlar ekranında tek satır (SMS tasarrufunu görmek için).

#### Kullanıcı hikâyeleri

1. **Teknisyen olarak**, telefonum ceplikteyken ve ekran kilitliyken mahsur kalma arızasında telefonumun çalmasını istiyorum ki içerideki insanı bekletmeyeyim.
2. **Teknisyen olarak**, çekim olmayan makine dairesinde bu ayın bakım listesini ve asansörün kontrol listesini açabilmek istiyorum ki dışarı çıkıp çekim aramayayım.
3. **Teknisyen olarak**, çekimsiz yerde çektiğim fotoğrafların ve imzanın telefon kapansa bile kaybolmamasını istiyorum.
4. **Teknisyen olarak**, karanlık makine dairesinde QR'ı fenerle hızlıca okutmak istiyorum.
5. **Teknisyen olarak**, gönderemediğim kayıtları tek ekranda görmek ve gönderildiklerinden emin olmak istiyorum.
6. **Teknisyen olarak**, her sabah şifre yazmadan parmak izimle girmek istiyorum.
7. **Ofis personeli olarak**, sahadan acil parça talebi geldiğinde telefonumdan fiyatlayıp müşteriye gönderebilmek istiyorum ki teknisyen binada beklemesin.
8. **Ofis personeli olarak**, bir teknisyenin telefonunda gönderilmemiş kayıt olup olmadığını görmek istiyorum ki "bakım yapıldı mı" diye boşuna aramayayım.
9. **Yetkili olarak**, işten ayrılan personelin telefonundaki iş verisinin silinmesini istiyorum.
10. **Yetkili olarak**, izin, avans ve harcama taleplerini telefondan tek dokunuşla onaylamak istiyorum.
11. **Bina yöneticisi olarak**, gelen teklifi telefonuma düşen bildirimden açıp onaylamak istiyorum.
12. **Bina yöneticisi olarak**, binamın bakımı yapıldığında ve arıza kapandığında haber almak istiyorum.
13. **Sakin olarak**, asansörde biri mahsur kaldığında uygulamadan tek dokunuşla bildirmek ve "ekip yolda" haberini görmek istiyorum.
14. **Sakin olarak**, asansördeki QR'ı okutup uygulamadan kayıt olmak istiyorum.
15. **Müşteri olarak**, istersem hesabımı ve kişisel bilgilerimi uygulamadan silebilmek istiyorum.

#### Kabul kriterleri (Verildiğinde / o zaman)

1. **Verildiğinde** teknisyenin telefonu kilitli ve uygulama kapalı, **portaldan "içeride mahsur var" arızası açıldığında**, **o zaman** telefonda sesli acil bildirim çıkar; dokununca uygulamada arıza ekranı açılır. Android'de "Acil arızalar" kanalına rahatsız etme izni verilmişse sessiz modda da çalar.
2. **Verildiğinde** teknisyen hem uygulamayı hem aynı telefonun tarayıcısında web'i kullanıyor, **yeni arıza bildirimi gittiğinde**, **o zaman** telefona tek bildirim gelir, iki kez gelmez.
3. **Verildiğinde** teknisyen sabah çekimli yerde uygulamayı açtı, **çekimsiz makine dairesinde asansörün QR'ını okuttuğunda**, **o zaman** asansör açılır, bakım başlatılır ve kontrol listesi gelir; yanıtta ve telefondaki veride hiçbir fiyat yer almaz.
4. **Verildiğinde** teknisyen çekimsiz yerde 2 bakım formunu 3'er fotoğrafla tamamladı ve telefonu kapattı, **telefon açılıp çekim geldiğinde**, **o zaman** iki kayıt birer kez gönderilir; fotoğraflar eksiksiz gelir; aynı kayıt tekrar gönderilirse ikinci kez yazılmaz.
5. **Verildiğinde** makine dairesinde uydu konumu alınamıyor ama teknisyen 6 dakika önce bina girişinde konum aldı, **bakımı başlattığında**, **o zaman** o konum kullanılır ve kayıt "önceki konum" olarak işaretlenir; 10 dakikadan eski konum kullanılmaz.
6. **Verildiğinde** teknisyen çekimsiz, **havuzdaki arızada "Üstlen"e bastığında**, **o zaman** işlem yapılmaz ve "Üstlenmek için çekim gerekli — ofisi arayın" yazar.
7. **Verildiğinde** teknisyen çevrimdışı bakım formunu doldururken ofis o bakımı "revizyonda" gerekçesiyle kapattı, **form gönderildiğinde**, **o zaman** kayıt kaybolmaz; teknisyende "işlenemedi" görünür, kayıt fotoğraflarıyla "İşlenemeyen saha kayıtları" listesine düşer ve ofise bildirim gider.
8. **Verildiğinde** telefonda 3 gönderilmemiş kayıt var, **teknisyen çıkış yapmak istediğinde**, **o zaman** "3 kayıt gönderilmedi, çıkarsanız kaybolur" uyarısı çıkar ve ayrıca onay istenir.
9. **Verildiğinde** telefonda 12 saatten uzun bekleyen kayıt var, **o zaman** teknisyene bir kez hatırlatma gider; ofis personel listesinde bekleyen kayıt sayısını ve son görülme zamanını görür.
10. **Verildiğinde** ofis bir teknisyenin tüm oturumlarını kapattı, **telefon bir sonraki bağlantıda**, **o zaman** oturum kapanır ve telefondaki indirilmiş listeler, bekleyen kayıtlar ve fotoğraflar silinir.
11. **Verildiğinde** rolün "mobil erişim" işareti kapalı, **kişi uygulamaya giriş yapmaya çalıştığında**, **o zaman** giriş reddedilir ve açıklama gösterilir; web girişi etkilenmez.
12. **Verildiğinde** teknisyen A asansörünün bakım teknisyeni değil, A'da açık arızası, iş emri veya randevusu yok, **A'nın kartını veya binasını istediğinde**, **o zaman** 404 alır; telefona indirilen veride A yoktur.
13. **Verildiğinde** bina yöneticisinin telefonunda uygulama yüklü ve bildirimi açık, **ofis teklifi gönderdiğinde**, **o zaman** yöneticiye uygulama bildirimi gelir; dokununca teklif uygulamada açılır ve onaylanabilir. Karar 6'ya göre SMS de bugünkü kurallarla gider.
14. **Verildiğinde** sessiz saat 21:00–08:30, **22:15'te bakım formu sunucuya ulaştığında**, **o zaman** yöneticiye "bakım yapıldı" bildirimi 08:30'da gider; aynı saatte "ekip yolda" bildirimi hemen gider.
15. **Verildiğinde** müşteri bildirimi gönderiliyor, **o zaman** bildirim metninde kişi adı, telefon, fiyat, tutar ve iç not yer almaz.
16. **Verildiğinde** uygulama yüklü bir telefonla asansördeki mevcut QR okutuldu, **o zaman** uygulama açılır; uygulama yoksa bugünkü web sayfası açılır ve "Uygulamayı indir" bağlantıları görünür. Oturumsuz kişi yalnız firma adı ve telefonunu görür.
17. **Verildiğinde** sakin "Hesabımı sil" dedi ve onayladı, **o zaman** adı, telefonu ve e-postası anonimleşir, oturumları kapanır, bildirdiği arızalar "silinmiş kullanıcı" adıyla kalır; aynı telefonla yeniden kayıt olabilir.
18. **Verildiğinde** binanın tek onaylı yöneticisi hesabını silmek istedi, **o zaman** "binanız yöneticisiz kalacak" uyarısı çıkar; silerse ofise bildirim gider.
19. **Verildiğinde** sunucu en eski desteklenen sürümü yükseltti, **eski sürümlü telefon bağlandığında**, **o zaman** "Lütfen güncelleyin" ekranı çıkar; telefondaki bekleyen kayıtlar yine gönderilir.
20. **Verildiğinde** teknisyen bildirim iznini vermedi, **o zaman** uygulamanın üstünde kalıcı "Acil arıza bildirimi kapalı" uyarısı görünür ve ofis personel listesinde bu kişi işaretli görünür.
21. **Verildiğinde** ofis personeli uygulamada acil parça talebini açtı, **fiyatlayıp "Teklifi gönder" dediğinde**, **o zaman** web'deki talep ekranıyla aynı sonuç oluşur (aynı kurallar, aynı bildirimler); teknisyen rolündeki kullanıcı bu ekrana erişemez (403).
22. **Verildiğinde** uygulamada çekilen fotoğraf, **o zaman** telefonun galerisinde görünmez; kayıt gönderilince uygulamanın alanından da silinir.

#### Kapsam dışı

- Ofisin uzun işlerinin uygulamaya özel yeniden yapılması: teklif hazırlama, sözleşme, stok yönetimi, cari/tahsilat yönetimi, raporlar, yönetim paneli, ayarlar (web'de açılır).
- iPad/tablet için ayrı tasarım (uygulama yalnız telefon; iPad'de büyütülmüş telefon görünümü). Bu sayede mağazaya iPad ekran görüntüsü de gerekmez. *24.12.2026 denetim (mobil-14):* karar değişmedi (tablet düzeni ayrı bir karar bekliyor); yalnız geniş ekranda içerik boydan boya uzamasın diye içerik sütunu en çok 720 px genişlikte ortalanır.
- Apple Watch, CarPlay, ana ekran araçları (widget).
- Arka planda sürekli konum takibi, rota kaydı.
- Huawei AppGallery yayını ve Huawei bildirim servisi (Karar 8; ileride değerlendirilir).
- Her firmaya ayrı adlı/logolu uygulama (ileride satış aşamasında; şimdilik tek "Artlift" uygulaması).
- Uygulama içi satın alma, abonelik; uygulama içinde kart bilgisi alınması (ödeme iyzico sayfasında kalır).
- Müşteriyle sohbet/mesajlaşma, sesli arama kaydı, otomatik sesli arama.
- NFC etiket okuma.
- Ofis ve müşteri ekranlarının çevrimdışı çalışması.
- Müşterilere toplu tanıtım bildirimi/kampanya (ticari ileti, İYS).

#### Ar-Ge tur 6: telefon uygulaması web saha ekranıyla eşit (19.12.2026)
Teknisyenin telefon uygulaması, web saha ekranında olan her saha işini yapar; iş kuralları sunucuda ortaktır:
- **İmza:** bakım ve arıza kapanışında parmakla imza; "İmzalayanın adı" imzanın üstünde. İmza varsa ad zorunlu (en az 2 harf); imza yoksa açıklama isteğe bağlı ve yöneticiye form bağlantısı SMS ile gider (web ile aynı). İmza taslakta saklanır, uygulama kapansa da kaybolmaz.
- **Bakım formu:** web gibi gruplu kontrol listesi (grup sayacı, yalnız sıradaki grup açık, "Kalan N madde uygun", "Eksik maddeye git"), düğme sırası web ile aynı (✗ ✓ –), alta yapışık "Bakımı tamamla" ve eksik bilgisi; bitince "Sıradaki bakım → QR ile başla".
- **Tek başlatma:** QR zorunluysa bakım kartından kamera doğrudan açılır, doğru etiket okununca bakım kendiliğinden başlar; ikinci "Bakımı başlat" yok. Başka asansörün etiketi okunursa uyarır.
- **Parça seçici:** arama boşken araçtaki parçalar ve "araçta N adet"; miktar "– 1 +"; Türkçe ekli kelimeyi bulur (kontak → kontağı).
- **Arıza ekranı:** bildiren kişi ve telefonu (yoksa bina yöneticisi) + Ara; sunucudaki parça talepleri (durum, kalemler, kendi fiyatlanmamış talebinde "Geri çek"; fiyat görünmez); "Sonra döneceğim" en üstte; zorunlu seçimler madde listesinden önce. Başka arızada sahadayken yeni arızaya giderken önceden uyarır; o arızada parça bekleniyorsa tek dokunuşla "Sonra döneceğim + buna geç".
- **Bugün:** en üstte Günü başlat / Günü bitir (çekimsizde kuyruğa girer); arıza kartında Ara + Yol tarifi; bakım kartında plan günü ve "Gecikti".
- **QR:** QR atlama yetkisi olmayan teknisyende "Kodu elle yaz" gizlidir, yerine "QR okunmuyor mu? Ofisi ara".
- **Tahsilat al** (yalnız `payment.collect`): web saha formuyla aynı; çekimsizde kuyruğa girer. Bugün, Ben, bakım ve arıza bitişinden açılır.
- **Arıza aç** (teknisyen): kısa form; önce kendi asansörleri, "Asansör çalışıyor mu?", "Ben bakıyorum" seçili. Numara sunucuda üretildiği için çekim ister.
- Ben sekmesinde Araç stoğum, İzin iste, Harcama gir ayrı düğmeler; dokunma alanları en az 44 px.
- Web saha arıza ekranında "Yola çıktım" sonrası rozet "Yolda" olur; başka arızada sahada uyarısı web'de de vardır.
- Sonraki tura kalanlar (23.12.2026'da yapıldı, aşağıdaki "Ar-Ge tur 6 kalanları"): mahsur arızada "Yolcular kurtarıldı" + saat, QR okunmuyorsa "ofisten izin iste", onaylanan parçaların kapanış formuna hazır gelmesi, kural kaynaklı retlerin ofise "işlenemeyen kayıt" olarak düşmemesi.

#### Ar-Ge tur 6 kalanları (23.12.2026, Cenk: "bana kalan her şeyi bitir")
Yeni saha özellikleri önce telefon uygulamasındadır; web saha ekranı aynı işi yedek olarak yapar. Kurallar sunucuda ortaktır.

**1. Mahsur arızada "Yolcular kurtarıldı" ve saati**
- Yalnız mahsur kalma (`trapped`) arızasında, arıza açıkken (havuzda, atanmış veya sahada). Teknisyen uygulamada ve web saha arıza ekranında "Yolcular kurtarıldı" düğmesine basar; onay sorulur. Saat telefonun işlem anıdır (çekimsizde kuyruğa girer, saat yine basılan andır); sunucu saati arızanın açılışından önce ya da şimdiden sonra olamaz (sınıra çekilir).
- Kim işaretler: arızanın **atanan teknisyeni** (yalnız kendi arızası; başkasınınkinde 404) ya da ofis (`fault.assign`; ör. yolcuları itfaiye/bina görevlisi çıkardıysa ofis telefonla öğrenip işaretler). Başka teknisyen ve müşteri işaretleyemez.
- Bir kez işaretlenir; ikinci basış ilk saati korur. Geri alma yok (yanlışlıkla basılırsa ofis iç nota yazar).
- Kurtarma işaretlenince mahsur tekrar uyarıları (uygulama bildirimi) ve "üstlenilmedi" SMS'i durur. Arıza mahsur arıza olarak kalır (rozet "Mahsur · kurtarıldı"); hedef süre ve sıra değişmez.
- Ofise uygulama bildirimi: "AR-… yolcular kurtarıldı" (`fault.assign` sahiplerine, işaretleyen hariç). SMS gitmez.
- Ofis arıza ayrıntısında zaman çizelgesinde "Yolcular kurtarıldı · saat · kim" satırı (açılıştan geçen süreyle); işlem geçmişine "Yolcular kurtarıldı" yazılır.
- Portal (bina yöneticisi ve arızayı gören diğer müşteri rolleri): arızanın zaman çizelgesinde "Yolcular kurtarıldı" satırı ve saati. Teknisyen adı bu satırda yazmaz.

**2. QR okunmuyorsa "Ofisten izin iste"**
- Yalnız firma ayarında "QR zorunlu" açıkken ve kişide QR atlama yetkisi (`maintenance.skip_qr`) yokken görünür; bakım başlatma ve arızaya varışta, "Kodu elle yaz"ın yerinde: "QR okunmuyor mu? Ofisten izin iste" (yanında "Ofisi ara").
- Teknisyen nedeni seçer: **Etiket yok**, **Etiket bozuk / okunmuyor**, **Kamera çalışmıyor**; isteğe bağlı kısa not. Çekim ister (ofisin cevabı da çekimle gelir).
- İstek ofise uygulama bildirimi olarak gider ve **Onaylar** kutusunda "QR izni" satırı olarak düşer: kişi, asansör, iş (bakım / AR-…), neden, kaç dk önce; tek dokunuşla **Onayla** / **Reddet** (ret nedeni isteğe bağlı). Onaylayan: bakım yönetim yetkisi olan ofis (`maintenance.manage`); teknisyen onaylayamaz (403).
- Onaylanınca teknisyene bildirim gider; ekranında "Ofis izin verdi → QR'sız başlat" çıkar. İzin **tek seferliktir**, yalnız o kişi, o asansör ve o iş (bakım ya da o arıza) için, onaydan sonra **12 saat** geçerlidir. Kullanılınca biter; ikinci başlatma yine QR ister. Başlatma çekimsizde kuyruğa girebilir (izin bir kez alınmışsa).
- Konum kuralı değişmez: "Konum zorunlu" açıksa izinli başlatma da binada olmayı ister.
- Aynı kişi aynı iş için bekleyen istek varken yeni istek açamaz (aynısı döner). Reddedilirse yeniden isteyebilir.
- Ofis kayıtta görür: bakım/arıza ayrıntısında "QR'sız başlatıldı · ofis izniyle (neden, onaylayan)"; bakım raporlarındaki "QR'sız" sayısına girer.

**3. Onaylanan parçalar kapanış formuna hazır gelir (telefon)**
- Web saha ekranındaki kural telefona da gelir: arızada onaylanan parça talebinin (ve arızadan açılıp onaylanan teklifin) malzeme kalemleri "Kullanılan parçalar" listesine miktarıyla hazır eklenir; teknisyen miktarı değiştirir veya çıkarır. Her onay bir kez eklenir (teknisyen çıkardıysa geri gelmez); form açıkken onay gelirse paket yenilenince eklenir. Fiyat yoktur.

**4. Kural retleri ofise "işlenemeyen kayıt" olarak düşmez**
- Sorun (Ar-Ge tur 6, hata 1): teknisyenin başka arızada sahadayken bastığı "Sahaya vardım" sunucuda kural gereği reddediliyor ("Sahada devam eden başka arızanız var") ve kayıt ofise "işlenemeyen kayıt" olarak gidiyordu. Ofisin yapacağı bir şey yok; düzeltmeyi teknisyen yapar.
- Kural: **form taşımayan saha işlemleri** (bakım başlatma, arızaya varış, gördüm, yola çıktım, sonra döneceğim, yolcular kurtarıldı, ilk konum kaydı, günü başlat/bitir) iş kuralı yüzünden reddedilirse kayıt ofise iletilmez. Teknisyen ret sebebini ve **ne yapacağını** görür (ör. "AR-0009'da sahadasınız: önce orada Sonra döneceğim'e basın", "QR okutun ya da ofisten izin isteyin", "Binaya yaklaşın"). Kayıt Gönderimler'de "Sizin düzeltmeniz gerekiyor" olarak durur, kaldırılabilir.
- **Form taşıyan kayıtlar** (bakım formu, arıza kapanışı, parça talebi, iş emri kaydı, denetim, tahsilat, harcama, zimmet imzası) reddedilirse her zaman ofise gider (veri kaybolmasın).
- Bilinmeyen hata kodları ve yetki/bulunamadı (403/404) hataları da ofise gider (gerçek hata sayılır).
- Eski uygulama sürümü kural retlerini yine gönderirse sunucu kaydı saklar ama "kapalı (kural reddi)" olarak yazar; ofis listesine ve bildirimine düşmez.

#### Ar-Ge tur 7 (hızlı kazanımlar, 19.12.2026)
- Cari/Bina/Portal: Yeni bina caridan ön dolar: il, ilçe, yönetici adı (carinin yetkilisi) ve telefonu; ilk binada ad ("Yönetimi" eki atılarak) ve adres de gelir. Yalnız boş alan doldurulur, kullanıcı hepsini değiştirebilir.
- Cari/Bina/Portal: Cari kartında **Açık arızalar** kartı (24.12.2026'dan beri giderilmiş arızalar ayrı kart değil, "İş geçmişi"nin "Arızalar" grubunda): numara, durum, mahsur/acil işareti, bina–asansör, açılış zamanı; satır arızaya gider. Yalnız arıza listesini görme yetkisi olan görür.
- Cari/Bina/Portal: Firma ayarlarına **Gece / nöbet hattı** numarası eklendi. Mesai saatleri dışında (Ayarlar > Mesai saatleri; tatil günleri dahil) portaldaki "Firmayı ara" bu numarayı arar; boşsa firma telefonu. Firma telefonu boşsa Ayarlar'da ve ayar yetkisi olanın ana sayfasında küçük uyarı çıkar.
- Cari/Bina/Portal: Teknisyenin hızlı oluştur (+) menüsünde en üstte "Bakım başlat (QR)".
- Cari/Bina/Portal: Geri dönülmez işlemler (teklif iptali, sözleşme feshi, cari/bina/asansör arşivleme, cari pasife alma, personel pasife alma, iş emri iptali, arıza iptali) kırmızı yazılı çerçeveli düğmedir, başlıktaki işlemlerin sonunda ince bir çizgiyle ayrı durur ve hepsi aynı onay penceresini kullanır (uyarı ikonu, soru başlığı, "Vazgeç", kırmızı onay). Personel pasife almaya onay penceresi eklendi.
- **Teklif: taslak PDF'i "TASLAK" işaretlidir.** Gönderilmemiş (taslak) teklifin PDF'inde her sayfanın üstünde kırmızı "TASLAK: Bu teklif henüz gönderilmedi; fiyatlar kesin değildir." şeridi ve sayfanın ortasında soluk, çapraz "TASLAK" filigranı bulunur. Gönderilmiş, onaylı, reddedilmiş vb. teklifin PDF'inde yoktur (eskisi gibi).
- **Teklif: gönderim ve karar pencerelerinde tutar.** "Gönder"e basınca her zaman onay penceresi açılır (SMS gidecekse numara da yazar); "Müşteri kararını işle" penceresinde de en üstte teklif numarası, cari ve **genel toplam** (para birimiyle; tevkifat varsa ayrıca KDV dahil toplam, KDV eklenmeyen caride "KDV eklenmez") görünür. Tutar sunucunun hesapladığı değerdir. İç maliyet/kâr bu kutuda yoktur.
- **Teklif: "Kopyala".** Teklif detayında (her durumda) "Kopyala" düğmesi, `quote.create` (ve `quote.read`) izniyle. Onaydan sonra yeni bir **taslak** açılır ve düzenleme sayfasına gidilir. Yeni teklif sunucuda yeni numara alır (revizyon değil, ayrı teklif); tarih bugündür, geçerlilik süresi firma varsayılanıdır. Kopyalananlar: tür, cari, bina, asansörler, konu, müşteriye not, şartlar, kalemler (fiyat, miktar, indirim, KDV ve iç maliyet olduğu gibi; malzeme kartından yeniden fiyat çekilmez), genel indirim, tevkifat, EN 81-20 maddeleri ve müşteriye ait işler. KDV ekleme ayarı carinin bugünkü ayarından gelir. Kopyalanmayanlar: durum, gönderim/geçerlilik tarihi, müşteri kararı ve imzalı belge, sipariş/teslim, arıza bağlantısı, sözleşme/yenileme ve iş emri bağlantısı, acil parça talebi. Arşivlenmiş asansör, bina veya malzeme bağlantısı kopyada düşer (kalem adıyla kalır); arşivlenmiş caride kopya açılmaz. Aday müşterinin (asansörsüz) teklifi de kopyalanır. Kaynak teklif değişmez. İşlem geçmişine "Teklif kopyalanarak yeni taslak açıldı" (kaynak numarasıyla) yazılır. Başka cari/binaya kopyalama ayrıca seçenek olarak yoktur: kopya taslakta cari ve asansörler değiştirilir.
- **Arama/Bildirim/İşlem geçmişi: genel arama (Ctrl+K).** Cari, asansör, arıza ve teklife ek olarak **iş emri** (numara, başlık, cari, bina), **sözleşme** (numara, cari; "SZL-2026-0001" artık sözleşmenin kendisini bulur), **bina**, **personel** (ad, telefon) ve **malzeme** (kod, ad, barkod) aranır. Her tür kişinin okuma izniyle ve veri kapsamıyla aranır (sunucuda tek arama ucu): teknisyen yalnız kendi kapsamındaki binaları ve ekibinde olduğu iş emirlerini görür; sözleşme, personel ve malzeme izni olmayan bu türleri hiç görmez. Müşteri tarafı roller (bina yöneticisi, görevli, sakin) bu ucu kullanamaz. Kutu boşken **"Son açtıklarım"** (bu tarayıcıda, son 8 kayıt) listelenir. Menüde durmayan sayfalar da sayfa sonucu olarak bulunur, yetkiye göre: Profilim, Bildirim tercihlerim, Tüm bildirimler, Mesaj şablonları, QR etiketi yazdır, Hazırlanan dosyalarım, Yedekler, Veri temizliği.
- **Arama/Bildirim/İşlem geçmişi: bildirimler.** Yeni **"Tüm bildirimler"** sayfası (`/notifications`; menüde yok, zildeki **"Tümünü gör"** ve Ctrl+K ile açılır): eski bildirimler sayfa sayfa, "Yalnız okunmamışlar" süzgeci (adreste kalır), "Tümünü okundu say". Müşteri tarafı kişi de kendi bildirimlerini görür. **Stok bildirimleri tıklanır:** "Stok eksiye düştü" tek malzemedeyse malzemenin sayfasına, birden çok malzemede deponun sayfasına gider; bağlantısı olmayan bildirime dokununca da okundu sayılır. **Aynı işin tekrarları birleşir:** aynı türden ve aynı kayda ait bildirimler (kayıt yoksa aynı metin) 1 saat içinde art arda geldiyse zilde ve listede tek satırda "×3" gibi gösterilir; satıra dokununca hepsi okundu sayılır (kayıtlar ayrı ayrı saklanmaya devam eder).
- **Arama/Bildirim/İşlem geçmişi: işlem geçmişi.** Süzgeçler: **kişi**, **tarih aralığı** (Türkiye günü) ve **kayıt numarası** (arıza, bakım, teklif, sözleşme, iş emri, denetim, stok hareketi, tahsilat, cari hareket, izin, avans, harcama, zimmet numarası; asansör, malzeme ve cari kodu). Süzgeçler adreste kalır. **"Excel'e aktar"** diğer listelerle aynı altyapıyla (Türkçe sütun adları, Bilgi sayfası, indirme geçmişine yazılır); hem işlem geçmişi izni (`audit.read`) hem Excel izni (`report.export`) gerekir. Eylem adları ve kayıt türleri Türkçe gösterilir; çevirisi olmayan eylem eklenirse test başarısız olur.

### Kullanıcı denemesi düzeltmeleri (18.12.2026)

8 kişilik kullanıcı denemesinde bulunan hatalar düzeltilirken netleşen kurallar:
- **İşçilik maliyeti birim başınadır:** teklif satırında iç maliyet = adet × birim maliyet + adet × birim işçilik maliyeti. Mevcut teklifler bu kurala göre yeniden hesaplandı. Maliyet/kâr müşteriye ve PDF'e hiç girmez (değişmedi).
- **Aynı ayın bakım borcu:** bakım tamamlanınca o ayın bakım borcu otomatik yazılır. Ofis aynı ay için elle bakım borcu girerse uyarı çıkar, onaylanırsa yazılır; aynı dönem için ikinci elle bakım borcu onayla da yazılmaz.
- **Sakin gizliliği:** ~~sakin, binadaki başkalarının arıza açıklamasını ve arıza PDF'ini görmez~~ — 19.12.2026'da Cenk'in kararıyla değişti, bkz. "Sakin görünürlüğü (19.12.2026)": sakin binasındaki tüm arızaları açıklamalarıyla ve formlarıyla görür; başka bildirenin adı ve telefonu görünmez. Müşteri tarafı kullanıcılar personel ve ayar uçlarına erişemez.
- **Müşteri bildirimleri** her zaman portal sayfasına açılır (personel sayfasına değil).
- **QR ile varış:** teknisyenin o asansörde atanmış açık arızası varsa QR okutunca önce arızaya varış önerilir; bakım başlatmak ayrıca onay ister.
- **EN81-20 maddeleri** teklif kalemine kimlikle bağlıdır; kalem silinince bağlı maddeler düşer.
- **Ofisin açtığı arızada müşteriye SMS (proje sahibi kararı, 18.12.2026 10:01):** ofisin telefonla alıp panelden açtığı arızada bina yöneticisine kısa "arızanız alındı" SMS'i gider; SMS sayısı artar. Yönetici telefonu yoksa, arıza portaldan bildirildiyse veya mahsur kalma arızasıysa gitmez; firma mesajı Mesaj metinleri ekranından kapatabilir. Ayrıntı: Aşama 11 B.2 istisnası.

### Gizlilik ve iç kontrol turu (19.12.2026, Ar-Ge incelemesi; proje sahibi onayı)

- **Müşteri tarafı yalnız portalı kullanır:** bina yöneticisi, görevli ve sakin web'de yalnız portal ve profil sayfalarını açar; personel sayfası (/me) ve diğer adresler "yetkiniz yok" ekranı gösterir. Sunucuda portal ve ortak uçlar (profil, oturumlar, bildirimler, cihaz kaydı, hesap silme) dışındaki her uç müşteri tarafına 403 döner; müşteri rolüne yanlışlıkla personel izni verilse de yok sayılır.
- **Sakin ve formlar (19.12.2026 Cenk kararıyla güncellendi):** sakin binasındaki tüm bakım ve arıza formlarını (PDF) açar, yalnız kendi bildirdiklerini değil. Sakine giden formda teknisyen ve imzalayanın adı ekrandaki gibi kısaltılır ("Emre K."). Yönetici ve görevli formları tam haliyle açar.
- **Ofisin iç notu ayrı alandır:** arıza kaydında "İç not (müşteri görmez)" alanı açıklamadan ayrıdır; ofis yazar ve düzenler (işlem geçmişine yazılır). İç not portala, forma (PDF), aylık özete ve SMS'e hiç girmez. Arıza açıklaması müşteri tarafına görünmeye devam eder (yönetici, görevli ve sakin binadaki tüm arızaların açıklamasını görür; 19.12.2026). Önceden açıklamaya yazılmış iç notlar kendiliğinden ayrılmaz.
- **Kendi talebini onaylama yok:** kişi kendi izin, avans ve harcama talebini onaylayamaz/reddedemez; kendi mesai kaydını elle giremez, düzeltemez, tahmini çıkışını onaylayamaz. Bu kural firma sahibi (Yetkili) dahil herkese uygulanır; kendi talebi onay kutusunda görünmez, başka bir yetkili karar verir. Ekranda Onayla/Reddet yerine "Kendi talebinizi başka bir yetkili onaylamalı." yazar. Talep sahibi bekleyen talebini geri çekebilir.

### Sakin görünürlüğü (19.12.2026, proje sahibi kararı)

> Cenk'in isteği (19.12.2026, kendi sözleriyle): "Apartmanda oturan apartman sakininin şunları görüntülemesini istiyorum: asansörün arızalarını, bakımlarını, asansörün ekstresini de görebilsin. Ne kadar borcu var, yönetici ne kadar ödeme yapmış, biz ne faturalar kesmişiz şeklinde. Bakım formlarını ya da arıza formlarını sadece kendi açtığı değil, apartman sakini bunları görebilecek, arıza bildirebilecek."

Bu karar 18.12 kullanıcı denemesindeki "sakin yalnız kendi arıza açıklamasını görür" kuralını ve 19.12 gizlilik turundaki "sakin bakım formunu açamaz, arıza formunu yalnız kendi arızasında açar" kuralını değiştirir:
- **Arızalar:** sakin binasındaki tüm arızaları açıklamalarıyla görür ve arıza bildirebilir (değişmedi). Arızayı **başka biri** bildirdiyse bildirenin adı ve telefonu sakine görünmez; kendi bildirdiğinde "sizin bildiriminiz" işareti kalır.
- **Bakımlar ve formlar:** sakin tüm bakımları ve binasındaki tüm bakım ve arıza formlarını (PDF) açar. Sakine giden formda teknisyen ve imzalayanın adı kısaltılır ("Emre K."). Yönetici ve görevli formları tam haliyle açar.
- **Ekstre (Hesabım):** sakin bakiyeyi, hareketleri (fatura numaralı borçlar ve yöneticinin ödemeleri), makbuzları ve ekstre PDF'ini yöneticinin gördüğü müşteri görünümüyle aynen görür. Koşullar: bina kartındaki "Sakinler hesap ekstresini görsün" ayarı açık (**varsayılan açık**; mevcut binalar da açıldı, ofis bina kartından kapatabilir) Birden çok binası olan caride (site) sakin, kendi binasının ayarı açıksa **tüm carinin** (sitenin) ekstresini görür (19.12.2026 Cenk kararı); bu caride tek bina yöneticisinin görmeme kuralı değişmedi. Sakin online ödeme yapmaz; "Öde" düğmesi ve havale (IBAN) bilgisi gösterilmez — ödeme yöneticinin işidir.
- **Görevli (kapıcı):** binadaki arızaları ve bakımları görür, arıza bildirir; arıza ve bakım formlarını önceki gibi tam haliyle açar. Ekstreyi, bakiyeyi ve makbuzları hiç görmez (19.12.2026 Cenk: "hesap kitap işleri onu ilgilendirmiyor").
- **Değişmeyenler:** maliyet, kâr, iç not, teklif fiyatları ve personel bilgisi hiçbir müşteri rolüne gitmez. Sakin ve görevli teklif görmez. Aylık özet yalnız yöneticiye yöneliktir; sakin ve görevli görmez (B.8). "Parça onayı bekleniyor" sakinde "Arızalı" görünmeye devam eder. Makbuz bildirimi (uygulama içi) yalnız ödeme yapan yöneticiye gider; sakine her tahsilatta bildirim gitmez.

### İlk işlemde konum kaydı (19.12.2026, proje sahibi isteği)

> Sahibin isteği: asansöre ilk kez işlem için gidildiğinde (bakım, arıza, iş emri varışı) QR okutulduktan veya kod girildikten sonra küçük bir pencere çıkar, o anki konumu "asansörün konumu" olarak kaydettirir; kaydedilmeden işleme başlanamaz. Konum bir kez kaydedildikten sonra hiçbir personele bir daha sorulmaz; herkes konuma dokunup yol tarifi alabilir. Bu karar 08.12'deki "konumu olmayan binada ilk konum sessizce binaya yazılır" kuralının yerine geçer.

- **Konum nereye yazılır:** binaya. Aynı binadaki bütün asansörler bu konumu kullanır, yani aynı binanın ikinci asansöründe pencere çıkmaz. Asansör ekranında "Konum" ve "Yol tarifi" bu konumu gösterir.
- **Ne zaman çıkar:** saha ekranında QR okutulduktan ya da kod girildikten hemen sonra, binada konum yoksa. Bakım, arıza ve iş emri varışı için aynıdır. Pencere kapatılamaz: iki seçenek vardır, "Konumu kaydet" ve "Vazgeç". Vazgeç denirse işlem başlamaz.
- **Doğruluk:** konum otomatik alınır ve pencerede haritada gösterilir. Telefonun bildirdiği doğruluk **50 metreden iyi** olana kadar "Konumu kaydet" düğmesi kapalı kalır, ekranda "konum iyileştiriliyor" yazar. 30 saniyede 50 metreye inmezse "Bina kapısına ya da açık alana çıkıp tekrar deneyin" uyarısı çıkar. Makine dairesinde son 10 dakikada alınmış iyi konum kullanılabilir (Aşama 14 "önceki konum" kuralı).
- **Kaçış:** telefonun konumu hiç çalışmıyorsa ofis mevcut "Konum zorunlu" anahtarını geçici kapatır. Anahtar kapalıyken pencere çıkmaz, işlem konumsuz başlar ve binanın konumu boş kalır; bir sonraki gidişte yine sorulur.
- **Ofisten düzeltme:** bina ekranında (kayıt düzenleme yetkisiyle) konum elle düzeltilebilir ya da "Konumu sıfırla" ile silinebilir. Sıfırlanırsa bir sonraki saha işleminde pencere yine çıkar. Her konum kaydı, düzeltme ve sıfırlama işlem geçmişine kimin, ne zaman, hangi iş sırasında yaptığıyla yazılır.
- **Mesafe denetimi:** değişmez. Konumu olan binada "binada / binadan uzak" kontrolü (150 m ayarı ve "Konum zorunlu") eskisi gibi çalışır.
- **Telefon uygulaması:** aynı kural uygulamada da geçerlidir (Aşama 14 "uygulama yeni kural icat etmez").

### Saha işleyiş düzeltmeleri (19.12.2026, Ar-Ge saha taraması)

Ar-Ge saha taramasında (arıza, bakım, nöbet, portal, asansör kartı) bulunan hatalar düzeltilirken netleşen kurallar:
- **Liste yüklenemezse "kayıt yok" denmez:** arıza, bakım, cari, teklif ve diğer listeler sunucu hata verince açık bir hata kutusu ("Liste yüklenemedi") ve **Tekrar dene** düğmesi gösterir; liste ekrandayken arka plan yenilemesi başarısız olursa üstte "bilgiler güncel olmayabilir" şeridi çıkar. Arıza ayrıntısında "bulunamadı" yalnız kayıt gerçekten yoksa yazar.
- **Geciken bakım ay dönümünde kaybolmaz:** önceki aylardan kalan, yapılmamış bakım içinde bulunulan ayın bakım listesinde, "Bakımlarım"da ve teknisyen yükünde **"Gecikti"** olarak görünür; satırda kendi ayı yazar ("Kasım bakımı, yapılmadı"). Kayıt kendi ayına aittir: QR ile o asansörde bakım başlatılınca önce bu geciken bakım yapılır ve kendi ayının bakımı (ve borcu) olarak kapanır; içinde bulunulan ayın bakımı ayrıca bekler. Geciken bakıma içinde bulunulan aydan gün verilebilir. Raporlardaki ay sayıları (tamamlama oranı vb.) yalnız o ayın kendi bakımlarını sayar.
- **Geciken bakım — telefon paketi, ücret ve borç (24.12.2026, denetim backend-saha-04/05):** telefon uygulamasına inen iş paketi de web'deki "Bakımlarım" ile aynı kuralı izler: önceki aylardan kalan yapılmamış bakımlar pakette yer alır (ay ve yıl dönümünde kaybolmaz), teknisyenin asansör/bina erişim kapsamı da bunları sayar. Geç yapılan bakımın **ücreti kendi ayının fiyatıdır**: bakımın ait olduğu ayın son gününde geçerli sözleşme fiyatı alınır (Aralık bakımı Ocak'ta yapılırsa yılbaşı zammı uygulanmaz; sözleşme 31 Aralık'ta bittiyse de Aralık fiyatı geçerlidir). Borç satırının açıklamasında bakımın kendi ayı yazar; borcun kayıt tarihi ve vadesi bakımın gerçekten yapıldığı gündür (kapanmış/faturalanmış aya geriye dönük kayıt atılmaz).
- **Sözleşmesi biten asansörde bakım (24.12.2026, denetim backend-para-06):** asansörün o güne kadar başlamış bir sözleşmesi olduysa ve bakımın ücret günü hiçbir sözleşmenin kapsamında değilse (süresi dolmuş, feshedilmiş, asansör sözleşmeden çıkarılmış) ücret Liftdesk'ten aktarılan eski fiyattan **alınmaz**; bakımın ücreti boş kalır, "Ücreti eksik bakımlar" listesine düşer ve ofise (cari yönetimi) "sözleşmesiz asansöre bakım yapıldı" bildirimi gider. Ofis ücreti girince tek borç satırı yazılır. Liftdesk fiyatı yalnız hiç sözleşmesi olmamış asansörde (geçiş dönemi) kullanılır.
- **"Cari başlangıç tarihi" geri çekilirse (24.12.2026, denetim backend-para-07):** tarih silinir ya da daha eski bir güne alınırsa ve bu yüzden eski bakımlara borç yazılacaksa program kaydetmeden önce "şu kadar bakıma, toplam şu kadar borç yazılacak" diye sorar; açık onay verilmeden ayar değişmez ve borç yazılmaz. Cari hesaplara ilk hareket yazıldıktan sonra bu tarihi yalnız firma sahibi değiştirebilir. Onay ve sayılar işlem geçmişine yazılır.
- **Sonraki ay önceden planlanır:** bakım listesinde bir sonraki aya geçilebilir; o ayın listesi açılır ve bekleyen bakımlara o ayın günleri ve teknisyen verilebilir. Daha ilerideki aylar açılmaz. Telefonda ay seçici düğme satırının başında durur, ekran dışında kalmaz.
- **Teknisyenin açtığı arıza kendisine atanır:** atama yetkisi olmayan ama arıza üstlenebilen kişi (teknisyen) web'den arıza açınca arıza havuza değil kendisine atanır (mesai dışında da; nöbetçiye gitmez). Kendisine bildirim/SMS gitmez; mahsur kalmada diğer kişilere giden uyarılar değişmez. Kaydedince kendi arıza sayfası (Arızalarım) açılır; formdaki geri bağlantısı da Arızalarım'a gider. Başkasına atama yine yalnız atama yetkisiyle yapılır.
- **Portalda "Asansör şu an çalışıyor mu?":** portal arıza formunda Evet/Hayır sorusu vardır, cevaplanmadan gönderilmez. Mahsur kalmada soru sorulmaz, asansör her zaman "Çalışmıyor" olur. Hayır → "Çalışmıyor"; Evet → asansörün durumu değişmez. (Soruyu göndermeyen eski istemcilerde önceki davranış sürer: çalışmıyor sayılır.)
- **Parça bekleyen arıza "aktif iş" sayılmaz:** ustanın üstünde sahada açık ama parça onayı bekleyen (açık parça talebi olan) arıza varken başka arızaya varabilir; parça bekleyen arıza "Sonra döneceğim" ile aynı şekilde sahadan ayrılmış olur, ustada kalır ve işlem geçmişine "otomatik ayrılış" yazılır. Parça beklemeyen bir arıza sahadaysa yeni varış reddedilir; hata metni o arızanın numarasını ve doğru yolu söyler (kapat; parça bekliyorsa parça talebi + "Sonra döneceğim"; yanlış asansörse "Varışı geri al").
- **Nöbet takvimi:** kişi seçmek veya not yazmak kendiliğinden kaydetmez; satırda **Kaydet / Vazgeç** çıkar. Bu haftanın veya geçmiş bir haftanın değişikliğinde satırda uyarı yazar. Üstteki uyarı "önümüzdeki N hafta" demez; ekranda nöbetçisi olmayan haftaların tarihlerini sayar (bu hafta ve sonrası); bu hafta veya gelecek hafta boşsa uyarı kırmızıdır.
- **"Konum zorunlu / QR zorunlu" anahtarları:** 08.12 kararıyla bakım listesinde kalır, yalnız ayar yetkisi olana görünür (sunucu da ayar yetkisi ister); tıklayınca "Bu ayar tüm firmada geçerli" onay penceresi çıkar, Vazgeç değiştirmez.
- **Asansör kartında teknisyen:** kart doğrudan açılınca veya yenilenince kayıtlı bakım/arıza teknisyeni doğru görünür ("Atanmadı" görünmez); kişi artık personel listesinde değilse "Kayıtlı kişi (personel listesinde yok)" yazar ve kaydet değeri bozmaz.
- **Değişmeyenler (portal kuralları):** müşteri rolleri yalnız portal uçlarını kullanır; sakin binasındaki tüm arıza ve bakımları görür; iç not hiçbir müşteri rolüne gitmez.

### Ürün denetimi kararları (24.12.2026 denetim, urun-… maddeleri)
Cenk'in "hepsini işleme al" onayıyla, ürün analistinin bulguları için alınan kararlar. Karar sorusu yanıtsız kalan maddelerde denetimin önerdiği en güvenli yol uygulandı.
- **Sahada teklifsiz kullanılan parça ve servis (urun-01):** teknisyen arıza ya da bakım formunda parça yazınca (onaylı teklifin kapsamadığı kısım) ve sözleşmesi olmayan asansörde arıza kapatınca kayıt ofise **"Sahadan faturalanacaklar"** kuyruğuna düşer (Ay sonu > Borç bekleyenler > "Sahada kullanılan" sekmesi ve Onaylar kutusu). **Kendiliğinden borç yazılmaz.** Ofis (cari yönetme yetkisi) her kalemin birim fiyatını girip **"Borç yaz"** der (tek borç satırı, faturalanacak) ya da gerekçeyle **"Ücretsiz"** der (garanti / sözleşme kapsamı). Malzeme kartındaki satış fiyatı ofise öneri olarak gelir. Karar bir kez verilir, işlem geçmişine yazılır. Teknisyen fiyatı ve kuyruğu görmez. Onaylı teklifle takılan parçalar kuyruğa girmez (borcu teklif yazar). "Onaysız, malzeme satış fiyatıyla kendiliğinden borç" seçeneği Cenk kararına bırakıldı (yapılmadı).
- **Kendiliğinden uzayan sözleşme (urun-02):** sözleşme bitişinde aynı ücretle bir yıl uzadığında artık sessiz kalmaz: sözleşme yetkililerine "eski fiyatla uzadı" bildirimi gider, sözleşme **"Zam bekliyor"** olarak işaretlenir (liste rozeti, sözleşme sayfasında uyarı) ve **Onaylar kutusuna** düşer. İşaret, o dönem için yeni ücret girilince (elle fiyat değişikliği, toplu zam ya da onaylanan yenileme teklifi) ya da ofis **"Bu dönem zam yok"** deyince kalkar (işlem geçmişine yazılır). Borç yazım kuralı değişmedi: karar verilene kadar bakımlar eski ücretten yazılır. **Kendiliğinden taslak (24.12.2026):** Ayarlar > Sözleşme ayarları'na "Uzayan sözleşmeye taslak zam oranı (%)" alanı eklendi; **boşsa kapalıdır** (varsayılan) ve oranı ofis "Yenile"de kendisi girer. Doluysa uzayan sözleşme için o oranla yenileme teklifi **taslağı** açılır ve yetkililere bildirim gider. Taslak müşteriye kendiliğinden **gönderilmez**; ofis inceleyip gönderir. Sözleşme ücreti teklif onaylanana kadar değişmez. Silinen taslak o dönem için yeniden açılmaz.
- **Malzeme fiyatlarını topluca güncelleme (urun-04):** Malzemeler > **"Fiyat güncelle"** sayfası. (1) Bir kategoriye ya da bütün kartlara **yüzdeyle** zam/indirim (satış, alış ya da ikisi); (2) **Excel**'le malzeme kodu + yeni alış/satış fiyatı (şablon indirilebilir; boş hücre o fiyatı değiştirmez, bilinmeyen kodlar raporlanır). İkisinde de önce önizleme gösterilir; onaylanmadan fiyat değişmez. Fiyatı boş kart yüzdeyle güncellemede atlanır. Stok yönetme yetkisi ister; alış fiyatı yalnız "alış fiyatını görme" izni olanca değiştirilir. Her güncelleme işlem geçmişine yazılır. Eski teklifler ve yazılmış borçlar değişmez (yalnız kart fiyatı). Stok girişinde "karttaki alış fiyatı da güncellensin" seçeneği ilk dalgada (ekran-masaustu-para-08) eklenmişti. Listeden tek tek kart seçerek zam kalan iştir (sunucu ucu `materialIds` ile hazır).
- **Vadesi geçen borca kendiliğinden hatırlatma (urun-05; hazır, KAPALI):** Ayarlar > Cari'ye "Vadesi geçen borca kendiliğinden hatırlat" anahtarı eklendi. **Varsayılan kapalıdır** (müşteriye yeni SMS gitmesi ve SMS ücreti Cenk kararıdır). Açılırsa program günde bir kez, Türkiye saatiyle 10:00–18:00 arasında, vadesi ayardaki günden (varsayılan 7) fazla geçmiş açık borcu olan aktif carilere elle hatırlatmayla aynı mesajı (SMS + uygulama bildirimi) gönderir; cari başına ayda en çok N kez (varsayılan 1) ve "hatırlatma aralığı"ndan sık olmamak üzere. Carinin SMS izni kapalıysa SMS gitmez. Gönderilenler elle gönderilenlerle aynı geçmişte görünür, işlem geçmişinde "kendiliğinden" işaretiyle yazılır.
- **E-posta servisi kurulu değilken (urun-10):** teklif ve ekstredeki "E-postayla gönder" penceresi ile aylık bakım özeti sayfası "E-posta servisi henüz kurulu değil: gönderilen e-posta karşıya ulaşmaz" uyarısını gösterir; pencere kurulu değilken göndermeye izin vermez. Servis kurulunca (Brevo ya da SMTP hesabı + alan adına SPF/DKIM/DMARC; Cenk'e düşen iş, docs/03) uyarı kendiliğinden kalkar. E-postayla şifre sıfırlama ekranı değişmedi (müşteriye "kurulu değil" bilgisi verilmez).
- **Kapsam dışı bırakılanlar (urun-08, urun-13):** BAYT aktarım dosyasının biçimi BAYT bayisinden örnek içe aktarım dosyası gelmeden kesinleştirilemez; mağaza yayını ve telefon bildirimi D-U-N-S, Apple/Google geliştirici hesapları, Firebase ve Expo hesabı açılmadan ilerlemez. İkisi de dış bağımlılıktır; kodda değişiklik yapılmadı, docs/03'teki maddeler geçerli.
- **Depo görevlisi ve iş emirleri (urun-15):** hazır "Depo / Satın alma" rolü artık iş emirlerini görür ve yeni, dar **"malzeme sevki ve iadesi"** izniyle (`workorder.dispatch`) depodan iş emrine sevk/iade yapar; iş emri açamaz, planlayamaz, iptal edemez. Müşterinin onayladığı acil parça talepleri Depolar sayfasında **"Hazırlanacak parçalar"** olarak fiyatsız listelenir (ne, kaç adet, hangi teknisyen, hangi bina); stok hareketi yapabilen herkes görür. Var olan firmalardaki hazır depo rolüne bu iki izin eklenir (izin kaldırılmaz).
- **Kurtarma eğitimi kaydı (urun-17, ilk dilim):** bina kartına **"Kurtarma eğitimi"** bölümü eklendi: tarih, eğitimi veren, eğitimi alan, görevi, not. Son eğitime göre durum görünür (Geçerli / Yenileme yaklaşıyor: son 30 gün / Süresi doldu: 1 yıl / Kayıt yok). Kayıt sırasında "hatırlat" işaretliyse bir yıl dolmadan 14 gün önceye, kaydı giren kişiye **görev** açılır. Kayıt düzeltilmez; yanlış girilen silinir (gizlenir, işlem geçmişinde kalır; açık hatırlatma görevi iptal olur). Kaydı bina düzenleme yetkisi olan girer. **Yapılmadı (Cenk kararı bekliyor):** bakım formundaki "uygun değil" maddelerinden "Risk bildirimi" PDF'i ve yöneticiye SMS (müşteriye yeni mesaj); imza/fotoğraf eki; teknisyenin sahadan kayıt girmesi.
- **Kurulum adımları kartı (urun-21):** ana sayfada, ayarları yöneten kişiye (yetkili) **"Kurulum adımları"** kartı görünür: firma bilgisi → mesai → personel → araç depoları → cariler → binalar → asansörler → sözleşmeler → malzemeler → açılış bakiyeleri. Her adımda girilen kayıt sayısı (sözleşmede "kaç asansörün sözleşmesi var / toplam asansör"), bitti işareti ve ilgili ekrana bağlantı var. Araç depoları ve açılış bakiyeleri isteğe bağlıdır. "Bu kartı gizle" ile kalkar; Ayarlar sayfasının başındaki düğmeyle geri açılır. Kart yalnız sayı gösterir, veri değiştirmez.
- **Kasa ve bankalar ekranı (urun-06):** ekranın başına "buradaki bakiye yalnız tahsilat, virman, avans ve personel harcamasını gösterir; giderler tutulmaz, gerçek bakiye muhasebe programındadır" notu eklendi. Gider/diğer giriş kaydı EKLENMEDİ: kasa-banka takibinin bu programda mı yoksa BAYT'ta mı tutulacağı Cenk'in kararı.
- **Firma belgeleri (urun-18, ilk dilim):** Ayarlar'a **"Firma belgeleri"** bölümü eklendi: belge adı, numarası, bitiş tarihi, not. Duruma göre rozet (Geçerli / Yakında bitiyor: 60 gün / Süresi doldu / Süresiz). Bitişe 60 ve 30 gün kala kaydı giren kişiye **görev** açılır; tarih değişince görevler yenilenir, belge silinince iptal olur. Görme: ayarları gören; ekleme/düzenleme/silme: ayarları yöneten. **Belge dosyası (24.12.2026):** her belgeye taranmış hâli (fotoğraf ya da PDF, en çok 10 MB) yüklenebilir; ayarları gören açar, yöneten yükler/değiştirir/ayırır. Değiştirilen dosya silinmez. **Kalan:** belge numarasının sözleşme PDF'ine basılması.
- **Sözleşmesiz asansörler cariye göre (urun-24):** liste cariye göre gruplanır; her carinin başında **"Bu asansörlerle sözleşme aç"** (yeni sözleşme ekranı cari ve asansörleri seçili açılır, ücretler boş gelir) ve "Bakım teklifi hazırla" düğmeleri vardır. Satır başına teklif düğmesi yerinde kaldı.
- **Araç eksik talepleri izlenir (urun-25):** teknisyenin "aracımdaki eksikleri iste" talebi artık Depolar sayfasında **"Bekleyen araç talepleri"** olarak görünür (araç, teknisyen, hâlâ eksik kalemler, not). Depocu araca transfer yapıp eksikler kapanınca talep kendiliğinden listeden düşer; ayrıca "kapat" düğmesi yoktur. Teknisyen "Aracımdaki stok"ta isteğinin bekleyip beklemediğini görür. Talepler son 30 gün için izlenir.
- **Boş Excel şablonları (urun-22, ilk dilim):** Veri aktarımı sayfasından boş **cari şablonu** ve **bina-asansör şablonu** indirilir; başlıklar aktarımın tanıdığı adlardır, doldurulup aynı sayfadan yüklenir. Şablonda ücret ve sözleşme sütunu yoktur. **Yapılmadı (Cenk kararı):** asansör kodu + aylık ücret + tarihlerle Excel'den toplu sözleşme yükleme (sözleşme ücreti borç yazımını doğrudan etkiler).
- **Parça garantisi (urun-19, ilk dilim):** malzeme kartındaki "garanti (yıl)" artık kullanılıyor. Arıza ya da bakım formunda bir asansöre takılan parçanın garanti bitişi = takıldığı gün + karttaki yıl. (1) Asansör kartında **"Garantisi süren parçalar"** bölümü; (2) aynı asansör için aynı parça garanti içindeyken yeniden istenirse ofisin parça talebi ekranında **"istenen parça garantide"** uyarısı (yalnız uyarı; teklif engellenmez). Geri alınan stok hareketi sayılmaz. (3) Teknisyen web saha formunda (bakım, arıza, parça talebi, tek asansörlü iş emri) parça seçerken garantideki parça listede **"Garantide"** etiketiyle görünür, seçilince takıldığı gün ve garanti bitişi yazılır (yalnız uyarı; çekim yoksa görünmez). **Kalan:** telefon uygulamasındaki parça seçicisinde aynı uyarı, iş emrinde kullanılan parçalar, tedarikçi garanti talebi takibi.
- **Personel: iki liste arası köprü (urun-30, küçük dilim):** yeni kişi açılınca çıkan pencerede **"Personel kartını doldur"** düğmesi; "Giriş ve rol" sayfasında **"Personel kartı"** düğmesi (karttan hesaba geçiş zaten vardı). İki liste ve iki sayfa şimdilik duruyor. **Kalan (büyük):** tek "Personel" listesi ve tek kişi sayfası (giriş, rol, oturumlar, telefonlar kartın içinde bölüm), tek formla açılış.
- **Gereksizler gizlendi (24.12.2026 denetim):** (urun-11) Mesaj ayarlarındaki yalnız "kapalı" yazan WhatsApp bölümü gizlendi (bağlantı kurulunca geri gelir; rehberdeki "WhatsApp'tan yaz" çalışmaya devam eder). (urun-20) Malzeme kartı formundan "muhasebe kodu" ve "fişte görünecek kısa ad", asansör formundan "Tespit raporu yapıldı" kutusu gizlendi; alanlar ve kayıtlı değerler veritabanında duruyor. (urun-28) Ana sayfadaki 14 maddelik "Kısayollar" kutusu kaldırıldı (hepsi menüde ve Hızlı menüde var).
- **Liftdesk düğmeleri gizli (urun-27):** Sözleşmeler sayfasındaki "Liftdesk'ten oluştur" düğmesi artık yalnız Ayarlar > Firma bilgileri'ndeki **"Liftdesk aktarım araçlarını göster"** işaretliyse görünür (varsayılan kapalı). Sayfa ve uçlar yerinde durur; hiçbir veri silinmedi. Veri aktarımı sayfasındaki "Liftdesk personelini eşleştirin" kartı zaten yalnız Liftdesk'ten gelmiş eşleşmemiş ad varken çıkıyordu (elle girişte hiç görünmez).
- **Benzer raporlar yan yana (urun-29, ilk dilim):** raporlar silinmedi, adresleri değişmedi; aynı soruyu yanıtlayan sayfalar sekmeyle birbirine bağlandı: **Yönetim paneli · Ay özeti · Raporlar**; **Sorunlu asansörler:** En çok arıza yapanlar · Tekrar eden arızalar; **Gelir:** Ciro · Bakım geliri (asansör başına). Her sekme kendi izniyle görünür. **Kalan:** sayfaların gerçekten tek sayfada birleşmesi ve iki sayfadaki sayı tanımlarının eşitlenmesi (hangi tanımın kalacağı karar ister).
- **Kayıtlı görünümler (urun-33, ilk dilim):** Arızalar, Bakımlar, Asansörler ve Teklifler listesinde süzgeç seçiliyken **"Bu görünümü kaydet"** çıkar; ad verilir, görünüm listenin üstünde düğme olarak durur ve tek dokunuşla açılır. Kişiye özeldir (başkası görmez), liste başına en çok 12. Görünüm yetki vermez. **İkinci dilim (24.12.2026):** diğer listelere de geldi (cariler, sözleşmeler, iş emirleri, denetimler, malzemeler, görevler) ve kayıtlı görünümler Hızlı menüde de görünür.
- **Geniş ekranda liste ve kayıt yan yana (ekran-tablet-09):** listeden kayıt açılınca dar liste solda kalır, kayıttan kayda geri dönmeden geçilir; liste gizlenebilir. Telefonda değişiklik yoktur.
- **Kart önce bilgi gösterir (ekran-masaustu-saha-09):** bilgisayarda cari, bina ve asansör kartı bilgiyi okunur gösterir; "Düzenle" formu pencerede açar. Telefonda form eskisi gibi sayfadadır.

### Bekleyen işlemler — web (24.12.2026, Cenk isteği)

Cenk: "Eleman kuyuda internet hiç çekmeyebiliyor. İşlemini aynen sürdürsün, program eksiksiz kaydetsin, internet gelince göndersin. Gitmeyenler 'Bekleyen İşlemler' menüsünde listelensin; internet gelince hepsi kendiliğinden işlensin; işlenmeyene 'Yeniden gönder' düğmesi."

- **Tek liste:** web'de çekim yokken telefonda kalan bütün saha kayıtları (bakım formu, arıza formu, iş emri kayıtları, parça talebi, denetim kaydı, saha tahsilatı, günü başlat/bitir, harcama, zimmet teslim imzası) **Bekleyen işlemler** sayfasında (`/pending`) tek listede görünür: ne olduğu, ne zaman kaydedildiği, kaç kez denendiği ve durumu (Bekliyor / Gönderiliyor / Gönderilemedi).
- **Menü:** bu kayıtlardan birini girebilen herkesin menüsünde "Bekleyen işlemler" maddesi vardır; bekleyen sayısı rozette, telefonda "Menü" düğmesinin rozetinde de sayılır. Bekleyen varken her sayfanın üstünde ince bir uyarı durur ("3 işlem gönderilmeyi bekliyor"); dokununca liste açılır.
- **Kendiliğinden gönderim:** sayfa açılınca, internet gelince, sekme öne gelince ve bekleyen varken 45 saniyede bir bütün kayıtlar sırayla gönderilir. Aynı kayıt iki kez yazılmaz (tekil kimlik kuralı değişmedi). Gönderilince kısa bildirim çıkar ve ilgili listeler tazelenir.
- **Kayıt sessizce silinmez:** sunucunun kabul etmediği kayıt (ör. iş bu arada kapatılmış) eskiden telefondan sessizce siliniyordu. Artık **"Gönderilemedi"** olarak sebebiyle listede kalır; kişi "Yeniden gönder" der ya da onay vererek "Kaldır"ır. Sunucunun geçici hatasında kayıt bekler, kendiliğinden yeniden denenir. Kişi formun başındayken aldığı hata (eksik alan vb.) eskisi gibi formda gösterilir; taslak durur.
- **Bakım/arıza formu:** sunucu "zaten tamamlanmış" derse ve kayıttaki tamamlanma saati telefondakiyle aynıysa form aslında ulaşmıştır (yanıt yolda kaybolmuş); gönderilmiş sayılır. Başkası tamamladıysa form "Gönderilemedi" olarak kalır.
- **Fotoğraflar:** telefonun küçük deposu dolarsa fotoğraflı kayıt tarayıcının büyük deposuna (IndexedDB) taşar; sayfa kapansa da kaybolmaz.
- **Ortak telefon:** kayıt, onu giren kişinin adına tutulur; aynı telefonda başka biri giriş yaparsa önceki kişinin bekleyen kaydı ona gösterilmez ve onun adına gönderilmez (sahibi yeniden girince gider). Müşteri tarafı kişiler bu sayfayı görmez.
- **Sınır (24.12.2026 akşamı kalktı):** bu notun ilk halinde web'de internet yokken yeni sayfa açılamıyordu. Aşağıdaki "Web çevrimdışı çalışma" kararıyla saha sayfaları internetsiz açılır.

### Web çevrimdışı çalışma (24.12.2026, Cenk: "internetsiz kullanabilme için ne gerekiyorsa yap")

- **Çekimsiz işlemin saati (24.12.2026):** çekimsiz yapılan bakım başlatma, arıza varış, yeni arıza, "Yolcular kurtarıldı" ve sahadan ayrılma kayıtlarında saat, işlemin telefonda yapıldığı andır (sunucuya ulaştığı an değil). Gelecekteki saat sunucu saatine çekilir; 7 günden eski saat yok sayılır. Telefon saati sunucu saatinden farklıysa işlem geçmişine ikisi de yazılır. Aynı işlem iki kez gönderilse de tek kayıt oluşur (tekil kimlik; mimari M.3).

Amaç: saha personeli tarayıcıda (ya da ana ekrana eklenmiş web uygulamasında) kuyuda hiç çekim yokken günlük işini sürdürür. Telefon uygulaması (Aşama 14) aynı işi kendi paketiyle yapar; bu bölüm web içindir.

- **İnternetsiz açılan sayfalar:** ana sayfa ("Bugünkü işlerim"), Bakımlarım ve bakım formu, QR okutma, Arızalarım ve arıza formu, Yeni arıza, İş emirlerim ve iş emri saha ekranı, Denetimler ve denetim kaydı, Tahsilatlarım ve tahsilat alma, Araç stoğum, Benim işlerim ve alt sayfaları (izin, avans, harcama, puantaj, zimmet, hesap, belgeler, performans), Bekleyen işlemler, menü. Sayfa yenileme ve uygulamayı kapatıp açma internetsiz de çalışır.
- **Veri:** bu ekranların okuduğu bilgiler (bu ayın bakımları, kişiye atanmış arızalar, iş emirleri, denetim randevuları, kontrol listeleri, kişinin asansör ve binaları, kendi izin/avans/zimmet bilgisi) çevrimiçiyken arka planda telefona iner; internet yokken **son bilinen haliyle** gösterilir. Yalnız kişinin zaten gördüğü bilgiler saklanır; fiyat/maliyet saklanmaz.
- **İnternet isteyenler (düğme sönük, sebebi yazılı ya da "bu sayfa internet ister" ekranı):** havuzdan arıza üstlenme, "Gördüm / Yola çıktım", varışı geri alma, QR izni isteme, bakım/arıza iptali, iş emrini teslim etme, PDF ve fotoğraf görüntüleme, telefonda hiç açılmamış bir kaydın ayrıntısı, ofis ekranlarının tamamı (cari, teklif, stok yönetimi, raporlar, ayarlar...) ve müşteri portalı.
- **İnternetsiz yapılıp kuyruğa giren işlemler** (hepsi "Bekleyen işlemler"de görünür, internet gelince kendiliğinden ve sırayla gider; aynı kayıt iki kez yazılmaz): bakım başlatma (QR ya da kodla; asansör kişinin listesindeyse), arızaya varış (arıza kişiye atanmışsa), bakım ve arıza formu, "Yolcular kurtarıldı", sahadan ayrılma, parça talebi ve talebi geri çekme, ilk konum kaydı, yeni arıza, iş emri kayıtları ile adım / müşteri işi ekleme ve muayene başlatma, denetim kaydı, tahsilat, araç ikmal talebi, günü başlat/bitir, harcama, zimmet imzası, izin ve avans talebi.
- **Saatler:** işlemin saati telefonda basıldığı andır (başlama, varış, "kurtarıldı", tamamlama); internet sonradan gelse de kayıt o saatle yazılır.
- **Sıra:** çekimsizken başlatılan bakımın formu, başlatma kaydı sunucuya ulaşmadan gönderilmez (önce başlat, sonra tamamla). Başlatma reddedilirse form da "Bekleyen işlemler"de bekler.
- **Yeni arıza:** internet yokken açılan arıza listede "gönderilmeyi bekliyor (numara internet gelince verilecek)" diye görünür; numarayı her zamanki gibi sunucu verir.
- **İzin talebi:** internet yokken gün sayısı ve kalan izin hesaplanamaz; kişi uyarıyla birlikte talebi yine de gönderebilir.
- **Oturum:** internet yokken oturum yenilenemese de kişi giriş ekranına atılmaz; son giriş yapan kişiyle çalışmaya devam eder. Üstte tek şerit durur: "İnternet yok, kayıtlar telefonda saklanıyor" (bekleyen sayısıyla birlikte).
- **Ortak telefon:** çıkış yapınca ve başka biri giriş yapınca telefondaki bütün çevrimdışı bilgi silinir; sonraki kişi öncekinin işlerini göremez. Bekleyen (gönderilmemiş) kayıtlar silinmez; sahibinin adına durur ve o yeniden giriş yapınca gider.
- **Telefonda yer:** form taslaklarının fotoğrafları tarayıcının büyük deposunda durur; "Bekleyen işlemler" sayfasının altında "Telefonda yer: yeterli / azalıyor" satırı vardır. Tarayıcıdan deponun kendiliğinden silinmemesi istenir.
- **Bilinen sınır:** iPhone'da Safari, 7 gün hiç açılmayan sitenin deposunu silebilir (ana ekrana eklenmiş uygulamada bu süre işlemez). Bu yüzden iPhone kullanan saha personeline web'i ana ekrana eklemesi ya da telefon uygulamasını kullanması önerilir. İlk girişten sonra sayfaların telefona inmesi için birkaç saniye internet gerekir; hiç açılmamış telefonda internetsiz giriş yapılamaz.
- Eski sayfa içi bantlar ("X bakım çekim gelince gönderilecek", "X tahsilat çekim bekliyor", iş emri ve denetim bantları) kalktı; yerlerini üstteki ortak şerit ve "Bekleyen işlemler" aldı.

### Ofisin günlük hızı — saha ve satış (19.12.2026, Ar-Ge "hızlı kazanımlar" 4-7)

- **Mahsur kalmada "Gördüm / Yola çıktım":** arızaya atanmış teknisyen, arıza ekranında (web ve telefon uygulaması) önce **Gördüm**, sonra **Yola çıktım** düğmesine basar. İkisinin de anı kaydedilir ve işlem geçmişine yazılır; "Yola çıktım"a doğrudan basılırsa "gördü" anı da o an sayılır. Havuzdan üstlenen ve kendi açtığı arıza kendisine atanan teknisyen işi görmüş sayılır. Ofis başka teknisyene devrederse iki an da sıfırlanır (yeni kişi yeniden basar). Varış (QR) akışı değişmez: teknisyen bu düğmelere basmadan da sahaya varabilir. Ofis arıza ayrıntısında "Teknisyen gördü 14:02 · yola çıktı 14:05" görür; mahsur arızada teknisyen henüz görmediyse "Teknisyen henüz görmedi (N dk)" uyarısı çıkar.
- **"Teknisyeni ara":** arıza ayrıntısında atanmış teknisyenin telefonu kayıtlıysa telefon bağlantılı "Teknisyeni ara" düğmesi görünür. Mahsur arızada ofisin birinci (öne çıkan) düğmesi atama (atanmamışsa) veya "Teknisyeni ara"dır (atanmışsa); "Arızayı gider" ikincil düğmeye iner.
- **Mahsur kalmada yanıt vermeyen teknisyen (24.12.2026 denetim, backend-saha-01):** mahsur arızanın nöbetçiye kendiliğinden ya da ofisçe elle atanması "üstlenildi" sayılmaz. Atanan kişi **Gördüm** ya da **Yola çıktım** demediği ve sahaya varmadığı sürece uyarı, havuzdaki arızada olduğu gibi ayardaki sürede (varsayılan 5 dk) bir, en çok 6 kez tekrarlanır. Tekrarlar uygulama bildirimidir: atanan kişiye, ayrıca mesai dışında nöbetçiye ve seçili yetkililere, mesai içinde arıza atama yetkisi olanlara gider. **Mesai dışında açılan** arızada ilk tekrarla birlikte seçili yetkililere **bir kez** "teknisyen N dakikadır yanıt vermedi" SMS'i gider (atanan kişiye ikinci SMS gitmez; işlem geçmişine yazılır). Havuzdan üstlenen ve kendi açtığı arıza kendisine atanan teknisyen işi görmüş sayıldığı için tekrar almaz. "Yolcular kurtarıldı", iptal ve kapanış tekrarları durdurur. Arıza başka teknisyene devredilince süre yeni kişi için baştan sayılır. Mesai içi "10 dk üstlenilmedi" SMS kuralı (yalnız havuzdaki arıza) değişmedi.
- **Mesai dışında atanan teknisyene SMS (24.12.2026 denetim, backend-saha-02):** mesai dışında bir arıza bir kişiye atanınca (açılışta elle seçilerek ya da sonradan "Ata / Devret" ile) o kişiye uygulama bildirimine ek olarak SMS gider: mahsur kalmada mahsur SMS'i, diğerlerinde "Size arıza atandı". Mahsur kalmada elle atanan kişi, yetkililerle birlikte SMS listesine girer. Kişi arızayı kendine açtıysa ya da kendine atadıysa SMS gitmez. Mesai içinde SMS kuralı değişmedi (yalnız anlık bildirim alamayana).
- **İşi üzerinden alınan teknisyene bildirim (24.12.2026 denetim, backend-saha-07):** arıza iptal edilince (silme dahil), başka teknisyene devredilince ya da ofisten "Arızayı gider" ile kapatılınca işi üzerinde taşıyan teknisyene; iş emri iptal edilince ekibine, ekipten çıkarılınca çıkarılan kişiye uygulama bildirimi gider ("AR-… iptal edildi / başka teknisyene verildi / ofisten kapatıldı", "… numaralı iş emri iptal edildi / ekibinden çıkarıldınız"). İşlemi yapan kişinin kendisine gitmez; SMS gitmez; acil sayılmaz (telefonun sessiz / rahatsız etme ayarını aşmaz). "Bana atanan işler" kategorisindedir (kapatılabilir; zilde yine görünür). Devirde eski teknisyen arızayı artık açamadığı için bildirim arıza sayfasına bağlanmaz.
- **Ofisten kapatılan arızanın parça talepleri (24.12.2026 denetim, backend-saha-08):** arızada sonuçlanmamış parça talebi (fiyat bekliyor, müşteri onayı bekliyor ya da onaylanmış ama takılmamış) varken ofisten "Arızayı gider" sessizce kapatmaz; ekran kaç talep olduğunu söyler ve sorar. Ofis **"Talepleri iptal et ve arızayı gider"** derse talepler ve müşteriye gitmiş (borca dönüşmemiş) teklifleri iptal olur, gerekçe "Arıza ofisten kapatıldı" yazılır; **"Vazgeç"** derse arıza açık kalır. Böylece kapalı arızanın talebi ana sayfa şeridinde, talepler listesinde ve "fiyatlanmadı" uyarısında asılı kalmaz; müşteri iptal edilmiş teklifi sonradan onaylayamaz.
- **Aynı asansör için ikinci arıza (24.12.2026 denetim, backend-saha-09):** asansörde açık (havuzda, atanmış ya da sahada) arıza varken **müşteri portalından** gelen yeni bildirim ikinci arıza açmaz; mevcut arızaya **"bir kişi daha bildirdi"** notu olarak eklenir (bildirenin adı, telefonu, yazdığı; işlem geçmişine de yazılır). Personele yeni bildirim ya da SMS gitmez; bildiren kişi mevcut arıza numarasını ve "bildiriminiz o kayda eklendi" mesajını görür, "arızanız alındı" e-postasını yine alır. Sonraki bildiren "asansör çalışmıyor" diyorsa asansör "Çalışmıyor" durumuna geçer. Not yalnız personele görünür; müşteri tarafına (portal, PDF) başka sakinin adı/telefonu çıkmaz. **İstisna:** yeni bildirim "içeride mahsur var" diyorsa ve mevcut arıza mahsur değilse birleştirilmez; yeni mahsur arıza açılır ve bütün uyarılar çıkar. Ofisin panelden açtığı arıza bu kurala girmez (ekrandaki "açık arıza var" uyarısı sürer; ofis bilerek ikinci kayıt açabilir). **Teknisyen**, başkasına atanmış açık arızası olan asansörde QR okutunca yeni arıza sessizce açılmaz: "Bu asansörde açık arıza var (numara, kimde)" uyarısı çıkar; aynı sorunsa ofisi arar, başka bir sorunsa "Yine de yeni arıza aç" der.
- **Personele acil olmayan hatırlatmaların saati (24.12.2026 denetim, backend-saha-11):** iş emri "yarın başlıyor", "bitiş tarihi geçti", "onaylı teklif iş emrine dönmedi", "malzeme eksik" ile muayene tarafındaki etiket süresi, kusur son tarihi ve randevu hatırlatmaları gece yarısı değil, **Türkiye saatiyle 08:30–21:00** arasında gönderilir (müşteri mesajlarındaki sessiz saatle aynı aralık; sabah saati sorusuna Cenk yanıt vermediği için denetimin önerdiği 08:30 alındı, istenirse değişir). Gece oluşan hatırlatma kaybolmaz, sabahki ilk taramada gider. Mahsur kalma, yeni/atanan arıza, parça talebi ve hedef süre aşımı gibi acil bildirimler bu kurala girmez. Personel (belge/demirbaş bitişi vb.) ve cari taramaları zaten 08:00'den sonra çalışıyordu; teklif ve sözleşme taramaları bu maddenin dışındadır.
- **Resmi tatiller (24.12.2026 denetim, backend-saha-12):** (1) Her **aralık ayında** ayarları yöneten kişilere bir kez uygulama bildirimi gider: "Gelecek yılın tatillerini kontrol edin" (tatil sayılmayan sabit resmi tatillerin sayısı ve ilki yazılır; dini bayramlar her yıl elle girildiği için eksik yoksa da hatırlatılır). SMS yoktur. (2) Ayarlar > Mesai saatleri'ne **"Sabit resmi tatilleri her yıl kendiliğinden tatil say"** seçeneği eklendi: açıkken 1 Ocak, 23 Nisan, 1 Mayıs, 19 Mayıs, 15 Temmuz, 30 Ağustos ve 29 Ekim listeye yazılmasa da tatil sayılır (arıza yönlendirme, mesai ve ay sonu iş günü hesaplarında). Seçenek **varsayılan kapalıdır**: açılınca o günlerde arıza havuz yerine nöbetçiye düşer ve mesai dışı SMS'leri çıkar; bu, personele giden SMS'leri değiştirdiği için Cenk'in kararına bırakıldı. Dini bayramlar kendiliğinden eklenmez.
- **Nöbet bildirimleri (24.12.2026 denetim, backend-saha-13):** nöbet takviminde bir haftaya kişi atanınca o kişiye "Nöbet size verildi: … haftası", nöbeti başkasına geçince eski kişiye "… haftasının nöbeti sizden alındı" uygulama bildirimi gider. Dönüşümlü planda kişi başına tek özet bildirim gider ("size N hafta nöbet verildi"). Geçmiş haftalardaki düzeltmeler ve işlemi yapanın kendisi için bildirim üretilmez. **Cuma gününden itibaren** gelecek haftanın nöbetçisi yoksa (hafta boş ya da nöbet pasif/ayrılmış kişide kalmış) nöbeti yönetme yetkisi olanlara bir kez "Gelecek hafta nöbetçi yok" uyarısı gider. Hepsi uygulama bildirimidir; SMS gitmez, acil sayılmaz.
- **Yapılmayan eski bakımlar — "Yapılmadı olarak kapat" (24.12.2026 denetim, backend-saha-14):** Cenk kararı yanıtlamadığı için denetimin önerisi uygulandı. Ofis (bakım yönetme yetkisi) Bakımlar listesinde önceki aylardan kalan bakımları seçip **gerekçe yazarak toplu "Yapılmadı"** diye kapatabilir. Yalnız **önceki aylara ait ve hiç başlanmamış** bakımlar kapanır; bu ayın bakımı, başlanmış ya da tamamlanmış bakım seçilse de kapanmaz (ekran kaç tanesinin kapanmadığını söyler). Kapatılan bakım için **borç yazılmaz** (borç yalnız tamamlanan bakımda yazılır), teknisyenin listesinden ve QR sırasından çıkar; böylece teknisyen QR okutunca bu ayın bakımı başlar. Kayıt silinmez: "Sil" ile aynı şekilde gizlenir, ayrıca "yapılmadı" işareti ve gerekçesi saklanır, her kayıt işlem geçmişine yazılır; Yönetim > Silinenler'den geri getirilebilir (işaret de kalkar). Teknisyenin eski bakımı kendisinin yapması yolu değişmedi. Kapatılan bakım asansörün **bakım geçmişinde** gerekçesiyle "Yapılmadı" satırı olarak görünür; Ay özetinde "N yapılmadı" diye sayılır (planlı ve geciken sayısına girmez) ve Bakımlar listesinde "Yapılmadı" süzgeciyle (Excel dahil) listelenir. Müşteriye giden aylık özette ayrıca yazılmaz.
- **Bakım devri yalnız bu ay ve gelecek ay (24.12.2026 denetim, backend-saha-15):** "İzindekinin bakımlarını devret" işlemi de bakım listesiyle aynı sınıra uyar: yalnız içinde bulunulan ay ve gelecek ay için çalışır. Başka bir ay istenirse "bu ay için bakım planlanamaz" hatası döner ve o ay için bakım kaydı açılmaz (eskiden ileri ay erkenden açılıyor, geçmiş ay bütün asansörlere "gecikmiş" bakım üretiyordu).
- **Duyuru gönderimi, çift gönderim ve geri çekme (24.12.2026 denetim, backend-saha-16):** duyuru önce kaydedilir (duyuru + alıcı listesi), alıcılara bildirim ve seçildiyse SMS ardından **100'er kişilik parçalar** halinde yazılır; bir parça hata verirse duyuru kaybolmaz, kalan alıcılara gönderimi 5 dakikada bir çalışan tarama tamamlar (en çok 24 saat). Kimseye iki kez gitmez. Müşteri duyuruyu kendi bildirimi yazıldıktan sonra görür; ayrıntı ekranında "N alıcıya gönderim sürüyor" yazar. **Çift tıklama:** aynı kişi aynı duyuruyu (başlık, metin, seviye, hedef, SMS seçimi aynı) 2 dakika içinde yeniden gönderirse ikinci duyuru açılmaz, "az önce gönderilmişti" denir. **Geri çek:** duyuru yetkisi olan kişi gönderilen duyuruyu (isteğe bağlı gerekçeyle) geri çekebilir: müşterilerin portalından, uygulamasından ve zilinden kalkar, henüz gönderilmemiş alıcılara gitmez, sırada bekleyen (ör. sessiz saatte) SMS'ler iptal edilir. **Telefona ulaşmış bildirim ve gitmiş SMS geri alınamaz.** Duyuru silinmez; gönderim geçmişinde "Geri çekildi" olarak kalır, işlem geçmişine yazılır.
- **Cevapsız müşteri mesajı hatırlatması (24.12.2026 denetim, backend-saha-17):** müşterinin son mesajı **bir iş günü** cevapsız kalırsa (konuşma açık, personel yanıtı yok) mesajın ilgilisine (atanan kişi; yoksa yazıldığı usta ya da grup) ve firma yetkililerine bir kez uygulama bildirimi gider: "Müşteri mesajı N gündür cevap bekliyor". "Bir iş günü": mesajdan 24 saat sonrası; o gün firma kapalıysa (hafta sonu, tatil) aynı saatle izleyen ilk iş gününe kayar (cuma 15:00 → pazartesi 15:00). Müşteri yeniden yazarsa süre baştan sayılır. Tarama saatte bir, 08:30–21:00 arasında çalışır; SMS gitmez. İç not yanıt sayılmaz. Kişi bazlı "okundu" (bir personel açınca herkes için okundu sayılması) bu maddede değişmedi; ayrı iş olarak kaldı.
- **Mesajı kimin okuduğu (backend-saha-17, 24.12.2026 denetim):** "okundu" bilgisi artık kişi kişidir: bir personelin açması başkasını "okudu" yapmaz, menüdeki sayı herkes için kendi okumadığını gösterir. Bir personel yanıtladıysa mesaj kimseye okunmamış görünmez. Mesaj sayfasında "Okuyan: ad (saat)" yazar; müşteri bunu görmez. (Tablo `conversation_read`.)
- **Uyarı alacak yetkililer listesi (24.12.2026 denetim, backend-saha-21):** arıza ayarlarındaki "uyarı alacak yetkililer"den yalnız **ulaşılabilir** olanlara uyarı gider: pasife alınmış/ayrılmış kişiler (aynı gün düzeltilmişti) ve **bugün onaylı izinde olanlar** atlanır (havuz bildirimleriyle aynı kural). Listede ulaşılabilir kimse kalmazsa uyarı kendiliğinden **firma yetkililerine** gider; yetkililerin hepsi izindeyse yine onlara gider (uyarı sahipsiz kalmaz). Kural mahsur kalma SMS'i, "üstlenilmedi / yanıt vermedi" SMS'i ve acil parça talebi tekrar uyarısı için aynıdır. Ayar ekranı, seçili olup artık aktif olmayan kişileri uyarıyla bildirir ve kaydedince listeden çıkarır.
- **Görev bildirimleri (24.12.2026 denetim, backend-saha-18):** görev bir kişiye **verildiğinde** ve başka birine **devredildiğinde** yeni kişiye uygulama bildirimi gider ("Size görev verildi: …"); son zaman bildirimi eski kişiye gitmiş olsa da yeni kişi habersiz kalmaz. Kişinin kendine açtığı ya da kendine aldığı görev ve alt görevler için bildirim gitmez. Göreve bağlı **arıza ya da teklif iptal edilince** (silme dahil) açık görevin sahibine "bağlı kayıt iptal edildi; görev hâlâ açık" bildirimi gider. Görev kendiliğinden kapatılmaz: iptal edilen görev geri açılamadığı için yapılacak bir şey kalıp kalmadığına kişi karar verir. SMS gitmez.
- **Tek teknisyen seçici:** arıza atama/devretme, yeni arıza, ofisten "Arızayı gider", bakım "Teknisyene ver", iş emri ekibi (sorumlu + yardımcılar), asansör bakım/arıza teknisyeni (kart ve toplu atama), muayene randevusu ve nöbet takvimi aynı seçiciyi kullanır. Listede **yalnız saha personeli** (rolünde arıza üstlenme izni olan) bulunur; kayıtlı kişi saha personeli değilse "şu anki" olarak görünmeye devam eder. Her kişinin yanında üstündeki açık işler yazar: açık arıza (atanmış/sahada), süren iş emri (planlandı/devam/beklemede; sorumlu veya yardımcı) ve bugünkü bakım. O gün(ler)de onaylı izni olan kişi **seçilebilir ama "İzinde (tarih)" uyarısıyla** işaretlenir ve listenin sonuna iner. Önerilenler (asansörün arıza/bakım teknisyeni, bu haftanın nöbetçisi) arızada üstte kalır. Bu bilgi yalnız atama/planlama yetkisi olanlara verilir.
- **İş emri planlamada izin uyarısı:** planlarken seçilen sorumlu veya yardımcının planlanan günlerde (başlangıç–bitiş; bitiş yoksa başlangıç günü) onaylı izni varsa pencerede uyarı çıkar; kayıt engellenmez, uyarı kaydedince de tekrarlanır ve işlem geçmişine yazılır.
- **İş emrini ofisten kapatma:** iş emri yetkisi olan ofis, planlanmış veya devam eden işi "Tamamla" penceresinde **"Kalan N zorunlu adımı yapıldı say"** seçeneğiyle tek seferde kapatır (seçenek kalan adım varsa çıkar ve işaretli gelir). Bu adımlar kapatan kişinin adıyla ve o anla "yapıldı" olur; işlem geçmişine hangi adımların toplu işaretlendiği yazılır. Planlanmış iş bu yolla önce "Devam ediyor"a geçer, sonra tamamlanır. Montajda muayene kontrol listesi kuralı değişmez. Teknisyen (saha) bu seçeneği görmez.
- **Kalıcı süzgeç (teklif, sözleşme, iş emri):** diğer listelerdeki gibi süzgeçler (tür, durum, arama vb.) adreste tutulur; kayda girip geri dönünce kaybolmaz, bağlantı paylaşılınca aynı süzgeç açılır.
- **Arama kutusu adreste (23.12.2026):** süzgeçleri henüz adreste olmayan listelerde de arama kutusuna yazılan adrese (`?q=`) yazılır; kayda girip geri dönünce arama kutusu dolu ve liste süzülü açılır: Personel, Kullanıcılar (Giriş ve rol), Cari bakiyeleri, Demirbaşlar, Denetim ve etiketler (etiketler ve denetim kayıtları sekmeleri; sekme değişince arama boşalır), Mesaj geçmişi, Portal kullanıcıları, Satın alma, Tedarikçiler, Bakımlarım, Denetimlerim, Aracımdaki stok, Kişiler, Görüşme notları, Müşteri mesajları, Sözleşmesiz asansörler. Bu sayfaların diğer seçimleri (sekme, durum) şimdilik adrese yazılmaz.
- **Teklif arşivi (19.12.2026 Cenk):** iptal edilen ve reddedilen teklifler ile geçerlilik tarihi **30 günden uzun süre önce** dolmuş teklifler teklif listesinde **"Arşiv"** sekmesinde toplanır; varsayılan görünümde (durum seçilmemişken) görünmez. Kayıt silinmez, durumu değişmez: arşivdeki teklif açılıp işlem yapılabilir. Süresi yeni dolan (30 günü geçmemiş) teklifler listede kalır; geç gelen onay ofisçe işlenebilir (ör. 10 gün geçerli teklif 12. gün onaylandı) ve işlenince arşivden çıkar. Durum süzgecinden "İptal", "Reddedildi" ya da "Süresi doldu" seçilince de görünür. Excel ekrandaki süzgeci aynen kullanır; cari, bina ve asansör kartlarındaki teklif listeleri değişmez.

### Ofisin günlük hızı: ana sayfa ve Onaylar (19.12.2026, Ar-Ge "hızlı kazanımlar" 1-3)

- **"Dikkat isteyenler" süzgeçli açılır:** her satır ilgili listeyi o satırın süzgeciyle açar (süzgeç adreste kalır): mahsur → arıza listesi yalnız mahsur arızalar (`/faults?trapped=true`), havuz → yalnız havuzda bekleyen (`status=OPEN`), süresi geçmiş iş emri → iş emirlerinde "Süresi geçen" sekmesi, etiket satırları → etiket durumuna göre süzülmüş denetim listesi, teklif satırları → ilgili teklif görünümü. Sözleşme bitişi ve kritik stok listeleri adresten süzgeç okumadığı için şimdilik süzgeçsiz açılır (o ekranların ekibine bırakıldı).
- **Yeni satırlar (yetkiye göre; yetkisi olmayana görünmez, sunucu ayrıca denetler):** "Onay bekleyen iş" (Onaylar kutusundaki izin/avans/harcama/tahmini çıkış, parça fiyatı, portal kaydı, denetim kaydı ve hesap silme talepleri; işe dönüşmeyen teklifler ve işlenemeyen saha kayıtları kendi satırlarında ayrı sayılır) → Onaylar; "İşlenemeyen saha kaydı" (`field.unprocessed`) → açık kayıtlar listesi.
- **Geciken bakım sayı kutusu:** ana sayfadaki dört sayı kutusundan "Aktif sözleşme" kalktı, yerine **"Geciken bakım"** geldi (`maintenance.read`; günü geçmiş ya da önceki aydan kalmış, yapılmamış bakım; bakım listesindeki "Gecikti" süzgeciyle aynı sayı). Kutuya basınca bakım listesi "Gecikti" süzgeciyle açılır. Sıfırdan büyükse kırmızı çerçeveli görünür.
- **Telefonda ilk ekran sayılarla açılır:** karşılama kutusundaki "Arıza aç / Yeni cari" düğmeleri telefonda gizlenir (aynı işler alttaki "+" düğmesinde); "Günü başlat" kartı ofis ve yetkili ana sayfasında telefonda tek satırlık şerit olur (saha personelinde büyük kart kalır); "Yönetim paneli" bağlantısı sayı kutularının altına iner ve telefonda tek satırlık şerittir. Bilgisayarda görünüm değişmez.
- **"Günü başlat" yalnız puantajı tutulanlara (Cenk'in 8. kararı, ekip önerisiyle):** kart ana sayfada yalnız `attendance.record` izni olan kişide çıkar; firma sahibi (Yetkili rolü bütün izinlere kendiliğinden sahip olduğu için) puantajı tutulmayan kişi sayılır ve ana sayfasında kart çıkmaz. **19.12.2026 Cenk kararı:** ofis çalışanlarının mesaisi tutulur (ofis rolünde `attendance.record` açık kalır), yetkililerin tutulmaz: firma sahibine ana sayfada kart çıkmaz, sabah "mesaini başlat" ve akşam "bitirmeyi unuttun" hatırlatmaları da gitmez (yalnız izni rolünde açıkça olanlara gider). "Benim işlerim" sayfasındaki düğme değişmedi.
- **Onaylar satırdan onaylanır:** izin, avans (karar bekleyen) ve harcama satırında **Onayla** ve **Reddet** düğmeleri vardır. Reddet gerekçe ister (boş gönderilmez). Satırlar seçilip **"Seçilenleri onayla"** ile toplu onaylanır; işlem bitince liste sayfa yenilenmeden güncellenir. Kendi talebinin satırında Onayla/Reddet ve seçim kutusu yoktur (yerine "Kendi talebinizi başka bir yetkili onaylamalı."); toplu onay kendi talebini **atlar ve sonuçta kaç talebin bu yüzden atlandığını yazar** (firma sahibi dahil, sunucu da engeller).
- **İnceleme isteyen izin satırdan onaylanmaz:** izin talebinde uyarı varsa (yıllık izin bakiyesi eksiye düşüyor, aynı gün izinli sınırı aşılıyor, nöbet haftasına denk geliyor) satırdan veya toplu onay yapılmaz; sonuçta "açıp karar verin" yazar ve talep listede kalır. Bu izinler talep sayfasındaki onay penceresinden (nöbet devri seçimiyle) onaylanır.
- **Telefonda "Menü" sekmesinde onay rozeti:** alt çubuktaki "Menü" sekmesinin üstünde bekleyen onay sayısı (yan menüdeki "Onaylar" rozetiyle aynı sayı) görünür.
- **Onaylar adresi yetkisiz kişide kapalı:** onay kaynağı izinlerinden hiçbiri olmayan kişi (ör. teknisyen) /staff/approvals adresini yazınca "Bu sayfayı görme yetkiniz yok" görür.

### Menü sadeleştirme (19.12.2026, Cenk onayı)

Ar-Ge tur 5 taslağı (`ar-ge-inceleme/tur-5-menu/ozet.md`) olduğu gibi onaylandı ("Evet, uygula"). **Hiçbir sayfa ve adres kaldırılmadı, hiçbir yetki değişmedi**; yalnız menüdeki yerler ve adlar değişti. Menü her madde kendi izniyle süzülmeye devam eder.

- **Gruplar ve sıra:** Genel · Saha işleri · Müşteriler · Satış · Finans · Stok · Personel · Raporlar · Ayarlar. Gruplar kapalı gelir, aynı anda tek grup açık kalır, bulunulan sayfanın grubu açık gelir. Genel grubu katlanmaz.
- **Yetkili (bütün izinler) menüsü, 33 madde:** Genel (Ana sayfa, Onaylar, Benim işlerim) · Saha işleri (Arızalar, Bakım planı, İş emirleri, Denetim ve etiketler, Parça talepleri, Nöbet takvimi) · Müşteriler (Cariler, Asansörler, Portal kullanıcıları) · Satış (Teklifler, Sözleşmeler) · Finans (Cari bakiyeleri, Tahsilatlar, Kasa ve bankalar, Çekler, Ay sonu) · Stok (Malzemeler, Depolar, Stok hareketleri, Stok sayımı) · Personel (Personel, İzin takvimi, Puantaj, Avans ve harcamalar, Demirbaş ve zimmet, Performans) · Raporlar (Raporlar) · Ayarlar (Ayarlar, Mesaj geçmişi, İşlem geçmişi).
- **Yeni adlar:** Arıza listesi → Arızalar, Bakım listesi → Bakım planı, Acil parça talepleri → Parça talepleri, Denetim / Etiket takibi → Denetim ve etiketler, Firma ayarları → Ayarlar (sayfa başlığı da), teknisyendeki İşlerim → İş emirlerim. Ctrl+K araması eski adları da bulur.
- **Saha kopyaları:** Arızalarım, Bakımlarım, İş emirlerim, Denetimlerim, Aracımdaki stok (ve Tahsilatlarım) yalnız ofis listesini görmeyen kişinin menüsünde durur. Ofis listesini de gören kişi (yetkili) bunlara **Benim işlerim → Saha işlerim** bölümünden gider (her bağlantı kendi izniyle).
- **Onaylar'a taşınanlar:** İşlenemeyen saha kayıtları ve Hesap silme talepleri menüden kalktı; Onaylar kutusundan açılır (Onaylar maddesi bu sayfalarda seçili görünür, rozet aynı).
- **Birleşmeler (sayfa üstünde sekme):** Ay sonu = Borç yazılacaklar + Faturalanacaklar / BAYT; Personel = Personel kartları + Giriş ve rol (kullanıcılar); Avans ve harcamalar = Avanslar + Harcamalar (yalnız harcama izni olan ofiste madde "Harcamalar" adıyla görünür); Raporlar'ın ilk sekmesi Yönetim paneli (izni olana); Sözleşmeler içinde Sözleşmesiz asansörler sekmesi. Yetkisi olmayan sekme görünmez.
- **Ayarlar içinde "Yönetim ve veri" bölümü:** Roller ve yetkiler, Veri aktarımı, Açılış Fişi yükle, Yedekler, Veri temizliği, Sorunları tara (21.12.2026; her biri kendi izniyle). Ayarlar maddesi bu sayfalarda seçili görünür; Ayarlar'ı görme izni olmayan ama bunlardan birine izni olan kişide madde ilk izinli sayfaya gider.
- **Teknisyen menüsü:** grup başlığı yok, tek düz liste: Ana sayfa, QR okut, Arızalarım, Bakımlarım, İş emirlerim, Denetimlerim, Tahsilatlarım, Aracımdaki stok, Nöbet takvimi, Benim işlerim. Cariler ve Asansörler teknisyen menüsünde gösterilmez (taslaktaki öneri); yetkileri değişmedi, sayfalar QR, arama ve iş kayıtlarından açılır.
- **Telefon çekmecesi:** listenin altında Profilim, Bildirim tercihlerim ve Çıkış (bütün personel). Alt çubuk ve "+" Hızlı oluştur değişmedi.
- **Eski adresler:** hepsi aynen açılır; birleşen sayfada eski adres kendi sekmesini seçili açar (ör. `/account/invoicing` → Ay sonu, Faturalanacaklar sekmesi; `/users` → Personel, Giriş ve rol sekmesi).

### Menü: Aktif şantiyeler ve İdari işler (24.12.2026, Cenk isteği, sözlü)

> Cenk (24.12.2026): "Saha işlerinin hemen üstüne İdari işler başlığı atıyoruz ve altına onayları alıyoruz, raporları alıyoruz, nöbet takvimi, parça talepleri… Yine idari işlerin içine teklifler ve sözleşmeleri de alıyoruz. Hatta bunun altına Teklif takip ekleyelim." / "Ana sayfanın hemen altına Aktif şantiyeler ekleyeceğiz."

"Menü sadeleştirme" (19.12) bölümündeki grup düzeninin yerine geçer; kalan kurallar (kapalı gruplar, tek açık grup, izinle süzme, eski adresler, teknisyenin düz menüsü) aynen geçerlidir. **Hiçbir sayfa, adres ve yetki kaldırılmadı.**

- **Gruplar ve sıra:** Genel · İdari işler · Saha işleri · Müşteriler · Finans · Stok · Personel · Ayarlar. "Satış" ve "Raporlar" grupları boşaldığı için kalktı.
- **Genel:** Ana sayfa → **Aktif şantiyeler** (iş emirleri sayfası `/work-orders`, iş emri okuma izniyle; eski adı "İş emirleri", Ctrl+K eski adı da bulur) → Benim işlerim → Görevler. "İş emirleri" maddesi Saha işleri'nden kalktı (aynı sayfa).
- **İdari işler** (sıra Cenk 24.12.2026 01:50): Onaylar (Genel'den taşındı; sayı rozeti aynı, İşlenemeyen saha kayıtları ve Hesap silme talepleri yine Onaylar'dan açılır) · Parça talepleri · **Teklif takip** (yeni, aşağıda) · Teklifler · Sözleşmeler (Sözleşmesiz asansörler sekmesiyle) · Nöbet takvimi · Raporlar (ilk sekme Yönetim paneli; Dışa aktarımlarım yine Raporlar'ın altında). Parça talepleri ve Nöbet takvimi Saha işleri'nden taşındı.
- **Saha işleri:** Arızalar · Dağıtım panosu · Bakım planı · Takvim · Denetim ve etiketler.
- **Teknisyen menüsü değişmedi** (düz liste, aynı sıra). Teknisyende teklif ve rapor izni olmadığı için İdari işler grubunu görmez; Nöbet takvimi düz listedeki yerinde durur.
- Hızlı menüye "Sayfa ekle" listesi ve Ctrl+K araması Teklif takip'i de bulur (teklif görme izni olana).

### Teklif takip (24.12.2026, Cenk isteği, sözlü)

> Cenk: "Bakım teklifleri, revizyon, montaj, tamirat, parça teklifleri… bütün tekliflerini tek ekranda alt alta, bir Excel düşün: carinin adı, teklif tarihi, asansör adedi, durak sayısı, kapasitesi, teklif numarası, teklif tutarı. Hemen sağında seçenekler: Beklemede, gönderildi, reddedildi, onaylandı, iptal edildi."

- **Yer ve yetki:** İdari işler > Teklif takip (`/quotes/tracking`). Teklif görme izni (`quote.read`) olan açar; teknisyen ve müşteri tarafı açamaz (menüde yok, adresle "yetkiniz yok", sunucu 403). Satırdaki durum değiştirme seçenekleri kişinin ilgili iznine göre görünür; asıl denetim sunucudadır.
- **Tablo:** bütün türler (bakım, revizyon, montaj, tamirat, parça) tek listede. Sütunlar: cari adı (bina ve teklif başlığı altında küçük), teklif tarihi (hazırlandığı gün; gönderildi sekmesinde gönderim günü ve kaç gündür beklediği de yazar), tür, asansör adedi, durak sayısı, kapasite, teklif no, toplam tutar (genel toplam, KDV dahil; tevkifat varsa düşülmüş) ve durum seçici. **İç maliyet ve kâr bu ekrana ve Excel'ine hiçbir yoldan girmez** (maliyet görme izni olan için de).
- **Asansör bilgisi:** teklifin asansörlerinden (teklif başlığındaki ve kalemlerdeki asansör kayıtları; aynı asansör bir kez sayılır). Durak ve kapasite asansör kartından gelir. Birden çok asansörde farklı değerler "8/10 durak", "630/1000 kg" diye küçükten büyüğe yazılır; değeri girilmemiş asansör özetten çıkar. Asansör kaydı olmayan teklifte (aday müşteri, serbest kalem) "—".
- **Süzgeçler:** üstte tür (Tümü / Bakım / Revizyon / Montaj / Tamirat / Parça) ve durum sekmeleri; her sekmede sayı:
  - **Beklemede:** hazırlanmış, henüz gönderilmemiş (taslak).
  - **Gönderildi:** müşteriye gönderilmiş, cevap bekleyen. Geçerlilik süresi dolmuş ama karar verilmemiş teklif de burada "Süresi doldu" rozetiyle kalır (geç gelen onay işlenebilir).
  - **Reddedilenler** (arşiv): reddedilen teklifler; red gerekçesi satırda yazar.
  - **İptal edilenler** (arşiv): iptal edilen teklifler; iptal gerekçesi satırda yazar.
  - Onaylananlar bu ekrandan çıkar (iş emri, sözleşme veya arıza tarafına geçer); ayrı sekmesi yoktur. **Arama yazılınca** sekmeden bağımsız bütün durumlarda (onaylananlar ve işe dönüşenler dahil; eski revizyonlar hariç) arar; arama teklif no, başlık, cari ve bina adında yapılır ve adreste kalır.
  - Eski revizyonlar ve silinen teklifler listede yoktur.
- **Sıralama:** teklif tarihi (yeni → eski varsayılan, eski → yeni) ve tutar (büyükten küçüğe, küçükten büyüğe). Süzgeç, sekme ve sıralama adreste kalır (kayda girip geri dönünce aynı liste).
- **Durum seçici (satırın sağında):** yalnız geçerli geçişler görünür, her değişiklik önce onay penceresi açar; kurallar teklif ayrıntısındakiyle aynıdır, her değişiklik işlem geçmişine yazılır.
  - Beklemede → **Gönderildi (elle işaretle):** teklif müşteriye başka yoldan (elden, WhatsApp, e-posta) verildiyse. Pencere açıkça yazar: *müşteriye SMS, e-posta veya portal bildirimi gitmez*. Geçerlilik süresi teklifteki gün sayısıyla bugünden başlar. Teklif gönderme izni (`quote.send`) gerekir; gönderimdeki diğer kurallar aynıdır (kalemsiz teklif, asansörsüz bakım teklifi gönderilmiş sayılmaz). Kusurdan açılan teklifte kusurlar "Teklif verildi", parça talebinden açılan teklifte talep "Müşteri onayı bekliyor" olur. Seçicide ayrıca **"Müşteriye gönder (SMS / portal)"** bağlantısı teklif sayfasındaki olağan gönderime götürür.
  - Gönderildi → **Onaylandı / Reddedildi:** ofisin müşteri adına karar kaydı (mevcut pencere: kanal, onay veren kişi ve sıfatı, not, belge). Reddedildi'de **red gerekçesi zorunlu** (en az 3 harf; not alanına yazılır). Teklif karar kaydetme izni (`quote.record_decision`) gerekir. Onaylanan teklifin sonrası (iş emri / sözleşme / arıza) mevcut kurallarla yürür.
  - Beklemede veya Gönderildi → **İptal edildi:** gerekçe sorulur (mevcut iptal). Teklif hazırlama izni (`quote.create`) gerekir.
  - Reddedilen, iptal edilen, onaylanan ve işe dönüşen teklifte seçici yoktur; durum rozeti görünür.
- **Satırdan ayrıntı:** satıra (bilgisayarda satırın herhangi bir yerine, telefonda kart satırına) basınca teklif sayfası açılır.
- **Telefon (390 px):** tablo yerine kart satırı: cari adı ve tutar üstte; teklif no, tür, tarih ve asansör özeti altta; durum seçici kartın altında tam genişlik, büyük dokunma alanıyla. Süzgeçler telefondaki ortak süzgeç çubuğunda.
- **Excel:** ekrandaki sekme, tür, arama ve sıralamayla aynı satırlar ve sütunlar (maliyet/kâr yok). Mevcut dışa aktarım kuralları (rapor dışa aktarma izni, indirme geçmişi, büyük dosya arka planda) geçerlidir.

### Geri düğmesi: gelinen yere dönüş (22.12.2026, Cenk'in ekran videosu)

> Cenk (22.12.2026): "Carilere gidiyorum, bir cariye giriyorum, onu pasif ediyorum… Oradan geri gelmek istediğimde beni Tekliflere gönderiyor. Halbuki carilere geri gelmesi lazım." (17.12'deki "telefonda sayfalardan geri dönmek zahmetli" kaydının devamı.)

- **Geri = gelinen sayfa:** "‹ Geri" (telefonda üst çubuk, bilgisayarda sayfanın üstündeki düğme) ve soldan çekme, kullanıcıyı bu sayfaya uygulama içinde hangi sayfadan geldiyse oraya, kaldığı yerden (süzgeç, sekme, kaydırma) döndürür. Düğmenin üstündeki ad gidilecek sayfanın adıdır (ör. "‹ Cariler", "‹ TKL-2026-0012").
- **Aynı sayfadaki işlemler hedefi değiştirmez:** pasife al, arşivle, kaydet, sekme/süzgeç değiştir, sayfayı yenile.
- **Form kaydedilince** açılan ayrıntıdan geri, formdan önceki sayfaya döner (kaydedilmiş forma değil).
- **Döngü olmaz:** bir sayfaya gezinirken yeniden gelindiyse (cari → bina → aynı cari) geri, o sayfaya ilk gelinen yere döner.
- **Doğrudan adres / bildirim / yeni sekme** ile açılan sayfada uygulama içi geçmiş yoktur; geri sayfanın sabit üst sayfasına gider (ör. cari → Cariler). Soldan çekme yalnız "‹ Geri"si olan alt sayfada çalışır (19.12 kararı) ve aynı hedefe gider.
- **Merkez sayfalardan açılan alt sayfalar (23.12.2026, Cenk: "Roller ve yetkiler'den Ayarlar'a dönemedim"):** menüde kendi maddesi olmayan, bir merkez sayfanın içinden açılan sayfalar alt sayfadır: üst çubukta "‹ …" düğmesi ve soldan çekme vardır (hamburger yok). Ayarlar'dan açılanlar (Roller ve yetkiler, Veri aktarımı, Açılış fişi, Yedekler, Veri temizliği, Sorunları tara, Mesaj şablonları, Hızlı menü) → sabit üst **Ayarlar**; Raporlar listesinden açılan her rapor → **Raporlar** (Yönetim paneli Raporlar'ın sekmesidir); Onaylar'dan açılanlar (İşlenemeyen saha kayıtları, Hesap silme talepleri) → **Onaylar**; zilden açılan Tüm bildirimler ve kişi menüsünden açılan Profilim → **Ana sayfa**. Hedef yine gelinen yerdir; sabit üst sayfa yalnız doğrudan açılışta kullanılır. Menüde kendi maddesi olan sayfalar (Silinenler, İşlem geçmişi, Kullanıcılar, stok sayfaları vb.) menü sayfasıdır; listesi `apps/web/src/lib/sub-pages.ts`.

### Ar-Ge tur 8 (satış tamamlama) (22.12.2026, Ar-Ge satış incelemesi; proje sahibi onayı)

- **Sözleşme: PDF.** Sözleşme ayrıntısında "Sözleşme PDF'i" düğmesi (görüntüle / paylaş / indir / yazdır; diğer PDF düğmeleriyle aynı). Belge imzaya götürülecek bakım sözleşmesidir: üstte firma (Ayarlar'daki ad, adres, telefon, e-posta, vergi dairesi/no, logo), **taraflar** (yüklenici = firma; işveren = cari: ad, adres, vergi dairesi/no, telefon), sözleşme no, **süre** (başlangıç–bitiş, kendiliğinden uzayıp uzamadığı). **Asansör tablosu (yönetmelik gereği):** her asansörün sistem kodu (AL-…), **asansör kimlik (tescil) numarası**, adı, binası ve **adresi** ve aylık bakım ücreti. Kimlik numarası girilmemiş asansörde satır "—" yazar; ayrıntı sayfası PDF'ten önce "N asansörün kimlik numarası girilmemiş" uyarısı gösterir. Sözleşmeden çıkarılmış asansörler belgeye girmez. **Ücret:** aylık toplam, KDV (teklif ayarlarındaki varsayılan oran; carinin "KDV ekle" ayarına göre fiyat KDV hariç ya da dahil sayılır), carinin varsayılan tevkifatı varsa tevkifat ve aylık ödenecek tutar; hesap bakım borcunun yazıldığı kuralla aynıdır. Ödeme notu ve şartlar, en altta firma ve işveren için kaşe/imza alanları. **İç maliyet, kâr, Liftdesk aktarım verisi belgeye hiçbir yoldan girmez.** Taslak sözleşmede her sayfada "TASLAK" şeridi ve filigranı; feshedilmiş / süresi dolmuş sözleşmede durum başlıkta yazar.
- **Sözleşme: PDF yetkisi.** Sözleşmeyi görme izni (`contract.read`) olan personel indirir; izni olmayan "yetkiniz yok", başka firmanın sözleşmesi "bulunamadı". Portalda sözleşme ekranı olmadığı için müşteri tarafına bu turda açılmaz (yalnız panel).
- **Sözleşme: bitişe kalan gün.** Sözleşme listesindeki "Bitişi yaklaşan" seçimi 30 / 60 / 90 gün olur (kalıcı süzgeç; adreste `expiring=30|60|90`, eski `expiring=true` 30 gün açılır). Seçilen süre içinde biten aktif sözleşmeler bitiş tarihine göre sıralanır; Excel aynı süzgeçle iner.
- **Sözleşme: "Yenile" düğmesi.** Aktif ya da süresi dolmuş sözleşmenin ayrıntısında (sözleşme yönetme + teklif hazırlama izni olana) **Yenile** düğmesi: artış yüzdesi sorulur, listedeki toplu yenilemeyle aynı yüzdeli yenileme teklifi (taslak) açılır ve doğrudan o teklife gidilir. Sözleşmenin açık (taslak / gönderildi / onaylandı) yenileme teklifi varsa yenisi açılmaz; düğme "Yenileme teklifini aç" olur.
- **Sözleşme: zam bildirimi.** Yenileme teklifi müşteriye gönderilirken (mevcut gönderim: bina yöneticisine SMS + PDF'li e-posta + portal bildirimi) olağan "teklif hazır" metni yerine **"Zam bildirimi"** metni gider: yeni aylık ücret ve geçerlilik (yeni dönem başlangıç) tarihi yazar, teklifi inceleme/onaylama bağlantısı içerir. Yeni kanal yok; metin Ayarlar > Mesaj şablonları'ndan düzenlenir (SMS ve e-posta; bağlantı silinemez, ücret değişkeni isteğe bağlı çıkarılabilir). Ücret müşterinin ödeyeceği satış fiyatıdır; iç maliyet metne girmez.
- Hedef süre: Her arızanın bir **sahaya varış hedefi** vardır; süre arızanın açıldığı andan teknisyenin sahaya vardığı ana (varış kaydı) kadar ölçülür. Firma Ayarlar > Arıza bölümünde üç süreyi dakika olarak girer: **mahsur kalma** (varsayılan 30 dk), **acil** (varsayılan 2 saat = 120 dk), **normal** (varsayılan 8 saat = 480 dk). Mahsur kalma acilden önce gelir. Yalnız ayar yetkisi olan (`settings.manage`) değiştirir; değişiklik işlem geçmişine yazılır.
- Hedef süre: Normal arıza için "mesai içinde aynı gün" yerine **8 saat** seçildi: kural tek ve herkes için aynı; gece veya hafta sonu açılan arızada da sayaç akar. **Mesai dışı ve tatil yok sayılmaz** (duvar saatiyle sayılır). Firma isterse normal süreyi büyütebilir (en çok 7 gün).
- Hedef süre: Arıza listesinde ve arıza ayrıntısında, sahaya varılmamış açık arızada **"Kalan 12 dk"** ya da **"Gecikti 5 dk"** rozeti görünür; sayaç sayfada dakikada bir kendiliğinden ilerler ve bilgisayarın/telefonun saatine değil **sunucu saatine** göre hesaplanır. 60 dakikadan uzun süreler "1 sa 20 dk" diye yazılır. Varış olunca rozet **"Hedefte vardı"** ya da **"8 dk geç vardı"** olur. İptal edilen ve sahaya gidilmeden ofisten kapatılan arızada rozet yoktur.
- Hedef süre: Arıza listesinde **"Gecikenler"** süzgeci: açık, sahaya varılmamış ve hedef süresi geçmiş arızalar. Süzgeç adreste kalır (bağlantı paylaşılınca aynı liste açılır). Üst banttaki sayılar değişmedi.
- Hedef süre: Hedef aşılınca **bir kez** "AR-… hedef süreyi aştı" bildirimi gider: atanmış teknisyene ve arıza atama yetkisi (`fault.assign`) olanlara (firma sahibi dahil). Uygulama içi (zil) + anlık bildirim; **SMS gitmez**. Varılmış, kapanmış, iptal veya silinmiş arızaya gitmez; başka firmaya gitmez. Hedefi 24 saatten daha önce dolmuş eski arızalara (özellik ilk açıldığında) toplu bildirim gönderilmez. Bildirim tercihlerinde ayrı kategori: **"Hedef süreyi aşan arızalar"** (kapatılabilir; zilde yine görünür; yalnız arıza atayan veya üstlenen personelde listelenir).
- Hedef süre: Telefon uygulamasında teknisyenin "Arızalarım" kartında ve ofisin açık arızalar listesinde aynı rozet (aynı hesap). Çevrimdışında son bilinen sunucu saati farkıyla akar; kuyruktaki varış "vardı" sayılır.
- Hedef süre: **Ertelenen arıza** (23.12.2026): süre ertelenen günün 09:00'ından sayılır, o ana kadar rozet, Gecikenler ve bildirim yoktur (bkz. "Arıza erteleme").
- Hedef süre: Raporlardaki "arıza hedef süreleri" (Aşama 13, isteğe bağlı, renk için) ayrı ayardır ve değişmedi; canlı sayaç ve uyarı bu yeni ayarı kullanır.

Kararlar (22.12):
- **Teknisyen cari ve asansör listesine göz atmaz; asansöre QR veya aramayla ulaşır.** Kapsamı "kendi işleri" (`ASSIGNED`, hazır Teknisyen rolü) olan kişi `/customers` ve `/elevators` liste sayfalarını adresle de açamaz ("Bu sayfayı görme yetkiniz yok"). Sunucuda cari ve asansör liste uçları bu kişiye yalnız **en az 2 harflik aramayla** yanıt verir (yoksa `400 SEARCH_REQUIRED`); asansör listesi tek bir bina veya cariyle daraltılmışsa (bina/cari sayfasındaki asansörler) arama gerekmez. Arama sonuçları yine yalnız kişinin kapsamındaki kayıtlardır. Asansör, bina ve cari **ayrıntı** sayfaları (QR'dan gelince), QR okutma ve genel arama (Ctrl+K) eskisi gibi çalışır. Arıza aç ve denetim ekle ekranlarındaki asansör seçici teknisyende boşken liste getirmez, 2 harf yazınca arar. Rol izinleri değişmedi (migration yok); ofis, yetkili ve kapsamı firma geneli (`TENANT`) olan teknisyen etkilenmez.
- **Ofisin telefondaki alt çubuğunda "İşlerim" sekmesinin adı "Benim işlerim"** (sayfa başlığıyla aynı). 390 px'ten dar ekranda sığmadığı için orada kısa ad "İşlerim" görünür; erişilebilir ad her zaman "Benim işlerim"dir. Yalnız ad değişti, sekme ve adres aynı.
- **Dil seçici üst çubuktan kalktı.** Dil, kullanıcı menüsünde Görünüm'ün altındaki "Dil" bölümünden (Türkçe / English; seçim profile de kaydedilir) ve Profilim sayfasından seçilir. Giriş ekranındaki ve hesap silme sayfasındaki dil seçimi kalır.

### Ar-Ge tur 9 (yönetim özeti) (22.12.2026, Ar-Ge raporu "Patronun ay özeti")

- Ay özeti: Raporlar > Yönetim paneli başlığında **"Ay özeti"** sayfası (`/reports/month-overview`). Üstte ay seçici; varsayılan içinde bulunulan ay (Türkiye saati), gelecek ay seçilemez. Her kutucuğun altında **geçen ayla kıyas**: ↑/↓ ok, yüzde ve geçen ayın değeri (iyi yön yeşil, kötü yön kırmızı; arıza, gecikme, harcama ve varış süresinde düşüş iyidir). Yeni veri tutmaz; sayılar mevcut rapor tanımlarından gelir.
- Ay özeti: **Kim görür.** Yönetim paneli izni olan (`report.dashboard`; hazır rollerde yalnız firma sahibi) görür; ofis ve teknisyen sayfayı da PDF'i de açamaz ("yetkiniz yok"), menüde görmez. Her bölüm ayrıca o modülü görme iznine bağlıdır (bakım, arıza, sözleşme, cari, tahsilat). **Personel harcaması** harcama onay izniyle (`expense.approve`), **verilen avans** avans yönetim izniyle (`advance.manage`), **malzeme maliyeti ve gerçek kâr** kârlılık raporunun izinleri (`report.profit` + malzeme maliyeti + iş emri maliyeti) ve harcama onay izniyle görünür; izni olmayana bu satırlar hiç gelmez. Kişi kapsamlı (yalnız kendi işleri) kullanıcı göremez.
- Ay özeti: **İş sayıları.** *Yapılan / planlı bakım*: bakım listesinin o ayki sayıları. *Geciken bakım*: içinde bulunulan ayda bakım listesindeki "Gecikti" ile aynı (yapılmamış ve planlanan günü geçmiş ya da önceki aydan kalmış); geçmiş ayda o ayın bakımlarından **ay sonunda hâlâ yapılmamış** olanlar. *Açılan arıza*: ayda açılan, iptal edilmeyen; *kapanan*: ayda giderilen; *açık arıza*: içinde bulunulan ayda şu an açık olanlar, geçmiş ayda **ay sonunda açık kalanlar**; *mahsur*: ayda açılan mahsur kalma arızası. Silinen arıza ve bakım sayılmaz. *Ortalama sahaya varış*: yönetim panelindeki tanım (atama/üstlenme → varış, dakika), ayda açılan arızalarda. *Hedefi aşan arıza*: ayda açılan arızalardan sahaya hedef süreden (tur 8 hedef süresi: mahsur / acil / normal, bugünkü ayar) geç varılan ya da hâlâ varılmamış ve süresi geçmiş olanlar (rozetteki "geç vardı" / "Gecikti"). *Bekleyen onay*: Onaylar kutusundaki sayı (kişinin yetkisi olan kaynaklar); anlık olduğu için yalnız içinde bulunulan ayda görünür.
- Ay özeti: **Para.** *Sözleşmelerden beklenen aylık gelir*: referans günde (içinde bulunulan ay için bugün, geçmiş ay için ayın son günü) geçerli sözleşme fiyatlarının toplamı; aylık bakım borcunun yazıldığı kuralla aynı (taslak olmayan, gün aralığında, feshedilmemiş sözleşme; sözleşmeden çıkarılmamış asansör), KDV hariç, yalnız TL. *Ciro*: o ay yazılan borç, KDV hariç (yönetim paneliyle aynı). *Tahsilat*: o ay giren TL tahsilat (ters kaydedilen hariç; döviz ayrı tutulur, toplama girmez). *Tahsilat oranı* = tahsilat ÷ KDV dahil ciro (tahsilat KDV dahil para olduğu için). *Personel harcaması*: harcama günü o ayda olan onaylı TL harcamalar. *Verilen avans*: o ay ödenen avanslar; maaştan düştüğü için gidere sayılmaz, bilgi satırıdır. Sistemde maaş tutulmadığı için maaş yoktur.
- Ay özeti: **Gerçek kâr** = kârlılık raporundaki kâr (ciro − bakım/arızada kullanılan malzemenin alış maliyeti − teslim edilen iş emrinin malzemesi ve iş emrine bağlı onaylı harcamaları) − iş emrine bağlı olmayan onaylı personel harcamaları. İşçilik ve maaş dahil değildir. Alış fiyatı eksik kalem varsa "maliyet eksik olabilir" uyarısı çıkar.
- Ay özeti: **Kopyala** düğmesi WhatsApp'a yapıştırılacak düz metin üretir (gün sonu özetiyle aynı desen; kişinin göremediği satırlar metne girmez). **PDF** düğmesi (görüntüle / paylaş / indir / yazdır) aynı sayıları iç belge olarak basar ("gizli" alt bilgisi); müşteriye gitmez, her indirme işlem geçmişine yazılır.
- Ay özeti: Ana sayfada yönetim paneli bağlantısının yanında küçük **"Bu ay"** bağlantısı (yalnız yönetim paneli izni olana). Telefon uygulamasına eklenmedi; web paneli telefonda düzgün görünür (dar ekranda kutucuklar ikili sütun, sayfa sağa taşmaz).
- Karne: **Müşteriye performans karnesi.** Cari ayrıntısında "Performans karnesi" bölümü (akordeon; telefonda kapalı gelir, açılınca hesaplanır). Dönem seçilir: **Son 12 ay** (varsayılan), **Son 3 ay**, **Bu yıl**. Bakım ay ay sayıldığı için "son 12 ay" ve "son 3 ay" bu ay dahil takvim aylarıdır (22.12.2026 → 01.01.2026–22.12.2026; son 3 ay 01.10–22.12); hepsi bugün biter. Her ölçü asansör başına ve cari toplamı olarak verilir. Karneye carinin arşivde olmayan binalarındaki, arşivde olmayan ve montajda olmayan asansörler girer.
- Karne: **Çalışma oranı (servis dışı süre).** Asansörün ayrı bir durum geçmişi tutulmadığı için **arıza kayıtlarından yaklaşık** hesaplanır. Bir arıza asansörü durdurmuş sayılır: mahsur kalma varsa, açılırken "Çalışmıyor" işaretlendiyse, kapanışta "Çalışmıyor" ya da "Parça bekliyor" seçildiyse veya arıza hâlâ açıkken asansör şu an çalışmıyorsa. Servis dışı süre arızanın açılışından başlar; "Çalışıyor" kapanışta kapanış anında, açık arızada şimdi biter; "Çalışmıyor/Parça bekliyor" kapanışta aynı asansörün sonraki "Çalışıyor" kapanışına kadar sürer (sonraki kapanış yoksa: asansör hâlâ çalışmıyorsa şimdiye kadar, çalışıyorsa kapanış anında biter). Üst üste binen süreler bir kez sayılır. Çalışma oranı = 1 − servis dışı süre / izlenen süre; izlenen süre dönem başından (asansör sisteme daha sonra girdiyse giriş anından) bugüne kadardır. İki ondalıkla yazılır; servis dışı süre varken %100 yazılmaz (en çok %99,99). Çalışırken açılıp "Çalışıyor" kapanan arıza servis dışı sayılmaz. Kırmızı etiketle "kullanım dışı" bırakma ve elle durum değişiklikleri bu hesaba girmez (durum geçmişi tutulmuyor).
- Karne: **Arıza sayısı.** Dönemde açılan arızalar; **iptal edilenler (Hatalı ihbar / Asansör çalıştı dahil) ve silinenler hiçbir ölçüye girmez**. Sebebi "kullanıcı hatası" olanlar sayıya girmez, ayrıca gösterilir (B.2 ile aynı kural). Mahsur kalma sayısı ayrıca yazılır.
- Karne: **Ortalama sahaya varış** = dönemde açılmış ve sahaya varılmış arızalarda açılıştan varışa geçen sürenin ortalaması (duvar saati). **Hedef sürede varış oranı** = hedef içinde varılan / ölçülen; ölçülen = varılmış arızalar + hâlâ varılmamış ama hedefi geçmiş açık arızalar. Hedefler tur 8'deki ayardır (mahsur / acil / normal; Ayarlar > Arıza). Varılmadan ofisten kapatılan ve süresi henüz dolmamış açık arıza ölçüye girmez. **Mahsur kurtarma süresi** = mahsur arızalarda açılıştan sahaya varışa geçen ortalama süre (ayrı bir "kurtarıldı" anı tutulmadığı için varış anı kullanılır).
- Karne: **Bakımın zamanında yapılması.** Bakım kaydı kendi ayına aittir (geç yapılan bakım kendi ayının bakımıdır). Kendi ayı içinde (Türkiye saatiyle ay bitmeden) tamamlanan **zamanında**, ay bittikten sonra tamamlanan **geç**, ayı bitmiş ve yapılmamış **yapılmadı** sayılır; içinde bulunulan ayın yapılmamış bakımı **bekliyor** olarak ayrı yazılır ve orana girmez. Oran = zamanında / (zamanında + geç + yapılmadı). Silinen bakım girmez.
- Karne: **İmzalı / fotoğraflı form oranı.** Formlar: dönemin aylarına ait tamamlanan bakımlar + dönemde açılıp **sahada** kapatılan arızalar (ofisten "Arızayı gider" ile kapatılanın formu yoktur, girmez). İmzalı = imza alınmış; fotoğraflı = en az bir fotoğraf eklenmiş. İkisi ayrı oran olarak yazılır.
- Karne: **Yıllık denetim etiketi.** Her asansörün son onaylı denetimden gelen etiket rengi, geçerlilik tarihi ve durumu (geçerli / süresi yaklaşıyor / süresi geçmiş / etiket yok; denetim ayarlarındaki hatırlatma süresiyle). Toplamda duruma göre asansör sayısı.
- Karne: **PDF.** "Karne PDF'i" düğmesi (görüntüle / paylaş / indir / yazdır; diğer PDF düğmeleriyle aynı). Firma başlığı, cari adı, dönem, özet, asansör tablosu ve tanımlar notu. **Para, ücret, borç, maliyet, kâr, iç not ve teknisyen adı/telefonu karneye ve PDF'e hiçbir yoldan girmez.** İndirme, İndirme geçmişi'ne "Performans karnesi" olarak yazılır.
- Karne: **Yetki.** Panelde cari okuma **ve** rapor okuma izni olan görür (hazır rollerde yetkili ve ofis). Teknisyende rapor izni olmadığı için göremez ("yetkiniz yok"); başka firmanın carisi "bulunamadı". Kapsamı "kendi işleri" olan kişi yalnız kapsamındaki cariyi açabilir.
- Karne: **Portal.** Karne ticari bilgi içermediği için **bina yöneticisine** açılır: portal menüsünde "Performans karnesi" (aylık bakım özetiyle aynı izin). Yönetici yalnız **kendi binalarındaki** asansörlerin karnesini görür ve PDF'ini indirir (cari yöneticisi carinin tüm binaları); birden çok carisi varsa cari seçer. Görevli (kapıcı) ve sakin göremez; yöneticinin kapsamında olmayan cari "bulunamadı".
- Karne: **24.12.2026 denetim (ekran-portal-09).** (1) Asansör sisteme gireli **30 gün** olmamışsa çalışma oranı yazılmaz, yerine "henüz yeterli veri yok" yazar (birkaç saatlik süreden hesaplanan %2,77 gibi yanıltıcı oranlar çıkıyordu); toplam oran yalnız 30 günü dolmuş asansörlerden hesaplanır. Kural panel, portal ve PDF'te aynıdır. (2) **Müşteri karnesi sadedir:** portal ekranında çalışma oranı, arıza sayısı, ortalama varış, bakımın zamanında yapılması (ve yanıt varsa memnuniyet) gösterilir; asansörler tablo yerine kart olarak listelenir. (3) **İmzalı / fotoğraflı form oranı firmanın iç kalite ölçüsüdür:** portal yanıtına ve portaldan inen karne PDF'ine girmez; paneldeki (ofis) karnede ve ofisin indirdiği PDF'te durur. Proje sahibi isterse yeniden açılır.
- **Müşteri ekranlarında dil ve sadelik (24.12.2026 denetim, ekran-portal-15/16/18/19):** müşteri tarafı kişinin Profilim sayfasında iki adımlı doğrulama ve oturum listesi "Gelişmiş güvenlik" başlığı altında kapalı gelir, oturum satırında IP adresi gösterilmez (personelde değişiklik yok). Bildirim tercihleri sayfası hangi SMS'lerin geldiğini yazar; SMS'i müşterinin kendisinin kapatması **yoktur** (ofis carinin SMS ayarını kapatır; karar bekliyor). Portalda iç dil kullanılmaz: bakım satırında "imzasız" yazmaz, "İşe dönüştü" yerine "Onaylandı, sözleşme hazırlandı", "KDV matrahı" yerine "Ara toplam", makbuzda "Cari" yerine "Müşteri" (makbuz PDF'i dahil). Oturumsuz açık sayfaların (hesap silme, açılamayan belge, bulunamayan sayfa) altında firma adı, telefonu ve adresi görünür; bunlar firmanın kendi iletişim bilgisidir (`/public/branding`), vergi no ve gece hattı açık uçtan verilmez.

### Ar-Ge tur 10 (dağıtım panosu) (22.12.2026, Ar-Ge raporu madde 3 "Dağıtım panosu" ve "Harita görünümü", ilk adım)

- **Ne:** Saha işleri altında **"Dağıtım panosu"** sayfası (`/dispatch`). Ofis tek ekranda "kim nerede, kimin elinde ne var" görür. Bu adım **salt okunurdur**: sürükle-bırak yok; atama ve devretme her arızanın kendi sayfasındaki mevcut "Ata / Devret" akışıyla yapılır (panodaki "Ata" / "Devret" bağlantısı oraya götürür). Zaman çizelgesi ve sürükle-bırak sonraki adımdır. *(23.12.2026: ikinci adımla panodan atama geldi; aşağıda "Ar-Ge tur 10 — ikinci adım".)*
- **Kim görür:** Arıza atama izni olan (`fault.assign`; hazır rollerde yetkili ve ofis). Teknisyen menüde görmez, adresle de açamaz ("yetkiniz yok"; sunucu 403). Kapsamı "yalnız kendi işleri" olan kişi açamaz (pano firmanın bütün işlerini ve personelin konumunu gösterir). Müşteri tarafı açamaz. Bakım bölümü ayrıca bakım okuma iznine bağlıdır; izni olmayana bakımlar hiç gelmez.
- **Gün seçici:** Dün / Bugün / Yarın (varsayılan bugün, Türkiye saati). **Arızalar her zaman şu anki açık arızalardır** (gün seçimi arıza listesini değiştirmez); gün; bakımları, mesai bilgisini ve konum penceresini değiştirir. Dün ve yarın seçilince sayfada bu bilgi kutusu yazar.
- **Sol sütun — açık arızalar:** İptal edilen, kapanan ve silinen arıza gelmez. Sıra: **mahsur en üstte (kırmızı zemin)**, sonra acil, sonra normal; aynı öncelikte havuzdaki (kimseye verilmemiş) önce, sonra en eski açılan. Her satırda öncelik, numara, aşama (**Havuzda / Atandı / Yolda / Sahada**; "Yola çıktım" basılmış atanmış arıza "Yolda"; "Sonra döneceğim" ile sahadan ayrılan yeniden "Atandı"), bina · asansör, cari ve ilçe, atanan kişi ya da "Kimseye verilmedi", tur 8 **hedef süre rozeti** (kalan / gecikti, sunucu saatine göre dakikada bir akar) ve "Ata / Devret / Arızayı aç" bağlantısı. Binanın konumu yoksa "Binanın konumu girilmemiş" yazar.
- **Sol sütun — günün bakımları:** Planlanan günü seçilen gün olan bakımlar ve o gün (Türkiye saati) tamamlananlar; durum **Planlı / Başladı / Gecikti / Yapıldı** (Gecikti = bakım listesindeki kural: yapılmamış ve günü geçmiş), bina · asansör ve sorumlu teknisyen (bakım listesiyle aynı kural: yapan > devralan > asansör kartı). Bugün seçiliyken üstte bakım listesindeki "Gecikti" sayısı (önceki günlerden kalanlar dahil) bağlantı olarak durur; basınca bakım planı "Gecikti" süzgeciyle açılır. Arşivdeki/montajdaki asansörün yapılmamış bakımı görünmez (liste kuralı).
- **Orta sütun — teknisyenler:** Arıza üstlenme ya da bakım yapma izni olan aktif personel (ve panodaki işlerin sahibi olan başka personel). Rozetler: **Nöbetçi** (seçilen günün nöbet haftası; bugün için şu anki devir saatine göre), **İzinde** (o gün onaylı izin; satır soluk ve listenin sonunda), **Sahada** (sahada olduğu açık arıza var), **Mesaide / Günü başlatmadı / Günü bitirdi** ("Günü başlat / bitir" kayıtlarından; yalnız bugün ve geçmiş günde, yarın için yok). Sayılar: elindeki açık arıza, o günün bakımı (kaçı yapıldı). Elindeki işler küçük düğmeler olarak; basınca harita o işe gider. Telefon varsa "Ara". Sıra: mesaide/sahada olanlar, sonra diğerleri, izindekiler en sonda.
- **Son bilinen konum (KVKK):** **Yeni konum takibi yoktur, yeni tablo yoktur.** Yalnız kişinin kendi bastığı iş anlarında telefonun zaten kaydettiği konum okunur: (1) arızada **sahaya varış** konumu, (2) **bakımı başlatma** konumu, (3) **Günü başlat / Günü bitir** konumu. Bunlardan seçilen günün (bugün ve yarın için bugünün şu ana kadarki kısmı) **en yenisi** gösterilir; zaman telefonun konumu aldığı an (yoksa olay anı). O gün hiçbiri yoksa **en son çalıştığı binanın kayıtlı konumu** (son 30 gündeki en son sahaya varış ya da bakım başlatma; zamanı o işin zamanı) "En son çalıştığı bina" diye yazılır. Hiçbiri yoksa "Konum bilgisi yok". İzindeki kişinin konumu haritada gösterilmez. Sayfada bu açıklama yazar.
- **Sağ sütun — harita:** Mevcut Google Haritalar anahtarıyla (bina konumu seçicideki aynı yükleyici). İşaretler: **mahsur kırmızı, acil turuncu, normal sarı, bakım mavi, teknisyen yeşil daire (baş harfli)**; altında renk açıklaması. Listeden (arıza, bakım, teknisyen ya da teknisyenin işleri) bir öğeye basınca harita oraya gider, işaret büyür ve bilgi penceresi açılır (arızada "Arızayı aç", bakımda "Bakımı aç" bağlantısı). Konumu olmayan kayıtların sayısı haritanın altında yazar. **Harita anahtarı yoksa** (yerel/test) ya da harita yüklenemezse harita yerine bilgi kutusu çıkar; liste ve teknisyenler çalışmaya devam eder.
- **Ekran:** Geniş ekranda üç sütun (sol liste, orta teknisyenler, sağ harita; harita yerinde sabit). Telefonda üç sekme: **Liste / Teknisyenler / Harita**; listeden bir öğeye basınca Harita sekmesine geçer. Üst bantta mahsur, havuzda, açık arıza, günün bakımı ve geciken bakım sayıları. **Dakikada bir yenilenir** ("Son yenileme" saati yazar).

### Ar-Ge tur 10 — ikinci adım: panodan atama (23.12.2026, Cenk: "Ar-Ge raporunda büyük özellik 1")

- **Ne:** Dağıtım panosundan iş, teknisyene **sürükle-bırak** ya da **"Ata" düğmesiyle** verilir. Yeni atama kuralı yoktur: arızada arıza sayfasındaki **"Teknisyene ata / Başkasına devret"**, bakımda bakım planındaki **"Teknisyen ver"** ne yapıyorsa aynısı olur (bildirim, mesai içi SMS kuralı, işlem geçmişi, izin uyarısı). İlk adımdaki "salt okunur" kuralı bu adımla kalkar; zaman çizelgesi hâlâ sonraki adımdır.
- **Hangi işler verilebilir:** Arızada **Havuzda / Atandı / Yolda** olanlar (Yolda olan devredilirse "yola çıktı" bilgisi sıfırlanır, arıza sayfasındaki devretmeyle aynı). **Sahada** olan arıza panodan devredilemez (sürüklenmez, düğmesi yok; "Arızayı aç" kalır). Bakımda **Planlı / Gecikti** olanlar (yapılmamış, başlatılmamış); **Başladı / Yapıldı** sürüklenmez. Bakımda değişen yalnız o ayın bakımının teknisyenidir, asansör kartındaki bakım teknisyeni değişmez, günü değişmez. Arıza ataması gün seçiminden bağımsızdır (arızalar her zaman şu anki açık arızalardır); bakım seçilen günün bakımıdır.
- **Kim yapabilir:** Arıza için arıza atama izni (`fault.assign`), bakım için bakım planlama izni (`maintenance.manage`); hazır rollerde yetkili ve ofis. İzni olmayanda kartlar **salt okunurdur**: sürüklenmez, "Ata" düğmesi çıkmaz (ör. bakım planlama izni olmayan ofis kullanıcısı arızaları atar, bakımları yalnız görür). Teknisyen panoyu zaten açamaz. Sunucu her istekte izni yeniden denetler.
- **Masaüstü (fare):** Kart tutulup orta sütundaki bir teknisyenin satırına bırakılır. Sürüklerken teknisyen satırları bırakma alanı olarak çerçevelenir, üzerine gelinen satır vurgulanır. Kartın şu anki sahibine bırakmak bir şey yapmaz. İzindeki teknisyene bırakmak engellenmez (ofis bilerek yapabilir) ama uyarı çıkar.
- **Telefon ve klavye:** Dokunmatik sürükleme zor olduğundan telefonda sürükleme yoktur. **Her kartta "Ata" (atanmışsa "Devret") düğmesi** vardır; basınca arıza sayfasındaki ortak teknisyen seçici açılır (arama, nöbetçi önerisi, her kişinin açık iş sayısı ve izin durumu). Klavyeyle de aynı düğme kullanılır.
- **Harita:** İşarete basınca açılan pencerede **"Teknisyene ata"** düğmesi aynı seçiciyi açar. Ayrıca haritanın altında seçili işin kısa satırı ve "Teknisyene ata" düğmesi durur (harita anahtarı yokken de çalışır). Harita işaretini listeye sürüklemek yoktur (harita kütüphanesinin işaret sürüklemesi sayfadaki listeye bırakmaya uygun değil; seçici yeterli).
- **Teknisyen satırında yük:** Elindeki açık arıza sayısı, o günün bakımı (kaçı yapıldı), Nöbetçi / İzinde / Sahada / Mesaide rozetleri (ilk adımdaki gibi). Atama bekleyen işler satırda hemen yeni sahibinin altında görünür, sayılar ona göre değişir.
- **Geri al (5 saniye):** Bırakınca ya da seçicide kişi seçilince altta **"… atandı — Geri al"** kutusu 5 saniye durur. Atama bu 5 saniye bitince kaydedilir (teknisyene bildirim o zaman gider). **"Geri al"a basılırsa hiçbir şey kaydedilmez**, iş eski yerinde (havuzda ya da önceki kişide) kalır ve kimseye bildirim gitmez. Kutu ✕ ile kapatılırsa ya da sayfadan çıkılırsa bekleyen atama hemen kaydedilir. Gerekçe: havuzdaki arızayı havuza geri koyan bir işlem yoktur; ayrıca yanlış kişiye bildirim/SMS gitmesin. Aynı iş 5 saniye dolmadan başka kişiye bırakılırsa son bırakılan geçerlidir.
- **Uyarılar:** İzindeki kişiye verilince kutuda "… bugün izinde" (bakımda "… bu gün izinde", seçilen güne göre) yazar; arızada kayıttan sonra sunucunun uyarısı da arıza sayfasındaki gibi çıkar ("Seçilen kişi bugün izinde"). Kaydedilemezse (ör. bu arada sahaya varıldı, bakım başlatıldı) hata mesajı çıkar ve pano yenilenir.

### Ar-Ge tur 11 (22.12.2026: görev, takvim, anket, garanti, Belgelerim)

- Görev: **Ne** (22.12.2026, Ar-Ge raporu `pazar-karsilastirma.md` madde 6): her kayda "kime, ne zaman, ne yapılacak" görevi eklenir. Teklif takibi, tahsilat araması, yenileme görüşmesi gibi işler için tek ortak araç. Görev = başlık (zorunlu, en çok 200 harf), not (isteğe bağlı, en çok 2000 harf), **kime** (personel), **son tarih ve saat** (Türkiye saati; saat yazılmazsa 09:00), isteğe bağlı **bağlı kayıt**.
- Görev: **Bağlı kayıt** cari, teklif, arıza, sözleşme, bakım ya da görüşme notu olabilir. Görevin carisi kayıttan kendiliğinden bulunur (teklifin/sözleşmenin carisi, arızanın/bakımın asansörünün binasının carisi, görüşmenin carisi); cari kartındaki "Görevler" bölümü carinin kendi görevlerini ve carinin teklif/arıza/sözleşme/bakım/görüşme görevlerini birlikte gösterir.
- Görev: **Durum** Açık → Tamamlandı ya da İptal. Tamamlarken isteğe bağlı kısa not yazılır; kimin ne zaman tamamladığı görünür. Görev silinmez; yanlış açılan görev iptal edilir. Tamamlanan/iptal edilen görev düzenlenemez. Oluşturma, düzenleme, tamamlama ve iptal işlem geçmişine yazılır.
- Görev: **Gecikti** = açık ve son zamanı geçmiş. **Bugün** = açık ve son zamanı bugün (Türkiye saati) bitmeden; "Bugünkü görevlerim" geciken ve bugünküleri birlikte gösterir.
- Görev: **Görevler sayfası** (menüde Genel'de "Görevler", `/tasks`): sekmeler **Bana atanan / Benim açtıklarım / Tümü**; süzgeç **Açık / Geciken / Tamamlanan / İptal**. Açık görevler en yakın son zamandan sıralanır; gecikenler kırmızı "Gecikti" işaretiyle. Satırda başlık, not, kime, son zaman, bağlı kayıt bağlantısı, "Tamamla" ve (yetkiliyse) "Düzenle / İptal et". Üstte "Görev ekle".
- Görev: **Görüşme notlarıyla tek kavram.** "Geri dönülecek" görüşme notu yerinde kalır (yeni bir görev türü açılmaz). Görüşme satırındaki menüde **"Görev yap"**: geri dönüşü belli bir kişiye ve saate verir (görev görüşmeye bağlı açılır, başlık "Geri dön: …" hazır gelir). Görüşmeye bağlı görev tamamlanınca görüşme de "Geri dönüldü" olur (tamamlama notu sonuç notu olur); görüşmede "Geri dönüldü" basılınca ona bağlı açık görevler de tamamlanır. Görevler sayfasında, görüşme notlarını gören kişiye "N geri dönülecek görüşme" bağlantısı durur (Görüşmeler sayfasının "Geri dönülecek" sekmesine gider).
- Görev: **Kayıt ayrıntısında "Görevler" kartı**: cari, teklif, arıza ve sözleşme ayrıntısında küçük kart; o kaydın açık görevleri (en çok 5) + "Görev ekle" (kayıt hazır gelir) + "Tüm görevler". Kapalıyken özet: "N açık görev" ya da "Görev yok".
- Görev: **Ana sayfada "Bugünkü görevlerim"**: kişiye atanmış, geciken ve bugünkü açık görevler (en çok 5, "Tümü" bağlantısı); hiç yoksa kutu hiç görünmez. Satırdaki "Tamamla" küçük pencerede isteğe bağlı sonuç notu sorar.
- Görev: **Benim işlerim**'de "Görevlerim" kutusu: açık görev sayısı, geciken varsa turuncu işaret; basınca Görevler sayfası "Bana atanan".
- Görev: **Bildirim**: son zaman gelince görev atanan kişiye **bir kez** zil bildirimi + anlık bildirim (SMS yok). Anlık bildirimin metninde görev başlığı yazmaz ("Bir görevinizin zamanı geldi"; başlıkta kişi adı olabilir), zilde başlık görünür. Son zaman sonradan değiştirilirse yeni zamanda yeniden bir kez gelir. Son zamanı 24 saatten önce geçmiş görev için bildirim gönderilmez (eski kayıt yığılmasın). Tamamlanan/iptal edilen göreve gitmez. Bildirim tercihlerinde ayrı kategori **"Görev hatırlatmaları"** (kapatılabilir; zilde yine görünür), yalnız görevleri gören kişiye listelenir.
- Görev: **Yetki.** `task.read` görevleri görme; `task.manage` görev açma, düzenleme, iptal, herkesin görevini tamamlama. Hazır roller: Yetkili ve Ofis Personeli ikisi de; **Teknisyen yalnız `task.read`**: kapsamı "kendi işleri" olduğu için **yalnız kendisine atanmış görevleri görür ve tamamlar**; başkasının görevini göremez, düzenleyemez, tamamlayamaz (sunucu "bulunamadı" der), görev açamaz. Kapsamı "kendi işleri" olan kişide `task.manage` olsa da yalnız kendi görevleri görünür. Görev yalnız görevleri görebilen (`task.read`) aktif personele verilebilir. Kayda göre listede o kaydın modülünü okuma izni de gerekir (ör. teklif görevleri için teklif okuma). Roller sayfasında "Görevler" başlığıyla görünür. Müşteri tarafı (portal) görevleri hiçbir yoldan görmez; görevler PDF'e girmez. Başka firmanın görevi "bulunamadı".
- Görev: **Todoist düzeni (24.12.2026, Cenk; plan belgesi "Görevler (Todoist benzeri) ve Çözüm ortakları planı").** Aşağıdaki maddeler önceki maddelerle çelişirse bunlar geçerlidir.
  - **Çentik:** satırdaki "Tamamla" düğmesi kalktı; satırın başında yuvarlak çentik. Basınca görev not sorulmadan tamamlanır, listeden kalkar, altta 6 saniye "Tamamlandı · Geri al" çıkar. Tamamlanmış görevin çentiğine basınca görev yeniden açılır (**Geri aç**; tamamlayan ve sonuç notu temizlenir, işlem geçmişinde kalır; görüşme notu "Geri dönüldü" kalır; iptal görev açılmaz). Tamamla / Geri aç / Ertele atanan kişide ve görev yöneticisinde.
  - **Satır görünümü:** çentik (öncelik renginde) | başlık, notun ilk satırı, öncelik · kime · alt görev sayısı ("1/3") · bağlı kayıt | masaüstünde sağda, üç noktanın solunda son zaman | üç nokta. Son zaman (Cenk 24.12, görevlerin çoğunda saat olmayacağı için sağa alındı): saatli görevde büyük, kalın saat ve altında BUGÜN / YARIN / GECİKTİ / tarih; saatsiz görevde yalnız gün; tarihsizde hiçbir şey. **Telefonda** saat bilgi satırının başında kalın yazılır ("Bugün 15:00", saatsizde "Bugün"; bugün ve gecikende kırmızı) ve başlık tek satırdır.
  - **Saatsiz görev** (Cenk 24.12): formda ve "Tarih seç" ertelemede saat isteğe bağlıdır; boş bırakılırsa görev yalnız güne bağlanır, o gün içinde öncelikli olanların arkasında sıralanır ve gün bitince (24:00) gecikmiş sayılır. Saat bildirimi saatsiz görevde gün başında (09:00) gelir. Dikey öncelik çizgisi yoktur (Cenk 24.12 kaldırdı). Satıra dokununca ayrıntı penceresi açılır.
  - **Nerede / kimin için ve Çözüm ortağı** (Cenk 24.12, 2. adım): görev penceresinde iki kutu. "Nerede / kimin için": 3 harf yazınca cariler önerilir; seçilen cari görevi cari kartında da gösterir; cari değilse yazılan yazı olduğu gibi kalır ("Efe Plaza"). Bağlı kayıttan (teklif, arıza...) açılan görevde ve alt görevde cari kayıttan / üst görevden gelir, değiştirilemez. "Çözüm ortağı": firma adıyla aranır; bulunamazsa "… ekle" yalnız adla firma kartı açar (aynı ad ikinci kez açılmaz), ayrıntılar sonra rehberden girilir. Arşivdeki firma seçilemez. Satırda cari (ya da yazı) ve firma adı görünür; pencerede firmanın telefonu ve kişileri Ara / WhatsApp / E-posta düğmeleriyle durur. Görev aramasında cari adı, yazı ve firma adı da aranır. Firma aramayı görevleri gören herkes yapar (yalnız ad, tür, telefon); "Ekle" görev açabilende.
  - **Tekrarlayan görev, ekler, tarih tanıma** (Cenk 24.12, 3. adım): pencerede "Tekrar": Yok / Her gün / Hafta içi her gün / Her hafta / Her ay / Her yıl; tarih seçilmeden açılmaz, alt görevde yoktur; tarih kaldırılınca tekrar da kalkar. Tekrarlayan görev tamamlanınca aynı bilgilerle (kişi, öncelik, saat, nerede, çözüm ortağı, alt görevler açık olarak) sonraki görev açılır; tarih bugünden sonraki ilk tekrara gelir (ayın 31'i olmayan ayda son gün), bildirimde "Sonraki: …" yazar. "Geri al" ile tamamlama geri alınırsa sonraki görev, üzerinde değişiklik yapılmadıysa kaldırılır. Ekler: fotoğraf veya PDF, görev başına en çok 10, her biri en çok 10 MB; atanan, görevi açan ve görev yöneticisi ekler; ekleyen ya da görev yöneticisi kaldırır (kaldırılan ek silinmez, gizlenir); görevi gören herkes açar. Hızlı eklemede "yarın 14:00", "cuma saat 9", "5 ocak", "30.12", "haftaya salı", "her gün / hafta içi her gün / her hafta / her ay / her yıl" tanınır, başlıktan çıkarılır ve kaydetmeden önce kutunun altında gösterilir; saat yoksa görev saatsizdir; yalnız saat yazılırsa geçmediyse bugün, geçtiyse yarın.
  - **Öncelik:** Çok acil (koyu kırmızı), Acil (turuncu), Önemli (mavi), Normal (varsayılan). Çentiğin çerçevesi ve satırdaki öncelik yazısı bu renkte.
  - **Sıra ve gruplar:** açık görevler Gecikenler, Bugün, Yarın, Bu hafta (Pazar akşamına kadar), Daha sonra, Tarihsiz başlıklarında; grup içinde önce öncelik (Çok acil en üstte), sonra en yakın saat. Ana sayfadaki "Bugünkü görevlerim" de aynı sırada.
  - **Tarihsiz görev:** son zaman isteğe bağlı ("Tarihsiz" seçeneği). Tarihsiz görev gecikmez, bildirim gitmez.
  - **Üç nokta menüsü** (masaüstünde sağ tık da): Tamamla / Geri aç, Ertele (Bu akşam 18:00 — geçtiyse yok, Yarın 09:00, Haftaya Pazartesi 09:00, Tarih seç…), Ayrıntılar, Düzenle, Sil. Ertele son zamanı değiştirir; yeni zamanda bildirim yeniden bir kez gelir.
  - **Sil** (§3 "Sil düğmesi" kuralı): yalnız görev yöneticisi (`task.manage`, kapsamsız); her durumdaki görev listelerden kalkar, bildirim gitmez, Yönetim > Silinenler'de "Görev" türüyle görünür ve geri getirilir. Alt görevleri de birlikte gizlenir ve birlikte geri gelir. Görevler ekranında "İptal et" kalktı; eski iptal görevler Tamamlanan'da "İptal" işaretiyle durur. Süzgeçler: Açık / Geciken / Tamamlanan.
  - **Tamamlananlar arşivi:** en yeni tamamlanan üstte, gün gün ("Bugün", "Dün", tarih), başlık ve notta aranır. Tamamlanan görevler **süresiz** saklanır (silinmez).
  - **Ayrıntı penceresi:** çentikli başlık, öncelik, not, alt görevler, ne zaman, kime, bağlı kayıt, cari, açan, tamamlayan; altta Tamamla, Ertele, Düzenle, Sil. `/tasks?task=<id>` adresi pencereyi açık getirir (Silinenler bağlantısı).
  - **Hızlı ekleme:** listenin altında "Görev ekle…" kutusu; yazıp Enter'a basınca görev yazana, tarihsiz ve Normal öncelikle açılır. "Ayrıntılı" tam formu açar. Yalnız görev açabilene.
  - **Alt görevler:** pencerede "Alt görev ekle" (başlık + isteğe bağlı açıklama, sınırsız). Tek kademe: alt görevin alt görevi olmaz. Alt görevin kişisi ve carisi üst görevden gelir; üst görevin kişisi değişince alt görevleri de geçer; alt göreve ayrı kayıt bağlanmaz. Alt görevler ana listelerde ve sayılarda görünmez, üst görevin içinde ve satırda "1/3" olarak görünür. Her alt görevin kendi çentiği vardır (atanan kişi de çentikler); üst görev tamamlanınca açık alt görevler de tamamlanır. Ekleme, silme ve "Ayrı görev yap" görev yöneticisinde.
  - **Sürükle-bırak ile alt görev:** görevler sayfasında görevi basılı tutup (telefonda; masaüstünde fareyle tutup) başka bir açık görevin üstüne bırakınca onun alt görevi olur; "Geri al" çıkar. Basılı tutma bu yüzden menü açmaz (menü üç noktada). Alt görevi olan, bağlı kaydı olan ya da kendisi alt görev olan görev taşınmaz; alt görevin üstüne bırakılmaz. Yalnız görev yöneticisi.
  - Yeni işlem geçmişi eylemleri: görev yeniden açıldı, ertelendi, silindi, geri getirildi.
  - Sıradaki adımlar: "Nerede / kimin için" (cari seçimi ya da serbest yazı) ve "Çözüm ortağı" alanları, Çözüm ortakları rehberi (Stok > Tedarikçiler kartı büyütülür, Cenk 24.12 onayı); sonra tekrarlayan görev, fotoğraf/dosya eki, hızlı eklemede tarih tanıma.

- Takvim: **Ne.** Saha işleri altında, Bakım planı'nın yanında **"Takvim"** sayfası (`/calendar`). Ar-Ge raporu (pazar karşılaştırması madde 8): bakım planı, yıllık denetim randevuları, izinler, nöbet ve resmi tatiller **tek takvimde**, teknisyene göre süzülür. **Salt okunurdur**, yeni veri tutmaz; her öğe kendi kaydına götürür ve değişiklik orada yapılır. Takvim kütüphanesi eklenmedi (basit ızgara).
- Takvim: **Kim görür (karar 22.12).** Bakım planını görebilen ofis (bakım okuma izni, kapsamı firma geneli; hazır rollerde yetkili ve ofis) herkesin takvimini görür ve teknisyene süzer. **Teknisyen yalnız kendi takvimini görür**: kendi bakımları, kendi denetim randevuları, kendi izinleri ve kendi nöbet haftaları (başka teknisyenle süzmeye çalışırsa "yetkiniz yok"). Başkalarının izni ve nöbetçinin kim olduğu teknisyene bu sayfadan görünmez (nöbet takvimi sayfası eskisi gibi). Kapsamı "yalnız kendi işleri" olan ofis kullanıcısı da kendi takvimini görür. Bakım ne okuyan ne yapan (ör. depo) ve müşteri tarafı açamaz. Ayrıca her bölüm kendi iznine bağlıdır: denetim randevuları denetim izniyle, izinler izin listesi izniyle (`leave.read` / `leave.approve`), nöbet nöbet okuma izniyle; izni olmayana o bölüm hiç gelmez. Resmi tatiller herkese görünür.
- Takvim: **Menü.** Ofisin menüsünde Saha işleri > Takvim (Bakım planı'nın hemen altında). Teknisyenin düz menüsünde de **"Takvim"** var (Nöbet takvimi'nin altında; 23.12.2026 Cenk kararı); teknisyen orada yalnız kendi takvimini görür.
- Takvim: **Neler girer.** *Bakım*: planlanan günü verilmiş bakımlar planlanan gününde; **yapılmış bakım yapıldığı günde** (Türkiye saati). Durum Planlı / Başladı / Gecikti / Yapıldı (bakım listesi ve dağıtım panosuyla aynı kural), sorumlu teknisyen bakım listesindeki kural (yapan > devralan > asansör kartı). Günü verilmemiş bakım takvimde yoktur (bakım planındaki "Gün verilmemiş"te durur). Silinen bakım ve arşivdeki/montajdaki asansörün yapılmamış bakımı gelmez. *Denetim randevusu*: planlı, ertelenmiş (yeni gününde) ve sonuçlanmış randevular; iptal edilen ve silinen gelmez. *İzin*: onaylı ve onay bekleyen izinler (onay bekleyen "onay bekliyor" yazar; reddedilen ve iptal edilen gelmez), yarım gün işaretli. *Nöbet*: nöbet haftası (pazartesi–pazar) ve nöbetçi. *Resmi tatil*: Ayarlar > Çalışma saatlerindeki tatil listesi.
- Takvim: **İş emirleri ve görevler (24.12.2026 denetim, ekran-masaustu-saha-13).** Takvime iki tür daha girer; ikisi de salt okunur ve kendi kaydına götürür. *İş emri* (revizyon/montaj): planlanan başlangıç–bitiş günleri arasındaki her günde görünür (bitiş boşsa yalnız başlangıç günü); iptal edilen ve silinen gelmez; teknisyen süzgecinde sorumlusu ya da ekibinde olduğu iş emirleri. İş emrini okuyabilen ofis (`workorder.read` / `workorder.manage`) hepsini, kendi takvimindeki teknisyen (`workorder.perform`) yalnız sorumlusu/ekibinde olduklarını görür; izni olmayana bölüm gelmez. Sorumlusu o günlerde onaylı izinliyse uyarı çıkar. *Görev*: son zamanı olan **açık** görevler son gününde (Türkiye saati); tarihsiz, tamamlanan, iptal edilen, silinen ve alt görevler gelmez. Görev izni (`task.read`) olan ofis herkesin, kendi takvimindeki kişi yalnız kendisine atanan görevleri görür. Renk: iş emri camgöbeği, görev gri. Arızalar takvime alınmadı (planlanan günü yoktur; Arızalar ve Dağıtım panosunda durur).
- Takvim: **Görünüm.** **Ay** (varsayılan) ve **Hafta**; ileri/geri ve "Bugün" düğmesi. Masaüstünde ay pazartesiden başlayan ızgara: her gün hücresinde tatil adı, bakım ve denetim sayısı, izinli kişiler ve haftanın ilk gününde nöbetçi. Hafta görünümü aynı ızgaranın tek satırı, daha geniş. **Telefonda gün listesi**: kaydı olan günler (ve bugün) alt alta; güne basınca o günün öğeleri açılır. **Renkler türe göre**: bakım mavi, denetim mor, izin turuncu, nöbet yeşil, resmi tatil kırmızı; sayfada renk açıklaması var. Güne basınca o günün öğeleri yanda (telefonda gün altında) listelenir: bakım → bakım kaydı, denetim → randevu, izin → izin kaydı, nöbet → nöbet takvimi.
- Takvim: **Süzgeç adreste.** Görünüm, gösterilen gün/ay ve teknisyen adrese yazılır (`/calendar?view=week&date=…&technicianId=…`); kayda girip geri dönünce ve bağlantı paylaşılınca aynı takvim açılır.
- Takvim: **İzindeki teknisyenin işleri (devretme).** Onaylı izindeki teknisyenin o güne düşen **yapılmamış bakımları ve denetim randevuları** uyarıyla işaretlenir (turuncu çerçeve, "Teknisyen bu gün izinde"; hücrede ünlem; üst bantta "İzinle çakışan" sayısı). Onay bekleyen izin uyarı vermez. Bakımda **"Teknisyene ver"** bağlantısı bakım planı sayfasını o ay, o teknisyen ve "bekliyor" süzgeciyle açar; devretme oradaki toplu seçim + "Teknisyen ver" ile yapılır (yalnız bakım planlama izni olana görünür). Takvimde ayrı devretme düğmesi yoktur. Uyarı, izin listesini görme izni olmayan ofiste de çıkar (dağıtım panosundaki "İzinde" rozeti gibi); izin kaydına bağlantı ise yalnız izin listesi iznine göre.
- Takvim: **Sınır.** Bir istekte en çok **62 gün** (ay görünümü en çok 6 hafta = 42 gün); fazlası, ters aralık ve geçersiz gün "geçersiz" hatası. Çok kalabalık firmada 3000 bakım / 500 randevu üstü gösterilmez ve "bir kısmı gösterilmiyor" uyarısı çıkar.
(22.12.2026, Ar-Ge pazar karşılaştırması madde 9 "İş sonrası memnuniyet anketi" ve madde 13 "Garanti takibi")

- Anket: **Ne zaman gider.** Arıza **sahada formla kapatılınca** (teknisyenin "Arızayı kapat"ı). Ofisten "Arızayı gider" ile kapatılan, iptal edilen (Hatalı ihbar / Asansör çalıştı) ve silinen arızada gitmez. Bakım sonrası anket bu turda yok (sonra).
- Anket: **Kime gider.** Yalnız **binanın yönetici telefonuna** (bina kartındaki "Yönetici telefonu"). Arızayı bildiren kişiye ve carinin telefonuna gitmez; binada yönetici telefonu yoksa anket gönderilmez. Carinin "SMS gönderilsin" ayarı kapalıysa, aday caride veya firma bu mesaj türünü kapattıysa gitmez. Sessiz saat kuralı geçerlidir (gece kapanan arızanın anketi sabah gider). Aylık SMS sınırı da geçerlidir.
- Anket: **Ayar.** Ayarlar > Mesaj ayarları > "Memnuniyet anketi" anahtarı; SMS maliyeti nedeniyle **varsayılan KAPALI**. Aynı binaya **en çok 30 günde bir** gider (son anketin gönderiliş anından 30 gün dolmadan aynı binada kapanan arızaya gitmez). Gönderilemeyen (atlanan) SMS 30 günü başlatmaz. Değiştirme yetkisi mesaj ayarları iznidir (`message.settings`).
- Anket: **Mesaj metni.** Yeni mesaj türü "Memnuniyet anketi SMS'i" (`FAULT_SURVEY`), Ayarlar > Mesaj metinleri'nden düzenlenir; değişkenler {company}, {building}, {number}, {link} ({link} silinemez). Varsayılan: "{company}: {building} asansörünüzdeki arıza ({number}) giderildi. Hizmetimizi 1-5 arası puanlar mısınız? {link}". Mesaj geçmişinde arızaya bağlı görünür.
- Anket: **Bağlantı.** Girişsiz sayfa `/anket/<anahtar>`: firma adı, bina · asansör, arıza numarası ve giderildiği gün; tek soru "Hizmetimizden ne kadar memnun kaldınız?" 1–5 yıldız + isteğe bağlı yorum (en çok 500 karakter). Anahtar tahmin edilemez, **14 gün** geçerlidir, **bir kez** yanıtlanır (ikinci gönderim "daha önce yanıtlandı"). Süresi dolmuş bağlantı "süresi doldu" der. Bağlantı yalnız kendi firmasının adresinde açılır; başka firmanın adresinde "bulunamadı". Sayfada kişi adı, telefon, ücret ve iç not yoktur.
- Anket: **Düşük puan.** Puan **2 ve altı** ise arıza atama yetkisi olanlara (`fault.assign`; hazır rollerde yetkili ve ofis) **bir kez** zil + anlık bildirim: "Düşük memnuniyet puanı (2/5) · AR-… · bina asansör"; dokununca arıza açılır. Teknisyene gitmez.
- Anket: **Arıza ayrıntısı.** Ofis (arıza okuma izni) arıza sayfasında "Memnuniyet anketi" kartını görür: Yanıt bekleniyor / Yanıtlandı / Süresi doldu, yıldızlar, puan, yorum ve yanıt zamanı. Anket gönderilmediyse kart çıkmaz. Teknisyen puanı ve yorumu görmez.
- Anket: **Karne.** Müşteri performans karnesine (panel, portal ve karne PDF'i) "Memnuniyet anketi": **ortalama puan (5 üzerinden, bir ondalık) ve yanıt sayısı**; asansör tablosunda da sütun. Dönemde açılmış ve anketi yanıtlanmış arızalar sayılır; iptal ve silinen arıza girmez. **Yorumlar karneye girmez.**
- Anket: Kayıt silinmez; gönderim ve yanıt işlem geçmişine yazılır ("Memnuniyet anketi gönderildi / yanıtlandı"). Yanıt verildikten sonra puan ve yorum değiştirilemez.
- Garanti: **Asansör kartı.** Kimlik bölümünde **"Montaj teslim tarihi"** (yeni alan) ve mevcut **"Garanti bitişi"** ile garanti durumu. Montaj iş emri teslim edilince teslim tarihi ve garanti bitişi (teslim + İş emri ayarlarındaki garanti süresi, **varsayılan 24 ay**) kendiliğinden yazılır (önceden de yazılıyordu; teslim tarihi yeni). Kartta teslim tarihi girilip garanti bitişi boş bırakılırsa bitiş aynı kuralla hesaplanır; elle girilen bitiş korunur. Var olan montajların teslim tarihi, teslim edilmiş son montaj iş emrinden bir kez doldurulur.
- Garanti: **Garantide sayılma.** Garanti bitişi bugünden (Türkiye günü) önce değilse asansör garantidedir (bitiş günü dahil). Garanti durumu elle "Garanti dışı" seçildiyse tarih ne olursa olsun garantide sayılmaz; bitiş yoksa yalnız "Garantide" seçimi geçerlidir.
- Garanti: **Uyarı.** Garantideki asansörde: arıza ayrıntısında, parça talebi ekranında ve tamir / yedek parça / revizyon teklifinde küçük sarı uyarı **"Garanti kapsamında — ücret yazma"**. Uyarı yalnız uyarır; teklif, onay ve borç yazmayı **engellemez**. Bakım ve montaj teklifinde uyarı çıkmaz. Asansör kartında "Garantide: … tarihine kadar (N gün kaldı)" bilgisi; 60 gün kala sarı olur ve "Bakım sözleşmesi teklif et" bağlantısı çıkar.
- Garanti: **60 gün bildirimi.** Garanti bitişine **60 gün kala** (ve bitişe kadar) teklif hazırlama izni olanlara (`quote.create`; hazır rollerde yetkili ve ofis) her asansör için **bir kez** zil + anlık bildirim: "AL-… garantisi … tarihinde bitiyor, bakım sözleşmesi teklif edin"; dokununca asansör kartı açılır. Garanti bitişi değiştirilirse yeni bitiş için yine bir kez gider. Arşivdeki, montajdaki ve "Garanti dışı" asansöre gitmez. Teknisyene gitmez.
- Garanti: **Süzgeç.** Asansörler listesinde "Garanti" süzgeci → **"Garantisi bitenler (60 gün)"**: garanti bitişi bugün ile 60 gün sonrası arasında olanlar ("Garanti dışı" seçilenler hariç). Adreste tutulur (`?warranty=EXPIRING`).
- Garanti: **Sonra (bu turda yok):** kullanılan parçada **parça garantisi** (parça başına garanti süresi ve "bu parça garantide" uyarısı) ve bakım sonrası anket.

- **Belgelerim:** Portal menüsünde **"Belgelerim"** sayfası (`/portal/documents`). Müşterinin belgeleri tek yerde: türe göre sekmeler **Sözleşme · Denetim raporları · Bakım formları · Arıza formları · Makbuzlar · Karne**, üstte **yıl seçici** (bu yıl ve önceki 4 yıl; varsayılan bu yıl, Türkiye saati). Her satırda diğer sayfalardaki PDF düğmesi (görüntüle / paylaş / indir / yazdır). Kişinin göremediği tür sekmesi hiç görünmez. **Yeni yetki yok, yeni tablo yok; görünürlük kuralları değişmedi** — her tür, bugün o belgeyi veren ekranın kuralıyla gelir.
- **Belgelerim: kim neyi görür (19.12.2026 Cenk kararları aynen).** *Bakım formları* ve *arıza formları* (giderilmiş arızalar): yönetici, görevli ve sakin binalarındaki tümünü görür; sakine giden formda teknisyen ve imzalayan adı kısaltılır ("Emre K."). *Makbuzlar ve yıllık hesap ekstresi*: "Hesabım" kuralı — yönetici (cari ataması ya da tek binalı caride bina ataması) ve binasının "Sakinler hesap ekstresini görsün" ayarı açıksa sakin; **görevli (kapıcı) hiçbir durumda görmez**. *Denetim raporları* (onaylı denetimin rapor dosyaları): yalnız bina yöneticisi (`portal.inspection`). *Karne ve aylık bakım özeti*: yalnız bina yöneticisi (`portal.report_monthly`). *Sözleşme*: aşağıda. Başka carinin/binanın belgesi "bulunamadı"; silinen bakım/arıza hiç görünmez.
- **Belgelerim: Sözleşme (portalda ilk kez).** Sözleşme ticari belgedir (asansör başına aylık ücret yazar): **yalnız bina yöneticisi** görür; görevli ve sakin görmez. Teklif görme izniyle aynı kitle (`portal.quote`) ve ayrıca kişinin yönetici rolü aranır. Yönetici yalnız **kendi carisinin** sözleşmesini görür, hesap ekstresiyle aynı kapsamla: cari ataması → o cari; bina ataması → binanın carisi; birden çok binalı caride de her bina yöneticisi carinin sözleşmesini görür (23.12.2026 Cenk kararı). Gösterilen sözleşme: carinin **aktif** sözleşme(ler)i; aktif yoksa **en son** (süresi dolmuş ya da feshedilmiş) sözleşme. **Taslak hiç görünmez.** PDF, paneldeki sözleşme PDF'inin aynısıdır (iç maliyet, kâr ve aktarım verisi yok; yalnız müşterinin ödeyeceği ücret). Sözleşme sekmesi yıl seçiminden bağımsızdır.
- **Belgelerim: yıl süzgeci.** Bakım formu tamamlandığı güne, arıza formu giderildiği güne, makbuz tahsilat gününe, denetim raporu denetim gününe (yoksa kayıt gününe), aylık özet ayına göre yıla girer (Türkiye günü). Makbuzlar sekmesinin başında o yılın **hesap ekstresi** (1 Ocak – 31 Aralık; bu yılda bugüne kadar) durur. Karne yalnız **bu yıl** seçiliyken gelir ("Bu yıl" ve "Son 12 ay"); geçmiş yıllarda karne dönemi olmadığı için yalnız aylık özetler listelenir. Aylık özet, binada o ay tamamlanmış bakım olan aylar için çıkar.
- **Belgelerim: üst bilgi.** Sayfanın üstünde her asansör için **"Sonraki bakım: …"** (yapılmamış en eski bakım; gün verilmişse gün, verilmemişse ay, ör. "Ocak 2027") ve **"Etiket geçerlilik: …"** (son onaylı denetimden gelen geçerlilik günü ve durum: geçerli / yaklaşıyor / süresi geçti / etiket yok). Bu bilgi tüm müşteri rollerine görünür (portal ana sayfasındaki etiket bilgisiyle aynı). Tek asansörde tek satır, birden çok asansörde asansör başına kısa liste.
- **Belgelerim: "Yılın tüm belgelerini indir".** Seçilen yılın, kişinin o sayfada görebildiği **bütün belgeleri** sunucuda tek **ZIP** dosyasında iner (türe göre klasörler: sozlesme, denetim, bakim, ariza, makbuz, karne). İçerik sayfadaki listeyle aynı kurallardan gelir; sakinde formlardaki adlar yine kısaltılır. Bir dosyaya en çok 300 belge girer; fazlası varsa "Bu yılın belgeleri tek dosyaya sığmıyor; belgeleri tek tek indirin" uyarısı çıkar. Dakikada en çok 3 kez istenebilir.
- **Belgelerim: indirme kaydı.** ZIP indirmesi ve portaldan sözleşme PDF'i, İndirme geçmişi'ne ("Portal: yıllık belgeler", "Portal: sözleşme") kim, ne zaman, hangi yıl, kaç belge bilgisiyle yazılır; dosyanın içeriği yazılmaz. Karne ve aylık özet PDF'leri eskisi gibi kendi adlarıyla yazılır (ZIP içindekiler ayrıca yazılmaz, ZIP tek satırdır). Bakım/arıza formu ve makbuz PDF'leri bugün de kaydedilmiyordu; bu davranış değişmedi.

### Aşama 15 kararları (18.12.2026, proje sahibiyle) — canlıya geçiş: yedek, tek tuşla geri dönüş, sertleştirme, izleme, veri temizliği

> Proje sahibinin kararı (18.12.2026 14:07, kendi sözleriyle): "Yedeği Turhost'ta tutalım. Diğerlerini onaylıyorum. Yedek çok ama çok önemli; mümkünse her gün 01:00–05:00 arası 1 tam yedek alsın. Ben sistemi **tek tuşlama** ile 1 gün öncesine döndürebileyim, öyle bir yedekleme sistemi oluşturun."
> Kaynak taslak: güvenlik-devops incelemesi (18.12.2026, yalnız repo incelendi; sunucuya erişim yok). Teknik ayrıntılar: `docs/02-mimari.md` "Aşama 15 — Canlıya geçiş".

#### Onaylanan kararlar

1. **Yedek Turhost'ta kalır** (Backblaze/yurt dışı yok): her gece sunucuda tam ve şifreli yedek alınır; Turhost'un sunucu yedek hizmeti bu dosyaları da kopyalar (sahip açtırır ve ücretini sorar). İkinci bir kopya hedefi (ör. Türkiye'de başka bir sunucu/depolama) ayar olarak hazırdır, boş bırakılırsa atlanır. Yurt dışına kişisel veri çıkmadığı için ek KVKK dayanağı gerekmez.
2. **Her gece 02:30 (Türkiye saati) tek bir tam yedek:** veritabanı, yüklenen dosyalar (fotoğraf, imza, PDF, belge), sunucu anahtarları (`.env.secrets`) ve çalışma ayarları tek arşivde, parolayla şifreli. Arşiv alındıktan hemen sonra açılıp okunabildiği denenir; denenmemiş yedek "doğrulandı" sayılmaz. Sunucuda en az 14 gün saklanır.
3. **Tek tuşla geri dönüş:** panelde **Yönetim > Yedekler** sayfası. Yedekler tarih tarih listelenir, her doğrulanmış yedeğin sağında **"Geri yükle"** düğmesi vardır; hangi yedek seçilirse sistemin verisi o yedeğin anına döner (sahip kararı 18.12.2026 15:10: ayrı "Dün geceki yedeğe dön" düğmesi yok). Program sürümü en güncel hâlinde kalır (eski hatalar geri gelmesin diye); bozuk bir güncelleme ise yayın sırasında otomatik geri alınır. Onay: açık, sade uyarı + şifre (iki adımlı doğrulama açıksa kod). Dönüşten önce o anın **acil yedeği** otomatik alınır; geri dönüş başarısız olursa sistem kendiliğinden dönüş öncesi hâline geri gelir.
4. **Uyarı:** site çökerse veya yedek alınamazsa sahibe telefondaki UptimeRobot uygulamasından anlık bildirim + e-posta (dış servis, sunucu çökse de çalışır). Ayrıca yedek başarısız olursa veya 26 saattir başarılı yedek yoksa sistem içinden sahibe zil bildirimi + SMS gider.
5. **Geçiş günü:** Ocak 2027 ortasında bir salı. Geçiş günü Liftdesk'ten son aktarım alınır; Liftdesk **1 ay salt okunur** açık kalır (abonelik hemen iptal edilmez).
6. **Test verisi:** sunucuya gerçek iş kaydı girilmediyse geçiş günü veritabanı **tamamen sıfırlanır** (belge numaraları 0001'den başlar). Gerçek kayıt varsa test kayıtlarının listesi (TEST/E2E/Deneme önekli kayıtlar, sahte telefonlu hesaplar ve bunlara bağlı işler) sahibe telefondan onaylatılır, yalnız onlar silinir.
7. **Yayın zamanı:** güncellemeler her gün **22:30**'da toplu yayına alınır (1–2 dakikalık kesinti). Acil düzeltme sahibin GitHub uygulamasından "onayla" demesiyle hemen yayına alınır. Sunucunun güvenlik güncellemesi kendiliğinden kurulur; gerekiyorsa sunucu **pazar 04:00**'te yeniden başlar.
8. **Anahtarlar ve parolalar:** yedek parolası ve sunucu anahtarları sahibin telefonundaki **Bitwarden** şifre yöneticisinde + şirket **kasasında kâğıt çıktısı**. Bunlar kaybolursa yedekler açılamaz.
9. **Teknik destek:** canlıya geçmeden önce serbest çalışan bir sistem yöneticisiyle aylık sabit ücretli acil durum anlaşması; el kitabı ve gerekli erişimler ona da verilir.

#### B. Yapılacak işler

##### B.1 Sunucu sertleştirme
- **Şifresiz, anahtarlı yayın:** sunucuda `artlift` adlı yayın kullanıcısı; GitHub ayrı bir SSH anahtarıyla bağlanır (gizli ayar `DEPLOY_SSH_KEY`). Geçiş kilitlenmesiz yapılır: anahtar eklenene kadar yayın eski yöntemle (root şifresi) sürer ve her yayında uyarı yazar; anahtarla yayın bir kez başarılı olunca, sahip `SSH_SIFRE_KAPAT=true` değişkenini açar, bir sonraki yayında sunucuda şifreyle ve root olarak SSH girişi kapanır; ardından `SERVER_ROOT_PASSWORD` gizli ayarı GitHub'dan silinir. Acil erişim Turhost panelindeki web konsolundandır.
- Dürüstlük notu: yayın kullanıcısı sunucuda yayın betiğini root yetkisiyle çalıştırabilir; bu pratikte root'a yakın yetkidir. Kazanç; şifre tahmininin bitmesi, root girişinin kapanması ve anahtarın yalnız GitHub'da olmasıdır. Ek koruma GitHub'daki `canli` ortamında **yayın onayı**dır (sahip telefondan onaylar).
- Güvenlik duvarı yalnız SSH, 80, 443; fail2ban (SSH) + tekrar eden saldırgana 1 hafta engel.
- İşletim sistemi güvenlik güncellemeleri kendiliğinden; yeniden başlatma yalnız pazar 04:00'te ve yalnız gerekiyorsa.
- Docker kayıt dosyalarına boyut sınırı (kapsayıcı başına 10 MB × 5), sistem kayıtları en çok 500 MB; kapsayıcılarda yetki yükseltme kapalı.
- PostgreSQL ve Caddy imajları her pazar 03:30'da kendiliğinden güncellenir (PostgreSQL ana sürümü 17 sabit); kullanılmayan imajlar temizlenir.
- Web sayfalarında güvenlik başlıkları: `X-Content-Type-Options`, `Referrer-Policy`, çerçeveleme yasağı (`X-Frame-Options`), `Permissions-Policy` (kamera ve konum yalnız kendi sitemiz).
- Eksik canlı ortam değişkenleri bağlanır: telefon uygulaması bildirimi (`MOBILE_PUSH_PROVIDER`, `EXPO_ACCESS_TOKEN`), uygulama sürüm denetimi ve mağaza adresleri (`MOBILE_*`), online ödeme (`PAYMENT_PROVIDER`, iyzico anahtarları), `PUBLIC_API_ORIGIN`.
- Docker imajına telefon uygulamasının paketleri girmez (40 GB disk dar).

##### B.2 Yedek ve tek tuşla geri dönüş
1. **Ne yedeklenir:** veritabanının tam dökümü, yüklenen dosyaların tamamı, `.env.secrets` (veritabanı şifreleri, oturum ve şifreleme anahtarları, web bildirim anahtarları), `.env.runtime`, `docker-compose.yml`, `Caddyfile`, HTTPS sertifika klasörü ve yayındaki sürüm bilgisi. Hepsi tek dosyada, AES-256 ile parolalı şifreli. Dosyanın parmak izi (sha256) ayrıca saklanır.
2. **Ne zaman:** her gece 02:30; ayrıca **her yayından önce** (yedek alınamazsa yayın yapılmaz) ve **her geri dönüşten önce** (acil yedek). Sunucu 02:30'da kapalıysa açılınca alınır.
3. **Doğrulama:** her yedekten hemen sonra parmak izi kontrol edilir, arşiv parolayla açılır, veritabanı dökümünün okunabildiği (`pg_restore --list`) ve dosya arşivinin bozuk olmadığı denenir. Sonuç listede "Doğrulandı" olarak görünür; yalnız doğrulanmış yedeğe geri dönülebilir.
4. **Saklama:** gece yedekleri 14 gün; yayın ve acil yedeklerinin son 3'ü (en çok 14 gün). Disk %80'i geçerse önce kullanılmayan Docker imajları ve derleme artıkları, sonra 7 günden eski yedekler silinir (son 7 gece yedeği hiçbir koşulda silinmez) ve sahibe uyarı gider. Dosyalar büyüdükçe 14 günlük tam yedek 40 GB diske sığmayabilir; o durumda uyarı gelir ve disk büyütme konuşulur.
5. **Turhost'un sunucu yedeği** sunucunun tamamını (bu yedek dosyaları dahil) kopyalar; sunucu tamamen kaybolursa son Turhost kopyasından sunucu geri gelir, içindeki son gece yedeğiyle veri tutarlı hâle getirilir. İkinci kopya hedefi tanımlanırsa her gece yedeği oraya da gönderilir.
6. **"Yedekler" sayfası** (yalnız firma sahibi ve kendisine özel olarak "Yedekleri yönetme ve geri dönme" yetkisi verilen kişi; ana firmada): yedek listesi (tarih, tür, boyut, doğrulandı mı), son başarılı yedeğin zamanı, tarih tarih sıralı listede her doğrulanmış yedeğin sağında "Geri yükle". Teknisyen, ofis personeli ve müşteriler sayfayı ve uçlarını göremez; başka firmanın sahibi de göremez (yedek tüm sunucuyu kapsar).
7. **Onay penceresi** sade Türkçe ile söyler: "Sistem seçtiğiniz yedeğin alındığı ana döner. O andan sonra girilen tüm kayıtlar (bakım, arıza, tahsilat, fotoğraf…) silinir. İşlem 5–15 dakika sürer, bu sürede kimse sisteme giremez. Herkesin yeniden giriş yapması gerekir. Dönüşten önce bugünün acil yedeği alınır; yanlışlıkla döndüyseniz o acil yedeğe geri dönebilirsiniz." Şifre (ve açıksa iki adımlı kod) girilmeden düğme çalışmaz; istek tek kullanımlık bir belirteçle korunur (sayfa dışından sahte istek gönderilemez).
8. **Geri dönüş adımları** (sunucuda, uygulamanın dışında çalışan ayrı bir görev): bakım sayfası açılır ("Sistem yedekten geri yükleniyor", ilerleme gösterilir) → uygulama durdurulur → o anın acil yedeği alınır → veritabanı ve dosyalar seçilen yedekten geri konur → uygulama açılır → sağlık kontrolü. Sağlık kontrolü geçmezse dönüş öncesi hâl geri konur. Sonuç (başarılı/başarısız, kim, hangi yedek, acil yedeğin adı) işlem geçmişine yazılır, sahibe zil bildirimi + SMS gider.
9. **Sınırlar (bilerek):** geri dönüş program sürümünü değiştirmez (yalnız veri); hatalı bir güncelleme için "önceki sürüme dön" ayrı iş akışıdır. Dönüşten sonra yedek anından sonra gönderilmiş ama yedekte "bekliyor" görünen mesajlar tekrar gönderilmez (iptal edilir). Telefonlarda gönderilmeyi bekleyen saha kayıtları kaybolmaz, yeniden gönderilir.

##### B.3 İzleme ve uyarılar
- UptimeRobot (ücretsiz): `/api/v1/health` (veritabanı dahil) ve giriş sayfası 5 dakikada bir; çökünce ve düzelince sahibe uygulama bildirimi + e-posta.
- Yedek nabzı: her yedek dış bir "nabız" adresine (Healthchecks.io benzeri, ücretsiz; adres ortam değişkeni, boşsa atlanır) "tamam" veya "hata" bildirir; 26 saat sinyal gelmezse dış servis uyarır.
- Sistem içi: yedek hatası, 26 saat başarısız yedek ve disk %80 uyarısı sahibe zil + SMS (aynı olay için günde en çok bir kez).
- Sunucuda saatlik kontrol: son başarılı yedeğin yaşı, disk doluluğu.

##### B.4 Kayıt (log) saklama ve KVKK
- Kapsayıcı ve sistem kayıtları boyutla sınırlı (yaklaşık 30 gün), sunucu dışına gönderilmez, yedeğe girmez. Caddy erişim kaydı kapalı kalır; kim neye erişti bilgisi `audit_log`'dadır.
- Yedekler en çok 14 gün (ve Turhost'un kendi saklama süresi kadar) durur. Bir kişinin anonimleştirme talebi canlı veritabanında uygulanır; eski yedekler süreleri dolunca kendiliğinden silinir. Aydınlatma metnine "yedekler en çok … gün saklanır" maddesi avukat onayıyla eklenir (Turhost saklama süresi öğrenilince).
- Geri dönüş, yedekten sonra anonimleştirilmiş bir kişiyi geri getirebilir: geri dönüşten sonra son 14 günün anonimleştirme kayıtları işlem geçmişinden kontrol edilip yeniden uygulanır (el kitabı adımı).

##### B.5 Test verisinin temizliği — "kayıt silinmez" kuralının tek istisnası
- Proje kuralı "kayıt silinmez" **gerçek iş kayıtları** içindir. Test ve deneme kayıtları iş kaydı değildir; arşivlenirse raporları, belge numaralarını ve aramayı kirletmeye devam eder. Bu yüzden **canlıya geçişte bir kez**, sahibin onayladığı liste üzerinden **gerçekten silinir**.
- Yöntem: önce yalnız okuyan bir tarama listesi çıkarılır (hiçbir şey silinmez; tarama listesi panelde **Yönetim > Veri temizliği** sayfasındadır, yalnız "Yedekleri yönetme" yetkisi olan görür) → sahip telefondan onaylar (şüpheli kayıt silinmez, sorulur) → tam yedek → tek işlemde bağımlılık sırasıyla silme → tutar özetleri (cari bakiyeleri, stok) önce/sonra karşılaştırılır → tek bir `audit_log` kaydı ("veri temizliği: N kayıt, liste dosyası").
- Gerçek belge varsa belge numarası sayaçları geri alınmaz (numara boşlukları kabul edilir). Gerçek kayıt yoksa veritabanı sıfırlanır (Karar 6).
- Apple/Google incelemesi ve sonraki denemeler **ayrı test firmasında** yapılır; canlı firmada test kaydı açılmaz.
- **Toplu temizlik (22.12.2026, Cenk isteği: "Bunları deneme için kurduk, çöp haline geldi"):** Yönetim > Veri temizliği sayfasında tarama sonucundaki cariler, arızalar, teklifler ve iş emirleri seçilir (grup başına "Tümünü seç"). **"Önizle ve temizle"** önce bağlı her şeyi sırayla listeler (tahsilat ters kaydı, stok geri girişi, borç ters kaydı, iptal, gizleme, sözleşme feshi, carinin binaları ve asansörleriyle arşivi); onaylamadan hiçbir şey değişmez. Onaylanınca tek seferde yapılır (hepsi ya da hiçbiri) ve işlem geçmişine tek "Test verisi toplu temizliği" kaydı + her adımın kendi kaydı yazılır. Yalnız "Yedekleri yönetme" yetkisi olan (yetkili) kullanır. Bu akışta kayıtlar yine silinmez (iptal + ters kayıt + gizleme); test verisi olduğu için **kapanmış arıza, tamamlanmış bakım, teslim edilmiş iş emri ve takılmış parça talebi durumu değişmeden gizlenir** (parası ve stoğu önce geri alınır). Seçilen carinin tahsilatları da ters kaydedilir. BAYT'a aktarılmış/faturalanmış borç ve tahsilat, kartla online ödeme yine durdurur. Kullanıcılar, malzemeler ve depolar bu akışa girmez (kendi sayfalarından pasife alınır). Canlıya geçişteki gerçek silme (yukarıdaki yöntem) ayrıca geçerlidir.

##### B.6 Canlıya geçiş günü kontrol listesi
**Bir hafta önce:** B.1–B.3 tamam; "Yedekler" sayfasından bir geri dönüş denemesi yapıldı (test sırasında); test verisi listesi onaylandı; personel hesapları ve teknisyen telefonlarında uygulama hazır; KVKK metinleri avukattan döndü; Verimor bakiyesi ve Google Haritalar bütçe uyarısı hazır.
**Geçiş günü (salı):** 1) yayınlar dondurulur (yalnız acil düzeltme); 2) elle tam yedek ("Yedekler" sayfasında görünür); 3) sıfırlama veya onaylı test verisi temizliği; 4) son Liftdesk aktarımı, sayılar ve 5 örnek asansör karşılaştırılır; 5) duman testi: sahibin telefonuna test arızası SMS'i, bir bakım formu, bir PDF, uygulama bildirimi, mahsur kalma akışı; 6) Liftdesk'te yeni kayıt durdurulur (1 ay salt okunur); 7) ekibe "bugünden itibaren Artlift" mesajı.
**İlk 2 hafta:** her sabah "Yedekler" sayfasında son gece yedeğinin "Doğrulandı" olduğuna bakılır; hata ve geri bildirim listesi tutulur.

##### B.7 Geri dönüş planı
| Durum | Ne yapılır | Süre |
|---|---|---|
| Kullanıcı hatası veya bozuk veri (ör. yanlış toplu işlem) | **Yedekler > ilgili günün "Geri yükle" düğmesi** (sahip, tek tuş) | 5–15 dk |
| Yeni sürüm hatalı | Yayın betiği sağlık kontrolü geçmezse önceki sürüme ve yayın öncesi yedeğe kendiliğinden döner; geçtiyse "önceki sürüme dön" | ~5 dk |
| Sunucu tamamen kayboldu | Turhost sunucu yedeğinden geri yükleme (veya yeni sunucu + yedek dosyası + Bitwarden'daki parola) | ≤ 4 saat |
| Geçiş günü iş yapılamıyor | Liftdesk'e dönülür (1 ay açık); o gün Artlift'e girilenler listelenip aktarılır | aynı gün |

##### B.8 Güvenlik denetimi düzeltmeleri (24.12.2026 denetimi)
- **Kod ve şifre bağlantısı taşıyan mesajlar (guvenlik-01):** şifre sıfırlama kodu (SMS), e-postadaki sıfırlama bağlantısı ve portala eklenen kişiye giden şifre belirleme bağlantısı Mesajlar kaydında **kimseye** (firma sahibi dahil) açık gösterilmez; kod/bağlantı yerine "******" görünür (eski kayıtlar dahil). Şifre kodu ve sıfırlama bağlantısı, mesaj gittikten (ya da süresi dolduktan / kalıcı hata aldıktan) sonra veritabanındaki kayıttan da silinir. Bu mesajlar panelden "Yeniden gönder" ile gönderilemez; kişi kodu kendisi yeniden ister.
- **İşlem geçmişi değiştirilemez (guvenlik-23):** işlem geçmişi satırları veritabanı düzeyinde kilitlidir: program satır silemez; kim, ne zaman, hangi işlem, hangi kayıt bilgisi değiştirilemez (para kayıtlarındaki yöntemin aynısı). Tek istisna KVKK anonimleştirmesidir: o işlem yalnız satırın içeriğindeki kişisel veriyi (önce/sonra) ve internet adresini maskeleyebilir.
- **Hesap silince izler (guvenlik-06):** "Hesabımı sil" diyen müşterinin eski adı, telefonu ve e-postası işlem geçmişi satırlarının içeriğinde "***" olur (satırlar silinmez; kim/ne zaman/hangi işlem kalır), ofise giden eski bildirimlerde adı "Silinmiş kullanıcı" olur, oturum kayıtlarındaki internet adresi ve cihaz bilgisi boşaltılır. Yedeklerdeki kopya yedek süresi dolunca silinir (B.4).
- **Portaldan art arda arıza (guvenlik-03):** müşteri, açık arızası olan asansöre yeni arıza bildirirse **yeni kayıt açılmaz**; yazdığı not tarih, saat ve adıyla mevcut arızanın açıklamasına eklenir, ekibe ikinci bildirim gitmez, müşteriye "zaten açık kayıt var, notunuz eklendi" denir. "Asansör çalışmıyor" cevabı yine asansörü "Çalışmıyor" yapar. **Mahsur kalma bildirimi her zaman yeni ve acil kayıt açar.** Ayrıca bir kişi portaldan saatte en çok 5 (mahsur olmayan) yeni arıza açabilir; aşınca "firmayı arayın" uyarısı çıkar.
- **Teknisyen ve müşteri bilgisi (guvenlik-04):** "yalnız kendi işleri" kapsamındaki teknisyen, başka teknisyenin işindeki cariyi aramayla hiç göremez (mevcut kural). Havuzdaki (henüz kimsenin üstlenmediği) arıza yüzünden görebildiği caride ise artık yalnız **ad ve adres** döner; carinin telefonu, e-postası, vergi numarası/dairesi, yetkili kişisi ve notları dönmez. İşi üstlenince (ya da iş kendisine atanınca) bilgiler açılır. Arıza ekranındaki bina yöneticisi telefonu ve bildiren telefonu etkilenmez (teknisyen arayabilir). Ofis ve yetkili etkilenmez.
- **Çok arama uyarısı (guvenlik-04, 24.12.2026 denetim):** "yalnız kendi işleri" kapsamındaki kişi bir günde 60'tan çok **farklı** müşteri/asansör araması yaparsa yetkiliye (rapor indirmelerini denetleyen izin) günde bir kez uygulama bildirimi gider ve işlem geçmişine yazılır. Kimse engellenmez, arama çalışmaya devam eder. Yazarken uzayan aynı kelime tek arama sayılır; aranan kelimelerin listesi tutulmaz (yalnız sayı).
- **Aylık geri yükleme denemesinin sonucu (guvenlik-11):** her ayın denemesi artık sonucunu (tarih, başarılı/başarısız, hangi yedek) kaydeder ve **Yedekler** sayfasında "Son aylık geri yükleme denemesi" satırında gösterilir. Deneme başarısız olursa yedek yöneticilerine (yetkili) gündüz saatlerinde bir kez zil bildirimi ve SMS gider. Deneme artık yalnız veritabanını değil, yedekteki fotoğraf/imza dosyalarından rastgele 25 tanesini de gerçekten açar.
- **Aylık yedek saklama (guvenlik-12) — hazır, KAPALI:** yedek temizliğine "her ayın ilk gece yedeğini N ay sakla" kademesi eklendi; varsayılan 0'dır (bugünkü kural değişmedi: en çok 14 gün). Açılması Cenk'in kararını bekliyor, çünkü KVKK aydınlatma metnindeki "yedekler en çok 14 gün" süresini ve disk kullanımını değiştirir (anonimleştirilen kişinin verisi aylık yedekte 12 aya kadar kalır). Disk dolarsa en eski yedekler yine ilk silinir.
- **Belge bağlantısının süresi (guvenlik-21, Cenk kararı 24.12.2026):** SMS/e-postayla giden bakım, arıza, iş emri ve makbuz bağlantıları belge tarihinden **12 ay** sonra kapanır; açan kişi "Bu bağlantının süresi doldu, belge için firmayı arayın" yazısını görür. **Portala ya da panele giriş yapan yönetici/sorumlu için süre sınırı yoktur:** çalışmaya başlanan günden beri tüm bakım ve arıza formlarını görür (portal asansör sayfasındaki "son 24 bakım / son 30 arıza" sınırı kaldırıldı). Panel, portal, belge sayfaları ve PDF'ler arama motorlarına kapalı işaretlenir (noindex).
- **Canlıda tehlikeli ayarlar (guvenlik-28):** canlı sunucuda hız sınırını kapatan/gevşeten deneme ayarları artık **yok sayılır** (koruma açık kalır). SMS sağlayıcısı bağlı değilken mesaj metni (şifre kodu dahil) ve numara sunucu kaydına yazılmaz; yalnız "gönderilmedi" hatası yazılır. "Sorunları tara" > Sunucu bölümüne **"Canlı güvenlik ayarları"** kontrolü eklendi (sahte SMS, hız sınırı deneme ayarı, güvensiz oturum çerezi kırmızı görünür); program açılırken de kayda hata yazar. Program bu ayarlarla açılmayı **reddetmez**: yanlış bir ayar yüzünden canlı sitenin tamamen kapanması daha büyük zarardır (SMS sağlayıcısı bilgisi eksikken yayın yapılabiliyor).
- **Toplu temizlik onayı (guvenlik-24):** Yönetim > Veri temizliği'ndeki "Önizle ve temizle" artık yedekten dönüş gibi **şifre** (iki adımlı doğrulama açıksa kodu da) ister; şifre girilmeden onay düğmesi açılmaz. Ayrıca yedek sistemi kurulu sunucuda **son 26 saatte alınmış sağlam bir yedek yoksa** temizlik başlamaz ("önce Yedekler sayfasını kontrol edin"). **Güncelleme (24.12.2026):** onaylanınca program önce sunucudan **yeni bir yedek** ister (birkaç dakika sürebilir, program çalışmaya devam eder), yedek alınıp doğrulanınca temizlik kendiliğinden başlar; yedek alınamazsa hiçbir kayda dokunulmaz.
**guvenlik-18 — İki adımlı doğrulamada telefon kaybı:** İki adımlı doğrulaması açık kişi Profilim sayfasından şifresiyle 10 adet tek kullanımlık **yedek kod** üretir (10 haneli; yalnız bir kez gösterilir, veritabanında özeti durur, yeniden üretince eskiler geçersiz olur). Girişte 6 haneli kod yerine yedek kod yazılabilir; kullanılan kod silinir ve işlem geçmişine yazılır. Telefonunu kaybeden ve yedek kodu olmayan personel için **firma sahibi** (yalnız o; kendisi için değil) kendi şifresiyle (kendisinde iki adım açıksa koduyla) kişinin iki adımlı doğrulamasını sıfırlar: kişinin oturumları kapanır, kendisine bildirim + SMS gider, işlem geçmişine yazılır. Firma sahibi rolü için iki adımlı doğrulamanın zorunlu yapılması ayrı karardır (Cenk'e soruldu; varsayılan değişmedi).
**guvenlik-20 — Sıralı asansör kodundan bina adı öğrenilemez:** Oturumsuz kayıt sayfasında asansör kodu (AL-00001…) yazılınca artık bina adı dönmez, yalnız "kod geçerli" denir; bina adı kayıt formu gönderildikten sonra gösterilir. Davet kodları (rastgele, elden verilir) adı göstermeye devam eder. Etiketler yeniden basılmaz.
**guvenlik-19 — Hatalı girişle kilitlenme iz bırakır (kural değişmedi):** 5 hatalı denemede 15 dakika kilit aynen kalır. Kilitlenme artık işlem geçmişine yazılır (hangi hesap, hangi adresten), kişinin kendisine bildirim düşer; aynı hesap 24 saatte 3 kez kilitlenirse firma sahibine bir kez bildirim gider. Kilidin "artan bekleme süresine" çevrilmesi güvenlik kuralı değişikliğidir, Cenk'in kararı bekleniyor.
**guvenlik-27 — Telefondaki çevrimdışı kopya Android yedeğine girmez:** Android uygulamasında otomatik Google yedeği kapatıldı (`allowBackup: false`); bir sonraki uygulama derlemesinde geçerli olur. Cihazdaki kopyanın şifrelenmesi ayrı iştir (yapılmadı).
**guvenlik-02 — Portal kaydında telefon doğrulama (hazır, KAPALI; 24.12.2026 denetim):** Ayarlar > Güvenlik bölümüne "Portala kayıtta telefona doğrulama kodu gönder" seçeneği eklendi. Açıkken kayıt formunda yazılan numaraya SMS ile 6 haneli kod gider (10 dakika geçerli, tek kullanımlık, 5 yanlış denemede yanar; aynı numaraya 15 dakikada en çok 3, günde en çok 5 SMS); kod girilmeden başvuru oluşmaz. Numara zaten kayıtlıysa SMS gitmez ama ekrandaki cevap aynıdır (numaranın kayıtlı olduğu belli olmaz). Kod Mesajlar kaydında maskelidir. Seçeneği yalnız ayarları değiştirebilen kişi açar. Kayıt başına 1 SMS maliyeti olduğu için **varsayılan kapalıdır**; açılması Cenk kararıdır. Onaylanmayan başvuruların kendiliğinden düşmesi bu dilimde yapılmadı.
**guvenlik-07 — Kişisel veri saklama süreleri (hazır, KAPALI; 24.12.2026 denetim):** Günde birkaç kez çalışan otomatik bir temizlik eklendi. (1) Süresi dolmuş doğrulama kodları (şifre sıfırlama, numara değişikliği, kayıt kodu) 30 gün sonra silinir; bunlar tek kullanımlık ve işe yaramaz kayıtlardır. (2) Ayarlar > Güvenlik bölümüne iki süre alanı eklendi: "Oturum kayıtları (ay)" dolunca bitmiş oturumların cihaz bilgisi ve internet adresi boşaltılır; "Mesaj metinleri (ay)" dolunca gönderilmiş SMS/e-postaların metni ve alıcı numarası/adresi gizlenir (satır, tarih, tür, SMS sayacı kalır). İkisi de **varsayılan 0 = süresiz**dir; süreler avukatla belirlenip Cenk girene kadar hiçbir kayıt gizlenmez. Gizleme geri alınamaz ve işlem geçmişine yazılır. İşlem geçmişi ve bildirimler bu temizliğin kapsamında değildir (işlem geçmişi için süre avukat kararını bekler).

**mimari-11 — Okunmuş bildirimlerin temizliği (hazır, KAPALI; 24.12.2026 denetim):** Aynı bölüme üçüncü alan eklendi: "Okunmuş bildirimler (ay)". Dolunca zildeki **okunmuş** ve o kadar aydan eski bildirimler silinir (bildirim bir kayıt değil, kaydın habercisidir; arıza, bakım, tahsilat gibi asıl kayıtlar ve işlem geçmişi durur). Okunmamış bildirime dokunulmaz. **Varsayılan 0 = süresiz**; öneri 6 aydır, süreyi Cenk girer. Silme işlem geçmişine sayıyla yazılır. ("Kayıt silinmez" kuralının bilinçli istisnası: bildirim satırı iş kaydı değildir.)

**mimari-15 — Sahipsiz dosyalar (24.12.2026 denetim):** Bir kayıt son anda hata verip kaydedilemediğinde diskte kalan, hiçbir kayda bağlı olmayan (programın hiçbir ekranından açılamayan) dosyalar 24 saat sonra ayrı bir karantina klasörüne alınır, 30 gün orada bekledikten sonra silinir. Kaydı olan hiçbir fotoğraf, imza ya da belgeye dokunulmaz. İşlem geçmişinde "Kaydı olmayan (sahipsiz) dosyalar karantinaya alındı" satırı görünür.

#### C. Kabul kriterleri
1. Her gece 01:00–05:00 arasında (02:30) tam yedek alınıyor; "Yedekler" sayfasında tarih, tür, boyut ve "Doğrulandı" görünüyor. Yerel denemede: yedek alındı → başka bir veritabanına geri yüklendi → tüm tabloların satır sayıları aynı.
2. Yedek dosyası parolasız açılamıyor; parola sahibin Bitwarden'ında ve kasada kâğıt çıktısı var (sahip telefonda gösterebiliyor).
3. Sahip listeden bir günün "Geri yükle" düğmesine basıp şifresini girince: bakım sayfası ilerlemeyi gösteriyor, acil yedek alınıyor, sistem yedeğin anına dönüyor, işlem geçmişinde ve SMS'te sonuç görünüyor. Bozuk/eksik yedek seçilemiyor; geri dönüş başarısız olursa sistem eski hâline dönüyor.
4. Ofis personeli, teknisyen, müşteri ve başka firmanın sahibi "Yedekler" sayfasını menüde görmüyor; uçlar 403 dönüyor; aynı onay belirteci ikinci kez kullanılamıyor (otomatik testlerle).
5. Yedek bir gece alınamazsa (deneme: yedek görevi durdurulur) sahibe 26 saat içinde zil + SMS ve dış nabız servisinden uyarı geliyor; disk %80 eşiği deneme dosyasıyla tetiklenince uyarı geliyor.
6. Her yayından önce yedek alınıyor; yedek alınamazsa yayın yapılmıyor; migration veya sağlık kontrolü başarısızsa önceki sürüme ve yayın öncesi yedeğe dönülüyor.
7. Sunucuya şifreyle ve root olarak SSH girişi reddediliyor (dışarıdan denemeyle); yayın anahtarla çalışıyor; `SERVER_ROOT_PASSWORD` GitHub'da yok.
8. `DEPLOY_MODE=nightly` iken yayın yalnız 22:30'da (yeni değişiklik varsa) veya `canli` ortam onayıyla elle çalışıyor.
9. Web sayfalarında güvenlik başlıkları var; Docker kayıtları sınırlı; güvenlik güncellemeleri açık; telefon bildirimi ve sürüm denetimi canlıda çalışıyor.
10. Test verisi temizliğinden sonra önek/sahte telefon taraması sıfır sonuç veriyor; gerçek kayıt sayıları ve tutar özetleri onaylı listeyle birebir; temizlik `audit_log`'da.

### Sorunları tara (21.12.2026, Cenk isteği: "sorun giderme ekibi")
- **Yer ve yetki:** Ayarlar > Yönetim ve veri > **Sorunları tara** (`/system/diagnostics`). Yalnız **Yetkili** görür ve kullanır (yetki: "Sorunları tarama ve güvenli düzeltmeler"; hazır rollerden yalnız yetkilide). Ofis, teknisyen, depo ve müşteri tarafı rolleri görmez; sunucu da reddeder. **Sunucu** bölümü ayrıca "Yedekleri yönetme" yetkisi ister: yalnız sistem firmasının (ana firma) yetkilisi görür; başka firmalar yalnız kendi verilerini tarar.
- **Tarama:** "Tümünü tara" ya da bölüm seçerek tarama (Sunucu, Arıza ve iş emirleri, Bakım ve sözleşme, Stok, Finans, Bildirimler, Kullanıcılar). Tarama **yalnız bakar**; birkaç saniye sürer. Her kontrolün sonucu: **Sorun yok / Uyarı / Sorun** (ya da "Ölçülemedi" ve nedeni), sade bir açıklama, **"Ne yapmalı?"**, etkilenen kayıtlar (en çok 20; her biri kayda bağlantı) ve gerekiyorsa ilgili ekrana bağlantı. Sorunsuz kontroller bölümün altında kapalı bir listede durur.
- **Kontroller (yalnız gerçekten ölçülebilenler):**
  - Sunucu: veritabanı bağlantısı ve hızı, program güncellemesinin (veritabanı) uygulanıp uygulanmadığı, disk doluluğu, bellek, son gece yedeği ve "Doğrulandı" olup olmadığı, zamanlanmış işlerin (mesaj gönderimi, sözleşme taraması, hatırlatmalar…) zamanında çalışıp çalışmadığı, SMS sağlayıcısı ve bakiyesi. Programın parçalarının (kapsayıcılar) durumu ve hata kayıtları panelden görünmez; bunun için GitHub'daki "Sunucu bakımı → teshis" kullanılır.
  - Arıza ve iş emirleri: ayrılmış (arşivlenmiş/pasif) personele atanmış açık arıza; arşivdeki asansörde açık arıza; "Çalışmıyor" görünen ama açık arızası olmayan asansör; sorumlusu/ekibinde ayrılmış personel olan açık iş emri.
  - Bakım ve sözleşme: kartında ayrılmış teknisyen yazan asansör; bakım teknisyeni seçilmemiş asansör; bitişi geçtiği hâlde "Aktif" kalan sözleşme (günlük tarama çalışmamış); sözleşmesi bitmiş ama bu ayın bakım listesinde olan asansör; konumu girilmemiş bina.
  - Stok: depo miktarının hareketlerin toplamıyla uyuşmaması; eksiye düşmüş stok (eksi stok kapalıyken).
  - Finans: cari hareketi olmayan/tutarı farklı tahsilat; kendi tutarından fazla kapatılmış borç/alacak.
  - Bildirimler: takılı kalmış giden mesajlar; son 3 günde gidemeyen mesajlar; e-posta ve anlık bildirim ayarı eksik.
  - Kullanıcılar: ayrılmış kişilerin açık kalmış oturumları; iki adımlı doğrulaması kapalı yetkili hesapları; eski telefon uygulaması sürümü.
- **"Düzelt" düğmesi** yalnız güvenli ve zararsız işlemlerde vardır; basınca önce **önizleme** (ne yapılacak, hangi kayıtlar) açılır, "Onayla ve düzelt" denmeden bir şey olmaz; yapılan düzeltme işlem geçmişine kişinin adıyla yazılır. Düzeltmeler: bekleyen mesajların gönderimini hemen başlatmak; geçici hatayla gidemeyen mesajları yeniden göndermek (Mesaj geçmişindeki "Yeniden gönder" ile aynı; o bölümün yetkisi de gerekir); ayrılmış kişilerin açık oturumlarını kapatmak; günlük sözleşme taramasını hemen çalıştırmak.
- **Para ve stok verisi hiçbir zaman kendiliğinden "düzeltilmez":** bu kontrollerde yalnız açıklama, ne yapılması gerektiği ve ilgili ekrana bağlantı vardır. Kişi atama, asansör durumu, sözleşme yenileme gibi iş kararları da kendiliğinden yapılmaz.
- **Sunucuyu yormaz:** her sorgu en çok 5 saniye çalışır (aşarsa o kontrol "Ölçülemedi" olur), kontroller sırayla yürür, aynı anda tek tarama yapılabilir (ikincisine "Şu anda başka bir tarama sürüyor" denir), dakikada en çok 6 tarama.

## 6. Veri Taşıma (Liftdesk + Excel)
- Cariler, binalar, asansörler, arşivdeki asansörler.
- Geçmiş bakım ve arıza kayıtları (Liftdesk Excel/CSV dışa aktarımı).
  - _24.12.2026 denetim (urun-23): bu aktarım programda **yok** (yalnız cari-bina-asansör aktarımı var). Karar bekliyor: ya bu madde kapatılır ("geçmiş taşınmaz, Liftdesk bir ay salt okunur açık kalır"), ya da yalnız son 12 ayın arıza özeti salt okunur aktarılır. Cenk yanıtlayana kadar kod yazılmadı._
- Taşıma sırasında temizlik: hatalı tarihler (örn. "1.01.203"), mükerrer cariler.
- Stok verisi taşınmaz; açılış sayımı yapılır.

## 7. Geçiş Stratejisi
Kademeli. Bakım + arıza modülleri ve mobil uyumlu saha ekranları tamamlanınca bir süre Liftdesk ile paralel çalışılır, sorun yoksa Liftdesk bırakılır.

## 8. Aşama Planı

| # | Aşama |
|---|---|
| 0 | Altyapı: proje iskeleti, giriş/kayıt, rol-yetki, çoklu dil (TR/EN), tasarım sistemi, çok firmalı yapı |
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
- **Firma rengi (19.12.2026):** Ayarlar > Görünüm ve dil'de seçilen ana renk panelde, giriş ekranında, QR sayfasında ve hesap silme sayfasında tüm düğmelere, seçili menüye ve vurgulara uygulanır. Açık renklerde (ör. sarı) düğme yazısı kendiliğinden koyu olur; ne beyaz ne koyu yazıyla okunmayan tonlarda ayar ekranı uyarır ve örnek düğme gösterir.
- **Durum renkleri (19.12.2026):** renk yalnız durum anlatır ve firma renginden bağımsızdır: bekliyor = turuncu, sorun = kırmızı, bitti = yeşil, süreçte (Planlandı, Sahada, Gönderildi, Devam eden, Transfer) = sabit mavi-gri, iptal/pasif = gri. Tür etiketleri (Onaylar'da Parça/İzin/Harcama/Portal, stokta Giriş/Çıkış/Transfer) renksiz gridir. "Fiyat bekliyor" turuncudur.
- **Evrak boyutu (22.12.2026, Cenk):** programın ürettiği her evrak (form, tutanak, teklif, ekstre, sipariş, rapor, makbuz, fiş) **dikey** basılır; yatay ya da geniş sayfa yoktur. Büyük belgeler **A4**: teklif, bakım formu, arıza formu, teslim tutanağı, cari ekstre, satın alma siparişi, raporlar (panel özeti, puantaj, aylık bakım özeti), tahsilat makbuzu (23.12.2026 Cenk: A5'ten A4'e). Küçük belgeler **A5**: stok hareket fişi (sevk / çıkış / giriş fişi), zimmet teslim/iade tutanağı. A5'te yazı, tablo ve imza kutuları sayfaya sığar; uzun içerik sonraki sayfaya geçer (tablo başlığı tekrarlanır, imza kutuları bölünmez). Telefonda PDF önizlemesi sayfayı ekran genişliğine sığdırır; yana kaydırma ve büyütme gerekmez.
- **Ortak antet (24.12.2026 denetim, marka-16; Cenk):** bütün evraklar (teklif, sözleşme, bakım/arıza formu, teslim tutanağı, makbuz, ekstre, sipariş, fiş, zimmet, raporlar ve form bağlantısının yazdırma görünümü) aynı üst başlığı kullanır: en üstte ince marka şeridi; **solda büyük, okunur logo**; **sağda firma bilgileri en çok dört kısa satır** (firma adı kalın · adres tek satır · telefon/e-posta · vergi dairesi/no); altında ince marka çizgisi; onun altında solda belge adı (büyük harf), sağda belge no / tarih gibi bilgiler. Logo yüklenmemişse firma adı solda büyük puntoyla yazılır. Boş olan bilgi satırı basılmaz. A4/A5 kuralı değişmez.
- **Form bağlantısı ve yazdırma (23.12.2026, Cenk):** SMS/e-postayla giden form bağlantısı (/f/<anahtar>) telefonda okunur bir sayfa açar (/belge/<anahtar>): firma, belge adı ve numarası, öne çıkan sonuç (bakımda "tüm maddeler uygun / N madde uygun değil", arızada asansör durumu, makbuzda tutar), bilgiler, kontrol listesi kapalı gruplar hâlinde, imzalar. Üstte yazıcı simgesi (sayfayı A4 kâğıda kurumsal düzende basar) ve "PDF" (A4 PDF). Belge koyu temada da kâğıt gibi açık renkte görünür. Bağlantı geçersizse ya da belge silinmişse düz hata yazısı yerine "Bu belge açılamıyor" sayfası çıkar. Mesaj şablonu denemesindeki örnek bağlantı firmanın bilgileriyle örnek bir bakım formu açar. Paneldeki her PDF'in telefon önizlemesinde de üstte yazıcı simgesi vardır.

## 10. Bekleyen Konular
- [x] GitHub: Claude GitHub App'in `artlift-platform` deposuna yazma izni
- [ ] BAYT API/web servis dokümanı (10. aşamadan önce)
- [ ] WhatsApp Business API için Meta işletme doğrulaması (11. aşamadan önce)
- [x] SMS sağlayıcı seçimi: Verimor (09.12.2026)
- [x] Verimor: API kullanıcı adı 908505321616, onaylı başlık Artlift (büyük-küçük harf önemli), izinli IP 92.119.79.183 (14.12.2026). API şifresi yalnızca GitHub gizli ayarında (`VERIMOR_PASSWORD`).
- [x] Sunucu: Turhost bulut sunucu, IP 92.119.79.183, SSH portu 23422 (10.12.2026). Adres: `panel.artlift.com.tr` (Turhost DNS'te A kaydı). `srv.artlift.com.tr` sunucunun teknik adıdır.
- [ ] Test sunucusu için GitHub gizli ayarları: `SERVER_ROOT_PASSWORD`, `VERIMOR_PASSWORD`, `OWNER_PHONE`, `OWNER_FIRST_PASSWORD`, `GOOGLE_MAPS_API_KEY`
- [ ] Google Cloud'da harita anahtarının alan adı kısıtlamasına `panel.artlift.com.tr` eklenmeli
- [x] Yedeklerin yeri: Turhost (sunucudaki şifreli gece yedekleri + Turhost'un sunucu yedek hizmeti), 18.12.2026 sahip kararı. Ayrıntı: Aşama 15 kararları.
- [x] Liftdesk müşteri ve asansör dışa aktarımları (08.12.2026 alındı; repoya konmaz)
- [ ] Excel stok dosyaları ve Liftdesk stok ekran görüntüleri (Aşama 6 varsayımla başladı; gelince uyarlanır)
- [x] Liftdesk ekran görüntüleri: cari, bina, asansör kartları
- [x] Google Haritalar API anahtarı (08.12.2026 alındı; site kısıtlamalı tarayıcı anahtarı). Repoya girmez; canlı sunucuda `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` ortam değişkeni olarak tanımlanır (Aşama 15). Google Cloud'da alan adı kısıtlaması ve aylık bütçe uyarısı açık tutulmalı.
- [ ] Liftdesk'teki bakım personeli (ör. Nihat Kürşat, Onur Durdu) sisteme personel olarak eklenmeli; sonra Veri aktarımı ekranındaki "Liftdesk personelini eşleştirin" kartından eşleştirilir (aktarımı tekrarlamaya gerek yok).
- [ ] Dini bayram tarihleri her yıl Firma ayarları > Mesai saatleri > Tatil ve kapalı günler'e eklenmeli.
