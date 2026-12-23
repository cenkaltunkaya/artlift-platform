# Artlift Platform — Mimari Doküman

Sürüm: 0.3 (Aşama 0 — kodla eşitlendi) · Tarih: 06.12.2026

> **Proje sahibi için kısa özet** (teknik bölümleri okumanıza gerek yok):
> - Tek bir merkez sistem (API) olacak; web paneli, müşteri portalı, saha ekranları ve ileride mobil uygulama hep bu merkeze bağlanacak. İş kuralları tek yerde yazılacak.
> - Her kayıt "hangi firmaya ait" bilgisini taşıyacak. Bugün tek firma Artlift; yarın yazılımı satarsanız her firma yalnızca kendi verisini görecek.
> - Yetkiler iki katmanlı: **ne yapabilir** (ör. "asansör ekleyebilir") ve **hangi kayıtlarda** (ör. "sadece kendi binası"). Bir apartman sakini başka binanın kaydını teknik olarak hiçbir şekilde göremez.
> - Hiçbir kayıt gerçekten silinmez, arşivlenir; kimin neyi ne zaman değiştirdiği kayıt altında tutulur.
> - 20.12.2026 "Sil": `deleted_at` / `deleted_by_id` (gizleme). Yalnız hiç işlenmemiş taslak teklif gerçekten silinir. Ayrıntı docs/01 "Sil düğmesi".
> - Aşama 0 sonunda göreceğiniz şey: giriş ekranı, ana panel iskeleti (menü, üst bar, dil seçimi TR/EN/AR), kullanıcı ve rol/yetki yönetimi ekranları. Modüller (müşteri, asansör, bakım…) sonraki aşamalarda bu iskelete eklenecek.

---

## 1. Genel Yapı

```
                 ┌──────────────── İstemciler ────────────────┐
                 │  Web (Next.js)                              │
                 │   ├─ Personel paneli   panel.artlift.com.tr │
                 │   ├─ Saha ekranları (PWA, telefonda)        │
                 │   └─ Müşteri portalı   portal.artlift.com.tr│
                 │  Mobil (Expo) — Aşama 14                    │
                 └───────────────┬─────────────────────────────┘
                                 │ HTTPS /api/v1 (REST + OpenAPI)
                 ┌───────────────▼─────────────────────────────┐
                 │  API (NestJS)                                │
                 │   kimlik · yetki · modüller · audit          │
                 └──┬──────────────┬───────────────┬────────────┘
                    │              │               │
             PostgreSQL        Redis + BullMQ   S3 uyumlu depolama
             (veri, RLS)       (kuyruk işleri)  (foto, imza, PDF)
                                   │
                           Worker (aynı kod tabanı)
                           PDF · e-posta · SMS · WhatsApp · push · BAYT
```

Panel ve portal aynı Next.js uygulamasıdır; alt alan adına göre farklı düzen ve menü yüklenir. Bu sayede bileşenler ve çeviriler tek yerde kalır.

## 2. Depo Yapısı (monorepo)

```
artlift-platform/
├─ apps/
│  ├─ api/            NestJS API + worker (ayrı süreç olarak başlar)
│  ├─ web/            Next.js (panel, saha, portal)
│  └─ mobile/         Expo — Aşama 14'te eklenir
├─ packages/
│  ├─ shared/         zod şemaları, tipler, izin anahtarları, enum'lar (API+web+mobil ortak)
│  ├─ i18n/           tr.json, en.json, ar.json + yardımcılar
│  └─ config/         ortak tsconfig
│  api-client/      Aşama 14: istek sarmalayıcı + tipler (mobil). ui/ açılmaz, yalnız tasarım token'ları shared'da (ADR-0006)
├─ infra/
│  ├─ docker-compose.yml        geliştirme: postgres (redis, minio, mailpit gerektiği aşamada)
│  └─ deploy/                   üretim compose + nginx/caddy + yedekleme betikleri
├─ docs/                        gereksinimler, mimari, modüller, ADR'ler
└─ .github/workflows/ci.yml     lint · typecheck · test · build
```

Sürümler: Node 22 LTS, pnpm 10, PostgreSQL 17 (16 ile de çalışır), Redis 7 (henüz kullanılmıyor). Kesin sürümler kurulumda `package.json`/compose dosyalarına sabitlenir.

## 3. Teknoloji Seçimleri ve Gerekçeleri

| Konu | Seçim | Neden |
|---|---|---|
| API çatısı | NestJS | Modüler, yaygın, dışarıdan gelen yazılımcının hızlı anlayacağı yapı |
| ORM | Prisma | Okunaklı şema dosyası, güvenli migration |
| Doğrulama | zod (`packages/shared`) | Aynı kural web formunda, API'de ve mobilde |
| Web | Next.js (App Router) + Tailwind + Radix tabanlı bileşenler | Erişilebilirlik, SSR |
| Çeviri | next-intl (web), aynı JSON'lar mobilde | Tek çeviri kaynağı |
| Kuyruk | BullMQ + Redis | Bildirim/SMS/PDF işlerinin kullanıcıyı bekletmemesi, tekrar deneme |
| PDF | HTML şablon → Chromium (worker) | Logo/çok dilli düzgün PDF |
| Dosya | S3 API (geliştirmede MinIO; üretimde VPS'te MinIO veya harici) | Sağlayıcı değişse kod değişmez |
| Harita | Leaflet + OpenStreetMap (varsayılan); Google Maps anahtarla opsiyonel | Ücretsiz başlangıç |
| Test | Vitest (birim), Supertest + gerçek Postgres (API), Playwright (web) | |

## 4. Çok Firmalı Yapı (Multi-tenancy)

- Tek veritabanı, her iş tablosunda `tenant_id`.
- **İki kat koruma:**
  1. Uygulama katmanı: her istek kimlik doğrulamada tenant'ı belirler; tüm sorgular `PrismaService.tx(tenantId, fn)` içinden geçer ve bu sarmalayıcı işlemin firma bağlamını kurar. Token'daki firma ile isteğin firması uyuşmazsa istek reddedilir.
  2. Veritabanı katmanı: PostgreSQL **Row Level Security**. Her işlem başında `SET LOCAL app.tenant_id`, politikalar bu değere eşit olmayan satırları gizler. Kodda bir hata olsa bile başka firmanın verisi dönmez.
- Firma ayarları (`tenant_settings`): logo, renkler, belge numara biçimleri, varsayılan teklif metinleri, saat dilimi, para birimi, açılan/kapanan özellikler (WhatsApp, sakinlere fatura görünürlüğü vb.).
- Alt alan adı → tenant eşleşmesi tabloda tutulur (ileride `firmaX.urunadi.com`).

## 5. Kimlik Doğrulama

- Giriş: **telefon numarası + şifre** (karar: 06.12.2026). Telefon E.164 biçiminde saklanır (+90…), tenant içinde benzersizdir. E-posta isteğe bağlı alandır (bildirim ve yedek kurtarma için). Şifre argon2id ile saklanır.
- Oturum: kısa ömürlü erişim token'ı (15 dk) + yenileme token'ı (30 gün, her kullanımda yenilenir, çalınma tespitinde zincir iptal). Web'de httpOnly güvenli çerez, mobilde cihazın güvenli deposu.
- Şifre sıfırlama: **SMS ile tek kullanımlık kod** (6 hane, 5 dk geçerli, en fazla 5 deneme; bir numaraya 15 dakikada en fazla 3, 24 saatte en fazla 6 kod/bağlantı — 22.12.2026 güvenlik incelemesi). Kod yalnız aktif hesabın şifresini değiştirir. Çıkış (`/auth/logout`) yenileme token'ının gizli kısmı eşleşirse oturumu kapatır. Profilde e-posta yeni adrese değişirken `currentPassword` istenir (422 `fields.currentPassword`). E-posta ile sıfırlama henüz yok (e-posta altyapısı geldiğinde eklenecek). Yetkili, bir personelin şifresini panelden sıfırlayabilir (geçici şifre, ilk girişte değiştirme zorunlu).
- SMS sağlayıcı bir arayüz arkasındadır (`SmsSaglayici`); geliştirmede sahte sağlayıcı mesajları loga yazar, canlıda seçilen Türk sağlayıcı bağlanır.
- Telefon numarası değişikliği: şimdilik yalnızca yetkili panelden değiştirebilir. Kişinin kendi numarasını SMS doğrulamasıyla değiştirmesi, SMS sağlayıcı bağlandığında eklenecek.
- Hesap kilitleme ve oran sınırlama (art arda hatalı giriş).
- İki adımlı doğrulama: **isteğe bağlı** (karar: 06.12.2026). Kullanıcı profilinden açar; şu an authenticator uygulaması (TOTP) desteklenir, SMS ile ikinci adım SMS sağlayıcısı bağlanınca eklenecek. Firma ayarıyla belirli roller için zorunlu hale getirilebilir (uygulandı ve testli).
  - **Kapatma (23.12.2026, güvenlik incelemesi madde 15):** `POST /me/2fa/disable {password, code}` — mevcut şifre **ve** doğrulama uygulamasındaki geçerli 6 haneli kod zorunlu (yedek/kurtarma kodu sistemi yok). Dakikada en çok 5 deneme. Yanlış şifre `422 fields.password = errors.wrong_password`, yanlış kod `422 fields.code = errors.invalid_totp`; her başarısız deneme ayrı işlemde `auth.2fa_disable_failed` (`after.reason: password|code`) olarak işlem geçmişine yazılır. Zaten kapalıysa `409 TOTP_NOT_ENABLED`. Başarılı kapatmada `auth.2fa_disabled` + kişiye zil bildirimi `security.two_factor_disabled` + kendi telefonuna acil SMS `SECURITY_2FA_DISABLED` ("siz yapmadıysanız şifrenizi değiştirin"; düzenlenemez, kapatılamaz). Başka bir kullanıcının 2FA'sını sıfırlayan bir yönetici akışı **yoktur** (yalnız kişinin kendisi `/me` ucundan kapatır; hesap silme anonimleştirmesi 2FA'yı da siler).
- Kullanıcı kendi oturumlarını görüp kapatabilir; yönetici bir personelin tüm oturumlarını kapatabilir (işten ayrılma).
- Müşteri tarafı kayıt (QR/davet kodu) Aşama 5'te; altyapısı (davet kodu tablosu, onay durumu) Aşama 0'da hazırlanır.

- **Kullanıcı gözüyle bakma (20.12.2026):** `session.view_as_user_id`. `POST /auth/view-as` (kişi) ve `POST /auth/view-as/stop`, `GET /auth/view-as/candidates`. Yalnız kurucu: ana firma (`BACKUP_TENANT_SLUG` ?? `DEFAULT_TENANT_SLUG`), owner rolü ve telefonu `FOUNDER_PHONE` (boşsa `SEED_OWNER_PHONE`) ile aynı. Koruma oturumda hedef varsa izinleri, veri kapsamını ve `userId`'yi hedef kişiden hesaplar; `auth.viewAs` gerçek kişiyi taşır. GET/HEAD dışındaki her istek (yalnız "stop" hariç) `403 VIEW_AS_READ_ONLY`. Kurucu artık kurucu değilse ya da hedef pasifse kip yok sayılır. Başlat/bitir `audit_log`'a gerçek kişiyle yazılır.

## 6. Yetkilendirme Modeli

İki soru her istekte ayrı ayrı sorulur:

**Yetki yükseltme koruması (22.12.2026, güvenlik incelemesi; gereksinimler §3):** owner olmayan kişi için `POST/PATCH /users` sonrası kişinin *yeni kazandığı* etkin izinler (rol, kişisel ekleme, kaldırılan çıkarma) ve `POST/PATCH /roles` ile role *yeni eklenen* izinler değiştirenin kendi izinlerinin alt kümesi olmalı; değilse `403 CANNOT_GRANT_PERMISSION` (`meta.permission`). Hiçbir izin kazandırmayan düzenleme (ad, aynı rolün tekrar gönderilmesi) serbesttir. Hedef owner ise `PATCH /users/:id`, arşiv/geri alma, şifre sıfırlama ve oturum kapatma owner olmayana `403 OWNER_PROTECTED`. `POST /customer-users/:id/deactivate` personel rolü de olan kişiye 403. Anlık bildirim aboneliği adresi yalnız https ve tarayıcı bildirim servisleri (FCM, Mozilla, Apple, WNS) olabilir (`isAllowedPushEndpoint`; SSRF koruması); gönderici de aynı denetimi yapar.

**a) İzin — ne yapabilir?** İzinler kodda sabit, İngilizce `modül.eylem` anahtarlarıdır (`packages/shared/src/permissions.ts`); ekrandaki adları çeviri dosyasından gelir. Roller bu anahtarların panelden düzenlenen kümeleridir (ADR-0004).

Aşama 0'da var olanlar:
```
user.read  user.create  user.update  user.archive  user.manage_sessions  user.reset_password
role.read  role.manage
settings.read  settings.manage
audit.read
```
Aşama 1'de eklenenler:
```
customer.read  customer.create  customer.update  customer.archive  customer.import
building.read  building.create  building.update  building.archive
elevator.read  elevator.create  elevator.update  elevator.archive  elevator.print_label
```
Aşama 2'de eklenenler:
```
oncall.read  oncall.manage
elevator.assign_technician
```
Mesai saatleri `settings.manage` ile değiştirilir.

**Mesai ve nöbet hesabı** (`packages/shared/src/workhours.ts`, sunucu ve istemci aynı kodu kullanır): saatler Europe/Istanbul'a göre yorumlanır. Bir an mesai içinde mi, değilse hangi nöbet haftasına düşer, saf fonksiyonla hesaplanır. "Nöbet günü" = yerel tarih; saat devir saatinden önceyse bir önceki gün. Nöbet haftası = o günün haftasının pazartesisi. Tablo: `on_call_week(tenant_id, week_start date, user_id null, note, version)`; `(tenant_id, week_start)` tekildir. Kayıt silinmez; boşaltmak `user_id = null` yapar ve denetime yazılır.

Aşama 3'te eklenenler:
```
maintenance.read  maintenance.perform  maintenance.skip_qr  maintenance.manage
```
Teknisyen (`maintenance.perform`) bakım listesinde yalnızca kendisine atanmış asansörleri ve kendi başlattığı bakımları görür; bakım detayına ofis (`maintenance.read`) veya ilgili teknisyen erişir (servis içinde denetlenir, aksi 404). Cari/bina/asansör okumalarında `ASSIGNED` kapsamı henüz uygulanmıyor; mobil uygulama aşamasında (14) bağlanacak. Kural: "Aşama 14 — Mobil uygulama" M.8.

**Bakım** (`maintenance` tablosu): `(tenant_id, elevator_id, period)` tekil; ay listesi, liste açıldığında ve bakım başlatılırken eksik kayıtlar oluşturularak açılır (tekrar çalıştırmak güvenli). Açılabilen aylar içinde bulunulan ay ve bir sonraki aydır (19.12, önceden planlama). İçinde bulunulan ayın listesi (`carryOver`) önceki aylardan kalan `COMPLETED` olmayan kayıtları da içerir ve bunlar `overdue`/`carriedOver` döner; `start`/`scan` bir asansörde önce en eski açık önceki ay kaydını seçer. Raporların `monthCounts` sorgusu bu taşımayı kullanmaz. Kontrol listesi başlatılırken firma şablonundan (`tenant.settings.maintenance.checklist`) kopyalanır. Tamamlama tek istektir (JSON + en fazla 3 fotoğraf + imza PNG); telefonda çekim yoksa istek yerel kuyrukta (localStorage) bekler ve çekim gelince gönderilir. Telefonun bildirdiği bitiş anı başlangıçtan önce veya gelecekte olamaz (sınırlanır), sunucuya ulaşma anı ayrıca saklanır. Numara `BK-YYYY-NNNN` tamamlanınca verilir. Bakım ücreti iç bilgidir: yalnızca `maintenance.read` sahibine döner, PDF'e girmez.

**PDF:** pdfkit + DejaVu Sans (Türkçe karakterler). Metinler `pdf.maintenance.*` çevirilerinden gelir.

**Evrak boyutu (22.12.2026; gereksinimler §9 "Evrak boyutu"):** tüm PDF üreticileri `common/pdf-paper.ts` üzerinden açılır: `createPdf(paper, info)` (`PAPER.A4` 595.28×841.89 pt, kenar 40; `PAPER.A5` 419.53×595.28 pt, kenar 28; her zaman `layout: 'portrait'`), `pageFrame` (kullanılabilir alan, alt bilgiye yer bırakan `bottom`), `splitWidths` (sütunlar sabit piksel değil sayfa genişliğinden), `drawHeader` (logo + firma solda, belge adı sağda; sağ sütun yazı genişliğine göre %30–%50, iki sütun üst üste binmez), `drawFooter` (alt kenar boşluğu geçici kaldırılır; eskiden rapor PDF'inde boş ikinci sayfa açılıyordu). A5: `renderMovementPdf`, `renderAssetPdf`; diğerleri A4 (makbuz 23.12.2026'dan beri A4). **Form bağlantısı:** `common/public-forms.controller.ts`: `GET /public/forms/:token` → 302 `/belge/:token` (web sayfası), `/:token/view` (JSON, `common/form-view.ts`; PDF ile aynı veriden kurulur, iç bilgi girmez), `/:token/pdf`. Anahtar önce hangi tabloda olduğu bulunarak çözülür; çizim hatası NOT_FOUND diye gizlenmez, kayda yazılır. `ornek-bakim-formu` şablon denemesinin örnek belgesidir. Yeni belge eklenirken boyut bu listeye yazılır; testler (`src/common/pdf-paper.test.ts`, entegrasyonda `paperOf`/`pdfPaper`) MediaBox'tan boyutu ve dikey yönü doğrular.
**Telefonda PDF önizleme:** iOS Safari/PWA `iframe` içindeki PDF'i doğal boyutunda gösterip kesiyordu. Web `components/pdf-actions.tsx` önizlemesi sayfaları `pdfjs-dist` (legacy derleme, yalnız önizleme açılınca yüklenir) ile ekran genişliğinde `canvas`'a çizer; genişlik değişince (telefon yan çevrilince) yeniden çizer. pdf.js açılamazsa eski `iframe`'e düşer. Paylaş / İndir / Yazdır ve masaüstünde "yeni sekmede aç" değişmedi.

Aşama 4'te eklenenler:
```
fault.read  fault.open  fault.claim  fault.assign  fault.manage
```
Ofis şablonu: read/open/assign/manage; teknisyen: open/claim. Teknisyen ofis listesini görmez; havuzdaki, kendine atanan ve kendi açtığı arızayı görür.

**Arıza** (`fault` tablosu): OPEN (havuz) → ASSIGNED (üstlenildi/atandı/nöbetçi) → IN_PROGRESS (QR + konumla sahada; kurallar bakımla ortak `field/site-check.ts`) → RESOLVED; veya CANCELLED. Üstlenme tek `UPDATE … WHERE status='OPEN'` ile yapılır (aynı anda iki kişi alamaz). Mesai dışı yönlendirme `isWorkingTime` + nöbet haftasıyla. Mahsur kalma tekrar uyarısı süreç içi zamanlayıcıyla her dakika taranır (`FaultService.escalate`; testte kapalı, elle çağrılır). Asansörün `run_state` alanı son kapatılan arızadan yazılır. `POST /faults`: `fault.assign` olmayan ama `fault.claim` olan kişi (teknisyen) açtığı arızaya kendisi atanır (`assign_method = CLAIM`, nöbetçiye/havuza gitmez; 19.12). Portal bildirimi (`POST /portal/faults`) `working` alanını alır: mahsurda veya `working !== true` ise `run_state = NOT_WORKING`, `working: true` ise durum değişmez.

**SMS:** `SmsProvider` arayüzü; geliştirme/testte `ConsoleSmsProvider`, canlıda `VerimorSmsProvider` (`SMS_PROVIDER=verimor`, Türkçe harfler GSM'e çevrilir, Latin dışı metin Unicode). SMS'ler işlem kaydedildikten sonra gönderilir; hata kaydı bozmaz, loglanır.

**Herkese açık form bağlantısı:** imza alınamayan bakım/arızada yöneticiye `/f/<anahtar>` gider (16 bayt rastgele, tahmin edilemez; Next.js `/f/:token` → API `/public/forms/:token`). Yalnızca tamamlanmış kaydın ücretsiz müşteri PDF'ini açar.

**Hız sınırı:** `THROTTLE_MULTIPLIER` yalnızca uçtan uca testlerde büyütülür (tek adresten çok giriş); canlıda tanımlanmaz.

Aşama 5'te eklenenler:
```
portal.read  portal.report  portal.approve  portal.manage
```
Müşteri tarafı roller (bina yöneticisi: read/report/approve; görevli ve sakin: read/report) yalnızca `/portal/*` uç noktalarını kullanır; şirket uç noktalarının izinleri bu rollerde yoktur (403). Gizlilik turu (19.12.2026): yalnız müşteri tarafı rolü olan kişide `PermissionService` portal dışı izinleri (`CUSTOMER_SIDE_PERMISSIONS` = `portal.*` − `portal.manage`) siler ve `AuthContext.customer` işaretler; `AuthGuard` bu kişiye yalnız tüm izinleri müşteri tarafı olan uçları ve `@CustomerAccess()` işaretli ortak uçları (profil `/me`, `/me/delete-account`, bildirim tercihleri/push, `/notifications`, `/mobile/devices`, portal kişi onayı) açar; diğer her uç doğrulamadan önce 403 döner (test: `test/privacy.test.ts` tüm rotaları tarar). `fault.internal_note` ofisin iç notudur; `getInternal`/`getByPublicToken` (portal ve form yolu) bu alanı döndürmez. Personel onaylarında `assertNotOwnRequest` talep sahibine 403 `SELF_APPROVAL_FORBIDDEN` döner. Kapsam: rol ataması `BUILDING` (tek bina) veya `CUSTOMER` (carinin tüm binaları); her portal isteği kişinin bina kümesiyle süzülür, kapsam dışı kayıt 404 döner. Kayıt `/public/portal/register` (asansör kodu veya davet kodu) → kullanıcı `PENDING`; onay ofis (`portal.manage`) veya kendi binasının yöneticisi (`portal.approve`, yönetici kayıtları hariç). Portal arıza bildirimi `FaultService.create`'e `source=PORTAL` ile girer.

Aşama 6'da eklenenler:
```
stock.read  stock.manage  stock.move  stock.count  stock.view_cost  stock.read_own
```
Ofis şablonu: read/move/count; teknisyen: read_own (yalnızca kendi araç deposu, `GET /stock/my`). `stock.manage`: malzeme kartı, depo ve stok ayarı. `stock.view_cost` olmayan isteğe alış fiyatı ve stok değeri alanları **hiç dönmez** (ayrı DTO).

**Stok** (`material`, `depot`, `stock_balance`, `stock_movement`, `stock_movement_line`): miktarlar `numeric(18,3)`; alış fiyatı `numeric(18,2)` + `currency`. `stock_balance(tenant_id, depot_id, material_id)` tekildir ve yalnızca hareket servisi tarafından, hareketle **aynı işlemde** güncellenir (`SELECT … FOR UPDATE` ile kilit; satır sırası malzeme kimliğine göre — kilitlenme olmasın). Hareket başlığı: tip (`IN`, `OUT`, `TRANSFER`, `COUNT`, `USAGE`, `REVERSAL`), kaynak/hedef depo, numara `SH-YYYY-NNNN` (belge sırası), gerekçe, kaynak kayıt (`ref_type` = MAINTENANCE/FAULT, `ref_id`), `reversed_by_id`. Satırlar imzalı değişim miktarı tutar; bakiye = satırların toplamı (tutarlılık testi var). Eksi stok kontrolü `tenant.settings.stock.allowNegative`; `USAGE` bu kontrolden muaftır, eksiye düşen malzeme için `stock.manage` sahiplerine bildirim yazılır.

**Saha bağlantısı:** bakım/arıza tamamlama isteğindeki `parts` öğesi `{ materialId?, name, quantity, unit? }` olur; `materialId` olanlar tamamlama işleminin içinde `USAGE` hareketine dönüşür (depo: tamamlayanın aktif araç deposu, yoksa varsayılan merkez depo). Kayıttaki `parts` JSON'u formun anlık görüntüsüdür (PDF ondan basılır). Aynı form tekrar gönderilirse (çevrimdışı kuyruk) hareket ikinci kez yazılmaz (`ref_type`+`ref_id` tekil).

Aşama 7'de eklenenler:
```
quote.read  quote.create  quote.send  quote.record_decision  quote.view_cost
contract.read  contract.manage  contract.import (19.12.2026: Liftdesk'ten toplu sözleşme üretimi)
portal.quote
```
Ofis şablonu: quote.read/create/send/record_decision, contract.read/manage/import; yetkili hepsi; teknisyen hiçbiri (yalnızca arıza formunda "teklif gerekiyor" notu + fotoğraf; fiyat görmez). Bina yöneticisi: `portal.quote` (kapsamındaki binaların gönderilmiş tekliflerini görür, onaylar/reddeder; görevli ve sakin görmez). `quote.view_cost` olmayan isteğe kalem maliyeti ve kâr alanları hiç dönmez; müşteri PDF'i ve portal yanıtı ayrı DTO'dur.

**Teklif** (`quote`, `quote_line`): numara `TKL-YYYY-NNNN` (belge sırası), `revision` (0, 1, 2…; revizyon aynı numarayla yeni satırdır, `(tenant_id, number, revision)` tekil, eski sürüm `SUPERSEDED`). Durum: `DRAFT` → `SENT` → `APPROVED` / `REJECTED` / `EXPIRED` → `CONVERTED`; `CANCELLED`. Yalnızca `DRAFT` düzenlenir. Tip: `MAINTENANCE`, `REVISION`, `REPAIR`, `INSTALLATION`, `PARTS`. Bağlar: cari (zorunlu; aday olabilir), bina ve asansörler (isteğe bağlı), kaynak arıza. Kalem: malzeme (isteğe bağlı) + ad, miktar `numeric(18,3)`, birim, birim fiyat, indirim (yüzde/tutar), KDV oranı, iç maliyet; bakım teklifinde kalem bir asansöre bağlı aylık ücrettir. Toplamlar sunucuda hesaplanır (`packages/shared` saf fonksiyonu; istemci aynı fonksiyonla önizler), kalem bazında 2 haneye yuvarlanır; tevkifat oranı `0, 2/10, 5/10, 7/10, 9/10`. Karar: `decision_source` (PORTAL/OFFICE), `decision_channel` (telefon/yazılı/e-posta/yüz yüze), karar veren, zaman, isteğe bağlı belge dosyası. Süre dolumu ve 7 gün hatırlatma süreç içi günlük taramayla (arıza tekrar uyarısı gibi; testte elle çağrılır).

**Aday cari:** `customer.status` (`PROSPECT`/`ACTIVE`). Aday cari bakım listesi, portal kaydı/davet kodu ve QR etiketine girmez; "Müşteriye dönüştür" ile `ACTIVE` olur.

**Sözleşme** (`contract`, `contract_elevator`, `contract_price`): numara `SZL-YYYY-NNNN`; durum `DRAFT`/`ACTIVE`/`EXPIRED`/`TERMINATED`; başlangıç, bitiş, `auto_renew` (varsayılan açık), kaynak (`QUOTE`/`LIFTDESK`/`MANUAL`). Asansörün aynı anda tek aktif sözleşmesi olur (kısmi tekil indeks). Fiyat geçmişi `contract_price(contract_elevator_id, valid_from date, monthly_price numeric(18,2), currency)`; üzerine yazılmaz. Bakım tamamlanınca ücret **bakımın yapıldığı tarihte** geçerli fiyattan, sözleşme yoksa geçiş dönemi için `import_data.maintenancePrice`'tan yazılır. Kendiliğinden uzama ve bitişe 30 gün kala uyarı günlük taramayla. Liftdesk'ten sözleşme üretimi tekrar çalıştırılabilir (asansör başına `source=LIFTDESK` varsa atlanır).

Uygulama ayrıntıları (Aşama 7): bitiş varsayılanı başlangıç + 1 yıl − 1 gün (bitiş günü dahil; uzamada da aynı). Fesih tarihi kapsamın son günüdür; asansörün çıkarılma tarihinden itibaren kapsam dışıdır. Kalemler taslakta tek `PATCH` ile bütün liste olarak gönderilir (veritabanı tetikleyicisi taslak dışında kalem değişikliğini reddeder). Bakım teklifinde aylık ücret = kalem matrahı ÷ miktar; kalem birimleri stok birimleri + `MONTH`, `HOUR`, `LUMP`. Seçilen asansörlerin hepsi tek binadaysa teklif o binaya bağlanır (bina yöneticisi portalda görsün diye). Aday cariye SMS gitmez. Ofis kararı gönderilmiş veya süresi dolmuş teklife işlenebilir; portal onayı yalnızca süresi geçmemiş gönderilmiş teklifte. `POST /quotes/:id/extend` süreyi uzatıp teklifi yeniden `SENT` yapar. Yenileme her sözleşmeye ayrı teklif açar; açık yenileme teklifi olan sözleşme atlanır. Toplamlar `packages/shared/src/quote.ts` (BigInt tabanlı `decimal.ts`), genel indirim kalemlere oranla paylaştırılır.

Aşama 8'de eklenenler:
```
workorder.read  workorder.manage  workorder.perform  workorder.deliver  workorder.view_cost
portal.workorder
```
Ofis: read/manage/deliver; teknisyen: perform (kapsam: yalnızca ekibinde olduğu iş emirleri; sorumluysa tamamlama/teslim servis içinde izinli); bina yöneticisi: `portal.workorder` (salt okuma + "Teslim aldım"). Maliyet alanları `workorder.view_cost` yoksa hiç dönmez.

**İş emri** (`work_order`, `work_order_member`, `work_order_step`, `work_order_customer_task`, `work_order_material`, `work_order_inspection`): numara `RVZ-YYYY-NNNN` / `MNT-YYYY-NNNN` (ayrı belge sıraları). Durum `TO_PLAN` → `PLANNED` → `IN_PROGRESS` ↔ `ON_HOLD` (sebep `CUSTOMER`/`MATERIAL`/`OTHER`) → `COMPLETED` → `DELIVERED`; `CANCELLED`. Teslimden sonra kayıt değişmez (yalnızca gerekçeli ek kayıt). Saha kayıtları (adım, foto, malzeme) istemcinin ürettiği tekil kimlikle gönderilir; tekrar gönderim ikinci kez yazılmaz.
**Stok bağlantısı:** sevk/iade, `stock_movement.ref_type = WORK_ORDER_DISPATCH / WORK_ORDER_RETURN` ve `ref_id` = sevk kaydı kimliği (her sevk ayrı kayıt; Aşama 6'daki `(ref_type, ref_id)` tekilliği korunur). Sevk merkez depodan "iş emri" sanal hedefine çıkıştır (TRANSFER değil; iş emrindeki miktar `work_order_material` satırında tutulur), iade merkez depoya giriştir. Sahada araçtan sarf kullanımı mevcut `USAGE` kuralıyla (`ref_type = WORK_ORDER_USAGE`, kayıt kimliği).
**Asansör:** `elevator.drive_type` (`HYDRAULIC` / `TRACTION_MR` / `TRACTION_MRL`, boş olabilir), `elevator.lifecycle` (`ACTIVE` / `INSTALLING`), `warranty_until`, `last_revision_at`. `INSTALLING` asansör aylık bakım listesine, sözleşmeye, portal kaydına ve borca girmez; QR'ı vardır.
**Teklif eki:** teklife EN 81-20 maddeleri (`quote_en81_item`: madde, asansör, renk BLUE/YELLOW/RED, not, isteğe bağlı kalem bağlantısı) ve müşteriye ait işler (`quote_customer_task`) eklenir; PDF'e basılır. Firma ayarları: `workorder.stepTemplates{REVISION,INSTALLATION}`, `en81Items[]`, `customerTaskTemplates[]`, `inspectionTemplates{common,HYDRAULIC,TRACTION_MR,TRACTION_MRL}`, `warrantyMonths` (24).
**Uygulama notları (Aşama 8 sunucu):** saha kayıtları ekleme-yalnız `work_order_entry` tablosunda tutulur (tür: ARRIVAL, STEP, NOTE, EXTRA_WORK, CUSTOMER_TASK, DISPATCH, RETURN, USAGE, INSPECTION, ADDENDUM; `client_id` firma içinde tekil → çevrimdışı tekrar gönderim yazılmaz). Stok hareketlerinin `ref_id`'si bu kaydın kimliğidir. Ek teklif `quote.work_order_id` ile bağlanır (tip REPAIR); onaylanınca kalemleri `work_order_material`'a eklenir ve teklif CONVERTED olur. Revizyon/montaj teklifinde `/quotes/:id/convert` yerine `/work-orders/from-quote/:quoteId` kullanılır. Ayarlar `tenant.settings.workorder` anahtarında (`GET/PUT /settings/work-orders`). Teslimden sonra veritabanı tetikleyicileri iş emri ve alt tablolardaki değişikliği reddeder (yalnızca `ack_at`, `ack_by_id`, `manager_sms_at`, `billing_status` değişebilir; kayıt tablosuna yalnızca ADDENDUM eklenir). Montajı bu ay teslim edilen asansör bir sonraki ayın bakım listesine girer. Teslim tutanağı PDF'i `/f/<anahtar>` bağlantısından da açılır; fiyat, maliyet, malzeme ve iç not içermez.

Aşama 9'da eklenenler (yıllık denetim; ayrıntılar aşağıda):
```
inspection.read  inspection.manage  inspection.record
```
**Denetim veri modeli**
- `inspection`: `tenant_id`, `elevator_id`, `number` (`DNT-YYYY-NNNN`, sunucu), `kind` (`ANNUAL`/`FOLLOW_UP`/`BASELINE`), `follows_inspection_id`, `inspected_on` (date), `body_name`, `inspector_name`, `report_no`, `label_color` (`GREEN`/`BLUE`/`YELLOW`/`RED`/`NONE`), `valid_until` (date), `fix_deadline` (date, sarı/kırmızıda), `status` (`PENDING_APPROVAL`/`APPROVED`), `source` (`OFFICE`/`TECHNICIAN`/`WORK_ORDER`/`BASELINE`), `work_order_id` (Aşama 8 bağlantısı, tekil), `accompanied_by_id`, `created_by_id`, `approved_by_id/at`, `client_id` (çevrimdışı tekilleştirme, tekil), `note` (iç), `archived_at`, `version`. Onaylıdan sonra değişiklik yalnızca düzeltme yoluyla (tetikleyici + `audit_log`).
- `inspection_file`: fotoğraf/PDF (S3), en fazla 5, `client_id` tekil.
- `inspection_defect`: `inspection_id`, `position`, `en81_item_id` (firma listesi, boş olabilir), `group_title`, `title`, `color` (`BLUE`/`YELLOW`/`RED`), `responsibility` (`OURS`/`CUSTOMER`), `status` (`OPEN`/`QUOTED`/`FIXED`/`DECLINED`), `decline_reason` (iç), `quote_id`, `note`. Alan adları `quote_en81_item` ile hizalı tutulmalı; kusurdan teklif açılırken `quote_en81_item` satırlarına kopyalanır ve `inspection_defect.quote_id` yazılır.
- `inspection_appointment`: `elevator_id`, `planned_on`, `time_window`, `body_name`, `technician_id`, `status` (`PLANNED`/`DONE`/`POSTPONED`/`CANCELLED`), `cancel_reason`, `inspection_id`.
- `inspection_reminder` (gönderim günlüğü): tekil anahtar (`elevator_id`, `valid_until`, `kind`) — `kind`: `D60`/`D30`/`D7`/`D0`/`SMS_D30`/`FIX_D15`/`FIX_OVERDUE`/`NO_RESULT`. Eşik ayarı değişse de aynı bitiş için aynı tür ikinci kez gönderilmez.
- `elevator.label_fix_deadline` (19.12.2026): en son onaylı kaydın kusur giderme son tarihi (yalnız sarı/kırmızıda dolu), aynı tetikleyiciyle güncellenen önbellek; asansör kartı ve etiket listesi buradan okur. `elevator.label_rank` (smallint, `GENERATED ALWAYS ... STORED`: kırmızı 0, sarı 1, diğer 2) etiket listesinin varsayılan sırası içindir (`label_rank`, `label_fix_deadline`, `label_valid_until`); Prisma'da `@default(dbgenerated())` ile salt okunur tanımlıdır, uygulama yazmaz.
- `elevator.label_color/label_date/label_valid_until` kalır ama **türetilmiş önbellek** olur: yalnızca onaylı en son denetim kaydından (veya düzeltmeden) güncellenir; elle güncelleme ucu kaldırılır. Etiket durumu (Geçerli/Yaklaşıyor/Süresi geçti/Yok) sorgu anında Europe/Istanbul tarihine göre hesaplanır, saklanmaz. `labelColor` şu an düz `String`; enum'a çevrilmesi önerilir.
- Firma ayarları: hatırlatma eşikleri (60/30/7), müşteri SMS eşiği (30), kusur giderme süresi renge göre ayrı: `yellowFixDays` (120) ve `redFixDays` (60) — eski `fixDeadlineDays` 19.12.2026'da migration `20261229090000_kusur_giderme_suresi` ile sarıya taşındı (eski varsayılan 60 ise 120), takip uyarısı (15), kuruluş adı listesi ve ilçe → kuruluş eşlemesi (`districtBodies`; formda binanın ilçesine göre kuruluş kendiliğinden seçilir, 19.12.2026).

**Uygulama notları (16.12.2026, sunucu tarafı, migration `20261216180000_denetim`):**
- `inspection_reminder` tekil anahtarı (`tenant_id`, `elevator_id`, `ref_date`, `kind`) `NULLS NOT DISTINCT`: `ref_date` etiket bitişi (D60/D30/D7/D0/SMS_D30), kusur son tarihi (FIX_D15/FIX_OVERDUE) veya randevu günüdür (APPT_D1 teknisyene bir gün önce, NO_RESULT). Firma düzeyi kayıtlar (`elevator_id` boş): `DIGEST` (günde tek toplu ofis bildirimi) ve `WEEKLY` (pazartesi özeti). Eşik ayarı değişirse tür adı `D<gün>` olur.
- Etiket önbelleği tetikleyiciyle güncellenir (`inspection_refresh_label`); onaylı kayıt tetikleyiciyle kilitlidir, düzeltme işlem içinde `app.inspection_correction = on` ile yapılır. Başlangıç aktarımı veritabanı işlevi `inspection_baseline()` (migration, yeni asansör kartı ve Liftdesk aktarımı aynı işlevi çağırır). Asansör düzenleme ucu etiket alanlarını yok sayar; yeni asansör kartında girilen etiket "Başlangıç kaydı" olur.
- Kapsam kuralı: `inspection.record` olup `inspection.manage` olmayan kullanıcı kapsamlıdır (bakım teknisyeni ∪ randevuya atandığı asansörler). Teknisyen kaydı ve iş emrinden gelen kayıt, girenin `inspection.manage` yetkisi yoksa onay bekler.
- Kusur, kusurdan açılan taslak teklife bağlanır (`quote_id`); teklif **gönderilince** "Teklif verildi", teklifin iş emri teslim edilince "Giderildi" olur; teklif revize edilirse bağ yeni revizyona geçer. Portal yetkisi: `portal.inspection` (yalnızca bina yöneticisi şablonunda).
- Denetim ayarlarını `settings.manage` veya `inspection.manage` değiştirir.

**İzinler** (`packages/shared/src/permissions.ts`): `inspection.read`, `inspection.manage`, `inspection.record`. Kapsam: `inspection.record` ve teknisyenin `inspection.read`'i → bakım teknisyeni olduğu asansörler ∪ atandığı randevular. Kusurdan teklif ucu hem `inspection.manage` hem teklif oluşturma iznini ister. Portal DTO'su ayrı: `note`, `decline_reason`, `PENDING_APPROVAL` kayıtlar, `accompanied_by` portal yanıtına girmez. Yetki testleri zorunlu: teknisyen başka asansöre kayıt giremez; sakin kusur listesini alamaz; görevli/sakin rapor dosyası bağlantısını alamaz.

**Taramalar** (mevcut desen: `contract.service.ts` saatlik `setInterval` + açılışta 30 sn gecikme; ileride kuyruğa taşınabilir):
- Günlük etiket taraması (Istanbul saatiyle sabah, ör. 08:00 sonrası ilk çalışma): aktif + arşivde olmayan + `lifecycle = ACTIVE` asansörler; eşik bildirimleri ve müşteri SMS'i `inspection_reminder` tekil anahtarıyla idempotent. Aynı gün birden çok asansör için ofise tek toplu bildirim.
- Haftalık özet: süresi geçmiş ve randevusuz asansörler (pazartesi).
- Takip taraması: `fix_deadline` −15 gün ve geçen gün.
- Randevu taraması: bir gün önce teknisyene hatırlatma; `planned_on` + 1 gün geçip `DONE` olmayan randevu için ofise "sonuç girilmedi".
- Başlangıç aktarımı: tek seferlik migration/komut; `kind = BASELINE`, tekil anahtar (`elevator_id`, `kind = BASELINE`).

**Çeviri ve arayüz:** metinler tr/en çeviri dosyasından (16.12.2026 kararıyla Arapça kaldırılıyor). Etiket renkleri tasarım sistemindeki TSE etiket token'larından; `label-badge.tsx` içindeki sabit hex değerler token'a taşınmalı. Renk yalnızca renkle anlatılmaz, adı da yazılır (renk körlüğü). Teknisyen ekranında büyük renk düğmeleri ve doğrudan kamera açılışı; tarih varsayılanı bugün.

**Bağımlılıklar ve riskler:**
- Yasal süreler (sarı etiket kusur giderme süresi, kırmızıda kullanım yasağı ayrıntıları) ayar olarak tutuluyor; sahip yerel kuruluş uygulamasıyla teyit etmeli.
- Bina yöneticisi SMS'i Verimor üzerinden; maliyet asansör sayısıyla artar (yılda asansör başı 1 SMS + isteğe bağlı randevu SMS'i).
- Aşama 8'in `work_order_inspection.nb_*` alanlarıyla çift kayıt riski: tek kaynak `inspection` olmalı, iş emri ona bağlanmalı (`work_order_id` tekil).

Aşama 1'de kapsam (b) yalnızca `TENANT` olarak uygulanır; `ASSIGNED` (teknisyen yalnızca kendi asansörleri) bakım/mobil aşamasında, `CUSTOMER`/`BUILDING` müşteri portalı aşamasında devreye girer.

Sonraki aşamalarda eklenecek örnekler (adlar modül tasarımında kesinleşir):
```
maintenance.perform  maintenance.skip_qr  maintenance.close_unsigned
fault.open  fault.claim  fault.assign
quote.create  quote.approve  price.view_cost
account.read  payment.collect
```

**b) Kapsam — hangi kayıtlarda?** Rol ataması bir kapsamla yapılır:

