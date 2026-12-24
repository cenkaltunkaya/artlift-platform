'use client';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Clock, Siren, Timer, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Suspense } from 'react';
import { ExportButton, NoAccess, PeriodPicker, ReportsBack, ResponsiveList, td, tdEnd, th, thEnd } from '@/components/reports/parts';
import { Field, Select } from '@/components/ui/field';
import { Card, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { fullName } from '@/lib/format';
import { useDay } from '@/lib/quotes';
import { useMonthName, useReportFormat, useReportParams, type Duration, type FaultDurations } from '@/lib/reports';
import { useCan } from '@/lib/session';
import type { StaffRef } from '@/lib/types';

type Metric = 'claim' | 'arrival' | 'arrivalTrapped' | 'resolution';
const TARGET: Record<Metric, 'claimMinutes' | 'arrivalMinutes' | 'arrivalTrappedMinutes' | 'resolutionMinutes'> = {
  claim: 'claimMinutes',
  arrival: 'arrivalMinutes',
  arrivalTrapped: 'arrivalTrappedMinutes',
  resolution: 'resolutionMinutes',
};

/**
 * Arıza süreleri (B.5): üstlenme, varış (mahsur ayrı), çözüm; ortalama ve orta değer, ay ay. Firma ayarında hedef süre
 * varsa hedefi aşan ortalama kırmızı görünür; hedef boşsa renk yok.
 */
function DurationsView() {
  const t = useTranslations('reportPages.durations');
  const tc = useTranslations('common');
  const f = useReportFormat();
  const day = useDay();
  const monthName = useMonthName();
  const can = useCan();
  const { get, set, period, from, to, customReady, periodQuery } = useReportParams('/reports/fault-durations', 'last_12_months');
  const allowed = can('report.read') && can('fault.read');
  const query = periodQuery();
  for (const k of ['region', 'technicianId']) if (get(k)) query.set(k, get(k));
  const q = useQuery({
    queryKey: ['reports', 'fault-durations', query.toString()],
    queryFn: () => api<FaultDurations>(`/reports/fault-durations?${query}`),
    enabled: allowed && customReady,
    placeholderData: keepPreviousData,
  });
  const regions = useQuery({ queryKey: ['regions'], queryFn: () => api<{ region: string; count: number }[]>('/buildings/regions'), staleTime: 60_000, enabled: allowed });
  const staff = useQuery({ queryKey: ['staff-options'], queryFn: () => api<StaffRef[]>('/elevators/staff-options'), staleTime: 60_000, enabled: allowed });
  if (!allowed) return <NoAccess />;
  const d = q.data;
  const min = (v: number | null) => (v === null ? '—' : t('minutes', { n: v }));
  const over = (m: Metric, v: number | null) => {
    const target = d?.targets[TARGET[m]];
    return target !== null && target !== undefined && v !== null && v > target;
  };
  const cell = (m: Metric, x: Duration) => (
    <span className={cn('tabular-nums', over(m, x.avg) && 'font-semibold text-danger')}>
      {x.count ? `${min(x.avg)} / ${min(x.median)}` : '—'}
    </span>
  );
  const months = d?.months.filter((m) => m.count > 0).reverse() ?? [];

  return (
    <div className="flex flex-col gap-6">
      <div>
        <ReportsBack />
        <PageHeader icon={<Timer />} title={t('title')} description={t('description')} actions={<ExportButton reportKey="fault-durations" query={() => query} disabled={!d} />} />
      </div>
      <Card className="flex flex-col gap-4 p-4 sm:p-5">
        <PeriodPicker period={period} from={from} to={to} onChange={set} fallback={d?.period} />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label={t('region')}>
            {(id) => (
              <Select id={id} value={get('region')} onChange={(e) => set({ region: e.target.value })}>
                <option value="">{tc('all')}</option>
                {regions.data?.map((r) => (
                  <option key={r.region} value={r.region}>
                    {r.region}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('technician')}>
            {(id) => (
              <Select id={id} value={get('technicianId')} onChange={(e) => set({ technicianId: e.target.value })}>
                <option value="">{tc('all')}</option>
                {staff.data?.map((s) => (
                  <option key={s.id} value={s.id}>
                    {fullName(s)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
      </Card>
      {!d ? (
        <Skeleton className="h-64" />
      ) : (
        <>
          <p className="text-sm text-muted">{t('range', { from: day(d.period.from), to: day(d.period.to), count: d.total.count, trapped: d.total.trapped, outOfHours: d.total.outOfHours })}</p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {(['claim', 'arrival', 'arrivalTrapped', 'resolution'] as const).map((m) => {
              const x = d.total[m];
              const target = d.targets[TARGET[m]];
              const bad = over(m, x.avg);
              return (
                <Card key={m} className={cn('flex flex-col gap-1 p-4', bad && 'border-danger/40')} data-testid={`duration-${m}`}>
                  <span className="flex items-center gap-2 text-[0.8125rem] text-muted">
                    {m === 'arrivalTrapped' ? <Siren className="size-4 text-danger" aria-hidden /> : <Clock className="size-4 text-brand" aria-hidden />}
                    {t(`metric.${m}`)}
                  </span>
                  <span className={cn('text-2xl font-semibold tabular-nums', bad && 'text-danger')}>{x.count ? min(x.avg) : '—'}</span>
                  <span className="text-[0.8125rem] text-muted">{t('medianLine', { median: min(x.median), count: x.count })}</span>
                  {target !== null && (
                    <span className={cn('text-[0.8125rem]', d.total.overTarget[m] ? 'text-danger' : 'text-success')}>
                      {t('targetLine', { target: min(target), over: d.total.overTarget[m] })}
                    </span>
                  )}
                </Card>
              );
            })}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Card className="p-4 text-sm">
              <p className="text-muted">{t('metric.arrivalInHours')}</p>
              <p className="font-semibold">{cell('arrival', d.total.arrivalInHours)}</p>
            </Card>
            <Card className="p-4 text-sm">
              <p className="text-muted">{t('metric.arrivalOutOfHours')}</p>
              <p className="font-semibold">{cell('arrival', d.total.arrivalOutOfHours)}</p>
            </Card>
            <Card className="p-4 text-sm">
              <p className="text-muted">{t('metric.onSite')}</p>
              <p className="font-semibold">{d.total.onSite.count ? `${min(d.total.onSite.avg)} / ${min(d.total.onSite.median)}` : '—'}</p>
            </Card>
          </div>
          {d.total.lateSync > 0 && (
            <p className="flex items-center gap-2 text-[0.8125rem] text-muted">
              <TriangleAlert className="size-4 text-warning" aria-hidden />
              {t('lateSync', { count: d.total.lateSync })}
            </p>
          )}
          <Card className="min-w-0">
            <div className="border-b border-line px-4 py-3 text-sm font-semibold sm:px-5">{t('byMonth')}</div>
            {months.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-muted">{t('empty')}</p>
            ) : (
              <ResponsiveList
                label={t('byMonth')}
                cards={months.map((m) => (
                  <li key={m.month} className="px-4 py-3 text-sm">
                    <p className="font-medium capitalize">
                      {monthName(m.month)} · {t('faultCount', { count: m.count })}
                    </p>
                    <dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-0.5 text-[0.8125rem]">
                      {(['claim', 'arrival', 'arrivalTrapped', 'resolution'] as const).map((k) => (
                        <div key={k} className="contents">
                          <dt className="text-muted">{t(`metric.${k}`)}</dt>
                          <dd className="text-end">{cell(k, m[k])}</dd>
                        </div>
                      ))}
                    </dl>
                  </li>
                ))}
                table={
                  <table className="w-full text-sm">
                    <thead className="border-b border-line bg-canvas/60 text-xs">
                      <tr>
                        <th scope="col" className={th}>{t('col.month')}</th>
                        <th scope="col" className={thEnd}>{t('col.count')}</th>
                        <th scope="col" className={thEnd}>{t('col.trapped')}</th>
                        {(['claim', 'arrival', 'arrivalTrapped', 'resolution'] as const).map((k) => (
                          <th key={k} scope="col" className={thEnd}>
                            {t(`metric.${k}`)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {months.map((m) => (
                        <tr key={m.month}>
                          <td className={`${td} capitalize whitespace-nowrap`}>{monthName(m.month)}</td>
                          <td className={tdEnd}>{m.count}</td>
                          <td className={tdEnd}>{m.trapped}</td>
                          {(['claim', 'arrival', 'arrivalTrapped', 'resolution'] as const).map((k) => (
                            <td key={k} className={tdEnd}>
                              {cell(k, m[k])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                }
              />
            )}
            <p className="border-t border-line px-4 py-2.5 text-xs text-muted sm:px-5">{t('legend')}</p>
          </Card>
        </>
      )}
    </div>
  );
}

export default function FaultDurationsPage() {
  return (
    <Suspense>
      <DurationsView />
    </Suspense>
  );
}
