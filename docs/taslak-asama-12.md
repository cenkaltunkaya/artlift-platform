# Aşama 12 Taslağı — Personel: izin/mesai, avans/harcama/zimmet, performans

Durum: **Taslak, proje sahibinin cevabını bekliyor** · Tarih: 16.12.2026
Liftdesk personel/izin ekranlarının görüntüsü gelmedi; bu taslak **varsayımla** yazıldı. Görüntü gelirse ayrıntılar güncellenir.
Yasal süreler (izin günleri, fazla mesai) İş Kanunu'na göre yazıldı ama **kodda sabit değil, firma ayarıdır**; mali müşavir teyit eder.

---

## Kısaca (Cenk için)

Bu aşamada personel tarafı tamamlanıyor:

- **İzin:** Teknisyen telefondan izin ister, sen onaylarsın. Kalan izin günü sistemde kendiliğinden hesaplanır (kıdeme göre 14/20/26 gün). İzin nöbet haftasına denk gelirse sistem uyarır, nöbeti kime devredeceğini sorar. İzindeki teknisyene arıza bildirimi gitmez.
- **Mesai:** Teknisyen sabah ve akşam tek dokunuşla "Günü başlat / bitir" der. Fazla mesai ve nöbette sahaya çıkılan saatler aylık listede görünür. **Maaş/bordro hesaplanmaz**, liste mali müşavire verilir.
- **Avans:** Personel avans ister, sen onaylarsın, kasadan çıkar; her ay maaştan düşülen tutarı ofis işler. Kimin ne kadar borcu kaldığı görünür.
- **Harcama:** Teknisyen yakıt, otopark, acil malzeme gibi harcamayı fişin fotoğrafıyla girer. Ofis onaylar; parayı ya iade edersiniz ya da teknisyenin elindeki tahsilat parasından düşülür.
- **Zimmet:** Alet, ölçü cihazı, araç, telefon, iş güvenliği malzemesi kimde, kayıtlı olur. Teslim ve iade tutanağı personelin imzasıyla PDF olur.
- **Performans:** Programda zaten olan kayıtlardan sayılar çıkar: kaç bakım, ne kadar sürede, kaçı imzasız, arızaya kaç dakikada varıldı, aynı asansöre arıza tekrar geldi mi. **Puan ve sıralama önermiyoruz**, sayıları ve nedenlerini gösteriyoruz.
- **Gizlilik:** Personelin konumu sürekli izlenmez; yalnızca "günü başlat/bitir" ve iş başlatırken alınır. Personel için ayrı bir aydınlatma metni gerekiyor (avukat).

Aşağıda 8 soru var; her birine tek kelimeyle cevap verebilirsin. Önerimiz kalın yazılı.

---

## A. Proje sahibine sorular

1. **Giriş-çıkış nasıl tutulsun?** **Düğme** / Otomatik / Yok
   Önerimiz **Düğme**: teknisyen sabah ve akşam bir kez dokunur (o anki konumla). "Otomatik" (ilk işin başlangıcından son işin bitişine) yol, depo ve malzeme almayı saymaz; fazla mesai tartışmasında elinizde kayıt olmaz. Unutulursa sistem iş kayıtlarından tahmini saati önerir, ofis onaylar.

2. **Nöbette gece arızaya çıkılan süre fazla mesai sayılsın mı?** **Evet** / Hayır
   Önerimiz **Evet**: yalnızca yola çıkıştan işin bitişine kadar geçen süre sayılır; evde çağrı beklemek sayılmaz. Yasal açıdan da fiilen çalışılan süredir. (Nöbet için ayrıca sabit bir ücret ödüyorsanız o bordro konusudur, sistem hesaplamaz.)

3. **Teknisyen harcamayı elindeki tahsilat parasından yapabilsin mi?** **Evet** / Hayır
   Önerimiz **Evet, ofis onayıyla**: sahada zaten böyle oluyor (yakıt, acil parça). Kayıt altına alınması, sessizce eksik teslim edilmesinden iyidir. Onaylanan harcama teslim edilecek paradan düşülür.

