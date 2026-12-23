'use client';
import { HOLD_REASONS, WORK_ORDER_TYPES, type HoldReason, type WorkOrderType } from '@artlift/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { CalendarRange, ClipboardList, Cpu, FileDown, FilePlus2, FileText, HardHat, Plus, Search, UserRound } from 'lucide-react';
import { useRecordMenu } from '@/components/ui/record-menu';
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
import { StepProgress, WorkOrderStatusBadge, WorkOrderTypeBadge } from '@/components/work-orders/badges';
import { Button } from '@/components/ui/button';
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
import { FIELD_OPEN, type WorkOrderListItem, type WorkOrderPage } from '@/lib/work-orders';
import { ExportButton } from '@/components/reports/parts';

const TABS = [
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
      <p className="border-b border-line px-4 py-2.5 text-[13px] text-muted">{t('pendingQuotesHint')}</p>
      <ul className="divide-y divide-line">
        {q.data.items.map((r) => (
          <li key={r.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
            <Link href={`/quotes/${r.id}`} className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{r.customer.name}</span>
                <ProspectBadge status={r.customer.status} />
              </span>
              <span className="block truncate text-[13px] text-muted">
                <span className="font-mono">{r.displayNumber}</span> · {tq(r.type as 'REVISION')}
                {r.building ? ` · ${r.building.name}` : ''}
                {r.title ? ` · ${r.title}` : ''}
                {r.decidedAt ? ` · ${t('approvedOn', { date: d.date(r.decidedAt) })}` : ''}
              </span>
            </Link>
            {can('workorder.manage') && (
              <Button className="h-11 shrink-0 sm:h-9" onClick={() => setPicked(r)}>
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

function Row({ r, menu }: { r: WorkOrderListItem; menu: Pick<ReturnType<typeof useRecordMenu<WorkOrderListItem>>, 'bind' | 'button'> }) {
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
            <span className="font-mono text-[13px] font-medium">{r.number}</span>
            <WorkOrderTypeBadge type={r.type} />
            <WorkOrderStatusBadge status={r.status} holdReason={r.holdReason} />
            {r.overdue && <Badge tone="danger">{t('overdueDays', { days: r.daysOverdue })}</Badge>}
            {r.materialMissing && <Badge tone="danger">{t('materialMissing')}</Badge>}
            {r.pendingCustomerTasks > 0 && (
              <Badge tone="warning">{t('customerTasksPending', { count: r.pendingCustomerTasks })}</Badge>
            )}
          </span>
          <span className="mt-0.5 block truncate font-medium">{r.title || r.building.name}</span>
          <span className="block truncate text-[13px] text-muted">
            {[r.customer.name, r.building.name, r.elevators.map((e) => e.code).join(', ')]
              .filter(Boolean)
              .join(' · ')}
          </span>
          <span className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] text-muted">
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

function WorkOrdersList() {
  const t = useTranslations('workOrders.list');
  const tw = useTranslations('workOrders');
  const tc = useTranslations('common');
  const can = useCan();
  const params = useSearchParams();
  // 19.12.2026: sekme ve süzgeçler adreste tutulur (kayda girip geri dönünce kaybolmaz).
  const [tab, setTabState] = useState<Tab>(() => pickParam(params, 'tab', TABS) || 'open');
  const [type, setType] = useState<WorkOrderType | ''>(() => pickParam(params, 'type', WORK_ORDER_TYPES));
  const [responsible, setResponsible] = useState(() => (/^[0-9a-f-]{36}$/i.test(params.get('responsibleId') ?? '') ? params.get('responsibleId')! : ''));
  const [hold, setHold] = useState<HoldReason | ''>(() => pickParam(params, 'holdReason', HOLD_REASONS));
  const [q, setQ] = useState(params.get('q') ?? '');
  const [newOpen, setNewOpen] = useState(false);
  const query = useDeferredValue(q.trim());
  const tdt = useTranslations('workOrders.detail');
  const tm = useTranslations('recordMenu');
  // Basılı tutma menüsü (Cenk 22.12): iş emri sayfasındaki düğmelerle aynı izinler; plan penceresi iş emri sayfasında açılır.
  const menu = useRecordMenu<WorkOrderListItem>((r) => {
    const open = FIELD_OPEN.includes(r.status);
    return {
      title: `${r.number} · ${r.title || r.building.name}`,
      subtitle: [r.customer.name, r.responsible ? fullName(r.responsible) : null].filter(Boolean).join(' · '),
      icon: <ClipboardList />,
      actions: [
        { key: 'open', label: tm('open'), icon: <ClipboardList />, href: `/work-orders/${r.id}` },
        open && can('workorder.manage') && { key: 'plan', label: r.status === 'TO_PLAN' ? tdt('plan') : tdt('replan'), icon: <CalendarRange />, href: `/work-orders/${r.id}?open=plan` },
        r.quote && can('quote.read') && { key: 'quote', label: tm('quoteNumber', { number: r.quote.number }), icon: <FileText />, href: `/quotes/${r.quote.id}` },
        r.elevators.length === 1 && can('elevator.read') && { key: 'elevator', label: tm('elevatorCard'), icon: <Cpu />, href: `/elevators/${r.elevators[0]!.id}` },
        r.status === 'DELIVERED' && { key: 'pdf', label: tdt('deliveryPdf'), icon: <FileDown />, href: `/api/v1/work-orders/${r.id}/delivery-pdf`, newTab: true },
      ],
    };
  });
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
      if (tab === 'all') p.set('view', 'all');
      else if (tab === 'overdue') p.set('overdue', 'true');
      else if (tab !== 'open' && tab !== 'quotes') p.set('status', tab);
      if (tab === 'ON_HOLD' && hold) p.set('holdReason', hold);
      if (type) p.set('type', type);
      if (responsible) p.set('responsibleId', responsible);
      if (query) p.set('q', query);
      if (pageParam) p.set('cursor', pageParam);
      return api<WorkOrderPage>(`/work-orders?${p}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: tab !== 'quotes',
  });
  /** Ekrandaki süzgeçler: Excel'e aynen gider (sayfalama alanlarını sunucu yok sayar). */
  const exportQuery = () => {
    const p = new URLSearchParams({ limit: '50' });
    if (tab === 'all') p.set('view', 'all');
    else if (tab === 'overdue') p.set('overdue', 'true');
    else if (tab !== 'open' && tab !== 'quotes') p.set('status', tab);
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
    k === 'open'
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
  if (tab !== 'open') urlFilters.set('tab', tab);
  if (type) urlFilters.set('type', type);
  if (responsible) urlFilters.set('responsibleId', responsible);
  if (tab === 'ON_HOLD' && hold) urlFilters.set('holdReason', hold);
  if (query) urlFilters.set('q', query);
  useFiltersInUrl(urlFilters);
  const visibleTabs = TABS.filter((k) => k !== 'quotes' || can('quote.read'));
  const respName = staff.data?.find((s) => s.id === responsible);
  const chips: FilterChip[] = [
    ...(type ? [{ key: 'type', label: `${t('type')}: ${tw(`type.${type}`)}`, onRemove: () => setType('') }] : []),
    ...(responsible ? [{ key: 'resp', label: `${t('responsible')}: ${respName ? fullName(respName) : '…'}`, onRemove: () => setResponsible('') }] : []),
    ...(tab === 'ON_HOLD' && hold ? [{ key: 'hold', label: `${t('holdReason')}: ${tw(`hold.${hold}`)}`, onRemove: () => setHold('') }] : []),
  ];

  return (
    <div>
      <PageHeader
        icon={<HardHat />}
        title={t('title')}
        description={t('description')}
        actions={
          <>
            {tab !== 'quotes' && <ExportButton reportKey="work-orders" query={exportQuery} />}
            {can('workorder.manage') && (
              <Button variant="secondary" data-header-keep onClick={() => setNewOpen(true)}>
                <Plus className="size-4" aria-hidden />
                {t('new')}
              </Button>
            )}
          </>
        }
      />
      <Card>
        <FilterBar
          desktop={
            <div className="flex flex-col gap-3 border-b border-line p-3">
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
                        tab === k
                          ? 'bg-brand-soft text-brand-strong'
                          : 'text-muted hover:bg-canvas hover:text-ink',
                        k === 'overdue' && n ? 'text-danger' : '',
                      )}
                    >
                      {t(`tab.${k}`)}
                      {n !== null && n > 0 && (
                        <span className="rounded-full bg-canvas px-1.5 text-xs tabular-nums">{n}</span>
                      )}
                    </button>
                  );
                })}
              </div>
              {tab !== 'quotes' && (
                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                  <Select
                    aria-label={t('type')}
                    value={type}
                    onChange={(e) => setType(e.target.value as WorkOrderType | '')}
                    className="sm:w-auto sm:min-w-36"
                  >
                    <option value="">{t('allTypes')}</option>
                    {WORK_ORDER_TYPES.map((k) => (
                      <option key={k} value={k}>
                        {tw(`type.${k}`)}
                      </option>
                    ))}
                  </Select>
                  {(staff.data?.length ?? 0) > 0 && (
                    <Select
                      aria-label={t('responsible')}
                      value={responsible}
                      onChange={(e) => setResponsible(e.target.value)}
                      className="sm:w-auto sm:max-w-60 sm:min-w-40"
                    >
                      <option value="">{t('allResponsible')}</option>
                      {staff.data!.map((s) => (
                        <option key={s.id} value={s.id}>
                          {fullName(s)}
                        </option>
                      ))}
                    </Select>
                  )}
                  {tab === 'ON_HOLD' && (
                    <Select
                      aria-label={t('holdReason')}
                      value={hold}
                      onChange={(e) => setHold(e.target.value as HoldReason | '')}
                      className="sm:w-auto sm:min-w-40"
                    >
                      <option value="">{t('allHoldReasons')}</option>
                      {HOLD_REASONS.map((k) => (
                        <option key={k} value={k}>
                          {tw(`hold.${k}`)}
                        </option>
                      ))}
                    </Select>
                  )}
                  <div className="relative sm:ms-auto sm:w-80">
                    <Search
                      className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted"
                      aria-hidden
                    />
                    <Input
                      value={q}
                      onChange={(e) => setQ(e.target.value)}
                      placeholder={t('search')}
                      aria-label={t('search')}
                      className="ps-9"
                      type="search"
                    />
                  </div>
                </div>
              )}
            </div>
          }
          leading={
            <MobileTabSelect
              label={t('tabs')}
              value={tab}
              onChange={setTab}
              tabs={visibleTabs.map((k) => ({ key: k, label: t(`tab.${k}`), count: countOf(k), tone: k === 'overdue' ? ('danger' as const) : undefined }))}
            />
          }
          search={tab !== 'quotes' ? { value: q, onChange: setQ, placeholder: t('search') } : undefined}
          chips={tab !== 'quotes' ? chips : []}
          onClear={() => {
            setType('');
            setResponsible('');
            setHold('');
          }}
        >
          {tab !== 'quotes' && (
            <>
              <Field label={t('type')}>
                {(id) => (
                  <Select id={id} value={type} onChange={(e) => setType(e.target.value as WorkOrderType | '')} className="h-11">
                    <option value="">{t('allTypes')}</option>
                    {WORK_ORDER_TYPES.map((k) => (
                      <option key={k} value={k}>
                        {tw(`type.${k}`)}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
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
        {tab !== 'quotes' && list.isError && list.data && <LoadError compact error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />}
        {tab === 'quotes' ? (
          <PendingQuotes />
        ) : list.isLoading ? (
          <div className="flex flex-col gap-3 p-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-16" />
            ))}
          </div>
        ) : list.isError && !list.data ? (
          <LoadError error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<HardHat className="size-8" />}
            title={query || type || responsible ? t('emptySearch') : t('empty')}
          />
        ) : (
          <>
            <ul className="divide-y divide-line">
              {rows.map((r) => (
                <Row key={r.id} r={r} menu={menu} />
              ))}
            </ul>
            {list.hasNextPage && (
              <div className="border-t border-line p-3 text-center">
                <Button
                  variant="ghost"
                  loading={list.isFetchingNextPage}
                  onClick={() => list.fetchNextPage()}
                >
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
