'use client';
import { ProblemElevatorsTabs } from '@/components/section-tabs';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronRight, Repeat, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Suspense } from 'react';
import { ExportButton, NoAccess, PeriodPicker, ReportsBack, ResponsiveList, td, tdEnd, th, thEnd } from '@/components/reports/parts';
import { cn } from '@/lib/cn';
import { Card, EmptyState, PageHeader, Skeleton, StatTile } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { fullName } from '@/lib/format';
import { useDay } from '@/lib/quotes';
import { useReportFormat, useReportParams, type RepeatFaults } from '@/lib/reports';
import { useCan } from '@/lib/session';

/** Tekrar eden arızalar (B.5): dönemde kapanan arızadan sonra 7/30 gün içinde aynı asansörde yeni arıza. */
function RepeatView() {
  const t = useTranslations('reportPages.repeat');
  const f = useReportFormat();
  const day = useDay();
  const can = useCan();
  const { get, set, period, from, to, customReady, periodQuery } = useReportParams('/reports/repeat-faults', 'last_12_months');
  const days = get('days') === '7' ? '7' : '30';
  const allowed = can('report.read') && can('fault.read');
  const query = periodQuery();
  query.set('days', days);
  const q = useQuery({
    queryKey: ['reports', 'repeat-faults', query.toString()],
    queryFn: () => api<RepeatFaults>(`/reports/repeat-faults?${query}`),
    enabled: allowed && customReady,
    placeholderData: keepPreviousData,
  });
  if (!allowed) return <NoAccess />;
  const d = q.data;
  const listHref = (id: string) => (d ? `/faults?tab=all&elevatorId=${id}&from=${d.period.from}&to=${d.period.to}` : '#');
  return (
    <div className="flex flex-col gap-6">
      <div>
        <ReportsBack />
        <ProblemElevatorsTabs />
        <PageHeader icon={<Repeat />} title={t('title')} description={t('description')} actions={<ExportButton reportKey="repeat-faults" query={() => query} disabled={!d} />} />
      </div>
      <Card className="flex flex-col gap-4 p-4 sm:p-5">
        <PeriodPicker period={period} from={from} to={to} onChange={set} fallback={d?.period} />
        <div role="radiogroup" aria-label={t('window')} className="flex gap-1 self-start rounded-lg bg-canvas p-1">
          {(['7', '30'] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={days === k}
              onClick={() => set({ days: k === '30' ? null : k })}
              className={cn('h-9 rounded-md px-3 text-sm font-medium', days === k ? 'bg-surface shadow-sm' : 'text-muted hover:text-ink')}
            >
              {t('days', { n: Number(k) })}
            </button>
          ))}
        </div>
      </Card>
      {d && (
        <div className="grid grid-cols-2 gap-3">
          <StatTile icon={<TriangleAlert />} label={t('closed')} value={d.closed} />
          <StatTile icon={<Repeat />} tone="danger" alert={d.repeated > 0} label={t('repeated')} value={d.repeated} />
        </div>
      )}
      <Card className="min-w-0">
        <div className="border-b border-line px-4 py-3 text-sm text-muted sm:px-5">{d ? t('range', { from: day(d.period.from), to: day(d.period.to) }) : '…'}</div>
        {!d ? (
          <Skeleton className="m-4 h-40" />
        ) : d.items.length === 0 ? (
          <EmptyState icon={<Repeat />} title={t('empty')} />
        ) : (
          <ResponsiveList
            label={t('title')}
            cards={d.items.map((r) => (
              <li key={r.elevator.id}>
                <Link href={listHref(r.elevator.id)} className="flex items-center gap-3 px-4 py-3 active:bg-canvas">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">
                      {r.elevator.code} · {r.elevator.name}
                    </span>
                    <span className="block truncate text-[0.8125rem] text-muted">
                      {r.building.name} · {r.customer.name}
                    </span>
                    <span className="block text-[0.8125rem] text-muted">{r.faults.map((x) => x.number).join(', ')}</span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end">
                    <span className="text-lg font-semibold text-danger tabular-nums">{r.repeated}</span>
                    <span className="text-xs text-muted">{t('ofClosed', { closed: r.closed, rate: f.pct(r.rate) })}</span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
                </Link>
              </li>
            ))}
            table={
              <table className="w-full text-sm">
                <thead className="border-b border-line bg-canvas/60 text-xs">
                  <tr>
                    <th scope="col" className={th}>{t('col.elevator')}</th>
                    <th scope="col" className={th}>{t('col.building')}</th>
                    <th scope="col" className={th}>{t('col.region')}</th>
                    <th scope="col" className={th}>{t('col.technician')}</th>
                    <th scope="col" className={thEnd}>{t('col.closed')}</th>
                    <th scope="col" className={thEnd}>{t('col.repeated')}</th>
                    <th scope="col" className={thEnd}>{t('col.rate')}</th>
                    <th scope="col" className={th}>{t('col.faults')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {d.items.map((r) => (
                    <tr key={r.elevator.id} className="hover:bg-canvas/60">
                      <td className={td}>
                        <Link href={listHref(r.elevator.id)} className="font-medium text-brand hover:underline">
                          <span className="font-mono text-xs">{r.elevator.code}</span> {r.elevator.name}
                        </Link>
                      </td>
                      <td className={td}>
                        {r.building.name}
                        <span className="block text-xs text-muted">{r.customer.name}</span>
                      </td>
                      <td className={`${td} text-muted`}>{r.region ?? '—'}</td>
                      <td className={`${td} whitespace-nowrap`}>{r.maintenanceTechnician ? fullName(r.maintenanceTechnician) : '—'}</td>
                      <td className={tdEnd}>{r.closed}</td>
                      <td className={`${tdEnd} font-semibold text-danger`}>{r.repeated}</td>
                      <td className={tdEnd}>{f.pct(r.rate)}</td>
                      <td className={`${td} text-muted`}>
                        {r.faults.map((x, i) => (
                          <span key={x.id}>
                            {i > 0 && ', '}
                            <Link href={`/faults/${x.id}`} className="hover:text-brand hover:underline">
                              {x.number}
                            </Link>
                          </span>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            }
          />
        )}
      </Card>
    </div>
  );
}

export default function RepeatFaultsPage() {
  return (
    <Suspense>
      <RepeatView />
    </Suspense>
  );
}
