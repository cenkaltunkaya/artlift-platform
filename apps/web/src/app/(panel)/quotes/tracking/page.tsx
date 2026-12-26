'use client';
import { QUOTE_TRACKING_SORTS, QUOTE_TRACKING_TABS, QUOTE_TYPES, elevatorSummaryParts, type QuoteStatus, type QuoteTrackingSort, type QuoteTrackingTab, type QuoteType } from '@artlift/shared';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Search, Table2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useDeferredValue, useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { DecisionDialog, SimpleDialog } from '@/components/quotes/quote-dialogs';
import { ProspectBadge } from '@/components/quotes/badges';
import { RedLabelBadge } from '@/components/inspections/badges';
import { RedLabelList, useRedLabels } from '@/components/quotes/red-label-list';
import { TrackingStatusPicker, type TrackingAction } from '@/components/quotes/tracking-status';
import { ExportButton } from '@/components/reports/parts';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { LoadError } from '@/components/ui/load-error';
import { FilterBar, MobileTabSelect, type FilterChip } from '@/components/ui/mobile-filters';
import { Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { SortTh } from '@/components/ui/sort-th';
import { api, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';
import type { RedLabel } from '@/lib/inspections';
import { useQuoteFormat, type CustomerStatus, type Money } from '@/lib/quotes';
import { pickParam, useFiltersInUrl, useSearchInUrl } from '@/lib/url-filters';

/** Sunucunun Teklif takip satırı (maliyet/kâr alanı yoktur). */
type TrackingRow = {
  id: string;
  displayNumber: string;
  type: QuoteType;
  status: QuoteStatus;
  title: string;
  customer: { id: string; name: string; status: CustomerStatus };
  building: { id: string; name: string } | null;
  currency: string;
  addVat: boolean;
  totals: { grandTotal: Money; totalWithVat: Money; withholdingTenths: number };
  validityDays: number;
  validUntil: string | null;
  createdAt: string;
  sentAt: string | null;
  daysWaiting: number | null;
  rejectReason: string | null;
  cancelReason: string | null;
  elevators: { count: number; stops: number[]; capacities: number[] };
  redLabel: RedLabel | null;
  version: number;
};
type TrackingPage = { items: TrackingRow[]; nextCursor: string | null; counts: Record<QuoteTrackingTab, number> };

/** SortTh anahtarı ("date" / "-date") ↔ sunucu sıralaması. */
const toSortKey = (s: QuoteTrackingSort) => (s.endsWith('_desc') ? '-' : '') + s.split('_')[0];
const fromSortKey = (k: string): QuoteTrackingSort => `${k.replace(/^-/, '')}_${k.startsWith('-') ? 'desc' : 'asc'}` as QuoteTrackingSort;

/** "Kırmızı etiket" (26.12.2026) teklif durumu değil, asansör listesidir; kendi ucundan gelir. */
const TABS = [...QUOTE_TRACKING_TABS, 'red'] as const;
type Tab = (typeof TABS)[number];

function Tracking() {
  const t = useTranslations('quotes.tracking');
  const tt = useTranslations('quotes.type');
  const tc = useTranslations('common');
  const tl = useTranslations('quotes.list');
  const tdt = useTranslations('quotes.detail');
  const f = useQuoteFormat();
  const d = useDate();
  const router = useRouter();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const params = useSearchParams();
  const [tab, setTab] = useState<Tab>(() => pickParam(params, 'tab', TABS) || 'pending');
  const [type, setType] = useState<QuoteType | ''>(() => pickParam(params, 'type', QUOTE_TYPES));
  const [sort, setSort] = useState<QuoteTrackingSort>(() => pickParam(params, 'sort', QUOTE_TRACKING_SORTS) || 'date_desc');
  const [q, setQ] = useSearchInUrl();
  const query = useDeferredValue(q.trim());
  const isRed = tab === 'red';
  const red = useRedLabels();
  // Pencereler: satırdaki seçimden sonra onay / karar / iptal.
  const [decide, setDecide] = useState<{ row: TrackingRow; decision: 'APPROVED' | 'REJECTED' } | null>(null);
  const [cancelRow, setCancelRow] = useState<TrackingRow | null>(null);

  const filters = () => {
    const p = new URLSearchParams();
    if (tab !== 'pending') p.set('tab', tab);
    if (type) p.set('type', type);
    if (sort !== 'date_desc') p.set('sort', sort);
    if (query) p.set('q', query);
    return p;
  };
  useFiltersInUrl(filters());
  const exportQuery = () => {
    const p = filters();
    p.set('tab', tab);
    return p;
  };
  const list = useInfiniteQuery({
    queryKey: ['quotes', 'tracking', tab, type, sort, query],
    queryFn: ({ pageParam }) => {
      const p = exportQuery();
      p.set('limit', '50');
      if (pageParam) p.set('cursor', pageParam);
      return api<TrackingPage>(`/quotes/tracking?${p}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: !isRed,
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  // Kırmızı etiket sekmesindeyken de diğer sekmelerin sayısı görünsün.
  const firstCounts = useQuery({ queryKey: ['quotes', 'tracking', 'counts'], queryFn: () => api<TrackingPage>('/quotes/tracking?limit=1'), enabled: isRed });
  const counts = isRed ? firstCounts.data?.counts : list.data?.pages[0]?.counts;
  const refresh = () => qc.invalidateQueries({ queryKey: ['quotes'] });

  const pick = (row: TrackingRow, a: TrackingAction) => {
    if (a === 'send') return router.push(`/quotes/${row.id}`);
    if (a === 'approve' || a === 'reject') return setDecide({ row, decision: a === 'approve' ? 'APPROVED' : 'REJECTED' });
    if (a === 'cancel') return setCancelRow(row);
    confirm({
      title: t('markSentTitle'),
      description: (
        <span className="flex flex-col gap-2">
          <span>{t('markSentText', { number: row.displayNumber, customer: row.customer.name })}</span>
          <strong className="font-medium">{t('markSentNoMessage')}</strong>
          <span>{t('markSentValidity', { days: row.validityDays })}</span>
        </span>
      ),
      confirmLabel: t('markSentConfirm'),
      run: async () => {
        try {
          await post(`/quotes/${row.id}/mark-sent`, {});
          toast.success(t('markedSent', { number: row.displayNumber }));
          void refresh();
        } catch (e) {
          toast.error(errorText(e));
        }
      },
    });
  };

  const elevatorText = (r: TrackingRow) => {
    const e = elevatorSummaryParts(r.elevators);
    if (!e.count) return '—';
    return [t('elevatorCount', { count: e.count }), e.stops && t('stopsShort', { stops: e.stops }), e.capacity && t('capacityShort', { kg: e.capacity })].filter(Boolean).join(' · ');
  };
  const reasonOf = (r: TrackingRow) => (r.status === 'REJECTED' ? r.rejectReason : r.status === 'CANCELLED' ? r.cancelReason : null);
  const dateMeta = (r: TrackingRow) => (r.sentAt && r.daysWaiting !== null ? t('sentWaiting', { date: d.date(r.sentAt), days: r.daysWaiting }) : null);

  const tabs = TABS.map((k) => ({ key: k, label: t(`tab.${k}`), count: k === 'red' ? (red.data?.items.length ?? null) : counts ? counts[k] : null }));
  // Kırmızı etiket sekmesinde arama yalnız o listede süzer.
  const searching = !!query && !isRed;

  return (
    <div>
      {dialog}
      {decide && (
        <DecisionDialog
          key={`${decide.row.id}-${decide.decision}`}
          quote={decide.row}
          preset={decide.decision}
          open
          onOpenChange={(o) => !o && setDecide(null)}
          onDone={(n) => {
            toast.success(n.status !== 'REJECTED' ? tdt('approvedToast') : tdt('rejectedToast'));
            void refresh();
          }}
        />
      )}
      {cancelRow && (
        <SimpleDialog
          key={cancelRow.id}
          open
          onOpenChange={(o) => !o && setCancelRow(null)}
          title={t('cancelTitle', { number: cancelRow.displayNumber })}
          description={tdt('cancelText')}
          label={tdt('cancelReason')}
          kind="reason"
          danger
          confirmLabel={tdt('cancelConfirm')}
          onSubmit={async (v) => {
            await post(`/quotes/${cancelRow.id}/cancel`, { reason: v });
            toast.success(tdt('cancelledToast'));
            void refresh();
          }}
        />
      )}
      <PageHeader icon={<Table2 />} title={t('title')} description={t('description')} actions={!isRed && <ExportButton reportKey="quote-tracking" query={exportQuery} />} />
      <Card>
        <FilterBar
          desktop={
            <div className="flex flex-col gap-3 border-b border-line p-3">
              <div role="tablist" aria-label={t('tabs')} className={cn('-mx-1 flex gap-1 overflow-x-auto px-1', searching && 'opacity-50')}>
                {tabs.map((x) => (
                  <button
                    key={x.key}
                    role="tab"
                    aria-selected={!searching && tab === x.key}
                    onClick={() => setTab(x.key)}
                    className={cn('inline-flex h-9 shrink-0 items-center gap-2 rounded-md px-3 text-sm font-medium whitespace-nowrap', !searching && tab === x.key ? 'bg-brand-soft text-brand-strong' : 'text-muted hover:bg-canvas hover:text-ink')}
                  >
                    {x.label}
                    {x.count != null && <span className="rounded-full bg-canvas px-1.5 text-xs tabular-nums">{x.count}</span>}
                  </button>
                ))}
              </div>
              <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                {!isRed && (
                  <Select aria-label={tl('type')} value={type} onChange={(e) => setType(e.target.value as QuoteType | '')} className="sm:w-auto sm:min-w-36">
                    <option value="">{tl('allTypes')}</option>
                    {QUOTE_TYPES.map((k) => (
                      <option key={k} value={k}>
                        {tt(k)}
                      </option>
                    ))}
                  </Select>
                )}
                <div className="relative sm:ms-auto sm:w-80">
                  <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
                  <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search')} aria-label={t('search')} className="ps-9" type="search" />
                </div>
              </div>
              <p className="text-note text-muted">{searching ? t('searchAll') : t(`hint.${tab}`)}</p>
            </div>
          }
          leading={<MobileTabSelect className={isRed ? 'max-w-[60%]!' : undefined} label={t('tabs')} value={tab} onChange={setTab} tabs={tabs} />}
          search={{ value: q, onChange: setQ, placeholder: t('search') }}
          chips={isRed ? [] : [
            ...(type ? [{ key: 'type', label: `${tl('type')}: ${tt(type)}`, onRemove: () => setType('') }] : []),
            ...(sort !== 'date_desc' ? [{ key: 'sort', label: `${t('sort')}: ${t(`sortBy.${sort}`)}`, onRemove: () => setSort('date_desc') }] : []),
          ] satisfies FilterChip[]}
          onClear={() => {
            setType('');
            setSort('date_desc');
          }}
          below={<p className="text-note text-muted">{searching ? t('searchAll') : t(`hint.${tab}`)}</p>}
        >
          {!isRed && (
            <>
          <Field label={tl('type')}>
            {(id) => (
              <Select id={id} value={type} onChange={(e) => setType(e.target.value as QuoteType | '')} className="h-11">
                <option value="">{tl('allTypes')}</option>
                {QUOTE_TYPES.map((k) => (
                  <option key={k} value={k}>
                    {tt(k)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('sort')}>
            {(id) => (
              <Select id={id} value={sort} onChange={(e) => setSort(e.target.value as QuoteTrackingSort)} className="h-11">
                {QUOTE_TRACKING_SORTS.map((k) => (
                  <option key={k} value={k}>
                    {t(`sortBy.${k}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
            </>
          )}
        </FilterBar>
        {!isRed && list.isError && list.data && <LoadError compact error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />}
        {isRed ? (
          <RedLabelList list={red} query={query} />
        ) : list.isLoading ? (
          <div className="flex flex-col gap-3 p-4">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : list.isError && !list.data ? (
          <LoadError error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState icon={<Table2 className="size-8" />} title={searching || type ? tl('emptySearch') : t(`empty.${tab}`)} />
        ) : (
          <>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full text-sm" aria-label={t('title')}>
                <thead>
                  <tr className="border-b border-line text-xs text-muted">
                    <th scope="col" className="px-4 py-2.5 text-start font-medium">{t('col.customer')}</th>
                    <SortTh k="date" sort={toSortKey(sort)} onSort={(k) => setSort(fromSortKey(k))} firstDesc>
                      {t('col.date')}
                    </SortTh>
                    <th scope="col" className="px-3 py-2.5 text-start font-medium">{t('col.type')}</th>
                    <th scope="col" className="px-3 py-2.5 text-end font-medium">{t('col.elevators')}</th>
                    <th scope="col" className="px-3 py-2.5 text-end font-medium">{t('col.stops')}</th>
                    <th scope="col" className="px-3 py-2.5 text-end font-medium">{t('col.capacity')}</th>
                    <th scope="col" className="px-3 py-2.5 text-start font-medium">{t('col.number')}</th>
                    <SortTh k="total" sort={toSortKey(sort)} onSort={(k) => setSort(fromSortKey(k))} end firstDesc>
                      {t('col.total')}
                    </SortTh>
                    <th scope="col" className="px-4 py-2.5 text-start font-medium">{t('col.status')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rows.map((r) => {
                    const e = elevatorSummaryParts(r.elevators);
                    const reason = reasonOf(r);
                    return (
                      <tr key={r.id} className="relative hover:bg-canvas/60" data-testid="tracking-row">
                        <td className="px-4 py-3">
                          <Link href={`/quotes/${r.id}`} className="font-medium after:absolute after:inset-0 focus-visible:underline focus-visible:outline-none">
                            {r.customer.name}
                          </Link>
                          <ProspectBadge status={r.customer.status} className="ms-2" />
                          {r.redLabel && (
                            <span className="mt-1 block">
                              <RedLabelBadge redLabel={r.redLabel} />
                            </span>
                          )}
                          <span className="block text-note text-muted">{[r.building?.name, r.title].filter(Boolean).join(' · ') || '—'}</span>
                          {reason && <span className="block text-note text-danger">{t('reason', { reason })}</span>}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-muted">
                          {d.date(r.createdAt)}
                          {dateMeta(r) && <span className={cn('block text-xs', (r.daysWaiting ?? 0) >= 7 && 'font-medium text-warning')}>{dateMeta(r)}</span>}
                        </td>
                        <td className="px-3 py-3 text-muted">{tt(r.type)}</td>
                        <td className="px-3 py-3 text-end tabular-nums">{e.count ?? '—'}</td>
                        <td className="px-3 py-3 text-end tabular-nums">{e.stops ?? '—'}</td>
                        <td className="px-3 py-3 text-end whitespace-nowrap tabular-nums">{e.capacity ? t('kg', { kg: e.capacity }) : '—'}</td>
                        <td className="px-3 py-3 font-mono text-note whitespace-nowrap">{r.displayNumber}</td>
                        <td className="px-4 py-3 text-end font-medium whitespace-nowrap tabular-nums">{f.money(r.totals.grandTotal, r.currency)}</td>
                        <td className="px-4 py-2">
                          <TrackingStatusPicker status={r.status} number={r.displayNumber} onPick={(a) => pick(r, a)} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <ul className="divide-y divide-line lg:hidden" aria-label={t('title')}>
              {rows.map((r) => {
                const reason = reasonOf(r);
                return (
                  <li key={r.id} className="flex flex-col gap-2 px-4 py-3" data-testid="tracking-card">
                    <Link href={`/quotes/${r.id}`} className="flex min-w-0 items-start gap-3 active:opacity-70">
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate font-medium">{r.customer.name}</span>
                          <ProspectBadge status={r.customer.status} />
                        </span>
                        <span className="block text-note text-muted">
                          <span className="font-mono">{r.displayNumber}</span> · {tt(r.type)} · {d.date(r.createdAt)}
                        </span>
                        <span className="block text-note text-muted">{elevatorText(r)}</span>
                        {r.redLabel && (
                          <span className="mt-1 block">
                            <RedLabelBadge redLabel={r.redLabel} />
                          </span>
                        )}
                        {dateMeta(r) && <span className="block text-note text-muted">{dateMeta(r)}</span>}
                        {reason && <span className="block text-note text-danger">{t('reason', { reason })}</span>}
                      </span>
                      <span className="shrink-0 text-end font-medium tabular-nums">{f.money(r.totals.grandTotal, r.currency)}</span>
                    </Link>
                    <TrackingStatusPicker wide status={r.status} number={r.displayNumber} onPick={(a) => pick(r, a)} />
                  </li>
                );
              })}
            </ul>
            {list.hasNextPage && (
              <div className="border-t border-line p-3 text-center">
                <Button variant="ghost" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
                  {tc('loadMore')}
                </Button>
              </div>
            )}
          </>
        )}
      </Card>
    </div>
  );
}

export default function QuoteTrackingPage() {
  return (
    <Suspense>
      <Tracking />
    </Suspense>
  );
}
