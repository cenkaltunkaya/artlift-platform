'use client';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/cn';
import { todayIso } from '@/lib/quotes';
import type { Elevator } from '@/lib/types';

/** Etiket rengi noktası: tasarım belirteçlerinden (globals.css → --color-label-*). */
export const LABEL_DOT: Record<Elevator['labelColor'], string> = {
  GREEN: 'bg-label-green',
  BLUE: 'bg-label-blue',
  YELLOW: 'bg-label-yellow',
  RED: 'bg-label-red',
  NONE: 'bg-line',
};

/** Periyodik kontrol etiketi rengi (renk adıyla birlikte); süresi geçmişse uyarı işareti. */
export function LabelBadge({ color, validUntil }: { color: Elevator['labelColor']; validUntil?: string | null }) {
  const t = useTranslations('elevators');
  const expired = color !== 'NONE' && !!validUntil && validUntil < todayIso();
  return (
    <span className="inline-flex items-center gap-1.5 text-sm whitespace-nowrap">
      <span aria-hidden className={cn('size-2.5 rounded-full ring-1 ring-ink/10', LABEL_DOT[color])} />
      <span className={cn(color === 'NONE' && 'text-muted')}>{t(`label.${color}`)}</span>
      {expired && <span className="text-xs font-medium text-danger">· {t('labelExpired')}</span>}
    </span>
  );
}
