import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const API_URL = process.env.API_URL ?? 'http://localhost:4000';

/** Yayın kimliği: çevrimdışı önbellek (service worker) yeni yayında eski sayfa ve betikleri bununla ayırt edip siler. */
const BUILD_ID = process.env.NEXT_PUBLIC_BUILD_ID ?? Date.now().toString(36);

const config: NextConfig = {
  env: { NEXT_PUBLIC_BUILD_ID: BUILD_ID },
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
    return [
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