4. **Teknisyen kendi performans sayılarını görsün mü?** **Evet** / Hayır
   Önerimiz **Evet**: kendi sayılarını ve firmanın ortalamasını (isim olmadan) görür, başkasınınkini görmez. Görmediği bir ölçüyle değerlendirilmek huzursuzluk yaratır; görmek davranışı düzeltir.

5. **Performans puanla mı, sayılarla mı gösterilsin?** Puan / **Sayı**
   Önerimiz **Sayı**: tek bir puan formülü haksızlık üretir (uzak bölge, eski asansörler, nöbet yükü farklı). Her ölçüt ayrı gösterilir, tıklayınca hangi kayıtlardan çıktığı görünür. Sıralama tablosu yok.

6. **Prim hesaplaması bu aşamada yapılsın mı?** Şimdi / **Sonra**
   Önerimiz **Sonra**: önce birkaç ay sayıları izleyin, hangi ölçütün adil olduğunu görün. Prim kuralı sonra eklenebilir; veri zaten birikir.

7. **Zimmet teslim ve iadesinde personel imzası zorunlu olsun mu?** **Evet** / Hayır
   Önerimiz **Evet**: müşteri imzasının aksine personel karşınızda; imza almak kolay. Özellikle iş güvenliği malzemesi (kemer, baret) ve kayıp/hasar durumunda tek ispat budur.

8. **Personel belgelerinin bitiş tarihi takip edilsin mi? (MYK belgesi, İSG eğitimi, ehliyet, sağlık muayene tarihi)** **Evet** / Hayır
   Önerimiz **Evet**: asansör bakımında MYK belgesi zorunlu ve denetimde sorulabilir. Bitişine 60 ve 30 gün kala ofise hatırlatma gider. Belge içeriği değil, yalnızca tarih ve fotoğraf tutulur.

---

## B. Aşama 12 kararları (taslak)

> Sorular cevaplanınca "proje sahibiyle" ibaresiyle `docs/01-gereksinimler.md`'ye taşınır. Kalın yazılan seçimler önerimizdir; cevap farklı olursa ilgili madde değişir.

