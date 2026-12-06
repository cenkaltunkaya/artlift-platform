# Artlift Platform

Asansör bakım, arıza, revizyon, montaj, teklif, stok ve cari yönetim platformu.
Önce web (personel paneli, saha ekranları, müşteri portalı), sonra iOS/Android.

## Dokümanlar
- [Gereksinimler ve kararlar](docs/01-gereksinimler.md)
- [Mimari](docs/02-mimari.md)
- [Mimari karar kayıtları (ADR)](docs/adr)
- Proje kuralları: [CLAUDE.md](CLAUDE.md)
- Ajan ekibi: [.claude/agents](.claude/agents)

## Durum
**Aşama 0 (altyapı)** tamamlandı, proje sahibinin onayını bekliyor: giriş/şifre/iki adımlı doğrulama,
personel, roller ve yetkiler, firma ayarları, profil, işlem geçmişi; Türkçe/İngilizce/Arapça.

## Depo yapısı
```
apps/api          NestJS API (PostgreSQL + Prisma)
apps/web          Next.js web paneli
packages/shared   API ve web'in ortak kuralları: izinler, form doğrulamaları, telefon biçimi
packages/i18n     Çeviri dosyaları (tr/en/ar) ve eksik çeviri denetimi
packages/config   Ortak TypeScript ayarları
infra             Geliştirme veritabanı (Docker)
docs              Gereksinimler, mimari, karar kayıtları
```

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
pnpm --filter @artlift/shared test       # ortak kurallar
pnpm --filter @artlift/api test          # API, gerçek PostgreSQL üzerinde (artlift_test veritabanı)
pnpm --filter @artlift/web e2e           # tarayıcı testleri (API ve web çalışıyor olmalı)
```

Her push'ta aynı kontroller GitHub Actions'ta (`.github/workflows/ci.yml`) otomatik çalışır.

## Güvenlik notları
- Gizli bilgiler yalnızca `.env` dosyalarında tutulur, repoya girmez.
- Uygulama veritabanına tablo sahibi olmayan `artlift_app` rolüyle bağlanır; firmalar arası ayrım
  veritabanı seviyesinde (satır düzeyi güvenlik) zorunludur. Ayrıntı: [ADR-0002](docs/adr/0002-firma-izolasyonu-rls.md).
