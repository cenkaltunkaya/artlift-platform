# ADR-0001: Teknoloji yığını ve monorepo

- Tarih: 06.12.2026 · Durum: Kabul

## Bağlam
Önce web, sonra iOS/Android uygulaması yapılacak; ileride başka firmalara satış ihtimali var.
Proje sahibi teknik değil, ileride dışarıdan yazılımcı katılabilir: yaygın ve iyi belgelenmiş araçlar seçilmeli.

## Karar
- Tek dil: **TypeScript (strict)**, tüm katmanlarda.
- **pnpm + Turborepo monorepo**: `apps/api`, `apps/web`, ileride `apps/mobile`; ortak kurallar `packages/shared`'da.
- API: **NestJS** (ESM) + **Prisma 7** + **PostgreSQL**. Form/istek doğrulama **zod 4** ile; aynı şemalar web'de de kullanılır.
- Web: **Next.js 16** (App Router) + **Tailwind CSS 4** + **next-intl** + Radix bileşenleri.
- Testler: API'de **vitest + supertest**, gerçek PostgreSQL üzerinde; web'de **Playwright**.
- Bilerek seçilmeyenler: TypeScript 7 ve Prisma 8 (henüz yeni/RC), mikroservis (bu ölçekte gereksiz karmaşıklık).

## Sonuçlar
- Doğrulama kuralları tek yerde yazılır; web ile API arasında tutarsızlık olmaz (ör. telefon biçimi).
- Mobil uygulama (Expo/React Native) aynı ortak paketi ve aynı API'yi kullanacak.
- Mimari dokümanda planlanan `packages/ui` ve `packages/api-client` henüz açılmadı: tek istemci (web) varken
  bileşenler `apps/web/src/components` altında tutuluyor. Mobil aşamasında ortak olanlar pakete taşınır.