### B.1 Personel kartı (mevcut kullanıcı kaydına eklenenler)
- **İşe giriş tarihi** (zorunlu, izin hesabı için), **kıdem başlangıcı** (varsayılan işe giriş; aynı işverende önceki çalışma varsa değiştirilir), görev/unvan, çalışma şekli (tam zamanlı / yarı zamanlı), işten çıkış tarihi.
- **Doğum tarihi**: yalnızca yaş kuralı (18 yaş ve altı, 50 yaş ve üstü) için; yalnızca hassas bilgi yetkisi olan görür.
- **Acil durumda aranacak kişi** (ad + telefon, isteğe bağlı): sahada kaza ihtimali için.
- **TC kimlik no, maaş tutarı, banka bilgisi, sağlık bilgisi tutulmaz** (bordro ve özlük dosyası muhasebede; KVKK'da az veri ilkesi).
- **İşten ayrılış kontrol listesi:** personel arşive alınmadan önce ekranda gösterilir: iade edilmemiş zimmet, kalan avans borcu, ödenmemiş harcama, personel kasasında teslim edilmemiş para, araç deposundaki stok (sayım + merkeze transfer önerisi), gelecek nöbet haftaları, kalan izin günü (çıkışta ücreti ödenir, bilgi olarak). Engel değil uyarıdır; arşive alan gerekçe yazar.

### B.2 Yıllık izin hakkı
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

### B.3 İzin talebi ve onay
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

### B.4 Mesai (giriş-çıkış ve fazla mesai)
- **Ofis mesai saati ile çalışma süresi ayrıdır.** Mevcut ayar (hafta içi 09:00–19:00) arızanın havuza mı nöbetçiye mi düşeceğini belirler. Personelin yasal çalışma süresi ayrı ayardır: **haftalık 45 saat**, günlük ara dinlenme (varsayılan 1 saat).
- **Giriş-çıkış (soru 1 "Düğme"):** saha ekranının üstünde **"Günü başlat" / "Günü bitir"**. O andaki konum bir kez alınır (alınamazsa yine kaydedilir, "konumsuz" işaretlenir). Çekim yoksa kayıt telefonda bekler, çekim gelince bir kez gönderilir; telefon saati ile sunucu saati 10 dakikadan fazla farklıysa kayıt işaretlenir.
- **Unutulan çıkış:** gece 23:59'a kadar "Günü bitir" denmemişse sistem o günün son iş kaydının bitişini **önerilen çıkış** olarak yazar ve "tahmini" işaretler; ofis onaylar veya düzeltir. Teknisyene akşam bir kez hatırlatma (mesai bitişi + 2 saat, ayar).
- **Düzeltme:** ofis giriş/çıkışı düzeltir; eski değer silinmez, gerekçe ve düzelten kişi işlem geçmişinde kalır. Personel kendi kaydını sonradan değiştiremez, "düzeltme iste" notu yazar.
- **Hafta sonu / tatil çalışması:** kapalı günde "Günü başlat" denirse o gün tamamen fazla çalışma sayılır (resmi tatilde ayrı sütun).
- **Nöbet çağrısı (soru 2 "Evet"):** mesai dışı arızada süre **"Yola çıktım" dokunuşundan arızanın kapanışına** kadardır. Nöbet arızasında arıza ekranına tek dokunuşluk "Yola çıktım" eklenir (o an bina yöneticisine giden "ekip yolda" mesajı da bu dokunuşa bağlanabilir). Dokunulmamışsa varış zamanından ayardaki yol süresi (varsayılan 30 dk) geri sayılır ve "tahmini" işaretlenir. Evde bekleme sayılmaz.
- **Aylık puantaj:** personel başına her gün: giriş, çıkış, ara, çalışılan süre, izin/tatil, nöbet çağrı süresi; ay sonunda toplam normal süre, **haftalık 45 saati aşan fazla çalışma**, tatil çalışması, nöbet çağrı süresi.
  - Uyarılar: günlük 11 saati aşan gün, yıllık 270 saat fazla çalışma sınırına yaklaşma, nöbet haftasında 24 saat kesintisiz dinlenmenin olmadığı hafta.
  - Ay sonunda ofis puantajı **kilitler**; kilitli ay değişmez (düzeltme gerekçeli ek kayıtla). Ekran ve PDF çıktısı mali müşavire verilir (Excel Aşama 13'te).
- **Ücret hesaplanmaz.** Fazla mesai ücreti, nöbet ücreti ve bordro mali müşavirdedir.
- **İş emri işçilik günü (Aşama 8'den devreden):** bir iş emrinde varış kaydı olan her personel için o gün "1 adam-gün" sayılır; iş emri ekranında toplam adam-gün görünür (yalnızca maliyet yetkisi olana; saat ücreti girilmez).

### B.5 Avans
- **Talep:** personel telefondan tutar, sebep ve önerdiği kesinti şekli (tek seferde / N ayda) yazar. Ofis personel adına da girebilir. Numara `AVN-YYYY-NNNN`.
- **Durumlar:** Talep edildi → Onaylandı / Reddedildi → **Ödendi** (ofis hangi kasa/bankadan ödendiğini seçer; kasadan çıkış hareketi yazılır) → Kapandı (borcu sıfırlanınca).
- **Personel hesabı:** her personelin tek bir hesabı vardır (cari gibi, ama müşteri carisinden ayrı). Avans personeli borçlandırır; maaştan kesinti, iade edilen nakit borcu azaltır; iade edilecek harcamalar firmanın personele borcu olarak yazılır. Bakiye hareketlerin toplamıdır; satır silinmez, ters kayıtla düzeltilir.
- **Maaştan düşme:** sistem bordro yapmaz. Her ay "bu ay maaştan düşülecekler" listesi çıkar (taksit planından). Ofis, maaş ödendikten sonra düşülen tutarı **"maaştan düşüldü"** diye işler; liste kapanır. Mali müşavire verilecek özet aynı ekrandadır.
- Açık avansı olan personele yeni avans verilirken uyarı (engel değil).

### B.6 Harcama (masraf)
- **Giriş (telefondan, tek ekran):** tutar, tür (Yakıt, Otopark/köprü-otoyol, Malzeme alımı, Yemek, Kargo, Diğer; liste ayardan), **fiş fotoğrafı**, ödeme şekli, isteğe bağlı ilgili iş (arıza / bakım / iş emri) ve not. Fişin fotoğrafı yoksa "fiş yok" + gerekçe. Numara `MSR-YYYY-NNNN`. Çekim yoksa telefonda bekler, bir kez gönderilir.
- **Ödeme şekilleri:**
  - **Kendi cebimden:** onaylanınca firma personele borçlanır; ofis kasadan iade eder veya avans borcundan mahsup eder.
  - **Tahsilat parasından** (soru 3 "Evet"): onaylanınca tutar teknisyenin personel kasasından düşer, teslim edeceği para azalır. Kasadaki paradan fazlası yazılmışsa kayıt **reddedilmez**; aşan kısım "kendi cebimden" sayılır ve ofise uyarı gider.
  - **Firma kartı:** yalnızca kayıt; para hareketi yok.
- **Onay:** `expense.approve` (varsayılan ofis + yetkili). Reddedilen harcama tahsilat parasından düşülmez; teknisyen gerekçeyi görür.
- **İş maliyeti:** iş emrine bağlanan malzeme alımı iş emrinin maliyetine yazılır (yalnızca maliyet yetkisi görür). Alınan malzeme stoğa girecekse ofis aynı ekrandan araç deposuna giriş yapar (isteğe bağlı).
- Harcamaların resmi muhasebe kaydı BAYT'tadır; sistem dönem listesini verir. BAYT'a gider aktarımı bu aşamada yok.

### B.7 Zimmet
- **Demirbaş kartı:** ad, tür (Alet, Ölçü cihazı, Araç, Telefon/tablet, İş güvenliği malzemesi, Diğer), seri no / IMEI / plaka, alış tarihi, değer (iç bilgi), durum (Depoda / Zimmette / Tamirde / Kayıp / Hurda), not, fotoğraf. Stoktaki sarf malzeme zimmet değildir.
  - **Ölçü cihazında** kalibrasyon bitiş tarihi (izolasyon ölçer, multimetre vb.); bitişe 30 gün kala ofise uyarı.
  - **Araçta** muayene, trafik sigortası ve kasko bitiş tarihleri; 30 gün kala ofise uyarı. Araç, teknisyenin **araç deposuyla** (Aşama 6) plakadan eşlenir.
- **Teslim:** ofis demirbaşı personele verir: tarih, teslim anındaki durum, isteğe bağlı fotoğraf, **personelin imzası** (soru 7 "Evet"; personel kendi telefonundan "Teslim aldım" + imza da atabilir). Numara `ZMT-YYYY-NNNN`, **teslim tutanağı PDF'i** oluşur (değer bilgisi PDF'e girmez).
- **İade:** tarih, iade durumu (Sağlam / Hasarlı / Kayıp), not, fotoğraf, imza; iade tutanağı aynı numaraya eklenir. Hasar ve kayıp ofise bildirilir; bedelin personele yansıtılması ofisin kararıdır (istenirse personel hesabına gerekçeli borç yazılır).
- **Araç el değiştirirse:** sistem araç deposundaki stoğun ne olacağını sorar: yeni sahibine geçsin (önce sayım önerilir) veya merkeze transfer.
- **Teknisyen** "Zimmetlerim" ekranında üzerindeki her şeyi ve tutanakları görür.

### B.8 Personel belgeleri (soru 8 "Evet" ise)
- Tür (MYK mesleki yeterlilik, İSG eğitimi, Ehliyet, Yüksekte çalışma eğitimi, Sağlık muayenesi tarihi, Diğer), belge no (isteğe bağlı), veriliş ve bitiş tarihi, fotoğraf.
- Bitişe **60 ve 30 gün** kala ve bitiş günü ofise uyarı (her belge ve eşik için bir kez; günlük tek toplu bildirim). Süresi geçmiş belge personel kartında kırmızı görünür.
- Sağlık muayenesinde **yalnızca tarih** tutulur; sonuç ve içerik tutulmaz.

### B.9 Performans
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
| Arıza | Çözülen arıza sayısı (havuzdan üstlenme / ofis ataması / nöbet ayrı) | atanma şekli |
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

### B.10 Bildirimler (uygulama içi + anlık bildirim; Aşama 11 kanallarıyla)
- Onaylayana: yeni izin / avans / harcama talebi (harcamalar günde tek toplu bildirim).
- Personele: talebinin kararı, yıllık izin hakkının yazılması, "Günü bitirmeyi unuttun" hatırlatması (akşam bir kez), zimmet teslim imzası bekleniyor.
- Ofise: yarın izne çıkacak personel ve bekleyen işleri, izin onaylandı ama nöbet devri yapılmadı, tahmini çıkış saatleri onay bekliyor, ay sonu puantaj kilitlenmedi, maaştan düşülecek avanslar (ayın son iş günü), kalibrasyon / araç muayene-sigorta / personel belgesi bitişleri.
- Personel bildirimleri SMS'le gitmez (maliyet).
- İzindeki personele iş bildirimi gitmez (B.3).

### B.11 Ekranlar
- **Saha (teknisyenin telefonu), "Ben" sekmesi:** Günü başlat/bitir, İzin iste + kalan günüm, Harcama gir, Avans iste, Zimmetlerim, Belgelerim, Performansım, Hesabım (avans borcu, iade bekleyen harcama, kasamdaki para). Her biri tek ekran, büyük düğme.
- **Ofis:** "Onay bekleyenler" (izin, avans, harcama, tahmini çıkışlar; telefonda tek liste), Personel kartı sekmeleri (Genel, İzin, Puantaj, Hesap, Zimmet, Belgeler, Performans), İzin listesi (ay), Aylık puantaj, Demirbaşlar, Harcamalar, Avanslar.

### B.12 Yetkiler (öneri)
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

### B.13 Raporlar (liste süzgeçleriyle; Excel Aşama 13'te)
İzin bakiyeleri, aylık izin listesi, aylık puantaj özeti (normal / fazla / tatil / nöbet saatleri), avans bakiyeleri ve bu ay düşülecekler, harcamalar (türe, kişiye, döneme, ödeme şekline göre), kimde hangi zimmet, bitişi yaklaşan kalibrasyon / araç / personel belgeleri, performans karşılaştırması.

### Aşama 12 kabul kriterleri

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

### Aşama 12 kapsam dışı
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

## C. Ekip notları

### C.1 Veri modeli önerisi (adlar mimaride kesinleşir)
- `staff_profile` (`user_id` tekil): `hire_date`, `seniority_start`, `birth_date` (hassas), `job_title`, `employment_type`, `extra_leave_days`, `emergency_name`, `emergency_phone`, `terminated_on`. `app_user`'a sütun eklemek yerine ayrı tablo: hassas alanlar ayrı DTO ile kolay ayrılır, portal kullanıcılarında boş satır olmaz.
- `leave_request`: `number` (`IZN-YYYY-NNNN`), `user_id`, `type`, `subtype`, `start_date`, `end_date`, `start_half`, `end_half`, `days numeric(5,1)` (sunucu hesaplar), `status` (`REQUESTED/APPROVED/REJECTED/CANCELLED`), `decided_by_id/at`, `decision_note`, `oncall_decision` (`HANDED_OVER/LEFT_EMPTY/NONE`), `client_id` (tekil).
- `leave_ledger` (ekleme-yalnız): `user_id`, `kind` (`OPENING/ACCRUAL/USAGE/ADJUSTMENT/REVERSAL`), `days numeric(5,1)`, `effective_on`, `ref_id`, `reason`. Hak ediş tekilliği (`user_id`, `kind=ACCRUAL`, yıl dönümü tarihi). Bakiye = toplam.
- `attendance_event` (ekleme-yalnız): `user_id`, `kind` (`CHECK_IN/CHECK_OUT/CALLOUT_DEPART`), `at` (telefon), `received_at`, `lat/lng/accuracy_m`, `source` (`BUTTON/AUTO/OFFICE`), `estimated`, `supersedes_id` + `reason` (düzeltme), `client_id`. Günlük özet sorguyla hesaplanır; `timesheet_month(user_id, month, locked_at, locked_by_id)` kilit için.
- `fault.departed_at` (nöbet "Yola çıktım").
- `staff_ledger` (personel hesabı, ekleme-yalnız): `user_id`, `kind` (`ADVANCE/DEDUCTION/CASH_REPAY/EXPENSE_OWED/REIMBURSED/OFFSET/ASSET_DAMAGE/REVERSAL`), `amount numeric(18,2)` (imzalı), `currency`, `ref_type/ref_id`, `cash_movement_id`.
- `advance`: `number` (`AVN-`), `amount`, `reason`, `installments`, `status`, `paid_from_account_id`, `paid_at`, `client_id`.
- `expense`: `number` (`MSR-`), `user_id`, `spent_on`, `category`, `amount`, `vat_amount` (isteğe bağlı), `payment_source` (`OWN/COLLECTION_CASH/COMPANY_CARD`), `cash_part`/`own_part` (aşım bölünmesi), `ref_type/ref_id`, `file_ids`, `no_receipt_reason`, `status`, `decided_by_id/at`, `client_id`.
- `cash_movement.kind` genişler: `ADVANCE_OUT`, `EXPENSE`, `REIMBURSE_OUT`, `CASH_REPAY_IN`.
- `asset` (demirbaş): `code` (`DMR-0001`), `name`, `type`, `serial`, `plate`, `purchased_on`, `value numeric(18,2)` (iç), `calibration_until`, `vehicle_inspection_until`, `insurance_until`, `casco_until`, `status`, `depot_id` (araç), `archived_at`.
- `asset_assignment`: `number` (`ZMT-`), `asset_id`, `user_id`, `given_at`, `given_by_id`, `condition_out`, `out_file_ids`, `out_signature_file_id`, `returned_at`, `condition_in` (`OK/DAMAGED/LOST`), `in_file_ids`, `in_signature_file_id`, `client_id`. Bir demirbaşın aynı anda tek açık zimmeti (kısmi tekil indeks).
- `staff_document`: `user_id`, `type`, `doc_no`, `issued_on`, `valid_until`, `file_ids`. Hatırlatma günlüğü Aşama 9 `inspection_reminder` deseniyle (tekil anahtar: belge + bitiş + eşik).
- **`maintenance.assigned_technician_id`** (yeni, anlık görüntü): ay listesi açılırken asansörün o anki bakım teknisyeni yazılır; izin devri bu alanı o ay için değiştirir. Performansın "atananı tamamlama" ölçütü ve izin devri buna dayanır. Mevcut kayıtlar için geriye dönük doldurma: tamamlanmışlarda `performed_by_id`, açıklarda bugünkü atama.
- Performans: `packages/shared` içinde saf hesap fonksiyonları (tanımlar tek yerde); canlı sorguyla hesaplanır. Ay kapanınca `performance_month(user_id, month, metrics jsonb)` anlık görüntüsü önerilir (sonradan düzeltilen kayıtlar geçmiş değerlendirmeyi oynatmasın; hangi tanım sürümüyle hesaplandığı da yazılır).

### C.2 Kurallar ve riskler
- **Yasal sayılar ayardır:** izin kademeleri (14/20/26, yaş istisnası 20), haftalık 45 saat, günlük 11 saat, yıllık 270 saat, cumartesi sayımı. İş Kanunu md. 41, 53, 56, 63 ve Fazla Çalışma Yönetmeliği'ne göre yazıldı; mali müşavir teyit etmeden "kesin" denmez. Ekranlarda "yasal tavsiye değildir" notu.
- **Mesai ayarı karışıklığı:** mevcut 09:00–19:00 ayarı arıza yönlendirmesi içindir; puantaj bundan hesaplanırsa herkes günde 10 saat çalışmış görünür. İki ayar ayrı tutulmalı ve ekranda adları net olmalı.
- **Hafta tatili:** nöbetçi 7 gün sorumlu; pazar gecesi çağrıldıysa 24 saat kesintisiz dinlenme bozulabilir. Sistem yalnızca uyarır.
- **Fazla çalışma onayı:** işçinin yazılı onayı gerekir (sözleşmede veya yıllık). Sistem tutmaz; dış iş olarak avukata/mali müşavire.
- **Teslim mekanizması uyumsuzluğu:** Aşama 10'da teslim tahsilat başına (`payment.handed_over_at`) ve personel kasası eksiye düşmez. Harcamanın tahsilat parasından düşmesi, teslimin **tutar bazlı virmana** dönmesini gerektirir (teslim edilen = kasa bakiyesi; eski tahsilatlar FIFO ile "teslim edildi" sayılır). 3 gün uyarısı da bu hesaba geçmeli. Mimar karar vermeli; Aşama 10 testleri kırılmamalı.
- **Arıza zaman alanlarının anlamı:** nöbet ve ofis atamasında `assigned_at` açılış anına yakın; "üstlenme süresi" yalnızca havuzdan üstlenmede (`CLAIM`) anlamlı. Arızanın el değiştirmesi kayıtta tutulmuyor (yalnızca son atanan); performans son atanana yazılır, el değiştirme geçmişi `audit_log`'dan okunabiliyorsa kullanılmalı.
- **Bakım bitiş saati telefondan gelir** (sınırlanmış); çevrimdışı gönderimlerde süre güvenilir ama `received_at` gecikmesi performansa girmemeli (çekimsiz makine dairesi teknisyenin suçu değil).
- **Kısa bakım uyarısı** (10 dk altı) sahte bakım işareti olabilir ama hidrolik/az duraklı asansörde normal de olabilir; eşik ayardır ve yalnızca bilgi.
- **Saat sahteciliği:** telefon saati değiştirilerek giriş saati oynanabilir; `received_at` ve fark işareti bu yüzden zorunlu.
- **Performans tanımları değişirse** geçmiş aylar farklı görünür; ay anlık görüntüsü ve tanım sürümü bu yüzden önemli.
- **İzindeki kişiye bildirim kesme** mevcut bildirim alıcı seçimine (havuz, mahsur) tek bir "bugün izinli mi" süzgeci olarak eklenmeli; nöbet devri yapılmadan nöbetçi izinliyse mesai dışı arıza **izinli nöbetçiye değil yetkililere** gitmeli.
- **Yetki testleri zorunlu:** teknisyen başkasının izin/puantaj/avans/harcama/performans verisini alamaz (404); ofis `performance.read` olmadan performans alamaz; `staff.sensitive` olmadan doğum tarihi dönmez; `asset.manage` olmadan demirbaş değeri dönmez; müşteri rolleri hiçbir `staff/leave/attendance/advance/expense/asset/performance` ucuna erişemez (403).
- **Çevrimdışı tekrar gönderim:** giriş-çıkış, harcama, zimmet imzası `client_id` ile tekil; ikinci kez yazılmaz.

### C.3 KVKK
- **Çalışan aydınlatma metni** ayrı hazırlanmalı (müşteri metninden farklı): konum (yalnızca günü başlat/bitir ve iş başlatma anında), giriş-çıkış, iş kayıtlarından performans çıkarımı, fotoğraf ve imza, avans/harcama, zimmet, belge tarihleri. Hukuki dayanak çoğunlukla iş sözleşmesinin ifası, hukuki yükümlülük ve meşru menfaat; açık rıza gerekmeyebilir, avukat belirler. Personel ilk girişte metni görür, okuduğu sürüm ve tarih saklanır (`kvkk_consent_*` alanları mevcut).
- **Sürekli konum takibi yok;** mesai dışında ve izinde konum alınmaz.
- **Sağlık verisi** (özel nitelikli) tutulmaz: rapor fotoğrafı, tanı, muayene sonucu yok; yalnızca tarih.
- **Doğum tarihi ve acil durum kişisi** yalnızca `staff.sensitive` ile görünür.
- **Otomatik karar yok:** performans sayıları kişi aleyhine otomatik sonuç üretmez (KVKK md. 11/1-g itiraz hakkı).
- **Saklama süresi:** personel ayrıldıktan sonra özlük niteliğindeki kayıtlar (izin, puantaj, avans, zimmet) için öneri 10 yıl, konum noktaları için daha kısa (ör. 2 yıl) ve sonra silme/anonimleştirme; avukatla teyit.
- **VERBİS** kaydı gerekip gerekmediği avukata sorulmalı.

### C.4 Bağımlılıklar
- Aşama 2 (mesai ayarı, tatil listesi, nöbet takvimi), Aşama 3–4 (bakım/arıza zaman ve konum alanları), Aşama 6 (araç deposu), Aşama 8 (iş emri ekip ve varış kayıtları), Aşama 10 (kasa, personel kasası, teslim), Aşama 11 (anlık bildirim, kişisel tercih, imza/foto yükleme).
- Aşama 13: Excel çıktıları (puantaj, avans kesintileri, harcamalar) ve yönetim paneline performans özeti.
- Aşama 14: mobil uygulamada giriş-çıkış ve harcama ekranları aynı uçları kullanır.

### C.5 Sahibe düşecek dış işler (`docs/03-yapilacaklar.md`'ye eklenecek)
- 📱 8 soruyu cevapla.
- 📱 Her personel için işe giriş tarihi, (aynı işverende önceki çalışma varsa) kıdem başlangıcı, doğum tarihi ve **bugünkü kalan izin günü** — mali müşavirden veya özlük dosyasından. Program bitince elle girilecekler listesine eklenebilir.
- 📱 Mali müşavirle: izin sayımında cumartesi, haftalık çalışma süresi ve ara dinlenme, fazla mesai ve nöbet ücreti uygulaması, avans kesintisinin bordroda gösterilişi, puantajı hangi biçimde istediği.
- 📱 Avukata (mevcut KVKK işiyle birlikte): çalışan aydınlatma metni, fazla çalışma onay yazısı, VERBİS gerekliliği, saklama süreleri.
- 📱 Mevcut zimmet listesi: aletler ve ölçü cihazları (kalibrasyon tarihleriyle), araç plakaları (muayene/sigorta/kasko tarihleriyle), şirket telefonları, iş güvenliği malzemeleri. Program bitince elle girilecek.
- 📱 (Soru 8 "Evet" ise) personelin MYK belgesi, İSG eğitimi ve ehliyet bitiş tarihleri.
- 📱/💻 Liftdesk'te personel, izin veya zimmet ekranı varsa ekran görüntüleri (yoksa "yok" demen yeterli).
