'use client';
import { RedLabelBadge } from '@/components/inspections/badges';
import { SavedViews } from '@/components/saved-views';
import { HOLD_REASONS, WORK_ORDER_TYPES, type HoldReason, type WorkOrderSection, type WorkOrderType } from '@artlift/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ChevronRight, ClipboardList, FilePlus2, HardHat, Package, Plus, Search, UserRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useDeferredValue, useState } from 'react';
import { ProspectBadge } from '@/components/quotes/badges';
import {
  NewWorkOrderDialog,
  OpenFromQuoteDialog,
  type PendingQuote,
} from '@/components/work-orders/open-dialogs';
import { DaysLeftBadge, StepProgress, WorkOrderPriorityBadge, WorkOrderStatusBadge, WorkOrderTypeBadge } from '@/components/work-orders/badges';
import { useWorkOrderMenu } from '@/components/work-orders/work-order-menu';
import { Button } from '@/components/ui/button';
import { ClearSearch } from '@/components/ui/clear-search';
import { Field, Input, Select } from '@/components/ui/field';
import { FilterBar, MobileTabSelect, type FilterChip } from '@/components/ui/mobile-filters';
import { Badge, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { LoadError } from '@/components/ui/load-error';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { fullName, useDate } from '@/lib/format';
import { useDay } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import { pickParam, useFiltersInUrl } from '@/lib/url-filters';
import type { Page, StaffRef } from '@/lib/types';
import type { WorkOrderListItem, WorkOrderPage } from '@/lib/work-orders';
import { ExportButton } from '@/components/reports/parts';

/** 24.12.2026: varsayılan görünüm "Genel bakış" (bitişi yaklaşanlar, başlamış, planlanacak, ileri tarihli). */
const TABS = [
  'board',
  'ending',
  'open',
  'TO_PLAN',
  'PLANNED',
  'IN_PROGRESS',
  'ON_HOLD',
  'overdue',
  'COMPLETED',
  'DELIVERED',
  'all',
  'quotes',
] as const;
type Tab = (typeof TABS)[number];
/** Üstteki tür sekmeleri; Tamirat / Parça iş emri değil, arızaya bağlı olmayan onaylı tekliflerdir. */
const KINDS = ['REVISION', 'INSTALLATION', 'REPAIR_PARTS'] as const;
type Kind = (typeof KINDS)[number] | '';
type Menu = Pick<ReturnType<typeof useWorkOrderMenu>, 'bind' | 'button'>;
/** Genel bakışta "Bitişi yaklaşanlar" bölümünde en çok bu kadar satır. */
const ENDING_PREVIEW = 5;

function PendingQuotes() {
  const t = useTranslations('workOrders.list');
  const tq = useTranslations('quotes.type');
  const can = useCan();
  const d = useDate();
  const [picked, setPicked] = useState<PendingQuote | null>(null);
  const q = useQuery({
    queryKey: ['quotes', 'work_order_pending'],
    queryFn: () =>
      api<Page<PendingQuote & { decidedAt: string | null }>>('/quotes?view=work_order_pending&limit=100'),
  });
  if (q.isLoading) return <Skeleton className="m-4 h-24" />;
  if (!q.data?.items.length)
    return (
      <EmptyState
        icon={<FilePlus2 className="size-8" />}
        title={t('noPendingQuotes')}
        description={t('pendingQuotesHint')}
      />
    );
  return (
    <>
      <p className="border-b border-line px-4 py-2.5 text-sm text-muted">{t('pendingQuotesHint')}</p>
      <ul className="divide-y divide-line">
        {q.data.items.map((r) => (
          <li key={r.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
            <Link href={`/quotes/${r.id}`} className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{r.customer.name}</span>
                <ProspectBadge status={r.customer.status} />
              </span>
              <span className="block truncate text-sm text-muted">
                <span className="font-mono">{r.displayNumber}</span> · {tq(r.type as 'REVISION')}
                {r.building ? ` · ${r.building.name}` : ''}
                {r.title ? ` · ${r.title}` : ''}
                {r.decidedAt ? ` · ${t('approvedOn', { date: d.date(r.decidedAt) })}` : ''}
              </span>
            </Link>
            {can('workorder.manage') && (
              <Button size="touch" className="shrink-0" onClick={() => setPicked(r)}>
                <ClipboardList className="size-4" aria-hidden />
                {t('openWorkOrder')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <OpenFromQuoteDialog
        key={picked?.id}
        quote={picked}
        open={!!picked}
        onOpenChange={(o) => !o && setPicked(null)}
      />
    </>
  );
}

function Row({ r, menu, showDaysLeft = false }: { r: WorkOrderListItem; menu: Menu; showDaysLeft?: boolean }) {
  const t = useTranslations('workOrders.list');
  const day = useDay();
  return (
    <li {...menu.bind(r)} className="flex items-center pe-2 hover:bg-canvas/60 active:bg-canvas">
      <Link
        href={`/work-orders/${r.id}`}
        className="flex min-w-0 flex-1 items-center gap-3 py-3 ps-4 pe-1"
      >
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-medium">{r.number}</span>
            <WorkOrderTypeBadge type={r.type} />
            <WorkOrderPriorityBadge priority={r.priority} />
            <WorkOrderStatusBadge status={r.status} holdReason={r.holdReason} />
            {showDaysLeft ? <DaysLeftBadge days={r.daysLeft} /> : r.overdue && <Badge tone="danger">{t('overdueDays', { days: r.daysOverdue })}</Badge>}
            <RedLabelBadge redLabel={r.redLabel} />
            {r.materialMissing && <Badge tone="danger">{t('materialMissing')}</Badge>}
            {r.pendingCustomerTasks > 0 && (
              <Badge tone="warning">{t('customerTasksPending', { count: r.pendingCustomerTasks })}</Badge>
            )}
          </span>
          <span className="mt-0.5 block truncate font-medium">{r.title || r.building.name}</span>
          <span className="block truncate text-sm text-muted">
            {[r.customer.name, r.building.name, r.elevators.map((e) => e.code).join(', ')]
              .filter(Boolean)
              .join(' · ')}
          </span>
          <span className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-muted">
            <span className="inline-flex items-center gap-1">
              <UserRound className="size-3.5" aria-hidden />
              {r.responsible ? fullName(r.responsible) : t('noTeam')}
              {r.memberCount > 1 ? ` +${r.memberCount - 1}` : ''}
            </span>
            <span className={cn(r.overdue && 'font-medium text-danger')}>
              {r.plannedStart
                ? t('planned', { start: day(r.plannedStart), end: day(r.plannedEnd) })
                : t('notPlanned')}
            </span>
            <StepProgress done={r.steps.done} total={r.steps.total} className="w-40" />
          </span>
        </span>
      </Link>
      {menu.button(r)}
    </li>
  );
}

type Filters = { type: WorkOrderType | ''; responsible: string; query: string };

function filterParams(f: Filters) {
  const p = new URLSearchParams();
  if (f.type) p.set('type', f.type);
  if (f.responsible) p.set('responsibleId', f.responsible);
  if (f.query) p.set('q', f.query);
  return p;
}

/** Genel bakışın bir bölümü: başlık + satırlar; boşsa hiç görünmez. */
function Section({ section, filters, menu, limit, onShowAll }: { section: WorkOrderSection; filters: Filters; menu: Menu; limit?: number; onShowAll?: () => void }) {
  const t = useTranslations('workOrders.board');
  const tc = useTranslations('common');
  const list = useInfiniteQuery({
    queryKey: ['work-orders', 'section', section, filters, limit],
    queryFn: ({ pageParam }) => {
      const p = filterParams(filters);
      p.set('section', section);
      p.set('limit', String(limit ?? 50));
      if (pageParam) p.set('cursor', pageParam);
      return api<WorkOrderPage>(`/work-orders?${p}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => (limit ? undefined : (last.nextCursor ?? undefined)),
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const total = list.data?.pages[0]?.total ?? rows.length;
  if (list.isLoading) return <Skeleton className="m-4 h-16" />;
  if (!rows.length) return null;
  return (
    <section aria-labelledby={`wo-section-${section}`} data-testid={`wo-section-${section}`} className="border-b border-line last:border-b-0">
      <h2 id={`wo-section-${section}`} className={cn('flex items-center gap-2 bg-canvas/60 px-4 py-2 text-sm font-semibold', section === 'ending' ? 'text-danger' : 'text-muted')}>
        {t(`${section}.title`)}
        <span className="rounded-full bg-surface px-1.5 text-xs tabular-nums ring-1 ring-line">{total}</span>
        <span className="ms-auto font-normal text-muted max-sm:hidden">{t(`${section}.hint`)}</span>
      </h2>
      <ul className="divide-y divide-line">
        {rows.map((r) => (
          <Row key={r.id} r={r} menu={menu} showDaysLeft={section === 'ending'} />
        ))}
      </ul>
      {limit && total > rows.length && onShowAll && (
        <div className="border-t border-line p-2 text-center">
          <Button variant="ghost" onClick={onShowAll} data-testid="wo-ending-all">
            {t('showAll', { count: total })}
            <ChevronRight className="size-4" aria-hidden />
          </Button>
        </div>
      )}
      {!limit && list.hasNextPage && (
        <div className="border-t border-line p-3 text-center">
          <Button variant="ghost" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
            {tc('loadMore')}
          </Button>
        </div>
      )}
    </section>
  );
}

/**
 * Genel bakış (docs/01 "Aktif şantiyeler"): bitişi yaklaşanlar (en çok 5 + Tümünü göster), başlangıcı gelmiş işler,
 * planlanacaklar ve ileri tarihliler alt alta. Kullanıcı işlem yapmadıkça kayıtlar burada bekler.
 */
function Board({ filters, menu, onShowEnding, onClear }: { filters: Filters; menu: Menu; onShowEnding: () => void; onClear: () => void }) {
  const t = useTranslations('workOrders.board');
  const any = useQuery({
    queryKey: ['work-orders', 'board-any', filters],
    queryFn: () => {
      const p = filterParams(filters);
      p.set('limit', '1');
      return api<WorkOrderPage>(`/work-orders?${p}`);
    },
  });
  if (any.data && !any.data.items.length)
    return (
      <EmptyState
        icon={<HardHat className="size-8" />}
        title={filters.query || filters.type || filters.responsible ? t('emptySearch') : t('empty')}
        description={t('emptyHint')}
        action={(filters.query || filters.type || filters.responsible) && <ClearSearch onClear={onClear} />}
      />
    );
  return (
    <div>
      <Section section="ending" filters={filters} menu={menu} limit={ENDING_PREVIEW} onShowAll={onShowEnding} />
      <Section section="started" filters={filters} menu={menu} />
      <Section section="to_plan" filters={filters} menu={menu} />
      <Section section="upcoming" filters={filters} menu={menu} />
    </div>
  );
}

type UnplannedQuote = {
  id: string;
  displayNumber: string;
  type: 'REPAIR' | 'PARTS';
  title: string;
  customer: { id: string; name: string; status: string };
  building: { id: string; name: string } | null;
  decidedAt: string | null;
  orderedAt?: string | null;
};

/**
 * Tamirat / Parça sekmesi (24.12.2026): arızaya bağlı olmayan, işe dönüşmemiş onaylı tamirat ve yedek parça teklifleri.
 * İş emrine dönüşmez; "İşi planla" teklifin "İşi teknisyene ver" penceresini açar (arıza akışı), parçada teslim teklif
 * sayfasından yapılır. Fiyat gösterilmez.
 */
function RepairPartsQuotes({ query }: { query: string }) {
  const t = useTranslations('workOrders.repairParts');
  const tq = useTranslations('quotes.type');
  const can = useCan();
  const d = useDate();
  const q = useQuery({
    queryKey: ['quotes', 'unplanned_work', query],
    queryFn: () => api<Page<UnplannedQuote>>(`/quotes?view=unplanned_work&limit=100${query ? `&q=${encodeURIComponent(query)}` : ''}`),
  });
  if (q.isLoading) return <Skeleton className="m-4 h-24" />;
  if (q.isError) return <LoadError error={q.error} retrying={q.isFetching} onRetry={() => q.refetch()} />;
  if (!q.data?.items.length) return <EmptyState icon={<Package className="size-8" />} title={t('empty')} description={t('hint')} />;
  return (
    <>
      <p className="border-b border-line px-4 py-2.5 text-sm text-muted">{t('hint')}</p>
      <ul className="divide-y divide-line" data-testid="wo-repair-parts">
        {q.data.items.map((r) => (
          <li key={r.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
            <Link href={`/quotes/${r.id}`} className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{r.customer.name}</span>
                <Badge tone={r.type === 'PARTS' ? 'brand' : 'neutral'}>{tq(r.type)}</Badge>
                {r.orderedAt && <Badge tone="warning">{t('ordered', { date: d.date(r.orderedAt) })}</Badge>}
              </span>
              <span className="block truncate text-sm text-muted">
                <span className="font-mono">{r.displayNumber}</span>
                {r.building ? ` · ${r.building.name}` : ''}
                {r.title ? ` · ${r.title}` : ''}
                {r.decidedAt ? ` · ${t('approvedOn', { date: d.date(r.decidedAt) })}` : ''}
              </span>
            </Link>
            {can('fault.open') && r.customer.status === 'ACTIVE' && (
              <Link href={`/quotes/${r.id}?open=schedule`} className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-brand px-4 text-sm font-medium text-on-brand hover:bg-brand-strong sm:h-9">
                <UserRound className="size-4" aria-hidden />
                {t('schedule')}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

function WorkOrdersList() {
  const t = useTranslations('workOrders.list');
  const tw = useTranslations('workOrders');
  const tc = useTranslations('common');
  const can = useCan();
  const params = useSearchParams();
  // 19.12.2026: sekme ve süzgeçler adreste tutulur (kayda girip geri dönünce kaybolmaz).
  const [tab, setTabState] = useState<Tab>(() => pickParam(params, 'tab', TABS) || 'board');
  const [kind, setKind] = useState<Kind>(() => (params.get('type') === 'REPAIR_PARTS' ? 'REPAIR_PARTS' : pickParam(params, 'type', WORK_ORDER_TYPES)));
  const type: WorkOrderType | '' = kind === 'REPAIR_PARTS' ? '' : kind;
  const [responsible, setResponsible] = useState(() => (/^[0-9a-f-]{36}$/i.test(params.get('responsibleId') ?? '') ? params.get('responsibleId')! : ''));
  const [hold, setHold] = useState<HoldReason | ''>(() => pickParam(params, 'holdReason', HOLD_REASONS));
  const [q, setQ] = useState(params.get('q') ?? '');
  const [newOpen, setNewOpen] = useState(false);
  const query = useDeferredValue(q.trim());
  const menu = useWorkOrderMenu();
  const repairParts = kind === 'REPAIR_PARTS';
  const listMode = !repairParts && tab !== 'board' && tab !== 'quotes';
  const staff = useQuery({
    queryKey: ['staff-options'],
    queryFn: () => api<StaffRef[]>('/elevators/staff-options'),
    staleTime: 60_000,
    enabled: can('elevator.read'),
  });

  const list = useInfiniteQuery({
    queryKey: ['work-orders', tab, type, responsible, hold, query],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (tab === 'ending') p.set('section', 'ending');
      else if (tab === 'all') p.set('view', 'all');
      else if (tab === 'overdue') p.set('overdue', 'true');
      // Genel bakış bir durum değildir: gönderilirse sunucu reddeder, sekme sayıları boş kalır.
      else if (tab !== 'open' && tab !== 'board') p.set('status', tab);
      if (tab === 'ON_HOLD' && hold) p.set('holdReason', hold);
      if (type) p.set('type', type);
      if (responsible) p.set('responsibleId', responsible);
      if (query) p.set('q', query);
      if (pageParam) p.set('cursor', pageParam);
      return api<WorkOrderPage>(`/work-orders?${p}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    // Genel bakışta da sayılar (sekme rozetleri) için ilk sayfa alınır.
    enabled: tab !== 'quotes' && !repairParts,
  });
  /** Ekrandaki süzgeçler: Excel'e aynen gider (sayfalama alanlarını sunucu yok sayar). */
  const exportQuery = () => {
    const p = new URLSearchParams({ limit: '50' });
    if (tab === 'ending') p.set('section', 'ending');
    else if (tab === 'all') p.set('view', 'all');
    else if (tab === 'overdue') p.set('overdue', 'true');
    else if (tab !== 'open' && tab !== 'quotes' && tab !== 'board') p.set('status', tab);
    if (tab === 'ON_HOLD' && hold) p.set('holdReason', hold);
    if (type) p.set('type', type);
    if (responsible) p.set('responsibleId', responsible);
    if (query) p.set('q', query);
    return p;
  };
  const pendingQuotes = useQuery({
    queryKey: ['quotes', 'work_order_pending', 'count'],
    queryFn: () => api<Page<{ id: string }>>('/quotes?view=work_order_pending&limit=100'),
    enabled: can('quote.read'),
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const counts = list.data?.pages[0]?.counts ?? {};
  const openCount =
    (counts.TO_PLAN ?? 0) +
    (counts.PLANNED ?? 0) +
    (counts.IN_PROGRESS ?? 0) +
    (counts.ON_HOLD ?? 0) +
    (counts.COMPLETED ?? 0);
  const countOf = (k: Tab): number | null =>
    k === 'board' || k === 'ending'
      ? null
      : k === 'open'
      ? openCount
      : k === 'overdue'
        ? (counts.OVERDUE ?? 0)
        : k === 'quotes'
          ? (pendingQuotes.data?.items.length ?? null)
          : k === 'all'
            ? null
            : (counts[k] ?? 0);
  const setTab = (k: Tab) => setTabState(k);
  const urlFilters = new URLSearchParams();
  if (tab !== 'board') urlFilters.set('tab', tab);
  if (kind) urlFilters.set('type', kind);
  if (responsible) urlFilters.set('responsibleId', responsible);
  if (tab === 'ON_HOLD' && hold) urlFilters.set('holdReason', hold);
  if (query) urlFilters.set('q', query);
  useFiltersInUrl(urlFilters);
  /** Boş sonuç kutusundaki "Aramayı ve süzgeçleri temizle" (gorsel-12). */
  const clearSearch = () => {
    setQ('');
    setKind('');
    setResponsible('');
    setHold('');
  };
  const visibleTabs = TABS.filter((k) => k !== 'quotes' || can('quote.read'));
  const respName = staff.data?.find((s) => s.id === responsible);
  const kinds = KINDS.filter((k) => k !== 'REPAIR_PARTS' || can('quote.read'));
  const chips: FilterChip[] = [
    ...(responsible ? [{ key: 'resp', label: `${t('responsible')}: ${respName ? fullName(respName) : '…'}`, onRemove: () => setResponsible('') }] : []),
    ...(tab === 'ON_HOLD' && hold ? [{ key: 'hold', label: `${t('holdReason')}: ${tw(`hold.${hold}`)}`, onRemove: () => setHold('') }] : []),
  ];

  const filters: Filters = { type, responsible, query };
  const statusTabs = !repairParts;
  return (
    <div>
      <PageHeader
        icon={<HardHat />}
        title={t('title')}
        description={t('description')}
        actions={
          <>
            {listMode && <ExportButton reportKey="work-orders" query={exportQuery} />}
            {can('workorder.manage') && (
              <Button variant="secondary" data-header-keep onClick={() => setNewOpen(true)}>
                <Plus className="size-4" aria-hidden />
                {t('new')}
              </Button>
            )}
          </>
        }
      />
      <SavedViews path="/work-orders" />
      {/* Tür sekmeleri (24.12.2026): Tümü / Revizyon / Montaj / Tamirat-Parça. */}
      <div role="group" aria-label={t('kinds')} data-testid="wo-kinds" className="-mx-1 mb-3 flex gap-1.5 overflow-x-auto px-1 pb-1">
        {(['', ...kinds] as Kind[]).map((k) => (
          <button
            key={k || 'all'}
            type="button"
            aria-pressed={kind === k}
            onClick={() => setKind(k)}
            className={cn(
              'inline-flex h-10 shrink-0 items-center rounded-full px-4 text-sm font-medium whitespace-nowrap ring-1 ring-inset',
              kind === k ? 'bg-brand text-on-brand ring-brand' : 'bg-surface text-muted ring-line hover:text-ink',
            )}
          >
            {t(`kind.${k || 'all'}`)}
          </button>
        ))}
      </div>
      <Card>
        <FilterBar
          desktop={
            <div className="flex flex-col gap-3 border-b border-line p-3">
              {statusTabs && (
                <div role="tablist" aria-label={t('tabs')} className="-mx-1 flex gap-1 overflow-x-auto px-1">
                  {visibleTabs.map((k) => {
                    const n = countOf(k);
                    return (
                      <button
                        key={k}
                        role="tab"
                        aria-selected={tab === k}
                        onClick={() => setTab(k)}
                        className={cn(
                          'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap',
                          tab === k ? 'bg-brand-soft text-brand-strong' : 'text-muted hover:bg-canvas hover:text-ink',
                          k === 'overdue' && n ? 'text-danger' : '',
                        )}
                      >
                        {t(`tab.${k}`)}
                        {n !== null && n > 0 && <span className="rounded-full bg-canvas px-1.5 text-xs tabular-nums">{n}</span>}
                      </button>
                    );
                  })}
                </div>
              )}
              {tab !== 'quotes' && (
                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                  {!repairParts && (staff.data?.length ?? 0) > 0 && (
                    <Select aria-label={t('responsible')} value={responsible} onChange={(e) => setResponsible(e.target.value)} className="sm:w-auto sm:max-w-60 sm:min-w-40">
                      <option value="">{t('allResponsible')}</option>
                      {staff.data!.map((s) => (
                        <option key={s.id} value={s.id}>
                          {fullName(s)}
                        </option>
                      ))}
                    </Select>
                  )}
                  {!repairParts && tab === 'ON_HOLD' && (
                    <Select aria-label={t('holdReason')} value={hold} onChange={(e) => setHold(e.target.value as HoldReason | '')} className="sm:w-auto sm:min-w-40">
                      <option value="">{t('allHoldReasons')}</option>
                      {HOLD_REASONS.map((k) => (
                        <option key={k} value={k}>
                          {tw(`hold.${k}`)}
                        </option>
                      ))}
                    </Select>
                  )}
                  <div className="relative sm:ms-auto sm:w-80">
                    <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
                    <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search')} aria-label={t('search')} className="ps-9" type="search" />
                  </div>
                </div>
              )}
            </div>
          }
          leading={
            statusTabs ? (
              <MobileTabSelect
                label={t('tabs')}
                value={tab}
                onChange={setTab}
                tabs={visibleTabs.map((k) => ({ key: k, label: t(`tab.${k}`), count: countOf(k), tone: k === 'overdue' ? ('danger' as const) : undefined }))}
              />
            ) : undefined
          }
          search={tab !== 'quotes' || repairParts ? { value: q, onChange: setQ, placeholder: t('search') } : undefined}
          chips={tab !== 'quotes' && !repairParts ? chips : []}
          onClear={() => {
            setResponsible('');
            setHold('');
          }}
        >
          {tab !== 'quotes' && !repairParts && (
            <>
              {(staff.data?.length ?? 0) > 0 && (
                <Field label={t('responsible')}>
                  {(id) => (
                    <Select id={id} value={responsible} onChange={(e) => setResponsible(e.target.value)} className="h-11">
                      <option value="">{t('allResponsible')}</option>
                      {staff.data!.map((s) => (
                        <option key={s.id} value={s.id}>
                          {fullName(s)}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
              )}
              {tab === 'ON_HOLD' && (
                <Field label={t('holdReason')}>
                  {(id) => (
                    <Select id={id} value={hold} onChange={(e) => setHold(e.target.value as HoldReason | '')} className="h-11">
                      <option value="">{t('allHoldReasons')}</option>
                      {HOLD_REASONS.map((k) => (
                        <option key={k} value={k}>
                          {tw(`hold.${k}`)}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
              )}
            </>
          )}
        </FilterBar>
        {listMode && list.isError && list.data && <LoadError compact error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />}
        {repairParts ? (
          <RepairPartsQuotes query={query} />
        ) : tab === 'quotes' ? (
          <PendingQuotes />
        ) : tab === 'board' ? (
          <Board filters={filters} menu={menu} onShowEnding={() => setTab('ending')} onClear={clearSearch} />
        ) : list.isLoading ? (
          <div className="flex flex-col gap-3 p-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-16" />
            ))}
          </div>
        ) : list.isError && !list.data ? (
          <LoadError error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState icon={<HardHat className="size-8" />} title={query || type || responsible || hold ? t('emptySearch') : t('empty')} action={(query || type || responsible || hold) && <ClearSearch onClear={clearSearch} />} />
        ) : (
          <>
            <ul className="divide-y divide-line">
              {rows.map((r) => (
                <Row key={r.id} r={r} menu={menu} showDaysLeft={tab === 'ending'} />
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
      {menu.element}
      {can('workorder.manage') && <NewWorkOrderDialog open={newOpen} onOpenChange={setNewOpen} />}
    </div>
  );
}

export default function WorkOrdersPage() {
  return (
    <Suspense>
      <WorkOrdersList />
    </Suspense>
  );
}
