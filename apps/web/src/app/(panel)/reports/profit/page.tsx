'use client';
import { PROFIT_VIEWS } from '@artlift/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChartNoAxesCombined, ChevronRight, Info, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Suspense, useState } from 'react';
import { ExportButton, NoAccess, PeriodPicker, ReportsBack, ResponsiveList, SummaryStrip, td, tdEnd, th, thEnd } from '@/components/reports/parts';
import { Dialog } from '@/components/ui/dialog';
import { Badge, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useDay } from '@/lib/quotes';
import {
  PROFIT_PERMS,
  useReportFormat,
  useReportParams,
  type ProfitDetail,
  type ProfitReport,
  type ProfitRow,
  type ProfitView,
} from '@/lib/reports';
import { useCan } from '@/lib/session';

const STEP = 100;

function Flags({ r }: { r: { costMissing: boolean; estimated: boolean } }) {
  const t = useTranslations('reportPages.profit');
  return (
    <>
      {r.costMissing && (
        <Badge tone="danger" className="h-5 px-1.5">
          <TriangleAlert className="size-3" aria-hidden />
          {t('costMissing')}
        </Badge>
      )}
      {r.estimated && (
        <Badge tone="warning" className="h-5 px-1.5">
          {t('estimated')}
        </Badge>
      )}
    </>
  );
}

/** Satırın değişmeyen kimliği (liste yenilenince sıra değişse de aynı satır). */
const rowKey = (r: ProfitRow) => `${r.workOrder?.id ?? ''}|${r.elevator?.id ?? ''}|${r.customer.id}`;

/** Satır başlığı: görünüme göre asansör / cari / iş emri ("cari geneli" asansöre bağlanamayan gelir). */
function useRowTitle() {
  const t = useTranslations('reportPages.profit');
  return (r: ProfitRow, view: ProfitView) => {
    if (view === 'work_order') return { title: r.workOrder ? `${r.workOrder.number} · ${r.workOrder.title}` : '—', sub: r.customer.name };
    if (view === 'customer') return { title: r.customer.name, sub: '' };
    if (r.customerGeneral || !r.elevator) return { title: t('general'), sub: r.customer.name };
    return { title: `${r.elevator.code} · ${r.elevator.name}`, sub: `${r.building?.name ?? ''} · ${r.customer.name}` };
  };
}

