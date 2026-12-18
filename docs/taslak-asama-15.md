# Aşama 15 Taslağı — Canlıya geçiş (sertleştirme, sunucu dışı yedek, izleme, veri temizliği)

> Durum: **taslak** (18.12.2026, güvenlik-devops). Sahibin onayından sonra kararlar `docs/01-gereksinimler.md` ve `docs/02-mimari.md` §12'ye taşınır.
> Kaynak: yalnız repo incelendi (`deploy/`, `.github/workflows/`, `apps/api` güvenlik ayarları, mimari §11–12). Sunucuya erişim yok; sunucuda elle yapılmış bir değişiklik varsa burada görünmez.
> Fiyatlar 18.12.2026'da sağlayıcıların kendi fiyat sayfalarından alındı; KDV hariç, kur farkı ayrıca.

---

## A. Mevcut durum ve riskler

### A.1 İyi olanlar (korunacak)
- HTTPS (Caddy, otomatik sertifika), HSTS; API'de `helmet`, `x-powered-by` kapalı, CORS yalnız `https://panel.artlift.com.tr`.
- Şifreler argon2id; hatalı girişte hesap kilidi; giriş/SMS/portal uçlarında sıkı hız sınırı; Caddy arkasında gerçek IP (`trust proxy 1`).
- Oturum çerezleri httpOnly + Secure; erişim jetonu 15 dk, yenileme 30 gün.
- Veritabanı ve uygulama dışarıya port açmıyor (yalnız Caddy 80/443); ufw (SSH/80/443), fail2ban (SSH), standart dışı SSH portu.
- Uygulama veritabanına RLS'e tabi ayrı rolle bağlanıyor; gizli anahtarlar sunucuda üretiliyor, repoda yok; sunucunun SSH parmak izi iş akışında sabitlenmiş.
- Sağlık ucu (`/api/v1/health`) veritabanını da yokluyor; yayın sonrası sağlık kontrolü var; son 3 sürüm/imaj sunucuda tutuluyor.

### A.2 Riskler (önem sırasıyla)

