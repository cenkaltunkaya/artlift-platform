'use client';
import type { PerformancePeriod } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { BarChart3 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { MonthPicker, Tabs } from '@/components/staff/parts';
import { PeriodPicker, RecordsDialog, useMetricText } from '@/components/staff/performance';
import { Alert, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { fullName } from '@/lib/format';
import { METRIC_GROUPS, thisMonth, type PerformanceList } from '@/lib/staff';

const GROUPS = METRIC_GROUPS.map((g) => g.key);

/**
 * Personel karşılaştırması: puan ve sıralama yok, sayılar var (liste ada göre). Sayıya dokununca kayıtlar açılır.
 * Bağlam (sorumlu asansör, izinli gün, nöbet haftası) her zaman yanında gösterilir. Otomatik değerlendirme yapılmaz.
 */
export default function PerformancePage() {
  const t = useTranslations('hr.performance');
  const tm = useTranslations('hr.metric');
  const tg = useTranslations('hr.performance.group');
  const text = useMetricText();
  const [period, setPeriod] = useState<PerformancePeriod>('MONTH');
  const [month, setMonth] = useState(thisMonth);
  const [group, setGroup] = useState(GROUPS[0]!);
  const [open, setOpen] = useState<{ userId: string; metric: string } | null>(null);
  const q = useQuery({
    queryKey: ['performance', 'list', period, month],
    queryFn: () => api<PerformanceList>(`/performance?period=${period}&month=${month}`),
  });
  const metrics = METRIC_GROUPS.find((g) => g.key === group)!.metrics;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader icon={<BarChart3 />} title={t('listTitle')} description={t('listHint')} />
      <Alert tone="brand">{t('noAutoDecision')}</Alert>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <PeriodPicker period={period} onChange={setPeriod} />
        <MonthPicker month={month} onChange={setMonth} />
      </div>
      <Tabs tabs={GROUPS} value={group} onChange={setGroup} label={t('groupLabel')} text={(g) => tg(g)} />
      <Card>
        {!q.data ? (
          <Skeleton className="m-4 h-64" />
        ) : !q.data.items.length ? (
          <EmptyState icon={<BarChart3 />} title={t('empty')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="performance-table">
              <thead className="border-b border-line text-xs text-muted">
                <tr>
                  <th scope="col" className="sticky start-0 bg-surface px-4 py-2 text-start font-medium">
                    {t('person')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-end font-medium">
                    {t('context.assignedElevators')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-end font-medium">
                    {t('context.leaveDays')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-end font-medium">
                    {t('context.onCallWeeks')}
                  </th>
                  {metrics.map((m) => (
                    <th key={m.key} scope="col" className="min-w-28 px-3 py-2 text-end font-medium">
                      {tm(m.key)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {q.data.items.map((r) => (
                  <tr key={r.user.id}>
                    <th scope="row" className="sticky start-0 bg-surface px-4 py-2.5 text-start font-medium">
                      <Link
                        href={`/staff/${r.user.id}?tab=performance`}
                        className="text-brand hover:underline"
                      >
                        {fullName(r.user)}
                      </Link>
                    </th>
                    <td className="px-3 py-2.5 text-end text-muted tabular-nums">
                      {r.context.assignedElevators ?? 0}
                    </td>
                    <td className="px-3 py-2.5 text-end text-muted tabular-nums">
                      {r.context.leaveDays ?? 0}
                    </td>
                    <td className="px-3 py-2.5 text-end text-muted tabular-nums">
                      {r.context.onCallWeeks ?? 0}
                    </td>
                    {metrics.map((m) => (
                      <td key={m.key} className="px-3 py-2.5 text-end tabular-nums">
                        {m.records && r.metrics[m.key] ? (
                          <button
                            type="button"
                            className="rounded px-1 text-brand hover:underline"
                            onClick={() => setOpen({ userId: r.user.id, metric: m.records! })}
                          >
                            {text(r.metrics[m.key], m.kind)}
                          </button>
                        ) : (
                          text(r.metrics[m.key], m.kind)
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="text-xs text-muted">{t('noScore')}</p>
      <RecordsDialog
        userId={open?.userId ?? ''}
        metric={open?.metric ?? null}
        period={period}
        month={month}
        office
        onClose={() => setOpen(null)}
      />
    </div>
  );
}
