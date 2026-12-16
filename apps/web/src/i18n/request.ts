import { cookies, headers } from 'next/headers';
import { getRequestConfig } from 'next-intl/server';
import { DEFAULT_LOCALE, LOCALES, type Locale } from '@artlift/shared';

export const LOCALE_COOKIE = 'locale';

const loaders: Record<Locale, () => Promise<{ default: Record<string, unknown> }>> = {
  tr: () => import('@artlift/i18n/messages/tr.json'),
  en: () => import('@artlift/i18n/messages/en.json'),
};

function pick(value: string | undefined | null): Locale | null {
  return value && (LOCALES as readonly string[]).includes(value) ? (value as Locale) : null;
}

/** Dil sırası: kullanıcının seçtiği (çerez) → tarayıcı dili → Türkçe. Desteklenmeyen değer (ör. eski 'ar' çerezi) yok sayılır. */
export default getRequestConfig(async () => {
  const fromCookie = pick((await cookies()).get(LOCALE_COOKIE)?.value);
  const fromBrowser = pick((await headers()).get('accept-language')?.slice(0, 2).toLowerCase());
  const locale = fromCookie ?? fromBrowser ?? DEFAULT_LOCALE;
  return {
    locale,
    messages: (await loaders[locale]()).default,
    timeZone: 'Europe/Istanbul',
    // Göreli zaman ("2 saat önce") sunucu ve istemcide aynı andan hesaplansın.
    now: new Date(),
  };
});