| Kapsam | Anlamı | Örnek |
|---|---|---|
| `TENANT` | Firmadaki tüm kayıtlar | Yetkili, ofis personeli |
| `ASSIGNED` | Yalnızca kendisine atanmış asansörler/işler | İleride kısıtlı teknisyen |
| `CUSTOMER` | Bir carinin tüm binaları | Site/fabrika yöneticisi |
| `BUILDING` | Tek bir bina | Bina yöneticisi, görevli, sakin |

```
role_assignment(user_id, role_id, scope_type, scope_id)
```

Bir kişi birden fazla atamaya sahip olabilir (ör. iki apartmanın yöneticisi). Liste sorguları kapsamı otomatik filtre olarak uygular; tekil kayıt isteklerinde kapsam dışıysa **404** döner (kaydın varlığı bile sızmaz).

Hazır rol şablonları (seed): Yetkili, Ofis Personeli, Teknisyen, Bina Yöneticisi, Görevli, Sakin. Şablonlar kopyalanıp değiştirilebilir; kişi bazında izin ekleme/çıkarma desteklenir.

Web ve mobil yetkisi: izin anahtarlarına ek olarak rol üzerinde `web_access`, `mobile_access` bayrakları.

Not: Müşteri tarafı kapsamlar (`CUSTOMER`, `BUILDING`) binalar eklendiğinde (Aşama 1) atanabilir hale gelir; Aşama 0'da sunucu bunları `SCOPE_NOT_AVAILABLE` ile reddeder.

## 7. Veri Modeli (Aşama 0 çekirdeği)

```
tenant(id, ad, alt_alan_adi, durum, olusturma)
tenant_ayar(tenant_id, anahtar, deger jsonb)
kullanici(id, tenant_id, ad, soyad, eposta, telefon, sifre_hash, dil, durum[aktif|onay_bekliyor|pasif],
          kvkk_onay_tarihi, son_giris, arsiv_tarihi)
rol(id, tenant_id, ad, aciklama, taraf[sirket|musteri], web_erisimi, mobil_erisimi, sistem_rolu)
rol_izin(rol_id, izin_anahtari)
kullanici_izin_istisna(kullanici_id, izin_anahtari, tur[ekle|cikar])
rol_atamasi(id, tenant_id, kullanici_id, rol_id, kapsam_tipi, kapsam_id)
oturum(id, kullanici_id, yenileme_hash, cihaz, ip, son_kullanim, iptal_tarihi)
davet_kodu(id, tenant_id, kapsam_tipi, kapsam_id, kod, rol_id, gecerlilik, max_kullanim)
belge_sirasi(tenant_id, belge_tipi, yil, son_no)
audit_log(id, tenant_id, kullanici_id, islem, varlik_tipi, varlik_id, once jsonb, sonra jsonb, ip, zaman)
dosya(id, tenant_id, depolama_anahtari, ad, mime, boyut, yukleyen, zaman)
bildirim(id, tenant_id, kullanici_id, tur, baslik, govde, veri jsonb, okundu, zaman)
```

Ortak kurallar: kimlikler UUIDv7; tüm tablolarda `olusturma`, `guncelleme`; silme yok, `arsiv_tarihi`; para `numeric(18,2)` + `para_birimi`; zaman `timestamptz`.

Sonraki aşamalarda eklenecek ana tablolar (bilgi için): `cari`, `bina`, `asansor`, `sozlesme`, `bakim`, `ariza`, `nobet`, `malzeme`, `depo`, `stok_hareket`, `teklif`, `teklif_kalem`, `is_emri`, `denetim`, `cari_hareket`, `tahsilat`, `personel_izin`, `zimmet`.

Kod içi adlandırma: tablo ve alan adları İngilizce yazılacak (`customer`, `building`, `elevator`), çünkü dışarıdan gelecek yazılımcı ve kullanılacak kütüphaneler için standart budur. Yukarıdaki Türkçe adlar okunabilirlik içindir. Arayüzdeki her şey Türkçe/İngilizce olacaktır.

## 8. API Kuralları

- Yol: `/api/v1/<kaynak>`; JSON; OpenAPI dokümanı `/api/docs` (yalnızca geliştirme/yetkili) — mobil istemci ihtiyacı doğduğunda eklenecek; Aşama 0'da yok.
- Liste uç noktaları: sayfalama (imleç tabanlı), sıralama, arama, filtre parametreleri standart.
- Hata biçimi: `{ code, messageKey, fields?, meta? }` — `messageKey` (ör. `errors.phone_taken`) istemcide kullanıcının dilinde gösterilir.
- Kısmi güncelleme (PATCH): gönderilmeyen alan değişmez; varsayılan değerler yalnızca oluşturmada uygulanır.
- Eşzamanlı düzenleme: kayıtlarda `version` alanı; eski sürümle güncelleme 409 döner ("bu kayıt siz düzenlerken değişti").
- Saha ekranlarından gelen form gönderimlerinde `istemci_id` (idempotency) — çekim kesilip tekrar gönderilen form iki kez kaydedilmez.

## 9. Çoklu Dil

