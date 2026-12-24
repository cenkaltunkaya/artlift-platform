'use client';
import { RevenueTabs } from '@/components/section-tabs';
import { REVENUE_KINDS } from '@artlift/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { TrendingUp } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Suspense, useState } from 'react';
import { BackLink } from '@/components/registry/back-link';
import { NoAccess, PeriodPicker, ResponsiveList, td, tdEnd, th, thEnd } from '@/components/reports/parts';
import { Field, Select } from '@/components/ui/field';
import { Badge, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useDay } from '@/lib/quotes';
import { useReportFormat, useReportParams, type RevenueList } from '@/lib/reports';
import { useCan } from '@/lib/session';

const STEP = 100;

/** Ciroya dokununca açılan liste (B.3): dönemde yazılan borçlar, ters kayıtlar eksi; toplamı paneldekiyle aynı. */
function RevenueView() {
  const t = useTranslations('reportPages.revenue');
  const tk = useTranslations('reportPages.revenueKind');
  const tc = useTranslations('common');
  const f = useReportFormat();
  const day = useDay();
  const can = useCan();
  const { get, set, period, from, to, customReady, periodQuery } = useReportParams('/reports/revenue', 'this_month');
  const kind = get('kind');
  const [shown, setShown] = useState(STEP);
  const allowed = can('report.dashboard') && can('account.read');
  const query = periodQuery();
  if (kind) query.set('kind', kind);
  const q = useQuery({
    queryKey: ['reports', 'revenue', query.toString()],
    queryFn: () => api<RevenueList>(`/reports/revenue?${query}`),
    enabled: allowed && customReady,
    placeholderData: keepPreviousData,
  });
  if (!allowed) return <NoAccess />;
  const d = q.data;
  const rows = d?.items.slice(0, shown) ?? [];
  return (
    <div className="flex flex-col gap-6">
      <div>
        <BackLink href="/reports/dashboard">{t('back')}</BackLink>
        <RevenueTabs />
        <PageHeader icon={<TrendingUp />} title={t('title')} description={t('description')} />
      </div>
      <Card className="flex flex-col gap-4 p-4 sm:p-5">
        <PeriodPicker period={period} from={from} to={to} onChange={set} fallback={d?.period} />
        <Field label={t('kind')} className="max-w-xs">
          {(id) => (
            <Select id={id} value={kind} onChange={(e) => set({ kind: e.target.value })}>
              <option value="">{tc('all')}</option>
              {REVENUE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {tk(k)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </Card>
      {d && (
        <div className="grid grid-cols-2 gap-3">
          <Card className="p-4">
            <p className="text-[0.8125rem] text-muted">{t('totalNet')}</p>
            <p className="text-xl font-semibold tabular-nums break-words sm:text-2xl" data-testid="revenue-total">
              {f.money(d.totalNet)}
            </p>
          </Card>
          <Card className="p-4">
            <p className="text-[0.8125rem] text-muted">{t('totalGross')}</p>
            <p className="text-xl font-semibold tabular-nums break-words sm:text-2xl">{f.money(d.totalGross)}</p>
          </Card>
        </div>
      )}
      <Card className="min-w-0">
        <div className="flex flex-wrap justify-between gap-2 border-b border-line px-4 py-3 text-sm text-muted sm:px-5">
          <span>{d ? t('range', { from: day(d.period.from), to: day(d.period.to) }) : '…'}</span>
          {d && <span>{t('count', { count: d.count })}</span>}
        </div>
        {!d ? (
          <div className="flex flex-col gap-3 p-4">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : d.items.length === 0 ? (
          <EmptyState icon={<TrendingUp />} title={t('empty')} />
        ) : (
          <ResponsiveList
            label={t('title')}
            cards={rows.map((r) => (
              <li key={r.id}>
                <Link href={`/account/customers/${r.customer.id}`} className="flex items-start gap-3 px-4 py-3 active:bg-canvas">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{r.customer.name}</span>
                    <span className="block truncate text-[0.8125rem] text-muted">
                      {day(r.entryDate)} · {r.number} · {tk(r.revenueKind)}
                    </span>
                    {r.reversal && <Badge tone="warning" className="mt-1 h-5 px-1.5">{t('reversal')}</Badge>}
                  </span>
                  <span className={`shrink-0 font-semibold tabular-nums ${Number(r.net) < 0 ? 'text-danger' : ''}`}>{f.money(r.net)}</span>
                </Link>
              </li>
            ))}
            table={
              <table className="w-full text-sm">
                <thead className="border-b border-line bg-canvas/60 text-xs">
                  <tr>
                    <th scope="col" className={th}>{t('col.date')}</th>
                    <th scope="col" className={th}>{t('col.number')}</th>
                    <th scope="col" className={th}>{t('col.customer')}</th>
                    <th scope="col" className={th}>{t('col.kind')}</th>
                    <th scope="col" className={th}>{t('col.description')}</th>
                    <th scope="col" className={thEnd}>{t('col.net')}</th>
                    <th scope="col" className={thEnd}>{t('col.gross')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rows.map((r) => (
                    <tr key={r.id} className="hover:bg-canvas/60">
                      <td className={`${td} whitespace-nowrap`}>{day(r.entryDate)}</td>
                      <td className={`${td} whitespace-nowrap font-mono text-xs`}>{r.number}</td>
                      <td className={td}>
                        <Link href={`/account/customers/${r.customer.id}`} className="font-medium text-brand hover:underline">
                          {r.customer.name}
                        </Link>
                      </td>
                      <td className={`${td} whitespace-nowrap`}>
                        {tk(r.revenueKind)}
                        {r.reversal && <Badge tone="warning" className="ms-1.5 h-5 px-1.5">{t('reversal')}</Badge>}
                      </td>
                      <td className={`${td} text-muted`}>{r.description}</td>
                      <td className={`${tdEnd} font-medium ${Number(r.net) < 0 ? 'text-danger' : ''}`}>{f.money(r.net)}</td>
                      <td className={`${tdEnd} text-muted`}>{f.money(r.gross)}</td>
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

export default function RevenuePage() {
  return (
    <Suspense>
      <RevenueView />
    </Suspense>
  );
}