| # | Önem | Risk | Neden önemli |
|---|---|---|---|
| R1 | Kritik | **Root şifresiyle SSH, şifre GitHub'da.** Yayın `sshpass` ile `root` olarak yapılıyor; sunucuda şifreyle giriş açık. | Şifre sızarsa (GitHub hesabı, bir iş akışı değişikliği, tahmin) sunucunun tamamı, tüm müşteri verisi ve şifreleme anahtarı ele geçer. fail2ban yalnız yavaşlatır. `main`'e giren her iş akışı değişikliği root yetkisiyle çalışır. |
| R2 | Kritik | **Yedek yalnız aynı sunucuda, şifresiz, hiç geri yüklenmemiş; başarısız olursa kimse bilmiyor.** | Disk bozulması, Turhost sorunu, fidye yazılımı veya yanlış komutta veri ve yedek birlikte gider. Geri yükleme denenmediği için yedeğin çalıştığı da kanıtlı değil. |
| R3 | Kritik | **Sunucu gizli anahtarlarının (`/opt/artlift/.env.secrets`: `ENCRYPTION_KEY`, `JWT_SECRET`, VAPID) sunucu dışında kopyası yok.** | Sunucu kaybolursa veritabanı yedeği geri gelse bile şifreli alanlar (ör. iki adımlı doğrulama sırları) açılamaz, web bildirim abonelikleri boşa düşer. |
| R4 | Yüksek | **Yayın öncesi yedek yok, geri dönüş yolu yok.** `deploy.sh` migration'ı doğrudan çalıştırıyor; `main`'e her birleşmede, gündüz dahil, otomatik yayın oluyor. | Hatalı bir migration veriyi bozarsa en yakın yedek 24 saat önceki; o günün kayıtları gider. Mesai içi yayında 1–2 dk kesinti sahadaki teknisyeni etkiler. |
| R5 | Yüksek | **İzleme ve uyarı yok.** Site çökerse, disk dolarsa, yedek alınamazsa, SMS gönderimi durursa haber veren yok. | Sorunu müşteri veya teknisyen fark eder; nöbet gecesi mahsur kalma bildirimi kaybolabilir. |
| R6 | Yüksek | **Docker kayıt dosyalarına sınır yok** (varsayılan `json-file`, döndürme yok); derleme sunucuda yapılıyor. | Kayıtlar ve derleme artıkları diski zamanla doldurur; disk dolunca veritabanı durur. Kişisel veri içerebilecek kayıtlar süresiz kalır (KVKK). |
| R7 | Orta | **Test sunucusu = canlı sunucu; gerçek ve test verisi karışık olabilir.** Verimor canlı bağlı. | Test kayıtlarındaki telefonlara gerçek SMS gidebilir; raporlar, cari bakiyeleri ve belge numaraları test kayıtlarıyla kirlenir. Temizlik canlı veriye dokunmadan yapılmalı. |
| R8 | Orta | **Ek bileşenler güncellenmiyor.** `postgres:17-alpine` ve `caddy:2-alpine` bir kez çekilip öyle kalıyor; işletim sistemi otomatik güncelleme paketi kurulu ama ayarı ve yeniden başlatma politikası doğrulanmadı. | Güvenlik yamaları gelmez. |
| R9 | Orta | **Canlı ortam değişkenleri eksik bağlanmış.** `docker-compose.yml` ve `yayinla.yml` `MOBILE_PUSH_PROVIDER`, `EXPO_ACCESS_TOKEN`, `MOBILE_*` sürüm/mağaza adresleri, `PAYMENT_PROVIDER`/iyzico anahtarları, `PUBLIC_API_ORIGIN` değerlerini API'ye geçirmiyor. | Telefon uygulaması bildirimi ve zorunlu güncelleme canlıda çalışmaz; online ödeme canlı anahtara geçemez. |
| R10 | Düşük | Web sayfalarında güvenlik başlıkları eksik (yalnız `/sw.js`'de CSP var; çerçeveleme/`nosniff`/`Referrer-Policy` Caddy'de yok). GitHub eylemleri sürüm etiketiyle (SHA değil) sabitli. İlk yetkili şifresi (`OWNER_FIRST_PASSWORD`) GitHub'da ve sunucu `.env`'inde duruyor. | Tıklama tuzağı (clickjacking) ve tedarik zinciri riskleri; ilk şifre ilk girişte değiştirildiği için etkisi düşük ama gereksiz. |

---

## B. Yapılacak işler

### B.1 Sunucu sertleştirme
1. **Anahtarlı yayın, root girişi kapalı (R1).**
   - Sunucuda `artlift` adlı yayın kullanıcısı; GitHub için ayrı ed25519 anahtarı (gizli ayar `SERVER_SSH_KEY`), iş akışı `sshpass` yerine bu anahtarı kullanır. `SERVER_ROOT_PASSWORD` gizli ayarı **silinir**.
   - `sshd`: `PasswordAuthentication no`, `PermitRootLogin no`, `KbdInteractiveAuthentication no`, `MaxAuthTries 3`, `AllowUsers artlift`.
   - Not (dürüstlük): yayın kullanıcısının Docker çalıştırabilmesi pratikte root'a yakın yetkidir. Kazanç; şifre tahmininin bitmesi, anahtarın yalnız GitHub'da olması ve root girişinin kapanmasıdır. Ek koruma: GitHub'da `canli` ortamı + **yayın onayı** (sahip telefondaki GitHub uygulamasından onaylar) ve `main` dal koruması.
   - Geçiş sırası kilitlenmeyi önler: önce anahtar eklenir ve anahtarla yayın denenir, **sonra** şifreli giriş kapatılır. Acil erişim yolu Turhost panelindeki web konsoludur (SSH kapalıyken de çalışır); root şifresi değiştirilip yalnız sahibin şifre yöneticisinde saklanır.
