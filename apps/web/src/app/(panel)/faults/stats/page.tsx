'use client';
import { ProblemElevatorsTabs } from '@/components/section-tabs';
import { FAULT_STATS_PERIODS, type FaultStatsPeriod } from '@artlift/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  BarChart3,
  ChevronDown,
  SlidersHorizontal,
  Building2,
  ChevronLeft,
  ChevronRight,
  Columns3,
  CircleAlert,
  Search,
  Siren,
  TriangleAlert,
  UserX,
  X,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useDeferredValue, useState, type ReactNode } from 'react';
import { RunStateBadge } from '@/components/faults/badges';
import { BackLink } from '@/components/registry/back-link';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { Badge, Card, EmptyState, PageHeader, Skeleton, StatTile } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import {
  faultListHref,
  type BuildingStatsRow,
  type ElevatorStatsRow,
  type FaultStatsPage,
} from '@/lib/fault-stats';
import { fullName, useDate } from '@/lib/format';
import { todayIso, useDay } from '@/lib/quotes';
import type { Page, StaffRef } from '@/lib/types';
import { ExportButton } from '@/components/reports/parts';

const LIMIT = 50;
type SortKey =
  | 'name'
  | 'building'
  | 'customer'
  | 'region'
  | 'total'
  | 'trapped'
  | 'ordinary'
  | 'extraordinary'
  | 'userError'
  | 'open'
  | 'lastFaultAt';
const TEXT_SORTS: SortKey[] = ['name', 'building', 'customer', 'region'];

