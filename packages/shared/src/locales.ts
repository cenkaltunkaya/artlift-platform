export const LOCALES = ['tr', 'en'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'tr';
/** Desteklenmeyen (ör. kaldırılan Arapça) veya boş dil değerini Türkçeye düşürür. */
export const toLocale = (value: string | null | undefined): Locale =>
  value && (LOCALES as readonly string[]).includes(value) ? (value as Locale) : DEFAULT_LOCALE;
