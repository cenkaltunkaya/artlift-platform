'use client';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { fullName } from '@/lib/format';
import type { PerformanceList } from '@/lib/staff';
import { useMetricText } from './performance';

type Row = PerformanceList['items'][number];

/**
 * Performans tablosunun üstündeki kişi kartları (denetim 24.12.2026, gorsel-14): o dönemde bakımı ya da arızası olan her
 * kişi için üç sayı (tamamlanan bakım, ortalama bakım süresi, imzasız bakım oranı ince çubukla). Sıra tablodaki gibi
 * ada göredir; puan ya da sıralama yoktur.
 */
export function PerformanceCards({ rows }: { rows: Row[] }) {
  const t = useTranslations('hr.performance');
  const tm = useTranslations('hr.metric');
  const text = useMetricText();
  const active = rows.filter((r) => (r.metrics.maintCompleted ?? 0) > 0 || (r.metrics.faultResolved ?? 0) > 0);
  if (!active.length) return null;
  return (
    <ul aria-label={t('cardsLabel')} data-testid="performance-cards" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {active.map((r) => {
        const unsigned = r.metrics.maintUnsignedRate;
        const pct = unsigned === null || unsigned === undefined ? null : Math.max(0, Math.min(100, Math.round(unsigned * 100)));
        return (
          <li key={r.user.id} className="rounded-xl border border-line bg-surface p-4">
            <div className="flex items-baseline justify-between gap-2">
              <Link href={`/staff/${r.user.id}?tab=performance`} className="min-w-0 truncate font-medium text-brand hover:underline">
                {fullName(r.user)}
              </Link>
              <span className="shrink-0 text-xs text-muted">{t('cardElevators', { count: r.context.assignedElevators ?? 0 })}</span>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-3">
              <div>
                <dt className="text-xs text-muted">{tm('maintCompleted')}</dt>
                <dd className="text-xl leading-tight font-semibold tabular-nums">{text(r.metrics.maintCompleted, 'count')}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">{tm('maintAvgMinutes')}</dt>
                <dd className="text-xl leading-tight font-semibold tabular-nums">{text(r.metrics.maintAvgMinutes, 'minutes')}</dd>
              </div>
              <div className="col-span-2">
                <dt className="flex items-baseline justify-between gap-2 text-xs text-muted">
                  <span>{tm('maintUnsignedRate')}</span>
                  <span className="text-sm font-medium text-ink tabular-nums">{text(unsigned, 'rate')}</span>
                </dt>
                <dd className="mt-1.5">
                  <span aria-hidden className="block h-1.5 overflow-hidden rounded-full bg-line">
                    {pct !== null && <span className="block h-full rounded-full bg-warning" style={{ inlineSize: `${pct}%` }} />}
                  </span>
                </dd>
              </div>
            </dl>
          </li>
        );
      })}
    </ul>
  );
}
