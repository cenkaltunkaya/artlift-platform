# Artlift Platform — Proje Kuralları

Asansör bakım/arıza/revizyon/montaj/teklif/stok/cari yönetim platformu. Önce web, sonra iOS/Android.
Kapsam ve kararlar: `docs/01-gereksinimler.md`. Mimari: `docs/02-mimari.md`. Bu iki doküman tek doğruluk kaynağıdır; kodla çelişirse doküman güncellenmeden kod değiştirilmez.

## Proje sahibiyle çalışma
- Proje sahibi teknik değildir. Yazışma dili **Türkçe**, sade ve jargonsuz.
- Yalakalık yok: kötü bir fikirde açıkça uyar, gerekçe ve alternatif sun.
- Aşamalar sırayla ilerler; bir aşama sahibin onayı olmadan kapanmaz, sonrakine geçilmez.
- Her yeni modüle başlamadan önce sahibinden ilgili Liftdesk ekran görüntülerini iste (fikir için; birebir kopya yok).
- Bekleyen dış bağımlılıkları (BAYT API, Meta doğrulaması, SMS sağlayıcı) ilgili aşamadan önce hatırlat.
- Sahibe verilen her iş ve Claude'un kendi bekleyen işleri `docs/03-yapilacaklar.md`'de tutulur (telefon 📱 / bilgisayar 💻 işaretiyle). Sahip "bana düşen işler / sıradaki işler" diye sorduğunda bu liste madde madde verilir. Sahip çoğunlukla sahada ve telefondan çalışır: önce telefondan yapılabilecek işler ve Claude'un kendi başına bitirebileceği işler öne alınır.

## Ekip (`.claude/agents/`)
urun-analisti → yazilim-mimari → backend-gelistirici / web-gelistirici / ui-ux-tasarimci → test-qa → guvenlik-devops. mobil-gelistirici 14. aşamada devreye girer. Koordinasyon ana oturumdadır.
- **Tasarım birimi** (sürekli çalışır, aşamalardan bağımsız): ui-ux-tasarimci + gorsel-tasarimci + marka-tasarimcisi. Turlar halinde iyileştirme önerir; her öneri mevcut/önerilen ekran görüntüsüyle sahibine sunulur, onaydan sonra küçük ve ayrı PR olarak uygulanır.

## Teknik kurallar (özet)
- TypeScript strict, tüm katmanlarda. pnpm + Turborepo monorepo.
- Her tabloda `tenant_id`; tenant filtresi elle yazılmaz, altyapı uygular (bkz. mimari §4).
- Yetki kontrolü her uç noktada izin anahtarı + veri kapsamı ile yapılır; istemciye güvenilmez.
- Kayıt silinmez: `archived_at` / pasif; "Sil" düğmesi `deleted_at` ile gizler (yalnız taslak teklif gerçekten silinir; docs/01 "Sil düğmesi"). Önemli değişiklikler `audit_log`'a yazılır.
- Para: `numeric(18,2)` + para birimi; float yasak. Zaman: `timestamptz`, gösterim Europe/Istanbul.
- Belge numaraları sunucuda üretilir, değiştirilemez.
- Kullanıcıya görünen her metin çeviri dosyasından gelir (tr/en; Arapça 16.12.2026'da kaldırıldı). CSS'te yön bağımsız (logical) özellikler kullanılmaya devam eder: `ms-/me-/ps-/pe-`.
- İç maliyet/kâr alanları müşteri yanıtlarına ve PDF'lere asla girmez (ayrı DTO).
- Gizli bilgi (anahtar, şifre) repoya girmez; `.env.example` güncel tutulur.
- Her özellik testle gelir; yetki testleri ("bu rol bunu görmemeli") zorunludur.

## Git
- Çalışma dalları `claude/...`; `main`'e doğrudan push yok.
- Commit mesajları Türkçe, kısa ve ne yapıldığını anlatan.
