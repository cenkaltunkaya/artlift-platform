'use client';
import { SavedViews } from '@/components/saved-views';
import { QUOTE_STATUSES, QUOTE_TYPES, type QuoteStatus, type QuoteType } from '@artlift/shared';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardCheck, Copy, FileDown, FileText, Pencil, Plus, Search, Share2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { useRecordMenu } from '@/components/ui/record-menu';
import { post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useDeferredValue, useState } from 'react';
import { ProspectBadge, QuoteStatusBadge } from '@/components/quotes/badges';
import { Button, LinkButton } from '@/components/ui/button';
import { ClearSearch } from '@/components/ui/clear-search';
import { Field, Input, Select } from '@/components/ui/field';
import { FilterBar, MobileTabSelect, type FilterChip } from '@/components/ui/mobile-filters';
import { Badge, Card, EmptyState, PageHeader, Skeleton, ActionsTh } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useDate } from '@/lib/format';
import { useDay, useQuoteFormat, type QuoteListItem, type QuoteStats } from '@/lib/quotes';
import { pickParam, useFiltersInUrl } from '@/lib/url-filters';
import { useCan } from '@/lib/session';
import type { Page } from '@/lib/types';
import { ExportButton } from '@/components/reports/parts';
import { LoadError } from '@/components/ui/load-error';

const VIEWS = ['all', 'awaiting', 'expiring', 'work_order_pending', 'approved_work', 'not_started', 'archive'] as const;
type View = (typeof VIEWS)[number];

function CancelledHint({ onShow }: { onShow: () => void }) {
  const t = useTranslations('quotes.list');
  return (
    <p className="text-[0.8125rem] text-muted">
      {t('archiveHidden')}{' '}
      <button type="button" className="font-medium text-brand hover:underline" onClick={onShow}>
        {t('showArchive')}
      </button>
    </p>
  );
}

