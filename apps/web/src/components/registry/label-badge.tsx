'use client';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/cn';
import type { Elevator } from '@/lib/types';

const dot: Record<Elevator['labelColor'], string> = {
  GREEN: 'bg-[#2e9b4f]',
  BLUE: 'bg-[#2f6fd6]',
  YELLOW: 'bg-[#e2b200]',
  RED: 'bg-[#d33b32]',
  NONE: 'bg-line',
};

/** Periyodik kontrol etiketi rengi; süresi geçmişse uyarı işareti. */
export function LabelBadge({ color, validUntil }: { color: Elevator['labelColor']; validUntil?: string | null }) {
  const t = useTranslations('elevators');
  const expired = !!validUntil && validUntil < new Date().toISOString().slice(0, 10);
  return (
    <span className="inline-flex items-center gap-1.5 text-sm whitespace-nowrap">
      <span aria-hidden className={cn('size-2.5 rounded-full ring-1 ring-ink/10', dot[color])} />
      <span className={cn(color === 'NONE' && 'text-muted')}>{t(`label.${color}`)}</span>
      {expired && <span className="text-xs font-medium text-danger">· {t('labelExpired')}</span>}
    </span>
  );
}
