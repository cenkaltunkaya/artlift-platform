'use client';
import { SavedViews } from '@/components/saved-views';
import { QUOTE_SORTS, QUOTE_STATUSES, QUOTE_TYPES, elevatorSummaryParts, type QuoteSort, type QuoteStatus, type QuoteType } from '@artlift/shared';
import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardCheck, Copy, FileText, Pencil, Plus, Share2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { useStar } from '@/components/important';
import { usePdfMenu } from '@/components/pdf-actions';
import { useRecordMenu } from '@/components/ui/record-menu';
import { post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useDeferredValue, useState } from 'react';
import { QuoteFilterGrid, RedLabelButton } from '@/components/quotes/filter-grid';
import { useTabletScreen } from '@/components/ui/accordion';
import { ProspectBadge } from '@/components/quotes/badges';
import { DecisionDialog, SimpleDialog } from '@/components/quotes/quote-dialogs';
import { RedLabelList, useRedLabels } from '@/components/quotes/red-label-list';
import { TrackingStatusPicker, type TrackingAction } from '@/components/quotes/tracking-status';
import { RedLabelBadge } from '@/components/inspections/badges';
import { SortTh } from '@/components/ui/sort-th';
import { Button, LinkButton } from '@/components/ui/button';
import { ClearSearch } from '@/components/ui/clear-search';
import { FilterBar, MobileTabSelect } from '@/components/ui/mobile-filters';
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

const VIEWS = ['all', 'awaiting', 'approved', 'archive', 'expiring', 'work_order_pending', 'approved_work', 'not_started', 'red'] as const;
/** Seyrek kullanılanlar "Diğer süzgeçler" listesinde durur; sık kullanılan dördü üst bantta tek dokunuştur. */
const MORE_VIEWS = ['expiring', 'work_order_pending', 'approved_work', 'not_started'] as const;
const MORE_STATUSES = ['EXPIRED', 'REJECTED', 'CANCELLED', 'CONVERTED', 'SUPERSEDED'] as const;
type View = (typeof VIEWS)[number];

/** SortTh anahtarı ("date" / "-date") ↔ sunucu sıralaması. */
const toSortKey = (s: QuoteSort) => (s.endsWith('_desc') ? '-' : '') + s.split('_')[0];
const fromSortKey = (k: string): QuoteSort => `${k.replace(/^-/, '')}_${k.startsWith('-') ? 'desc' : 'asc'}` as QuoteSort;

/**
 * Teklif takip (Cenk 26.12.2026: "Teklifler ile Teklif takip aynı şey, tek olsun"): bütün tekliflerin tek listesi. Üstte
 * tür ve durum düğmeleri, satırda durum seçici; "Kırmızı etiket" teklif değil asansör listesidir ve kendi ucundan gelir.
 */

