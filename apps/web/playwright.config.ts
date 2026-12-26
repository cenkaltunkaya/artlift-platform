import { defineConfig, devices } from '@playwright/test';

/**
 * Uçtan uca web testleri. Çalışan API (4000) ve web (3000) sunucusu ile
 * seed edilmiş bir veritabanı gerektirir (CI bunu kendisi hazırlar).
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: process.env.BASE_URL ?? 'http://localhost:3000',
    locale: 'tr-TR',
    // test-10: CI'da düşen testin adım kaydı ve ekran görüntüsü saklanır (iş akışı 7 gün indirilebilir paket yapar).
    // Yerelde kapalı (hızlı); gerekirse `--trace on` ile açılır.
    trace: process.env.CI ? 'retain-on-failure' : 'off',
    screenshot: process.env.CI ? 'only-on-failure' : 'off',
    // Service worker (çevrimdışı önbellek) yalnız kendi testlerinde açılır (offline*.spec.ts): diğer testler ağ
    // isteklerini page.route ile taklit eder; service worker araya girerse taklit görülmez.
    serviceWorkers: 'block',
    // Önceden kurulu bir Chromium varsa onu kullan (bulut geliştirme ortamı).
    launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {},
  },
  projects: [
    { name: 'masaustu', use: { ...devices['Desktop Chrome'] }, testIgnore: /mobile\.spec\.ts/ },
    { name: 'mobil', use: { ...devices['Pixel 7'] }, testMatch: /mobile\.spec\.ts/ },
    // test-05: iPhone taklidi (Safari motoru, WebKit). Yalnız E2E_WEBKIT=1 iken eklenir: WebKit ayrıca kurulmalıdır
    // (`npx playwright install --with-deps webkit`). iPhone'a özgü hataların çıktığı akışlar: geri tuşu, PDF, fotoğraf
    // görüntüleme, basılı tutma menüsü, profil ve taşma taraması.
    ...(process.env.E2E_WEBKIT
      ? [
          {
            name: 'iphone',
            use: { ...devices['iPhone 14'], launchOptions: {} },
            // Bilgisayar düzeninin testleri telefon taklidinde koşmaz ("masaustu" projesinde koşar).
            grepInvert: /@masaustu/,
            testMatch: /(settings-back\.mobile|record-menu\.mobile|media-viewer\.mobile|back-nav\.mobile|pdf-actions|profile|dort-ekran|row-link|arama-sabit\.mobile|ust-bant-gizle\.mobile)\.spec\.ts/,
          },
        ]
      : []),
  ],
});
