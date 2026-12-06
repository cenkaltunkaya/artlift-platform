export const LOCALES = ['tr', 'en', 'ar'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'tr';
export const RTL_LOCALES: readonly Locale[] = ['ar'];
export const isRtl = (l: Locale) => RTL_LOCALES.includes(l);
