'use client';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import messages from '@artlift/i18n/messages/tr.json';

/**
 * Türkçe metinler (denetim 24.12.2026, hiz-erisilebilirlik-04): metin dosyası artık her sayfanın HTML'ine gömülmez
 * (sayfa başına ~0,5 MB / sıkıştırılmış ~147 KB); bu dosya program koduyla birlikte ayrı, 1 yıl saklanan bir parça
 * olarak bir kez iner. Yenilemede, bildirim bağlantısında ve sayfa geçişinde yeniden inmez; service worker da saklar.
 * Her dilin sağlayıcısı ayrı dosyadadır: yalnız kullanılan dilin parçası indirilir.
 */
export function IntlProviderTr({ now, children }: { now: Date; children: ReactNode }) {
  return (
    <NextIntlClientProvider locale="tr" messages={messages} timeZone="Europe/Istanbul" now={now}>
      {children}
    </NextIntlClientProvider>
  );
}
