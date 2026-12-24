'use client';
import { useTranslations } from 'next-intl';

/** Denetim 24.12.2026 (backend-para-20): sayfalanmayan liste sınırına ulaştıysa kalan kayıtlar sessizce kaybolmasın. */
export function ListCapNote({ count, cap }: { count: number | undefined; cap: number }) {
  const t = useTranslations('common');
  if (!count || count < cap) return null;
  return (
    <p className="border-t border-line px-4 py-3 text-[13px] text-muted sm:px-5" data-testid="list-cap-note">
      {t('listCapped', { count: cap })}
    </p>
  );
}
