'use client';
import { PARTS_USAGE_SOURCES } from '@artlift/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Package } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Suspense } from 'react';
import { ExportButton, NoAccess, PeriodPicker, ReportsBack, ResponsiveList, td, tdEnd, th, thEnd } from '@/components/reports/parts';
import { Field, Select } from '@/components/ui/field';
import { Badge, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useDay } from '@/lib/quotes';
import { useReportFormat, useReportParams, type PartsUsage } from '@/lib/reports';
import { useCan } from '@/lib/session';

const DRIVES = ['HYDRAULIC', 'TRACTION_MR', 'TRACTION_MRL'] as const;

/**
 * En çok kullanılan / bozulan parçalar (B.5). "Yalnız arızalar" süzgeciyle en çok bozulan parçalar olur. Tutar yalnız
 * maliyet yetkisiyle gelir (sunucu alanı hiç göndermez).
 */
function PartsView() {
  const t = useTranslations('reportPages.parts');
  const tc = useTranslations('common');
  const tu = useTranslations('stock.unit');
  const td_ = useTranslations('workOrders.driveType');
  const f = useReportFormat();
  const day = useDay();
  const can = useCan();
  const { get, set, period, from, to, customReady, periodQuery } = useReportParams('/reports/parts-usage', 'last_12_months');
  const source = (PARTS_USAGE_SOURCES as readonly string[]).includes(get('source')) ? get('source') : 'all';
  const drive = get('driveType');
  const allowed = can('report.read') && can('stock.read');
  const sources = PARTS_USAGE_SOURCES.filter((s) => s !== 'faults' || can('fault.read'));
  const query = periodQuery();
  query.set('source', source);
  if (drive) query.set('driveType', drive);
  const q = useQuery({
    queryKey: ['reports', 'parts-usage', query.toString()],
    queryFn: () => api<PartsUsage>(`/reports/parts-usage?${query}`),
    enabled: allowed && customReady,
    placeholderData: keepPreviousData,
  });
  if (!allowed) return <NoAccess />;
  const d = q.data;
  const withCost = !!d?.items.some((i) => i.amount !== undefined);
  const unit = (u: string) => (tu.has(u as 'PIECE') ? tu(u as 'PIECE') : u);
  return (
    <div className="flex flex-col gap-6">
      <div>
        <ReportsBack />
        <PageHeader
          icon={<Package />}
          title={source === 'faults' ? t('titleFaults') : t('title')}
          description={t('description')}
          actions={<ExportButton reportKey="parts-usage" query={() => query} disabled={!d} />}
        />
      </div>
      <Card className="flex flex-col gap-4 p-4 sm:p-5">
        <PeriodPicker period={period} from={from} to={to} onChange={set} fallback={d?.period} />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label={t('source')}>
            {(id) => (
              <Select id={id} value={source} onChange={(e) => set({ source: e.target.value === 'all' ? null : e.target.value })}>
                {sources.map((s) => (
                  <option key={s} value={s}>
                    {t(`sources.${s}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('drive')}>
            {(id) => (
              <Select id={id} value={drive} onChange={(e) => set({ driveType: e.target.value })}>
                <option value="">{tc('all')}</option>
                {DRIVES.map((k) => (
                  <option key={k} value={k}>
                    {td_(k)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
      </Card>
      <Card className="min-w-0">
        <div className="border-b border-line px-4 py-3 text-sm text-muted sm:px-5">{d ? t('range', { from: day(d.period.from), to: day(d.period.to) }) : '…'}</div>
        {!d ? (
          <Skeleton className="m-4 h-40" />
        ) : d.items.length === 0 ? (
          <EmptyState icon={<Package />} title={t('empty')} />
        ) : (
          <ResponsiveList
            label={t('title')}
            cards={d.items.map((r) => (
              <li key={r.material.id}>
                <Link href={`/stock/materials/${r.material.id}`} className="flex items-center gap-3 px-4 py-3 active:bg-canvas">
                  <span className="w-6 shrink-0 text-center text-xs font-semibold text-muted">{r.rank}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{r.material.name}</span>
                    <span className="block truncate text-[0.8125rem] text-muted">
                      {r.material.code} · {t('usesLine', { uses: r.uses, faults: r.faults })}
                    </span>
                    {withCost && (
                      <span className="mt-0.5 flex flex-wrap items-center gap-1 text-[0.8125rem]">
                        {f.money(r.amount)}
                        {r.costMissing && <Badge tone="danger" className="h-5 px-1.5">{t('costMissing')}</Badge>}
                        {r.estimated && <Badge tone="warning" className="h-5 px-1.5">{t('estimated')}</Badge>}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-end text-lg font-semibold tabular-nums">
                    {f.num(r.quantity, 3)} <span className="text-xs font-normal text-muted">{unit(r.material.unit)}</span>
                  </span>
                </Link>
              </li>
            ))}
            table={
              <table className="w-full text-sm">
                <thead className="border-b border-line bg-canvas/60 text-xs">
                  <tr>
                    <th scope="col" className={th}>#</th>
                    <th scope="col" className={th}>{t('col.material')}</th>
                    <th scope="col" className={thEnd}>{t('col.quantity')}</th>
                    <th scope="col" className={thEnd}>{t('col.uses')}</th>
                    <th scope="col" className={thEnd}>{t('col.faults')}</th>
                    {withCost && <th scope="col" className={thEnd}>{t('col.amount')}</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {d.items.map((r) => (
                    <tr key={r.material.id} className="hover:bg-canvas/60">
                      <td className={`${td} text-muted tabular-nums`}>{r.rank}</td>
                      <td className={td}>
                        <Link href={`/stock/materials/${r.material.id}`} className="font-medium text-brand hover:underline">
                          <span className="font-mono text-xs">{r.material.code}</span> {r.material.name}
                        </Link>
                      </td>
                      <td className={tdEnd}>
                        {f.num(r.quantity, 3)} {unit(r.material.unit)}
                      </td>
                      <td className={tdEnd}>{r.uses}</td>
                      <td className={tdEnd}>{r.faults}</td>
                      {withCost && (
                        <td className={tdEnd}>
                          <span className="inline-flex items-center gap-1">
                            {r.costMissing && <Badge tone="danger" className="h-5 px-1.5">{t('costMissing')}</Badge>}
                            {r.estimated && <Badge tone="warning" className="h-5 px-1.5">{t('estimated')}</Badge>}
                            {f.money(r.amount)}
                          </span>
                        </td>
                      )}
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

export default function PartsUsagePage() {
  return (
    <Suspense>
      <PartsView />
    </Suspense>
  );
}
