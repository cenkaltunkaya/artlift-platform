'use client';
import { RevenueTabs } from '@/components/section-tabs';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowUpDown, Banknote, CircleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Suspense, useState } from 'react';
import { ExportButton, NoAccess, ReportsBack, ResponsiveList, td, tdEnd, th, thEnd } from '@/components/reports/parts';
import { Checkbox, Field, Select } from '@/components/ui/field';
import { Badge, Card, EmptyState, PageHeader, Skeleton, StatTile } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useDay } from '@/lib/quotes';
import { useReportFormat, useReportParams, type MaintenanceRevenue } from '@/lib/reports';
import { useCan } from '@/lib/session';

const STEP = 100;

/** Asansör başı bakım geliri (B.5): tüm aktif asansörler, bugünkü aylık ücret ve sözleşme bitişi; ücreti boş olanlar üstte. */
function RevenueListView() {
  const t = useTranslations('reportPages.mrev');
  const tps = useTranslations('reports.priceSource');
  const tc = useTranslations('common');
  const f = useReportFormat();
  const day = useDay();
  const can = useCan();
  const { get, set } = useReportParams('/reports/maintenance-revenue');
  const [shown, setShown] = useState(STEP);
  const allowed = can('report.read') && can('contract.read');
  const query = new URLSearchParams();
  if (get('region')) query.set('region', get('region'));
  if (get('missingOnly') === 'true') query.set('missingOnly', 'true');
  const q = useQuery({
    queryKey: ['reports', 'maintenance-revenue', query.toString()],
    queryFn: () => api<MaintenanceRevenue>(`/reports/maintenance-revenue?${query}`),
    enabled: allowed,
    placeholderData: keepPreviousData,
  });
  const regions = useQuery({ queryKey: ['regions'], queryFn: () => api<{ region: string; count: number }[]>('/buildings/regions'), staleTime: 60_000, enabled: allowed });
  if (!allowed) return <NoAccess />;
  const d = q.data;
  const rows = d?.items.slice(0, shown) ?? [];
  return (
    <div className="flex flex-col gap-6">
      <div>
        <ReportsBack />
        <RevenueTabs />
        <PageHeader icon={<Banknote />} title={t('title')} description={t('description')} actions={<ExportButton reportKey="maintenance-revenue" query={() => query} disabled={!d} />} />
      </div>
      <Card className="flex flex-col gap-4 p-4 sm:flex-row sm:items-end sm:p-5">
        <Field label={t('region')} className="sm:w-64">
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
        <div className="flex min-h-10 items-center">
          <Checkbox label={t('missingOnly')} checked={get('missingOnly') === 'true'} onChange={(e) => set({ missingOnly: e.target.checked ? 'true' : null })} />
        </div>
      </Card>
      {d && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          <StatTile icon={<ArrowUpDown />} label={t('count')} value={d.count} />
          <StatTile icon={<CircleAlert />} tone="warning" alert={d.missing > 0} label={t('missing')} value={d.missing} />
          <div className="col-span-2 grid lg:col-span-1">
            <StatTile icon={<Banknote />} tone="success" label={t('monthlyTotal')} value={f.moneyShort(d.monthlyTotal)} />
          </div>
        </div>
      )}
      <Card className="min-w-0">
        {!d ? (
          <Skeleton className="m-4 h-40" />
        ) : d.items.length === 0 ? (
          <EmptyState icon={<Banknote />} title={t('empty')} />
        ) : (
          <ResponsiveList
            label={t('title')}
            cards={rows.map((r) => (
              <li key={r.elevator.id}>
                <Link href={`/elevators/${r.elevator.id}`} className="flex items-center gap-3 px-4 py-3 active:bg-canvas">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">
                      {r.elevator.code} · {r.elevator.name}
                    </span>
                    <span className="block truncate text-[0.8125rem] text-muted">
                      {r.building.name} · {r.customer.name}
                    </span>
                    {r.contract && (
                      <span className="block text-[0.8125rem] text-muted">
                        {r.contract.number}
                        {r.contract.endDate ? ` · ${t('ends', { date: day(r.contract.endDate) })}` : ''}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-end font-semibold tabular-nums">
                    {r.monthlyPrice ? f.money(r.monthlyPrice) : <Badge tone="warning">{t('noPrice')}</Badge>}
                  </span>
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
                    <th scope="col" className={thEnd}>{t('col.price')}</th>
                    <th scope="col" className={th}>{t('col.source')}</th>
                    <th scope="col" className={th}>{t('col.contract')}</th>
                    <th scope="col" className={th}>{t('col.end')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rows.map((r) => (
                    <tr key={r.elevator.id} className="hover:bg-canvas/60">
                      <td className={td}>
                        <Link href={`/elevators/${r.elevator.id}`} className="font-medium text-brand hover:underline">
                          <span className="font-mono text-xs">{r.elevator.code}</span> {r.elevator.name}
                        </Link>
                      </td>
                      <td className={td}>
                        {r.building.name}
                        <span className="block text-xs text-muted">{r.customer.name}</span>
                      </td>
                      <td className={`${td} text-muted`}>{r.region ?? '—'}</td>
                      <td className={tdEnd}>{r.monthlyPrice ? f.money(r.monthlyPrice) : <Badge tone="warning">{t('noPrice')}</Badge>}</td>
                      <td className={`${td} text-muted`}>{r.priceSource ? tps(r.priceSource) : '—'}</td>
                      <td className={td}>
                        {r.contract ? (
                          <Link href={`/contracts/${r.contract.id}`} className="text-brand hover:underline">
                            {r.contract.number}
                          </Link>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className={`${td} whitespace-nowrap text-muted`}>{r.contract?.endDate ? day(r.contract.endDate) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            }
          />
        )}
        {d && d.items.length > shown && (
          <div className="border-t border-line p-3 text-center">
            <button type="button" className="min-h-11 px-4 text-sm font-medium text-brand" onClick={() => setShown((n) => n + STEP)}>
              {tc('loadMore')}
            </button>
          </div>
        )}
      </Card>
    </div>
  );
}

export default function MaintenanceRevenuePage() {
  return (
    <Suspense>
      <RevenueListView />
    </Suspense>
  );
}
