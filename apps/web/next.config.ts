import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const API_URL = process.env.API_URL ?? 'http://localhost:4000';

const config: NextConfig = {
  // API aynı adres üzerinden sunulur: çerezler ve CSRF koruması sade kalır.
  async rewrites() {
    return [
      { source: '/api/:path*', destination: `${API_URL}/api/:path*` },
      // Yöneticiye SMS ile giden kısa form bağlantısı
      { source: '/f/:token', destination: `${API_URL}/api/v1/public/forms/:token` },
    ];
  },
  transpilePackages: ['@artlift/shared'],
  poweredByHeader: false,
};

export default createNextIntlPlugin('./src/i18n/request.ts')(config);