function QuotesList() {
  const t = useTranslations('quotes.list');
  const tr = useTranslations('quotes.tracking');
  const tt = useTranslations('quotes.type');
  const ts = useTranslations('quotes.status');
  const tc = useTranslations('common');
  const tn = useTranslations('quotes.nextStep');
  const tablet = useTabletScreen();
  const can = useCan();
  const f = useQuoteFormat();
  const d = useDate();
  const day = useDay();
  const params = useSearchParams();
  // 19.12.2026: süzgeçler adreste tutulur (kayda girip geri dönünce kaybolmaz).
  const [view, setView] = useState<View>(() => pickParam(params, 'view', VIEWS) || 'all');
  const [type, setType] = useState<QuoteType | ''>(() => pickParam(params, 'type', QUOTE_TYPES));
  const [status, setStatus] = useState<QuoteStatus | ''>(() => pickParam(params, 'status', QUOTE_STATUSES));
  const [sort, setSort] = useState<QuoteSort | ''>(() => pickParam(params, 'sort', QUOTE_SORTS));
  const [q, setQ] = useState(params.get('q') ?? '');
  const query = useDeferredValue(q.trim());
  const isRed = view === 'red';
  const red = useRedLabels();
  // Satırdaki durum seçiminden sonra açılan karar ve iptal pencereleri.
  const [decide, setDecide] = useState<{ row: QuoteListItem; decision: 'APPROVED' | 'REJECTED' } | null>(null);
  const [cancelRow, setCancelRow] = useState<QuoteListItem | null>(null);
  const withCost = can('quote.view_cost');
  const tdt = useTranslations('quotes.detail');
  const tm = useTranslations('recordMenu');
  const router = useRouter();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  // Basılı tutma menüsü (Cenk 22.12): teklif sayfasındaki düğmelerle aynı kurallar; pencere isteyen işlemler teklif
  // sayfasını o pencere açık olarak açar.
  const star = useStar();
  const pdf = usePdfMenu();
  const menu = useRecordMenu<QuoteListItem>((r) => ({
    title: `${r.displayNumber} · ${r.customer.name}`,
    subtitle: [tt(r.type), ts(r.status), r.title].filter(Boolean).join(' · '),
    icon: <FileText />,
    actions: [
      star.action('quote', r.id, r.status),
      r.status === 'DRAFT' && can('quote.create') && { key: 'edit', label: tm('editAndSend'), icon: <Pencil />, href: `/quotes/${r.id}` },
      r.status === 'SENT' && { key: 'share', label: tdt('share'), icon: <Share2 />, href: `/quotes/${r.id}?open=share` },
      (r.status === 'SENT' || r.status === 'EXPIRED') && can('quote.record_decision') && { key: 'decision', label: tdt('recordDecision'), icon: <ClipboardCheck />, href: `/quotes/${r.id}?open=decision` },
      ...pdf.actions({ url: `/api/v1/quotes/${r.id}/pdf`, filename: `${r.displayNumber}.pdf`, title: r.status === 'DRAFT' ? tdt('pdfPreview') : tdt('pdf') }),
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

  const stats = useQuery({
    // Sayılar seçili türe uyar: banttaki sayı, dokununca açılan listeyle aynıdır.
    queryKey: ['quotes', 'stats', type],
    queryFn: () => api<QuoteStats>(`/quotes/stats${type ? `?type=${type}` : ''}`),
    placeholderData: keepPreviousData,
  });
  const urlFilters = new URLSearchParams();
  if (view !== 'all') urlFilters.set('view', view);
  if (type) urlFilters.set('type', type);
  if (status && view === 'all') urlFilters.set('status', status);
  if (sort) urlFilters.set('sort', sort);
  if (query) urlFilters.set('q', query);
  useFiltersInUrl(urlFilters);
  const list = useInfiniteQuery({
    queryKey: ['quotes', view, type, status, sort, query],
    queryFn: ({ pageParam }) => {
      const p = exportQuery();
      if (pageParam) p.set('cursor', pageParam);
      return api<Page<QuoteListItem>>(`/quotes?${p}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: !isRed,
  });
  /** Ekrandaki süzgeçler: Excel'e aynen gider (sayfalama alanlarını sunucu yok sayar). */
  const exportQuery = () => {
    const p = new URLSearchParams({ limit: '50' });
    if (view !== 'all') p.set('view', view);
    if (view === 'expiring') p.set('days', '7');
    if (type) p.set('type', type);
    if (status && view === 'all') p.set('status', status);
    if (status === 'SUPERSEDED') p.set('superseded', 'true');
    // Varsayılan görünümde arşivdekiler (iptal, red, 30 günü geçmiş süresi dolmuş) gizli; durum seçilince ve aramada görünür.
    if (view === 'all' && !status && !query) p.set('hideArchived', 'true');
    if (sort) p.set('sort', sort);
    if (query) p.set('q', query);
    return p;
  };
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const s = stats.data;
  const tiles = [
    { key: 'draft', tone: 'neutral' as const, value: s?.byStatus.DRAFT ?? 0, view: 'all' as View, status: 'DRAFT' as QuoteStatus },
    { key: 'sent', tone: 'brand' as const, value: s?.byStatus.SENT ?? 0, view: 'awaiting' as View },
    { key: 'approved', tone: 'success' as const, value: s?.approved ?? 0, view: 'approved' as View },
    { key: 'archive', tone: undefined, value: s?.archived ?? 0, view: 'archive' as View },
  ];
  const show = (v: View, st: QuoteStatus | '' = '') => {
    setView(v);
    setStatus(st);
  };
  // Kırmızı etiket asansör listesidir: tür süzgeci orada anlamsız, tür düğmesi teklif listesine döndürür.
  const toggleRed = () => {
    setType('');
    show(isRed ? 'all' : 'red');
  };
  const pickType = (k: QuoteType | '') => {
    setType(k);
    if (isRed) show('all');
  };
  // "Diğer süzgeçler": tek listeden tek dokunuş; seçim `view:` ya da `status:` önekiyle taşınır.
  const more = MORE_VIEWS.some((v) => v === view) ? `view:${view}` : view === 'all' && status && status !== 'DRAFT' ? `status:${status}` : '';
  const moreOptions = [
    { key: '', label: t('view.all') },
    ...MORE_VIEWS.map((v) => ({ key: `view:${v}`, label: t(`view.${v}`) })),
    // Eski kayıtlı görünümlerden gelen "Gönderildi" / "Onaylandı" da adıyla görünsün.
    ...QUOTE_STATUSES.filter((k) => MORE_STATUSES.some((m) => m === k) || more === `status:${k}`).map((k) => ({ key: `status:${k}`, label: ts(k) })),
    ...QUOTE_SORTS.filter((k) => k !== 'date_desc').map((k) => ({ key: `sort:${k}`, label: tr(`sortBy.${k}`) })),
  ];
  const setMore = (key: string) => {
    const [kind, value] = key.split(':');
    if (kind === 'sort') setSort(value as QuoteSort);
    else if (kind === 'view') show(value as View);
    else show('all', (value ?? '') as QuoteStatus | '');
  };

  const refresh = () => qc.invalidateQueries({ queryKey: ['quotes'] });
  const pick = (row: QuoteListItem, a: TrackingAction) => {
    if (a === 'send') return router.push(`/quotes/${row.id}`);
    if (a === 'approve' || a === 'reject') return setDecide({ row, decision: a === 'approve' ? 'APPROVED' : 'REJECTED' });
    if (a === 'cancel') return setCancelRow(row);
    confirm({
      title: tr('markSentTitle'),
      description: (
        <span className="flex flex-col gap-2">
          <span>{tr('markSentText', { number: row.displayNumber, customer: row.customer.name })}</span>
          <strong className="font-medium">{tr('markSentNoMessage')}</strong>
          <span>{tr('markSentValidity', { days: row.validityDays })}</span>
        </span>
      ),
      confirmLabel: tr('markSentConfirm'),
      run: async () => {
        try {
          await post(`/quotes/${row.id}/mark-sent`, {});
          toast.success(tr('markedSent', { number: row.displayNumber }));
          void refresh();
        } catch (e) {
          toast.error(errorText(e));
        }
      },
    });
  };

  const elevatorText = (r: QuoteListItem) => {
    const e = elevatorSummaryParts(r.elevators);
    if (!e.count) return '';
    return [tr('elevatorCount', { count: e.count }), e.stops && tr('stopsShort', { stops: e.stops }), e.capacity && tr('capacityShort', { kg: e.capacity })].filter(Boolean).join(' · ');
  };
  const reasonOf = (r: QuoteListItem) => r.rejectReason || r.cancelReason;

  /** Tarihin altındaki not: ne zamandır bekliyor / kaç gün kaldı / ne zaman karar verildi. */
  const meta = (r: QuoteListItem) => {
    if (r.status === 'SENT') return [r.daysWaiting !== null && t('daysWaiting', { days: r.daysWaiting }), r.daysLeft !== null && r.daysLeft <= 7 && (r.daysLeft < 0 ? t('expired') : t('daysLeft', { days: r.daysLeft }))].filter(Boolean).join(' · ');
    return r.decidedAt ? tr('decided', { date: d.date(r.decidedAt) }) : '';
  };

  return (
    <div>
      {menu.element}
      {pdf.element}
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
          title={tr('cancelTitle', { number: cancelRow.displayNumber })}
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
      <PageHeader
        icon={<FileText />}
        title={t('title')}
        description={t('description')}
        // Tablet ve bilgisayarda aynı süzgeçler listenin üstündeki iki sıradadır; bantta yinelenmez.
        stats={tablet ? undefined : tiles.map((x) => ({
          key: x.key,
          label: t(`stat.${x.key}`),
          value: stats.isLoading ? '–' : x.value,
          tone: x.tone,
          clearable: true,
          active: view === x.view && status === (x.status ?? ''),
          onClick: () => (view === x.view && status === (x.status ?? '') ? show('all') : show(x.view, x.status)),
        }))}
        tabs={{
          label: t('type'),
          testId: 'quote-types',
          items: QUOTE_TYPES.map((k) => ({ key: k, label: t(`typeShort.${k}`), name: tt(k), active: type === k, onClick: () => pickType(type === k ? '' : k) })),
        }}
        actions={
          <>
            {!isRed && <ExportButton reportKey="quotes" query={exportQuery} />}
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
      <SavedViews path="/quotes" offerSave={!tablet && !!more} />
      <Card>
        {tablet ? (
          <QuoteFilterGrid
            type={type}
            onType={pickType}
            red={{ on: isRed, count: red.data?.items.length, onClick: toggleRed }}
            hint={isRed ? tr('hint.red') : query && !status && view === 'all' ? tr('searchAll') : view === 'all' && !status ? tr('hint.all') : ''}
            status={view === 'awaiting' ? 'SENT' : view === 'all' ? status : ''}
            onStatus={(v) => (v === 'SENT' ? show('awaiting') : show('all', v))}
            counts={s?.byStatus}
            search={q}
            onSearch={setQ}
            extra={view === 'all' || view === 'awaiting' || isRed ? undefined : { label: t(`view.${view}`), onRemove: () => show('all') }}
          />
        ) : (
          <FilterBar
            desktop={null}
            search={{ value: q, onChange: setQ, placeholder: t('search') }}
            trailing={
              <>
                <RedLabelButton compact on={isRed} count={red.data?.items.length} onClick={toggleRed} />
                <MobileTabSelect iconOnly label={t('more')} value={more} onChange={setMore} tabs={moreOptions} />
              </>
            }
            chips={[
              ...(more ? [{ key: 'more', label: moreOptions.find((o) => o.key === more)?.label ?? '', onRemove: () => show('all') }] : []),
              ...(sort ? [{ key: 'sort', label: tr(`sortBy.${sort}`), onRemove: () => setSort('') }] : []),
            ]}
            className="border-b border-line p-2.5"
          />
        )}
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
          <EmptyState
            icon={<FileText className="size-8" />}
            title={query ? t('emptySearch') : type || status ? t('emptyFilter') : t(`empty.${view}`)}
            action={
              (query || type || status || view !== 'all') && (
                <ClearSearch
                  onClear={() => {
                    setQ('');
                    setType('');
                    show('all');
                  }}
                />
              )
            }
          />
        ) : (
          <>
            {/* Dikey tablette kart satırları; tür 1536, asansör sütunları 1280 altında numara ve carinin altına iner. */}
            <table className="hidden w-full text-sm lg:table" aria-label={t('title')}>
              <thead>
                <tr className="border-b border-line text-xs text-muted">
                  <th scope="col" className="px-4 py-2.5 text-start font-medium">{t('col.customer')}</th>
                  <SortTh k="date" sort={toSortKey(sort || 'date_desc')} onSort={(k) => setSort(fromSortKey(k))} firstDesc className="px-2 whitespace-nowrap">
                    {tr('col.date')}
                  </SortTh>
                  <th scope="col" className="px-2 py-2.5 text-start font-medium max-2xl:hidden">{t('col.type')}</th>
                  <th scope="col" className="px-2 py-2.5 text-end font-medium max-xl:hidden">{tr('col.elevators')}</th>
                  <th scope="col" className="px-2 py-2.5 text-end font-medium max-xl:hidden">{tr('col.stops')}</th>
                  <th scope="col" className="px-2 py-2.5 text-end font-medium max-xl:hidden">{tr('col.capacity')}</th>
                  <th scope="col" className="px-2 py-2.5 text-start font-medium">{t('col.number')}</th>
                  <SortTh k="total" sort={toSortKey(sort || 'date_desc')} onSort={(k) => setSort(fromSortKey(k))} end firstDesc className="px-2">
                    {t('col.total')}
                  </SortTh>
                  <th scope="col" className="px-2 py-2.5 text-start font-medium">{t('col.status')}</th>
                  <ActionsTh className="w-8" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((r) => {
                  const e = elevatorSummaryParts(r.elevators);
                  return (
                    <tr key={r.id} {...menu.bind(r)} className="relative hover:bg-canvas/60" data-testid="tracking-row">
                      <td className="px-4 py-3">
                        <Link href={`/quotes/${r.id}`} className="font-medium after:absolute after:inset-0">
                          {r.customer.name}
                        </Link>
                        <ProspectBadge status={r.customer.status} className="ms-2" />
                        {r.redLabel && (
                          <span className="mt-1 block">
                            <RedLabelBadge redLabel={r.redLabel} />
                          </span>
                        )}
                        <span className="block text-note text-muted">{[r.building?.name, r.title].filter(Boolean).join(' · ') || '—'}</span>
                        {elevatorText(r) && <span className="block text-note text-muted xl:hidden">{elevatorText(r)}</span>}
                        {reasonOf(r) && <span className="block text-note text-danger">{tr('reason', { reason: reasonOf(r) ?? '' })}</span>}
                      </td>
                      <td className="px-2 py-3 text-muted">
                        <span className="whitespace-nowrap">{d.date(r.createdAt)}</span>
                        {meta(r) && <span className={cn('block text-xs whitespace-nowrap', (r.daysWaiting ?? 0) >= 7 && 'font-medium text-warning')}>{meta(r)}</span>}
                        {view === 'expiring' && r.validUntil && <span className="block text-xs">{day(r.validUntil)}</span>}
                      </td>
                      <td className="px-2 py-3 whitespace-nowrap text-muted max-2xl:hidden">{tt(r.type)}</td>
                      <td className="px-2 py-3 text-end tabular-nums max-xl:hidden">{e.count ?? '—'}</td>
                      <td className="px-2 py-3 text-end tabular-nums max-xl:hidden">{e.stops ?? '—'}</td>
                      <td className="px-2 py-3 text-end whitespace-nowrap tabular-nums max-xl:hidden">{e.capacity ? tr('kg', { kg: e.capacity }) : '—'}</td>
                      <td className="px-2 py-3 whitespace-nowrap">
                        <span className="font-mono text-note">{r.displayNumber}</span>
                        <span className="block text-note text-muted 2xl:hidden">{tt(r.type)}</span>
                      </td>
                      <td className="px-2 py-3 text-end font-medium whitespace-nowrap tabular-nums">
                        {f.money(r.grandTotal, r.currency)}
                        {withCost && r.profit && <span className="block text-xs font-normal text-muted">{t('profitShort', { amount: f.money(r.profit, r.currency) })}</span>}
                      </td>
                      <td className="px-2 py-2">
                        <TrackingStatusPicker status={r.status} number={r.displayNumber} onPick={(a) => pick(r, a)} />
                        {r.status === 'APPROVED' && r.orderedAt && <Badge className="mt-1">{tn('orderedBadge')}</Badge>}
                      </td>
                      <td className="pe-2 text-muted">{menu.button(r)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <ul className="divide-y divide-line lg:hidden" aria-label={t('title')}>
              {rows.map((r) => (
                <li key={r.id} {...menu.bind(r)} className="relative px-4 pt-3 pb-1.5 active:bg-canvas" data-testid="tracking-card">
                  {/* Satırın her yeri teklifi açar; durum seçici ve ⋯ bağlantının üstünde durur. */}
                  <Link href={`/quotes/${r.id}`} className="block after:absolute after:inset-0">
                    <span className="flex items-start gap-3">
                      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                        <span className="truncate font-medium">{r.customer.name}</span>
                        <ProspectBadge status={r.customer.status} />
                      </span>
                      <span className="shrink-0 font-medium tabular-nums">{f.money(r.grandTotal, r.currency)}</span>
                    </span>
                    <span className="block truncate text-note text-muted">
                      <span className="font-mono">{r.displayNumber}</span> · {tt(r.type)} · {d.date(r.createdAt)}
                    </span>
                    {(r.title || r.building) && <span className="block truncate text-note text-muted">{[r.building?.name, r.title].filter(Boolean).join(' · ')}</span>}
                    {elevatorText(r) && <span className="block text-note text-muted">{elevatorText(r)}</span>}
                    {r.redLabel && (
                      <span className="mt-1 block">
                        <RedLabelBadge redLabel={r.redLabel} />
                      </span>
                    )}
                    {reasonOf(r) && <span className="block text-note text-danger">{tr('reason', { reason: reasonOf(r) ?? '' })}</span>}
                  </Link>
                  <div className="mt-1.5 flex min-h-11 items-center gap-2 text-note text-muted">
                    <TrackingStatusPicker touch status={r.status} number={r.displayNumber} onPick={(a) => pick(r, a)} />
                    {r.status === 'APPROVED' && r.orderedAt && <Badge>{tn('orderedBadge')}</Badge>}
                    {meta(r) && <span className={cn('min-w-0', (r.daysWaiting ?? 0) >= 7 && 'font-medium text-warning')}>{meta(r)}</span>}
                    <span className="relative z-10 -me-2 ms-auto">{menu.button(r)}</span>
                  </div>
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