function DetailDialog({ row, view, query, onClose }: { row: ProfitRow | null; view: ProfitView; query: URLSearchParams; onClose: () => void }) {
  const t = useTranslations('reportPages.profit');
  const tk = useTranslations('reportPages.revenueKind');
  const ts = useTranslations('reportPages.costSource');
  const f = useReportFormat();
  const day = useDay();
  const title = useRowTitle();
  const id = row ? (view === 'work_order' ? row.workOrder?.id : view === 'customer' || row.customerGeneral || !row.elevator ? row.customer.id : row.elevator.id) : undefined;
  const p = new URLSearchParams(query);
  p.set('view', view);
  if (id) p.set('id', id);
  if (row && view === 'elevator' && (row.customerGeneral || !row.elevator)) p.set('general', 'true');
  const q = useQuery({
    queryKey: ['reports', 'profit', 'detail', p.toString()],
    queryFn: () => api<ProfitDetail>(`/reports/profit/detail?${p}`),
    enabled: !!id,
  });
  const d = q.data;
  const head = row ? title(row, view) : null;
  return (
    <Dialog open={!!row} onOpenChange={(o) => !o && onClose()} size="lg" icon={<ChartNoAxesCombined />} title={head?.title ?? ''} description={head?.sub || undefined}>
      {!d ? (
        <Skeleton className="h-40" />
      ) : (
        <div className="flex flex-col gap-5 text-sm">
          <dl className="grid grid-cols-3 gap-2 rounded-lg bg-canvas p-3 text-center">
            <div>
              <dt className="text-[12px] text-muted">{t('revenue')}</dt>
              <dd className="font-semibold tabular-nums">{f.money(d.totals.revenue)}</dd>
            </div>
            <div>
              <dt className="text-[12px] text-muted">{t('cost')}</dt>
              <dd className="font-semibold tabular-nums">{f.money(d.totals.cost)}</dd>
            </div>
            <div>
              <dt className="text-[12px] text-muted">{t('profit')}</dt>
              <dd className={cn('font-semibold tabular-nums', Number(d.totals.profit) < 0 && 'text-danger')}>{f.money(d.totals.profit)}</dd>
            </div>
          </dl>
          <section>
            <h3 className="mb-2 font-semibold">{t('revenueLines')}</h3>
            {d.revenue.length === 0 ? (
              <p className="text-muted">{t('none')}</p>
            ) : (
              <ul className="divide-y divide-line rounded-lg border border-line">
                {d.revenue.map((r) => (
                  <li key={r.id} className="flex items-start justify-between gap-3 px-3 py-2">
                    <span className="min-w-0">
                      <span className="block">{r.description || tk(r.kind)}</span>
                      <span className="block text-[12px] text-muted">
                        {day(r.entryDate)} · {r.number} · {tk(r.kind)}
                      </span>
                    </span>
                    <span className={cn('shrink-0 tabular-nums', Number(r.net) < 0 && 'text-danger')}>{f.money(r.net)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section>
            <h3 className="mb-2 font-semibold">{t('costLines')}</h3>
            {d.costs.length === 0 ? (
              <p className="text-muted">{t('none')}</p>
            ) : (
              <ul className="divide-y divide-line rounded-lg border border-line">
                {d.costs.map((c, i) => (
                  <li key={i} className="flex items-start justify-between gap-3 px-3 py-2">
                    <span className="min-w-0">
                      <span className="block">{c.material ? `${c.material.code} · ${c.material.name}` : c.name}</span>
                      <span className="block text-[12px] text-muted">
                        {day(c.date)} · {ts(c.source)}
                        {c.refNumber ? ` · ${c.refNumber}` : ''}
                        {c.quantity ? ` · ${f.num(c.quantity, 3)} × ${f.money(c.unitCost)}` : ''}
                      </span>
                      <span className="mt-1 flex flex-wrap gap-1">
                        {c.missing && (
                          <Badge tone="danger" className="h-5 px-1.5">
                            {t('costMissing')}
                          </Badge>
                        )}
                        {c.estimated && (
                          <Badge tone="warning" className="h-5 px-1.5">
                            {t('estimated')}
                          </Badge>
                        )}
                      </span>
                    </span>
                    <span className="shrink-0 tabular-nums">{c.missing ? '—' : f.money(c.cost)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </Dialog>
  );
}

/**
 * Kârlılık (B.4): yalnız report.profit + maliyet izinleri. Asansör / cari / iş emri başına gelir − malzeme maliyeti;
 * en az kârlıdan başlar. "Tahmini" (geçmiş kullanım bugünkü alış fiyatıyla) ve "maliyet eksik" işaretleri; satırdan döküm.
 */
function ProfitPageView() {
  const t = useTranslations('reportPages.profit');
  const tc = useTranslations('common');
  const f = useReportFormat();
  const day = useDay();
  const can = useCan();
  const title = useRowTitle();
  const { get, set, period, from, to, customReady, periodQuery } = useReportParams('/reports/profit', 'last_12_months');
  const view = ((PROFIT_VIEWS as readonly string[]).includes(get('view')) ? get('view') : 'elevator') as ProfitView;
  const [shown, setShown] = useState(STEP);
  const [open, setOpen] = useState<ProfitRow | null>(null);
  const allowed = PROFIT_PERMS.every((p) => can(p));
  const query = periodQuery();
  query.set('view', view);
  const q = useQuery({
    queryKey: ['reports', 'profit', query.toString()],
    queryFn: () => api<ProfitReport>(`/reports/profit?${query}`),
    enabled: allowed && customReady,
    // Dönem değişirken eski satırlar kalır; görünüm (asansör/cari/iş emri) değişince kalmaz: eski görünümün satırına
    // dokunan, yeni liste gelince başka carinin dökümünü açıyordu.
    placeholderData: (prev, prevQuery) => (String(prevQuery?.queryKey[2] ?? '').includes(`view=${view}`) ? keepPreviousData(prev) : undefined),
  });
  if (!allowed) return <NoAccess />;
  const d = q.data;
  const rows = d?.items.slice(0, shown) ?? [];
  const loss = d?.items.filter((r) => Number(r.profit) < 0).length ?? 0;
  const margin = d && Number(d.totals.revenue) ? Math.round((Number(d.totals.profit) / Number(d.totals.revenue)) * 1000) / 10 : null;
  const profitCls = (v: string) => cn('font-semibold tabular-nums', Number(v) < 0 && 'text-danger');

  return (
    <div className="flex flex-col gap-6">
      <div>
        <ReportsBack />
        <PageHeader
          icon={<ChartNoAxesCombined />}
          title={t('title')}
          description={t('description')}
          actions={<ExportButton reportKey="profit" query={() => query} disabled={!d} />}
        />
      </div>
      <p className="flex items-start gap-2 rounded-lg border border-line bg-surface px-3.5 py-2.5 text-sm text-muted">
        <Info className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden />
        {t('laborNote')}
      </p>
      <Card className="flex flex-col gap-4 p-4 sm:p-5">
        <div role="tablist" aria-label={t('viewLabel')} className="flex max-w-full flex-wrap gap-1 self-start rounded-lg bg-canvas p-1">
          {PROFIT_VIEWS.map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={view === v}
              onClick={() => {
                setShown(STEP);
                set({ view: v === 'elevator' ? null : v });
              }}
              className={cn('h-10 rounded-md px-3 text-sm font-medium whitespace-nowrap', view === v ? 'bg-surface shadow-sm' : 'text-muted hover:text-ink')}
            >
              {t(`view.${v}`)}
            </button>
          ))}
        </div>
        <PeriodPicker period={period} from={from} to={to} onChange={set} fallback={d?.period} />
      </Card>
      {d && (
        <SummaryStrip
          items={[
            { label: t('revenue'), value: f.money(d.totals.revenue) },
            { label: t('cost'), value: f.money(d.totals.cost) },
            { label: t('profitMargin', { pct: f.pct(margin) }), value: f.money(d.totals.profit), tone: Number(d.totals.profit) < 0 ? 'danger' : 'success' },
            { label: t('lossRows'), value: loss, tone: loss > 0 ? 'danger' : undefined },
          ]}
        />
      )}
      <Card className="min-w-0">
        <div className="flex flex-wrap justify-between gap-2 border-b border-line px-4 py-3 text-sm text-muted sm:px-5">
          <span>{d ? t('range', { from: day(d.period.from), to: day(d.period.to) }) : '…'}</span>
          {d && <span>{t('count', { count: d.items.length })}</span>}
        </div>
        {!d ? (
          <div className="flex flex-col gap-3 p-4">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : d.items.length === 0 ? (
          <EmptyState icon={<ChartNoAxesCombined />} title={t('empty')} />
        ) : (
          <ResponsiveList
            label={t('title')}
            cards={rows.map((r) => {
              const h = title(r, view);
              return (
                <li key={rowKey(r)}>
                  <button type="button" onClick={() => setOpen(r)} className="flex w-full items-start gap-3 px-4 py-3 text-start active:bg-canvas">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{h.title}</span>
                      {h.sub && <span className="block truncate text-[13px] text-muted">{h.sub}</span>}
                      <span className="mt-0.5 block text-[13px] text-muted tabular-nums">
                        {f.money(r.revenue)} − {f.money(r.cost)}
                      </span>
                      <span className="mt-1 flex flex-wrap gap-1">
                        <Flags r={r} />
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end">
                      <span className={profitCls(r.profit)}>{f.money(r.profit)}</span>
                      <span className="text-[12px] text-muted">{f.pct(r.margin)}</span>
                    </span>
                    <ChevronRight className="mt-1 size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
                  </button>
                </li>
              );
            })}
            table={
              <table className="w-full text-sm">
                <thead className="border-b border-line bg-canvas/60 text-xs">
                  <tr>
                    <th scope="col" className={th}>{t(`col.${view}`)}</th>
                    <th scope="col" className={thEnd}>{t('revenue')}</th>
                    <th scope="col" className={thEnd}>{t('cost')}</th>
                    <th scope="col" className={thEnd}>{t('profit')}</th>
                    <th scope="col" className={thEnd}>{t('margin')}</th>
                    <th scope="col" className={th}>{t('flags')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rows.map((r) => {
                    const h = title(r, view);
                    return (
                      <tr key={rowKey(r)} className="hover:bg-canvas/60">
                        <td className={td}>
                          <button type="button" onClick={() => setOpen(r)} className="text-start font-medium text-brand hover:underline">
                            {h.title}
                          </button>
                          {h.sub && <span className="block text-[12px] text-muted">{h.sub}</span>}
                        </td>
                        <td className={tdEnd}>{f.money(r.revenue)}</td>
                        <td className={tdEnd}>{f.money(r.cost)}</td>
                        <td className={cn(tdEnd, profitCls(r.profit))}>{f.money(r.profit)}</td>
                        <td className={tdEnd}>{f.pct(r.margin)}</td>
                        <td className={td}>
                          <span className="flex flex-wrap gap-1">
                            <Flags r={r} />
                          </span>
                        </td>
                      </tr>
                    );
                  })}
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
        <p className="border-t border-line px-4 py-2.5 text-[12px] text-muted sm:px-5">{t('legend')}</p>
      </Card>
      <DetailDialog row={open} view={view} query={periodQuery()} onClose={() => setOpen(null)} />
    </div>
  );
}

export default function ProfitPage() {
  return (
    <Suspense>
      <ProfitPageView />
    </Suspense>
  );
}
