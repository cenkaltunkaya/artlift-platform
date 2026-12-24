'use client';
import { useBrandColor } from '@/lib/brand';
import { useQuery } from '@tanstack/react-query';
import { QrCode } from 'lucide-react';
import { FaultIcon, MaintenanceIcon } from '@/components/icons';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { api } from '@/lib/api';
import type { Branding } from '@/lib/types';
import { ShaftMotif } from './art/shaft-motif';
import { LocaleSwitcher } from './locale-switcher';

const FEATURES = [
  ['maintenance', MaintenanceIcon],
  ['faults', FaultIcon],
  ['portal', QrCode],
] as const;

export function useBranding() {
  return useQuery({ queryKey: ['branding'], queryFn: () => api<Branding>('/public/branding'), staleTime: 300_000 });
}

/** Giriş/şifre ekranlarının ortak çerçevesi: marka paneli + form. */
export function AuthShell({ title, subtitle, children }: { title: ReactNode; subtitle?: ReactNode; children: ReactNode }) {
  const t = useTranslations('auth');
  const { data: b } = useBranding();
  useBrandColor(b?.primaryColor);
  return (
    <div className="grid min-h-dvh grid-rows-[auto_1fr] lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:grid-rows-1">
      {/* Tablet ve telefonda koyu marka bandı (denetim 24.12.2026, gorsel-05): bilgisayardaki tanıtım alanı burada kısa
          bir şerit olur; ekran "bomboş beyaz sayfa" kalmaz. Telefonda 120 px (logo + tek satır), tablette 240 px. */}
      <header data-testid="auth-band" className="relative flex h-[120px] flex-col justify-between overflow-hidden bg-night px-5 py-5 text-white sm:h-60 sm:px-10 sm:py-8 lg:hidden dark:border-b dark:border-white/10">
        <ShaftMotif className="absolute inset-y-0 end-4 h-full w-24 text-white sm:end-10 sm:w-40" />
        {b?.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={b.logoUrl} alt={b.name} className="relative h-10 w-auto max-w-44 self-start rounded-lg bg-white px-2.5 py-1.5 sm:h-14 sm:max-w-64 sm:rounded-xl sm:px-4 sm:py-2.5" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src="/logo-white.svg" alt="Artlift" className="relative h-9 w-auto self-start sm:h-12" />
        )}
        <div className="relative max-w-[62%] sm:max-w-md">
          <p className="line-clamp-2 text-[13px] leading-snug font-medium text-white/75 sm:text-2xl sm:leading-tight sm:font-semibold sm:tracking-tight sm:whitespace-normal sm:text-white">{t('tagline')}</p>
          <p className="mt-2 text-[15px] leading-relaxed text-white/65 max-sm:hidden">{t('taglineSub')}</p>
        </div>
      </header>
      <aside className="relative hidden overflow-hidden bg-night text-white lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div aria-hidden className="pointer-events-none absolute -end-24 -top-24 size-[28rem] rounded-full bg-brand/25 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute inset-y-0 end-16 w-px bg-white/10" />
        <div aria-hidden className="pointer-events-none absolute inset-y-0 end-28 w-px bg-white/5" />
        {b?.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={b.logoUrl} alt={b.name} className="relative h-16 w-auto max-w-64 self-start rounded-xl bg-white px-4 py-2.5 shadow-lg shadow-black/20" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src="/logo-white.svg" alt="Artlift" className="relative h-14 w-auto self-start" />
        )}
        <div className="relative max-w-md">
          <p className="text-3xl leading-tight font-semibold tracking-tight">{t('tagline')}</p>
          <p className="mt-4 text-[15px] leading-relaxed text-white/65">{t('taglineSub')}</p>
          <ul className="mt-10 flex flex-col gap-4">
            {FEATURES.map(([key, Icon]) => (
              <li key={key} className="flex items-center gap-3.5">
                <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.07] text-white ring-1 ring-white/10 ring-inset">
                  <Icon className="size-5" />
                </span>
                <span className="text-[15px] text-white/80">{t(`features.${key}`)}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-sm text-white/45">{b?.name}</p>
      </aside>
      <main className="flex flex-col bg-surface px-5 py-6 sm:px-10">
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-10 sm:max-lg:justify-start sm:max-lg:pt-14">
          <h1 className="text-[26px] leading-tight font-semibold tracking-tight">{title}</h1>
          {subtitle && <p className="mt-1.5 text-[15px] text-muted">{subtitle}</p>}
          <div className="mt-8">{children}</div>
        </div>
        {/* Cenk 22.12.2026: dil seçimi göze batmasın; girişten önce hesap bilinmediği için burada küçük bir bağlantı olarak kalır. */}
        <div className="flex justify-center">
          <LocaleSwitcher />
        </div>
      </main>
    </div>
  );
}
