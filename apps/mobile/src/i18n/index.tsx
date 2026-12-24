import en from '@artlift/i18n/messages/en.json';
import tr from '@artlift/i18n/messages/tr.json';
import { getLocales } from 'expo-localization';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { IntlProvider, useTranslations } from 'use-intl';
import { kv, KV } from '../lib/kv';
import { rejectionMessage, ruleHintMessage } from '../field/feedback';
import { TIME_ZONE } from '../lib/time';

/**
 * Çeviriler web ile ortak (`packages/i18n`). Dil cihaz dilinden başlar (tr/en; desteklenmeyen dil → tr), uygulama
 * içinden değiştirilebilir. Arapça 16.12.2026'da kaldırıldı (CLAUDE.md); stiller yine yön bağımsız yazılır.
 */
export const LOCALES = ['tr', 'en'] as const;
export type Locale = (typeof LOCALES)[number];
const MESSAGES = { tr, en } as const;

export type Messages = typeof tr;
declare module 'use-intl' {
  interface AppConfig {
    Messages: Messages;
    Locale: Locale;
  }
}

export function deviceLocale(): Locale {
  const code = getLocales()[0]?.languageCode ?? 'tr';
  return (LOCALES as readonly string[]).includes(code) ? (code as Locale) : 'tr';
}

type LocaleValue = {
  locale: Locale;
  /** Kullanıcı dili değiştirdi: telefonda saklanır ve hesaba yazılmak üzere işaretlenir (mobil-24). */
  setLocale: (l: Locale) => void;
  /** Hesaptaki dil uygulandı (sunucuya geri yazılmaz). */
  adoptLocale: (l: Locale) => void;
  /** Artar: dil değişimi hesaba yazılmayı bekliyor olabilir. */
  dirtyTick: number;
  /** Açılışta telefonda saklı dil okundu mu (okunmadan hesapla kıyas yapılmaz). */
  ready: boolean;
};
const LocaleCtx = createContext<LocaleValue>({ locale: 'tr', setLocale: () => undefined, adoptLocale: () => undefined, dirtyTick: 0, ready: false });
export const useLocale = () => useContext(LocaleCtx);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(deviceLocale);
  const [dirtyTick, setDirtyTick] = useState(0);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void kv.get(KV.locale).then((saved) => {
      if (saved && (LOCALES as readonly string[]).includes(saved)) setLocaleState(saved as Locale);
      setReady(true);
    });
  }, []);
  const setLocale = useCallback((l: Locale) => {
    setLocaleState(l);
    void kv.set(KV.locale, l);
    void kv.set(KV.localeDirty, '1').then(() => setDirtyTick((n) => n + 1));
  }, []);
  const adoptLocale = useCallback((l: Locale) => {
    setLocaleState(l);
    void kv.set(KV.locale, l);
  }, []);
  const value = useMemo(() => ({ locale, setLocale, adoptLocale, dirtyTick, ready }), [locale, setLocale, adoptLocale, dirtyTick, ready]);
  return (
    <LocaleCtx.Provider value={value}>
      <IntlProvider locale={locale} messages={MESSAGES[locale]} timeZone={TIME_ZONE} onError={() => undefined}>
        {children}
      </IntlProvider>
    </LocaleCtx.Provider>
  );
}

/** Sunucu hatasını kullanıcının dilinde metne çevirir (`messageKey` → `errors.*`). */
export function useErrorText() {
  const t = useTranslations();
  return useCallback(
    (e: unknown): string => {
      const key =
        e && typeof e === 'object' && 'body' in e
          ? ((e as { body?: { messageKey?: string } }).body?.messageKey ?? 'errors.internal')
          : 'errors.internal';
      return t.has(key as never) ? t(key as never) : t('errors.internal');
    },
    [t],
  );
}

/** İşlenemeyen saha kaydının sebebi, kullanıcının dilinde (ör. "Binaya yaklaşık 7300 m uzaktasınız (sınır 150 m)…"). */
export function useRejectionText() {
  const t = useTranslations();
  return useCallback(
    (item: Parameters<typeof rejectionMessage>[0]): string => {
      const { key, params } = rejectionMessage(item);
      return t.has(key as never) ? t(key as never, params as never) : t('errors.bad_request');
    },
    [t],
  );
}

/** Ar-Ge tur 6 kalanları: kural reddinde "ne yapmalı" metni. */
export function useRuleHint() {
  const t = useTranslations();
  return useCallback(
    (item: Parameters<typeof ruleHintMessage>[0]): string => {
      const { key, fallback, params } = ruleHintMessage(item);
      if (t.has(key as never)) {
        try {
          return t(key as never, params as never);
        } catch {
          return t(fallback as never);
        }
      }
      return t(fallback as never);
    },
    [t],
  );
}
