import { readFileSync } from 'node:fs';
import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const API_URL = process.env.API_URL ?? 'http://localhost:4000';

/** Yayın kimliği: çevrimdışı önbellek (service worker) yeni yayında eski sayfa ve betikleri bununla ayırt edip siler. */
const BUILD_ID = process.env.NEXT_PUBLIC_BUILD_ID ?? Date.now().toString(36);

/** Kök çerçeve çöktüğünde gösterilen son çare ekranının (app/global-error.tsx) birkaç satırı; çeviri dosyalarından okunur. */
const CRASH_KEYS = ['crashTitle', 'crashText', 'crashRetry', 'crashHome'] as const;
const crashTexts = Object.fromEntries(
  ['tr', 'en'].map((l) => {
    const common = (JSON.parse(readFileSync(new URL(`../../packages/i18n/messages/${l}.json`, import.meta.url), 'utf8')) as { common: Record<string, string> }).common;
    return [l, Object.fromEntries(CRASH_KEYS.map((k) => [k, common[k]]))];
  }),
);

const config: NextConfig = {
  // SERVER_API_URL yalnız sunucu kodunda okunur (lib/share-metadata.ts); rewrites ile aynı, derlemede sabitlenir.
  env: { SERVER_API_URL: API_URL, NEXT_PUBLIC_BUILD_ID: BUILD_ID, NEXT_PUBLIC_CRASH_TEXTS: JSON.stringify(crashTexts) },
  // API aynı adres üzerinden sunulur: çerezler ve CSRF koruması sade kalır.
  async rewrites() {
    return [
      { source: '/api/:path*', destination: `${API_URL}/api/:path*` },
      // Yöneticiye SMS ile giden kısa form bağlantısı
      { source: '/f/:token', destination: `${API_URL}/api/v1/public/forms/:token` },
      { source: '/f/:token/:part(pdf|view)', destination: `${API_URL}/api/v1/public/forms/:token/:part` },
    ];
  },
  // Service worker her zaman güncel sürümüyle yüklensin (anlık bildirim ve çevrimdışı önbellek için).
  async headers() {
    // Logo, simge gibi sabit dosyalar 1 gün tarayıcıda saklanır (hiz-erisilebilirlik-15): eskiden her sayfa açılışında
    // sunucuya yeniden soruluyordu. Bir hafta boyunca arka planda tazelenerek eski kopya kullanılabilir.
    const STATIC_CACHE = [{ key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' }];
    return [
      { source: '/:file(logo[^/]*\\.svg|icon[^/]*\\.(?:svg|png)|apple-touch-icon\\.png|badge-96\\.png|favicon\\.ico)', headers: STATIC_CACHE },
      { source: '/manifest.webmanifest', headers: STATIC_CACHE },
      {
        source: '/sw.js',
        headers: [
          { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Content-Security-Policy', value: "default-src 'self'; script-src 'self'" },
        ],
      },
    ];
  },
  transpilePackages: ['@artlift/shared'],
  poweredByHeader: false,
};

export default createNextIntlPlugin('./src/i18n/request.ts')(config);
