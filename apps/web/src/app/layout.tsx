import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import { getLocale, getNow, getTranslations } from 'next-intl/server';
import { toLocale } from '@artlift/shared';
import type { ReactNode } from 'react';
import { IntlProvider } from '@/i18n/provider';
import { THEME_SCRIPT } from '@/lib/theme';
import { Providers } from './providers';

const ZOD_JITLESS_SCRIPT = 'globalThis.__zod_globalConfig=Object.assign(globalThis.__zod_globalConfig||{},{jitless:true})';
import './globals.css';

/**
 * Bağlantı WhatsApp ve benzeri yerlerde paylaşıldığında logolu önizleme kutusu çıksın (denetim 24.12.2026, gorsel-17).
 * Görselin tam adresi gerekir; alan adı isteğin kendisinden okunur (ayrı ayar gerekmez). Görsel: public/logo-paylasim.png.
 */
export async function generateMetadata(): Promise<Metadata> {
  const h = await headers();
  const t = await getTranslations('common');
  const host = (h.get('x-forwarded-host') ?? h.get('host') ?? '').split(',')[0]!.trim();
  const proto = (h.get('x-forwarded-proto') ?? 'http').split(',')[0]!.trim() === 'https' ? 'https' : 'http';
  const base = /^[a-z0-9.-]+(:\d{1,5})?$/i.test(host) ? `${proto}://${host}` : undefined;
  const image = { url: '/logo-paylasim.png', width: 1200, height: 630, alt: t('shareImageAlt') };
  return {
    ...(base ? { metadataBase: new URL(base) } : {}),
    title: { default: 'Artlift', template: '%s · Artlift' },
    description: t('shareDescription'),
    icons: { icon: '/icon.svg', apple: '/apple-touch-icon.png' },
    // guvenlik-21: panel, portal ve belge sayfaları arama motorlarına kapalıdır (kişisel veri ve müşteri bilgisi içerir).
    robots: { index: false, follow: false, nocache: true },
    // iPhone'da "Ana Ekrana Ekle" ile tam ekran açılsın (anlık bildirim için gerekli).
    appleWebApp: { capable: true, title: 'Artlift', statusBarStyle: 'default' },
    openGraph: { type: 'website', siteName: 'Artlift', title: 'Artlift', description: t('shareDescription'), images: [image] },
    twitter: { card: 'summary_large_image', title: 'Artlift', description: t('shareDescription'), images: [image] },
  };
}

// Cenk 19.12: uygulama gibi davransın, sayfa büyütülmesin (iki parmakla da, kutuya dokununca da).
export const viewport: Viewport = { themeColor: '#231F20', width: 'device-width', initialScale: 1, maximumScale: 1, userScalable: false };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = toLocale(await getLocale());
  // İçerik güvenlik politikası (proxy.ts): satır içi betik yalnız bu isteğin anahtarıyla çalışır.
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  // Göreli zaman ("2 saat önce") sunucu ve istemcide aynı andan hesaplansın.
  const now = await getNow();
  return (
    <html lang={locale} dir="ltr" suppressHydrationWarning>
      <head>
        {/* Koyu/açık görünüm ilk boyamadan önce seçilir; aksi halde sayfa bir an beyaz yanıp söner. */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        {/*
          İçerik güvenlik politikası eval'e izin vermez. Zod şema kurulurken hızlandırma için `Function("")` dener;
          yakalanan bu deneme bile tarayıcıda politika ihlali olarak görünür. Zod'un ortak ayarı her betikten önce
          "hızlandırmasız" yapılır (sonuç aynı; zod bu ayarı globalThis.__zod_globalConfig'ten okur).
        */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: ZOD_JITLESS_SCRIPT }} />
      </head>
      <body className="min-h-dvh">
        {/* Metinler HTML'e gömülmez; dilin kendi (tarayıcıda saklanan) kod parçasından gelir (hiz-erisilebilirlik-04). */}
        <IntlProvider locale={locale} now={now}>
          <Providers>{children}</Providers>
        </IntlProvider>
      </body>
    </html>
  );
}
