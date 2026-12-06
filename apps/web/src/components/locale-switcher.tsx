'use client';
import { LOCALES, type Locale } from '@artlift/shared';
import { Languages } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { patch } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Menu, MenuContent, MenuItem, MenuTrigger } from './ui/menu';

export function setLocaleCookie(l: Locale) {
  document.cookie = `locale=${l}; path=/; max-age=31536000; samesite=lax`;
}

/** Dil seçimi. Oturum açıksa tercih profile de kaydedilir (bildirim/SMS dili için). */
export function LocaleSwitcher({ persist = false, className }: { persist?: boolean; className?: string }) {
  const t = useTranslations('locale');
  const current = useLocale() as Locale;
  const router = useRouter();
  const [pending, start] = useTransition();

  const choose = (l: Locale) => {
    setLocaleCookie(l);
    if (persist) void patch('/me', { locale: l }).catch(() => undefined);
    start(() => router.refresh());
  };

  return (
    <Menu>
      <MenuTrigger
        className={cn('inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-sm text-muted hover:bg-canvas hover:text-ink', pending && 'opacity-60', className)}
        aria-label={t('choose')}
      >
        <Languages className="size-4" aria-hidden />
        <span className="uppercase">{current}</span>
      </MenuTrigger>
      <MenuContent>
        {LOCALES.map((l) => (
          <MenuItem key={l} onSelect={() => choose(l)}>
            <span lang={l} className={cn('flex-1', l === current && 'font-semibold')}>
              {t(l)}
            </span>
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}
