'use client';
import { Moon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import { cn } from '@/lib/cn';
import { useTheme, type ThemePref } from '@/lib/theme';
import { SettingsIcon } from './ui/settings-list';

const OPTIONS: ThemePref[] = ['system', 'dark', 'light'];

/** Ayarlar ve Profilim'de karanlık mod satırı (Cenk 25.12.2026): Otomatik / Açık / Kapalı, tek dokunuşla değişir. */
export function ThemeRow() {
  const t = useTranslations('theme');
  const { pref, set } = useTheme();
  const id = useId();
  return (
    <div className="flex min-h-11 items-center gap-2.5 px-3 py-1 sm:gap-3 sm:px-4">
      <SettingsIcon>
        <Moon />
      </SettingsIcon>
      <span id={id} className="min-w-0 flex-1 text-base font-medium">
        {t('label')}
      </span>
      <div role="radiogroup" aria-labelledby={id} className="flex shrink-0 rounded-lg bg-canvas p-0.5 ring-1 ring-line ring-inset">
        {OPTIONS.map((o) => (
          <label
            key={o}
            className={cn(
              'flex min-h-9 cursor-pointer items-center rounded-md px-2 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand/40 sm:px-3',
              pref === o ? 'bg-surface font-semibold text-ink shadow-sm ring-1 ring-line' : 'text-muted hover:text-ink',
            )}
          >
            <input type="radio" name={id} value={o} checked={pref === o} onChange={() => set(o)} className="sr-only" />
            {t(o)}
          </label>
        ))}
      </div>
    </div>
  );
}