- Diller: `tr` (varsayılan), `en`. Kullanıcının dili profilinde saklanır. (16.12.2026: Arapça ve sağdan sola düzen kaldırıldı; daha önce `ar` seçmiş kullanıcılar `tr`'ye döner.)
- Yön bağımsız CSS (`ms-/me-/ps-/pe-`) yazım alışkanlığı olarak korunur, ama sağdan sola testi yapılmaz.
- Tarih, sayı, para biçimi dile göre (`Intl`); saat dilimi firma ayarından.
- Kullanıcının girdiği veriler (müşteri adı, not) çevrilmez; sabit listeler (asansör tipi, durumlar, revizyon maddeleri) çeviri anahtarlıdır.
- Eksik çeviri CI'da hata verir.

## 10. Tasarım Sistemi

- Token'lar: ana renk `#3E6CBD` ve tonları, nötr renkler `#231F20` tabanlı, durum renkleri (başarı/uyarı/hata), TSE etiket renkleri (yeşil/mavi/sarı/kırmızı).
- Yazı tipi: Türkçe karakter desteği olan tek aile.
- Bileşenler: düğme, form alanları, tarih seçici, tablo (sıralama/filtre/sayfalama/Excel), modal, sekme, rozet, boş durum, bildirim kutusu, adım göstergesi, imza alanı, QR okuyucu.
- Düzenler: personel paneli (yan menü + üst bar), saha (alt sekme çubuklu, tek el), portal (sade üst menü).
- Açık tema ile başlanır; koyu tema token yapısıyla sonradan eklenebilir.

## 11. Güvenlik ve KVKK

- HTTPS zorunlu, güvenli başlıklar, CORS yalnızca kendi alan adları.
- Dosya yükleme: tür/boyut kontrolü, kişisel dosyalar kısa süreli imzalı bağlantıyla verilir.
- KVKK: kayıtta aydınlatma metni + açık rıza (sürümü ve tarihiyle saklanır), veri sahibi talebiyle anonimleştirme, erişim/işlem logları.
- Gizli bilgiler yalnızca ortam değişkenlerinde; repoda `.env.example`.
- **İçerik güvenlik politikası (CSP, 23.12.2026, güvenlik incelemesi madde 11):** web sayfalarında doğrudan uygulanır (yalnız raporla kipi değil).
  - `apps/web/src/proxy.ts` (Next.js 16 "proxy", eski adıyla middleware) her sayfa isteğinde yeni bir nonce üretir; politika `apps/web/src/lib/csp.ts` `buildCsp()`. Next.js nonce'u istek başlığındaki politikadan okuyup kendi betiklerine ekler; kök düzendeki satır içi betikler (tema, zod ayarı) `x-nonce` başlığından alır. Bu yüzden bütün sayfalar dinamik çizilir (zaten öyleydi; yalnız `manifest.webmanifest` durağan).
  - Kurallar: `script-src 'self' 'nonce-…' 'strict-dynamic'` (+ harita anahtarı varsa Google'ın önerdiği `'unsafe-eval'` ve harita adresleri; geliştirmede `'unsafe-eval'`), `script-src-attr 'none'` (onclick/onerror gibi öznitelikler çalışmaz), `style-src 'self' 'unsafe-inline'` (React `style` öznitelikleri), `img-src 'self' data: blob:` (+ Google harita görselleri), `worker-src 'self' blob:` (pdf.js işçisi, Haritalar), `frame-src 'self' blob:` (PDF önizleme/yazdırma çerçevesi), `object-src 'self' blob:`, `connect-src 'self' data: blob:` (imza/fotoğraf yüklemeden önce `fetch(dataUrl)`; + Google), `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'self'`. `upgrade-insecure-requests` yok (HSTS zaten var; yerel http testlerini bozar).
  - Zod 4 şema kurulurken `Function("")` ile eval denemesi yapar; yakalanan deneme bile ihlal raporu üretir. Kök düzendeki nonce'lu betik `globalThis.__zod_globalConfig.jitless = true` yapar (her betikten önce).
  - Kapsam dışı: `/api/*` ve `/f/*` (Caddy doğrudan API'ye verir; API'de helmet varsayılan politikası: `default-src 'self'; object-src 'none'; script-src 'self'; frame-ancestors 'self' …`), `/sw.js` (next.config: `default-src 'self'; script-src 'self'`), `/_next/static`, kök dizindeki simgeler. Caddy CSP yazmaz (çakışma yok).
  - Test: `apps/web/e2e/csp.spec.ts` — başlık ve her istekte farklı nonce; sızdırılmış `onerror` çalışmaz; ana sayfa, dağıtım panosu (anahtarlı derlemede Google betiği yüklenir), bina kartı, telefonda PDF görüntüleyici (pdf.js) ve profil fotoğrafı kırpmada `securitypolicyviolation` olayı ve konsolda CSP uyarısı yok.
- **Veritabanı rolleri (23.12.2026, güvenlik incelemesi madde 12):** çalışan API yalnız `APP_DATABASE_URL` (`artlift_app`: süper kullanıcı değil, `NOBYPASSRLS`, tablo sahibi değil, RLS'e tabi) ile bağlanır. Tablo sahibi `artlift` rolünün şifresi (`POSTGRES_PASSWORD`) üretimde yalnız tek seferlik `migrate` kapsayıcısında (`deploy/docker-compose.yml`, profil `araclar`; `docker compose run --rm migrate …`) bulunur: migration + seed `deploy.sh`'de, yedekten dönüşteki migration `geri-yukle.sh`'de (eski compose dosyasında `migrate` yoksa `api` ile). Yedek alma/geri yükleme ve sunucu betikleri veritabanına sunucu üzerinden `docker compose exec postgres psql -U artlift` (kapsayıcı içi yerel bağlantı) ile girer; API'ye ana şifre gerekmez. "Sorunları tara" ve yedek listesi uygulama rolüyle çalışır (değişmedi).
  - Açılış denetimi: `apps/api/src/db/db-role.ts` + `PrismaService.onModuleInit` bağlantı rolünü sorar (`rolsuper`, `rolbypassrls`, `public` şemasında tablo sahipliği/üyeliği). Üretimde sorun varsa API açılmaz (yayın sağlık kontrolü başarısız olur ve önceki sürüme dönülür); geliştirmede uyarı yazar.
  - Yayın geçişi (`deploy.sh`, kilitlenmesiz): postgres ayağa kalkınca `artlift_app` hazırlanır (yoksa oluşturulur ve temel yetkiler verilir; `NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION`, şifresi `.env`'deki `APP_DB_PASSWORD`, `GRANT CONNECT`) ve API'nin kullanacağı adresle (TCP + şifre) **yeni bağlantı denenir**. Deneme başarısızsa yayın, hiçbir kapsayıcı değişmeden durur; önceki `docker-compose.yml`/`Caddyfile` (`*.onceki`) geri konur, canlı sürüm aynen çalışmaya devam eder. Sonraki adımlar (yayın öncesi yedek, migration, başlatma, sağlık kontrolü, başarısızlıkta önceki imaj + yedeğe dönüş) değişmedi.
  - Test: `apps/api/test/guvenlik-2.test.ts` (uygulama rolü süper kullanıcı/BYPASSRLS/tablo sahibi değil; firma bağlamı olmadan firma satırı göremez; sahip rolü "sorunlu" sayılır).

## 12. Ortamlar, Yedekleme, Yayına Alma

- **Geliştirme:** `docker compose -f infra/docker-compose.yml up -d` ile PostgreSQL (uygulama rolü ve test veritabanı otomatik kurulur). Redis, MinIO ve Mailpit ihtiyaç duyulan aşamada eklenecek. Kurulum: README.
- **CI:** her push'ta lint, typecheck, test, build.
- **Test sunucusu (Aralık 2026'dan beri, `https://panel.artlift.com.tr`):** Turhost bulut sunucu (Ubuntu, 92.119.79.183, SSH 23422). Aşama 15'te canlıya dönüşür.
  - Dosyalar `deploy/`: tek Docker imajı (API ve web), `docker-compose.yml` (PostgreSQL, API, web, Caddy), `Caddyfile` (otomatik HTTPS; `/api/*` ve `/f/*` doğrudan API'ye, gerisi web'e), `server-setup.sh` (Docker, güvenlik duvarı, fail2ban, takas alanı; tekrar çalıştırmak güvenli), `deploy.sh`, `server.conf`; yedek ve sunucu betikleri Aşama 15'te `deploy/yedek/`, `deploy/sunucu/`, `deploy/systemd/`, `deploy/bakim/` altına taşındı (bkz. Aşama 15 bölümü) (gizli olmayan sunucu bilgileri).
  - Yayın: `.github/workflows/yayinla.yml`, main'e her birleştirmede ve elle. GitHub çalıştırıcısı sunucuya root şifresiyle bağlanır (gizli ayar `SERVER_ROOT_PASSWORD`), sürümü `git archive` ile gönderir; derleme sunucuda yapılır, ardından migration + seed + yeniden başlatma + sağlık kontrolü.
  - Gizli değerler: veritabanı şifreleri, JWT ve şifreleme anahtarı sunucuda bir kez üretilir (`/opt/artlift/.env.secrets`) ve sunucudan çıkmaz. Verimor şifresi, ilk yetkili telefonu ve şifresi, harita anahtarı GitHub gizli ayarlarından her yayında `/opt/artlift/.env.runtime` dosyasına yazılır. `VERIMOR_PASSWORD` boşsa SMS gönderilmez (console).
  - Yedek: Aşama 15'ten itibaren her gece 02:30 tam ve şifreli yedek (veritabanı + dosyalar + anahtarlar), doğrulamalı, 14 gün; her yayından ve her geri dönüşten önce ayrıca yedek. Ayrıntı: "Aşama 15 — Canlıya geçiş".
  - Aşama 15: anahtarlı yayın kullanıcısına geçiş ve şifreli girişin kapatılması (kilitlenmesiz, adım adım); bkz. "Aşama 15 — Canlıya geçiş" 15.5–15.6.
- **Üretim:** aynı sunucu. Aşama 15'te: sunucu dışı yedek kopyası, aylık geri yükleme denemesi, uptime izleme, anahtarlı SSH, test verisinin temizlenmesi.

## 13. Aşama 0 Teslimatları ve Kabul Kriterleri

**Teslimatlar**
1. Monorepo iskeleti, docker compose, CI.
2. Çekirdek veritabanı şeması (§7) + RLS + seed (Artlift tenant'ı, Yetkili kullanıcı, 6 rol şablonu).
3. Kimlik doğrulama: telefon + şifre ile giriş, çıkış, oturum yenileme, SMS kodlu şifre sıfırlama (sahte SMS sağlayıcıyla; gerçek sağlayıcı seçilince bağlanır), isteğe bağlı iki adımlı doğrulama, oturum yönetimi.
4. Yetki altyapısı: izin anahtarları, kapsam filtresi, `@Izin()` dekoratörü, audit log.
5. Web: giriş ekranı, panel iskeleti (yan menü, üst bar, bildirim zili, profil), dil değiştirme TR/EN/AR (RTL), tasarım sistemi temel bileşenleri.
6. Ekranlar: Kullanıcılar (liste, ekle, düzenle, pasife al, oturumlarını kapat), Roller (liste, kopyala, izin matrisi düzenle), Firma ayarları (logo, renk, temel bilgiler), Profilim.
7. Dokümantasyon: kurulum rehberi (README), ADR'ler.

**Kabul kriterleri**
- Yetkili kullanıcı giriş yapar, yeni bir personel ekler, ona "Teknisyen" rolü verir; personel giriş yapınca yalnızca izin verilen menüleri görür.
- İzni olmayan bir uç noktaya doğrudan istek 403 döner; kapsam dışı kayda istek 404 döner (testle kanıtlı).
- Farklı tenant'a ait veri, RLS sayesinde ham SQL ile bile görünmez (testle kanıtlı).
- Dil Arapça'ya alınınca tüm panel sağdan sola düzgün görünür; TR/EN/AR'da eksik çeviri yok.
- Panel telefon genişliğinde (375px) kullanılabilir.
- Bir kullanıcının rolü değiştirildiğinde audit log'da kim/ne zaman/önce/sonra görünür.
- CI yeşil; testler gerçek PostgreSQL üzerinde çalışır.

## 14. Kararlar (06.12.2026)

1. Giriş: yalnızca telefon + şifre.
2. İki adımlı doğrulama: isteğe bağlı.
3. Çalışma düzeni: her aşama ayrı dalda geliştirilir, pull request ile proje sahibinin onayına sunulur.

## 15. Bekleyen

- Aşama 0'da bilerek ertelenenler: OpenAPI dokümanı, e-posta ile şifre sıfırlama, SMS ile ikinci adım doğrulama, kişinin kendi telefonunu SMS ile değiştirmesi (üçü de SMS/e-posta sağlayıcısına bağlı), Redis/MinIO/Mailpit (henüz kullanan modül yok).

- SMS sağlayıcı seçimi (şifre sıfırlama SMS'e bağlı olduğu için canlıya geçişten ve Liftdesk paralel kullanımından önce gerekli).

## Aşama 10'da eklenenler (16.12.2026) — cari, tahsilat, online ödeme, BAYT

Kararlar: `docs/01-gereksinimler.md` "Aşama 10 kararları". Aşağıdaki adlar öneridir; uygulamada mevcut desenlere (stok bakiyesi, belge sırası, çevrimdışı clientId) uyulur.

**Veri modeli (öneri; adlar mimaride kesinleşir)**
- `account_entry` (cari hareket): `tenant_id`, `number` (`CH-YYYY-NNNN`), `customer_id`, `building_id?`, `elevator_id?`, `entry_date` (date), `due_date` (date), `kind` (`OPENING`, `MAINTENANCE`, `REPAIR`, `WORK_ORDER`, `WORK_ORDER_PARTIAL`, `MANUAL_DEBIT`, `MANUAL_CREDIT`, `PAYMENT`, `REVERSAL`), `direction` (`DEBIT`/`CREDIT`), `net_amount`, `vat_amount`, `withholding_amount`, `total_amount` (hepsi `numeric(18,2)`), `currency` (TRY), `vat_rate`, `withholding_tenths`, `description`, `ref_type` + `ref_id` (**tekil**: bir bakım/teklif/iş emri kısmı için tek satır; çevrimdışı tekrar ve tarama tekrarı güvenli), `invoice_status` (`TO_INVOICE`/`EXPORTED`/`INVOICED`/`NOT_INVOICED`), `invoice_no`, `export_batch_id`, `reversed_by_id`, `reason`, `created_by_id`, `created_at`. Değiştirme/silme veritabanı tetikleyicisiyle reddedilir (yalnızca `invoice_status`, `invoice_no`, `export_batch_id`, `reversed_by_id` güncellenebilir). Bakiye sorguyla hesaplanır; gerekirse önbellek tablosu aynı işlemde güncellenir (stok bakiyesi deseni).
- `payment` (tahsilat): `number` (`MKB-YYYY-NNNN`, sunucu, sırada boşluk olmaz), `customer_id`, `paid_on`, `amount`, `currency`, `method` (`CASH`/`TRANSFER`/`CARD`/`CHEQUE`/`ONLINE`), `cash_account_id`, `payer_name`, `collected_by_id`, `source` (`OFFICE`/`FIELD`/`PORTAL`), `client_id` (firma içinde tekil; çevrimdışı), `maintenance_id?`/`fault_id?` (sahadan girildiyse), `file_ids` (dekont), `note`, `reversed_at`, `reverse_reason`. Her tahsilat aynı işlemde bir `account_entry` (CREDIT) ve bir `cash_movement` yazar.
- `payment_allocation`: `payment_id`, `account_entry_id`, `amount` (eşleştirme; varsayılan en eski açık borç).
- `cash_account`: `type` (`CASH`/`BANK`/`STAFF`/`ONLINE`), `name`, `iban?`, `user_id?` (STAFF için tekil aktif), `accounting_code`, `archived_at`.
- `cash_movement`: `cash_account_id`, `amount` (imzalı), `kind` (`PAYMENT`, `TRANSFER_OUT`, `TRANSFER_IN`, `HANDOVER`, `REVERSAL`), `ref_type/ref_id`, `transfer_group_id`. Değiştirilemez; personel kasasındaki tahsilatın teslim yaşı buradan hesaplanır.
- `cheque`: `payment_id`, `bank`, `cheque_no`, `due_on`, `drawer`, `status` (`IN_PORTFOLIO`/`DEPOSITED`/`COLLECTED`/`BOUNCED`), durum geçmişi `audit_log`'a.
- `online_payment` (ödeme girişimi): `customer_id`, `user_id` (portal), `amount`, `provider` (`IYZICO`), `provider_token`, `conversation_id` (tekil), `status` (`PENDING`/`SUCCEEDED`/`FAILED`/`EXPIRED`), `payment_id?`, `raw_result` (kart verisi içermez), `mode` (`SANDBOX`/`LIVE`). Sonuç yalnızca sunucudan sağlayıcıya yapılan doğrulama sorgusuyla kabul edilir; geri dönüş (callback) tekrarına karşı `conversation_id` tekil.
- `opening_import` (Açılış Fişi yüklemesi): `number` (`ACL-YYYY-NNNN`), dosya (S3), sütun eşlemesi (JSON; firma ayarında son eşleme hatırlanır), açılış tarihi, satır sonuçları (eşleşti/elle eşleşti/eşleşmedi/atlandı/zaten var), oluşturan. Açılış Fişi `account_entry.kind = OPENING`, `ref_type = CUSTOMER_OPENING`, `ref_id = customer_id` (tekil: cari başına bir etkin fiş; ters kaydedilince yenisi yazılabilir). Önizleme sunucuda hesaplanır, onay aynı önizleme kimliğiyle tek işlemde yazılır. Excel okuma sunucuda (xlsx ve csv), tutar biçimleri "1.234,56" / "1234.56" / "-" / "(1.234,56)" ve ayrı "Borç"/"Alacak" sütunları desteklenir; float kullanılmaz.
- `export_batch` (BAYT aktarımı): `number` (`AKT-YYYY-NNNN`), dönem, oluşturan, dosya (S3), `format_version`, satır sayısı, `reverted_at/reason`. **Biçim yer tutucusu:** sayfa 1 "Faturalar" (cari kodu, unvan, vergi no/dairesi, e-fatura işareti, fatura tarihi, hizmet/malzeme kodu, açıklama, miktar, birim fiyat, KDV oranı, tevkifat, toplam, kaynak no); sayfa 2 "Tahsilatlar" (makbuz no, tarih, cari kodu, tür, hesap muhasebe kodu, tutar); sayfa 3 "Cariler" (yeni/değişen kartlar). Gerçek sütunlar BAYT dokümanı/örnek içe aktarım dosyası gelince `format_version` ile kesinleşir; sağlayıcı arayüzü (`AccountingExporter`) Excel ve ileride API için ortak.
- Mevcut tablolara eklemeler: `customer.default_withholding_tenths` (0), `customer.payment_term_days` (0), `customer.opening_date?`; `maintenance` için borç bağlantısı `ref_type=MAINTENANCE`; `work_order.billing_status` (`NONE`/`PENDING`) → `NONE`/`PARTIAL`/`PENDING`/`DONE`; tamirat/yedek parça teklifine "iş yapıldı" zamanı (`quote.work_done_at`) — Quote'ta şu an borç durumu alanı yok.
- Firma ayarları (`tenant.settings.account`): hizmet muhasebe kodları, personel teslim günü (3), çek vade hatırlatma günü (3), hatırlatma SMS aralığı (7), otomatik hatırlatma (kapalı), online ödeme açık/kapalı + mod; **iyzico API anahtarı ve gizli anahtarı repoya/ayar JSON'una düz yazılmaz** — sunucu ortam değişkeni veya şifreli alan; ekranda yalnızca son 4 hane.

**Kurallar ve riskler**
- Borç yazımı kaynağın tamamlandığı işlemle **aynı işlemde** veya idempotent bir arka plan işiyle yapılmalı; bakım tamamlama hiçbir zaman cari yüzünden reddedilmez (saha formu reddedilmez kuralı).
- Bakım ücreti şu an `maintenance.read` ile dönüyor ve "iç bilgi" etiketi taşıyor; artık müşteriye borç olarak gidecek. Teknisyene dönmemesi korunmalı; ekstre/portal DTO'su ayrı olmalı.
- Fiyat/KDV/tevkifat hesabı `packages/shared` içindeki teklif hesabıyla aynı fonksiyonu kullanmalı (KDV dahil fiyattan içinden ayırma eklenmeli).
- Online ödeme: yalnızca sağlayıcının barındırdığı ödeme sayfası/formu; kart numarası sunucuya hiç gelmez (PCI kapsamını dar tutmak için). Geri dönüş adresi tahmin edilemez anahtar + sunucu tarafı doğrulama. Deneme ve canlı anahtarlar ayrı ortam değişkenleri; `.env.example` güncellenir.
- Belge sıraları: `CH`, `MKB`, `AKT` ayrı sıralar (mevcut `document_sequence`). Çevrimdışı tahsilatta numara sunucuda, kayıt geldiğinde verilir; telefon numara üretmez.
- Yetki testleri zorunlu: teknisyen borç satırlarını/ekstreyi alamaz; teknisyen başka personelin kasasını göremez; çok binalı caride bina (blok) yöneticisi carinin bakiyesini/ekstresini/sözleşmesini alır (23.12.2026), başka carininkini alamaz; sakin bina ayarı kapalıyken bakiye/ekstre alamaz (çok binalı caride ayar açıksa tüm carinin ekstresini alır), hiçbir zaman ödeme yapamaz; görevli hiçbir durumda bakiye/ekstre alamaz; `payment.settings` olmayan anahtarı göremez.
- Mutabakat riski: iki defter (sistem + BAYT) ayrışabilir. "BAYT'a aktarılmamışlar" listesi ve aktarılmış satırın ters kaydında uyarı bu riski azaltır; tam çözüm BAYT API'siyle.

**Bağımlılıklar**
- BAYT: örnek içe aktarım dosyası veya API dokümanı (dosya biçimi buna bağlı). Gelmezse aşama yer tutucu biçimle teslim edilir, biçim sonradan değişir.
- iyzico (veya başka lisanslı kuruluş) üye işyeri hesabı ve canlı anahtarlar; deneme anahtarları iyzico deneme panelinden ekip tarafından alınabilir.
- Verimor SMS (mevcut): makbuz ve hatırlatma SMS'leri maliyeti tahsilat sayısıyla artar.
- Liftdesk cari/tahsilat ekran görüntüleri.

**Uygulama notları (16.12.2026, sunucu; migration `20261216200000_cari_tahsilat`)**
- `payment_allocation` yerine **`account_allocation`** (alacak satırı ↔ borç satırı, `released_at`): tahsilatın yanında Açılış Fişi alacağı, elle alacak ve ters kayıt da borç kapatabildiği için eşleştirme cari hareketleri arasında tutulur. Ters kayıtta eşleştirmeler serbest bırakılır (silinmez), kalan alacak en eski borca yeniden dağıtılır.
- `cash_movement.kind`: `PAYMENT`, `TRANSFER_OUT/IN`, `HANDOVER_OUT/IN`, `REVERSAL`. Merkez kasa ve personel kasası eksiye düşmez (virmanda denetlenir).
- `customer.deactivated_at` ("pasife al"; bakiyesi olan cari arşivlenmez) ve `customer.accounting_exported_at` (BAYT "Cariler" sayfası için yeni/değişen kart takibi) eklendi. `building.residents_see_balance` sakin ekstre ayarıdır (19.12.2026'dan beri varsayılan açık; `20261228153000_sakin_gorunurluk` migration'ı mevcut binaları da açtı).
- Firma ayarı anahtarları: `account` (cari ayarları + `startDate`: bu tarihten önce tamamlanan işler kendiliğinden borç yazılmaz; migration mevcut firmalara kurulum günü yazar), `onlinePayment` (açık/kapalı + mod), `openingMapping` (son Açılış Fişi sütun eşlemesi). Anahtarlar yalnızca ortam değişkeninde (`PAYMENT_PROVIDER`, `IYZICO_*`, `PUBLIC_API_ORIGIN`).
- Kırmızı etiket bekletmesi (19.12.2026, migration `20261229120000_kirmizi_etiket_borc`): `maintenance.red_label_decision` (`CHARGE`/`WAIVE`, boş = karar yok), `red_label_decided_by_id`, `red_label_decided_at`. `chargeMaintenanceTx` bakımın tamamlandığı güne (Europe/Istanbul) kadarki en son onaylı denetim kaydı kırmızıysa ve karar yoksa `RED_LABEL` ile atlar, ofise (`account.manage`) bakım başına bir kez `account.red_label_hold` bildirimi gider (`account_reminder` kind `RED_LABEL_HOLD`, ref = bakım). `WAIVE` kararlı bakım hiç borç yazmaz. Uçlar: `GET /account/red-label-holds` (`account.read`), `POST /account/maintenance/:id/red-label` `{ decision, note }` (`account.manage`; karar bir kez verilir, `audit_log` `account.red_label_decision`). Ücreti eksik ve kırmızı olan bakım önce ücreti eksik listesinde görünür; ücret girilince bekletmeye düşer.
- Borç yazımı kaynağın işleminden **hemen sonra** ayrı işlemde yapılır (bakım/arıza/teslim asla cari yüzünden reddedilmez); kaçan olursa saatlik/günlük tarama (`AccountService.scan`) idempotent olarak yazar. Tekillik: cari satırı kilidi + `account_entry_ref_active` kısmi tekil indeksi.
- Portal erişimi rol izni + atama kapsamıyla hesaplanır: `portal.account` olan rolün cari ataması → o cari; bina ataması → binanın carisi (23.12.2026'dan beri çok binalı caride de yönetici); sakin (`resident`; şablonunda 19.12.2026'dan beri `portal.account` var) → bina ayarı açıksa (çok binalı caride de, tüm cari) yöneticiyle aynı müşteri DTO'su (bakiye, hareketler, makbuzlar, ekstre PDF), ama `pay` her zaman kapalı (rolde `portal.pay` olsa bile). Görevli (`building_staff`) rolde `portal.account` olsa bile hiçbir cariye ekstre erişimi almaz. Kapsam dışı cari 404. Makbuz uygulama bildirimi `portal.pay` iznine bağlıdır (sakine gitmez). Portal arıza/bakım: sakin binasındaki tüm arızaların açıklamasını ve tüm bakım/arıza formlarını görür; formda kişi adları kısaltılır (`shortNames`); `reporterName`/`reporterPhone` hiçbir portal yanıtında yoktur.
- Online ödeme geri dönüşü: `POST /api/v1/public/payments/callback/:anahtar` (oturumsuz, CSRF muaf). Sonuç sunucudan sağlayıcıya sorulur; konuşma kimliği, belirteç ve tutar eşleşmezse tahsilat yazılmaz; `status = PENDING` koşullu güncelleme tek tahsilatı garanti eder. Testler sahte sağlayıcıyla (`PAYMENT_PROVIDER=fake`) çalışır.
- BAYT dosyası yer tutucu biçim `artlift-xlsx-0` (3 sayfa). Makbuz SMS bağlantısı mevcut `/f/:token` adresini kullanır.

## Aşama 11'de eklenenler (16.12.2026) — bildirim kanalları

Kararlar: `docs/01-gereksinimler.md` "Aşama 11 kararları". Adlar öneridir; uygulamada mevcut desenlere uyulur.

#### C.1 Veri modeli (öneri; adlar mimaride kesinleşir)

- **`message`** (gönderim kuyruğu + kaydı, tek tablo): `tenant_id`, `channel` (`PUSH`/`SMS`/`EMAIL`/`WHATSAPP`), `kind` (mevcut `SmsKind` + yeni e-posta olayları), `urgent` (bool), `recipient_user_id?`, `customer_id?`, `building_id?`, `to` (telefon/e-posta/abonelik kimliği), `locale`, `subject?`, `body` (oluşturulmuş metin), `attachment_file_ids`, `ref_type` + `ref_id`, `dedupe_key` (firma içinde tekil; ör. `MAINTENANCE_UNSIGNED:<id>:SMS`), `not_before` (sessiz saat), `status` (`QUEUED`/`SENDING`/`SENT`/`DELIVERED`/`UNDELIVERED`/`SKIPPED`/`FAILED`/`CANCELLED`), `skip_reason`, `attempts`, `next_attempt_at`, `provider`, `provider_message_id`, `error` (kısa), `segments` (SMS parça sayısı), `created_by_id?`, `created_at`, `sent_at`, `delivered_at`.
- **`push_subscription`**: `user_id`, `platform` (`WEB`; Aşama 14'te `FCM`/`APNS`), `endpoint`, anahtarlar, cihaz bilgisi, `last_seen_at`, `revoked_at`. Sağlayıcı "abonelik geçersiz" derse iptal edilir.
- **`notification_preference`**: `user_id`, `category`, `channel`, `enabled`. Acil kategoriler kodda kilitli.
- **`message_template`**: `tenant_id`, `kind`, `channel`, `locale`, `subject?`, `body`, `updated_by_id`, `version`. Kayıt yoksa koddaki varsayılan (`sms-texts.ts` buraya taşınır).
- **`email_suppression`**: `tenant_id`, adres, sebep (`BOUNCE`/`COMPLAINT`/`UNSUBSCRIBE`), zaman.
- Mevcut tablolara: `building.manager_email`; `notification.urgent` (zilde öne çıkarmak için); firma ayarı `tenant.settings.messaging` → `quietHours {start,end}`, `smsMonthlyLimit`, `smsLimitAction` (`WARN`/`STOP`), `trappedSmsInHoursMinutes` (10), `replyToEmail`, `whatsappEnabled` (false).
- Mevcut idempotency alanları (`maintenance.manager_sms_at`, `fault.manager_sms_at`, `work_order.manager_sms_at`, `payment.sms_at`, `account_reminder`, `inspection_reminder`) **kalır**; mesaj satırı ek olarak yazılır. İleride `*_sms_at` alanları mesaj tablosundan türetilebilir; bu aşamada dokunmayın (teslimden sonraki iş emri tetikleyicisi `manager_sms_at`'e izin veriyor).

#### C.2 Kurallar ve riskler

- **Giden kutusu deseni:** mesaj satırı, olayı yazan işlemle **aynı işlemde** `QUEUED` olarak yazılır; gönderimi ayrı bir işçi yapar. Bu, bugünkü "SMS hatası kaybolur" ve "istek SMS'i bekler" sorunlarını birlikte çözer. Mimari BullMQ + Redis öngörüyor ama Redis henüz kurulu değil. Öneri: önce veritabanı tabanlı işçi (`FOR UPDATE SKIP LOCKED`, birkaç saniyede bir); yük artarsa BullMQ'ya geçilir. Karar yazılım mimarının; mimari dokümanı buna göre güncellenmeli.
- **Firma izolasyonu:** işçi tüm firmaları tarar; her firmanın satırları o firmanın `tenant_id` bağlamında işlenmeli (RLS). Tenant filtresi elle yazılmamalı.
- **Çift gönderim:** `dedupe_key` tekil. Sağlayıcı kabul edip cevap zaman aşımına düşerse aynı mesaj iki kez gidebilir; Verimor'un özel kimlik alanı varsa kullanılmalı (doğrulanacak). Acil SMS'te çift gönderim, hiç gitmemesinden iyidir.
- **Teslim durumu:** Verimor şu an yalnızca kampanya numarası dönüyor. Teslim raporu için Verimor'un rapor sorgusu ya da geri bildirim adresi kullanılır (Verimor dokümanından doğrulanacak; panelde ayar gerekiyorsa sahibe iş çıkar). E-posta servisinde ulaşmadı/şikâyet bildirimi geri bildirim adresiyle alınır; adres tahmin edilemez anahtarlı ve imza doğrulamalı olmalı.
- **Anlık bildirim sınırları:** tarayıcı push'u telefonun sessiz/rahatsız etme modunu delemez. iPhone'da iOS 16.4 ve üstü + ana ekrana ekleme gerekir. Bu yüzden soru 8'deki SMS emniyet kemeri önemli. Uygulama ilk açılışta izin ister; izin verilmemişse teknisyenin ekranında kalıcı uyarı ("Acil arıza bildirimi kapalı") görünmeli, ofis de personel listesinde kimin push'unun kapalı olduğunu görmeli.
- **Push anahtarları** (VAPID) sunucu ortam değişkeni; `.env.example` güncellenir. E-posta servisi anahtarı da öyle; repoya girmez.
- **İçerik güvenliği:** e-posta ve PDF müşteri DTO'sundan üretilir; maliyet, kâr, iç not asla girmez (yetki testi gibi içerik testi yazılmalı). E-posta HTML'i kaçışlı oluşturulur; kullanıcı metni (bina adı, not) HTML olarak yorumlanmaz. Düz metin sürümü de gönderilir.
- **Metin düzenleme:** şablon değişkenleri beyaz listeli; kullanıcı yeni değişken ekleyemez. Bağlantı içeren olaylarda bağlantı değişkeni zorunlu.
- **SMS uzunluğu:** Türkçe harf GSM'e çevrildiği için 160 karakter = 1 SMS; Unicode'a düşerse 70. Sayaç sunucudaki çeviriyle aynı fonksiyonu kullanmalı (`toGsm`).
- **Ek boyutu:** e-posta eki en fazla ~5 MB; büyük PDF'te yalnızca süreli bağlantı gönderilir. Bağlantılar mevcut `/f/<anahtar>` desenini kullanır.
- **Saklama süresi:** mesaj gövdesi kişisel veri içerir. Öneri: gövde 1 yıl, özet bilgiler (tür, alıcı maskeli, durum) 3 yıl; KVKK silme talebinde alıcı bilgisi anonimleştirilir. Avukatla teyit.
- **Yetki testleri zorunlu:** teknisyen mesaj geçmişini alamaz; portal kullanıcısı başkasının bildirim tercihini değiştiremez; `message.settings` olmayan sessiz saat/sınır/şablon değiştiremez; mesaj geçmişi başka firmanın kaydını göstermez.
- **Liftdesk paralel kullanımı:** Liftdesk de SMS gönderiyorsa müşteri aynı olay için iki SMS alabilir. Paralel dönemde hangi sistemin hangi mesajı gönderdiği netleştirilmeli (sahibe sorulacak bilgi, karar değil).

#### C.3 Bağımlılıklar

- **E-posta servisi hesabı** (soru 1'e göre) ve Turhost DNS'te `artlift.com.tr` için **SPF, DKIM, DMARC** kayıtları. Alan adında zaten e-posta kullanılıyorsa mevcut SPF kaydıyla birleştirilmeli; bozulursa firmanın kendi e-postaları da spama düşer. Kayıt değerlerini ekip hazırlar, sahip Turhost panelinden girer.
- **Meta (WhatsApp Business) doğrulaması:** Meta işletme hesabı, işletme belgeleri, alan adı doğrulaması, WhatsApp'ta kullanılmayan ayrı bir telefon numarası, görünen ad onayı; her şablonun Meta onayı; mesaj başı ücret için ödeme yöntemi. Soru 3 "Sonra" ise Aşama 11'i beklemez.
- **Verimor:** teslim raporu yöntemi ve "ticari değil" işaretinin API'deki adı dokümandan doğrulanacak; aylık tahmini SMS sayısına göre paket.
- **Avukat:** KVKK aydınlatma metnine iletişim kanalları ve yurt dışı aktarım maddesi; bilgilendirme/ticari ayrımının teyidi (mevcut "aydınlatma metnini avukata kontrol ettir" işiyle birleştirilebilir).
- **Sahada:** iPhone kullanan teknisyenlerin programı ana ekrana eklemesi ve bildirim iznini vermesi (kısa anlatım ekranı hazırlanır).
- Liftdesk bildirim/SMS ayar ekranlarının görüntüsü (varsa): hangi olayda müşteriye ne gittiğini karşılaştırmak için.

**Uygulama notları (16.12.2026, Aşama 11 sunucu; migration `20261217100000_bildirim_kanallari`)**

- **Giden kutusu:** BullMQ/Redis yerine veritabanı tabanlı işçi (`MessageWorker`): her firmanın satırları kendi `tenant_id` bağlamında `UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED)` ile alınır; 5 sn'de bir (`MESSAGE_WORKER_INTERVAL_SECONDS`) ve yeni mesaj yazılınca hemen çalışır. 10 dakikadır `SENDING`'de kalan satır (işçi çöktü) sıraya döner. Testte zamanlayıcı kapalıdır; testler işçiyi elle çağırır (`flush`). Yük artarsa aynı tablo üstünde BullMQ'ya geçilebilir.
- **Tekrar deneme:** en çok 4 deneme (1, 5, 30 dk aralıkla); 4. hatada `FAILED`. Kalıcı hata (numara/adres hatalı, sağlayıcı 4xx) tekrar denenmez. Acil mesaj ilk hatada `message.settings` yetkililerine zil + push uyarısı üretir (bir kez).
- **Tablo/alan adları:** `message.to` alanı SQL'de `recipient` sütunudur (`to` ayrılmış sözcük). `attachment_file_ids` yerine `attachments` (JSON: tür + kayıt kimliği): PDF gönderim anında güncel hâliyle üretilir, dosya saklanmaz. 5 MB'ı aşan ekte yalnızca bağlantı gönderilir.
- **İzin anahtarları:** `message.read` (geçmiş, kullanım, ayarları görme), `message.resend` (elle yeniden gönderme), `message.settings` (sessiz saat, SMS sınırı, mesaj metinleri). Ofis rolüne `message.read` + `message.resend` eklendi (mevcut firmalara migration ile).
- **Sessiz saat** yalnızca müşteriye giden acil olmayan SMS/WhatsApp'a uygulanır; e-posta ve personel mesajları beklemez. Acil olanlar (ekip yolda, şifre kodu, aynı gün tahsilat makbuzu, mahsur kalma) sessiz saati ve aylık SMS sınırını aşar. Tahsilat makbuzu, ödeme tarihi bugünse acil sayılır (geçmiş tarihli girişler sabaha kalır).
- **Tekilleştirme:** `dedupe_key` = `<olay>:<kanal>:<alıcı>`; aynı olayın aynı alıcıya ikinci kaydı yazılmaz (ör. yönetici ile bildiren aynı numaraysa tek "ekip yolda").
- **Mesaj metinleri:** varsayılanlar çeviri dosyasındadır (`messageTemplates.*`; eski `sms-texts.ts` ve `auth/sms/messages.ts` kaldırıldı, metinler aynı). Zorunlu değişken yalnızca bağlantı (`{link}`, `{pdf}`); personel mesajları düzenlenemez.
- **E-posta:** SMTP (nodemailer) + HTTP servis uyarlayıcısı olarak Brevo (AB). Anahtar yoksa `EMAIL_PROVIDER=none` → mesaj "sağlayıcı ayarlı değil" diye atlanır, sistem çalışmaya devam eder. Brevo geri bildirimleri imzalamadığı için geri bildirim adresi URL'deki tahmin edilemez gizli anahtarla korunur (`/public/email-events/<EMAIL_WEBHOOK_SECRET>`, yanlış anahtar 404). Müşteri e-postalarında tek tıkla abonelikten çıkış (`List-Unsubscribe` + `List-Unsubscribe-Post`); bağlantı firma+adres üzerine HMAC imzalıdır.
- **Web adresleri (web geliştiricisi yapacak):** e-postayla şifre sıfırlama bağlantısı `/reset-password?token=…`, abonelikten çıkış sayfası `/unsubscribe/:token` (sunucu uç noktası `GET/POST /public/email/unsubscribe/:token`). Push bildirimi tıklanınca açılacak adres sunucuda tahminle üretilir (arıza → `/field/faults/:id`, iş emri → `/work-orders/:id` vb.).
- **Personel anlık bildirim özeti** `GET /push-subscriptions/summary` (yol `users/:id` ile çakıştığı için `users/push-status` değil).
- **Yer tutucular:** Verimor teslim raporu (DLR) yok, durum `SENT`'te kalır; `is_commercial: false` alanının adı Verimor dokümanından doğrulanacak. Bakiye ekranda gösterilir, düşük bakiye uyarısı yok. WhatsApp sağlayıcısı kapalı yer tutucu (`DisabledWhatsAppProvider`), ayarda `whatsappEnabled` false. Ayarlardaki "Test SMS'i" teşhis aracı olduğu için doğrudan gönderir ama mesaj kaydına da yazılır.
- **Test ortamı:** test fikstürü sessiz saati kapalı başlatır (testler günün her saatinde aynı sonucu versin); sessiz saat testi kendisi açar.
- **Ofisin açtığı arızada "arızanız alındı" SMS'i (18.12.2026, gereksinim B.2 istisnası):** mesaj türü `FAULT_OFFICE_RECEIVED` (müşteri, yalnız SMS, değişkenler `company`/`building`/`elevator`/`number`, düzenlenebilir, `optional`). `FaultService.create` yalnız `source = OFFICE` ve `trapped = false` iken giden kutusuna yazar; hedef `BUILDING_MANAGER` + `managerOnly: true` (yalnız `building.manager_phone`; yoksa `NO_PHONE` ile atlanır, cari telefonuna düşmez). Tekrar önleme `FAULT_OFFICE_RECEIVED:<arıza>`. Uygulama karşılığı `portal.fault_received` (yönetici, `portal.approve`), böylece `skipSmsWhenPush` bu SMS'e de uygulanır; acil değildir, sessiz saate tabidir. Kapatılabilir türler `KindDef.optional`; firmanın kapattıkları `tenant.settings.messageKinds.disabled` (mesaj ayarlarından ayrı anahtar, `PUT /settings/messaging` ezmesin diye). Uç nokta `PUT /message-templates/:kind/enabled` `{ enabled }` (`message.settings`, kapatılamaz türde 404, `audit_log` `message.kind_toggle`). Kapalı türde satır `SKIPPED` + `skip_reason = KIND_DISABLED` yazılır, uygulama bildirimi yazılmaz; "Kendime deneme gönder" çalışmaya devam eder. `GET /message-templates` her satıra `optional` ve `enabled` ekler.

## Aşama 12'de eklenenler (16.12.2026) — personel

Kararlar: `docs/01-gereksinimler.md` "Aşama 12 kararları". Adlar öneridir; uygulamada mevcut desenlere uyulur.

#### C.1 Veri modeli önerisi (adlar mimaride kesinleşir)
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

#### C.2 Kurallar ve riskler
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

#### C.3 KVKK
- **Çalışan aydınlatma metni** ayrı hazırlanmalı (müşteri metninden farklı): konum (yalnızca günü başlat/bitir ve iş başlatma anında), giriş-çıkış, iş kayıtlarından performans çıkarımı, fotoğraf ve imza, avans/harcama, zimmet, belge tarihleri. Hukuki dayanak çoğunlukla iş sözleşmesinin ifası, hukuki yükümlülük ve meşru menfaat; açık rıza gerekmeyebilir, avukat belirler. Personel ilk girişte metni görür, okuduğu sürüm ve tarih saklanır (`kvkk_consent_*` alanları mevcut).
- **Sürekli konum takibi yok;** mesai dışında ve izinde konum alınmaz.
- **Sağlık verisi** (özel nitelikli) tutulmaz: rapor fotoğrafı, tanı, muayene sonucu yok; yalnızca tarih.
- **Doğum tarihi ve acil durum kişisi** yalnızca `staff.sensitive` ile görünür.
- **Otomatik karar yok:** performans sayıları kişi aleyhine otomatik sonuç üretmez (KVKK md. 11/1-g itiraz hakkı).
- **Saklama süresi:** personel ayrıldıktan sonra özlük niteliğindeki kayıtlar (izin, puantaj, avans, zimmet) için öneri 10 yıl, konum noktaları için daha kısa (ör. 2 yıl) ve sonra silme/anonimleştirme; avukatla teyit.
- **VERBİS** kaydı gerekip gerekmediği avukata sorulmalı.

#### C.4 Bağımlılıklar
- Aşama 2 (mesai ayarı, tatil listesi, nöbet takvimi), Aşama 3–4 (bakım/arıza zaman ve konum alanları), Aşama 6 (araç deposu), Aşama 8 (iş emri ekip ve varış kayıtları), Aşama 10 (kasa, personel kasası, teslim), Aşama 11 (anlık bildirim, kişisel tercih, imza/foto yükleme).
- Aşama 13: Excel çıktıları (puantaj, avans kesintileri, harcamalar) ve yönetim paneline performans özeti.
- Aşama 14: mobil uygulamada giriş-çıkış ve harcama ekranları aynı uçları kullanır.

**Uygulama notları (16.12.2026, Aşama 12 sunucu; migration `20261218100000_personel`)**

- **Harcama ve personel kasası (C.2 "teslim mekanizması uyumsuzluğu" kararı):** "personel kasası eksiye düşmez" kuralı **korundu**. Teslim tutar bazlı virmana çevrilmedi; tahsilat başına teslim kaldı, ama `payment.spent_amount` (numeric(18,2)) eklendi. Tahsilat parasından onaylanan harcama personel kasasına `EXPENSE` hareketi yazar ve en eski teslim edilmemiş tahsilatlardan FIFO ile düşülür; tamamen harcanan tahsilat `handed_over_at` alır (teslim yaşı ve 3 gün uyarısı kendiliğinden kapanır). Teslimde yalnızca kalan tutar (`amount − spent_amount`) merkez kasaya taşınır; kalan 0 ise hareket yazılmaz. Kasadaki paradan fazlası kayıt reddedilmeden "kendi cebinden" (`own_part`) sayılır, personel hesabına `EXPENSE_OWED` (eksi) satırı yazılır ve ofise uyarı gider. Böylece Aşama 10 testleri değişmeden geçer. Bilinen risk: harcanmış bir tahsilat sonradan ters kaydedilirse personel kasası eksiye düşebilir (ofis düzeltmesi gerekir).
- **Kasa hareketi bağlantısı:** `cash_movement.ref_type/ref_id` eklendi (`ADVANCE`, `EXPENSE`, `STAFF`). Avans ödemesi ve harcama iadesi seçilen firma kasası/bankasından çıkar; personel kasası ve online hesap kaynak olamaz (`CASH_ACCOUNT_INVALID_TARGET`); kasa (CASH) eksiye düşmez.
- **Nöbet çağrısı:** `attendance_event` içinde `CALLOUT_DEPART` türü yok; "Yola çıktım" `fault.departed_at` alanına yazılır (`POST /faults/:id/depart`, yalnızca atanan kişi, ASSIGNED durumunda, tekrar basılırsa ilk an korunur). Çağrı süresi puantajda mesai dışı + kapanmış arızalardan hesaplanır; `departed_at` yoksa varıştan ayardaki yol süresi (30 dk) geri alınır ve "tahmini" işaretlenir.
- **Giriş-çıkış saat farkı:** istemci isteğe bağlı `sentAt` (gönderim anındaki telefon saati) yollar; fark bununla ölçülür (çevrimdışı bekleyen kayıt doğal gecikme yüzünden işaretlenmesin). Fark 10 dk'yı aşarsa kayıt işaretlenir ve dokunma anı aynı farkla sunucu saatine göre düzeltilir; gelecekteki an sunucu anına çekilir. `sentAt` yoksa dokunma anıyla karşılaştırılır. Koordinat hiçbir yanıtta dönmez (yalnızca `locationMissing`).
- **Puantaj kilidi:** `timesheet_month.snapshot` (jsonb) kilit anındaki hesabı saklar; kilitli ay bu görüntüden döner. Yalnızca bitmiş ay kilitlenir (`TIMESHEET_MONTH_OPEN`). Kilitli aya ofis düzeltmesi/elle kayıt hem serviste hem veritabanı tetikleyicisinde reddedilir (`TIMESHEET_LOCKED`). Ay sınırındaki haftada haftalık 45 saati aşan süre haftanın son saatlerine yazılır; ay toplamı yalnızca o ayın günlerinden oluşur.
- **Değiştirilemezlik (tetikleyici):** `leave_ledger` (tamamen), `attendance_event` (yalnızca `approved_at/approved_by_id`), `timesheet_month`, `staff_ledger` (yalnızca `reversed_by_id` bir kez). Düzeltme her zaman yeni satırla (`REVERSAL`, `supersedes_id`) yapılır.
- **İzin:** yıl dönümü hakkı açılış tarihinden sonraki (açılış yoksa personel kartının açıldığı günden sonraki) yıl dönümlerinde yazılır; geçmiş yıllar geriye dönük yazılmaz (açılış bakiyesi elle girilir, bir kez: `LEAVE_OPENING_EXISTS`). Tekil kısmi indeks aynı gün ikinci hakkı engeller. Onaylı izin iptali/kısaltması `REVERSAL` satırı yazar. Açılış/düzeltme `staff.manage` ister (B.12).
- **İzindeki personel:** bugün onaylı izinde olanlar havuz ve mahsur kalma bildirimlerinden çıkarılır; mesai dışında nöbetçi izindeyse arıza nöbetçiye atanmaz, "nöbetçi yok" akışıyla yetkililere gider (eskalasyon da aynı). İzindeki kişiye ofis yine atayabilir ama yanıtta `warnings: ['ASSIGNEE_ON_LEAVE']` döner; `GET /on-call/staff` her kişi için `onLeave` verir.
- **Bakım ataması:** `maintenance.assigned_technician_id` ay açılışında (`ensurePeriod`) doldurulur; geçmiş kayıtlar migration'da `COALESCE(performed_by_id, asansörün bakım teknisyeni)` ile dolduruldu. İzin devri için `POST /maintenance/reassign` (`maintenance.manage`) ve `reassigned_at` eklendi: devir yapılmış kayıtta "Bakımlarım" ve görüntüleme yetkisi devralana geçer; devir yoksa asansör kartındaki teknisyen geçerli (mevcut davranış). Asansör kartı değişmez.
- **Kullanıcı arşivi:** eski `POST /users/:id/archive` da ayrılış kontrol listesini denetler: açık madde (kalan izin hariç) varsa gövdede `reason` (≥3) yoksa 409 `OFFBOARDING_REASON_REQUIRED` (`meta.items`). Yeni `POST /staff/:id/archive` her zaman gerekçe ister.
- **Ofis rolü** B.12'ye göre `asset.read` + `asset.manage` aldı; bu yüzden ofis demirbaş değerini görür. Değerin ofisten de gizlenmesi istenirse `asset.manage` yalnızca yetkiliye bırakılmalı (ürün kararı).
- **Bildirim türleri:** karar bildirimleri ayrı türlerdir (`leave.approved/rejected/cancelled`, `advance.approved/rejected/paid`, `expense.approved/rejected`) çünkü sunucudaki ICU alt kümesi `select` desteklemiyor. Kişinin kendi işi olan türler "Benim işlerim" kategorisinde. Kişi adı geçen bildirimlerin push metni adsızdır. Push tıklama adresleri web ekranlarıyla kesinleşti: `/leave/:id`, `/advances/:id`, `/expenses/:id`, `/asset-assignments/:id` (çalışan ve onaylayan aynı sayfayı açar; işlem düğmeleri yetkiye göre görünür).
- **Taramalar** (`StaffScanService.scan`, saatlik; testte kapalı, elle çağrılır): her çalışmada ay bakım listesi, izin hakkı, gece tahmini çıkış ve "günü bitirmeyi unuttun"; 08:00 sonrası günlük işler (yarın izne çıkan, devredilmemiş nöbet, belge 60/30/0 gün, demirbaş tarihleri 30 gün, kilitlenmemiş ay, ay sonu kesinti hatırlatması, bekleyen harcama özeti). Hepsi `staff_reminder` tekil anahtarıyla bir kez çalışır.
- **Mesai hatırlatmaları (19.12.2026, sahip isteği):** `AttendanceService.startReminders` / `endReminders`; `StaffScanService.attendanceReminders` 5 dakikada bir (ayrı, hafif zamanlayıcı; saatlik tarama da çağırır). Ayar `staff.attendance.startReminder/startReminderMinutes` (varsayılan açık, +5 dk) ve `endReminder/endReminderMinutes` (açık, +0 dk). Alıcı: `attendance.record` sahibi aktif personel; sabah: bugün CHECK_IN yok ve sabahı onaylı izinli değil; akşam: bugün açık CHECK_IN. Yalnız açık iş gününde (tatil listesi hariç); sabah bitiş saatinden sonra, akşam "unuttun" saatine gelince gönderilmez. Tekil anahtar `ATT_START` / `ATT_END` (kişi + gün). Bildirim `attendance.start_reminder` / `attendance.end_reminder` (veri `url: '/me'`, ad yalnız zil metninde; push metni adsız). **Yeni kategori `ATTENDANCE_REMINDERS`** (kapatılabilir; Android kanalı `my_work`): her iş günü iki kez geldiği için `MY_WORK`'ten ayrıldı, kişi yalnız bunları kapatabilsin; `attendance.forgot_checkout` da bu kategoriye taşındı. Kategoriyi kapatan kişiye sabah/akşam hatırlatmasının zil kaydı da yazılmaz.
- **Hassas alanlar:** doğum tarihi ve acil durum kişisi yalnızca `staff.sensitive` veya kişinin kendisi için yanıta konur (anahtar hiç yer almaz); yazmak da `staff.sensitive` ister. Sağlık muayenesi belgesinde belge no ve dosya saklanmaz, yalnızca tarih.
- **Yer tutucular / yapılmayanlar:** `performance_month` aylık anlık görüntüsü yazılmadı (performans canlı hesaplanır, yanıtta `version` var); onaylı harcamanın geri alınması yok; araç deposunun merkeze transferi stok ekranından yapılır; harcamadan stok girişi istemci tarafından mevcut stok ucuyla yapılır; izindeki kişiye bildirim kesme yalnızca arıza akışlarında (iş emri/denetim atamalarında yok).
- **Risk:** çok küçük ekipte "firma ortalaması" (isimsiz) ile kişinin kendi sayısından diğer personelin sayıları çıkarılabilir; ortalama, dönemde bakım veya arıza kaydı olan personelden hesaplanır ve kişi sayısı (`companyAverageCount`) döner. Gerekirse en az 3 kişi şartı eklenebilir.

## Ek istekler 1 (17.12.2026) — acil parça talebi, en çok arıza

Kararlar: `docs/01-gereksinimler.md` "Ek istekler 1 kararları".

#### C.1 Mevcut durum (kod incelemesi, 16.12.2026)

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

#### C.2 Veri modeli değişiklikleri (öneri)
- **Yeni tablo `fault_part_request`:** `id`, `tenant_id`, `fault_id`, `requested_by_id`, `requested_at` (telefondaki an), `received_at`, `client_request_id` (tekil; çevrimdışı tekrar gönderim), `note`, `photo_file_ids[]`, `status` (`AWAITING_PRICE` / `QUOTED` / `APPROVED` / `REJECTED` / `WITHDRAWN` / `CANCELLED` / `INSTALLED`), `quote_id` (null olabilir), `claimed_by_id` + `claimed_at` ("ben bakıyorum"), `escalated_at`, `cancel_reason`, `version`, zaman damgaları.
- **Yeni tablo `fault_part_request_line`:** `material_id` (null → kayıtsız parça), `name`, `quantity numeric(18,3)`, `unit`. **Fiyat sütunu yok.**
- Teknisyenin talebi değiştirilemez kayıt olarak kalır; ofisin fiyat/kalem değişiklikleri teklif tarafında (revizyonlarla) yaşar. Durum, bağlı teklifin durumundan güncellenir (send/decide/cancel/revise sırasında aynı işlem içinde).
- **`quote` tablosuna:** `decision_by_name` (text), `decision_by_role` (enum: BUILDING_MANAGER / CARETAKER / CUSTOMER_CONTACT / OTHER), `decision_phone` (text, isteğe bağlı), `urgent` (bool; talepten açılanlar). `quoteDecisionSchema`'ya ad + sıfat eklenir: kanal PHONE/IN_PERSON iken **zorunlu**. Mevcut ofis kararları için alanlar boş kalır.
- **`fault` tablosuna:** `awaiting_parts` (bool, hızlı süzgeç/rozet için; talep durumlarından türetilir) ve "sonra dönerim" için `left_site_at` (varış verisi silinmeden). Durum listesine yeni değer eklemek yerine rozet önerilir: mevcut OPEN/ASSIGNED/IN_PROGRESS mantığına (havuz, nöbet, süre ölçümü) dokunmamak için.
- **Sayım için:** `fault(tenant_id, created_at, elevator_id)` dizini; sorgu `status <> 'CANCELLED'`, sebep ve mahsur ayrımıyla `GROUP BY elevator_id` (bina modu `GROUP BY building_id`). Ana sayfa sorgusu 5 satır + kısa önbellek (1–5 dk).
- Belge numarası gerekmez (talep, arıza numarası ile anılır). Para alanı eklenmiyor.

#### C.3 Yetkiler
- **Yeni `fault.request_parts`** (teknisyen şablonu; kapsam: yalnızca kendisine atanmış ve sahada olduğu arıza). Talep yanıtı fiyatsız ayrı DTO.
- **Yeni `fault.parts_request.manage`** veya mevcut `quote.create` + `quote.send` ile fiyatlama (öneri: mevcut izinler yeter; talep listesi `quote.create` ile görülür, bildirim `quote.send` sahiplerine gider).
- Müşteri adına onay: mevcut `quote.record_decision` (ofis + yetkili). Teknisyende yok.
- "En çok arıza" kartı ve sayfası: `fault.read`. Yeni izin gerekmiyor. Teknisyende 403.
- Portal: bina yöneticisi/görevli asansörde "Parça onayı bekleniyor" durumunu görür; teklif yalnız `portal.quote`.
- Zorunlu yetki testleri: teknisyen parça seçici ve talep yanıtında fiyat yok; teknisyen başkasının arızasına talep açamaz (404); teknisyen `decision` çağıramaz (403); teknisyen sayım ucuna erişemez (403); görevli teklifi göremez (403).

#### C.4 Bildirim türleri (Aşama 11 tablosuna eklenecek)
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

#### C.5 Riskler ve dikkat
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

#### C.6 Uygulama notları (sunucu, 17.12.2026)
- **Migration:** `20261219100000_acil_parca_en_cok_ariza` — `fault_part_request` + `fault_part_request_line` (RLS, silme yok; teknisyenin alanları ve satırlar tetikleyiciyle değiştirilemez), `fault.awaiting_parts` + `fault.left_site_at`, `quote.decision_by_name/role/phone` + `quote.urgent`, `fault(tenant_id, created_at, elevator_id)` dizini, `quote_decision_immutable` tetikleyicisi (karar kaydedildikten sonra kim/ne zaman/yol/onay veren değişmez), var olan teknisyen rollerine `fault.request_parts`.
- **Uç noktalar:** teknisyen `POST /faults/:id/part-requests` (çok parçalı, `clientId` tekil), `GET /faults/:id/part-requests`, `POST /faults/:id/leave-site` ("Sonra döneceğim"; 19.12: açık parça talebi olan sahadaki arıza, aynı ustanın başka arızaya `POST /faults/arrive` isteğinde otomatik ayrılır, `fault.leave_site` denetim kaydı `auto: true`; parça beklemeyen sahadaki arızada `ANOTHER_FAULT_IN_PROGRESS` `meta: { number, faultId }` döner), `POST /fault-part-requests/:id/withdraw`; ofis `GET /fault-part-requests` (`view=open|awaiting_price|all`), `GET /fault-part-requests/strip`, `GET /fault-part-requests/:id` (talep ekranı: öneri kalemleri, araçtaki adet, son arızalar, SMS bilgisi), `POST …/:id/claim` ("Ben bakıyorum", `force` ile devralma), `POST …/:id/quote` (taslak), `POST …/:id/send` (tek düğme; `quote.create` + `quote.send`), `POST …/:id/cancel`; sayım `GET /faults/stats/top`, `GET /faults/stats/elevators` (`fault.read`). Arıza listesine `awaitingParts`, `from`, `to`, `cause` (`NONE` = sebebi yok), `counted` süzgeçleri.
- **Durum senkronu:** teklif gönderim/karar/iptal/revizyon aynı işlemde `onQuoteEvent` ile talebi günceller (`faults/part-request-sync.ts`). Revizyonda talep yeni revizyona taşınır ve yeniden "Fiyat bekliyor" olur (şerit geri gelir). Teklif iptali talebi iptal eder.
- **Çifte borç önlemi:** talep başına tek teklif (`fault_part_request.quote_id` benzersiz + revizyon zinciri); açık talebi olan arızada `POST /quotes/from-fault/:faultId` 409 `FAULT_HAS_PART_REQUEST`. Borç mevcut `chargeFaultQuotesSafe` ile kapanışta bir kez yazılır (teklif `work_done_at`).
- **Kapanış:** fiyat/müşteri bekleyen talep varken `complete` 409 `PARTS_REQUEST_PENDING`; teknisyen onaylarsa `closeWithPendingParts: true` ile kapatır. Müşteri reddettiyse (onaylı talep yoksa) not zorunlu; asansör durumu zorlanmaz (teknisyenin kararı). Onaylı talepler kapanışta "Takıldı" olur. Onaylı parçalar arıza ayrıntısında `approvedParts` olarak gelir (bağlı teklifin malzeme kalemleri + talepte kayıtsız kalıp aynı adla teklife giren kalemler; işçilik girmez; fiyat yok).
- **Sapmalar / kararlar:**
  - Talep, varış yapılmış arızada (`arrived_at` dolu) kabul edilir: "Sonra döneceğim" sonrası veya kapanıştan sonra çevrimdışı kuyruktan ulaşan talep reddedilmez; kapanıştan sonra gelen `late: true` ("geç gelen") işaretlenir ve talep ekranında `LATE_REQUEST` uyarısı çıkar.
  - Yeniden varışta (sonra döneceğim → QR) ilk varış anı ve kontrol listesi korunur; konum bilgisi yeni varışınkiyle güncellenir. Parça talebi olan arızada "varışı geri al" 409.
  - Teknisyene "Parça onaylandı/onaylanmadı" bildirimi yalnızca arıza açıkken gider (kapandıysa anlamsız). Push adresi: teknisyene `/field/faults/:id`, ofise `/part-requests/:id` (veride `partRequestId` olan bildirimler).
  - Yeni bildirim türü `fault.parts_not_in_vehicle` (`OFFICE_ALERTS`, alıcı: `stock.move` sahipleri): onaylanan parça teknisyenin aracında yoksa/yetmiyorsa "Parça araçta yok — depodan transfer edin". C.4 tablosunda yoktu; kararın ("ofise uyarı") karşılığıdır.
  - "Müşteri cevap vermedi" uyarısı: gönderimden ayardaki süre (varsayılan 120 dk) geçmiş ve tarama anı mesai içindeyse bir kez. Süre takvim süresidir (mesai dışı saatler düşülmez); gece gönderilen teklifte uyarı ertesi sabah mesai başında gider.
  - 15 dk tekrar uyarısı süresi sunucuya ulaşma anından (`received_at`) sayılır; alıcı arıza ayarlarındaki yetkililer, seçilmemişse firma yetkilileri (mahsur kalma kuralıyla aynı). Süreler arıza ayarlarında: `partsEscalationMinutes` (15), `partsCustomerSilentMinutes` (120). Web ayar kartı bu iki alanı henüz göndermiyor: kaydedince varsayılana döner (web ekranı eklenince düzelir).
  - Ofisin müşteri adına kararında ad + sıfat yalnızca **telefon ve yüz yüze** yolunda zorunlu (C.2); yazılı/e-posta yolunda isteğe bağlı. Yöneticiye bilgi e-postası yeni mesaj türleriyle: `QUOTE_OFFICE_APPROVED` / `QUOTE_OFFICE_REJECTED` (yalnız e-posta, düzenlenebilir metin). Portal karar görünümüne ofis kaydında yol (`channel`) ve onay veren (`byName`, `byRole`) eklendi; kaydeden personel ve not görünmez.
  - Kayıtsız parça içeren talepte, ofis karşılığını seçmeden veya fiyat yazmadan gönderim 409 `PART_REQUEST_UNPRICED_LINE` (malzemesiz ve fiyatı 0 olan kalem).
  - Talep ekranı ve şerit `quote.create` ile görülür; ana sayfa için ayrı uç yok, web `GET /fault-part-requests/strip` ve `GET /faults/stats/top` çağırır.
  - "En çok arıza": ana sayfa sorgusu için önbellek kullanılmadı (dizinle yeterli; test ortamında firma kimlikleri sabit olduğundan önbellek sonuçları bozardı). "Açık arıza" sütunu dönemden bağımsız şu an açık olanlardır; "son arıza tarihi" dönem içindeki iptal olmayan son arızadır (kullanıcı hatası dahil). Sayfalama `offset/limit` (sıralama hesaplanan sütunlara göre olduğu için imleç yerine). Asansör satırından açılan liste: `GET /faults?tab=all&elevatorId=…&from=…&to=…&counted=true` — sayı satırdaki toplamla aynıdır.
  - Portal: `building_staff` kapsamı için `PortalScope.staffBuildingIds` eklendi; yönetici ve görevli asansörde/arızada `awaitingParts` görür, sakinin yanıtında anahtar hiç yoktur.
- **Bildirim türleri (Aşama 11 tablosuna):** `fault.parts_requested` (acil, `URGENT_FAULTS`), `fault.parts_request_escalated` (acil, `URGENT_FAULTS`), `fault.parts_approved` (acil, `URGENT_FAULTS`), `fault.parts_rejected` (`MY_WORK`), `fault.parts_customer_silent` (`OFFICE_ALERTS`), `fault.parts_not_in_vehicle` (`OFFICE_ALERTS`); e-posta `QUOTE_OFFICE_APPROVED/REJECTED`. Metinlerde kişi adı/telefon yok.
- **Web (17.12.2026):** saha arıza ekranında "Parça ekle" (mevcut parça seçici, fiyatsız; taslak telefonda, çekimsizken `artlift.pr-outbox` kuyruğu ve `clientId` ile tek gönderim), talep durumu ve geri çekme, "Sonra döneceğim"; kapatma formuna onaylı parçalar bir kez eklenir (`approvedPrefill`), onay bekleyen talepte "Yine de kapat" (`closeWithPendingParts`), reddedilen talepte not zorunlu ve "Çalışmıyor" öne gelir. Ofis: `/part-requests` (sekmeler + sayılar), `/part-requests/:id` (talep, araçtaki adet, son 5 arıza, karttan fiyatlı düzenlenebilir kalemler, işçilik, SMS bilgisi, "Ben bakıyorum"/devral, "Teklifi gönder", müşteri kararı, iptal); ana sayfa kırmızı şeridi ve "En çok arıza" kartı; açık ekranda uyarı kutusu zildeki bildirim sorgusundan tetiklenir (son 1 saatteki okunmamış `fault.parts_requested`, başlığın altında; alttaki kaydet çubuklarını örtmez). `/faults/stats` süzgeçleri adreste tutulur; asansör satırı `/faults?tab=all&elevatorId=…&from=…&to=…&counted=true` açar (bina satırı bina kartını açar; arıza listesinde bina süzgeci yok). "Müşteri kararını işle" ad/sıfat/numara gönderir (telefon/yüz yüze yolda zorunlu). Arıza ayarları iki süreyi gönderir.

## Ar-Ge düzeltmeleri (19.12.2026) — satış ve ofis işleyişi

- **Aday müşteriye asansörsüz bakım teklifi:** `sendInTx` asansör kalemi şartını yalnız etkin caride uygular (`customer.status = PROSPECT` ise serbest kalemle gönderilir). `POST /quotes/:id/convert` gövdesi `{ startDate?, lineElevators: [{ lineId, elevatorId }] }`: asansörsüz kalem, carinin (teklif binaya bağlıysa o binanın) arşivlenmemiş asansörüyle eşleştirilir (`QUOTE_LINE_NOT_FOUND`, `QUOTE_LINE_HAS_ELEVATOR`, `ELEVATOR_NOT_FOUND`, `QUOTE_DUPLICATE_ELEVATOR`); aday caride önce `CUSTOMER_IS_PROSPECT`. Teklif belgesi (kalemler) değiştirilmez; eşleştirme `audit_log` `quote.convert.after.lineElevators`'a yazılır.
- **Onaylı tamirat/parça teklifinin işi:** `POST /quotes/:id/schedule-fault` (`quote.read` + `fault.open`; teknisyen seçimi `fault.assign`, `FaultService.create` içinde denetlenir) gövde `{ elevatorId?, assigneeId?, note }`. Önce teklif okunur ve denetlenir (APPROVED, REPAIR/PARTS, ek teklif değil, `faultId` boş, cari etkin, asansör carinin), sonra `FaultService.create` (kendi işlemi; atama, bildirim, SMS kuralları arıza modülünde) çağrılır, ardından `quote.faultId` koşullu (`faultId IS NULL`) bağlanır ve `quote.schedule_fault` yazılır. İki adım ayrı işlemde: aynı anda iki istekte ikincisi `QUOTE_HAS_FAULT` alır ama açtığı arıza kaydı kalır (nadir; arıza ofisten iptal edilebilir). Arıza açıklamasına fiyat yazılmaz. Arıza kapanınca mevcut `chargeFaultQuotesSafe` borcu yazar. Teklif ayrıntısındaki `fault` artık `status` ve `assignee` taşır (yalnız ofis görünümü).
- **İşe dönüşmemiş onaylı teklif:** `NOT_STARTED_WHERE` (APPROVED, `workOrderId` boş; MAINTENANCE/REVISION/INSTALLATION ya da `faultId` boş REPAIR/PARTS). `GET /quotes/not-started` (`quote.read`) `{ count, items(5) }` ana sayfa "dikkat isteyenler" ve Onaylar'da; liste görünümü `view=not_started`.
- **Liftdesk sözleşme üretimi:** plan `liftdeskPlan(tx)` (kayıt yapmaz) + plan imzası (grupların cari/tarih/asansör/ücretinden sha256, 32 hane). `GET /contracts/generate-liftdesk/preview` ve `POST /contracts/generate-liftdesk { token }` ikisi de `contract.manage` + `contract.import` (19.12.2026: ayrı izin; hazır rollerde yetkili + ofis); imza tutmazsa `409 LIFTDESK_PLAN_CHANGED`.
- **Faturalanacaklar:** `GET /account/to-invoice` dönem verilmezse tüm bekleyenleri döner; yanıtta etkin `from` (en eski bekleyen satır) / `to` (bugün) ve `all`. Cari özetindeki `toInvoiceCount` aynı ölçüt (`TO_INVOICE`, `reversedById IS NULL`).
- **İşlem geçmişi adları:** `packages/i18n/scripts/audit-actions.mjs` API kaynağındaki `action:` değerlerini (şablonlu olanlar `DYNAMIC_AUDIT_ACTIONS` tablosundan) çıkarır; `pnpm i18n:check` ve `apps/api/test/audit-actions.test.ts` her eylemin `audit.actions.<modül>.<eylem>` çevirisini tr/en'de arar. Ekran çevirisi yoksa `audit.generic` + `audit.modules.<modül>` gösterir.

## Ofisin günlük hızı — saha ve satış (19.12.2026)

- **`fault.seen_at`** (timestamptz, migration `*_saha2_ariza_goruldu`): `POST /faults/:id/seen` (`fault.claim`; yalnız atanan kişi, ASSIGNED; tekrar basılırsa ilk an korunur; başkasınınki 404, durum uymazsa `409 FAULT_NOT_ASSIGNED`) → `audit_log fault.seen`. `depart` `seen_at` boşsa aynı anı yazar; `claim` ve teknisyenin kendine açtığı arıza (`create`, `assignMethod=CLAIM`) `seen_at=now`; `assign` (devretme) `seen_at` ve `departed_at`'i sıfırlar. `seenAt` liste/ayrıntı/`mine` yanıtlarında döner (ofis görünümü; portal görünümüne eklenmez). Mobil çevrimdışı kuyruk `POST /faults/:id/seen`'i "OTHER" eylemi olarak gönderir.
- **Teknisyen seçici verisi:** `GET /elevators/staff-options?workload=true&from=YYYY-MM-DD&to=YYYY-MM-DD` (`elevator.read` + en az biri: `fault.assign`, `maintenance.manage`, `workorder.manage`, `inspection.manage`, `oncall.manage`, `elevator.assign_technician`, `elevator.create`, `elevator.update`; yoksa 403). `workload` olmadan yanıt değişmez (süzgeçler kullanır). Ek alanlar: `onLeave` (aralıkla — varsayılan bugün — çakışan onaylı izin), `leave {startDate,endDate}|null`, `openFaults` (ASSIGNED/IN_PROGRESS), `openWorkOrders` (PLANNED/IN_PROGRESS/ON_HOLD, sorumlu veya etkin üye), `todayMaintenance` (bugün planlı, bitmemiş; sorumlu kuralı bakım listesindekiyle aynı: yapan > devralan > asansör kartı). Sayılar kişi başı toplamdır, kayıt içeriği dönmez. Web ortak bileşeni `components/faults/assign-picker.tsx`: `AssignPicker` (düğme + pencere, anında atama), `TechnicianSelect` (form alanı; tekli), `TechnicianMultiSelect` (iş emri yardımcıları), `useTechnicianOptions`.
- **İş emri planı:** `PUT /work-orders/:id/plan` yanıtına `leaveConflicts: [{ userId, startDate, endDate }]` eklenir (engellemez); `audit_log workorder.plan.after.leaveConflicts`.
- **İş emri tamamlama:** `POST /work-orders/:id/complete` gövdesi `{ markRemainingDone?: boolean }` (zod; boş gövde eski davranış). `markRemainingDone` yalnız `workorder.manage` ile (yoksa 403); PLANNED veya IN_PROGRESS'te TODO durumundaki zorunlu adımlar `DONE`, `done_by_id = kapatan`, `done_at = now` olur, `audit_log workorder.steps_office_done { count, steps }`; PLANNED ise önce `workorder.start`. Sonra mevcut tamamlama denetimleri (muayene) aynen çalışır; hepsi tek işlemde (hata olursa adımlar da geri alınır).
- **Teklif listesi ve arşiv:** `quoteListSchema.hideArchived` (`'true'`) durum verilmemişse arşivdekileri dışlar; `view=archive` yalnız onları getirir. Arşiv koşulu: `status IN (CANCELLED, REJECTED)` ya da `status = EXPIRED AND valid_until < bugün − QUOTE_ARCHIVE_EXPIRED_DAYS (30)`. Arşiv bir görünümdür, durum alanı değişmez (EXPIRED teklife karar işlenebilir). Teklif listesi ekranı ve Excel'i gönderir; kartlar göndermez. Mesai hatırlatmaları `usersWithPermission(tx, 'attendance.record', { explicitOnly: true })` ile firma sahibini kendiliğinden saymaz.

## Ar-Ge düzeltmeleri (19.12.2026) — ofisin günlük hızı: ana sayfa ve Onaylar

- **Toplu onay ucu:** `POST /staff/approvals/bulk` gövde `{ items: [{ kind: 'leave'|'advance'|'expense'|'attendance', id }] }` (1–50 kalem, tekrar edenler bir kez). Uç izin dekoratörü taşımaz: şirket kullanıcısı olmalı ve `leave.approve` / `advance.manage` / `expense.approve` / `attendance.manage` izinlerinden en az biri gerekir (yoksa 403). Her kalem kendi türünün izniyle ayrı denetlenir (izni olmayan tür `FORBIDDEN` sonucu alır) ve mevcut servis metoduyla **kendi işleminde** onaylanır (`LeaveService.approve`, `StaffAccountService.approve`, `ExpenseService.approve`, `AttendanceService.approve`); veri kapsamı ve kiracı ayrımı bu metotların RLS'li işlemleridir, başka firmanın kaydı `NOT_FOUND` döner. Kendi kaydı `SELF_APPROVAL_FORBIDDEN` ile atlanır (`assertNotOwnRequest`, firma sahibi dahil). İzin onayı toplu yolda `strict` çalışır: değerlendirmede uyarı varsa (`BALANCE_NEGATIVE`, `CONCURRENT_LIMIT`, `ONCALL_CONFLICT`) `409 LEAVE_NEEDS_REVIEW` (`meta.warnings`) ile atlanır; nöbet devri kararı yalnız talep sayfasında verilir. Yanıt `{ results: [{ kind, id, ok, code? }], approved, skippedOwn, skipped }`; bir kalemin hatası diğerlerini geri almaz. `audit_log` her onay için mevcut eylemlerle (`leave.approve` vb.) yazılır; toplu işlem için ayrı eylem yok. Web satırdaki tek "Onayla" da bu ucu tek kalemle çağırır (aynı kurallar); "Reddet" mevcut `/leave|advances|expenses/:id/reject` uçlarını gerekçeyle çağırır.
- **Ana sayfa sayıları:** yeni uç yok. Geciken bakım `GET /maintenance?period=<bu ay>&limit=1` yanıtındaki `when.OVERDUE` sayısıdır (liste süzgeciyle aynı tanım). Onay bekleyen ve işlenemeyen saha kaydı sayıları Onaylar kutusunun sorgularından (`lib/approval-inbox.ts`) gelir; menü rozeti ve telefon "Menü" rozeti aynı sorguları paylaşır. İşlenemeyen saha kaydı sayısı tek sorguyla sorulur (`['field-unprocessed','open-count']` anahtarı, `limit=5`; önceden menü ayrıca `limit=1` soruyordu, hata avı H10).

## Menü sadeleştirme (19.12.2026, Cenk onayı) — gereksinimler "Menü sadeleştirme"

- **Tek kaynak `apps/web/src/components/nav.ts`:** `NAV` grupları menüyü, sayfa izni denetimini ve Ctrl+K aramasını besler. Menüde durmayan sayfalar listeden silinmez: `menu: false` (Onaylar'a taşınanlar), `inMenu` (yalnız menüde gizleme; saha kopyaları ofis listesini görende gizli), `flatOnly` (QR okut, yalnız teknisyen menüsünde). Birleşen maddeler `pages` taşır (madde ilk izinli sayfaya gider, hepsinde seçili görünür; tek sayfa izinliyse ve `solo` ise o sayfanın adıyla görünür). `also` menüde seçili gösteren ek adreslerdir. `alias` eski adları arama için tutar (`nav.alias.*`).
- **`ALL_PAGES`:** `NAV`'ın düz hali (birleşen sayfalar ve menüde olmayanlar dahil). `panel-shell` sayfa izni uyarısını (yetkisiz adres → "görme yetkiniz yok") ve `global-search` sayfa aramasını bu listeden yapar; böylece menüden kalkan sayfa da izinle korunur ve aramada bulunur. Arama `inMenu` kuralına bakmaz (yetkili "Arızalarım" yazınca saha listesini bulur).
- **`buildMenu(can, isCustomer)`:** gruplar ya da teknisyen için tek düz liste. Teknisyen ayrımı `isFieldPerson`: `fault.read` ve `quote.read` yok, `fault.claim` ya da `maintenance.perform` var (telefon alt çubuğunun ayrımıyla aynı). Düz listede sıra sabittir, Cariler ve Asansörler gösterilmez, listede olmayan izinli maddeler sona eklenir (yeni izin verilen bir sayfa menüden kaybolmasın).
- **Sekmeler:** `components/ui/page-tabs.tsx` (bağlantı sekmeleri, her sekme ayrı adres, `aria-current`) ve `components/section-tabs.tsx` (Ay sonu, Personel, Avans ve harcamalar, Raporlar, Sözleşmeler). Yetkisiz sekme gizlenir, tek sekme kalırsa çubuk çıkmaz. Sunucu tarafında değişiklik yok.
- **Benim işlerim:** saha bağlantıları (`FIELD_SHORTCUT_PERMS`) yetkilide sayfanın üstünde, teknisyende sonunda. `/me` maddesi bu izinlerden biri olana da görünür.

## Geri düğmesi: uygulama içi gezinme yığını (22.12.2026) — gereksinimler "Geri düğmesi: gelinen yere dönüş"

- `apps/web/src/lib/nav-stack.ts`: tarayıcı geçmişinin birebir kopyası `sessionStorage['artlift.navStack']`'te (her kayıt bir geçmiş adımı: adres, sayfa başlığı, kaydedilmiş form işareti). Next yönlendiricisi geçmişi `history.pushState/replaceState` ile değiştirdiği için bu ikisi sarılır; geri/ileri `popstate` ile izlenir. Aynı yolda yalnız sorgu değişirse (süzgeç, sekme) kayıt güncellenir. Formdan (`/new`, `/edit`) tıklama dışı (kaydet sonrası) çıkışta form kaydı "kullanıldı" olur; tarayıcının kendi geri hareketi ona düşerse atlanır.
- Hedef (`backEntry`): bu yola ilk gelinen adımdan önceki, kullanılmış form ve uygulama dışı (giriş vb.) olmayan kayıt. Dönüş `history.go(-n)` ile yapılır (geçmiş büyümez; süzgeç, sekme ve `scroll-restore` kaydırması korunur). Hedef yoksa (doğrudan adres, bildirim, yeni sekme) sayfanın `BackLink` sabit hedefi `router.replace` ile açılır. Yenilemede (`performance` gezinme türü `reload`/`back_forward`) yığın sürer; yeni açılışta sıfırlanır.
- `BackLink`, telefondaki üst çubuk düğmesi ve soldan çekme (`no-swipe-nav.ts`) aynı `useBackTarget` kancasını kullanır. Soldan çekme, hareket sırasında tarayıcı zaten bir geri adımı attıysa (iOS ana ekran uygulamasının kendi kenar hareketi) ikinci kez geri gitmez; videodaki "Cari → Teklifler" çift geri dönüşünün sebebi buydu.

## Aşama 13'te eklenenler (17.12.2026) — raporlar ve yönetim paneli

Kararlar: `docs/01-gereksinimler.md` "Aşama 13 kararları".

#### C.1 Mevcut koddan yeniden kullanılacaklar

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

#### C.2 Veri modeli ve performans: özet tablo mı, canlı sorgu mu?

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

#### C.3 Yetkiler ve sızıntı riskleri

- Yeni izinler `PERMISSION_CATALOG`'a `report: ['read', 'dashboard', 'export', 'export_contact', 'profit', 'audit_exports']` ve `portal` altına `report_monthly` olarak eklenir; `owner` zaten hepsini alır. Ofis şablonuna Soru 1/7/8 sonucuna göre `report.read` (+ `report.export`) eklenir. Migration'da mevcut rollere varsayılanlar yazılır.
- Excel uç noktası **ilgili liste uç noktasının modül iznini de** ister (ör. cari bakiye Excel'i = `account.read` + `report.export`). Tek bir genel "export" izniyle her listeye erişim açılmamalı.
- Maliyet sütunları satır görünüm fonksiyonundan gelir; Excel sütun listesi elle yazılırsa `view_cost` kontrolü atlanabilir — **en büyük risk**. Yetki testleri: her Excel raporu için "maliyet yetkisi olmayan dosyasında maliyet başlığı yok" testi.
- Teknisyen kapsamı: `assertCompanyUser` + modül izni; teknisyende `report.*` yok. "Performansım" ayrı uç noktada kalır.
- Portal aylık özeti kişinin bina kümesiyle süzülür (Aşama 5 kapsam kuralı); kapsam dışı bina 404. Sakin/görevli 403.
- Panel önbelleği **firma + izin kümesi** anahtarıyla tutulmalı (maliyet yetkisi olanla olmayanın yanıtı karışmasın) ya da önbellek yalnız ham sayılarda tutulup DTO her istekte süzülmeli.
- İndirme kaydı, dışa aktarma başarısız olsa da "denendi" olarak yazılmalı mı? Öneri: yalnız dosya kullanıcıya verildiğinde yazılır; arka plan işinde dosya indirildiğinde ayrıca `report.download` yazılır.

#### C.4 Riskler ve dikkat edilecekler

- **Tek doğru sayı:** panel, Excel ve liste aynı sorgu fonksiyonunu kullanmazsa sayılar ayrışır ve sahibin güveni kaybolur. Her panel sayısı için "dokununca açılan liste toplamı = panel" testi (kabul 2, 17).
- **Ciro tanımı:** Soru 2 cevabı tüm raporlarda tutarlı uygulanmalı; KDV hariç/dahil ve tevkifat ayrımı açık yazılmalı. Açılış Fişi her zaman ciro dışı.
- **Zaman dilimi:** dönem sınırları Europe/Istanbul gününe göre (`timestamptz`); ay sonu ve yaz saati yok ama yine de sınır testleri yazılmalı.
- **Arıza süreleri:** çevrimdışı gelen kayıtlarda telefon saati ile sunucu saati farkı; Aşama 12'deki "10 dakikadan fazla fark" işaretli kayıtlar ortalamaya girmeli mi? Öneri: girer ama orta değer de gösterilir; işaretli kayıt sayısı dipnotta.
- **Personel verisi:** panelde personel satırları sıralanmamalı (Aşama 12 kararı); varsayılan sıralama ada göre.
- **Kârlılık yanıltabilir:** işçilik yok (Soru 4 "Malzeme" ise), geçmiş parça maliyeti tahmini. Ekranda kalıcı bir açıklama satırı: "Kâr = gelir − malzeme maliyeti; işçilik dahil değildir."
- **Puantaj PDF'i** Aşama 12 kararlarında var, kodda uç nokta bulunamadı; Aşama 12 web ekranları `03-yapilacaklar.md`'de hâlâ açık görünüyor ama sayfalar repoda var. Durum ana oturumda netleştirilmeli.
- **Kusurdan teklif kabul oranı** (Aşama 9 raporu) için ayrı sayı bulunamadı; teklifin kusura bağlantısı varsa süzgeç olarak eklenir.
- **Excel'de formül enjeksiyonu:** `=`, `+`, `-`, `@` ile başlayan metin hücreleri (ör. müşterinin yazdığı not) Excel'de formül gibi çalışabilir. Üretici satır içi metin (`inlineStr`) yazdığı için risk düşük; yine de bu karakterlerle başlayan metinlerin başına `'` eklenmesi ve testi önerilir.

#### Uygulama notları (Aşama 13 sunucu tarafı, 17.12.2026)

Kod: `apps/api/src/reports/`, `packages/shared/src/report.ts`, migration `20261220100000_raporlar`. Tasarımdan sapmalar ve netleşen kararlar:

- **Excel satırları liste fonksiyonunu sayfa sayfa okuyarak üretilir.** C.1'de "liste servis fonksiyonları sayfasız çağrılabilecek şekilde ayrılır" deniyordu; bunun yerine her rapor tanımı (`export-defs.ts`) aynı liste servis fonksiyonunu imleçle sonuna kadar çağırır. Aynı fonksiyon ve aynı süzgeç → ekran ve dosya aynı satırlar (kabul 10); mevcut listeleri yeniden yazma riski yok. Yalnız `limit` alan personel listeleri (avans, harcama, izin) kendi üst sınırlarıyla (500) okunur.
- **Maliyet/iletişim sütunları:** sütun tanımında `cost: <izin>` / `contact` işareti vardır; izin yoksa sütun başlığıyla birlikte dosyadan çıkarılır. Değerler zaten satır görünüm fonksiyonundan (ayrı DTO) gelir; iki kat koruma. Cari bakiye dosyasında telefon/e-posta, izin yoksa veritabanından hiç okunmaz.
- **Arka plan Excel:** `report_export` işi; işçi ayrı bir zamanlayıcıyla (`ReportExportService`, 30 sn) çalışır, iş sırasında kişinin yetkisi yeniden okunur. Dosya şimdilik yerel depoda (`StorageService`; S3 sürücüsü geldiğinde aynı arayüz). Yalnız işi başlatan kişi indirir (başkasına 404); süre dolunca 410. İndirme kaydı: istek anında `report.export` (arka planda ise `async: true`, satır sayısı boş), dosya indirilince ayrıca `report.download`.
- **Çok indirme uyarısı:** son 1 saatte `report.export` + `report.pdf` sayısı 20'yi aşınca `report.audit_exports` sahiplerine zil (push metninde ad yok); aynı kişi için 24 saatte bir kez (`report.export_alert` kaydı).
- **Ciro:** "bu ay" ayın tamamıdır; ters kayıt kendi kayıt gününde düşülür; tahsilatta ters kaydedilen makbuz hiç sayılmaz (makbuz gününe göre). Kârlılıkta iş emri maliyeti teslim gününe yazılır; tek asansörlü iş emri asansöre, diğerleri "cari geneli" satırına.
- **Kârlılık izni:** `report.profit` + `stock.view_cost` + `workorder.view_cost` birlikte gerekir (biri eksikse rapor 403; kısmi görünüm yok).
- **Panel önbelleği:** süreç içi, 3 dakika, anahtar firma + dönem + ilgili izin kümesi; testte kapalı. Haftalık özet ve PDF önbelleği atlar.
- **Haftalık özet:** yalnız pazartesi 08:30'dan sonra (o gün kaçarsa o hafta gitmez); dönem geçen pazartesi–pazar; firma ayarı `reports.weeklyDigest` ile kapatılabilir; kişi "REPORT_DIGEST" bildirim kategorisinden kapatır. E-posta sağlayıcısı yoksa giden kutusunda "sağlayıcı ayarlı değil" olarak kalır.
- **Aylık özet:** portal `GET /portal/reports/monthly` yalnız bina yöneticisi kapsamı (cari yöneticisi tüm binalar); ofis tarafı önizleme/PDF ve `POST /reports/monthly-summary/email` (otomatik e-posta yok — Soru 6 "Portal"). Yanıt yalnız seçilmiş alanlardan kurulur (fiyat, borç, maliyet, iç not, telefon yok).
- **Çıkışta birim maliyet:** `OUT` ve `USAGE` satırlarında `unit_cost` boşsa malzemenin o anki alış fiyatı yazılır (yoksa boş → "maliyet eksik"). Geçmiş satırlar bugünkü alış fiyatıyla hesaplanır ve `estimated: true`.
- **Puantaj PDF'i:** `GET /attendance/summary/pdf?month=` (`attendance.read`), indirme kaydına `report.pdf` olarak geçer.
- **Ay başı özet tabloları:** taramanın o aydaki ilk çalışması yazar; tablolar değiştirilemez (tetikleyici). İlk ay için karşılaştırma "—".
- **Excel yazıcısı** `apps/api/src/common/xlsx.ts`'e taşındı: para/sayı/tarih/tarih-saat hücreleri, `= + - @` ile başlayan metne `quotePrefix` (formül çalışmaz), kontrol karakterleri temizlenir.

## Aşama 14 — Mobil uygulama (18.12.2026)

Kararlar: `docs/01-gereksinimler.md` "Aşama 14 kararları". Teknik seçimlerin gerekçesi: [ADR-0006](adr/0006-mobil-uygulama.md). Liftdesk mobil ekran görüntüleri gelmediği için ekran ayrıntıları tasarım biriminde netleşir; aşağıdaki sunucu ve veri kuralları ekranlardan bağımsızdır.

**Temel ilke:** uygulama yeni iş kuralı icat etmez. Bakım, arıza, parça talebi, iş emri, denetim, tahsilat, personel ve portal işlemleri **web'in kullandığı uçların aynısıyla** yapılır. Bu aşamada sunucuya yalnız şunlar eklenir: cihaz kaydı, saha veri paketi, işlenemeyen kayıtlar, uygulama bildirimi kanalı, hesap silme, sürüm denetimi, teknisyen kapsamı (`ASSIGNED`) ve konum işareti.

#### M.1 Yapı ve paketler

```
apps/mobile/                Expo (React Native, TypeScript strict), expo-router
  app/(auth) (field) (office) (portal)   rol tarafına göre üç ekran grubu
  src/offline/              SQLite (paket + kuyruk), dosya alanı, gönderici
  src/push/                 izin, kanal kurulumu, token kaydı
packages/shared/            mevcut: zod şemaları, izin anahtarları, saf hesaplar (+ design-tokens.ts, outbox-rules.ts)
packages/i18n/              mevcut: tr.json / en.json (yeni anahtarlar `mobile.*`)
packages/api-client/        YENİ: istek sarmalayıcı + tipler (mobil kullanır; web'in `lib/api.ts`'e geçişi ayrı iş)
```

- **Kütüphaneler** (Expo SDK ile uyumlu sürümler): expo-router, @tanstack/react-query (web'deki desen), expo-secure-store, expo-local-authentication, expo-sqlite, expo-file-system, expo-camera (QR + fener), expo-image-manipulator (fotoğraf 1600 px JPEG, web'le aynı), expo-location, expo-notifications, expo-updates, expo-background-fetch, use-intl.
- `packages/shared` içinde Node'a özgü içe aktarma (`node:*`, `crypto` vb.) yasaktır; mobil paketleyici (Metro) bunu çalıştıramaz. CI'a lint kuralı eklenir.
- Turborepo: `apps/mobile` lint, typecheck ve testleri CI'da koşar; derleme CI'da değil, EAS'ta yapılır.
- pnpm monorepo Expo'nun monorepo rehberine göre kurulur. Metro sembolik bağlantılarda sorun çıkarırsa kök `.npmrc`'de `node-linker=hoisted` değerlendirilir; bu tüm repoyu etkilediği için ayrı karar olarak yazılır.
- **Firma:** her istekte `X-Tenant` başlığı (ADR-0002). Değer derleme ayarından gelir (`EXPO_PUBLIC_TENANT=artlift`); ileride satışta giriş ekranına "firma kodu" eklenir, sunucu değişmez.
- Uygulama kimliği: iOS bundle id ve Android paket adı `tr.com.artlift.app` (mağaza kaydından sonra değiştirilemez). Görünen ad "Artlift" (alınmışsa "Artlift Asansör").
- Tasarım: web'deki token'lar (renk, boşluk, yazı boyu) `packages/shared/src/design-tokens.ts`'e saf sabit olarak taşınır; web Tailwind ayarı ve mobil aynı dosyayı okur. Yön bağımsız stil (`marginStart/End`, `paddingStart/End`) kullanılır.

#### M.2 Kimlik doğrulama ve oturum

- Mevcut mobil yol kullanılır: `X-Client: mobile` başlığıyla `POST /auth/login` token'ları gövdede döner (`auth.controller.ts`), istekler `Authorization: Bearer`. Rolün `mobile_access` bayrağı girişte zaten denetleniyor (`NO_CLIENT_ACCESS`); uygulama bu kodu "Bu hesap için mobil uygulama kapalı" metniyle gösterir. Yenilemede de bayrak yeniden denetlenir (bayrak sonradan kapatılırsa oturum düşer).
- Token'lar expo-secure-store'da (`AFTER_FIRST_UNLOCK`: arka planda gönderim yapılabilsin). Erişim token'ı yalnız bellekte; yenileme `packages/api-client`'ta **tek uçuş** (aynı anda 5 istek 401 alırsa tek yenileme yapılır; dönüşümlü token'ın 30 sn tolerans kuralı ADR-0003'te).
- **Yüz/parmak izi:** uygulama içi kilit (expo-local-authentication). Açılınca token okunur; sunucuya biyometrik bilgi gitmez. Kapatılabilir.
- **Oturum 30 gün** (mevcut). Süre dolunca veya kişi şifresini sıfırlayınca yalnız yeniden giriş istenir; telefondaki veri **silinmez** (aynı kişi girerse bekleyen kayıtlar gönderilmeye devam eder).
- **Telefondaki veriyi silme sinyali:** `session` tablosuna `revoke_reason` eklenir: `LOGOUT`, `PASSWORD_CHANGE`, `REUSE_DETECTED`, `ADMIN` (yönetici "tüm oturumları kapat"), `USER_ARCHIVED`, `ACCOUNT_DELETED`, `MOBILE_ACCESS_OFF`. Yenileme isteği oturum `ADMIN`/`USER_ARCHIVED`/`ACCOUNT_DELETED` ile kapatılmışsa 401 `SESSION_WIPE` döner; uygulama indirilen paketi, kuyruğu ve dosyaları siler, giriş ekranına döner. Diğer sebeplerde 401 `UNAUTHORIZED` (yalnız yeniden giriş). Pasife alınan kişinin oturumu her istekte zaten düşüyor; o yanıt da `SESSION_WIPE` olur.
- **Çıkış:** kuyrukta kayıt varsa uygulama uyarır ve ikinci onay ister (kabul 8). Çıkışta `POST /auth/logout` + cihazın bildirim kaydı kapatılır. Aynı telefonda **başka kişi** giriş yaparsa önceki kişinin yerel verisi silinir (bekleyen kayıt varsa aynı uyarı).
- **Hem personel hem müşteri rolü olan kişi:** `GET /me` her iki tarafı döner; uygulama girişte taraf seçtirir, seçim yalnız ekranı belirler. Sunucu her istekte izin + kapsamı ayrıca denetler (istemciye güvenilmez).

#### M.3 Çevrimdışı veri ve gönderim kuyruğu

**İndirilen paket (yalnız teknisyen):**
- `GET /field/sync` → kişinin bugünkü saha paketi; `ETag` ile (değişmemişse 304). İçerik: bu ayın bakımları (`maintenance.assigned_technician_id` = kişi veya kişinin başlattığı), kişiye atanmış açık arızalar, ekibinde olduğu açık iş emirleri ve adımları, denetim randevuları, bu kayıtların asansör özetleri (kod, ad, bina adı, adres, konum, tahrik tipi, bina yöneticisinin adı ve telefonu), firma kontrol listesi şablonları (bakım, arıza, iş emri adım ve denetim şablonları), kişinin araç stoğu (fiyatsız), `payment.collect` varsa paketteki carilerin açık bakiyesi (`balanceAsOf` zamanıyla). Havuzdaki arızalar pakete **girmez** (çekim ister).
- `GET /field/sync/catalog` → malzeme kataloğu (kod, ad, birim; **fiyat ve maliyet yok**), ayrı ETag (seyrek değişir, büyük olabilir).
- Paket görünümleri ayrı dosyadadır (`apps/api/src/field/sync.views.ts`); mevcut görünüm fonksiyonları yeniden kullanılmaz, alanlar tek tek seçilir. İçerik testi: yanıt JSON'unda hiçbir düzeyde `price`, `cost`, `amount`, `unitCost`, `note` (iç not) anahtarı yoktur (bakiye hariç, o da yalnız `payment.collect` ile).
- Kapsamdan çıkan kayıt bir sonraki pakette yoktur; uygulama paketi bütün olarak değiştirdiği için ayrı "silinenler" listesi gerekmez (ADR-0006).
- Yenileme: açılışta, ön plandayken 15 dk'da bir, elle çekerek yenileme ve sistemin verdiği arka plan fırsatında. Ekranda "Son güncelleme: 08:12".

**Gönderim kuyruğu (telefonda, SQLite):**
- Satır: `client_id` (UUIDv7, telefonda üretilir), tür, HTTP yöntemi + yol, JSON gövde, dosya yolları, oluşturma anı, deneme sayısı, son hata kodu, durum (`PENDING`/`SENDING`/`SENT`/`UNPROCESSED`). Dosyalar `documentDirectory/outbox/<client_id>/` altında; gönderilince silinir. Kamera görüntüsü galeriye yazılmaz.
- **Sıra korunur:** kuyruk tek tek ve oluşturma sırasıyla gönderilir (ör. parça talebi kapanıştan önce). Paralel gönderim yok; bugünkü hacimde gerek yok.
- Her gönderimde `sentAt` (telefon saati; Aşama 12 deseni) ve mevcut tekilleştirme alanları (`clientId` / `client_request_id`) aynen yollanır; aynı kayıt ikinci kez yazılmaz.
- **Yanıt sınıflandırması** (`packages/shared/src/outbox-rules.ts`, saf fonksiyon; web kuyruğu da ileride kullanır):
  | Yanıt | Ne olur |
  |---|---|
  | 2xx | Gönderildi; dosyalar silinir |
  | Ağ hatası, zaman aşımı, 408, 429, 5xx | Kuyruk durur, artan aralıkla (30 sn → 15 dk) tekrar denenir |
  | 401 | Token yenilenir, tekrar denenir; `SESSION_WIPE` gelirse yerel veri silinir |
  | 400, 403, 404, 409, 410, 422 | **İşlenemedi:** kayıt ham hâliyle `POST /field/unprocessed`'e gönderilir (M.4), telefonda "işlenemedi" olarak kalır, kuyruk sıradakine geçer |
- **İşlenemedi sebebi teknisyene gösterilir** (kullanıcı denemesi 18.12.2026): satırda sunucunun hata metni anahtarı (`errors.*`) ve parametreleri (ör. uzaklık/sınır) da saklanır. Form çıkışında (bakım/arıza kapatma, parça talebi) uygulama gönderimi en çok 8 sn bekler ve sonucu söyler: gönderildi / telefonda bekliyor / işlenemedi + sebep + "ofise iletildi". İlgili bakım/arıza/iş emri ekranında ve Gönderimler'de kırmızı bantla kalır (aynı işlem yeniden gönderilince veya kayıt listeden kaldırılınca kalkar).
- **Döngü koruması:** "Şimdi gönder" dahil hiçbir tetik aynı kaydı 10 sn içinde ikinci kez göndermez; ofise iletme denemesi için de aynı alt sınır. Böylece bir ekran döngüsü sunucuya art arda istek atamaz.
- **Bugün listesi yerel güncellenir:** kuyrukta bekleyen ya da paketten sonra gönderilmiş işlem (başlatma, tamamlama, varış, kapatma) listeye hemen yansır; bir kayıt gönderilince paket hemen yeniden istenir (ETag'li).
- Uygulama her bağlantıda cihaz kaydını günceller (M.5): bekleyen kayıt sayısı ve en eski bekleyen kaydın zamanı. Ofis personel listesi bunu gösterir (kabul 9).
- **12 saat hatırlatması** telefonda yerel bildirimdir (çekim olmasa da çalışır): en eski bekleyen kayıttan 12 saat sonra bir kez "3 kayıt hâlâ gönderilmedi, çekimli bir yerde uygulamayı açın".
- **Çekim isteyen işlemler** (havuzdan üstlenme, yeni arıza açma, ofis ve müşteri ekranları, ödeme) kuyruğa girmez; çekim yokken düğme sönük ve sebebi yazılı.
- Uygulama güncellemesi yerel veritabanını silmez; şema değişikliği uygulama içi sürüm numaralı geçişle yapılır.

**Konum kuralı (son 10 dakika):**
- Konum yalnız uygulama açıkken ve yalnız iş anlarında alınır (QR, başlat, varış, günü başlat/bitir). Arka planda konum izni istenmez.
- Uygulama son alınan konumu zamanıyla bellekte tutar. İş anında 15 sn içinde konum alınamazsa ve son konum **10 dakikadan yeni** ise o kullanılır.
- İsteklerdeki konum nesnesi genişler (`packages/shared`): `{ latitude, longitude, accuracy?, capturedAt?, source?: 'LIVE' | 'PREVIOUS' }`. Sunucu `PREVIOUS` konumu yalnız `capturedAt`, işlem anından (`at`/`sentAt`) en çok 10 dk önceyse kabul eder; daha eskiyse konum yokmuş gibi davranır (mevcut "konum zorunlu" kuralı aynen işler). Mesafe denetimi (`field/site-check.ts`) değişmez.
- Saklama: konum tutan dört tabloya (`maintenance`, `fault`, `work_order_entry`, `attendance_event`) `location_source` (`LIVE`/`PREVIOUS`, boş = eski kayıt) ve `location_captured_at` eklenir. Ofis ekranında "önceki konum" rozeti.

#### M.4 İşlenemeyen saha kayıtları

- Tablo **`field_unprocessed`**: `id`, `tenant_id`, `user_id` (gönderen), `device_id?`, `client_id` (firma içinde tekil; tekrar gönderim ikinci satır yazmaz), `action` (ör. `MAINTENANCE_COMPLETE`, `FAULT_COMPLETE`, `FAULT_PART_REQUEST`, `WORK_ORDER_ENTRY`, `INSPECTION_RECORD`, `PAYMENT_FIELD`, `ATTENDANCE`, `EXPENSE`, `ASSET_SIGNATURE`), `method`, `path`, `target_type?` + `target_id?` (yoldan çözülen kayıt), `payload` (jsonb, gönderilen gövde), `file_ids` (yüklenen fotoğraf/imza), `error_status` (HTTP kodu), `error_code` (ör. `MAINTENANCE_SKIPPED`), `occurred_at` (telefondaki işlem anı), `received_at`, `status` (`OPEN`/`LINKED`/`CLOSED`), `resolved_by_id`, `resolved_at`, `resolution_note`, `linked_type?` + `linked_id?`, `created_at`. Silme yok; çözüm `audit_log`'a yazılır.
- `POST /field/unprocessed` (çok parçalı; JSON + en fazla 10 dosya): herhangi bir saha izni olan personel yalnız **kendi** kaydını yazar. Yazılınca `field.unprocessed` sahiplerine `field.unprocessed_created` bildirimi (`OFFICE_ALERTS`; push metninde kişi adı yok).
- Ofis ekranı: liste (açık/çözülmüş), ayrıntı (gövde okunur biçimde: tarih, asansör, kontrol listesi, parçalar, not + fotoğraflar), iki eylem:
  - **Kayda bağla:** ofis hedef kaydı seçer (aynı tür: bakım, arıza, iş emri…). Dosyalar ve form özeti hedef kaydın geçmişine **ek kayıt** olarak iliştirilir (iş emrinde mevcut `ADDENDUM`, diğerlerinde `audit_log` + dosya bağlantısı). İş kuralı yeniden çalıştırılmaz (bakım tamamlanmaz, stok düşülmez); gerekiyorsa ofis bunu ilgili ekrandan elle yapar. Bu, ilk sürüm için bilinçli sadeliktir.
  - **Kapat:** gerekçe zorunlu (≥3 karakter).
- Teknisyen kendi işlenemeyen kayıtlarının durumunu `GET /field/unprocessed?mine=1` ile görür (telefondaki "Bekleyen gönderimler" ekranı çözüldü/kapatıldı bilgisini buradan alır).
- İzin: **`field.unprocessed`** (`PERMISSION_CATALOG`'a `field: ['unprocessed']`); varsayılan Ofis ve Yetkili, migration'la mevcut rollere eklenir. Teknisyen ofis listesine 403 alır.

#### M.5 Uygulama bildirimi (push)

**Cihaz tablosu `mobile_device`:** `id`, `tenant_id`, `user_id`, `session_id` (aktif oturum), `installation_id` (uygulamanın ilk kurulumda ürettiği UUID; `(tenant_id, installation_id)` tekil), `platform` (`IOS`/`ANDROID`), `app_version`, `os_version`, `model`, `push_provider` (`EXPO`), `push_token?` (Expo token), `native_token?` (FCM/APNs token; sağlayıcı değişirse kullanılır), `push_status` (`GRANTED`/`DENIED`/`NOT_ASKED`/`UNSUPPORTED`), `critical_alerts` (iOS kritik uyarı izni verildi mi), `dnd_override` (Android "Acil arızalar" kanalı rahatsız etme modunu aşabiliyor mu), `pending_count`, `oldest_pending_at`, `last_seen_at`, `revoked_at`, `revoke_reason`, `created_at`, `updated_at`.
- `PUT /mobile/devices/:installationId` hem kayıt hem "nabız"dır (açılışta, bildirim izni değişince, her bağlantıda). Aynı kurulum başka kişiyle girilirse satır yeni kişiye geçer, eski kişinin bildirimi kesilir. Çıkışta `POST /mobile/devices/:installationId/unregister`.
- Bildirim yalnız **oturumu açık** cihaza gider (`session_id` aktif oturuma bağlı); oturum kapanınca o telefona bildirim gitmez.
- `UNSUPPORTED`: Google servisi olmayan Android (token alınamadı).

**Giden kutusu (Aşama 11) değişiklikleri:**
- `MessageChannel` enum'una **`APP`** eklenir. Mesajın `to` alanı `mobile_device.id`'dir (web'de `push_subscription.id` olduğu gibi). `MessageWorker` içine `deliverApp` eklenir: `MobilePushProvider` (`expo` | `fake` | `none`; `MOBILE_PUSH_PROVIDER`) ile gönderir. Sağlayıcı yoksa `SKIPPED / PROVIDER_NOT_CONFIGURED` (mevcut desen).
- Expo "bilet" döner; teslim sonucu ("makbuz") 15 dk sonra toplu sorgulanır (mesaj işçisiyle aynı zamanlayıcı). `DeviceNotRegistered` gelirse cihazın `push_token`'ı boşaltılır, `push_status = NOT_ASKED` olur (telefon açılınca yeniden kaydolur).
- Gönderilen yük: başlık (firma adı), gövde (adsız/fiyatsız metin; Aşama 11 kuralı), `data: { url, notificationId, type }`, `badge` (kişinin okunmamış zil bildirimi sayısı, gönderim anında), Android `channelId`, `priority: high` (acilde), iOS `interruptionLevel` (`time-sensitive`; cihazda `critical_alerts` varsa mahsur kalmada `critical` + kritik ses). Alan adları Expo belgesinden doğrulanır.
- **Android kanalları** uygulama açılışında kurulur ve kategori adlarıyla birebir eşleşir: `urgent_faults` (en yüksek önem, alarm sesi, rahatsız etme izni istenir), `new_faults`, `my_work`, `office_alerts`, `customer_updates`, `customer_urgent`. Eşleme `packages/shared` `notificationCategory` fonksiyonundan.

**Personel bildirimleri** (`messaging/outbox.ts` `notifyUsers`):
- Zil satırı yazıldıktan sonra kişinin `push_status = GRANTED` ve oturumu açık cihazlarına `APP` mesajı yazılır; tercih (`notification_preference`, kanal `PUSH`) ve kilitli kategori kuralları aynen geçerlidir. Kişi için tek "anlık bildirim" tercihi vardır, web ve uygulama ayrı ayrı açılıp kapanmaz.
- **Çift bildirim önleme:** kişinin en az bir etkin uygulama cihazı varsa, `form_factor = MOBILE` olan **web** aboneliklerine personel bildirimi gönderilmez; masaüstü tarayıcıya gider. `push_subscription.form_factor` (`MOBILE`/`DESKTOP`) yeni sütundur; abonelikte tarayıcı bilgisinden hesaplanır, mevcut satırlar migration'da aynı kuralla doldurulur.
- **Google servisi olmayan telefon (Karar 8):** etkin cihazlarının hepsi `UNSUPPORTED` olan ve web aboneliği de olmayan kişiye, mahsur kalma ve kendisine atanan acil arızada **mesai içinde de** SMS gider (`FAULT_TRAPPED` / `FAULT_ON_CALL` metinleri). Yardımcı: `usersWithoutPush(tx, ids)`.
- Personel listesi özeti (`GET /push-subscriptions/summary`) genişler: kişi başına uygulama sürümü, son görülme, bildirim durumu (açık / kapalı / desteklenmiyor), kritik uyarı/rahatsız etme izni, bekleyen kayıt sayısı. Ofis "Telefonlar" listesi bu uçtan beslenir (`user.read`).

**Müşteri bildirimleri (yeni):**
- Müşteri tarafı olaylar da `notification` satırı olarak yazılır (uygulamada zil listesi ve rozet sayısı bundan) ve aynı yoldan `APP` mesajı üretir. Yeni zil türleri: `portal.fault_received`, `portal.fault_on_the_way`, `portal.fault_closed`, `portal.maintenance_done`, `portal.quote_sent`, `portal.parts_approval_needed`, `portal.work_order_customer_wait`, `portal.work_order_delivered`, `portal.label_due`, `portal.inspection_appointment`, `portal.registration_approved`, `portal.registration_rejected`, `portal.registration_pending`, `portal.payment_receipt`.
- Alıcılar mevcut portal kapsamından hesaplanır (`PortalScope`): teklif/parça onayı/iş emri/denetim/makbuz → ilgili `portal.*` iznine sahip bina/cari yöneticileri; arıza olayları → bildiren kişi + bina yöneticileri (kabul tablosu `docs/01` B.5). Sakin ve görevli yalnız kendi bildirdiği arızanın olaylarını alır.
- Yeni kategoriler (`NOTIFICATION_CATEGORIES`): `CUSTOMER_UPDATES` (müşteri, kapatılabilir) ve `CUSTOMER_URGENT` (yalnız "ekip yolda", kilitli).
- **Sessiz saat:** müşteriye giden acil olmayan `APP` mesajına mevcut `notBefore` kuralı uygulanır (bugün yalnız SMS/WhatsApp'a uygulanıyor). "Ekip yolda" acildir, hemen gider (kabul 14).
- **Karar 6 anahtarı:** `tenant.settings.messaging.skipSmsWhenPush` (varsayılan `false`), mevcut `PUT /settings/messaging` ile. Açıkken, müşteri SMS'i yazılırken aynı telefon numarasına sahip, kapsamı tutan, `GRANTED` cihazı olan ve kategoriyi kapatmamış portal kullanıcısı varsa SMS satırı `SKIPPED` + `skip_reason = APP_PUSH_ACTIVE` olarak yazılır (mesaj geçmişinde görünür). **Acil müşteri SMS'leri hiçbir zaman atlanmaz.**
- Ayarlar > Mesajlar ekranındaki "uygulamayı kullanan yönetici sayısı" sayımı `mobile_device` + portal rol atamasından hesaplanır.

#### M.6 Hesap silme

- **`GET /me/delete-account`** → ön bilgi: `{ mode: 'ANONYMIZE' | 'REQUEST', warnings: ['LAST_MANAGER' …] }`. Tek onaylı bina yöneticisi ise `LAST_MANAGER` (kabul 18).
- **`POST /me/delete-account`** (gövde: şifre; iki adımlı doğrulama açıksa kod):
  - **Müşteri tarafı kişi (yalnız müşteri rolleri):** tek işlemde anonimleştirme — ad "Silinmiş", soyad "kullanıcı", telefon `deleted:<kullanıcı id>` (biçim dışı ve tekil; numara serbest kalır, aynı telefonla yeniden kayıt olunabilir), e-posta boş, şifre özeti rastgele, iki adımlı doğrulama silinir, `status = INACTIVE`, `archived_at` dolu, rol atamaları arşivlenir, tüm oturumlar `ACCOUNT_DELETED` ile kapanır, cihaz ve web abonelikleri iptal, bildirim tercihleri olduğu gibi kalır. Kişinin bildirdiği arızalarda `fault.reporter_name` "Silinmiş kullanıcı", `fault.reporter_phone` boş yapılır; `message.recipient` alanındaki numara/adres maskelenir (Aşama 11 KVKK notu). İş kayıtları silinmez. `audit_log`'a `user.self_deleted` (önce/sonra kişisel alan içermez). `LAST_MANAGER` ise `portal.manage` sahiplerine `portal.manager_left` bildirimi.
  - **Personel (şirket rolü olan herkes):** veri değişmez; `account_deletion_request` satırı açılır ve `user.archive` sahiplerine `user.deletion_requested` bildirimi gider. Yanıt `{ mode: 'REQUEST' }`; ekran "yasal saklama süreleri nedeniyle hemen silinmez" metnini gösterir.
- Tablo **`account_deletion_request`**: `id`, `tenant_id`, `user_id`, `source` (`APP`/`WEB`), `status` (`OPEN`/`DONE`/`REJECTED`), `handled_by_id`, `handled_at`, `note`, `created_at`. Ofis uçları: `GET /account-deletion-requests`, `POST /account-deletion-requests/:id/resolve` (`{ status, note }`), izin `user.archive`. Personelin fiilî silinmesi mevcut arşiv akışıyla + saklama süresi dolunca anonimleştirme (süre avukat teyidine bağlı; bu aşamada otomatik silme yok).
- **Herkese açık sayfa** (Google şartı): web'de `/hesap-silme` — ne silinir, ne saklanır, nasıl yapılır; giriş yapan kişi aynı uçla siler veya talep açar. Mağaza kayıtlarında bu adres verilir.

#### M.7 Sürüm denetimi, bağlantılar, güncelleme

- Uygulama her istekte `X-App-Version` (ör. `1.2.0`) ve `X-App-Platform` (`ios`/`android`) yollar.
- `AppVersionGuard`: `X-Client: mobile` isteklerinde sürüm `MOBILE_MIN_VERSION`'dan eskiyse 426 `APP_UPDATE_REQUIRED` (`meta: { minVersion, storeUrl }`). **Muaf uçlar** `@AllowOutdatedApp()` ile işaretlenir: `auth/*`, `mobile/devices/*`, `field/unprocessed`, ve kuyruğa giren tüm saha gönderim uçları (bakım/arıza tamamlama, parça talebi, iş emri kaydı, denetim kaydı, sahadan tahsilat, giriş-çıkış, harcama, zimmet imzası). Böylece eski sürüm bekleyen kaydını gönderir ama yeni iş başlatamaz (kabul 19).
- `GET /public/mobile/config` (oturumsuz): `{ minVersion, latestVersion, storeUrls, webUrl }`; uygulama açılışta bakar.
- **Uygulama bağlantıları:** web, `/.well-known/apple-app-site-association` ve `/.well-known/assetlinks.json` dosyalarını sunar (Next.js rotası; içerik ortam değişkenlerinden). Uygulamada açılan yollar: `/q/*` (asansör QR'ı; mevcut etiketler değişmez), `/f/*`, `/field/*`, `/portal/*`, bildirim adresleri (`pushUrl`). Uygulama yüklü değilse aynı adres web'de açılır; `/q/*` sayfasına "Uygulamayı indir" bağlantıları eklenir (oturumsuz kişiye yine yalnız firma adı ve telefonu). Alan adı bugün `panel.artlift.com.tr`; portal alt alan adı açılınca o da eklenir.
- **Havadan güncelleme:** EAS Update, kanallar `preview` (iç deneme) ve `production`. `runtimeVersion` politikası `fingerprint`: yerel modül değişince havadan güncelleme o sürüme gitmez, mağaza sürümü gerekir.

#### M.8 Teknisyen kapsamı (`ASSIGNED`) ve yetki kuralları

- Mimari §6'da "mobil aşamasında bağlanacak" denen cari/bina/asansör okuma kapsamı bu aşamada uygulanır. Hazır **Teknisyen** rolünün atamaları migration'la `TENANT` → `ASSIGNED` yapılır; yeni teknisyen ataması varsayılan `ASSIGNED`.
- `ASSIGNED` kişinin okuyabildiği asansörler (tek yardımcı: `assignedElevatorIds(tx, userId)`): bakım teknisyeni veya arıza teknisyeni olduğu asansörler ∪ bu ay bakımı kendisine atanmış olanlar ∪ kendisine atanmış açık arızaların asansörleri ∪ havuzdaki açık arızaların asansörleri (arıza açıkken) ∪ ekibinde olduğu açık iş emirlerinin asansörleri ∪ denetim randevusu olanlar. Bina ve cari okumaları bu asansörlerin bina/carisiyle sınırlanır. Liste sorgularına süzgeç, tekil isteğe kapsam dışıysa **404** (kaydın varlığı sızmaz).
- Ar-Ge tur 8 (22.12.2026): `ASSIGNED` kişide `GET /customers` ve `GET /elevators` liste uçları arama ister: `q` en az 2 harf değilse `400 SEARCH_REQUIRED` (`requireScopedSearch`, `field/assigned-scope.ts`). `GET /elevators` için `buildingId` veya `customerId` ile daraltılmış istek istisnadır. Tekil okuma, `by-code` ve `GET /search` değişmez. `GET /me` yanıtında `dataScope` (`TENANT` | `ASSIGNED`) döner; web `ASSIGNED` kişiye `/customers` ve `/elevators` liste sayfalarında yetki uyarısı gösterir (yalnız görünüm, asıl kontrol sunucuda).
- QR okutma (`GET /elevators/by-code/:code`) da aynı kapsama tabidir: kapsam dışı asansör 404 döner, uygulama "Bu asansör size atanmamış veya bulunamadı" der (varlığı ayrıca sızdırılmaz); havuzda açık arızası varsa açılır.
- Ofis ve yetkili uygulamada web'in uçlarını aynı izinlerle kullanır; mobil özel izin yoktur. Teknisyen ofis uçlarına (parça talebi fiyatlama, müşteri adına onay, işlenemeyen kayıtlar) 403 alır.
- Yeni tabloların hepsinde `tenant_id` + RLS; sorgular `PrismaService.tx(tenantId, …)` içinden. `mobile_device.push_token` ve `native_token` hiçbir yanıtta dönmez.
- Müşteri tarafı kişi yalnız `/portal/*`, `/me/*`, `/notifications/*`, `/mobile/devices/*` uçlarını kullanır (Aşama 5 kuralı aynen).

#### M.9 Yeni ve değişen API uçları

| Uç | İzin / kim | Not |
|---|---|---|
| `GET /public/mobile/config` | Oturumsuz | En düşük sürüm, mağaza bağlantıları |
| `PUT /mobile/devices/:installationId` | Giriş yapmış herkes (kendi cihazı) | Kayıt + nabız (bildirim durumu, sürüm, bekleyen kayıt) |
| `POST /mobile/devices/:installationId/unregister` | Kendi cihazı | Çıkışta |
| `GET /field/sync` | `maintenance.perform` veya `fault.claim` veya `workorder.perform` veya `inspection.record` | Saha paketi, ETag, fiyatsız |
| `GET /field/sync/catalog` | Aynı | Fiyatsız malzeme kataloğu, ETag |
| `POST /field/unprocessed` | Saha izni olan personel (kendi kaydı) | Çok parçalı, `clientId` tekil |
| `GET /field/unprocessed` | `field.unprocessed`; `?mine=1` ile kişinin kendisi | Liste |
| `GET /field/unprocessed/:id` | `field.unprocessed` veya gönderen | Ayrıntı + dosyalar |
| `POST /field/unprocessed/:id/link` | `field.unprocessed` | Hedef kayda ek olarak bağla |
| `POST /field/unprocessed/:id/close` | `field.unprocessed` | Gerekçe zorunlu |
| `GET /me/delete-account` | Giriş yapmış herkes | Ön bilgi ve uyarılar |
| `POST /me/delete-account` | Giriş yapmış herkes | Müşteri: anonimleştirme; personel: talep |
| `GET /account-deletion-requests` | `user.archive` | Personel silme talepleri |
| `POST /account-deletion-requests/:id/resolve` | `user.archive` | Sonuçlandır |
| `GET /push-subscriptions/summary` (değişir) | Mevcut | + uygulama sürümü, son görülme, bekleyen kayıt, izinler |
| `PUT /settings/messaging` (değişir) | `message.settings` | + `skipSmsWhenPush` |
| `POST /auth/refresh` (değişir) | — | Silme sinyali `SESSION_WIPE` |
| Web: `/.well-known/apple-app-site-association`, `/.well-known/assetlinks.json`, `/hesap-silme` | Oturumsuz | Uygulama bağlantıları, hesap silme sayfası |

Tüm uçlar OpenAPI'ye girer (mimari §8'deki "mobil istemci ihtiyacı doğduğunda" koşulu bu aşamada gerçekleşti); `packages/api-client` tipleri zod şemalarından türetilir.

#### M.9a Tur 6 eklemeleri (19.12.2026)
- Saha paketi (`/field/sync`, `syncFaultView(f, userId)`): her arızada `reporterName`, `reporterPhone` ve `partRequests` (kimlik, durum, tarih, `mine`, kalemler; fiyat ve talep notu YOK). Yeni tablo yok.
- İmza: telefonda çizgi listesi (`Draft.signature`), gönderimde yerel modülsüz PNG (`apps/mobile/src/lib/signature-png.ts`, sabit Huffman deflate), çok parçalı gövdede `signature` alanı (web ile aynı uç).
- Kuyruk: mesai `ATTENDANCE` (`/attendance/events`, gönderimde `sentAt` eklenir), tahsilat `PAYMENT_FIELD` (`/payments`, aynı `clientId`), parça talebi geri çekme `OTHER`. `formatPhone` ortak pakete taşındı (`packages/shared/src/phone.ts`).

#### M.10 Veri modeli değişiklikleri (tek migration: `…_mobil`)

| Değişiklik | Tür |
|---|---|
| `mobile_device` | Yeni tablo (M.5) |
| `field_unprocessed` | Yeni tablo (M.4) |
| `account_deletion_request` | Yeni tablo (M.6) |
| `session.revoke_reason` | Yeni sütun (mevcut iptal noktaları sebebi yazar) |
| `push_subscription.form_factor` | Yeni sütun (`MOBILE`/`DESKTOP`, geriye dönük doldurulur) |
| `MessageChannel` + `APP` | Enum değeri |
| `maintenance`, `fault`, `work_order_entry`, `attendance_event`: `location_source`, `location_captured_at` | Yeni sütunlar (boş olabilir) |
| `role_assignment`: hazır Teknisyen rolünün atamaları `ASSIGNED` | Veri geçişi |
| `field.unprocessed` izni Ofis ve Yetkili rollerine | Veri geçişi |
| `tenant.settings.messaging.skipSmsWhenPush` (false) | Ayar (zod varsayılanı) |
| `NOTIFICATION_CATEGORIES` + `CUSTOMER_UPDATES`, `CUSTOMER_URGENT`; yeni zil türleri (`portal.*`, `field.unprocessed_created`, `portal.manager_left`, `user.deletion_requested`) | `packages/shared` + çeviriler |

Hepsi `tenant_id` + RLS politikası + `created_at`/`updated_at`; kayıt silinmez.

#### M.11 Test stratejisi

- **API (Vitest + Supertest + gerçek PostgreSQL), zorunlu yetki testleri:** teknisyen kapsam dışı asansör/bina/cari için 404 ve paketinde o asansör yok (kabul 12); teknisyen `field/unprocessed` listesine, parça talebi fiyatlama ve müşteri adına onay uçlarına 403 (kabul 21); sakin teklif bildirimi almaz; `mobile_access` kapalı rol giremez ve yenileyemez (kabul 11); başka firmanın cihazı/işlenemeyen kaydı görünmez (RLS).
- **İçerik testleri:** saha paketi ve katalogda fiyat/maliyet/iç not anahtarı yok (derin tarama, kabul 3); müşteri bildirim gövdesinde ad, telefon, tutar yok (kabul 15).
- **Akış testleri:** aynı `clientId` ile iki gönderim tek kayıt (kabul 4); yönetici oturum kapatınca yenileme `SESSION_WIPE`, şifre sıfırlamada değil (kabul 10); eski sürüm 426 alır ama saha gönderim ucu kabul eder (kabul 19); 11 dk önceki `PREVIOUS` konum yok sayılır, 6 dk önceki kabul edilir (kabul 5); hesap silme anonimleştirir ve aynı telefonla yeniden kayıt olunur (kabul 17), son yönetici uyarısı (kabul 18); `notifyUsers` uygulama cihazı olan kişinin mobil web aboneliğine göndermez (kabul 2); sessiz saatte müşteri bildirimi 08:30'a ertelenir, "ekip yolda" hemen (kabul 14); `skipSmsWhenPush` açıkken SMS `APP_PUSH_ACTIVE` ile atlanır, acil SMS atlanmaz; `UNSUPPORTED` cihazlı teknisyene mesai içinde mahsur SMS'i; sahte Expo sağlayıcısında `DeviceNotRegistered` token'ı boşaltır.
- **`packages/shared` birim testleri:** `outbox-rules.ts` (yanıt sınıflandırması), konum tazelik fonksiyonu, kategori → Android kanalı eşlemesi.
- **Mobil (jest-expo + React Native Testing Library):** kuyruk sırası ve tekrar deneme, işlenemedi yolu, `SESSION_WIPE`'ta yerel verinin silinmesi, çıkış uyarısı, fiyat alanının hiçbir ekranda olmaması (anlık görüntü).
- **Gerçek cihaz kontrol listesi** (her mağaza sürümünden önce, bir iPhone + bir Android): uçak modunda bakım/arıza/parça talebi/tahsilat, kilitli telefonda mahsur kalma bildirimi ve rahatsız etme modu, QR + fener, galeride fotoğraf olmaması (kabul 1, 4, 5, 10, 22). Otomatik uçtan uca (Maestro) ilk sürümde isteğe bağlıdır.

#### M.12 Derleme, yayın ve gizli anahtarlar

- **EAS profilleri** (`apps/mobile/eas.json`): `development` (geliştirici derlemesi), `preview` (iç dağıtım / TestFlight / Google iç test, test sunucusuna bağlı), `production` (mağaza). Gönderim `eas submit`. Derlemeyi ekip başlatır; GitHub'dan elle tetiklenen iş akışı isteğe bağlı (`EXPO_TOKEN`).
- **Kimlik bilgileri EAS'ta tutulur, repoya girmez:** Apple dağıtım sertifikası ve profil (EAS üretir), **APNs anahtarı (.p8)**, App Store Connect API anahtarı, Google Play hizmet hesabı JSON'u (gönderim için), **FCM v1 hizmet hesabı** (Android bildirimi için Expo'ya yüklenir), Android imza anahtarı (EAS üretir ve saklar; kaybı uygulamanın güncellenememesi demektir, EAS'tan bir yedeği sahibin şifreli kasasına alınır).
- **Sunucu ortam değişkenleri** (`apps/api/.env.example` güncellenir): `MOBILE_PUSH_PROVIDER` (`expo` | `fake` | `none`), `EXPO_ACCESS_TOKEN` (gizli; Expo "push güvenliği" açık), `MOBILE_MIN_VERSION`, `MOBILE_LATEST_VERSION`, `MOBILE_IOS_STORE_URL`, `MOBILE_ANDROID_STORE_URL`. Gizli olan yalnız `EXPO_ACCESS_TOKEN`; GitHub gizli ayarından `.env.runtime`'a yazılır (Verimor şifresi deseni).
- **Web ortam değişkenleri** (`apps/web/.env.example`): `APPLE_TEAM_ID`, `MOBILE_BUNDLE_ID` (`tr.com.artlift.app`), `ANDROID_CERT_SHA256` (assetlinks için; gizli değil).
- **Mobil ortam değişkenleri** (`apps/mobile/.env.example`, yeni): `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_WEB_URL`, `EXPO_PUBLIC_TENANT`. `EXPO_PUBLIC_*` değerleri uygulamanın içine gömülür; **gizli değer konmaz**.
- Hata kayıt servisi (ör. Sentry) ilk sürümde yok; eklenirse kişisel veri göndermeyecek şekilde ayarlanır ve mağaza gizlilik formlarına eklenir.

#### M.13 Riskler ve dikkat

- **Apple incelemesi:** yalnız çalışan uygulaması reddi riski tek uygulamayla azaltıldı; red gelirse yedek yol personel tarafının Apple Business Manager ile özel dağıtımı. İnceleme ekibine test firmasında teknisyen ve bina yöneticisi deneme hesabı verilir; canlı müşteri verisi gösterilmez.
- **Kritik uyarı izni** onaylanmayabilir; o durumda `time-sensitive` + mevcut SMS emniyeti (Aşama 11) yeterli kabul edilir.
- **iOS arka plan:** gönderim ve paket yenileme garanti değil; "çekimli yerde uygulamayı açın" hatırlatması ve ofisin bekleyen kayıt görünürlüğü bu yüzden var.
- **Expo bağımlılığı ve yurt dışı aktarım:** bildirim içeriği adsız/fiyatsız; aydınlatma metnine yurt dışı aktarım maddesi (avukat). Expo'dan çıkış yolu `native_token` ile hazır.
- **`ASSIGNED` geçişi web saha ekranlarını da etkiler:** teknisyenin bugün gördüğü bazı asansör kartları kapanır (kural gereği). Geçiş öncesi test sunucusunda teknisyen hesabıyla bakım/arıza/iş emri/denetim akışları denenmeli.
- **Mağaza gizlilik beyanları** (Apple "uygulama gizliliği", Google "veri güvenliği"): ad, telefon, e-posta, konum (yalnız iş anında), fotoğraf, imza, cihaz bildirim kimliği. Konum/kamera/bildirim izin metinleri tr/en çeviri dosyasından ve neden istendiğini açıkça yazar.
- **Ödeme:** fiziksel hizmet olduğu için uygulama içi satın alma gerekmez; iyzico sayfası uygulama içi tarayıcıda açılır, kart bilgisi uygulamaya girmez.
- Google kişisel geliştirici hesabında yayından önce kapalı test şartı (bugün 12 test kullanıcısı / 14 gün) vardır, kuruluş hesabında yoktur; hesap açılırken güncel kural teyit edilir.

## Aşama 15 — Canlıya geçiş (18.12.2026)

Kararlar ve kabul kriterleri: `docs/01-gereksinimler.md` "Aşama 15 kararları". Bu bölüm §12'deki yedek ve yayın düzenini değiştirir (çelişkide bu bölüm geçerlidir).

### 15.1 Sunucudaki dizinler

| Yol (sunucu) | Sahibi / izin | İçerik |
|---|---|---|
| `/opt/artlift/backups/` | root, 700 | Yedek arşivleri `artlift-YYYYMMDD-HHMMSS-<tür>.tar.gpg`, yanında `.sha256` ve `.json` (üst bilgi) |
| `/opt/artlift/.yedek-parolasi` | root, 600 | Yedek parolası (GitHub gizli ayarı `BACKUP_PASSPHRASE` varsa ondan; yoksa sunucuda üretilir). Eski parola değişirse `.yedek-parolasi.eski-*` olarak kalır |
| `/opt/artlift/yedek-durum/` | root yazar; API'ye salt okunur bağlanır (`/data/backup-state`) | `yedekler.json` (liste), `son-yedek.json` (son deneme/başarı), `geri-yukleme.json` (ilerleme), `sonuclar/<istek>.json` (geri dönüş sonuçları) |
| `/opt/artlift/yedek-istek/` | uid 1000 (API kapsayıcısındaki `node`), 700; API'ye yazılabilir bağlanır (`/data/backup-requests`) | API'nin bıraktığı imzalı geri dönüş isteği (`<uuid>.json`) |
| `/opt/artlift/bakim/` | root; Caddy'ye salt okunur (`/srv/bakim`) | `index.html` (bakım sayfası), `durum.json` (ilerleme, kişisel veri yok), `AKTIF` (varsa bakım modu) |
| `/opt/artlift/bin/yedek/` | root, 700 | Yedek betikleri (repo: `deploy/yedek/`); her yayında güncellenir |

### 15.2 Gece yedeği (`deploy/yedek/yedek-al.sh`)
- systemd zamanlayıcı `artlift-yedek.timer`: `OnCalendar=*-*-* 02:30:00 Europe/Istanbul`, `Persistent=true` (sunucu kapalıysa açılışta). Kilit: `flock /run/artlift-yedek.lock` (yedek, geri dönüş ve yayın aynı anda çalışmaz).
- İçerik: `pg_dump -Fc` (PostgreSQL kapsayıcısının içinde, sunucu sürümüyle aynı istemci), `storage` biriminin `tar` arşivi (birim yolu `docker volume inspect`), `caddy_data`, `.env.secrets`, `.env.runtime`, `docker-compose.yml`, `Caddyfile`, `surum.txt` ve `manifest.json` (tablo bazında satır sayıları, sürüm, parola parmak izi). Hepsi tek `tar` → `gpg --symmetric --cipher-algo AES256` (sıkıştırma yok; döküm zaten sıkıştırılmış, fotoğraflar sıkışmaz). Önce `.tmp` adıyla yazılır, sonra yeniden adlandırılır (yarım dosya listede görünmez).
- Doğrulama: `sha256sum -c` → geçici dizine şifre çözme → `tar -t` → `pg_restore --list` (aynı kapsayıcıda) → dosya arşivi `tar -t` → manifest okunur. Hepsi geçerse üst bilgiye `"dogrulandi": true`. Geçici dizin işi biter bitmez silinir.
- Disk koruması: yedekten önce gereken yer (veritabanı boyutu + dosyalar ×1,2) boş yerle karşılaştırılır; yetmezse önce Docker artıkları, sonra en eski yedekler (son 7 gece yedeği korunur) silinir; yine yetmezse yedek alınmaz, hata bildirilir. Saklama: gece 14 gün; `yayin`/`acil`/`elle` türlerinin son 3'ü.
- İkinci kopya (isteğe bağlı): `BACKUP_COPY_TARGET` (`kullanici@sunucu:dizin/`) doluysa arşiv `rsync` ile (anahtar `/opt/artlift/.yedek-kopya-anahtari`, port `BACKUP_COPY_SSH_PORT`) gönderilir; hata yedeği geçersiz kılmaz, uyarıdır.
- Nabız: `BACKUP_PING_URL` doluysa başta `/start`, başarıda kök adres, hatada `/fail` (Healthchecks.io biçimi). Sonuç `yedek-durum/son-yedek.json`'a yazılır (API bunu okur, 26 saat kuralını uygular).
- `--dry-run`: hiçbir şey yazmadan yapılacakları listeler. Yerel deneme: `deploy/yedek/test-yerel.sh` (yerel PostgreSQL'de yedek → başka veritabanına geri yükleme → tüm tabloların satır sayısı karşılaştırması → şifre çözmeden açılamadığının kontrolü).

### 15.3 Tek tuşla geri dönüş

**Akış:**
1. Panel `GET /system/backups` → liste ve son durum (`yedek-durum` dosyalarından; API arşivlere erişemez).
2. `POST /system/backups/restore/prepare {backupId}` → yalnız doğrulanmış yedek için **tek kullanımlık belirteç** (32 bayt, 10 dk, kullanıcıya ve yedeğe bağlı, bellekte tutulur; API yeniden başlarsa geçersiz).
3. `POST /system/backups/restore {backupId, token, password, totp?}` → şifre (+ TOTP) doğrulanır, belirteç tüketilir, bekleyen/çalışan dönüş yoksa `/data/backup-requests/<uuid>.json` yazılır (`tmp` + yeniden adlandırma). İstek HMAC-SHA256 ile imzalıdır (`BACKUP_REQUEST_SECRET`, sunucuda üretilir, `.env.secrets`'ta); alanlar: `v, id, backup, tenant, userId, createdAt, expiresAt (15 dk), sig`. `audit_log`: `system.backup_restore_requested`. Yanıt 202.
4. Sunucudaki `artlift-geri-yukleme.path` birimi (`PathExistsGlob=/opt/artlift/yedek-istek/*.json`) `istek-isle.sh`'yi çalıştırır: JSON biçimi, imza (iki değerin SHA-256 özetleri karşılaştırılır; zamanlama sızıntısı olmaz), süre, tekrar (`islenen-istekler.txt`), yedeğin varlığı ve `dogrulandi` olması denetlenir; geçersiz istek `yedek-durum/istekler/reddedilen-<id>.json` olarak arşivlenir, sonucu yazılır. Geçerliyse `geri-yukle.sh`.
5. `geri-yukle.sh`: kilit → `bakim/AKTIF` (Caddy her isteğe bakım sayfası, `503`) → `api`, `web` durur → **acil yedek** (`--tur acil`, doğrulamalı; başarısızsa dönüş iptal, servisler açılır) → arşiv sha256 + şifre çözme → anahtar uyumu (`ENCRYPTION_KEY` yedektekiyle aynı değilse dur: şifreli alanlar açılamaz) → veritabanı `artlift_geri` adıyla yüklenir (`pg_restore --exit-on-error`), sonra adlar takas edilir (`artlift` → `artlift_eski_<zaman>`, `artlift_geri` → `artlift`; bağlantı izni yeniden verilir) → kuyrukta bekleyen ve vakti geçmiş mesajlar `CANCELLED / RESTORED_FROM_BACKUP` (yedekten sonra zaten gönderilmiş olabilirler) → dosyalar: yeni içerik birimde `.geri-yeni`ye açılır, mevcut `.geri-eski`ye taşınır, yeni yerine konur → `prisma migrate deploy` (eski yedek yeni şemaya getirilir) → servisler açılır → sağlık kontrolü (API + web, 90 sn).
6. Başarısızlıkta: ad takası ve dosya taşıması tersine çevrilir (dönüş öncesi hâl), servisler açılır; bu da sağlıklı değilse acil yedekten aynı betikle yükleme denenir. Başarıda eski veritabanı ve `.geri-eski` silinir (acil yedek zaten var).
7. Her adım `yedek-durum/geri-yukleme.json` ve `bakim/durum.json`'a yazılır (adım, yüzde). Sonuç `yedek-durum/sonuclar/<istek>.json`.
8. API'deki `BackupMonitorService` (dakikada bir) sonuç dosyalarını okur: `audit_log` `system.backup_restored` / `system.backup_restore_failed` (varlık kimliği = istek kimliği; aynı sonuç iki kez yazılmaz — geri yüklenen veritabanında istek kaydı olmadığı için sonuç her zaman ayrıca yazılır), firma sahiplerine ve isteyene zil bildirimi + sahiplere acil SMS (`BACKUP_RESTORED` / `BACKUP_RESTORE_FAILED`).

**Bakım sayfası:** Caddy `@bakim file /srv/bakim/AKTIF` eşleşmesinde `/bakim/durum.json` dışındaki her istek `index.html` (503, önbelleğe alınmaz). Sayfa 3 sn'de bir `durum.json`'u gösterir, `/api/v1/health` 200 dönünce sayfayı yeniler; kullanıcı kaldığı ekrana döner (oturum geri dönülen ana ait olduğu için gerekirse yeniden giriş ister).

**Yetki ve firma kuralı:** izin anahtarı `system.backup` ("Yedekleri yönetme ve geri dönme"). Yedek tüm sunucuyu (tüm firmaları) kapsadığı için izin yalnız **ana firmada** (`BACKUP_TENANT_SLUG`, varsayılan `DEFAULT_TENANT_SLUG`) etkilidir: `AuthGuard` başka firmada bu izni etkin izinlerden çıkarır (o firmanın sahibi de 403 alır). Hazır rollerden yalnız `owner`'da vardır (tüm izinler); başka role ancak elle verilir. Web `useCan` platform izinlerinde sahibi otomatik saymaz, yalnız sunucunun döndürdüğü izin listesine bakar. Uçlar ayrıca sıkı hız sınırlıdır (5/dk).

**Bilinen sınır (dürüstlük):** API ele geçirilirse imza anahtarı da ele geçer; saldırgan yalnız **var olan, doğrulanmış** bir yedeğe dönüş isteyebilir (rastgele komut veya dosya yolu değil) ve her dönüşten önce acil yedek alınır; zarar kesinti ve geri alınabilir veri dönüşüyle sınırlıdır.

### 15.4 Uyarılar
- `BackupMonitorService` (10 dk'da bir, yalnız ana firma): `son-yedek.json` yoksa (yedek sistemi kurulmamış) sessiz; son başarı 26 saatten eskiyse veya son deneme hatalıysa sahiplere `system.backup_failed` zil + `BACKUP_FAILED` SMS — aynı gün için bir kez (`audit_log` `system.backup_alert`, varlık = gün). Disk %80 (`son-yedek.json` → `disk`) aynı yoldan `system.disk_full`.
- Sunucu tarafı: `artlift-yedek-izle.timer` saatlik: son başarı > 26 saat → `BACKUP_PING_URL/fail`; disk > %80 → temizlik + işaret.
- UptimeRobot dış izleme sahibin hesabındadır (kod değişikliği gerekmez).

### 15.5 Yayın
- `yayinla.yml` tetikleyicileri: `push: main`, `schedule: '30 19 * * *'` (22:30 İstanbul), `workflow_dispatch`. Repo değişkeni `DEPLOY_MODE` (`immediate` varsayılan | `nightly`): `immediate`'te push hemen yayınlar, zamanlayıcı bir şey yapmaz; `nightly`'de push yayınlamaz, 22:30'da son başarılı yayından beri yeni commit varsa yayınlar. Elle tetikleme her zaman yayınlar (acil düzeltme). İş `environment: canli`; sahip GitHub'da bu ortama kendini onaylayıcı ekleyince her yayın onay bekler. Sahip onaylayıcıyı ekleyince `DEPLOY_MODE=nightly` yapılır (o zamana kadar akış bugünkü gibidir).
- SSH: `DEPLOY_SSH_KEY` gizli ayarı varsa `artlift` kullanıcısıyla anahtarla bağlanılır; sürüm `~/gelen/` altına yüklenir ve `sudo /usr/local/sbin/artlift-yayinla <sha> <ssh-portu> [--sifreli-girisi-kapat]` çalışır (sudoers yalnız bu komuta izin verir; betik SHA'yı doğrular, sürümü root'a ait dizine açar, `server-setup.sh` ve `deploy.sh`'yi çalıştırır). Anahtar yoksa veya anahtarla giriş henüz kurulmadıysa eski yol (root + `SERVER_ROOT_PASSWORD`) kullanılır ve uyarı yazılır; bu yoldaki `server-setup.sh` kullanıcıyı, anahtarı ve sarmalayıcıyı kurar. `--sifreli-girisi-kapat` yalnız `vars.SSH_SIFRE_KAPAT == 'true'` **ve** o çalıştırma anahtarla bağlanmışsa geçilir (kilitlenme önlemi); `sshd -t` başarısızsa ayar geri alınır.
- `deploy.sh`: imaj derlenir → uygulama veritabanı rolü hazırlanır ve yeni bağlantı denenir (§11 "Veritabanı rolleri"; başarısızsa yayın değişiklik yapmadan durur) → **yayın öncesi yedek** (`--tur yayin`; veritabanı yoksa — ilk kurulum — atlanır; yedek başarısızsa yayın durur) → migration (tek seferlik `migrate` kapsayıcısı; ana şifre yalnız orada) → başlatma → sağlık kontrolü. Migration veya sağlık kontrolü başarısızsa: önceki imaj `current` yapılır ve yayın öncesi yedekten veritabanı + dosyalar geri yüklenir (`geri-yukle.sh --sebep yayin`), sonuç kayda yazılır, iş akışı hata verir.
- Docker imajı: `.dockerignore` `apps/mobile`'ın yalnız `package.json`'unu bırakır; `pnpm install --frozen-lockfile --filter '!mobile'` ve `pnpm -r --filter '!mobile' build` (paket sayısı ~1040 → ~570).

### 15.5a Destek: teşhis ve önceki sürüme dönüş (20.12.2026)
- İş akışı `sunucu-bakim.yml` (yalnız elle, "Run workflow"; telefondan GitHub uygulaması/sitesiyle de çalışır). Seçenek `teshis` veya `onceki-surume-don`; çıktı çalıştırma sayfasının "Özet" bölümüne yazılır. Bağlantı `deploy/sunucu/bakim-baglan.sh`: anahtarla `artlift` kullanıcısı + `sudo /usr/local/sbin/artlift-bakim <işlem>` (sudoers yalnız bu iki argümana izin verir), yoksa root şifresiyle repodaki betik.
- `teshis` yalnız okur: sürüm, API/web sağlık kontrolü ve tek satırlık sonuç, bellek/disk, kapsayıcılar, son 5 yedek, `artlift-*` zamanlayıcıları, son 24 saatin hata satırları (en çok 40; telefon/e-posta maskelenir), veritabanı bağlantı sayısı ve boyutu.
- `onceki-surume-don`: `canli` ortamında çalışır (onaylayıcı varsa onay bekler). Yedek kilidini alır, `artlift-app:onceki` imajını `current` yapar, api/web yeniden başlar, sağlık kontrolü geçmezse yayındaki sürüme geri döner. Veritabanına dokunmaz (migration geri alınmaz; migration'lar geriye uyumlu yazılır). `deploy.sh` her yayında eski sürümü `/opt/artlift/surum.onceki`'ye yazar; dönüşte `surum`/`surum.onceki` yer değiştirir, ikinci çalıştırma geri alır. Bir sonraki yayın yeni sürümü yeniden getirir. Veriyi de geri almak gerekiyorsa Yönetim > Yedekler'den geri yükleme kullanılır.

### 15.6 Sunucu sertleştirme (`server-setup.sh`, her yayında, tekrar çalıştırmak güvenli)
- `artlift` kullanıcısı (parolasız, kabuk `/bin/bash`), `~/.ssh/authorized_keys` ← `DEPLOY_SSH_KEY`'in açık anahtarı (iş akışı türetir), `/etc/sudoers.d/artlift` (yalnız `artlift-yayinla`, `visudo -c` ile denetlenir).
- `/etc/ssh/sshd_config.d/00-artlift.conf` (bulut imajındaki `50-cloud-init.conf`'tan önce okunur): `PubkeyAuthentication yes`, `MaxAuthTries 3`; kapatma bayrağıyla ayrıca `PasswordAuthentication no`, `KbdInteractiveAuthentication no`, `PermitRootLogin no`, `AllowUsers artlift`.
- ufw (SSH portu, 80, 443/tcp+udp), fail2ban `sshd` + `recidive` (1 hafta).
- `unattended-upgrades` yalnız güvenlik deposu, kendiliğinden yeniden başlatma kapalı; `artlift-yeniden-baslat.timer` pazar 04:00 İstanbul, yalnız `/var/run/reboot-required` varsa.
- journald 500 MB; Docker kayıtları `docker-compose.yml`'de (`json-file`, 10 MB × 5); `security_opt: no-new-privileges`.
- `artlift-imaj-guncelle.timer` pazar 03:30: `docker compose pull postgres caddy` + yeniden başlatma + sağlık kontrolü + kullanılmayan imaj temizliği.
- Paketler: `jq`, `gnupg`, `rsync` eklenir.

### 15.7 Ortam değişkenleri (Aşama 15)
| Değişken | Nerede | Gizli mi | Not |
|---|---|---|---|
| `BACKUP_REQUEST_SECRET` | sunucuda üretilir (`.env.secrets`) | evet | İstek imzası |
| `BACKUP_STATE_DIR`, `BACKUP_REQUEST_DIR` | compose (`/data/backup-state`, `/data/backup-requests`) | hayır | Geliştirmede `./backup-state`, `./backup-requests` |
| `BACKUP_TENANT_SLUG` | compose | hayır | Boşsa `DEFAULT_TENANT_SLUG` |
| `BACKUP_PASSPHRASE` | GitHub gizli ayarı → sunucu `.yedek-parolasi` | evet | Bitwarden + kâğıt |
| `BACKUP_PING_URL` | GitHub değişkeni | hayır (gizli tutulması önerilir) | Boşsa atlanır |
| `BACKUP_COPY_TARGET`, `BACKUP_COPY_SSH_PORT`, `BACKUP_COPY_SSH_KEY` | GitHub değişkeni / gizli ayarı | anahtar gizli | Boşsa ikinci kopya yok |
| `DEPLOY_SSH_KEY` | GitHub gizli ayarı | evet | ed25519 özel anahtar |
| `DEPLOY_MODE`, `SSH_SIFRE_KAPAT` | GitHub değişkeni | hayır | `immediate`/`nightly`; `true` |
| `MOBILE_PUSH_PROVIDER`, `MOBILE_MIN_VERSION`, `MOBILE_LATEST_VERSION`, `MOBILE_IOS_STORE_URL`, `MOBILE_ANDROID_STORE_URL`, `PAYMENT_PROVIDER`, `IYZICO_BASE_URL`, `PUBLIC_API_ORIGIN` | GitHub değişkeni → `.env.runtime` | hayır | Boşsa varsayılan |
| `EXPO_ACCESS_TOKEN`, `IYZICO_SANDBOX_API_KEY`, `IYZICO_SANDBOX_SECRET_KEY`, `IYZICO_LIVE_API_KEY`, `IYZICO_LIVE_SECRET_KEY` | GitHub gizli ayarı → `.env.runtime` | evet | |

### 15.8 Testler
- API (Vitest): yedek listesi ve dönüş uçlarına teknisyen, ofis ve başka firmanın sahibi 403; sahip listeyi görür; doğrulanmamış yedeğe belirteç verilmez; yanlış şifre/TOTP reddedilir; belirteç ikinci kez kullanılamaz ve başka kullanıcının belirteci geçmez; istek dosyası imzası doğru; sonuç dosyası bir kez `audit_log` + bildirim + SMS üretir; 26 saat uyarısı günde bir kez.
- Web (Playwright): sahip menüde "Yedekler"i görür, liste ve onay penceresi (şifresiz düğme pasif); ofis personeli menüde görmez, adresle açınca yetki uyarısı.
- Betikler: `shellcheck`; `--dry-run`; `deploy/yedek/test-yerel.sh` (yerel PostgreSQL ile yedek → başka veritabanı → satır sayıları aynı; yanlış parolayla açılmaz; istek imzası doğru/yanlış).

### 15.9 Test verisi taraması (gereksinimler B.5, Karar 6)
- Uç: `GET /system/data-cleanup/scan`, izin `system.backup` (yalnız ana firmada etkili, bkz. 15.3). **Yalnız okur**: hiçbir kayıt silinmez, değişmez, `audit_log`'a yazılmaz. Sorgular `prisma.tx(tenantId)` içinde, RLS geçerli firmayı uygular. Panel: Yönetim > Veri temizliği (`/system/data-cleanup`). Cevap şeması `packages/shared/src/data-cleanup.ts` (zod); iç maliyet alanı yoktur.
- Metin ölçütü: "TEST", "E2E", "Deneme" sözcüğü metnin başında veya ayrı sözcük olarak (önünde/arkasında harf yok; rakam, boşluk, `-`, `_` ayırıcı sayılır). Büyük/küçük harf duyarsız; "Testere", "Denemek", "Yük testi" eşleşmez. Bakılan alanlar: cari adı ve kodu, bina adı, asansör adı, kullanıcının adı ve soyadı, malzeme adı ve kodu, depo adı, arıza açıklaması, teklif başlığı, iş emri başlığı. Arşivli kayıtlar da taranır.
- Sahte telefon ölçütü: `+90500000…` (0500 000 …; tohum hesabı ve uygulama testlerinin numaraları) ve `+9053900000…` (0539 000 00 xx, 100 numara; uçtan uca testlerin aralığının başı). Gerçek 0539 hatları yakalanmasın diye aralık bilerek dar tutulur; rastgele 0539 numaralı e2e hesapları adlarındaki "E2E" ile yakalanır. Kullanıcı telefonu, cari telefonu ve bina yöneticisi telefonuna bakılır.
- Gruplar: cariler (bağlı bina, asansör, arıza, bakım, teklif, sözleşme, iş emri, tahsilat, cari hareket sayıları ve bakiye); test carisine bağlı olmayan binalar; test binasına bağlı olmayan asansörler; kullanıcılar (ad, maskeli telefon, roller, "siz" işareti); malzemeler ve depolar; test carisine/asansörüne bağlı olmayan ama metni eşleşen arıza, teklif, iş emri. Her satırda neden(ler) (`TEXT_START`, `TEXT_WORD`, `FAKE_PHONE`) ve alan. Grup başına en çok 500 satır döner (sayı özetteki toplamdır).
- Özet: eşleşen sayılar ve **gerçek görünen** iş kaydı sayıları (cari, arıza, bakım, teklif, tahsilat): test kümesine (test carisi → binaları → asansörleri, doğrudan eşleşen bina/asansör, metni eşleşen kayıt) girmeyenler. Hepsi 0 ise Karar 6'ya göre veritabanı sıfırlanabilir; değilse liste sahibe onaylatılır.
- Testler: API (Vitest) sahip listeyi görür, test carisi ve sahte telefon yakalanır, gerçek görünen kayıt yakalanmaz, başka firmanın kaydı görünmez; teknisyen ve ofis 403. Web (Playwright) sahip sayfayı görür, TEST carisi listede çıkar.

### 15.10 Sorunları tara (21.12.2026; gereksinimler "Sorunları tara")
- Uçlar (hepsi POST, izin `system.diagnose`; hazır rollerden yalnız yetkili — owner ALL ile alır): `POST /system/diagnostics/scan {sections?}`, `POST /system/diagnostics/fix/preview {check}`, `POST /system/diagnostics/fix {check, ids[]}`. Şemalar ve kontrol listesi `packages/shared/src/diagnostics.ts` (`DIAGNOSTIC_CHECKS`, `DIAGNOSTIC_FIXES`). Kod: `apps/api/src/system/diagnostics.{controller,service}.ts`. Panel: `/system/diagnostics` (Ayarlar > Yönetim ve veri).
- Kapsam: firma kontrolleri `prisma.tx(tenantId)` içinde (RLS) çalışır; başka firmanın verisi görünmez. `server` bölümü yalnız etkin izinlerde `system.backup` varsa (yalnız ana firmada, bkz. 15.3) eklenir; yoksa istense de atlanır, cevapta `serverAllowed=false`.
- Yük sınırı: her kontrol ayrı işlemde, `statement_timeout = 5 s` ve `transaction_read_only = on`; kontroller sırayla yürür; süreç içinde tek tarama/düzeltme kilidi (`409 DIAGNOSTICS_BUSY`); tarama dakikada 6, önizleme 20, düzeltme 10 istek. Zaman aşımı veya hata → kontrol `SKIPPED` (`TIMEOUT`/`FAILED`), tarama sürer. Kontrol başına en çok 20 kayıt döner (`count` toplamdır).
- Sunucu kontrollerinin kaynağı (API kapsayıcısının içinden ölçülebilenler): veritabanı (3 × `SELECT 1` ortancası, `pg_stat_activity` / `max_connections`); migration (imajdaki `prisma/migrations` klasörleri ↔ `_prisma_migrations`; uygulama rolüne yalnız SELECT verildi, migration `20261231174000_sorun_giderme`); disk (`statfs(STORAGE_DIR)` — docker birimi sunucu diskinde; yoksa yedek betiğinin yazdığı `disk.yuzde`); bellek (`os.freemem/totalmem`, kapsayıcıda sunucunun belleği); yedek (`BackupService`: kurulu mu, son başarı, son deneme, son gece yedeği doğrulandı mı); zamanlanmış işler (`common/job-heartbeat.ts`: her `setInterval` taraması `registerJob` + `trackJob` ile son başlangıç/bitiş/başarıyı bellekte tutar; aralığın 2 katı + 2 dk geçtiyse `LATE`, bir çalışma 30 dk'dan uzunsa `STUCK`, son çalışma hatalıysa `FAILED`); SMS sağlayıcısı (`console` → canlıda `ERROR`; Verimor bakiyesi < 200 uyarı, < 20 sorun). Docker kapsayıcı listesi, `systemd` zamanlayıcıları ve günlükler API'den görünmez (Docker soketi bağlanmaz, bilerek): bunlar 15.5a `teshis` ile alınır.
- Düzeltmeler (yalnız `DIAGNOSTIC_FIXES`; her biri ek izin ister ve kullanıcı gözüyle bakma kipinde kapalıdır): `notifications.outbox_stuck` → giden kutusu işçisi hemen çalıştırılır (`MessageWorker.run`; "Gönderiliyor"da 10 dk'dan uzun kalanı işçi kendisi sıraya geri alır) — `message.resend`; `notifications.failed` → son 3 günün `FAILED`, `attempts ≥ 4` (geçici hata), süresiz, SMS/e-posta/uygulama mesajları için `MessageService.resend(confirm)` (yeni satır, `resend_of_id`; ikinci kez yeniden gönderilmez) — `message.resend`; `users.orphan_sessions` → arşiv/pasif kişinin `revoked_at IS NULL AND expires_at > now()` oturumları `USER_ARCHIVED` ile kapatılır — `user.manage_sessions`; `maintenance.contract_scan_late` → `ContractService.scanTenant(tenantId)` (gece taramasının firma bazlı hâli) — `contract.manage`. Kayıt seçilen düzeltmelerde (`notifications.failed`, `users.orphan_sessions`) istemci önizlemedeki kimlikleri gönderir; sunucu yalnız hâlâ koşulu sağlayanlara uygular. Her düzeltme `audit_log`'a `system.diagnostic_fix` (`after: {check, done, …kimlikler}`).
- Bilerek düzeltmesi olmayanlar: stok bakiyesi ↔ `SUM(stock_movement_line.quantity)` farkı (silinen ve ters kayıtlar dahil toplanır, birbirini götürür), eksi stok, tahsilat ↔ cari hareketi, fazla eşleştirme (`account_allocation`, `released_at IS NULL`), ayrılmış personele atanmış iş, "Çalışmıyor" asansör, sözleşmesi bitmiş asansör, konumsuz bina. Bunlar açıklama + kayıt bağlantısıyla döner.
- Kişisel veri: mesaj alıcıları maskelenir (`+90 532 *** ** 67`, `ab***@alan.com`); hata metinleri ve günlükler cevaba girmez.
- Testler: API `apps/api/test/diagnostics.test.ts` (teknisyen/ofis/bina yöneticisi 403; başka firma sunucu bölümünü görmez; RLS; aynı anda ikinci tarama 409; arşiv teknisyen, stok farkı, gidemeyen/takılı mesaj, gecikmiş sözleşme, zamanlanmış iş, 2FA, eski uygulama; düzeltmelerin önizleme–onay–işlem geçmişi). Web `apps/web/e2e/diagnostics.spec.ts`.

### 15.9a Test verisi toplu temizliği (22.12.2026, gereksinimler B.5 "Toplu temizlik")
- Uçlar: `POST /system/data-cleanup/preview` (gövde `{ selection }`, yalnız okur) ve `POST /system/data-cleanup/run` (gövde `{ selection, planHash, reason }`), izin `system.backup` (ana firmada) **ve** plandaki her halkanın kendi izni. Şema `packages/shared/src/chain.ts` (`cleanupSelectionSchema`: `customerIds`, `quoteIds`, `workOrderIds`, `faultIds`, her biri ≤ 500, toplam ≥ 1).
- Planlayıcı "Bağlı kayıtlar" bölümündekiyle aynıdır, kipi `cleanup`: cari kökü sırayla tahsilatlar → teklifler → iş emirleri → arızalar (parça talepleriyle) → bakımlar → sözleşmeler → kalan cari hareketleri → `ARCHIVE` (`CustomersService.archiveInTx`, binalar ve asansörlerle). Kapanmış arıza/bakım/iş emri/parça talebi `HIDE_CLOSED` (durum değişmez, `deleted_at`); planda ters kaydı yazılan tahsilatın eşleştiği borç `ENTRY_PAID` sayılmaz. Arızanın `faultId` teklifleri bu kipte bağlı halkadır.
- Teslim edilmiş iş emri tetikleyicisi (`work_order_delivered_locked`) migration `20261231173000_bagli_kayitlar` ile `deleted_at`/`deleted_by_id` değişikliğine izin verir; diğer alanlar kilitli kalır.
- Çalıştırma tek işlemde (`AccountService.run`, 300 sn), `audit_log`: her adımın kendi eylemi + `data_cleanup.run` (`entityType: tenant`, seçim, özet, adımlar). Testler: `apps/api/test/chain.test.ts` ("Veri temizliği"), `apps/web/e2e/chain.spec.ts`.

## Bağlı kayıtlar ve zincirle iptal (22.12.2026) — gereksinimler "Bağlı kayıtlar ve zincirle iptal"
- **Uçlar:** `GET /chain/:type/:id` (`type` ∈ `quote`, `work_order`, `contract`, `part_request`, `fault`, `maintenance`; okuma izni: `quote.read` / `workorder.read|manage` / `contract.read` / `quote.create` / `fault.read` / `maintenance.read|manage`, yoksa 403; başka firmanın kaydı RLS ile 404) ve `POST /chain/:type/:id/run` (gövde `chainRunSchema`: `planHash` 64 hane, `reason` ≤ 300). Yanıt `ChainView`: `root`, `links[]` (`relation` source/dependent/related, `deleted`, tutar yalnız `account.read`), `plan` (`steps[]`, `blockers[]`, `missingPermissions[]`, `canRun`, `planHash`).
- **Planlayıcı (`apps/api/src/chain/chain.service.ts`, yalnız okur):** kökten derinlik öncelikli dolaşır, her halka kendi bağlılarından **sonra** plana girer. Bağlılar: teklif → işe dönüştüğü iş emri (`work_order.quote_id`), kaynak teklifi olduğu sözleşme (`contract.quote_id`; yenileme teklifi `RENEWAL_APPLIED` engeli), `stock_movement` (`ref_type QUOTE`), `account_entry` (`ref_type QUOTE`); iş emri → ek teklifler (`quote.work_order_id`), sevk/kullanım/iade hareketleri (`work_order_entry` kimliğiyle; sevk önce), `account_entry.work_order_id`; parça talebi → teklifi; arıza → parça talepleri, `ref_type FAULT` kullanım hareketi; bakım → `ref_type MAINTENANCE` hareket ve borç. Eski revizyon geçerli revizyona yönlenir. Silinmiş halka adım üretmez.
- **Adım eylemleri** (`CHAIN_ACTIONS`): `REVERSE_HIDE` (stok/cari/tahsilat ters kaydı + gizle), `CANCEL_HIDE`, `HIDE`, `HIDE_CLOSED` (yalnız temizlik), `HARD_DELETE` (bağsız taslak teklif), `TERMINATE` (sözleşme, tarih = max(bugün, başlangıç)), `ARCHIVE` (yalnız temizlik). Stok adımı satır başına depoya geri giren miktarı (çıkışta +), cari adımı ters kaydın yönünü ve tutarını (iki hane metin) taşır.
- **Engeller** (`CHAIN_BLOCKERS`): `WORK_ORDER_DELIVERED`, `FAULT_RESOLVED`, `MAINTENANCE_COMPLETED`, `PART_INSTALLED`, `ENTRY_INVOICED` (`invoice_status` EXPORTED/INVOICED), `ENTRY_PAID` (borcun etkin eşleştirmesinde `PAYMENT` alacağı; `ref` = tahsilat), `PAYMENT_EXPORTED`, `PAYMENT_ONLINE`, `RENEWAL_APPLIED`.
- **İzin:** halka başına `CHAIN_PERMISSION` (teklif ve parça talebi `quote.create`, iş emri `workorder.manage`, sözleşme `contract.manage`, arıza `fault.manage`, bakım `maintenance.manage`, stok `stock.move`, cari `account.manage`, tahsilat `payment.manage`, cari arşivi `customer.archive`).
- **Çalıştırma:** tek işlemde (`AccountService.run`, 120 sn) plan yeniden çıkarılır; imza farklıysa `409 CHAIN_PLAN_CHANGED`, engel varsa `409 CHAIN_BLOCKED` (`meta.blockers`), eksik izin `403 CHAIN_PERMISSION_MISSING` (`meta.permissions`), adım yoksa `409 CHAIN_NOTHING_TO_DO`. Adımlar bölümlerin işlem içi silme yordamlarıyla uygulanır (`QuoteService.deleteInTx` `{chain}` CONVERTED teklifi de iptal eder, `WorkOrderService/PartRequestService/FaultService/MaintenanceService.deleteInTx` `{closed}`, `StockService.deleteInTx`, `AccountService.deleteEntryInTx`, `PaymentService.deleteInTx`, `ContractService.terminateInTx`, `CustomersService.archiveInTx`); her biri kendi `audit_log` kaydını yazar (`after.chain: true`), sonunda `chain.run` (adım listesi). Hata olursa işlem tümüyle geri alınır. Gerekçe boşsa sunucu metni `pdf.accountText.chainCancel`.
- **Parça talebi silme (ek):** `PartRequestService.deleteInTx` iptal haldeki bağlı teklifin tüm revizyonlarını talepla **aynı `deleted_at`** ile gizler; `restore` aynı ana sahip teklifi birlikte geri getirir.
- **Web:** `components/chain/linked-records.tsx` (`LinkedRecordsBand`, `ChainDialog`, `ChainPlanList`), teklif/iş emri/sözleşme/parça talebi/arıza/bakım ayrıntısında `DeletedBanner`'ın altında. Yeni sayfalar: `/account/entries/[id]` (cari hareketi: tutarlar, kaynak, ters kaydı, eşleştirmeler, Ters kayıt + Sil), `/inspections/appointments/[id]` (randevu, Sil/Geri getir); Silinenler bu sayfalara bağlanır. Veri temizliği sayfasında seçim kutuları, yapışkan seçim çubuğu ve önizleme penceresi.
- **Testler:** `apps/api/test/chain.test.ts` (önizleme sırası ve tutarlar, tümü ya da hiçbiri, plan değişti, tahsilat/fatura engeli, teslim edilmiş iş emri, sözleşme feshi, eksik izin, tutarı görmeyen rol, teknisyen 403, başka firma 404, parça talebiyle teklif gizleme, toplu temizlik), `apps/web/e2e/chain.spec.ts`.

## İlk işlemde konum kaydı (19.12.2026) — gereksinimler "İlk işlemde konum kaydı"
08.12'deki "konumu olmayan binada ilk konum sessizce binaya yazılır" (`REFERENCE_SET`) kuralının yerine geçer. Konum **binaya** yazılır (aynı binanın bütün asansörleri kullanır).

- **Başlatma kuralı (`apps/api/src/field/site-check.ts` `checkSite`):** binada konum yokken artık hiçbir şey yazılmaz.
  - "Konum zorunlu" **açık** → `400 BUILDING_LOCATION_REQUIRED`, `meta: { buildingId, buildingName, ref: { type, id? } }` (bakım başlatma, arızaya varış, iş emri varışı). İstemci pencereyi açar, konumu kaydeder, aynı isteği yeniden gönderir; ikinci istek binanın yeni konumuyla `VERIFIED` döner.
  - "Konum zorunlu" **kapalı** → işlem başlar, `locationStatus: 'MISSING'` (konumsuz; teknisyenin konumu kayıtta durur ama denetlenmez), bina konumu boş kalır; bir sonraki gidişte yine sorulur.
  - Konumu olan binada mesafe denetimi değişmez (`VERIFIED` / `FAR` / `LOCATION_TOO_FAR`). `REFERENCE_SET` artık üretilmez (eski kayıtlarda görünür, etiketi kalır).
- **Uç: `POST /field/buildings/:id/location`** gövde `buildingLocationSchema` (`packages/shared/src/location.ts`): `{ latitude, longitude, accuracy, source?, capturedAt?, at?, ref: { type: 'maintenance' | 'fault' | 'workOrder', id? } }`.
  - İzin `ref.type`'a göre: `maintenance.perform` / `fault.claim` / `workorder.perform` ya da `workorder.manage`. Yoksa 403. Müşteri rolleri bu izinlere sahip değildir.
  - Kapsam: TENANT kapsamı (ve firma sahibi) firmadaki her bina. ASSIGNED kapsamı (teknisyen): bina `buildingScopeWhere` içindeyse ya da `ref.id` bu binadaki başlatılabilir bir işi gösteriyorsa — bu ayın tamamlanmamış ve başkasında sürmeyen bakımı (yerine bakım kuralı), havuzdaki ya da kendisine atanmış açık arıza, ekibinde olduğu açık iş emri. Kapsam dışı bina 404. `ref.id` verildiyse binaya ait olmalı (değilse `400 LOCATION_REF_MISMATCH`).
  - Binada konum varsa `409 LOCATION_ALREADY_SET` (yarış durumunda da: yazma `latitude IS NULL` koşullu tek güncellemedir).
  - Doğruluk: `accuracy` ≤ **50 m** (`BUILDING_LOCATION_MAX_ACCURACY_M`) değilse `422 LOCATION_INACCURATE` (`meta: { accuracy, max }`). `source: 'PREVIOUS'` konum M.3 "son 10 dakika" kuralıyla değerlendirilir (`at` = işlem anı; çevrimdışı kuyrukta telefonun işlem anı); süresi geçmişse `400 LOCATION_REQUIRED`.
  - `audit_log`: `building.location_set` (koordinat, doğruluk, kaynak, `ref`). Yanıt `{ buildingId, latitude, longitude }`.
- **Ofis:** konum düzeltme mevcut bina düzenlemesiyle (`PATCH /buildings/:id`, `building.update`, `building.update` kaydı). Yeni **`POST /buildings/:id/location/reset`** (`building.update`): enlem/boylamı boşaltır, `building.location_reset` (önceki koordinatla) yazar; konumsuz binada da 200 (değişiklik yoksa kayıt yazılmaz).
- **"Konumu var mı" bilgisi:** `GET /maintenance/scan/:code` → `elevator.building.hasLocation`; saha paketi (`GET /field/sync`) bina enlem/boylamını zaten taşır (mobil buradan bakar).
- **Web:** `components/field/first-location-dialog.tsx` (kapatılamayan `Dialog`, yeni `dismissible={false}` seçeneği): `watchPosition` (yüksek doğruluk), doğruluk göstergesi, ≤ 50 m olunca "Konumu kaydet", 30 sn sonra "Bina kapısına ya da açık alana çıkıp tekrar deneyin", "Vazgeç" (işlem başlamaz). Harita önizlemesi Google anahtarı varsa `location-picker`'daki yükleyiciyle, yoksa koordinat + "Haritada aç". Tarama ekranı (`/field/scan`) bakımda QR/kod sonrası `hasLocation` ile, arıza ve iş emri varışında `BUILDING_LOCATION_REQUIRED` yanıtıyla pencereyi açar; kayıttan sonra aynı işlem kaldığı yerden yeniden gönderilir. Bina detayında "Konumu sıfırla" (onay penceresi).
- **Mobil:** aynı pencere (`src/components/first-location.tsx`, `LocationService.watch` = `expo-location` `watchPositionAsync`; son 10 dk'daki iyi konum başlangıç değeri olabilir). Uygulamada harita kütüphanesi olmadığından önizleme koordinat + "Haritada aç"tır. Başlatma bloğu, saha paketindeki binada konum yoksa ve "Konum zorunlu" açıksa önce pencereyi açar. Konum kaydı **gönderim kuyruğuna**, başlatmadan **önce** girer (eylem `OTHER`, adres `/field/buildings/:id/location`, `refId` = işin kimliği); kuyruk sırayla gittiği için çevrimdışında da çalışır. Kuyrukta o bina için bekleyen/gönderilmiş konum kaydı varsa pencere ikinci kez açılmaz (paket yenilenene kadar). Kuyruktaki kayıt `409 LOCATION_ALREADY_SET` alırsa gönderilmiş sayılır (başkası kaydetmiş; bina konumu zaten var, işlem normal mesafe denetimine girer). Kayıt reddedilirse (ör. doğruluk) ardından gelen başlatma `BUILDING_LOCATION_REQUIRED` alır; bu bir kural reddidir (23.12.2026, "Ar-Ge tur 6 kalanları"): ofise düşmez, teknisyen Gönderimler'de "binada konumu yeniden kaydedin" açıklamasını görür.
- **Çevrimdışı/kuyruk kararı:** sunucu kuralı kuyruktan gelen isteklerde de aynıdır (gecikmeli başlatma konumsuz binaya sessizce konum yazmaz). Web iş emri kuyruğunda bekleyen eski bir varış `BUILDING_LOCATION_REQUIRED` alırsa mevcut davranışla kuyruktan düşer ve kullanıcıya hata gösterilir; tarama ekranından yeniden varış yapılır.
- **Testler:** API `test/first-location.test.ts`; web `e2e/location-first.spec.ts` (Playwright geolocation ile doğruluk 50 m kuralı).

## Ar-Ge tur 7 — Teklif (19.12.2026)

- **Kopyala:** `POST /quotes/:id/copy` (`quote.read` + `quote.create`; gövde yok). `QuoteService.copy` tek işlemde `nextDocumentNumber` ile yeni numara (revizyon 0) ve DRAFT teklif açar; kalemler, EN 81-20 maddeleri ve müşteri işleri `revise` gibi doğrudan kopyalanır (`resolveLines` kullanılmaz: fiyat ve iç maliyet aynen, malzeme kartından yeniden doldurulmaz). `validityDays` = firma varsayılanı, `addVat` = carinin güncel ayarı. `faultId`, `contractId`, `renewalPeriodStart`, `workOrderId`, karar/gönderim/sipariş alanları ve `urgent` kopyalanmaz; arşivli bina/asansör/malzeme kimliği düşer. Arşivli cari `CUSTOMER_NOT_FOUND`. Denetim: `quote.copy` (yeni teklifte; `after.from`, `after.fromNumber`). Migration yok.
- **Taslak PDF:** `QuotePdfData.draft` (`status === 'DRAFT'`); `renderQuotePdf` her sayfaya kırmızı üst şerit (`pdf.quote.draftBanner`) ve %10 opaklıkta çapraz filigran (`pdf.quote.draft`) basar.
- **Web:** gönderim onay penceresi artık her gönderimde açılır (`send-preview` SMS bilgisini yalnız metne ekler); gönderim ve karar pencerelerinde `QuoteAmountBox` (sunucunun `totals.grandTotal`'ı, para birimiyle).

## Ar-Ge tur 7 (hızlı kazanımlar)
- Cari/Bina/Portal: `tenantSettingsSchema.nightPhone` (gece / nöbet hattı). Firma ayarları `tenant.settings` JSON alanında durduğu için **veritabanı değişikliği (migration) yok**; eski kayıtta alan yoksa `''`. Kayıt `PUT /settings` (`settings.manage`), işlem geçmişi `settings.update`.
- Cari/Bina/Portal: `GET /me` → `tenant.callPhone` ve `tenant.outOfHours`. Sunucu `isWorkingTime(now, workHours)` ile seçer: mesai dışında `nightPhone` doluysa o, değilse `phone`; ikisi de boşsa `null`. Web `components/portal/call-company.tsx` `callPhone`'u arar (eski alan `phone` korunur). `/me` sayfa açılışında alınır; mesai sınırı açık sayfada geçilirse yenilemeye kadar eski numara kalır.
- Cari/Bina/Portal: Cari kartındaki açık arızalar mevcut `GET /faults?tab=open&customerId=` ucunu kullanır (`fault.read`); yeni uç yok. Web `CustomerOpenFaultsCard` (`components/faults/history-card.tsx`).
- Cari/Bina/Portal: Bina ön doldurma `buildingDefaultsFromCustomer` (`components/registry/building-form.tsx`), yalnız istemcide; sunucu kuralı değişmedi.
- Cari/Bina/Portal: Onay penceresi tek bileşen: `components/confirm.tsx` → `ConfirmDialog` (kontrollü; gerekçe/tarih gibi ek alanlar `children`) ve onu kullanan `useConfirm`. Düğme türü `dangerOutline` (sayfadaki tehlikeli işlem) ve `DangerActions` grubu (`components/ui/button.tsx`). Teklif/iş emri iptali `SimpleDialog` ile kalır; `danger` iken aynı uyarı ikonu ve kırmızı tonu gösterir.
- Cari/Bina/Portal: Testler: API `test/t7-cari.test.ts` (nöbet hattı kaydı, mesai içi/dışı numara, yetkisiz değiştiremez, açık arıza süzgeci ve yetki).

## Kişi rehberi (20.12.2026) — gereksinimler §4 "Kişi rehberi"
- **Tablo `contact`:** `tenant_id`, `name`, `phone` (E.164), `email`, `kind` (`BUILDING_MANAGER` / `CARETAKER` / `CUSTOMER_CONTACT` / `ADMIN` / `TECHNICIAN` / `OFFICE` / `OTHER`), `organization`, `note`, `search` (Türkçe sadeleştirilmiş arama metni), `archived_at`, `version`. RLS `tenant_isolation`; uygulama rolüne DELETE yok.
- **Bağlantı:** `customer.contact_id` + `customer.contact_role` (carinin yetkilisi ve sıfatı), `building.manager_contact_id` (binanın yöneticisi). Ayrı bağlantı tablosu yok: bir carinin tek yetkilisi, bir binanın tek yöneticisi var. `customer.contact_name`, `building.manager_name/phone/email` eski alanlar olarak kalır (PDF, SMS, portal bunları okur); sunucu kişiden doldurur.
- **Eşleştirme (`contacts/resolve.ts`):** `contactId` verilirse o kişi (arşivde olmamalı, yoksa `400 CONTACT_NOT_FOUND`); yalnız ad verilirse arşivde olmayan, arama anahtarı aynı ve telefonu aynı (ikisi de boşsa boş) kişi; yoksa yeni kişi (`contact.create` kaydı, `source: customer|building`).
- **Uçlar:** `GET /contacts` (`contact.read`; `q`, `kind`, `archived`), `GET /contacts/:id` (bağlı cariler ve binalar), `POST /contacts`, `PATCH /contacts/:id`, `POST /contacts/:id/archive|restore` (`contact.manage`). Teknisyen kapsamı (ASSIGNED) rehberi görmez (hazır rolde izin yok).
- **Geçiş:** `20261231130000_kisi_rehberi` mevcut cari yetkililerini ve bina yöneticilerini (ad + telefon tekil) rehbere aktarır, `contact.read`/`contact.manage` izinlerini hazır ofis rolüne ekler.
- **Portala ekleme (`PortalService.addContact`):** `POST /contacts/:id/portal` (`portal.manage`; gövde `scopeType` CUSTOMER|BUILDING, `scopeId`, `roleKey` building_manager|building_staff — CUSTOMER kapsamında yalnız building_manager). Kişinin telefonuyla `app_user` aranır: yoksa `status ACTIVE`, rastgele (kullanılamaz) şifre özetiyle açılır; müşteri tarafı hesapsa atama eklenir (PENDING → ACTIVE, pasif → yeniden etkin); personel atamalı hesapsa `409 PHONE_TAKEN_STAFF`; aynı atama varsa `409 ALREADY_IN_PORTAL`. Telefonsuz kişi `400 CONTACT_NO_PHONE`, aday cari `409 CUSTOMER_IS_PROSPECT`. SMS türü `PORTAL_ADDED` (`link` = `/forgot-password?phone=…`), denetim `portal.add` (`source: manual|quote|convert`). `GET /contacts/:id` yanıtına `portal` (telefonla eşleşen müşteri kullanıcısının durumu ve yerleri) eklenir; yalnız `portal.manage` sahibine dolu döner.
- **Kendiliğinden ekleme (`PortalService.autoAdd`):** `QuoteService.recordDecision` (APPROVED, tür MAINTENANCE/REVISION/INSTALLATION, cari ACTIVE) ve `CustomersService.convert` (bu türlerde APPROVED/CONVERTED teklif varsa) aynı işlem içinde çağırır. Cari veya binalarına atanmış PENDING/ACTIVE müşteri kullanıcısı varsa çıkar; aday kişi teklif binasının `manager_contact` (BUILDING kapsamı), yoksa carinin `contact` (CUSTOMER kapsamı). Uygun değilse sessizce çıkar, hata fırlatmaz.

## Müşteriyle iletişim (22.12.2026) — gereksinimler §4 "Müşteriyle iletişim"

### Ödeme hatırlatmasında uygulama bildirimi
- `paymentReminderSchema.channels` artık `SMS | EMAIL | APP` (en çok 3). Yeni uç `POST /account/reminders/preview` (`account.manage`; gövde `customerIds`) → `{ customers, app: { users, customers, pushOn, providerConfigured } }`. Başka firmanın carisi RLS ile görünmez (0 döner).
- Alıcı hesabı `reminderAppRecipients(tx, customerId)` (`account/reminder.service.ts`): müşteri rolünde `portal.pay` olan, `resident` olmayan, cariye (`CUSTOMER`) ya da carinin **tek** etkin binasına (`BUILDING`) atanmış aktif kişiler ∩ `activeDevices` (iptal edilmemiş, oturumu açık cihaz). `pushOn` = `canReceiveApp` olanlar. Uygulama kurulu ama bildirim izni yoksa zil satırı yine yazılır.
- Gönderim aynı hatırlatma işleminde `notifyUsers(..., 'portal.payment_reminder', { url: '/portal/account', customerId, reminderId })`. Tür `CUSTOMER_NOTIFICATION_TYPES`'a eklendi (kategori `CUSTOMER_UPDATES`, acil değil → sessiz saat uygulanır). Metin `notifications.portal.payment_reminder` (tutar yok). Yalnız APP seçilip alıcı yoksa `skipped.reason = NO_APP`. Denetim `account.reminder_sms` kaydına `appUsers` eklendi.
- Telefon uygulaması: `appRouteForUrl('/portal/account') → /portal/account`; yeni ekran `app/portal/account.tsx` (`GET /portal/account` + `GET /portal/account/:id/statement`, son 15 hareket; ödeme ve PDF `openWeb`). `MOBILE_PUSH_PROVIDER=none` iken `APP` mesajı `SKIPPED / PROVIDER_NOT_CONFIGURED` olur, zil satırı kalır (özellik bildirimsiz de çalışır).
- Testler: API `test/odeme-hatirlatma-uygulama.test.ts`, e2e `e2e/reminder-app.spec.ts`, mobil `src/push/channels.test.ts`.

### Panelden müşterilere duyuru
- **Tablolar** (`20261231175000_duyuru`): `announcement` (`title`, `body`, `level` CRITICAL/URGENT/IMPORTANT, `target` jsonb = `announcementTargetSchema`, `sms`, `recipient_count`, `sms_count`, `created_by_id`, `archived_at`) ve `announcement_recipient` (`announcement_id`, `user_id` tekil çift, `customer_id`, `building_id`, `role_key`, `read_at`). RLS `tenant_isolation`, uygulama rolüne DELETE yok. Geçiş `announcement.manage` iznini hazır ofis rolüne ekler.
- **Alıcı çözümü** `announcements/recipients.ts` `announcementRecipients(tx, target)`: müşteri tarafı `CUSTOMER`/`BUILDING` rol atamaları (etkin kişi, arşivsiz rol), şirket rolü olan kişi hariç; cari aktif ve arşivsiz, bina ataması arşivli binada değil. `SELECTED`: kişi kimliği ∪ (rol süzgeciyle) cari kimliği ∪ kapsam binalarından biri seçili; `DISTRICT`: kapsam binalarından birinin `district`'i (`toLocaleLowerCase('tr')`, boşluk kırpılmış) seçili; `ALL`: rol süzgeci. Kişi başına ilk eşleşen atama yazılır.
- **Uçlar (personel):** `GET /announcements` (geçmiş; `readCount` gruplu sayım), `GET /announcements/:id` (alıcılar; telefon `maskPhone`), `GET /announcements/targets?q=` (ilçeler + cari/bina/portal kullanıcısı araması, 10'ar), `POST /announcements/preview` (`{ target, sms, title?, body? }` → `recipients`, `byRole`, `app.users/pushOn`, `sms.recipients/segmentsEach/segments`), `POST /announcements` (`createAnnouncementSchema`). Hepsi `announcement.manage` + `assertCompanyUser`. Alıcı yoksa `409 ANNOUNCEMENT_NO_RECIPIENTS`. Denetim `announcement.send`.
- **Gönderim** tek işlemde: duyuru + alıcı satırları + `notifyUsers(type, { url: '/portal/messages?announcement=<id>', announcementId, title, level })`. Tür seviyeden: `portal.announcement_critical|urgent|important` (`ANNOUNCEMENT_NOTIFICATION_TYPES`). Kritik: `isUrgentNotification` → sessiz saat yok, `priority: high`, iOS `time-sensitive`, kategori `CUSTOMER_URGENT` (kilitli, Android `customer_urgent`); diğerleri `CUSTOMER_UPDATES`. SMS seçiliyse alıcı başına `enqueue(kind: 'ANNOUNCEMENT', target: USER + customerId)` (carinin `smsEnabled`'ı `resolve` içinde uygulanır; kritikte `urgent`), `dedupe ANNOUNCEMENT:<id>:<userId>`. `ANNOUNCEMENT` mesaj türü düzenlenemez (`{company}: {title} - {body}`).
- **Uçlar (müşteri, `portal.read`):** `GET /portal/announcements` (yalnız kendi alıcı satırları; `customerAnnouncementView`: id, başlık, metin, seviye, tarih, okundu — hedef, oluşturan ve sayılar yok), `POST /portal/announcements/:id/read` (kendi satırı yoksa 404; aynı duyurunun zil satırları da okunur), `GET /portal/inbox` (Mesajlar rozeti: `{ announcements, conversations, total }`).
- **Web:** panel `/announcements`, `/announcements/new`, `/announcements/[id]`; ortak `components/messages/announcement-card.tsx` (`LEVEL_CARD/LEVEL_TONE`: kritik `danger`, acil `warning`, önemli `info`). Portal `/portal/messages`; menü maddesi `count: 'portalMessages'` ve müşteri alt çubuğunda rozet (`lib/portal-inbox.ts`).
- **Telefon:** portal sekmesi `messages` (`tabBarBadge` = `/portal/inbox` toplamı), `src/portal/announcement-card.tsx`. `appRouteForUrl` artık sorgu dizgesini korur: `/portal/messages?announcement=…` uygulamada Mesajlar'ı açar.
- Testler: API `test/duyuru.test.ts` (hedef/önizleme, gönderim, okundu, SMS, yetki: teknisyen/müşteri/izni alınmış ofis 403, firma ve müşteri izolasyonu), e2e `e2e/announcements.spec.ts`.

### Müşteri mesajları (konuşmalar)
- **Tablolar** (`20261231176000_musteri_mesaj`): `conversation` (`number` MS-YYYY-NNNN `nextDocumentNumber(..., 'CONVERSATION', 'MS')`, `subject`, `recipient` MANAGEMENT/OFFICE/TECHNICIAN, `technician_id`, `customer_id`, `building_id`, `created_by_id`, `assignee_id`, `status` OPEN/RESOLVED, `resolved_at/by`, `last_message_at`, `last_customer_message_at`, `last_staff_message_at`, `customer_read_at`, `staff_read_at`, `archived_at`, `version`) ve `conversation_message` (`side` CUSTOMER/STAFF, `internal`, `body`, `author_id`). RLS `tenant_isolation`, uygulama rolüne DELETE yok. Okunmamış = son karşı taraf mesajı > kendi okuma anı (ayrı okundu tablosu yok; konuşmayı tek müşteri kişisi görür).
- **İzinler:** `portal.message` (bina yöneticisi, görevli, sakin), `conversation.read` (hepsini görme), `conversation.reply` (kendisine/binasına yazılanı görme + yanıt + çözüldü), `conversation.manage` (atama). Ofis: üçü; teknisyen: `reply`. Geçiş hazır rollere ekler.
- **Kapsam** `ConversationService.staffScope`: `conversation.read` → tümü; değilse `technician_id = ben ∨ assignee_id = ben ∨ (recipient = TECHNICIAN ∧ building_id ∈ bakım/arıza teknisyeni olduğum asansörlerin binaları)`. Kapsam dışı 404. Müşteri: `created_by_id = ben` (başka hiçbir kural yok). Görünüm ayrımı: `customerView` (iç not yok, atanan yok, personel adı `shortPersonName`, usta kimliği yok) / `staffView` (telefon `maskPhone`).
- **Uçlar (personel, hepsi `assertCompanyUser`):** `GET /conversations?filter=&customerId=&q=&cursor=&limit=` (`conversation.reply`), `GET /conversations/summary` (sekme sayıları + `unread` menü rozeti), `GET /conversations/assignees` ve `POST /conversations/:id/assign` (`conversation.manage`; atanan `conversation.reply|read` sahibi olmalı, değilse `400 CONVERSATION_ASSIGNEE_INVALID`), `GET /conversations/:id` (iç notlar dahil; okundu işaretler, gözüyle bakarken yazmaz), `POST /conversations/:id/messages` (`{ body, internal }`), `POST /conversations/:id/resolve|reopen`.
- **Uçlar (müşteri, `portal.message`):** `GET /portal/conversations`, `GET /portal/conversations/options` (binalar + `buildingTechnicians` kısaltılmış adla), `POST /portal/conversations` (`createConversationSchema`; bina kapsam dışıysa 404, birden çok binada bina yoksa `400 CONVERSATION_BUILDING_REQUIRED`, usta binanın ustası değilse `400 CONVERSATION_TECHNICIAN_INVALID`), `GET /portal/conversations/:id`, `POST /portal/conversations/:id/messages` (çözülmüşü yeniden açar). `GET /portal/inbox.conversations` = yanıtı okunmamış konuşma sayısı.
- **Bildirim:** `conversation.new|reply|assigned` (personel; kategori `MY_WORK`; `data.conversationId` → `pushUrl` `/customer-messages/<id>`), `portal.message_reply` (müşteri; `CUSTOMER_UPDATES`, sessiz saat; `url: /portal/messages?conversation=<id>`; uygulama bunu `/portal/messages/<id>` ekranına çevirir). Alıcı `staffRecipients`: atanan → usta → yetkililer (MANAGEMENT) → açık `conversation.read` sahipleri (OFFICE; yoksa yetkililer).
- **Denetim:** `conversation.create|customer_reply|reply|note|resolve|reopen|assign`.
- **Web:** `/customer-messages`, `/customer-messages/[id]`, `components/conversations/*` (ortak `Thread`/`ReplyBox`, satır, cari kartı); portal `/portal/messages` (Mesajlarım + Duyurular), `/portal/messages/new`, `/portal/messages/[id]`. **Telefon:** `app/portal/(tabs)/messages.tsx`, `app/portal/messages/new.tsx`, `app/portal/messages/[id].tsx`.
- Testler: API `test/musteri-mesaj.test.ts` (alıcılar, görünürlük: sakin/yönetici/teknisyen/ofis, iç not, yanıt bildirimleri, çözüldü/yeniden açma, atama, 403'ler, firma izolasyonu), e2e `e2e/customer-messages.spec.ts`, mobil `src/push/channels.test.ts`.

## Ar-Ge tur 8 (satış tamamlama) (22.12.2026) — gereksinimler "Ar-Ge tur 8 (satış tamamlama)"
- **Sözleşme: PDF ucu.** `GET /contracts/:id/pdf` (`contract.read`; kapsam: kiracı RLS, başka firmada `404`). `contracts/contract-pdf.service.ts` (`ContractPdfService.data/render`) veriyi kendi seçimiyle okur (cari adres/vergi/telefon, bina adresi, asansör `code`, `identityNo`, `name`, fiyat geçmişi); `contracts/contract.pdf.ts` (`renderContractPdf`, pdfkit; teklif PDF'inin başlık/tablo/imza kalıbı). `ContractPdfData` tipinde maliyet alanı yoktur; `importData` okunmaz. Fiyat: asansör satırının referans gündeki fiyatı (`priceAt`; referans = bugün, sözleşme aralığına kıstırılmış). Vergi: `calculateCharge({ amount: aylık toplam, vatRate: quoteSettings.defaultVatRate, addVat: customer.addVat, withholdingTenths: customer.defaultWithholdingTenths })` (bakım borcuyla aynı). Metinler `pdf.contract.*` (`pdfMessages` içinde `c_` önekiyle). Çıkarılmış (`removedOn` dolu) satırlar basılmaz. Dosya adı `SZL-2026-0004.pdf`. Sözleşme görünümünde `elevator.identityNo` döner (web uyarısı için).
- **Sözleşme: bitişe kalan gün süzgeci.** Sunucu mevcut `expiringWithin` (0–366) parametresini kullanır; web `expiring` adres parametresini `30|60|90` olarak tutar (`pickParam`), `true` → 30 (geriye uyum).
- **Sözleşme: Yenile.** Yeni uç yok: ayrıntıdaki düğme `POST /contracts/renewal-quotes` (`contract.manage` + `quote.create`) ucunu tek sözleşmeyle çağırır; `created[0].quoteId` teklif ayrıntısına yönlendirilir, `skipped` `OPEN_RENEWAL_QUOTE` ise var olan teklif açılır. Denetim kaydı mevcut `quote.create` akışından.
- **Sözleşme: zam bildirimi.** Yeni mesaj türü `QUOTE_RENEWAL_SENT` (müşteri, SMS + e-posta, düzenlenebilir; değişkenler `company, building, number, amount, date, link`; zorunlu `link`). `QuoteService.sendInTx`, teklif `contractId` + `renewalPeriodStart` taşıyorsa `QUOTE_SENT` yerine bunu kuyruğa yazar (aynı hedef, PDF eki, `dedupe: QUOTE_RENEWAL_SENT:<id>`). `amount` = aylık ücret: birimi `MONTH` olan kalemlerde `(kalem tutarı − genel indirim payı) / miktar` toplamı (`totalsOf`, 2 hane; teklifin KDV ayarına göre yazıldığı gibi, vergi eklenmeden), `formatMoney` ile; `date` = `renewalPeriodStart` (gün.ay.yıl). Uygulama bildirimi `portal.quote_sent` ile aynı (`CUSTOMER_APP_EVENTS`). Varsayılan metinler `messageTemplates.sms|email.QUOTE_RENEWAL_SENT`, tür adı `messages.kind.QUOTE_RENEWAL_SENT`.
- **Sözleşme: testler.** API `test/t8-sozlesme.test.ts` (PDF: izinsiz 403, başka firma 404, PDF verisinde kimlik no/adres var, maliyet anahtarı yok, `pdftotext` varsa metin denetimi; 30/60/90 süzgeci; tek sözleşmeden yenileme ve açık teklifte tekrar açmama; zam bildirimi SMS metni).
- Hedef süre: Ayar `tenant.settings.fault.targets` (`faultSettingsSchema.targets` → `faultTargetsSchema`: `trappedMinutes` 5–1440, varsayılan 30; `urgentMinutes` 10–2880, varsayılan 120; `normalMinutes` 30–10080, varsayılan 480). JSON alanında olduğu için ayar için migration yok; eski kayıtta alan yoksa varsayılan. Kayıt mevcut `PUT /settings/faults` (`settings.manage`, denetim `settings.fault`).
- Hedef süre: Saf hesap `packages/shared/src/fault-target.ts`: `faultTargetTier` (mahsur > acil > normal), `faultTargetMinutes`, `faultTargetStatus(f, targetMinutes, now)` → `REMAINING | OVERDUE | ON_TIME | LATE` + tam dakika (`REMAINING` yukarı, `OVERDUE` aşağı yuvarlanır, en az 1), `splitMinutes`, `clockOffsetFromDateHeader`. Duvar saati; mesai takvimi kullanılmaz. Web, telefon ve sunucu taraması aynı fonksiyonu kullanır.
- Hedef süre: `GET /faults`, `GET /faults/mine`, `GET /faults/:id` ve saha paketi (`GET /field/sync`, `syncFaultView`; pakete `urgent` de eklendi) her arızada `targetMinutes` döner (öncelik hedefi, sunucuda hesaplanır). İstemci `createdAt + targetMinutes` ile bitişi bulur.
- Hedef süre: Sunucu saati: web `lib/api.ts` ve mobil `ApiClient.send` her yanıtın HTTP `Date` başlığından saat farkını tutar (`lib/server-clock.ts`, her iki uygulamada); rozet `useServerNow()` ile dakika başında yenilenir. Rozet: web `components/faults/target-badge.tsx`, mobil `src/components/fault-target.tsx`. Mobilde kuyruktaki `FAULT_ARRIVE` işlemi `arrivedAt` sayılır (`local-state.ts`).
- Hedef süre: Liste süzgeci `GET /faults?overdue=true` (`faultListSchema.overdue`, `fault.read`): `overdueWhere(targets, now)` = açık durum, `arrived_at IS NULL` ve öncelik başına `created_at <= now - hedef`. Web arıza listesinde `overdue` adres parametresi; üst bant değişmedi.
- Hedef süre: Uyarı `FaultService.targetAlerts(now)` — mahsur tekrar uyarısıyla aynı 1 dakikalık zamanlayıcı (testte kapalı, testler elle çağırır). Tüm etkin firmalar taranır; `overdueWhere` + `target_alert_at IS NULL` + `deleted_at IS NULL`; hedefi 24 saatten eski olanlar atlanır (`TARGET_ALERT_MAX_LATE_MS`). Arıza başına işlemde koşullu `updateMany` (`target_alert_at` boş, varılmamış, açık) ve aynı işlemde `notifyUsers(..., 'fault.overdue', { faultId, number, building, elevator, minutes, trapped })`; alıcılar atanmış kişi + `usersWithPermission('fault.assign')` (sahip dahil). SMS yok. Kategori `FAULT_OVERDUE` (COMPANY, PUSH, kapatılabilir; Android kanalı `office_alerts`), tercihlerde yalnız `fault.assign` veya `fault.claim` sahibine listelenir.
- Hedef süre: Migration `20261231163000_ariza_hedef_sure`: `fault.target_alert_at timestamptz(3)` ve kısmi indeks `fault_target_open_idx (tenant_id, created_at) WHERE arrived_at IS NULL AND status IN (OPEN, ASSIGNED, IN_PROGRESS)`.
- Arıza erteleme (23.12.2026): Migration `20261231190000_ariza_ertele`: `fault.postponed_until date`, `postpone_reason text` (iç bilgi; müşteri yollarına, PDF'e ve saha paketine girmez), `postpone_notified_at timestamptz(3)`, kısmi indeks `fault_postponed_due_idx`. Uçlar `POST /faults/:id/postpone {until, reason}` ve `POST /faults/:id/unpostpone` (`fault.assign`); kurallar `@artlift/shared` `postponeFaultSchema`, `postponeRange` (yarın…+90 gün, Türkiye günü), `canPostponeFault` (OPEN/ASSIGNED, mahsur değil), `activePostponement` (rozet). Hatalar: `FAULT_TRAPPED_POSTPONE` (400), `FAULT_POSTPONE_RANGE` (400), `FAULT_POSTPONE_STARTED` / `FAULT_CLOSED` (409). Erteleme `target_alert_at` ve `postpone_notified_at`'i sıfırlar; denetim `fault.postpone` / `fault.unpostpone`.
- Arıza erteleme: hedef süre başlangıcı `faultTargetStart` = max(`created_at`, ertelenen gün 09:00 +03:00); `faultTargetStatus` başlangıçtan önce (varılmadıysa) `null` döner. `overdueWhere` her öncelikte `postponed_until IS NULL OR postponed_until <= tarih(kesim − 6 saat, UTC)` koşulunu ekler (Gecikenler süzgeci ve `targetAlerts` aynı koşul). Aylık özet ve karne `postponedUntil`'i seçer. Liste/ayrıntı/saha paketi `postponedUntil`'i `YYYY-MM-DD` döner.
- Arıza erteleme: `FaultService.postponedDue(now)` aynı 1 dk zamanlayıcıda; ertelenen günü bugün (09:00 geçtiyse) ya da dün olan, OPEN/ASSIGNED, silinmemiş, bildirimi gitmemiş arızalar; koşullu `updateMany` + `notifyUsers(..., 'fault.postponed_due', { faultId, number, building, elevator, date })`, alıcılar atanmış kişi + `usersWithPermission('fault.assign')`. Kategori `MY_WORK`. SMS yok.
- Arıza erteleme web: ortak `components/ui/date-calendar.tsx` (ay görünümü, `monthGrid`, Pazartesi başlangıç, min/max, klavye), `components/faults/postpone-dialog.tsx` (Dialog: telefonda alttan sayfa); arıza ayrıntısı ve `fault-menu.tsx`. Telefon uygulaması değişmedi (rozet hesabı paylaşılan fonksiyonla saha paketindeki `postponedUntil`'e göre kendiliğinden doğru çalışır).
- Hedef süre: Testler: `packages/shared/src/fault-target.test.ts` (hesap, mesai dışı sayılır, yuvarlama, saat farkı), `apps/mobile/src/lib/server-clock.test.ts`, API `test/t8-hedef-sure.test.ts` (ayar yetkisi, liste süzgeci ve hedef alanı, bildirim bir kez / varılmış-iptal-eski arızaya yok / başka firmaya yok, tercih kategorisi).

## Ar-Ge tur 9 (yönetim özeti) (22.12.2026) — gereksinimler "Ar-Ge tur 9 (yönetim özeti)"
- Ay özeti: Uçlar `GET /reports/month-overview?month=YYYY-MM` ve `GET /reports/month-overview/pdf?month=…` (`report.dashboard`; `assertCompanyUser`; `ASSIGNED` kapsam 403). Şema `monthOverviewSchema` (`packages/shared/src/report.ts`; ay boşsa veya gelecekteyse içinde bulunulan ay). Katalog `REPORT_CATALOG.dashboard.monthOverview`. Servis `apps/api/src/reports/month-overview.service.ts` (`MonthOverviewService`); yeni tablo/migration yok.
- Ay özeti: Ay sınırı `monthRange` → `boundsOf` (İstanbul günü 00:00 +03; zaman damgalı alanlarda `gte start, lt end`, gün alanlarında `from..to`). Geçen ay aynı fonksiyonla; kıyas `{ value, previous, change }` (`percentChange`, önceki 0/null ise `null`).
- Ay özeti: Yeniden kullanılanlar: `MaintenanceService.monthCounts` (planlı/yapılan) ve içinde bulunulan ayda `ensurePeriod`; `DashboardService.revenue` (ciro net/brüt, `revenuePredicate`); `ProfitService.report(view=customer, period=custom)` (kâr toplamı, `costMissing`/`estimated`); `faultTimings` + `durationStats` (ortalama varış); `faultTargetMinutes` + `faultTargetStatus` (hedefi aşan = `LATE | OVERDUE`, hedefler `SettingsService.faultSettings().targets`); beklenen gelir `contractPriceOn` kuralının `DISTINCT ON (elevator_id)` toplu sorgusu (yalnız `currency = 'TRY'`); onay sayısı `StaffService.approvals` + web `lib/approval-inbox.ts` ile aynı sayımlar (`faultPartRequest AWAITING_PRICE`, `NOT_STARTED_WHERE`, bekleyen portal kullanıcısı, `inspection PENDING_APPROVAL`, `fieldUnprocessed OPEN`, `accountDeletionRequest OPEN`; her biri aynı izinle).
- Ay özeti: Yanıt bölümleri izinle `null`: `work.maintenance` (`maintenance.read`), `work.faults` (`fault.read`), `work.approvals` (onay kaynağı izni; geçmiş ayda `null`), `money.expectedMonthly` (`contract.read`), `money.revenue/revenueGross` (`account.read`), `money.payments` (`payment.read`), `money.collectionRate` (ikisi birden), `money.staffExpense` (`expense.approve`), `money.advancesPaid` (`advance.manage`), `money.profit` (`PROFIT_PERMISSIONS` + `expense.approve`). Para alanları `toFixed(2)` metin (Decimal), oranlar bir ondalık sayı.
- Ay özeti: Gerçek kâr = `profit.totals.profit` − iş emrine bağlı olmayan (`ref_type IS NULL OR <> 'WORK_ORDER'`) onaylı TL harcama (`spent_on` ayda). İş emrine bağlı harcama kârlılık raporunda teslim gününde zaten düşülür; ikinci kez düşülmez.
- Ay özeti: PDF `renderReportPdf` (yönetim paneli PDF'i düzeni; metinler `reports.monthOverview.*`, `reports.pdf.confidential`), dosya `ay-ozeti_YYYY-MM.pdf`; `ReportExportService.logExport(..., 'report.pdf')` kaydı `report: 'month-overview'`, `hasCost` kâr satırı varsa `true`.
- Ay özeti: Web `apps/web/src/app/(panel)/reports/month-overview/page.tsx` (`StatTile compact`, `Delta` oku, `PdfButton`, Kopyala metni `reportPages.monthOverview.copy.*`); ana sayfa `MonthOverviewLink` (`dashboard.monthCard.*`), Raporlar sayfası özet bandı üç bağlantıya göre ızgara.
- Ay özeti: Testler API `test/t9-ay-ozeti.test.ts` (küçük veri setiyle tüm sayılar, İstanbul ay sınırı 31.10 21:30 UTC → Kasım, 30.11 23:50 UTC → Aralık; iptal/silinen arıza sayılmaz; onay sayısı Onaylar kutusuyla aynı; teknisyen/ofis 403, kâr izni olmayan yöneticide kâr/harcama satırı yok; PDF ve işlem geçmişi; başka firma verisi karışmaz). Web `e2e/month-overview.spec.ts`.
- Karne: Saf hesap `packages/shared/src/scorecard.ts`: `SCORECARD_PERIODS` (`12m` varsayılan, `3m`, `ytd`), `scorecardRange` (ay başından; bugün biter), `scorecardQuerySchema` / `portalScorecardQuerySchema` (+ isteğe bağlı `customerId`), `downtimeIntervals` + `unionLength` (servis dışı aralıklar ve birleşim), `elevatorScorecard` (asansör ölçüleri), `sumScorecards` (toplam; oranlar toplam sayılardan yeniden), `uptimePercent` (2 ondalık, kesinti varken en çok 99,99), `scorecardPercent` (1 ondalık; payda 0 → null). Hedef durumu tur 8 `faultTargetStatus` / `faultTargetMinutes` ile. Birim testi `scorecard.test.ts`.
- Karne: Servis `apps/api/src/reports/scorecard.service.ts` (`ScorecardService.build/office/portalCard/portalCustomers/pdf`), denetleyiciler `reports/scorecard.controller.ts`. Veri: asansör (`archived_at IS NULL`, `lifecycle = ACTIVE`, bina arşivde değil) + arızalar (`status <> CANCELLED`, `deleted_at IS NULL`, `created_at < dönem sonu`; servis dışı süre için dönem öncesi arızalar da okunur) + bakımlar (`deleted_at IS NULL`, `period` dönem ayları). Arızadan okunan alanlar: `status, trapped, urgent, cause, created_at, arrived_at, resolved_at, run_state, prior_run_state, office_closed_by_id, signature_file_id, photo_file_ids`. Fiyat, `internal_note`, `note`, `importData`, teknisyen seçilmez; yanıt tipi yalnız sayı/oran, asansör kodu/adı, bina adı ve etiket. Hedefler `SettingsService.faultSettings().targets`; etiket durumu `labelStatus` + `inspectionSettings().reminderDays` en büyüğü. Yeni tablo/migration yok.
- Karne: Uçlar — panel `GET /customers/:id/scorecard?period=` ve `GET /customers/:id/scorecard/pdf` (`customer.read` + `report.read`, `assertCompanyUser`, cari `customerScopeWhere` ile; başka firma/kapsam dışı `404`, teknisyen `403`). Portal `GET /portal/reports/scorecard?period=&customerId=`, `GET /portal/reports/scorecard/customers`, `GET /portal/reports/scorecard/pdf` (`portal.report_monthly`; yalnız `PortalService.scope().managerBuildingIds` binalarındaki asansörler; `customerId` verilmezse yöneticinin ad sırasına göre ilk binasının carisi; kapsamda binası olmayan cari `404`; görevli/sakin `403`).
- Karne: PDF `renderReportPdf` (B.7 ortak düzeni: başlık, `pairs` özet, asansör tablosu, tanım notu); metinler `reports.scorecard.*` (sunucu `t()` ve web aynı anahtarlar), kişinin dili yoksa firma dili. Dosya adı `karne_<başlangıç>_<bitiş>.pdf`. İz kaydı `report.pdf` (`entityType: report`, `entityId: scorecard`, `hasCost: false`, `portal`); İndirme geçmişi süzgecinde `scorecard`.
- Karne: Web — `components/reports/scorecard.tsx` (`ScorecardView`, `ScorecardPeriodSelect`, `CustomerScorecardCard`); cari ayrıntısında `AccordionItem id="scorecard"` (arıza geçmişinin arkası; `!prospect && customer.read && report.read`), veri yalnız bölüm açıkken ya da geniş ekranda istenir. Portal sayfası `app/(panel)/portal/reports/scorecard/page.tsx`, menü `nav.portalScorecard` (`portal.report_monthly`, müşteri tarafı).
- Karne: Testler — API `test/t9-karne.test.ts` (küçük veriyle hesap: servis dışı 180 dk, ortalama varış 310 dk, hedef %50, mahsur 20 dk, bakım zamanında/geç/yapılmadı, form oranları; iptal (Hatalı ihbar) ve silinen arıza hariç; son 3 ay; açık "çalışmıyor" arızada süre şimdiye kadar; ofis 200, teknisyen 403, başka firma 404; PDF ve yanıt maliyet/iç not içermez, `pdftotext` varsa metin denetimi; iz kaydı; portal yönetici yalnız kendi binası, cari listesi, PDF, başka cari 404, görevli/sakin 403, şirket ucu 403).

## Ar-Ge tur 10 (dağıtım panosu) (22.12.2026) — gereksinimler "Ar-Ge tur 10 (dağıtım panosu)"
- Uç: `GET /dispatch/board?date=YYYY-MM-DD` (`fault.assign`; `assertCompanyUser`; `isAssignedScope` → 403). Şema `dispatchBoardSchema` (`packages/shared/src/dispatch.ts`; boşsa bugün, Türkiye saati; geçersiz gün 422). Denetleyici `apps/api/src/faults/dispatch.controller.ts`, servis `faults/dispatch.service.ts` (`DispatchService.board`). **Yeni tablo / migration / konum takibi yok.** Firma süzgeci `PrismaService.tx(tenantId)` (RLS) ile.
- Yeniden kullanılanlar: açık arızalar `FaultService.list({ tab: 'open', limit: 200 })` sayfa sayfa (en çok 1000, üstü `truncated: true`; `targetMinutes` aynı); sıra `sortDispatchFaults` (mahsur > acil > normal, aynı öncelikte `OPEN` önce, sonra `createdAt`), aşama `dispatchFaultStage` (`OPEN`→`POOL`, `ASSIGNED`+`departedAt`→`EN_ROUTE`, `ASSIGNED`→`ASSIGNED`, `IN_PROGRESS`→`ON_SITE`). Günün bakımları yeni `MaintenanceService.day(auth, date)` (`plannedDate = gün` ∪ `completedAt` o Türkiye günü; `deletedAt IS NULL`; liste kuralı `COMPLETED` ya da asansör aktif; `listView` ile `overdue`/`responsible`; bugünse `overdue` sayısı liste süzgeci `when=OVERDUE` + `carryOver`; ay açılabiliyorsa `ensurePeriod`), bakım bölümü `maintenance.read` yoksa `null`. Nöbet `OnCallService.now(auth, an)` (bugün şimdi; diğer gün o gün 12:00 +03), izin `OnCallService.onLeaveIds(tenantId, gün)`, mesai yeni `AttendanceService.dayStatus(tx, userIds, gün)` (`today()` ile aynı kural, `effective` düzeltilmiş kayıtlar; yarın için çağrılmaz → `attendance: null`).
- Teknisyenler: `staffWhere` + rolünde `fault.claim` ya da `maintenance.perform` olan ∪ panodaki arıza atananı / bakım sorumlusu. Satır: `onCall, onLeave, attendance{checkedIn,startedAt,endedAt}, openFaults, onSite, maintenances, maintenancesDone, faultIds, maintenanceIds, lastLocation`. Sıra: mesaide/sahada (0) > diğer (1) > izinde (2), içinde ad sırası.
- Son bilinen konum (`DispatchService.lastLocations`): pencere = seçilen geçmiş gün ya da (bugün/yarın) bugünün başından şimdiye. Kaynaklar `fault.latitude/longitude` (`assignee_id`, `arrived_at` pencerede; sahaya varışta telefonun konumu), `maintenance.latitude/longitude` (`performed_by_id`, `started_at` pencerede), `attendance_event.latitude/longitude` (`dayStatus().located`, CHECK_IN/CHECK_OUT). Zaman `location_captured_at ?? olay anı`; en yenisi. Yedek `LAST_BUILDING`: son `DISPATCH_LAST_BUILDING_DAYS` (30) günde en son varış (`distinct assignee_id`, `arrived_at desc`) ya da bakım başlatma (`distinct performed_by_id`, `started_at desc`) binasının `building.latitude/longitude`'u (zaman: varış ya da bakımın bitişi/başlangıcı). Kaynak listesi `DISPATCH_LOCATION_SOURCES`.
- Yanıt: `{ date, today, generatedAt, faults[], truncated, maintenances[] | null, overdueMaintenances | null, technicians[], onCall{inWorkHours,userId} }`. Arıza satırında yalnız pano alanları (iç not, bildiren telefonu, fiyat yok).
- Web: `apps/web/src/app/(panel)/dispatch/page.tsx` (üç sütun `lg:grid-cols-[22rem_1fr_1.25fr]`, telefonda `role=tablist` Liste/Teknisyenler/Harita; `refetchInterval: 60_000`; gün `istanbulDate(serverNow())` ± 1; hedef rozeti `components/faults/target-badge.tsx`), harita `components/dispatch/dispatch-map.tsx` (`loadMaps`, `hasMapsKey`, `DEFAULT_CENTER` artık `components/registry/location-picker.tsx`'ten dışa açık; `google.maps.Marker` + `SymbolPath.CIRCLE`, renkler `DISPATCH_COLORS`; bilgi penceresi içeriği DOM düğümleriyle, HTML yorumlanmaz; anahtar yoksa/yüklenemezse `data-testid=dispatch-map-info` bilgi kutusu). Menü `nav.dispatch` (`fault.assign`, Saha işleri'nde Arızalar'ın altında). Metinler `dispatch.*` (tr/en).
- Testler: ortak `packages/shared/src/dispatch.test.ts` (aşama, sıra, gün sınırı, tarih şeması, baş harf); API `test/t10-dagitim-panosu.test.ts` (ofis/yetkili 200, teknisyen 403, geçersiz tarih 422, başka firmanın arızası ve personeli gelmez; mahsur > acil > normal ve havuz önce; iptal/kapalı/silinen gelmez; havuzda/atandı/yolda/sahada; sahaya varış konumu `FAULT_ARRIVAL`; izindeki işaretli ve en sonda; nöbetçi; Günü başlat → mesaide + `CHECK_IN` konumu; eski varış → `LAST_BUILDING`; yarın izin/mesai; günün bakımı, dün yapılmamış → `OVERDUE`, bugünkü geciken sayısı). Web `e2e/dispatch.spec.ts`, `e2e/menu.spec.ts` (yetkili ve ofis menüsünde var, teknisyende yok ve adresle açılmaz).

## Ar-Ge tur 10 ikinci adım (23.12.2026) — gereksinimler "Ar-Ge tur 10 — ikinci adım: panodan atama"
- **Sunucuda değişiklik yok** (yeni uç / tablo / migration yok). Arıza: `POST /faults/:id/assign` (`fault.assign`; `OPEN`/`ASSIGNED`, değilse 409 `FAULT_NOT_ASSIGNABLE`; yanıt `warnings: ['ASSIGNEE_ON_LEAVE']`). Bakım: `POST /maintenance/plan { ids: [id], technicianId }` (`maintenance.manage`; yalnız `PLANNED`, değilse `updated: 0` → web "atanamadı").
- Web: `apps/web/src/components/dispatch/use-board-assign.ts` (`useBoardAssign`): atama **5 sn bekletilir** (`UNDO_MS`), sonra uç çağrılır; "Geri al" bekleyeni siler (istek hiç gitmez). Gerekçe: havuza geri koyan uç yok, havuzdan atanan arızanın "önceki atamaya dönüşü" ancak hiç kaydetmemekle olur; yanlış kişiye bildirim/SMS da gitmez. Toast `sonner` (id = `fault:<id>` / `maintenance:<id>`, aynı iş yeniden bırakılırsa son bırakılan geçerli); ✕ (`onDismiss`) ve sayfadan çıkış (unmount) hemen kaydeder; sekme kapanırken `pagehide` + `fetch(..., { keepalive: true })`. Kayıt sonrası `['dispatch']` ve `['faults']`/`['maintenance']` sorguları yenilenir; bekleyen/kaydedilen atama `applyOverlay` (sayfada) ile panoya bindirilir (iş yeni sahibinde, sayılar ona göre; kart altında "atanıyor…/kaydediliyor…").
- Sürükle-bırak: **yerel HTML5 drag** (`draggable`, `dragstart/dragover/drop`), **ek bağımlılık yok** (@dnd-kit eklenmedi: tek tür hareket var — karttan satıra; sıralama/animasyon gerekmiyor; Hızlı menü düzenleyicisi de kütüphanesiz). Yalnız `(pointer: fine)` cihazda açılır (telefonda dokunmatik sürükleme yok; iOS'un uzun basışla yerel sürüklemesi de kapalı kalsın diye). Kartta `data-draggable`, teknisyen satırında `data-drop-over`.
- Sürüklemeye alternatif: her verilebilir kartta "Ata"/"Devret" düğmesi (`aria-label` "Ata: <numara>") → ortak `AssignPicker` (controlled; `components/faults/assign-picker.tsx`). Harita: `DispatchMap` `onAssign` + `MapPoint.assignLabel` (bilgi penceresinde DOM düğmesi) ve haritanın altında seçili iş satırı `data-testid=dispatch-selected` (anahtarsız da çalışır).
- Verilebilir: arıza `stage !== 'ON_SITE'`; bakım `state ∈ {PLANNED, OVERDUE}` ve `can('maintenance.manage')`. İzin uyarısı istemcide panodaki `onLeave`'den (arızada yalnız bugün seçiliyken; bakımda seçilen gün), arızada sunucunun `ASSIGNEE_ON_LEAVE`'i de (istemci uyarısı gösterilmediyse) `staff.warning.ASSIGNEE_ON_LEAVE`.
- Metinler `dispatch.assign.*` (tr/en). Testler: `e2e/dispatch-assign.spec.ts` (sürükle-bırak → Geri al → 6 sn sonra hâlâ havuzda; yeniden bırak → 5 sn sonra kayıt; devret + ✕ hemen kayıt; yetki: `fault.assign` + `maintenance.read` olan özel rolde bakım kartı salt okunur, `POST /maintenance/plan` 403), `e2e/dispatch-assign.mobile.spec.ts` (telefonda sürükleme yok; Ata seçici ile arıza; Harita sekmesindeki "Teknisyene ata" ile bakım), `e2e/dispatch.spec.ts` güncellendi.

## Ar-Ge tur 11 (22.12.2026) — gereksinimler "Ar-Ge tur 11"
- Görev: Tablo `task` (migration `20261231181000_gorev`): `id, tenant_id, title, note, assignee_id → app_user, due_at timestamptz, ref_type (CUSTOMER|QUOTE|FAULT|CONTRACT|MAINTENANCE|CALL) + ref_id (çok biçimli, yabancı anahtar yok; oluştururken sunucu kaydın firmada var olduğunu doğrular), customer_id → customer (kayıttan türetilir), status (OPEN|DONE|CANCELLED), notified_at, created_by_id, created_at, updated_at, completed_at, completed_by_id, completion_note, cancelled_at, cancelled_by_id, archived_at, version`. İndeksler `(tenant_id, assignee_id, status, due_at)`, `(tenant_id, status, due_at)`, `(tenant_id, ref_type, ref_id)`, `(tenant_id, customer_id)`, `(tenant_id, created_by_id)`. RLS `tenant_isolation` + `FORCE`; `artlift_app` SELECT/INSERT/UPDATE, DELETE yok. Migration mevcut firmalarda hazır rollere izin ekler (ofis `task.read`+`task.manage`, teknisyen `task.read`; yetkili zaten hepsi).
- Görev: İzinler `task: ['read', 'manage']` (`packages/shared/src/permissions.ts`; hazır şablonlar aynı). Ortak şemalar `packages/shared/src/task.ts` (`TASK_REF_TYPES`, `TASK_STATUSES`, `createTaskSchema`, `updateTaskSchema`, `completeTaskSchema`, `taskListSchema`, `TASK_REF_PERMISSION`, `taskDueState`, `TASK_DUE_NOTIFICATION = 'task.due'`).
- Görev: Uçlar (`apps/api/src/tasks/tasks.controller.ts`, `TasksService`; hepsi `assertCompanyUser`): `GET /tasks` (`task.read`; `view=mine|created|all`, `status=open|done|cancelled|all`, `due=overdue|today`, `refType+refId`, `customerId`, `limit`; yanıt `{ items, hasMore, counts: { open, overdue, today } }`; sayılar aynı görünümün açık görevleri), `GET /tasks/assignees` (`task.manage`; `staffWhere` + rolünde `task.read`/`task.manage` olan ya da firma sahibi), `GET /tasks/:id` (`task.read`), `POST /tasks` (`task.manage`), `PATCH /tasks/:id` (`task.manage`; `version` zorunlu, uyuşmazsa `VERSION_CONFLICT`; yalnız açık; `due_at` değişirse `notified_at = null`), `POST /tasks/:id/complete` (`task.read`; `task.manage` ya da atanan kişi), `POST /tasks/:id/cancel` (`task.manage`). Kapsam: `isAssignedScope(auth)` → her okumada ve yazmada `assignee_id = kendisi` süzgeci (başkasınınki 404), açma/düzenleme/iptal 403, `view=all|created` 403 yerine yalnız kendi görevleri. Kayda göre süzgeç (`refType`/`customerId`) ve oluşturmada `TASK_REF_PERMISSION` izni aranır (CUSTOMER→`customer.read`, QUOTE→`quote.read`, FAULT→`fault.read`, CONTRACT→`contract.read`, MAINTENANCE→`maintenance.read`, CALL→`call.read`). Hata kodları `TASK_REF`, `TASK_ASSIGNEE`, `TASK_NOT_OPEN`. Satırda `ref { type, id, label }` (müşteri adı / belge numarası / görüşme kişisi; `label` toplu sorguyla), `customer {id,name}`, `assignee`, `createdBy`, `completedBy` adları, `overdue`.
- Görev: İz kaydı `task.create`, `task.update`, `task.complete`, `task.cancel` (`entityType: task`). Görüşme bağı: CALL görevi tamamlanınca aynı işlemde görüşme notu açıksa `callback_done_at/by/result` yazılır ve `call.done` iz kaydı; `CallNotesService.markDone` aynı işlemde o nota bağlı açık görevleri `DONE` yapar (`task.complete`, `after.via = 'call'`).
- Görev: Bildirim `TasksService.dueAlerts(now)` — süreç içi 1 dakikalık zamanlayıcı (testte kapalı, testler elle çağırır). Etkin firmalarda `status = OPEN, archived_at IS NULL, notified_at IS NULL, due_at ≤ now, due_at > now − 24 saat` (`TASK_ALERT_MAX_LATE_MS`); görev başına koşullu `updateMany` (`notified_at IS NULL`, açık) ve aynı işlemde `notifyUsers(..., 'task.due', { taskId, title, url: '/tasks?view=mine' })` yalnız atanana. Push metni `notifications.push.task_due` (başlıksız), zil `notifications.task.due`. Kategori `TASK_REMINDERS` (COMPANY, PUSH, kapatılabilir; Android kanalı `my_work`); tercihlerde yalnız `task.read` sahibine listelenir. Web zil birleştirmesinde `taskId` kayıt anahtarı.
- Görev: Web — `apps/web/src/lib/tasks.ts` (türler, `useTaskList`), `components/tasks/task-dialog.tsx` (aç/düzenle; personel seçici `/tasks/assignees`, tarih + saat), `components/tasks/task-row.tsx`, `components/tasks/record-tasks-card.tsx` (`<RecordTasksCard refType=… refId=… label=… />` ya da `customerId`; ayrıntı sayfalarına 1–2 satırla eklenir: cari, teklif, arıza, sözleşme), `components/tasks/today-tasks.tsx` (ana sayfa; boşsa `null`), sayfa `app/(panel)/tasks/page.tsx` (`?view=`, `?status=`). Menü `nav.tasks` (`task.read`, Genel'de Benim işlerim'in altında; teknisyenin düz listesinde Benim işlerim'den sonra). Benim işlerim'de `LinkTile` "Görevlerim". Görüşme satırında "Görev yap" (`call.manage` + `task.manage`). Metinler `tasks.*`, `permissions.task.*`, `notificationCategories.TASK_REMINDERS`, `audit.actions.task.*` (tr/en).
- Görev: Testler — ortak `packages/shared/src/task.test.ts` (şema, gecikti/bugün hesabı, kategori); API `test/t11-gorev.test.ts` (ofis açar/düzenler/tamamlar/iptal; teknisyen yalnız kendine atananı görür, başkasınınkini göremez/değiştiremez/tamamlayamaz (404), açamaz (403), kendi görevini tamamlar; başka firmanın görevi 404 ve başka firmanın kaydına bağlanamaz; `task.read` olmayan kişiye görev verilemez; bildirim bir kez ve son zaman değişince yeniden; 24 saatten eski atlanır; tamamla iz kaydı; görüşme bağı iki yönde; kayda/cariye göre liste; müşteri tarafı 403). Web `e2e/menu.spec.ts` (Genel'de ve teknisyen listesinde "Görevler").

- Takvim: Uç `GET /calendar?from=YYYY-MM-DD&to=YYYY-MM-DD&technicianId=uuid` (denetleyici `apps/api/src/calendar/calendar.controller.ts`, servis `calendar/calendar.service.ts`). Şema `calendarQuerySchema` (`packages/shared/src/calendar.ts`): `from`/`to` zorunlu, `to >= from` (`errors.date_range`), iki uç dahil en çok `CALENDAR_MAX_DAYS` = 62 gün (`errors.calendar_range_too_long`), geçersiz gün / uuid → 422. **Yeni tablo / migration yok.** Firma süzgeci `PrismaService.tx(tenantId)` (RLS).
- Takvim: Yetki serviste (denetleyicide `@RequirePermission` yok; müşteri tarafı genel denetimde 403): `assertCompanyUser`; **ofis modu** (`mode: 'ALL'`) = `maintenance.read` (veya sahip) ve `!isAssignedScope`; değilse **kendi takvimi** (`mode: 'SELF'`) = `maintenance.perform`, `technicianId` boş ya da kendisi olmalı (başkası 403), tüm kaynaklar `auth.userId` ile süzülür; ikisi de yoksa 403. Kaynak izinleri: denetim `inspection.read|manage|record`, izin listesi ofiste `leave.read|leave.approve` (kendi takviminde her zaman kendi izinleri), nöbet `oncall.read`; izinsiz kaynak `null`. Tatiller herkese.
- Takvim: Kaynaklar (yeniden kullanılan): bakımlar yeni `MaintenanceService.range(auth, from, to, { technicianId, take })` — tur 10 `day` artık aynı özel `rangeRows` süzgecini çağırır (planlanan gün aralıkta ∪ `completedAt` aralıkta Türkiye günü; `deletedAt IS NULL`; liste kuralı; `technicianId` → `mineOr`; aralıktaki planlanabilir aylar için `ensurePeriod`). Gösterim günü: tamamlanan → `istanbulDate(completedAt)`, değilse `plannedDate`; aralık dışına düşen ayıklanır. Durum `DispatchMaintenanceState` (DONE / OVERDUE / IN_PROGRESS / PLANNED). Denetim `InspectionService.listAppointments(auth, { from, to, technicianId, limit: 500 })` (kapsam kuralı orada), `CANCELLED` ayıklanır. İzin `leave_request` (`APPROVED`, `REQUESTED`; aralıkla kesişen). Nöbet `on_call_week` (`week_start` ∈ [weekStartOf(from), to], `user_id` dolu). Tatil `SettingsService.workHours().holidays`. Teknisyen listesi `fieldStaffWhere(extraIds)` (dağıtım panosundaki satır kuralı `oncall.service.ts`'e taşındı; iki uç aynı yardımcıyı kullanır).
- Takvim: Çakışma: yapılmamış bakımın / sonuçlanmamış randevunun sorumlusu o gün **onaylı** izindeyse `leave: { leaveId }` (izin listesi izni yoksa `leaveId: null`); nöbet haftasında `onLeave` haftanın pazartesisine göre. Yanıt: `{ from, to, today, mode, technicianId, maintenances[], inspections[]|null, leaves[]|null, onCall[]|null, holidays[], truncated, technicians[], canReassign }` (`canReassign` = `maintenance.manage`). Bakım satırında yalnız takvim alanları (fiyat, imza, konum yok).
- Takvim: Web `apps/web/src/app/(panel)/calendar/page.tsx`; menü `components/nav.ts` (`/calendar`, `when: maintenance.read || maintenance.perform`; 23.12.2026 inMenu kalktı, teknisyenin düz menüsünde `FLAT_ORDER` içinde Nöbet takviminden sonra). Izgara `monthGrid(month)` (pazartesi başlangıçlı 4–6 hafta; istek aralığı ızgaranın ilk–son günü), hafta `weekStartOf(date)` + 6. Adres `view` / `date` / `technicianId` (`lib/url-filters.ts` `useFiltersInUrl` + `pickParam`). Masaüstü `md:` ızgara (`role=grid`), telefonda gün listesi (`md:hidden`). Renkler sayfadaki `CALENDAR_COLORS` (bakım mavisi `DISPATCH_COLORS.MAINTENANCE` ile aynı). "Teknisyene ver" → `/maintenance?period=…&technicianId=…&status=PLANNED`. Ek bağımlılık yok. Çeviriler `calendar.*`, `nav.calendar`, `errors.calendar_range_too_long`.
- Takvim: Testler: ortak `packages/shared/src/calendar.test.ts` (62 gün sınırı, ters aralık, ızgara); API `apps/api/test/t11-takvim.test.ts` (ofis/yetkili 200, depo 403, 62 gün 200 / 63 gün 422, ters/eksik/geçersiz 422; başka firmanın verisi ve personeli gelmez; beş kaynağın birleşmesi, onaylı izindeki teknisyenin bakımı ve randevusu işaretli, onay bekleyen işaretsiz; yapılan bakım yapıldığı günde; silinen bakım ve iptal randevu gelmez; teknisyen süzgeci; teknisyen yalnız kendi takvimi, başkasıyla süzerse 403); e2e `apps/web/e2e/calendar.spec.ts`, menü `e2e/menu.spec.ts` (Saha işleri listesine "Takvim").
- Anket: Migration `20261231183000_anket_garanti` — `fault_survey` (`tenant_id` + RLS `tenant_isolation`, `artlift_app`'te DELETE yok; `fault_id` tekil = arıza başına en çok bir anket; `token` tekil; `building_id, sent_at` dizini 30 gün kuralı için; `rating` 1–5 CHECK; `answered_at` ile `rating` birlikte dolu; `fault_survey_answer_locked` tetikleyicisi yanıtlanmış kaydın puan/yorum/yanıt anını değiştirmez).
- Anket: Ortak kurallar `packages/shared/src/messaging.ts`: `FAULT_SURVEY` mesaj türü (müşteri, SMS, `{building} {number} {link}`, `link` zorunlu, düzenlenebilir), `messagingSettingsSchema.surveyEnabled` (varsayılan `false`), `SURVEY_INTERVAL_DAYS` (30), `SURVEY_LINK_DAYS` (14), `SURVEY_LOW_RATING` (2), `SURVEY_LOW_NOTIFICATION` (`fault.survey_low`, kategori ofis uyarıları), `SURVEY_TOKEN_RE`, `surveyAnswerSchema` (`rating` 1–5, `comment` ≤ 500).
- Anket: Servis `apps/api/src/faults/survey.service.ts` (`SurveyService`). `afterFieldClose(tx, tenantId, faultId)` yalnız `FaultService.complete` (sahada kapatma) işleminin içinde çağrılır; `officeResolve` ve iptal çağırmaz. Koşullar: ayar açık, arıza `RESOLVED` ve `officeClosedById` boş, anket yok, `building.managerPhone` dolu, binada son 30 günde `sent_at` yok. SMS `ManagerNotifyService.toPhone(..., 'FAULT_SURVEY', { customerId, buildingId, dedupe: FAULT_SURVEY:<arıza> })` ile giden kutusuna (carinin SMS ayarı, aday cari, kapatılmış tür, sessiz saat, aylık sınır outbox kuralları). Kuyruğa yazılırsa (`QUEUED`) anket satırı açılır ve `fault.survey_sent` iz kaydı; atlanırsa satır açılmaz.
- Anket: Bağlantı `<panel adresi>/anket/<token>` (`newPublicToken`, 16 bayt base64url; mevcut imzasız form bağlantısı deseni). Oturumsuz uçlar `PublicSurveyController` (`@Public`, firma `CurrentTenant` = adres/`x-tenant`, sorgu `PrismaService.tx(tenant)` RLS içinde → başka firmanın anahtarı 404): `GET /public/surveys/:token` → `{ company, building, elevator, number, resolvedOn, answered, rating, expired }` (telefon/kişi/ücret yok); `POST /public/surveys/:token` gövde `surveyAnswerSchema`, koşullu `updateMany(answeredAt: null, expiresAt > now)`; yanıtlanmış `409 SURVEY_ALREADY_ANSWERED`, süresi dolmuş `409 SURVEY_EXPIRED`, geçersiz biçim/silinmiş arıza `404`. Hız sınırı GET 60/dk, POST 10/dk. İz kaydı `fault.survey_answer` (puan, yorum var mı). Puan ≤ 2 → `low_alert_at` koşullu yazılır, `notifyUsers(usersWithPermission('fault.assign'), 'fault.survey_low', { faultId, number, rating, building, elevator })` bir kez.
- Anket: `GET /faults/:id` yanıtına `survey` (`SurveyService.forFault`: `{ status: WAITING|ANSWERED|EXPIRED, sentAt, answeredAt, rating, comment }`; yalnız `fault.read` izni olana, diğerine `null`; telefon ve anahtar dönmez).
- Anket: Karne — `ScorecardFault.surveyRating` (isteğe bağlı), `ScorecardMetrics.surveyResponses / avgSurveyRating / surveyRatingSum` (`surveyAverage`, bir ondalık; toplamda toplamdan yeniden). `ScorecardService.build` arızanın `survey.rating`'ini okur (yorum okunmaz). PDF özetinde "Memnuniyet anketi" satırı ve tabloda sütun (`reports.scorecard.survey*`).
- Anket: Web — `app/anket/[token]/page.tsx` (`AuthShell`, yıldızlar `role=radiogroup`; `nav-stack` dışarıdaki sayfalara `anket` eklendi), `components/faults/survey-card.tsx` (arıza ayrıntısı), `components/messages/settings-card.tsx` anahtar, `components/reports/scorecard.tsx` kutu + sütun.
- Garanti: Migration aynı — `elevator.handover_date` (date) ve `elevator.warranty_notice_for` (date; bildirimin gittiği garanti bitişi). Var olan montajlarda `handover_date`, silinmemiş `DELIVERED` son `INSTALLATION` iş emrinin `delivered_at` Türkiye günüyle firma firma doldurulur.
- Garanti: Ortak `packages/shared/src/registry.ts`: `WARRANTY_NOTICE_DAYS` (60), `warrantyInfo({ warrantyStatus, warrantyUntil }, today)` → `{ active, until, daysLeft }` (`OUT_OF_WARRANTY` önce; bitiş günü dahil; bitiş yoksa `IN_WARRANTY`), `warrantyEnd(teslim, ay)` (ay sonu kırpılır), `elevatorFields.handoverDate`, `registryListSchema.warranty` (`EXPIRING`).
- Garanti: `apps/api/src/registry/warranty.service.ts`: `elevatorWarranty(e)` (bugün Türkiye günü), `warrantyExpiringWhere()` (`warrantyStatus <> OUT_OF_WARRANTY`, `warrantyUntil` bugün..bugün+60), `WarrantyService.scan()` saatlik (testte kapalı; testler çağırır): her firmada aktif, arşivde/montajda olmayan asansörlerden `warranty_notice_for <> warranty_until` olanlara koşullu güncellemeyle bir kez `notifyUsers(usersWithPermission('quote.create'), 'elevator.warranty_expiring', { elevatorId, code, elevator, building, until, url: /elevators/<id> })` + `elevator.warranty_notice` iz kaydı.
- Garanti: `ElevatorsService.create/update` teslim tarihi dolu ve bitiş boşsa bitişi `warrantyEnd(teslim, workOrderSettings.warrantyMonths)` ile doldurur; `WorkOrderService.deliver` montajda `handoverDate` yazar. `elevatorView` yanıtına `handoverDate` ve `warranty`. Liste `GET /elevators?warranty=EXPIRING` (kapsam ve teknisyen arama kuralı aynı).
- Garanti: Uyarı alanları — `GET /faults/:id` → `warranty`; `GET /fault-part-requests/:id` → `elevator.warranty` + `warnings` içinde `IN_WARRANTY`; `GET /quotes/:id` → `elevators[].warranty` ve `warrantyWarning` (tür `REPAIR | PARTS | REVISION` ve garantide asansör). Yalnız bilgi; hiçbir işlem engellenmez.
- Garanti: Web — arıza ayrıntısı, parça talebi ve teklif sayfasında sarı `Alert` ("Garanti kapsamında — ücret yazma"), asansör kartında garanti bilgisi + 60 gün kala "Bakım sözleşmesi teklif et" (`/quotes/new?...&type=MAINTENANCE`), asansör formunda "Montaj teslim tarihi", liste süzgeci "Garantisi bitenler (60 gün)" (adreste `warranty=EXPIRING`). Bildirim adresi `data.url`.
- Testler: API `test/t11-anket-garanti.test.ts` (anket: kapalıyken gitmez; açıkken yöneticiye bir kez, oturumsuz bilgi, tek kullanımlık yanıt, 422/409, tetikleyici; 30 gün kuralı, ofisten kapatma/iptal/yöneticisiz bina gitmez; carinin SMS'i kapalıysa satır yok; başka firma 404 ve süresi dolmuş 409; puan ≤ 2 bildirimi ofise/yetkiliye bir kez, teknisyene yok; karne ortalama/yanıt sayısı ve yorum yok; ayarı teknisyen değiştiremez. Garanti: teslim + 24/12 ay, elle bitiş korunur, teknisyen düzenleyemez; arıza/parça talebi/tamir teklifinde uyarı, bakım teklifinde ve garanti dışında yok; 60 gün bildirimi bir kez, bitiş değişince yeniden, teknisyene yok, başka firma ayrı; süzgeç). Ortak `packages/shared/src/warranty.test.ts`, `scorecard.test.ts` anket ortalaması.


- Belgelerim: uçlar `apps/api/src/portal/portal-documents.controller.ts`, servis `portal/portal-documents.service.ts` (`PortalDocumentsService`). **Yeni tablo / migration / izin yok.** `GET /portal/documents?year=YYYY` (`portal.read`; şema `portalDocumentsQuerySchema`, `packages/shared/src/portal-documents.ts`; yıl 2000…bu yıl, boşsa bu yıl, gelecek yıl 422). Yanıt: `{ year, header: { elevators[{id,name,code,building,nextMaintenance{date,period}|null,label{color,validUntil,status}}] }, maintenance[], faults[], receipts{statements[],payments[]}?, inspections[]?, contracts[]?, scorecards{cards[],monthly[]}? }` — kişinin göremediği türün anahtarı **hiç dönmez** (web sekmeyi buna göre gösterir). Satırlarda yalnız belge alanları: numara, gün, asansör/bina adı, PDF adresi; fiyat, tutar dışında para, maliyet, iç not, bildiren, teknisyen yok (makbuz satırında müşterinin ödediği tutar vardır, "Hesabım"daki gibi).
- Belgelerim: kapsam mevcut servislerden: bakım/arıza `PortalService.scope().buildingIds` (silinen yok; arıza yalnız `RESOLVED`, PDF ucu da yalnız onu verir); sakinde `shortNames` kuralı `assertRecordInScope` ile aynı (yönetici/görevli binasında değilse kısalt). Makbuz/ekstre `AccountPortalService.access()` (görevli `NO_ACCOUNT_ROLES`; sakin `residentsSeeBalance`); denetim `InspectionService.portalList` kuralı (`portal.inspection` + `managerBuildingIds`, `APPROVED`, arşivsiz, kusur fotoğrafı hariç dosyalar); karne `ScorecardService.portalCustomers/portalCard` ve aylık özet `MonthlySummaryService.portalSummary` (`portal.report_monthly` + `managerBuildingIds`).
- Belgelerim: sözleşme `GET /portal/documents/contracts/:id/pdf` (`portal.quote`; kişide `building_manager` ataması yoksa 403). Erişilebilir cariler `PortalDocumentsService.contractCustomers`: `building_manager` rolünün CUSTOMER ataması → o cari; BUILDING ataması → binanın carisi (ekstre kuralıyla aynı; 23.12.2026'dan beri çok binalı caride de); aday/arşivli cari yok. Sözleşme seçimi `portalContracts`: `ACTIVE` olanlar, yoksa `DRAFT` dışındaki en son (`startDate desc, createdAt desc`) tek sözleşme. Liste dışı id (taslak, eski, başka cari, başka firma) **404**. PDF `ContractPdfService.render` (maliyetsiz, aynı belge); `report.pdf` / `portal-contract` ile indirme geçmişine yazılır.
- Belgelerim: ZIP `GET /portal/documents/archive?year=YYYY` (`portal.read`; `@Throttle` dakikada 3). Liste aynı `list()` sonucundan kurulur (kural tek yerde), dosyalar mevcut üreticilerle: `MaintenancePdfService.renderInternal`, `FaultPdfService.renderInternal` (`shortNames`), `AccountPdfService.receipt/statement`, `InspectionService.portalFile` (akış belleğe okunur), `ContractPdfService.render`, `ScorecardService.pdf(…, { audit: false })`, `MonthlySummaryService.pdf(…, { audit: false })` (ZIP içindeki her belge ayrı kayıt düşmesin ve indirme seli uyarısı tetiklenmesin diye). Arşiv `fflate.zipSync` (mevcut bağımlılık; Excel üreticisi de bunu kullanır), klasörler `sozlesme/ denetim/ bakim/ ariza/ makbuz/ karne/`, aynı ad tekrarında `-2` eki. En çok `PORTAL_ARCHIVE_MAX = 300` belge; fazlası `409 ARCHIVE_TOO_LARGE`. Hiç belge yoksa `404`. Tek `report.pdf` kaydı: `entityId = 'portal-documents'`, `after: { report, filters: { year }, rows: <belge sayısı>, format: 'zip', portal: true, personal: false, hasContact: false, hasCost: false }`. Gönderim `sendDownload(…, 'application/zip')`, ad `belgeler-<yıl>.zip`.
- Belgelerim: `PortalService.labelStatusFn` dışa açıldı (üst bilgideki etiket durumu ana sayfayla aynı hesap). Sonraki bakım: asansörün `COMPLETED` olmayan, silinmemiş en eski bakımı (`period asc, plannedDate asc`); gün `plannedDate`, yoksa yalnız `period` (YYYY-MM).
- Web: `apps/web/src/app/(panel)/portal/documents/page.tsx` (sekmeler `SectionTabs` deseni değil, sayfa içi `role=tablist`; seçili sekme ve yıl adreste `?tab=&year=`), menü `components/nav.ts` portal grubunda `portalDocuments` (`portal.read`, `FolderOpen`). Satırda `PdfButton`; PDF olmayan denetim dosyası (fotoğraf) düz bağlantıyla açılır. ZIP düğmesi `fetchFile` + `Content-Disposition` adıyla indirir, hata kodunu (`ARCHIVE_TOO_LARGE`) çeviriyle gösterir.
- Testler: API `test/t11-belgelerim.test.ts` (rol × tür: yönetici hepsini, görevli bakım/arıza formu ve üst bilgi — makbuz/ekstre/denetim/karne/sözleşme anahtarı yok, sözleşme PDF 403; sakin bakım/arıza + bina ayarına bağlı makbuz, sözleşme 403; başka cari/bina belgesi 404; taslak ve eski sözleşme 404; tek bina yöneticisi çok binalı caride sözleşme görmez; yıl süzgeci; yanıt ve sözleşme verisinde maliyet anahtarı yok; ZIP içeriği rol bazında, indirme geçmişi tek satır).

## Profil fotoğrafı: müşteriye personel fotoğrafı (23.12.2026) — gereksinimler "Profil fotoğrafı ve dil tercihi"
- Dosya uç noktası aynıdır: `GET /users/:id/photo?v=<dosya kimliği>`. Personel firmadaki herkesinkini, herkes kendisininkini imzasız açar.
- Müşteri tarafı kişi başkasının fotoğrafını yalnız imzalı adresle açar: `&e=<bitiş, saniye>&s=<imza>`. İmza `HMAC-SHA256(ENCRYPTION_KEY, "user-photo:" + tenant + bakan kişi + fotoğraf sahibi + dosya kimliği + bitiş)` (32 karakter, base64url). Bitiş gün başına yuvarlanır (1–2 gün geçerli; adres gün içinde değişmez, tarayıcı önbelleği çalışır). Doğrulama: imza bakan kişiye ve firmaya bağlı, süresi geçmemiş, `v` güncel dosya kimliği ve fotoğraf sahibinin müşteri tarafı olmayan rolü olmalı; aksi 403/404. Firma süzgeci (RLS) başka firmanın kişisini zaten bulmaz.
- İmzayı yalnız portal yanıtları üretir (`StaffPhotoUrls.for`, `users/user-photo.service.ts`), yalnız kişinin kapsamındaki kayıtta yer alan personel için: `GET /portal/elevators/:id` → `faults[].technicianPhotoUrl`, `maintenances[].technician` + `technicianPhotoUrl` (bakımı yapan); `GET /portal/conversations` ve `/:id` → `technician.photoUrl`, `messages[].authorPhotoUrl` (yalnız personel yanıtı); `/portal/conversations/options` → `technicians[].photoUrl`. Ad gösterimi değişmez ("Emre K.").
- SMS, e-posta ve PDF'lere fotoğraf girmez.
- Telefon uygulaması (23.12.2026): ortak `Avatar` (`apps/mobile/src/ui/avatar.tsx`) aynı adresleri kullanır; fotoğraf ucu giriş istediği için resim isteğine Bearer ve firma başlıkları eklenir (`ApiClient.imageHeaders`; web önizlemesinde başlıklı indirme). Yalnız kendi API sunucusuna giden adres açılır. Yükleme `POST /me/photo` (512×512 JPEG, istemcide küçültülür). Hızlı oluştur: `GET /me` → `user.quickMenu` uygulamada `lib/quick-menu.ts` ile bilinmeyen maddeler ayıklanıp ortak `resolveQuickMenu`'ya verilir.

## Ar-Ge tur 6 kalanları (23.12.2026) — gereksinimler "Ar-Ge tur 6 kalanları"
Migration: `20261231191000_saha_kalanlar`.
- **Yolcular kurtarıldı:** `fault.rescued_at` (timestamptz) + `fault.rescued_by_id`. `POST /faults/:id/rescued` `{ at? }` (izin dekoratörü yok; serviste: atanan teknisyen `fault.claim` + `assignee_id = ben`, ya da `fault.assign`; müşteri tarafı guard'da 403). Mahsur değilse 409 `FAULT_NOT_TRAPPED`, kapalıysa 409 `FAULT_CLOSED`; tekrar basış ilk anı döner. `at` [açılış, şimdi] aralığına çekilir. `escalate()` ve `unclaimedInHours()` sorgularına `rescued_at IS NULL` eklenir. Audit `fault.rescued`; bildirim `fault.rescued` (OFFICE_ALERTS). Saha paketi (`syncFaultSelect`), ofis ayrıntısı ve portal asansör ayrıntısındaki arıza satırları `rescuedAt` taşır (portalda `rescuedBy` yok). Telefon kuyruğa `OTHER` eylemiyle yazar.
- **QR izni:** tablo `qr_permission_request` (`id`, `tenant_id`, `user_id`, `elevator_id`, `kind` MAINTENANCE/FAULT, `fault_id?`, `reason` NO_LABEL/DAMAGED/CAMERA, `note`, `status` PENDING/APPROVED/REJECTED/USED, `decided_by_id`, `decided_at`, `decision_note`, `used_at`, `used_ref_id`, `created_at`, `updated_at`; RLS, silme yok). Uçlar `POST /field/qr-permissions` (MAINTENANCE: `maintenance.perform`, FAULT: `fault.claim`; QR zorunlu değilse veya kişi `skip_qr` sahibiyse 409 `QR_PERMISSION_NOT_NEEDED`), `GET /field/qr-permissions?mine=1` (kendi) / `?status=PENDING` (`maintenance.manage`), `POST /field/qr-permissions/:id/approve|reject` (`maintenance.manage`). `startMaintenanceSchema` ve `arriveFaultSchema`'ya `qrPermissionId?`; `assertStartAllowed` MANUAL + izin kimliği varsa yetki/gerekçe istemez, iş işleminde `useQrPermission()` koşullu güncellemeyle (APPROVED, `used_at IS NULL`, kişi+asansör+tür+arıza eşleşir, onay ≤ 12 sa) USED yapar; olmazsa 400 `QR_PERMISSION_INVALID`. `maintenance.qr_permission_id` ve `fault.qr_permission_id` başlatmanın hangi izinle yapıldığını tutar. Bildirimler `field.qr_permission_requested` (`maintenance.manage` sahiplerine) ve `field.qr_permission_approved` / `field.qr_permission_rejected` (isteyene, MY_WORK). Web Onaylar kutusu `lib/approval-inbox.ts` içinde yeni `qr` kaynağı.
- **Onaylı parçalar (telefon):** `partsInfo` içindeki onaylı parça hesabı `approvedFaultParts(tx, faultId)` olarak dışarı alındı; saha paketi açık arızalarda `approvedParts` (fiyatsız) taşır. Telefon taslağı `approvedPrefill` (eklenen talep/teklif kimlikleri) ile her onayı bir kez ekler (web ile aynı).
- **Kural retleri:** `packages/shared/src/outbox-rules.ts` → `isRuleRejection(action, code)`: form taşımayan eylemler (`MAINTENANCE_START`, `FAULT_ARRIVE`, `ATTENDANCE`, `OTHER`) + `RULE_REJECTION_CODES` (ör. `ANOTHER_FAULT_IN_PROGRESS`, `ANOTHER_MAINTENANCE_IN_PROGRESS`, `QR_REQUIRED`, `QR_PERMISSION_INVALID`, `LOCATION_REQUIRED`, `LOCATION_TOO_FAR`, `BUILDING_LOCATION_REQUIRED`, `LOCATION_INACCURATE`, `FAULT_NOT_ASSIGNED`, `FAULT_NOT_IN_PROGRESS`, `FAULT_ALREADY_TAKEN`, `FAULT_CLOSED`, `MAINTENANCE_ALREADY_DONE`, `MAINTENANCE_IN_PROGRESS_BY_OTHER`, `FAULT_ASSIGNED_ON_ELEVATOR`, `NO_OPEN_PART_REQUEST`, `ELEVATOR_CODE_NOT_FOUND`, `FAULT_ELEVATOR_MISMATCH`, `FAULT_NOT_TRAPPED`, `ATTENDANCE_*`). Telefon kuyruğu bu kayıtları `UNPROCESSED` + `ruleRejected: true` yapar, `/field/unprocessed`'e göndermez; ekranda `mobile.field.ruleHint.<KOD>` ile ne yapılacağı yazar. Sunucu `POST /field/unprocessed` aynı işlevle kural reddini `CLOSED` (`resolution_note = 'RULE_REJECTION'`) yazar, ofis bildirimi göndermez (eski sürümler için).

## Profil fotoğrafı: dosya temizliği (23.12.2026) — gereksinimler "Profil fotoğrafı" KVKK maddesi
- `stored_file.removed_at` (timestamptz, boş olabilir): dosya diskten silindi; satır kalır. Yalnız `<firma>/avatars/` anahtarlı dosyalara uygulanır (`releasePhotoFiles`, `users/user-photo.service.ts`).
- Fotoğraf değişince/kaldırılınca (`POST/DELETE /me/photo`, `DELETE /users/:id/photo`) ve müşteri tarafı kişinin hesap silmesinde (`POST /me/delete-account`, `photo_file_id` boşalır) eski dosya işlem içinde işaretlenir, işlem kesinleşince diskten silinir (geri alınan işlemde dosya kalır).
- Gece taraması `UserPhotoService.purge` (personel taraması içinde, Türkiye saatiyle 08.00 öncesi): `archived_at` 30 günden (`ARCHIVED_PHOTO_KEEP_DAYS`) eski kişinin `photo_file_id`'si boşaltılır (`audit_log` `user.photo_purge`, kullanıcı boş = sistem) ve hiçbir kişide kullanılmayan, bir saatten eski, işaretsiz fotoğraf dosyaları silinir. İdempotent.