function QuotesList() {
  const t = useTranslations('quotes.list');
  const tt = useTranslations('quotes.type');
  const ts = useTranslations('quotes.status');
  const tc = useTranslations('common');
  const tn = useTranslations('quotes.nextStep');
  const can = useCan();
  const f = useQuoteFormat();
  const d = useDate();
  const day = useDay();
  const params = useSearchParams();
  // 19.12.2026: süzgeçler adreste tutulur (kayda girip geri dönünce kaybolmaz).
  const [view, setViewState] = useState<View>(() => pickParam(params, 'view', VIEWS) || 'all');
  const [type, setType] = useState<QuoteType | ''>(() => pickParam(params, 'type', QUOTE_TYPES));
  const [status, setStatus] = useState<QuoteStatus | ''>(() => pickParam(params, 'status', QUOTE_STATUSES));
  const [q, setQ] = useState(params.get('q') ?? '');
  const query = useDeferredValue(q.trim());
  const withCost = can('quote.view_cost');
  const tdt = useTranslations('quotes.detail');
  const tm = useTranslations('recordMenu');
  const router = useRouter();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  // Basılı tutma menüsü (Cenk 22.12): teklif sayfasındaki düğmelerle aynı kurallar; pencere isteyen işlemler teklif
  // sayfasını o pencere açık olarak açar.
  const menu = useRecordMenu<QuoteListItem>((r) => ({
    title: `${r.displayNumber} · ${r.customer.name}`,
    subtitle: [tt(r.type), ts(r.status), r.title].filter(Boolean).join(' · '),
    icon: <FileText />,
    actions: [
      r.status === 'DRAFT' && can('quote.create') && { key: 'edit', label: tm('editAndSend'), icon: <Pencil />, href: `/quotes/${r.id}` },
      r.status === 'SENT' && { key: 'share', label: tdt('share'), icon: <Share2 />, href: `/quotes/${r.id}?open=share` },
      (r.status === 'SENT' || r.status === 'EXPIRED') && can('quote.record_decision') && { key: 'decision', label: tdt('recordDecision'), icon: <ClipboardCheck />, href: `/quotes/${r.id}?open=decision` },
      { key: 'pdf', label: r.status === 'DRAFT' ? tdt('pdfPreview') : tdt('pdf'), icon: <FileDown />, href: `/api/v1/quotes/${r.id}/pdf`, newTab: true },
      can('quote.create') && {
        key: 'copy',
        label: tdt('copy'),
        icon: <Copy />,
        onSelect: () =>
          confirm({
            title: tdt('copyTitle'),
            description: tdt('copyText', { number: r.displayNumber }),
            confirmLabel: tdt('copyConfirm'),
            run: async () => {
              try {
                const c = await post<{ id: string; displayNumber: string }>(`/quotes/${r.id}/copy`);
                void qc.invalidateQueries({ queryKey: ['quotes'] });
                toast.success(tdt('copied', { number: c.displayNumber }));
                router.push(`/quotes/${c.id}`);
              } catch (e) {
                toast.error(errorText(e));
              }
            },
          }),
      },
    ],
  }));

  const stats = useQuery({ queryKey: ['quotes', 'stats'], queryFn: () => api<QuoteStats>('/quotes/stats') });
  const urlFilters = new URLSearchParams();
  if (view !== 'all') urlFilters.set('view', view);
  if (type) urlFilters.set('type', type);
  if (status && view === 'all') urlFilters.set('status', status);
  if (query) urlFilters.set('q', query);
  useFiltersInUrl(urlFilters);
  const list = useInfiniteQuery({
    queryKey: ['quotes', view, type, status, query],
    queryFn: ({ pageParam }) => {
      const p = exportQuery();
      if (pageParam) p.set('cursor', pageParam);
      return api<Page<QuoteListItem>>(`/quotes?${p}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  /** Ekrandaki süzgeçler: Excel'e aynen gider (sayfalama alanlarını sunucu yok sayar). */
  const exportQuery = () => {
    const p = new URLSearchParams({ limit: '50' });
    if (view !== 'all') p.set('view', view);
    if (view === 'expiring') p.set('days', '7');
    if (type) p.set('type', type);
    if (status && view === 'all') p.set('status', status);
    if (status === 'SUPERSEDED') p.set('superseded', 'true');
    // Varsayılan görünümde arşivdekiler (iptal, red, 30 günü geçmiş süresi dolmuş) gizli; Arşiv sekmesinde ya da durum seçilince görünür.
    if (view === 'all' && !status) p.set('hideArchived', 'true');
    if (query) p.set('q', query);
    return p;
  };
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const s = stats.data;
  const tiles = [
    { key: 'awaiting', tone: 'warning' as const, value: s?.byStatus.SENT ?? 0, view: 'awaiting' as View },
    { key: 'draft', tone: 'neutral' as const, value: s?.byStatus.DRAFT ?? 0, view: 'all' as View, status: 'DRAFT' as QuoteStatus },
    { key: 'approved', tone: 'success' as const, value: s?.approved ?? 0, view: 'all' as View, status: 'APPROVED' as QuoteStatus },
    { key: 'acceptance', tone: 'brand' as const, value: s?.acceptanceRate === null || s?.acceptanceRate === undefined ? '—' : f.percent(s.acceptanceRate) },
  ];
  const setView = (v: View) => setViewState(v);

  const meta = (r: QuoteListItem) => {
    if (view === 'awaiting' && r.daysWaiting !== null) return t('daysWaiting', { days: r.daysWaiting });
    if (r.status === 'SENT' && r.daysLeft !== null) return r.daysLeft < 0 ? t('expired') : t('daysLeft', { days: r.daysLeft });
    if (r.decidedAt) return d.date(r.decidedAt);
    return d.date(r.createdAt);
  };

  return (
    <div>
      {menu.element}
      {dialog}
      <PageHeader
        icon={<FileText />}
        title={t('title')}
        description={t('description')}
        stats={tiles.map((x) => ({
          key: x.key,
          label: t(`stat.${x.key}`),
          value: stats.isLoading ? '–' : x.value,
          tone: x.tone,
          active: x.view ? view === x.view && status === (x.status ?? '') : undefined,
          onClick: x.view
            ? () => {
                const on = view === x.view && status === (x.status ?? '');
                setView(on ? 'all' : x.view!);
                setStatus(on ? '' : (x.status ?? ''));
              }
            : undefined,
        }))}
        actions={
          <>
            <ExportButton reportKey="quotes" query={exportQuery} />
            {can('quote.create') && (
            <LinkButton href="/quotes/new">
              <Plus className="size-4" aria-hidden />
              {t('new')}
            </LinkButton>
          )}
          </>
        }
      />
      {/* Denetim 24.12.2026 (urun-33): kayıtlı görünümler */}
      <SavedViews path="/quotes" />
      <Card>
        <FilterBar
          desktop={
            <div className="flex flex-col gap-3 border-b border-line p-3">
              <div role="tablist" aria-label={t('views')} className="-mx-1 flex gap-1 overflow-x-auto px-1">
                {VIEWS.map((v) => (
                  <button
                    key={v}
                    role="tab"
                    aria-selected={view === v}
                    onClick={() => setView(v)}
                    className={cn('h-9 shrink-0 rounded-md px-3 text-sm font-medium whitespace-nowrap', view === v ? 'bg-brand-soft text-brand-strong' : 'text-muted hover:bg-canvas hover:text-ink')}
                  >
                    {t(`view.${v}`)}
                  </button>
                ))}
              </div>
              <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                <Select aria-label={t('type')} value={type} onChange={(e) => setType(e.target.value as QuoteType | '')} className="sm:w-auto sm:min-w-36">
                  <option value="">{t('allTypes')}</option>
                  {QUOTE_TYPES.map((k) => (
                    <option key={k} value={k}>
                      {tt(k)}
                    </option>
                  ))}
                </Select>
                {view === 'all' && (
                  <Select aria-label={t('status')} value={status} onChange={(e) => setStatus(e.target.value as QuoteStatus | '')} className="sm:w-auto sm:min-w-36">
                    <option value="">{t('allStatuses')}</option>
                    {QUOTE_STATUSES.map((k) => (
                      <option key={k} value={k}>
                        {ts(k)}
                      </option>
                    ))}
                  </Select>
                )}
                <div className="relative sm:ms-auto sm:w-80">
                  <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
                  <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search')} aria-label={t('search')} className="ps-9" type="search" />
                </div>
              </div>
              {view !== 'all' && <p className="text-[0.8125rem] text-muted">{t(`viewHint.${view}`)}</p>}
              {view === 'all' && !status && <CancelledHint onShow={() => setView('archive')} />}
            </div>
          }
          leading={<MobileTabSelect label={t('views')} value={view} onChange={setView} tabs={VIEWS.map((v) => ({ key: v, label: t(`view.${v}`) }))} />}
          search={{ value: q, onChange: setQ, placeholder: t('search') }}
          chips={[
            ...(type ? [{ key: 'type', label: `${t('type')}: ${tt(type)}`, onRemove: () => setType('') }] : []),
            ...(status && view === 'all' ? [{ key: 'status', label: `${t('status')}: ${ts(status)}`, onRemove: () => setStatus('') }] : []),
          ] satisfies FilterChip[]}
          onClear={() => {
            setType('');
            setStatus('');
          }}
          below={view !== 'all' ? <p className="text-[0.8125rem] text-muted">{t(`viewHint.${view}`)}</p> : !status && <CancelledHint onShow={() => setView('archive')} />}
        >
          <Field label={t('type')}>
            {(id) => (
              <Select id={id} value={type} onChange={(e) => setType(e.target.value as QuoteType | '')} className="h-11">
                <option value="">{t('allTypes')}</option>
                {QUOTE_TYPES.map((k) => (
                  <option key={k} value={k}>
                    {tt(k)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {view === 'all' && (
            <Field label={t('status')}>
              {(id) => (
                <Select id={id} value={status} onChange={(e) => setStatus(e.target.value as QuoteStatus | '')} className="h-11">
                  <option value="">{t('allStatuses')}</option>
                  {QUOTE_STATUSES.map((k) => (
                    <option key={k} value={k}>
                      {ts(k)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}
        </FilterBar>
        {list.isError && list.data && <LoadError compact error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />}
        {list.isLoading ? (
          <div className="flex flex-col gap-3 p-4">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : list.isError && !list.data ? (
          <LoadError error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<FileText className="size-8" />}
            title={query || type || status ? t('emptySearch') : t(`empty.${view}`)}
            action={
              (query || type || status) && (
                <ClearSearch
                  onClear={() => {
                    setQ('');
                    setType('');
                    setStatus('');
                  }}
                />
              )
            }
          />
        ) : (
          <>
            {/* Tablet (denetim 24.12.2026, ekran-tablet-05): dikeyde kart satırları; yatayda tablo, az önemli sütunlar (tip, kâr) 1280 altında gizli. */}
            <table className="hidden w-full text-sm lg:table">
              <thead>
                <tr className="border-b border-line text-xs text-muted">
                  <th className="px-4 py-2.5 text-start font-medium">{t('col.number')}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{t('col.customer')}</th>
                  <th className="px-4 py-2.5 text-start font-medium max-xl:hidden">{t('col.type')}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{t('col.status')}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{view === 'awaiting' ? t('col.waiting') : t('col.date')}</th>
                  <th className="px-4 py-2.5 text-end font-medium">{t('col.total')}</th>
                  {withCost && <th className="px-4 py-2.5 text-end font-medium max-xl:hidden">{t('col.profit')}</th>}
                  <ActionsTh className="w-8" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((r) => (
                  <tr key={r.id} {...menu.bind(r)} className="relative hover:bg-canvas/60">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <Link href={`/quotes/${r.id}`} className="font-mono text-[0.8125rem] font-medium after:absolute after:inset-0">
                        {r.displayNumber}
                      </Link>
                      <span className="block text-[0.8125rem] text-muted xl:hidden">{tt(r.type)}</span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-medium">{r.customer.name}</span>
                      <ProspectBadge status={r.customer.status} className="ms-2" />
                      <span className="block text-[0.8125rem] text-muted">{[r.building?.name, r.title].filter(Boolean).join(' · ') || '—'}</span>
                    </td>
                    <td className="px-4 py-3 text-muted max-xl:hidden">{tt(r.type)}</td>
                    <td className="px-4 py-3">
                      <QuoteStatusBadge status={r.status} />
                      {r.status === 'APPROVED' && r.orderedAt && <Badge className="ms-1.5">{tn('orderedBadge')}</Badge>}
                    </td>
                    <td className={cn('px-4 py-3 whitespace-nowrap text-muted', view === 'awaiting' && (r.daysWaiting ?? 0) >= 7 && 'font-medium text-warning')}>
                      {meta(r)}
                      {view === 'expiring' && r.validUntil && <span className="block text-xs">{day(r.validUntil)}</span>}
                    </td>
                    <td className="px-4 py-3 text-end font-medium whitespace-nowrap tabular-nums">{f.money(r.grandTotal, r.currency)}</td>
                    {withCost && <td className="px-4 py-3 text-end whitespace-nowrap tabular-nums text-muted max-xl:hidden">{r.profit ? f.money(r.profit, r.currency) : '—'}</td>}
                    <td className="pe-2 text-muted">{menu.button(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="divide-y divide-line lg:hidden">
              {rows.map((r) => (
                <li key={r.id} {...menu.bind(r)} className="flex items-center pe-2 active:bg-canvas">
                  <Link href={`/quotes/${r.id}`} className="flex min-w-0 flex-1 items-center gap-3 py-3 ps-4 pe-1">
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate font-medium">{r.customer.name}</span>
                        <ProspectBadge status={r.customer.status} />
                      </span>
                      <span className="block truncate text-[0.8125rem] text-muted">
                        <span className="font-mono">{r.displayNumber}</span> · {tt(r.type)}
                        {r.title ? ` · ${r.title}` : ''}
                      </span>
                      <span className="mt-1 flex flex-wrap items-center gap-2 text-[0.8125rem] text-muted">
                        <QuoteStatusBadge status={r.status} />
                        {r.status === 'APPROVED' && r.orderedAt && <Badge>{tn('orderedBadge')}</Badge>}
                        <span className={cn(view === 'awaiting' && (r.daysWaiting ?? 0) >= 7 && 'font-medium text-warning')}>{meta(r)}</span>
                      </span>
                    </span>
                    <span className="shrink-0 text-end font-medium tabular-nums">{f.money(r.grandTotal, r.currency)}</span>
                  </Link>
                  {menu.button(r)}
                </li>
              ))}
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

export default function QuotesPage() {
  return (
    <Suspense>
      <QuotesList />
    </Suspense>
  );
}
