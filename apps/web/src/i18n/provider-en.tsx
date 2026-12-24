'use client';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import messages from '@artlift/i18n/messages/en.json';

/** İngilizce metinler; açıklama için bkz. provider-tr.tsx. */
export function IntlProviderEn({ now, children }: { now: Date; children: ReactNode }) {
  return (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="Europe/Istanbul" now={now}>
      {children}
    </NextIntlClientProvider>
  );
}
