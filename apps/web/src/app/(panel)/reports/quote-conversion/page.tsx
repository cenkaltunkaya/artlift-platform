'use client';
import { QUOTE_SOURCES, QUOTE_TYPES } from '@artlift/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CircleCheck, CircleX, FileText, Hourglass, Percent } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Suspense } from 'react';
import { ExportButton, NoAccess, PeriodPicker, ReportsBack, td, tdEnd, th, thEnd } from '@/components/reports/parts';
import { Field, Select } from '@/components/ui/field';
import { Card, CardHeader, PageHeader, Skeleton, StatTile } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { fullName } from '@/lib/format';
import { useDay } from '@/lib/quotes';
import { useReportFormat, useReportParams, type ConversionCounts, type QuoteConversion } from '@/lib/reports';
import { useCan } from '@/lib/session';
import type { StaffRef } from '@/lib/types';

/** Bir kırılım tablosu (tipe / kaynağa / hazırlayana göre); telefonda kart. */
function Breakdown({ title, rows }: { title: string; rows: { key: string; label: string; c: ConversionCounts }[] }) {
  const t = useTranslations('reportPages.conversion');
  const f = useReportFormat();
  const shown = rows.filter((r) => r.c.sent > 0);
  return (
    <Card className="min-w-0">
      <CardHeader title={title} />
      {shown.length === 0 ? (
        <p className="px-5 py-6 text-center text-sm text-muted">{t('empty')}</p>
      ) : (
        <>
          <ul className="divide-y divide-line md:hidden">
            {shown.map((r) => (
              <li key={r.key} className="flex items-center gap-3 px-4 py-3 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{r.label}</span>
                  <span className="block text-[0.8125rem] text-muted">
                    {t('line', { sent: r.c.sent, approved: r.c.approved, rejected: r.c.rejected, pending: r.c.pending })}
                  </span>
                </span>
                <span className="shrink-0 text-lg font-semibold tabular-nums">{f.pct(r.c.conversion)}</span>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-sm">
              <thead className="border-b border-line bg-canvas/60 text-xs">
                <tr>
                  <th scope="col" className={th}>{title}</th>
                  <th scope="col" className={thEnd}>{t('col.sent')}</th>
                  <th scope="col" className={thEnd}>{t('col.sentAmount')}</th>
                  <th scope="col" className={thEnd}>{t('col.approved')}</th>
                  <th scope="col" className={thEnd}>{t('col.approvedAmount')}</th>
                  <th scope="col" className={thEnd}>{t('col.rejected')}</th>
                  <th scope="col" className={thEnd}>{t('col.expired')}</th>
                  <th scope="col" className={thEnd}>{t('col.pending')}</th>
                  <th scope="col" className={thEnd}>{t('col.conversion')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {shown.map((r) => (
                  <tr key={r.key}>
                    <td className={`${td} font-medium`}>{r.label}</td>
                    <td className={tdEnd}>{r.c.sent}</td>
                    <td className={tdEnd}>{f.money(r.c.sentAmount)}</td>
                    <td className={tdEnd}>{r.c.approved}</td>
                    <td className={tdEnd}>{f.money(r.c.approvedAmount)}</td>
                    <td className={tdEnd}>{r.c.rejected}</td>
                    <td className={tdEnd}>{r.c.expired}</td>
                    <td className={tdEnd}>{r.c.pending}</td>
                    <td className={`${tdEnd} font-semibold`}>{f.pct(r.c.conversion)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  );
}

/** Teklif dönüşümü (B.5): dönüşüm = onaylanan ÷ (onaylanan + reddedilen); tipe, kaynağa ve hazırlayana göre. */
function ConversionView() {
  const t = useTranslations('reportPages.conversion');
  const tq = useTranslations('quotes.type');
  const tsrc = useTranslations('reports.quoteSource');
  const tc = useTranslations('common');
  const f = useReportFormat();
  const day = useDay();
  const can = useCan();
  const { get, set, period, from, to, customReady, periodQuery } = useReportParams('/reports/quote-conversion', 'this_month');
  const allowed = can('report.read') && can('quote.read');
  const query = periodQuery();
  for (const k of ['type', 'source', 'createdById']) if (get(k)) query.set(k, get(k));
  const q = useQuery({
    queryKey: ['reports', 'quote-conversion', query.toString()],
    queryFn: () => api<QuoteConversion>(`/reports/quote-conversion?${query}`),
    enabled: allowed && customReady,
    placeholderData: keepPreviousData,
  });
  const staff = useQuery({ queryKey: ['staff-options'], queryFn: () => api<StaffRef[]>('/elevators/staff-options'), staleTime: 60_000, enabled: allowed });
  if (!allowed) return <NoAccess />;
  const d = q.data;
  return (
    <div className="flex flex-col gap-6">
      <div>
        <ReportsBack />
        <PageHeader icon={<Percent />} title={t('title')} description={t('description')} actions={<ExportButton reportKey="quote-conversion" query={() => query} disabled={!d} />} />
      </div>
      <Card className="flex flex-col gap-4 p-4 sm:p-5">
        <PeriodPicker period={period} from={from} to={to} onChange={set} fallback={d?.period} />
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('type')}>
            {(id) => (
              <Select id={id} value={get('type')} onChange={(e) => set({ type: e.target.value })}>
                <option value="">{tc('all')}</option>
                {QUOTE_TYPES.map((k) => (
                  <option key={k} value={k}>
                    {tq(k)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('source')}>
            {(id) => (
              <Select id={id} value={get('source')} onChange={(e) => set({ source: e.target.value })}>
                <option value="">{tc('all')}</option>
                {QUOTE_SOURCES.map((k) => (
                  <option key={k} value={k}>
                    {tsrc(k)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('creator')}>
            {(id) => (
              <Select id={id} value={get('createdById')} onChange={(e) => set({ createdById: e.target.value })}>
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
          <p className="text-sm text-muted">{t('range', { from: day(d.period.from), to: day(d.period.to) })}</p>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile icon={<Percent />} label={t('conversion')} value={f.pct(d.total.conversion)} />
            <StatTile icon={<FileText />} tone="neutral" label={t('sent', { amount: f.moneyShort(d.total.sentAmount) })} value={d.total.sent} />
            <StatTile icon={<CircleCheck />} tone="success" label={t('approved', { amount: f.moneyShort(d.total.approvedAmount) })} value={d.total.approved} />
            <StatTile icon={<CircleX />} tone="danger" label={t('rejectedExpired')} value={`${d.total.rejected} / ${d.total.expired}`} />
          </div>
          <p className="flex items-center gap-2 text-sm text-muted">
            <Hourglass className="size-4" aria-hidden />
            {t('pending', { count: d.total.pending, amount: f.money(d.total.pendingAmount) })}
          </p>
          {d.total.cancelled > 0 && <p className="text-sm text-muted">{t('cancelled', { count: d.total.cancelled, amount: f.money(d.total.cancelledAmount) })}</p>}
          <Breakdown title={t('byType')} rows={d.byType.map((r) => ({ key: r.type, label: tq(r.type as 'MAINTENANCE'), c: r }))} />
          <Breakdown title={t('bySource')} rows={d.bySource.map((r) => ({ key: r.source, label: tsrc(r.source as 'fault'), c: r }))} />
          <Breakdown title={t('byCreator')} rows={d.byCreator.map((r) => ({ key: r.user.id, label: fullName(r.user), c: r }))} />
        </>
      )}
    </div>
  );
}

export default function QuoteConversionPage() {
  return (
    <Suspense>
      <ConversionView />
    </Suspense>
  );
}