/** Cari arama: yazdıkça eşleşenler listelenir, seçilen ad kutuda kalır. */
function CustomerFilter({
  value,
  name,
  onChange,
}: {
  value: string;
  name: string;
  onChange: (id: string, name: string) => void;
}) {
  const t = useTranslations('faultStats.filter');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const query = useDeferredValue(q.trim());
  const found = useQuery({
    queryKey: ['customers', 'pick', query],
    queryFn: () =>
      api<Page<{ id: string; name: string }>>(
        `/customers?limit=10${query ? `&q=${encodeURIComponent(query)}` : ''}`,
      ),
    enabled: open,
    staleTime: 30_000,
  });
  if (value)
    return (
      <div className="flex h-10 items-center gap-2 rounded-lg border border-line bg-canvas ps-3 pe-1 text-sm">
        <span className="min-w-0 flex-1 truncate">{name || '…'}</span>
        <button
          type="button"
          aria-label={t('clearCustomer')}
          onClick={() => onChange('', '')}
          className="flex size-8 items-center justify-center rounded-md text-muted hover:bg-surface hover:text-ink"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
    );
  return (
    <div className="relative">
      <Search
        className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted"
        aria-hidden
      />
      <Input
        type="search"
        aria-label={t('customer')}
        placeholder={t('customerSearch')}
        value={q}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        className="ps-9"
        autoComplete="off"
      />
      {open && !!found.data?.items.length && (
        <ul className="absolute inset-x-0 top-full z-20 mt-1 max-h-64 overflow-y-auto rounded-lg border border-line bg-surface shadow-lg">
          {found.data.items.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChange(c.id, c.name);
                  setQ('');
                  setOpen(false);
                }}
                className="block min-h-11 w-full px-3 py-2 text-start text-sm hover:bg-canvas focus-visible:bg-canvas focus-visible:outline-none"
              >
                {c.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SortHeader({
  k,
  sort,
  dir,
  onSort,
  children,
  end,
  className,
}: {
  k: SortKey;
  sort: SortKey;
  dir: 'asc' | 'desc';
  onSort: (k: SortKey) => void;
  children: ReactNode;
  end?: boolean;
  className?: string;
}) {
  const active = sort === k;
  return (
    <th
      scope="col"
      aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={cn('px-3 py-2.5 font-medium whitespace-nowrap', end ? 'text-end' : 'text-start', className)}
    >
      <button
        type="button"
        onClick={() => onSort(k)}
        className={cn(
          'inline-flex items-center gap-1 rounded hover:text-ink',
          active ? 'text-ink' : 'text-muted',
          end && 'flex-row-reverse',
        )}
      >
        {children}
        {active ? (
          dir === 'asc' ? (
            <ArrowUp className="size-3.5" aria-hidden />
          ) : (
            <ArrowDown className="size-3.5" aria-hidden />
          )
        ) : (
          <span className="size-3.5" />
        )}
      </button>
    </th>
  );
}

/**
 * Ek istekler 1 — B.2 "Tümünü göster": tüm asansörlerin (veya binaya göre toplanmış) arıza sayıları. Dönem ve
 * süzgeçler adreste tutulur (geri gelince kaybolmaz). Satır, o asansörün o dönemdeki arıza listesini açar.
 */
function FaultStats() {
  const t = useTranslations('faultStats');
  const tc = useTranslations('common');
  const day = useDay();
  const dt = useDate();
  const params = useSearchParams();
  const router = useRouter();
  const get = (k: string) => params.get(k) ?? '';
  const period = (FAULT_STATS_PERIODS as readonly string[]).includes(get('period'))
    ? (get('period') as FaultStatsPeriod)
    : '3m';
  const groupBy = get('groupBy') === 'building' ? 'building' : 'elevator';
  const sort = (get('sort') || 'total') as SortKey;
  const dir = (get('dir') || (TEXT_SORTS.includes(sort) ? 'asc' : 'desc')) as 'asc' | 'desc';
  const offset = Math.max(0, Number(get('offset')) || 0);
  const [customerName, setCustomerName] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  // Tablet (768-1279): tabloda en önemli sütunlar görünür, kalanı "Tüm sütunlar" ile açılır (ekran-tablet-15).
  const [allCols, setAllCols] = useState(false);
  const extra = allCols ? undefined : 'max-xl:hidden';
  const pin = 'sticky start-0 z-[1] shadow-[1px_0_0_var(--color-line)]';
  const activeFilters = [
    'region',
    'customerId',
    'buildingId',
    'technicianId',
    'trappedOnly',
    'includeArchived',
    'hideZero',
  ].filter((k) => !!params.get(k)).length;

  const setParams = (patch: Record<string, string | null>, keepOffset = false) => {
    const p = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === '' || v === 'false') p.delete(k);
      else p.set(k, v);
    }
    if (!keepOffset) p.delete('offset');
    const s = p.toString();
    router.replace(s ? `/faults/stats?${s}` : '/faults/stats', { scroll: false });
  };
  const onSort = (k: SortKey) =>
    setParams({
      sort: k,
      dir: sort === k ? (dir === 'asc' ? 'desc' : 'asc') : TEXT_SORTS.includes(k) ? 'asc' : 'desc',
    });

  const custom = period === 'custom';
  const from = get('from');
  const to = get('to');
  const customReady =
    !custom || (/^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) && from <= to);

  const query = new URLSearchParams({
    period,
    groupBy,
    sort,
    dir,
    offset: String(offset),
    limit: String(LIMIT),
  });
  if (custom) {
    query.set('from', from);
    query.set('to', to);
  }
  for (const k of ['region', 'customerId', 'buildingId', 'technicianId']) if (get(k)) query.set(k, get(k));
  for (const k of ['trappedOnly', 'includeArchived', 'hideZero']) if (get(k) === 'true') query.set(k, 'true');

  const stats = useQuery({
    queryKey: ['fault-stats', 'list', query.toString()],
    queryFn: () => api<FaultStatsPage>(`/faults/stats/elevators?${query}`),
    enabled: customReady,
    placeholderData: keepPreviousData,
  });
  const regions = useQuery({
    queryKey: ['regions'],
    queryFn: () => api<{ region: string; count: number }[]>('/buildings/regions'),
    staleTime: 60_000,
  });
  const staff = useQuery({
    queryKey: ['staff-options'],
    queryFn: () => api<StaffRef[]>('/elevators/staff-options'),
    staleTime: 60_000,
  });
  const customerId = get('customerId');
  const customer = useQuery({
    queryKey: ['customer', customerId],
    queryFn: () => api<{ id: string; name: string }>(`/customers/${customerId}`),
    enabled: !!customerId && !customerName,
  });
  const buildings = useQuery({
    queryKey: ['buildings', 'of', customerId],
    queryFn: () =>
      api<Page<{ id: string; name: string }>>(`/buildings?customerId=${customerId}&limit=200&archived=all`),
    enabled: !!customerId,
    staleTime: 60_000,
  });

  const data = stats.data;
  const p = data?.period;
  const n = (v: number, tone?: 'danger' | 'warning') => (
    <span
      className={cn(
        'tabular-nums',
        v === 0
          ? 'text-muted'
          : tone === 'danger'
            ? 'font-semibold text-danger'
            : tone === 'warning'
              ? 'font-medium text-warning'
              : '',
      )}
    >
      {v}
    </span>
  );

  return (
    <div className="flex flex-col gap-6">
      <div>
        <BackLink href="/faults">{t('back')}</BackLink>
        <ProblemElevatorsTabs />
        <PageHeader
          icon={<BarChart3 />}
          title={t('title')}
          description={t('description')}
          actions={<ExportButton reportKey="fault-stats" query={() => query} disabled={!customReady} />}
        />
      </div>

      <Card className="flex flex-col gap-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-end gap-3">
          <div
            role="radiogroup"
            aria-label={t('period.label')}
            className="flex flex-wrap gap-1 rounded-lg bg-canvas p-1"
          >
            {FAULT_STATS_PERIODS.map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={period === k}
                onClick={() =>
                  setParams(
                    k === 'custom'
                      ? { period: k, from: from || p?.from || todayIso(), to: to || p?.to || todayIso() }
                      : { period: k === '3m' ? null : k, from: null, to: null },
                  )
                }
                className={cn(
                  'h-9 rounded-md px-3 text-sm font-medium',
                  period === k ? 'bg-surface shadow-sm' : 'text-muted hover:text-ink',
                )}
              >
                {t(`period.${k}`)}
              </button>
            ))}
          </div>
          {custom && (
            <div className="flex flex-wrap items-end gap-2">
              <Field label={t('filter.from')}>
                {(id) => (
                  <Input
                    id={id}
                    type="date"
                    value={from}
                    onChange={(e) => setParams({ from: e.target.value })}
                    className="w-40!"
                  />
                )}
              </Field>
              <Field label={t('filter.to')}>
                {(id) => (
                  <Input
                    id={id}
                    type="date"
                    value={to}
                    onChange={(e) => setParams({ to: e.target.value })}
                    className="w-40!"
                  />
                )}
              </Field>
            </div>
          )}
          <div className="flex-1" />
          <Button
            variant={groupBy === 'building' ? 'primary' : 'secondary'}
            aria-pressed={groupBy === 'building'}
            onClick={() =>
              setParams({ groupBy: groupBy === 'building' ? null : 'building', sort: null, dir: null })
            }
          >
            <Building2 className="size-4" aria-hidden />
            {t('groupByBuilding')}
          </Button>
        </div>
        {custom && !customReady && <p className="text-[0.8125rem] text-danger">{t('filter.badRange')}</p>}
        {/* Telefonda süzgeçler açılır-kapanır: liste ekranın altında kaybolmasın. */}
        <Button
          variant="ghost"
          className="h-11 justify-start px-0 sm:hidden"
          aria-expanded={filtersOpen}
          aria-controls="stats-filters"
          onClick={() => setFiltersOpen((o) => !o)}
        >
          <SlidersHorizontal className="size-4" aria-hidden />
          {activeFilters ? t('filter.toggleCount', { count: activeFilters }) : t('filter.toggle')}
          <ChevronDown
            className={cn('size-4 transition-transform', filtersOpen && 'rotate-180')}
            aria-hidden
          />
        </Button>
        <div id="stats-filters" className={cn('flex-col gap-4 sm:flex', filtersOpen ? 'flex' : 'hidden')}>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label={t('filter.region')}>
              {(id) => (
                <Select id={id} value={get('region')} onChange={(e) => setParams({ region: e.target.value })}>
                  <option value="">{tc('all')}</option>
                  {regions.data?.map((r) => (
                    <option key={r.region} value={r.region}>
                      {r.region}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium">{t('filter.customer')}</span>
              <CustomerFilter
                value={customerId}
                name={customerName || customer.data?.name || ''}
                onChange={(id, name) => {
                  setCustomerName(name);
                  setParams({ customerId: id, buildingId: null });
                }}
              />
            </div>
            <Field label={t('filter.building')} hint={!customerId ? t('filter.buildingHint') : undefined}>
              {(id, d) => (
                <Select
                  id={id}
                  aria-describedby={d}
                  disabled={!customerId}
                  value={get('buildingId')}
                  onChange={(e) => setParams({ buildingId: e.target.value })}
                >
                  <option value="">{tc('all')}</option>
                  {buildings.data?.items.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t('filter.technician')}>
              {(id) => (
                <Select
                  id={id}
                  value={get('technicianId')}
                  onChange={(e) => setParams({ technicianId: e.target.value })}
                >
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
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {(['trappedOnly', 'includeArchived', 'hideZero'] as const).map((k) => (
              <Checkbox
                key={k}
                label={t(`filter.${k}`)}
                checked={get(k) === 'true'}
                onChange={(e) => setParams({ [k]: e.target.checked ? 'true' : null })}
              />
            ))}
          </div>
        </div>
      </Card>

      {data && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile icon={<TriangleAlert />} tone="brand" label={t('tile.total')} value={data.totals.total} />
          <StatTile
            icon={<Siren />}
            tone="danger"
            alert={data.totals.trapped > 0}
            label={t('tile.trapped')}
            value={data.totals.trapped}
          />
          <StatTile
            icon={<UserX />}
            tone="warning"
            label={t('tile.userError')}
            value={data.totals.userError}
          />
          <StatTile icon={<CircleAlert />} tone="warning" label={t('tile.open')} value={data.totals.open} />
        </div>
      )}

      <Card className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 text-sm sm:px-5">
          <span className="text-muted">{p ? t('range', { from: day(p.from), to: day(p.to) }) : '…'}</span>
          {data && (
            <span className="text-muted">
              {t(groupBy === 'building' ? 'countBuildings' : 'countElevators', { count: data.count })}
            </span>
          )}
        </div>
        {!data ? (
          customReady ? (
            <div className="flex flex-col gap-3 p-4">
              {Array.from({ length: 5 }, (_, i) => (
                <Skeleton key={i} className="h-12" />
              ))}
            </div>
          ) : null
        ) : data.items.length === 0 ? (
          <EmptyState icon={<BarChart3 />} title={t('empty')} />
        ) : (
          <>
            {/* Telefonda kart listesi */}
            <ul className="divide-y divide-line md:hidden" aria-label={t('title')}>
              {data.groupBy === 'elevator'
                ? data.items.map((r) => (
                    <li key={r.elevator.id}>
                      <Link
                        href={faultListHref(r.elevator.id, data.period)}
                        className="flex items-center gap-3 px-4 py-3 active:bg-canvas"
                      >
                        <span className="w-6 shrink-0 text-center text-xs font-semibold text-muted">
                          {r.rank}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{r.elevator.name}</span>
                          <span className="block truncate text-[0.8125rem] text-muted">
                            {r.building.name} · <span className="font-mono">{r.elevator.code}</span>
                          </span>
                          {r.trapped > 0 && (
                            <Badge tone="danger" className="mt-1 h-5 px-1.5">
                              <Siren className="size-3" aria-hidden />
                              {t('trappedCount', { count: r.trapped })}
                            </Badge>
                          )}
                        </span>
                        <span className="text-end text-lg font-semibold tabular-nums">{r.total}</span>
                        <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
                      </Link>
                    </li>
                  ))
                : data.items.map((r) => (
                    <li key={r.building.id}>
                      <Link
                        href={`/buildings/${r.building.id}`}
                        className="flex items-center gap-3 px-4 py-3 active:bg-canvas"
                      >
                        <span className="w-6 shrink-0 text-center text-xs font-semibold text-muted">
                          {r.rank}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{r.building.name}</span>
                          <span className="block truncate text-[0.8125rem] text-muted">
                            {t('elevatorCount', { count: r.elevatorCount })} · {r.customer.name}
                          </span>
                          {r.trapped > 0 && (
                            <Badge tone="danger" className="mt-1 h-5 px-1.5">
                              <Siren className="size-3" aria-hidden />
                              {t('trappedCount', { count: r.trapped })}
                            </Badge>
                          )}
                        </span>
                        <span className="text-end text-lg font-semibold tabular-nums">{r.total}</span>
                        <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
                      </Link>
                    </li>
                  ))}
            </ul>
            {/* Geniş ekranda tablo */}
            <div className="hidden justify-end border-b border-line px-3 py-2 md:flex xl:hidden">
              <Button variant="ghost" size="sm" aria-pressed={allCols} onClick={() => setAllCols((v) => !v)}>
                <Columns3 className="size-4" aria-hidden />
                {allCols ? tc('fewerColumns') : tc('allColumns')}
              </Button>
            </div>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-sm" data-testid="fault-stats-table">
                <thead className="border-b border-line bg-canvas/60 text-xs">
                  <tr>
                    <th scope="col" className="px-3 py-2.5 text-start font-medium text-muted">
                      #
                    </th>
                    {data.groupBy === 'elevator' ? (
                      <>
                        <SortHeader k="name" sort={sort} dir={dir} onSort={onSort} className={cn(pin, 'bg-[color-mix(in_srgb,var(--color-canvas)_60%,var(--color-surface))]')}>
                          {t('col.elevator')}
                        </SortHeader>
                        <SortHeader k="building" sort={sort} dir={dir} onSort={onSort}>
                          {t('col.building')}
                        </SortHeader>
                      </>
                    ) : (
                      <SortHeader k="building" sort={sort} dir={dir} onSort={onSort} className={cn(pin, 'bg-[color-mix(in_srgb,var(--color-canvas)_60%,var(--color-surface))]')}>
                        {t('col.building')}
                      </SortHeader>
                    )}
                    <SortHeader k="customer" sort={sort} dir={dir} onSort={onSort} className={extra}>
                      {t('col.customer')}
                    </SortHeader>
                    <SortHeader k="region" sort={sort} dir={dir} onSort={onSort} className={extra}>
                      {t('col.region')}
                    </SortHeader>
                    {(['total', 'trapped', 'ordinary', 'extraordinary', 'userError', 'open'] as const).map(
                      (k) => (
                        <SortHeader key={k} k={k} sort={sort} dir={dir} onSort={onSort} end className={k === 'ordinary' || k === 'extraordinary' || k === 'userError' ? extra : undefined}>
                          {t(`col.${k}`)}
                        </SortHeader>
                      ),
                    )}
                    <SortHeader k="lastFaultAt" sort={sort} dir={dir} onSort={onSort}>
                      {t('col.lastFaultAt')}
                    </SortHeader>
                    {data.groupBy === 'elevator' && (
                      <>
                        <th
                          scope="col"
                          className={cn('px-3 py-2.5 text-start font-medium whitespace-nowrap text-muted', extra)}
                        >
                          {t('col.technician')}
                        </th>
                        <th
                          scope="col"
                          className="px-3 py-2.5 text-start font-medium whitespace-nowrap text-muted"
                        >
                          {t('col.runState')}
                        </th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.groupBy === 'elevator'
                    ? data.items.map((r: ElevatorStatsRow) => (
                        <tr key={r.elevator.id} className="hover:bg-canvas/60">
                          <td className="px-3 py-2.5 text-muted tabular-nums">{r.rank}</td>
                          <td className={cn('bg-surface px-3 py-2.5', pin)}>
                            <Link
                              href={faultListHref(r.elevator.id, data.period)}
                              className="font-medium text-brand hover:underline"
                            >
                              <span className="font-mono text-xs">{r.elevator.code}</span> {r.elevator.name}
                            </Link>
                            {r.elevator.archived && (
                              <Badge className="ms-1.5 h-5 px-1.5">{tc('archived')}</Badge>
                            )}
                          </td>
                          <td className="px-3 py-2.5">{r.building.name}</td>
                          <td className={cn('px-3 py-2.5', extra)}>{r.customer.name}</td>
                          <td className={cn('px-3 py-2.5 text-muted', extra)}>{r.region ?? '—'}</td>
                          <td className="px-3 py-2.5 text-end font-semibold tabular-nums">{r.total}</td>
                          <td className="px-3 py-2.5 text-end">{n(r.trapped, 'danger')}</td>
                          <td className={cn('px-3 py-2.5 text-end', extra)}>{n(r.ordinary)}</td>
                          <td className={cn('px-3 py-2.5 text-end', extra)}>{n(r.extraordinary)}</td>
                          <td className={cn('px-3 py-2.5 text-end', extra)}>{n(r.userError)}</td>
                          <td className="px-3 py-2.5 text-end">{n(r.open, 'warning')}</td>
                          <td className="px-3 py-2.5 whitespace-nowrap text-muted">
                            {dt.date(r.lastFaultAt)}
                          </td>
                          <td className={cn('px-3 py-2.5 whitespace-nowrap', extra)}>
                            {r.maintenanceTechnician ? fullName(r.maintenanceTechnician) : '—'}
                          </td>
                          <td className="px-3 py-2.5">
                            <RunStateBadge state={r.runState} />
                          </td>
                        </tr>
                      ))
                    : data.items.map((r: BuildingStatsRow) => (
                        <tr key={r.building.id} className="hover:bg-canvas/60">
                          <td className="px-3 py-2.5 text-muted tabular-nums">{r.rank}</td>
                          <td className={cn('bg-surface px-3 py-2.5', pin)}>
                            <Link
                              href={`/buildings/${r.building.id}`}
                              className="font-medium text-brand hover:underline"
                            >
                              {r.building.name}
                            </Link>
                            <span className="ms-1.5 text-xs text-muted">
                              {t('elevatorCount', { count: r.elevatorCount })}
                            </span>
                          </td>
                          <td className={cn('px-3 py-2.5', extra)}>{r.customer.name}</td>
                          <td className={cn('px-3 py-2.5 text-muted', extra)}>{r.region ?? '—'}</td>
                          <td className="px-3 py-2.5 text-end font-semibold tabular-nums">{r.total}</td>
                          <td className="px-3 py-2.5 text-end">{n(r.trapped, 'danger')}</td>
                          <td className={cn('px-3 py-2.5 text-end', extra)}>{n(r.ordinary)}</td>
                          <td className={cn('px-3 py-2.5 text-end', extra)}>{n(r.extraordinary)}</td>
                          <td className={cn('px-3 py-2.5 text-end', extra)}>{n(r.userError)}</td>
                          <td className="px-3 py-2.5 text-end">{n(r.open, 'warning')}</td>
                          <td className="px-3 py-2.5 whitespace-nowrap text-muted">
                            {dt.date(r.lastFaultAt)}
                          </td>
                        </tr>
                      ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        {data && data.count > LIMIT && (
          <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-3 text-sm sm:px-5">
            <Button
              variant="secondary"
              size="sm"
              disabled={offset === 0}
              onClick={() => setParams({ offset: String(Math.max(0, offset - LIMIT)) }, true)}
            >
              <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
              {t('prev')}
            </Button>
            <span className="text-muted tabular-nums">
              {t('pageInfo', {
                from: offset + 1,
                to: Math.min(offset + LIMIT, data.count),
                count: data.count,
              })}
            </span>
            <Button
              variant="secondary"
              size="sm"
              disabled={offset + LIMIT >= data.count}
              onClick={() => setParams({ offset: String(offset + LIMIT) }, true)}
            >
              {t('next')}
              <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}

export default function FaultStatsPage() {
  return (
    <Suspense>
      <FaultStats />
    </Suspense>
  );
}
