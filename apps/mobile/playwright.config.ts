import { defineConfig, devices } from '@playwright/test';

/**
 * test-07 — uygulama duman testi: `expo export --platform web` çıktısı gerçek API ile, telefon boyutunda. Kamera, bildirim ve
 * GPS gibi yerel parçaları DENEMEZ (onlar elle kontrol listesinde). Çalıştırma: docs/04 "Uygulama ekran testleri".
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  outputDir: './test-results',
  use: {
    ...devices['Pixel 7'],
    baseURL: process.env.MOBILE_WEB_URL ?? 'http://localhost:8081',
    locale: 'tr-TR',
    testIdAttribute: 'data-testid',
    trace: process.env.CI ? 'retain-on-failure' : 'off',
    screenshot: process.env.CI ? 'only-on-failure' : 'off',
    launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {},
  },
});
