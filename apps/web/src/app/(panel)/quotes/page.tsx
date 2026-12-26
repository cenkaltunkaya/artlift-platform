'use client';
import { SavedViews } from '@/components/saved-views';
import { QUOTE_STATUSES, QUOTE_TYPES, type QuoteStatus, type QuoteType } from '@artlift/shared';
import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardCheck, Copy, FileDown, FileText, Pencil, Plus, Search, Share2, X } from 'lucide-react';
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
import { Input, Select } from '@/components/ui/field';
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

const VIEWS = ['all', 'awaiting', 'approved', 'archive', 'expiring', 'work_order_pending', 'approved_work', 'not_started'] as const;
/** Seyrek kullanılanlar "Diğer süzgeçler" listesinde durur; sık kullanılan dördü üst bantta tek dokunuştur. */
const MORE_VIEWS = ['expiring', 'work_order_pending', 'approved_work', 'not_started'] as const;
const MORE_STATUSES = ['EXPIRED', 'REJECTED', 'CANCELLED', 'CONVERTED', 'SUPERSEDED'] as const;
/** Cenk'in saydığı sıra: bakım, montaj, revizyon, (tamirat), parça. */
const TYPE_ORDER = ['MAINTENANCE', 'INSTALLATION', 'REVISION', 'REPAIR', 'PARTS'] as const satisfies readonly QuoteType[];
type View = (typeof VIEWS)[number];

/**
 * Teklif türü (Cenk 26.12.2026: "tık tık dokunacağım, alta listelenecek"): beş tür tek satırda, kaydırmasız. Dokununca
 * süzer, seçiliye yeniden dokununca kalkar.
 */
function TypeButtons({ value, onChange }: { value: QuoteType | ''; onChange: (v: QuoteType | '') => void }) {
  const t = useTranslations('quotes.list');
  const tt = useTranslations('quotes.type');
  return (
    <div role="group" aria-label={t('type')} data-testid="quote-types" className="flex gap-1.5 xl:gap-2">
      {TYPE_ORDER.map((k) => (
        <button
          key={k}
          type="button"
          aria-pressed={value === k}
          aria-label={tt(k)}
          onClick={() => onChange(value === k ? '' : k)}
          className={cn(
            'relative h-10 min-w-0 flex-auto rounded-lg border px-1 text-sm whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand xl:flex-none xl:px-4',
            value === k ? 'border-brand bg-brand font-semibold text-on-brand' : 'border-line bg-surface font-medium text-ink hover:bg-canvas',
          )}
        >
          {t(`typeShort.${k}`)}
          {value === k && <X className="absolute end-0.5 top-0.5 size-3" aria-hidden />}
        </button>
      ))}
    </div>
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
  const [view, setView] = useState<View>(() => pickParam(params, 'view', VIEWS) || 'all');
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
    { key: 'draft', tone: 'neutral' as const, value: s?.byStatus.DRAFT ?? 0, view: 'all' as View, status: 'DRAFT' as QuoteStatus },
    { key: 'sent', tone: 'brand' as const, value: s?.byStatus.SENT ?? 0, view: 'awaiting' as View },
    { key: 'approved', tone: 'success' as const, value: s?.approved ?? 0, view: 'approved' as View },
    { key: 'archive', tone: undefined, value: s?.archived ?? 0, view: 'archive' as View },
  ];
  const show = (v: View, st: QuoteStatus | '' = '') => {
    setView(v);
    setStatus(st);
  };
  // "Diğer süzgeçler": tek listeden tek dokunuş; seçim `view:` ya da `status:` önekiyle taşınır.
  const more = MORE_VIEWS.some((v) => v === view) ? `view:${view}` : view === 'all' && status && status !== 'DRAFT' ? `status:${status}` : '';
  const moreOptions = [
    { key: '', label: t('view.all') },
    ...MORE_VIEWS.map((v) => ({ key: `view:${v}`, label: t(`view.${v}`) })),
    // Eski kayıtlı görünümlerden gelen "Gönderildi" / "Onaylandı" da adıyla görünsün.
    ...QUOTE_STATUSES.filter((k) => MORE_STATUSES.some((m) => m === k) || more === `status:${k}`).map((k) => ({ key: `status:${k}`, label: ts(k) })),
  ];
  const setMore = (key: string) => {
    const [kind, value] = key.split(':');
    if (kind === 'view') show(value as View);
    else show('all', (value ?? '') as QuoteStatus | '');
  };
  const typeButtons = <TypeButtons value={type} onChange={setType} />;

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
          clearable: true,
          active: view === x.view && status === (x.status ?? ''),
          onClick: () => (view === x.view && status === (x.status ?? '') ? show('all') : show(x.view, x.status)),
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
      <SavedViews path="/quotes" offerSave={!!more} />
      <Card>
        <FilterBar
          desktop={
            <div className="flex items-center gap-3 border-b border-line p-3">
              {typeButtons}
              <div className="ms-auto w-44 shrink-0">
                <Select aria-label={t('more')} value={more} onChange={(e) => setMore(e.target.value)}>
                  {moreOptions.map((o) => (
                    <option key={o.key} value={o.key}>
                      {o.key ? o.label : t('more')}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="relative min-w-0 max-w-80 flex-1">
                <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
                <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search')} aria-label={t('search')} className="ps-9" type="search" />
              </div>
            </div>
          }
          above={typeButtons}
          search={{ value: q, onChange: setQ, placeholder: t('search') }}
          trailing={<MobileTabSelect iconOnly label={t('more')} value={more} onChange={setMore} tabs={moreOptions} />}
          chips={more ? [{ key: 'more', label: moreOptions.find((o) => o.key === more)?.label ?? '', onRemove: () => show('all') }] : []}
          className="border-b border-line p-2.5"
        />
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
                      <Link href={`/quotes/${r.id}`} className="font-mono text-note font-medium after:absolute after:inset-0">
                        {r.displayNumber}
                      </Link>
                      <span className="block text-note text-muted xl:hidden">{tt(r.type)}</span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-medium">{r.customer.name}</span>
                      <ProspectBadge status={r.customer.status} className="ms-2" />
                      <span className="block text-note text-muted">{[r.building?.name, r.title].filter(Boolean).join(' · ') || '—'}</span>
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
                      <span className="block truncate text-note text-muted">
                        <span className="font-mono">{r.displayNumber}</span> · {tt(r.type)}
                        {r.title ? ` · ${r.title}` : ''}
                      </span>
                      <span className="mt-1 flex flex-wrap items-center gap-2 text-note text-muted">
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
