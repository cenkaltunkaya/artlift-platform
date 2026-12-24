'use client';
import dynamic from 'next/dynamic';
import type { ReactNode } from 'react';

/**
 * Yalnız kullanılan dilin metin parçası indirilsin diye her dilin sağlayıcısı ayrı, gerektiğinde yüklenen parçadır
 * (ikisi birden kök çerçeveye bağlanırsa tarayıcı iki dilin dosyasını da indirir). Sunucuda olağan biçimde çizilir;
 * sayfa HTML'i ilgili parçayı önceden yükleme etiketiyle bildirir.
 */
const Tr = dynamic(() => import('./provider-tr').then((m) => m.IntlProviderTr));
const En = dynamic(() => import('./provider-en').then((m) => m.IntlProviderEn));

export function IntlProvider({ locale, now, children }: { locale: string; now: Date; children: ReactNode }) {
  const Provider = locale === 'en' ? En : Tr;
  return <Provider now={now}>{children}</Provider>;
}
