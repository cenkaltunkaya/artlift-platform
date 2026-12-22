'use client';
import { LOCALES, type Locale } from '@artlift/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Languages } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useState, useTransition } from 'react';
import { toast } from 'sonner';
import { patch } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { meQueryKey, useMe } from '@/lib/session';
import type { Me } from '@/lib/types';
import { Card, CardHeader } from './ui/misc';

const PICKED_COOKIE = 'locale_picked';

export function setLocaleCookie(l: Locale) {
  document.cookie = `locale=${l}; path=/; max-age=31536000; samesite=lax`;
}

const readCookie = (name: string) =>
  document.cookie
    .split('; ')
    .find((c) => c.startsWith(`${name}=`))
    ?.slice(name.length + 1);

/**
 * Dil tercihi kişinin hesabında durur (Cenk 22.12.2026: "bir kere ayarlanacak, sürekli o ayarda kalacak"). Çerez yalnız
 * sayfanın hangi dilde çizileceğini taşır; oturum açılınca hesaptaki dil esastır. Başka telefondan girince de aynı dil gelir.
 * Giriş ekranında dil seçilmişse (henüz hesap bilinmiyordu) o seçim oturum açılınca hesaba yazılır.
 */
export function useLocaleSync() {
  const me = useMe();
  const current = useLocale() as Locale;
  const router = useRouter();
  const qc = useQueryClient();
  const saved = me.user.locale;
  // Kurucu başka kişinin gözüyle bakarken o kişinin diline geçmez (ve salt okunur oturumda yazmaz).
  const viewing = !!me.viewAs;
  useEffect(() => {
    if (viewing) return;
    if (readCookie(PICKED_COOKIE)) {
      document.cookie = `${PICKED_COOKIE}=; path=/; max-age=0; samesite=lax`;
      if (current !== saved)
        void patch('/me', { locale: current })
          .then(() => qc.setQueryData<Me>(meQueryKey, (m) => (m ? { ...m, user: { ...m.user, locale: current } } : m)))
          .catch(() => undefined);
      return;
    }
    if (saved !== current) {
      setLocaleCookie(saved);
      router.refresh();
    }
  }, [saved, current, viewing, qc, router]);
}

/** Oturum açıkken dil seçimi: önce hesaba kaydedilir, sonra ekran yeni dille çizilir. */
export function useLocaleChoice() {
  const current = useLocale() as Locale;
  const router = useRouter();
  const qc = useQueryClient();
  const [pending, start] = useTransition();
  const [saving, setSaving] = useState(false);
  const choose = async (l: Locale) => {
    if (l === current) return;
    setSaving(true);
    try {
      await patch('/me', { locale: l });
      qc.setQueryData<Me>(meQueryKey, (m) => (m ? { ...m, user: { ...m.user, locale: l } } : m));
      setLocaleCookie(l);
      start(() => router.refresh());
    } finally {
      setSaving(false);
    }
  };
  return { current, choose, pending: pending || saving };
}

/**
 * Ayarlar > Dil ve Profilim > Dil (Cenk 22.12.2026). Herkes (teknisyen, müşteri tarafı kişi dahil) kendi dilini buradan
 * seçer; üst çubukta ve kişi menüsünde dil seçimi yok. Büyük, tek dokunuşla seçilen satırlar (telefonda tek elle).
 */
export function LanguageCard() {
  const t = useTranslations('locale');
  const errorText = useErrorText();
  const { current, choose, pending } = useLocaleChoice();
  const titleId = useId();
  const pick = async (l: Locale) => {
    try {
      await choose(l);
      toast.success(t('saved', { locale: t(l) }));
    } catch (e) {
      toast.error(errorText(e));
    }
  };
  return (
    <Card id="language" className="scroll-mt-20">
      <CardHeader icon={<Languages />} title={<span id={titleId}>{t('label')}</span>} description={t('text')} />
      <div role="radiogroup" aria-labelledby={titleId} aria-busy={pending} className="grid gap-2 p-5 sm:grid-cols-2">
        {LOCALES.map((l) => {
          const on = l === current;
          return (
            <label
              key={l}
              className={cn(
                'flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-4 text-[15px] transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand/40',
                on ? 'border-brand bg-brand-soft font-semibold text-brand-strong' : 'border-line bg-surface hover:border-brand/40',
                pending && 'opacity-70',
              )}
            >
              <input type="radio" name="locale" value={l} checked={on} disabled={pending} onChange={() => void pick(l)} className="sr-only" />
              <span lang={l} className="flex-1">
                {t(l)}
              </span>
              {on && <Check className="size-5 shrink-0 text-brand" aria-hidden />}
            </label>
          );
        })}
      </div>
    </Card>
  );
}

/**
 * Giriş ekranı ve hesap silme sayfası: oturum yokken küçük bir bağlantı ("English" / "Türkçe"). Seçim çerezde durur;
 * oturum açılınca hesaba yazılır (useLocaleSync).
 */
export function LocaleSwitcher({ className }: { className?: string }) {
  const t = useTranslations('locale');
  const current = useLocale() as Locale;
  const router = useRouter();
  const [pending, start] = useTransition();
  const others = LOCALES.filter((l) => l !== current);
  return (
    <span className={cn('inline-flex items-center gap-3', pending && 'opacity-60', className)}>
      {others.map((l) => (
        <button
          key={l}
          type="button"
          lang={l}
          aria-label={t('switchTo', { locale: t(l) })}
          onClick={() => {
            setLocaleCookie(l);
            document.cookie = `${PICKED_COOKIE}=1; path=/; max-age=86400; samesite=lax`;
            start(() => router.refresh());
          }}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-md px-1.5 text-sm text-muted underline-offset-4 hover:text-ink hover:underline"
        >
          <Languages className="size-4" aria-hidden />
          {t(l)}
        </button>
      ))}
    </span>
  );
}
