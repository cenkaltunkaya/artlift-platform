'use client';
import { PERFORMANCE_PERIODS, type PerformancePeriod } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { ListChecks } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { Dialog } from '@/components/ui/dialog';
import { Card, CardHeader, EmptyState, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { METRIC_GROUPS, recordHref, type Metrics, type PerformanceRecords } from '@/lib/staff';
import { useDuration } from './parts';

type Kind = (typeof METRIC_GROUPS)[number]['metrics'][number]['kind'];

/** Sayı biçimi: oran yüzde, süre "sa dk"; veri yoksa "—" (sıfırla karıştırılmasın). */
export function useMetricText() {
  const f = useFormatter();
  const dur = useDuration();
  const t = useTranslations('hr.performance');
  return (v: number | null | undefined, kind: Kind) => {
    if (v === null || v === undefined) return '—';
    if (kind === 'rate')
      return `%${f.number(v * 100, { maximumFractionDigits: 0, numberingSystem: 'latn' })}`;
    if (kind === 'minutes') return dur(v);
    if (kind === 'hours')
      return t('hours', { n: f.number(v, { maximumFractionDigits: 1, numberingSystem: 'latn' }) });
    return f.number(v, { maximumFractionDigits: 1, numberingSystem: 'latn' });
  };
}

/** Dönem seçimi: ay / çeyrek / yıl. */
export function PeriodPicker({
  period,
  onChange,
}: {
  period: PerformancePeriod;
  onChange: (p: PerformancePeriod) => void;
}) {
  const t = useTranslations('hr.performance.period');
  return (
    <div role="radiogroup" aria-label={t('label')} className="flex gap-1 rounded-lg bg-canvas p-1">
      {PERFORMANCE_PERIODS.map((p) => (
        <button
          key={p}
          type="button"
          role="radio"
          aria-checked={period === p}
          onClick={() => onChange(p)}
          className={cn(
            'h-9 flex-1 rounded-md px-3 text-sm font-medium',
            period === p ? 'bg-surface shadow-sm' : 'text-muted',
          )}
        >
          {t(p)}
        </button>
      ))}
    </div>
  );
}

/** Bir ölçütü oluşturan kayıtlar (sayılar kayıtlara dokunarak doğrulanır). */
export function RecordsDialog({
  userId,
  metric,
  period,
  month,
  office,
  onClose,
}: {
  userId: string;
  metric: string | null;
  period: PerformancePeriod;
  month: string;
  office: boolean;
  onClose: () => void;
}) {
  const t = useTranslations('hr.performance');
  const tm = useTranslations('hr.metric');
  const tr = useTranslations('hr.performance.recordType');
  const q = useQuery({
    queryKey: ['performance', 'records', userId, metric, period, month],
    queryFn: () =>
      api<PerformanceRecords>(
        `/performance/${userId}/records?period=${period}&month=${month}&metric=${metric}`,
      ),
    enabled: !!metric,
  });
  return (
    <Dialog
      open={!!metric}
      onOpenChange={(o) => !o && onClose()}
      icon={<ListChecks />}
      title={metric ? tm(metric) : ''}
      description={t('recordsHint')}
      size="md"
    >
      {q.isLoading ? (
        <Skeleton className="h-32" />
      ) : !q.data?.items.length ? (
        <p className="text-sm text-muted">{t('noRecords')}</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {q.data.items.map((r) => {
            const href = recordHref(r, office);
            const body = (
              <>
                <span className="text-sm">{tr(r.type)}</span>
                <span className="font-mono text-sm">{r.number ?? '—'}</span>
              </>
            );
            return (
              <li key={`${r.type}-${r.id}`}>
                {href ? (
                  <Link
                    href={href}
                    className="flex items-center justify-between gap-3 px-3 py-2.5 hover:bg-canvas"
                  >
                    {body}
                  </Link>
                ) : (
                  <span className="flex items-center justify-between gap-3 px-3 py-2.5">{body}</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}

/**
 * Bir kişinin sayıları (puan ve sıralama yok). `average` verilirse yanında isimsiz firma ortalaması gösterilir.
 * Sayıya dokununca o sayıyı oluşturan kayıtlar listelenir.
 */
export function MetricsView({
  metrics,
  context,
  average,
  onOpen,
}: {
  metrics: Metrics;
  context: Metrics;
  average?: Metrics | null;
  onOpen?: (records: string) => void;
}) {
  const t = useTranslations('hr.performance');
  const tm = useTranslations('hr.metric');
  const tg = useTranslations('hr.performance.group');
  const text = useMetricText();
  return (
    <div className="flex flex-col gap-4">
      <Card className="grid grid-cols-3 divide-x divide-line rtl:divide-x-reverse">
        {(['assignedElevators', 'leaveDays', 'onCallWeeks'] as const).map((k) => (
          <div key={k} className="p-3 text-center">
            <p className="text-xl font-semibold tabular-nums">{text(context[k], 'count')}</p>
            <p className="text-xs text-muted">{t(`context.${k}`)}</p>
          </div>
        ))}
      </Card>
      {METRIC_GROUPS.map((g) => (
        <Card key={g.key}>
          <CardHeader title={tg(g.key)} />
          <table className="w-full text-sm">
            <thead className="sr-only">
              <tr>
                <th>{t('metric')}</th>
                <th>{t('value')}</th>
                {average !== undefined && <th>{t('average')}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {g.metrics.map((m) => (
                <tr key={m.key}>
                  <td className="px-4 py-2.5">{tm(m.key)}</td>
                  <td className="px-2 py-2.5 text-end font-semibold tabular-nums">
                    {m.records && onOpen && metrics[m.key] ? (
                      <button
                        type="button"
                        className="min-h-9 min-w-9 rounded-md px-2 text-brand underline-offset-2 hover:underline"
                        onClick={() => onOpen(m.records!)}
                        aria-label={`${tm(m.key)}: ${text(metrics[m.key], m.kind)} — ${t('showRecords')}`}
                      >
                        {text(metrics[m.key], m.kind)}
                      </button>
                    ) : (
                      text(metrics[m.key], m.kind)
                    )}
                  </td>
                  {average !== undefined && (
                    <td className="px-4 py-2.5 text-end text-muted tabular-nums">
                      {average ? text(average[m.key], m.kind) : '—'}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ))}
      <p className="text-xs text-muted">{t('noScore')}</p>
    </div>
  );
}

export function NoPerformance() {
  const t = useTranslations('hr.performance');
  return <EmptyState icon={<ListChecks />} title={t('empty')} />;
}
