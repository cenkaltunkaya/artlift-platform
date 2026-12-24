'use client';
import { House, SearchX } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { CompanyFooter } from '@/components/company-footer';
import { LinkButton } from '@/components/ui/button';

/** Bulunamayan adres: markalı, çevrilmiş sayfa (Next.js'in İngilizce varsayılanı yerine). */
export default function NotFound() {
  const t = useTranslations('notFound');
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-5 py-10 text-center">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo.svg" alt="Artlift" className="mb-10 h-9 w-auto dark:hidden" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo-white.svg" alt="Artlift" className="mb-10 hidden h-9 w-auto dark:block" />
      <span aria-hidden className="flex size-14 items-center justify-center rounded-2xl border border-line bg-surface text-muted shadow-sm">
        <SearchX className="size-7" />
      </span>
      <p className="mt-6 font-mono text-sm text-muted">404</p>
      <h1 className="mt-1 text-xl font-semibold tracking-tight sm:text-2xl">{t('title')}</h1>
      <p className="mt-2 max-w-sm text-sm text-muted">{t('text')}</p>
      <LinkButton href="/" className="mt-6">
        <House className="size-4" aria-hidden />
        {t('home')}
      </LinkButton>
      <CompanyFooter className="mt-10" />
    </main>
  );
}
