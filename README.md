# Artlift Platform

Asansör bakım, arıza, revizyon, montaj, teklif, stok ve cari yönetim platformu.
Önce web (personel paneli, saha ekranları, müşteri portalı), sonra iOS/Android.

## Dokümanlar
- [Gereksinimler ve kararlar](docs/01-gereksinimler.md)
- [Mimari](docs/02-mimari.md)
- [Mimari karar kayıtları (ADR)](docs/adr)
- Proje kuralları: [CLAUDE.md](CLAUDE.md)
- Ajan ekibi: [.claude/agents](.claude/agents)

## Durum (24.12.2026)
Aşama 0–14'ün modülleri yazıldı ve web tarafı `https://panel.artlift.com.tr` adresinde çalışıyor: personel, roller ve yetkiler, cari/bina/asansör,
bakım, arıza, nöbet, stok, teklif, sözleşme, iş emri (revizyon/montaj), yıllık denetim, cari hesap ve tahsilat (online ödeme
dahil), bildirimler (SMS/e-posta/push), personel (izin, puantaj, avans, zimmet), raporlar, müşteri portalı, çevrimdışı çalışan
saha ekranları ve iOS/Android uygulaması (kod hazır; mağaza hesapları ve yayını bekliyor). **Aşama 15 (canlıya geçiş: yedek, güvenlik, izleme) sürüyor**; bekleyen işler
[docs/03-yapilacaklar.md](docs/03-yapilacaklar.md) dosyasındadır. Diller: Türkçe ve İngilizce (Arapça 16.12.2026'da kaldırıldı).

## Depo yapısı
```
apps/api          NestJS API (PostgreSQL + Prisma); zamanlanmış işler ve mesaj gönderimi aynı süreçte
apps/web          Next.js: personel paneli, saha ekranları (PWA), müşteri portalı
apps/mobile       Expo (React Native): iOS ve Android uygulaması
packages/shared   API, web ve mobilin ortak kuralları: izinler, form doğrulamaları, hesaplar
packages/i18n     Çeviri dosyaları (tr/en) ve eksik çeviri denetimi
packages/config   Ortak TypeScript ayarları
infra             Geliştirme veritabanı (Docker), CI yardımcıları
deploy            Sunucu kurulumu: Docker imajı, compose, yayın ve yedek betikleri
docs              Gereksinimler, mimari, yapılacaklar, karar kayıtları (adr), hukuk metinleri
```

Devralan yazılımcı için okuma sırası: bu dosya → [docs/02-mimari.md](docs/02-mimari.md) §1–§12 → [docs/adr](docs/adr)
→ [apps/api/prisma/README.md](apps/api/prisma/README.md) (veritabanı değişiklik kuralları).

## Kurulum (geliştirici için)

Gerekenler: Node.js 22, pnpm 10 (`corepack enable`), Docker (veya PostgreSQL 16+).

```bash
# 1) Bağımlılıklar
pnpm install

# 2) Veritabanı (artlift ve artlift_test veritabanları, artlift_app rolü otomatik kurulur)
docker compose -f infra/docker-compose.yml up -d

# 3) Ortam değişkenleri
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env

# 4) Ortak paket, veritabanı şeması ve ilk veriler (Artlift firması, Yetkili kullanıcı, 6 rol şablonu)
pnpm --filter @artlift/shared build
pnpm --filter @artlift/api build
pnpm --filter @artlift/api db:migrate
pnpm --filter @artlift/api db:seed

# 5) Çalıştır (API: http://localhost:4000, Web: http://localhost:3000)
pnpm dev
```

İlk giriş: telefon `0500 000 00 00`, şifre `Degistir123` (ilk girişte yeni şifre istenir).
Bu değerler `apps/api/.env` içindeki `SEED_OWNER_*` alanlarından gelir; gerçek kurulumda değiştirin.

Geliştirmede SMS gönderilmez; şifre sıfırlama kodu API konsoluna yazılır.

## Testler

```bash
pnpm i18n:check                          # TR/EN/AR çevirileri eksiksiz mi
pnpm -r typecheck                        # tip kontrolü
pnpm lint                                # kod denetimi (web)
pnpm i18n:check                          # çeviri denetimi (tr/en)
pnpm --filter mobile test                # mobil birim testleri
pnpm --filter @artlift/shared test       # ortak kurallar
pnpm --filter @artlift/api test          # API, gerçek PostgreSQL üzerinde (artlift_test veritabanı)
pnpm --filter @artlift/web e2e           # tarayıcı testleri (API ve web çalışıyor olmalı)
```

Her push'ta aynı kontroller GitHub Actions'ta (`.github/workflows/ci.yml`) otomatik çalışır.

## Güvenlik notları
- Gizli bilgiler yalnızca `.env` dosyalarında tutulur, repoya girmez.
- Uygulama veritabanına tablo sahibi olmayan `artlift_app` rolüyle bağlanır; firmalar arası ayrım
  veritabanı seviyesinde (satır düzeyi güvenlik) zorunludur. Ayrıntı: [ADR-0002](docs/adr/0002-firma-izolasyonu-rls.md).