2. **Güvenlik duvarı ve fail2ban:** mevcut kurallar kalır; fail2ban için `recidive` (tekrar eden saldırgana 1 hafta engel) eklenir. 80/443 dışında dışa açık port olmadığı her yayında kontrol edilir.
3. **Otomatik güvenlik güncellemeleri (R8):** `unattended-upgrades` yalnız güvenlik deposuyla açık; gerekirse **otomatik yeniden başlatma bakım penceresinde** (Soru 5). Docker imajları (PostgreSQL, Caddy) ayda bir bakım penceresinde kontrollü güncellenir; PostgreSQL ana sürümü (17) sabit kalır.
4. **Docker ayarları (R6):** `/etc/docker/daemon.json` → kayıt boyutu sınırı (ör. 10 MB × 5 dosya/kapsayıcı), `live-restore`. Kapsayıcılara bellek sınırı ve `no-new-privileges`. Haftalık `docker system prune` (son 3 imaj hariç). journald boyutu 500 MB ile sınırlı.
5. **Veritabanı ayarları:** sunucu belleğine göre `shared_buffers`/`work_mem` (Soru 7'deki paket bilgisine göre); `log_min_duration_statement=1000` (yavaş sorgu kaydı); bağlantı sayısı sınırı. Port dışarı açılmaz (bugünkü gibi).
6. **Web güvenlik başlıkları (R10):** Caddy'de `X-Content-Type-Options nosniff`, `Referrer-Policy strict-origin-when-cross-origin`, `frame-ancestors 'self'`/`X-Frame-Options SAMEORIGIN`, `Permissions-Policy` (kamera/konum yalnız kendi sitemiz). Tam CSP Google Haritalar nedeniyle önce "yalnız raporla" modunda denenir.
7. **Ortam değişkenleri (R9):** eksik değişkenler compose ve iş akışına bağlanır; `.env.example` güncellenir. Canlıya geçişten sonra `OWNER_FIRST_PASSWORD` gizli ayarı ve sunucudaki kopyası kaldırılır.
8. **GitHub:** eylemler commit SHA ile sabitlenir; `main` dal koruması (CI yeşil olmadan birleşme yok); yayın iş akışı yalnız `canli` ortamında çalışır.

### B.2 Sunucu dışı şifreli yedek ve geri yükleme denemesi (R2, R3, R4)
1. **Araç:** `restic` (şifreli, tekrar eden veriyi bir kez saklar, sıkıştırır). Yedek parolası sunucuda ve **sahibin şifre yöneticisinde**; parola yoksa yedek açılamaz.
2. **Hedef:** Soru 1'e göre. Önerilen: Backblaze B2, AB (Amsterdam) bölgesi. Sunucudaki anahtar **kalıcı silme yetkisiz**; kova sürümlemesi + 30 gün yaşam döngüsü kuralı → sunucu ele geçirilse bile yedekler 30 gün geri alınabilir.
3. **Ne yedeklenir:** veritabanı dökümü (`pg_dump -Fc`), yüklenen dosyalar, Caddy sertifika klasörü, `.env.secrets` (yalnız şifreli depoda). `.env.secrets` ayrıca bir kez sahibin şifre yöneticisine kopyalanır (R3).
4. **Ne sıklıkla, ne kadar:** her gece 03:30 + **her yayından önce** (yayın, yedek başarısızsa durur). Saklama: 14 günlük, 8 haftalık, 12 aylık. Sunucu içindeki yerel kopya 7 güne iner (disk).
5. **Geri yükleme denemesi:**
   - **Aylık, otomatik:** sunucuda geçici, ağa kapalı bir PostgreSQL kapsayıcısına son sunucu dışı yedek açılır; tablo sayıları ve son kayıt tarihi kontrol edilir, kapsayıcı silinir, sonuç izlemeye bildirilir. (Müşteri verisi GitHub'a veya başka makineye çıkmaz.)
   - **6 ayda bir, elle (felaket tatbikatı):** saatlik kiralanan boş bir sunucuda (birkaç saatlik maliyet, birkaç lira) yalnız yedek + şifre yöneticisindeki bilgilerle sistem sıfırdan kurulur; süre ölçülür ve el kitabına yazılır. Hedef: en çok 4 saatte ayağa kalkış, en çok 24 saat veri kaybı (yayın öncesi yedekle pratikte daha az).
6. **KVKK:** yedek AB'de dursa da kişisel verinin yurt dışına aktarımıdır. Yedek uçtan uca şifreli ve anahtar yalnız bizde olsa da avukatın yurt dışı aktarım dayanağını (standart sözleşme ve Kurul'a bildirim) teyit etmesi gerekir. Kabul edilmezse alternatif: Türkiye'de ikinci bir depolama/sunucu (fiyat sorulur).

### B.3 İzleme ve uyarılar (R5)
| Ne izlenir | Nasıl | Uyarı |
|---|---|---|
| Site ayakta mı | UptimeRobot (ücretsiz plan: 5 dk aralık, ticari kullanım serbest): `/api/v1/health` (veritabanı dahil) ve `/login` | Soru 2'deki kişiye uygulama bildirimi + e-posta |
| Gece yedeği, sunucu dışı kopya, aylık geri yükleme denemesi | Healthchecks.io (ücretsiz: 20 iş). Her iş bitince "tamam" sinyali; gelmezse uyarı | Aynı kanal |
| Disk (%80), bellek, takas kullanımı, sertifika süresi | Sunucuda 15 dakikalık kontrol betiği; eşik aşılırsa Healthchecks'e "hata" sinyali | Aynı kanal |
| Uygulama hataları | Saatlik betik: API kayıtlarında 5xx/hata sayısı eşiği aşarsa sinyal. Harici hata izleme servisi (Sentry vb.) şimdilik yok — veriyi yurt dışına taşır, gerekirse ayrıca karar | Destek veren kişiye e-posta |
| SMS ve gece taramaları | Giden kutusunda 15 dakikadan eski bekleyen/başarısız SMS sayısı ve günlük taramaların son çalışma zamanı sağlık ucunda raporlanır | Sahip + destek |

- Uyarı yalnız bir kez gider, düzelince "düzeldi" mesajı gelir (gece boyu tekrar tekrar çalmaz).
- Verimor SMS'i uyarı kanalı olarak kullanılmaz: sunucu çökünce SMS de çıkmaz; dış servis ücretsiz ve bağımsızdır.

### B.4 Kayıt (log) saklama ve KVKK
- **Kapsayıcı/sistem kayıtları:** en çok 30 gün (dosya boyutu sınırıyla), sunucu dışına gönderilmez, yedeğe girmez. Kayıtlarda şifre, jeton, SMS kodu, tam telefon numarası yazılmadığı kod taramasıyla kontrol edilir (gerekirse maskelenir).
- **Caddy erişim kaydı:** kapalı kalır (bugünkü gibi); kim neye erişti bilgisi uygulama içi `audit_log`'dadır.
- **`audit_log` ve indirme geçmişi:** silinmez (proje kuralı); süre avukat teyidiyle belirlenir (öneri: işlem kayıtları 10 yıl — ticari defter süresiyle uyumlu; giriş/oturum kayıtları 2 yıl sonra anonimleştirilir).
- **Yedekler:** en uzun 12 ay. Bir kişinin anonimleştirme talebi canlı veritabanında uygulanır; eski yedekler süreleri dolunca kendiliğinden silinir (KVKK açısından kabul görmüş yöntem; aydınlatma metnine "yedekler en çok 12 ay saklanır" eklenir).
- Sunucuda kişisel veri içeren geçici dosyalar (Excel dışa aktarımları 7 gün, geri yükleme denemesi) iş bitince silinir.

### B.5 Test verisinin temizliği (R7) — canlı veriyi bozmadan
1. **Önce durum tespiti (yalnız okuma):** sunucuda test kaydı arayan bir betik çalışır ve **liste** üretir, hiçbir şey silmez. Ölçütler: adı `TEST`, `E2E`, `Deneme` ile başlayan cari/bina/asansör/malzeme/personel; `+90500…` gibi sahte telefonlu kullanıcılar; test sırasında açılan hesaplar (sahibin işaretleyeceği liste); bu kayıtlara bağlı bakım, arıza, teklif, iş emri, tahsilat, stok hareketi, mesaj, bildirim, dosya.
2. Liste sahibe sade bir tabloyla sunulur ("bu 37 kayıt silinecek, şunlar kalacak"). Şüpheli kayıt (test mi gerçek mi belli değil) **silinmez**, sahibe sorulur.
3. **Yöntem:** temizlik öncesi tam yedek + sunucu dışı kopya → tek işlemde (transaction) bağımlılık sırasıyla silme; tutar özetleri (cari bakiyeleri, stok miktarları) önce/sonra karşılaştırılır, yalnız test kayıtlarının payı kadar değişmelidir. Temizlik tek bir `audit_log` kaydıyla belgelenir ("veri temizliği: N kayıt, liste dosyası adı").
   - Proje kuralı "kayıt silinmez" gerçek veri içindir; test kayıtları iş kaydı değildir, gerçekten silinir (arşivlenirse raporları ve aramayı kirletmeye devam eder). Bu istisna temizlik kaydıyla birlikte dokümana yazılır.
4. **Belge numaraları:** gerçek belge varsa sayaçlar **geri alınmaz** (numara boşlukları kabul edilir, değiştirilemezlik kuralı korunur). Sunucuda hiç gerçek veri yoksa daha temiz yol: veritabanı sıfırlanır, Liftdesk aktarımı yeniden yapılır, numaralar 0001'den başlar (Soru 4).
5. **Test hesapları:** gerçek personel hesapları kalır; test hesapları silinir, tüm oturumları kapatılır. Apple/Google incelemesi için gereken deneme hesapları canlı firmada değil **ayrı test firmasında** (tenant) tutulur; o firmada gerçek müşteri verisi olmaz.
6. Canlıdan sonra test yapılacaksa yalnız test firmasında yapılır; canlı firmada `TEST`/`E2E` önekli kayıt oluşturulması engellenmez ama haftalık rapor sahibe bildirir.

### B.6 Canlıya geçiş günü kontrol listesi
**Bir hafta önce**
- [ ] B.1–B.4 tamam, felaket tatbikatı en az bir kez başarılı.
- [ ] Test verisi listesi sahibe onaylatıldı (B.5/2).
- [ ] Personel hesapları açıldı; Liftdesk personel eşleştirmesi yapıldı; teknisyen telefonlarında uygulama kurulu.
- [ ] KVKK aydınlatma metinleri (müşteri, çalışan) avukattan döndü ve sistemde güncel sürüm.
- [ ] Verimor bakiyesi, Google Haritalar bütçe uyarısı, e-posta servisi hazır.

**Geçiş günü (Soru 3'teki tarih, bakım penceresinde)**
1. Yayınlar dondurulur (yalnız acil düzeltme).
2. Tam yedek + sunucu dışı kopya; başarı izlemede görüldü.
3. Test verisi temizliği (veya sıfırlama + son Liftdesk aktarımı); aktarım önizlemesindeki uyarılar sahiple gözden geçirilir.
4. Kontroller: tutar özetleri, asansör/bina/cari sayıları Liftdesk ile karşılaştırılır; örnek 5 asansör elle kontrol edilir.
5. Uçtan uca duman testi (gerçek ama zararsız): sahibin telefonuna test arızası SMS'i, bir bakım formu, bir PDF, giriş/çıkış, uygulama bildirimi, mahsur kalma akışı (sahibin numarasıyla).
6. Liftdesk'te yeni kayıt girişi durdurulur (salt okunur kullanılır, abonelik hemen iptal edilmez).
7. Ekibe "bugünden itibaren Artlift" mesajı; ilk gün ofiste destek.

**İlk 2 hafta:** her sabah izleme özeti; günlük yedek kontrolü; hata sayısı ve kullanıcı geri bildirimi listesi.

### B.7 Geri dönüş planı
| Durum | Ne yapılır | Kaç dakika |
|---|---|---|
| Yeni sürüm hatalı, veri sağlam | "Önceki sürüme dön" iş akışı: bir önceki imaj etiketlenir, yeniden başlatılır | ~5 dk |
| Migration veriyi bozdu | Yayın öncesi alınan yedekten geri yükleme + önceki sürüm; arada girilen kayıtlar (çoğu zaman birkaç dakika) elle tekrar girilir | ~30 dk |
| Sunucu tamamen kayboldu | Yeni sunucu + sunucu dışı yedek + şifre yöneticisindeki anahtarlar; DNS ve Verimor izinli IP güncellenir | ≤ 4 saat |
| Geçiş günü ciddi sorun (iş yapılamıyor) | Liftdesk'e dönülür (abonelik açık tutulduğu için); Artlift'e o gün girilen kayıtlar listesi çıkarılıp Liftdesk'e/kağıda aktarılır; sorun çözülünce geçiş tekrarlanır | aynı gün |

- Geri dönüş kararını sahip verir; teknik tarafta karar kriteri: 1 saatten uzun kesinti veya veri tutarsızlığı.
- "Arıza olunca ne yapılır" el kitabı (1 sayfa, telefondan okunur): kimi arayın, Turhost konsoluna nasıl girilir, yedek nerede, hangi şifre nerede.

---

## C. Kabul kriterleri
1. Sunucuya şifreyle ve root olarak SSH girişi reddediliyor (dışarıdan denemeyle kanıt); yayın anahtarla çalışıyor; `SERVER_ROOT_PASSWORD` GitHub'da yok.
2. Yayın yalnız `canli` ortam onayıyla (veya bakım penceresinde) çalışıyor; her yayından önce yedek alınıyor, yedek başarısızsa yayın duruyor.
3. Gece yedeği sunucu dışında şifreli olarak duruyor; sunucudaki anahtarla kalıcı silinemiyor (denemeyle kanıt).
4. Aylık otomatik geri yükleme denemesi en az bir kez başarıyla çalıştı ve izlemeye "tamam" bildirdi; felaket tatbikatı bir kez yapıldı, süresi el kitabına yazıldı.
5. `.env.secrets` ve yedek parolası sahibin şifre yöneticisinde; sahip bunu telefonda açıp gösterebiliyor.
6. Site kapatılınca (deneme) 10 dakika içinde Soru 2'deki kişilere uyarı geliyor; açılınca "düzeldi" geliyor. Yedek bir gece atlanınca uyarı geliyor. Disk %80 eşiği deneme dosyasıyla tetiklenince uyarı geliyor.
7. Docker kayıtları sınırlı (yapılandırma kanıtı); otomatik güvenlik güncellemeleri açık; PostgreSQL/Caddy imajları güncel.
8. Web sayfalarında güvenlik başlıkları var (dış tarayıcı testiyle); telefon bildirimi ve sürüm denetimi canlıda çalışıyor (R9).
9. Test verisi temizliği sonrası: önek/sahte telefon taraması sıfır sonuç veriyor; gerçek kayıt sayıları ve tutar özetleri onaylı listeyle birebir; temizlik `audit_log`'da.
10. Geçiş günü kontrol listesi işaretlenmiş hâliyle dokümana eklendi; "önceki sürüme dön" iş akışı en az bir kez denendi.

---

## D. Proje sahibine sorular (en fazla 8)
1. **Sunucu dışı yedek nereye konsun?** Önerim: Backblaze B2 (Avrupa/Amsterdam) — ilk 10 GB ücretsiz, üstü TB başına aylık 6,95 $; bizim veriyle ilk yıl ayda 1 $'ın altında, kart ile ödenir. Alternatif: Hetzner Storage Box 1 TB, aylık 3,20 € + KDV. Google Drive önermiyorum (kişisel hesaba bağlı, otomatik yedeğe uygun değil, kalıcı silmeye karşı korumasız). Yurt dışı olduğu için avukat onayı gerekir.
2. **Site çökerse veya yedek alınamazsa uyarı kime, nereden gitsin?** Önerim: size telefondaki UptimeRobot uygulamasından anlık bildirim + e-posta, ayrıca destek veren kişiye e-posta (ücretsiz); SMS önermiyorum çünkü sunucu çökünce SMS de çıkmaz.
3. **Canlıya geçiş günü ne olsun ve Liftdesk'ten nasıl geçelim?** Önerim: Ocak 2027'de ayın ortasında, bir salı günü; geçiş günü Liftdesk'ten son aktarım alınır, Liftdesk 1 ay salt okunur açık kalır (abonelik hemen iptal edilmez).
4. **Sunucuya şu ana kadar gerçek müşteri işi (gerçek bakım, tahsilat) girildi mi?** Önerim: girilmediyse geçiş günü veritabanını tamamen sıfırlayıp Liftdesk'ten temiz aktaralım; girildiyse test kayıtlarının listesini size telefondan onaylatıp geçişten bir gün önce yalnız onları silelim.
5. **Güncellemeler hangi saatte yayına alınsın?** Önerim: her gün 22:30'da toplu yayın (1–2 dk kesinti); acil düzeltmeler GitHub uygulamasında sizin "onayla" demenizle hemen; sunucunun güvenlik güncellemesi ve yeniden başlatması pazar 04:00.
6. **Yedek parolası ve sunucu anahtarlarını kim saklasın?** Önerim: sizin telefonunuzda bir şifre yöneticisinde (Bitwarden, ücretsiz) + kâğıt çıktısı şirket kasasında; bunlar kaybolursa yedekler açılamaz.
7. **Turhost panelinde sunucu paketiniz (bellek/disk) ne ve "anlık yedek (snapshot)" seçeneği var mı?** Önerim: ekran görüntüsünü gönderin; snapshot uygun fiyatlıysa haftalık açalım (ikinci güvence), disk %50'yi geçtiyse paket büyütmeyi konuşalım.
8. **Sunucuda bir sorun olursa ilk aranacak teknik kişi kim olacak?** Önerim: canlıya geçmeden önce serbest çalışan bir sistem yöneticisiyle aylık sabit ücretli "acil durum" anlaşması; el kitabını ve şifre yöneticisine erişimi ona da verelim.

---

## E. Sahibe düşen dış işler
- [ ] 📱 Soruları yanıtla (D.1–D.8).
- [ ] 📱 Turhost panelinden sunucu paketinin ekran görüntüsünü gönder; web konsoluna girip girebildiğini dene (acil erişim yolu).
- [ ] 📱 Bitwarden (veya benzeri) şifre yöneticisini kur; root şifresi, yedek parolası ve sunucu anahtarları buraya kaydedilecek.
- [ ] 💻 Seçilen yedek servisinde hesap aç (Backblaze B2 veya Hetzner), şirket kartını tanımla, iki adımlı doğrulamayı aç; erişim anahtarını GitHub gizli ayarına ekle (adımlar ayrıca yazılacak).
- [ ] 📱 UptimeRobot ve Healthchecks.io'da ücretsiz hesap aç (veya hesap açmayı bize bırak, sana davet gelsin); UptimeRobot uygulamasını telefona kur.
- [ ] 💻 GitHub: hesabında iki adımlı doğrulama açık olsun; `canli` ortamında yayın onaylayıcısı olarak kendini ekle; telefona GitHub uygulamasını kur.
- [ ] 📱 Avukata sor: (a) yedeklerin AB'de (yurt dışı) şifreli tutulması için gerekenler, (b) kayıt saklama süreleri (işlem geçmişi, giriş kayıtları, personel), (c) aydınlatma metnine "yedekler en çok 12 ay" maddesi.
- [ ] 📱 Test kaydı listesini onayla (Claude hazırlayınca telefona gelecek).
- [ ] 📱 Geçiş tarihini ekibe ve Liftdesk aboneliğinin bitiş tarihini kontrol et (iptal etme, 1 ay açık kalsın).
- [ ] 💻 Acil durum için yedek teknik kişiyle anlaşma (bekleyen işlerde zaten var; canlıdan önce öne alınmalı).

**Claude'un kendi işleri (onaydan sonra):** yayın kullanıcısı ve anahtarlı yayın, sshd/fail2ban/otomatik güncelleme ayarı, Docker kayıt sınırları, eksik ortam değişkenleri, güvenlik başlıkları, restic yedek + yayın öncesi yedek, aylık geri yükleme denemesi, izleme betikleri, "önceki sürüme dön" ve "sunucu teşhis" iş akışları, test verisi tarama betiği (önce yalnız liste), el kitabı, `docs/02-mimari.md` §12 güncellemesi.
