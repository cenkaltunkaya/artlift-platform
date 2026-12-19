import type { Metadata, Viewport } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale } from 'next-intl/server';
import { toLocale } from '@artlift/shared';
import type { ReactNode } from 'react';
import { THEME_SCRIPT } from '@/lib/theme';
import { Providers } from './providers';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Artlift', template: '%s · Artlift' },
  icons: { icon: '/icon.svg', apple: '/apple-touch-icon.png' },
  // iPhone'da "Ana Ekrana Ekle" ile tam ekran açılsın (anlık bildirim için gerekli).
  appleWebApp: { capable: true, title: 'Artlift', statusBarStyle: 'default' },
};

// Cenk 19.12: uygulama gibi davransın, sayfa büyütülmesin (iki parmakla da, kutuya dokununca da).
export const viewport: Viewport = { themeColor: '#231F20', width: 'device-width', initialScale: 1, maximumScale: 1, userScalable: false };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = toLocale(await getLocale());
  return (
    <html lang={locale} dir="ltr" suppressHydrationWarning>
      <head>
        {/* Koyu/açık görünüm ilk boyamadan önce seçilir; aksi halde sayfa bir an beyaz yanıp söner. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-dvh">
        <NextIntlClientProvider>
          <Providers>{children}</Providers>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
