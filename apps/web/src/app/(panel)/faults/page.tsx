'use client';
import { SavedViews } from '@/components/saved-views';
import { FAULT_CAUSES, FAULT_TABS } from '@artlift/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { BarChart3, Plus, Search, TriangleAlert, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useDeferredValue, useEffect, useState } from 'react';
import { FaultFlags, FaultStatusBadge } from '@/components/faults/badges';
import { FaultTargetBadge } from '@/components/faults/target-badge';
import { useFaultMenu } from '@/components/faults/fault-menu';
import { Button, LinkButton } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { FilterBar, MobileTabSelect, type FilterChip } from '@/components/ui/mobile-filters';
import { useDesktopScreen } from '@/components/ui/accordion';
import { ActionsTh, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { ExportButton } from '@/components/reports/parts';
import { LoadError } from '@/components/ui/load-error';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { fullName, useDate } from '@/lib/format';
import type { FaultRow } from '@/lib/faults';
import { elevatorLabel } from '@/lib/maintenance';
import { useCan } from '@/lib/session';
import { FAULT_STATUS_TONE } from '@/lib/status-tones';
import type { Page, StaffRef } from '@/lib/types';

type ListResponse = Page<FaultRow> & { counts: { OPEN: number; ASSIGNED: number; IN_PROGRESS: number; TRAPPED?: number; URGENT?: number; AWAITING_PARTS?: number; ELEVATORS_WAITING_PARTS?: number } };
const BAND_STATUSES = ['OPEN', 'ASSIGNED', 'IN_PROGRESS'] as const;
type BandStatus = (typeof BAND_STATUSES)[number];
type Tab = (typeof FAULT_TABS)[number];

function FaultsList() {
  const t = useTranslations('faults');
  const tc = useTranslations('common');
  const can = useCan();
  const d = useDate();
  const menu = useFaultMenu();
  const desktop = useDesktopScreen();
  // Adresten gelen süzgeçler ("En çok arıza" satırı: asansör + dönem + yalnız sayıma girenler).
  const params = useSearchParams();
  const [tab, setTab] = useState<Tab>(() => ((FAULT_TABS as readonly string[]).includes(params.get('tab') ?? '') ? (params.get('tab') as Tab) : 'open'));
  const [elevatorId, setElevatorId] = useState(params.get('elevatorId') ?? '');
  const [counted, setCounted] = useState(params.get('counted') === 'true');
  const [from, setFrom] = useState(params.get('from') ?? '');
  const [to, setTo] = useState(params.get('to') ?? '');
  const [cause, setCause] = useState(params.get('cause') ?? '');
  const [awaitingParts, setAwaitingParts] = useState(params.get('awaitingParts') === 'true');
  // Ar-Ge tur 8: "Gecikenler" (açık, sahaya varılmamış, hedef süresi geçmiş); adreste kalır.
  const [overdue, setOverdue] = useState(params.get('overdue') === 'true');
  const dateOk = (v: string) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v);
  // Süzgeçler adreste de tutulur: kayda girip geri dönünce kaybolmaz (kullanıcı denemesi 18.12).
  const [tech, setTech] = useState(params.get('assigneeId') ?? '');
  const [region, setRegion] = useState(params.get('region') ?? '');
  const [trapped, setTrapped] = useState(params.get('trapped') === 'true');
  const [urgent, setUrgent] = useState(params.get('urgent') === 'true');
  const [status, setStatus] = useState<BandStatus | ''>(() => ((BAND_STATUSES as readonly string[]).includes(params.get('status') ?? '') ? (params.get('status') as BandStatus) : ''));
  const [q, setQ] = useState(params.get('q') ?? '');
  const query = useDeferredValue(q.trim());
  const staff = useQuery({ queryKey: ['staff-options'], queryFn: () => api<(StaffRef & { field?: boolean })[]>('/elevators/staff-options'), staleTime: 60_000 });
  // 24.12.2026 denetim (ekran-masaustu-saha-12): süzgeçte yalnız saha personeli (seçili kişi her zaman listede kalır).
  const techOptions = staff.data?.filter((s) => s.field !== false || s.id === tech);
  const regions = useQuery({ queryKey: ['regions'], queryFn: () => api<{ region: string; count: number }[]>('/buildings/regions'), staleTime: 60_000 });
  const list = useInfiniteQuery({
    queryKey: ['faults', 'list', tab, status, tech, region, trapped, urgent, query, elevatorId, counted, from, to, cause, awaitingParts, overdue],
    queryFn: ({ pageParam }) => {
      const p = filters();
      p.set('limit', '100');
      if (pageParam) p.set('cursor', pageParam);
      return api<ListResponse>(`/faults?${p}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: 30_000,
  });
  /** Ekrandaki süzgeçler (liste ve Excel aynı süzgeci kullanır). */
  function filters() {
    const p = new URLSearchParams({ tab });
    if (status && tab === 'open') p.set('status', status);
    if (tech) p.set('assigneeId', tech);
    if (region) p.set('region', region);
    if (trapped) p.set('trapped', 'true');
    if (urgent) p.set('urgent', 'true');
    if (elevatorId) p.set('elevatorId', elevatorId);
    if (counted) p.set('counted', 'true');
    if (from && dateOk(from)) p.set('from', from);
    if (to && dateOk(to)) p.set('to', to);
    if (cause) p.set('cause', cause);
    if (awaitingParts) p.set('awaitingParts', 'true');
    if (overdue) p.set('overdue', 'true');
    if (query) p.set('q', query);
    return p;
  }
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const counts = list.data?.pages[0]?.counts;
  useEffect(() => {
    const p = filters();
    if (p.get('tab') === 'open') p.delete('tab');
    // Sıra farkı önemsiz: aynı süzgeçse adres olduğu gibi kalır (paylaşılan bağlantı bozulmaz).
    const norm = (x: URLSearchParams) => [...x.entries()].map(([k, v]) => `${k}=${v}`).sort().join('&');
    const cur = new URLSearchParams(window.location.search);
    if (cur.get('tab') === 'open') cur.delete('tab');
    if (norm(p) !== norm(cur)) window.history.replaceState(window.history.state, '', p.size ? `?${p}` : window.location.pathname);
  }, [tab, status, tech, region, trapped, urgent, query, elevatorId, counted, from, to, cause, awaitingParts, overdue]);
  const tm = useTranslations('common.mobileFilters');
  const techRef = staff.data?.find((s) => s.id === tech);
  const chips: FilterChip[] = [
    ...(tech ? [{ key: 'tech', label: `${t('filter.technician')}: ${techRef ? fullName(techRef) : '…'}`, onRemove: () => setTech('') }] : []),
    ...(region ? [{ key: 'region', label: `${t('filter.region')}: ${region}`, onRemove: () => setRegion('') }] : []),
    ...(cause ? [{ key: 'cause', label: `${t('filter.cause')}: ${cause === 'NONE' ? t('filter.causeNone') : t(`cause.${cause as (typeof FAULT_CAUSES)[number]}`)}`, onRemove: () => setCause('') }] : []),
    ...(trapped ? [{ key: 'trapped', label: t('filter.trapped'), onRemove: () => setTrapped(false) }] : []),
    ...(urgent ? [{ key: 'urgent', label: t('filter.urgent'), onRemove: () => setUrgent(false) }] : []),
    ...(awaitingParts ? [{ key: 'parts', label: t('filter.awaitingParts'), onRemove: () => setAwaitingParts(false) }] : []),
    ...(overdue ? [{ key: 'overdue', label: t('filter.overdue'), onRemove: () => setOverdue(false) }] : []),
    ...(from ? [{ key: 'from', label: `${t('filter.from')}: ${from}`, onRemove: () => setFrom('') }] : []),
    ...(to ? [{ key: 'to', label: `${t('filter.to')}: ${to}`, onRemove: () => setTo('') }] : []),
    ...(elevatorId || counted
      ? [
          {
            key: 'elevator',
            label: [elevatorId ? (rows[0] && rows[0].elevator.id === elevatorId ? elevatorLabel(rows[0].elevator) : t('filter.oneElevator')) : '', counted ? t('filter.counted') : ''].filter(Boolean).join(' · '),
            onRemove: () => {
              setElevatorId('');
              setCounted(false);
            },
          },
        ]
      : []),
  ];
  /** Banttaki sayılar açık arızalar içindir: seçilince "Açık" sekmesine geçilir; seçili olana yeniden basmak süzgeci kaldırır. */
  const pick = (fn: () => void) => {
    setTab('open');
    fn();
  };
  const n = (v: number | undefined) => (counts ? (v ?? 0) : '–');

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        icon={<TriangleAlert />}
        title={t('title')}
        description={t('description')}
        stats={[
          {
            key: 'trapped',
            label: t('band.trapped'),
            value: n(counts?.TRAPPED),
            tone: 'danger',
            alert: !!counts?.TRAPPED,
            active: trapped,
            onClick: () => pick(() => setTrapped(!trapped)),
          },
          {
            key: 'urgent',
            label: t('band.urgent'),
            value: n(counts?.URGENT),
            tone: 'warning',
            active: urgent,
            onClick: () => pick(() => setUrgent(!urgent)),
          },
          ...BAND_STATUSES.map((st) => ({
            key: st,
            label: t(`countLabel.${st}`),
            value: n(counts?.[st]),
            tone: FAULT_STATUS_TONE[st],
            active: tab === 'open' && status === st,
            onClick: () => pick(() => setStatus(status === st ? '' : st)),
          })),
          {
            key: 'parts',
            label: t('band.awaitingParts'),
            value: n(counts?.AWAITING_PARTS),
            tone: 'neutral',
            active: awaitingParts,
            onClick: () => pick(() => setAwaitingParts(!awaitingParts)),
          },
          // Parça bekleyen asansör yoksa kutucuk gizli (ana sayfadaki kart gibi; Cenk 18.12).
          ...(counts?.ELEVATORS_WAITING_PARTS
            ? [
                {
                  key: 'elevatorsWaitingParts',
                  label: t('band.elevatorsWaitingParts'),
                  value: n(counts.ELEVATORS_WAITING_PARTS),
                  tone: 'warning' as const,
                  href: '/elevators?runState=WAITING_PARTS',
                },
              ]
            : []),
        ]}
        actions={
          <>
            <ExportButton reportKey="faults" query={filters} />
            <LinkButton href="/faults/stats" variant="secondary">
              <BarChart3 className="size-4" aria-hidden />
              {t('statsLink')}
            </LinkButton>
            {can('fault.open') && (
              <LinkButton href="/faults/new">
                <Plus className="size-4" aria-hidden />
                {t('new')}
              </LinkButton>
            )}
          </>
        }
      />
      {/* Denetim 24.12.2026 (urun-33): kayıtlı görünümler */}
      <SavedViews path="/faults" />
      <Card>
        <FilterBar
          desktop={
            <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
              <div className="flex gap-1 rounded-lg bg-canvas p-1" role="tablist">
                {FAULT_TABS.map((k) => (
                  <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn('h-8 rounded-md px-3 text-sm font-medium', tab === k ? 'bg-surface shadow-sm' : 'text-muted')}>
                    {t(`tab.${k}`)}
                  </button>
                ))}
              </div>
              <div className="relative min-w-52 flex-1 lg:min-w-[21rem]">
                <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
                <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search')} aria-label={t('search')} className="h-9 ps-9" />
              </div>
              <Select aria-label={t('filter.technician')} value={tech} onChange={(e) => setTech(e.target.value)} className="h-9 w-auto! max-w-52 text-sm">
                <option value="">
                  {t('filter.technician')}: {tc('all')}
                </option>
                {techOptions?.map((s) => (
                  <option key={s.id} value={s.id}>
                    {fullName(s)}
                  </option>
                ))}
              </Select>
              <Select aria-label={t('filter.region')} value={region} onChange={(e) => setRegion(e.target.value)} className="h-9 w-auto! max-w-52 text-sm">
                <option value="">
                  {t('filter.region')}: {tc('all')}
                </option>
                {regions.data?.map((r) => (
                  <option key={r.region} value={r.region}>
                    {r.region}
                  </option>
                ))}
              </Select>
              <label className="flex h-9 items-center gap-2 rounded-lg border border-line px-3 text-sm">
                <input type="checkbox" checked={trapped} onChange={(e) => setTrapped(e.target.checked)} className="size-4 accent-[var(--color-danger)]" />
                {t('filter.trapped')}
              </label>
              <label className="flex h-9 items-center gap-2 rounded-lg border border-line px-3 text-sm">
                <input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} className="size-4 accent-[var(--color-warning)]" />
                {t('filter.urgent')}
              </label>
              <label className="flex h-9 items-center gap-2 rounded-lg border border-line px-3 text-sm">
                <input type="checkbox" checked={awaitingParts} onChange={(e) => setAwaitingParts(e.target.checked)} className="size-4 accent-[var(--color-warning)]" />
                {t('filter.awaitingParts')}
              </label>
              <label className="flex h-9 items-center gap-2 rounded-lg border border-line px-3 text-sm">
                <input type="checkbox" checked={overdue} onChange={(e) => setOverdue(e.target.checked)} className="size-4 accent-[var(--color-danger)]" data-testid="filter-overdue" />
                {t('filter.overdue')}
              </label>
              <Select aria-label={t('filter.cause')} value={cause} onChange={(e) => setCause(e.target.value)} className="h-9 w-auto! max-w-52 text-sm">
                <option value="">
                  {t('filter.cause')}: {tc('all')}
                </option>
                {FAULT_CAUSES.map((c) => (
                  <option key={c} value={c}>
                    {t(`cause.${c}`)}
                  </option>
                ))}
                <option value="NONE">{t('filter.causeNone')}</option>
              </Select>
              <label className="flex h-9 items-center gap-2 text-sm text-muted">
                {t('filter.from')}
                <Input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="h-9 w-auto! text-sm" />
              </label>
              <label className="flex h-9 items-center gap-2 text-sm text-muted">
                {t('filter.to')}
                <Input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="h-9 w-auto! text-sm" />
              </label>
              {(elevatorId || counted) && (
                <span className="inline-flex h-9 items-center gap-1 rounded-lg bg-brand-soft ps-3 pe-1 text-sm text-brand-strong">
                  {elevatorId ? (rows[0] && rows[0].elevator.id === elevatorId ? elevatorLabel(rows[0].elevator) : t('filter.oneElevator')) : ''}
                  {counted ? ` · ${t('filter.counted')}` : ''}
                  <button
                    type="button"
                    aria-label={t('filter.clearElevator')}
                    onClick={() => {
                      setElevatorId('');
                      setCounted(false);
                    }}
                    className="flex size-7 items-center justify-center rounded-md hover:bg-surface"
                  >
                    <X className="size-4" aria-hidden />
                  </button>
                </span>
              )}
            </div>
          }
          leading={<MobileTabSelect label={tm('view')} value={tab} onChange={setTab} tabs={FAULT_TABS.map((k) => ({ key: k, label: t(`tab.${k}`) }))} />}
          search={{ value: q, onChange: setQ, placeholder: t('search') }}
          chips={chips}
          onClear={() => {
            setTech('');
            setRegion('');
            setTrapped(false);
            setUrgent(false);
            setAwaitingParts(false);
            setOverdue(false);
            setCause('');
            setFrom('');
            setTo('');
            setElevatorId('');
            setCounted(false);
          }}
        >
          <Field label={t('filter.technician')}>
            {(id) => (
              <Select id={id} value={tech} onChange={(e) => setTech(e.target.value)} className="h-11">
                <option value="">{tc('all')}</option>
                {techOptions?.map((s) => (
                  <option key={s.id} value={s.id}>
                    {fullName(s)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('filter.region')}>
            {(id) => (
              <Select id={id} value={region} onChange={(e) => setRegion(e.target.value)} className="h-11">
                <option value="">{tc('all')}</option>
                {regions.data?.map((r) => (
                  <option key={r.region} value={r.region}>
                    {r.region}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('filter.cause')}>
            {(id) => (
              <Select id={id} value={cause} onChange={(e) => setCause(e.target.value)} className="h-11">
                <option value="">{tc('all')}</option>
                {FAULT_CAUSES.map((c) => (
                  <option key={c} value={c}>
                    {t(`cause.${c}`)}
                  </option>
                ))}
                <option value="NONE">{t('filter.causeNone')}</option>
              </Select>
            )}
          </Field>
          <div className="flex flex-col divide-y divide-line rounded-lg border border-line">
            {(
              [
                ['trapped', trapped, setTrapped, 'accent-[var(--color-danger)]'],
                ['urgent', urgent, setUrgent, 'accent-[var(--color-warning)]'],
                ['awaitingParts', awaitingParts, setAwaitingParts, 'accent-[var(--color-warning)]'],
                ['overdue', overdue, setOverdue, 'accent-[var(--color-danger)]'],
              ] as const
            ).map(([k, on, set, accent]) => (
              <label key={k} className="flex min-h-12 items-center gap-3 px-3 text-[15px]">
                <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} className={cn('size-5', accent)} />
                {t(`filter.${k}`)}
              </label>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('filter.from')}>
              {(id) => <Input id={id} type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="h-11" />}
            </Field>
            <Field label={t('filter.to')}>
              {(id) => <Input id={id} type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="h-11" />}
            </Field>
          </div>
        </FilterBar>
        {list.data && (elevatorId || from || to || cause || awaitingParts || overdue) && (
          <p className="border-b border-line px-4 py-2 text-[13px] text-muted" data-testid="fault-count">
            {t('filteredCount', { count: rows.length, more: list.hasNextPage ? '+' : '' })}
          </p>
        )}
        {list.isError && list.data && <LoadError compact error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />}
        {list.isLoading ? (
          <div className="flex flex-col gap-3 p-4">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </div>
        ) : list.isError && !list.data ? (
          <LoadError error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState icon={<TriangleAlert className="size-8" />} title={tab === 'open' ? t('emptyOpen') : t('empty')} />
        ) : desktop ? (
          // 24.12.2026 denetim (ekran-masaustu-saha-17): bilgisayarda (1280 px ve üstü) tablo; telefon ve tablette kart satırları.
          <table className="w-full text-sm" data-testid="fault-table">
            <thead>
              <tr className="border-b border-line text-start text-xs text-muted">
                {(['elevator', 'status', 'description', 'technician', 'region', 'opened'] as const).map((k) => (
                  <th key={k} scope="col" className={cn('px-3 py-2.5 text-start font-medium first:ps-4', k === 'region' && 'max-2xl:hidden', k === 'status' && 'w-[32%]')}>
                    {t(`col.${k}`)}
                  </th>
                ))}
                <ActionsTh className="w-10" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((f) => (
                <tr key={f.id} {...menu.bind(f)} className={cn('relative align-top hover:bg-canvas/60', f.trapped && f.status !== 'RESOLVED' && 'bg-danger-soft')}>
                  <td className={cn('px-3 py-3 ps-4', f.urgent && !f.trapped && f.status !== 'RESOLVED' && f.status !== 'CANCELLED' && 'shadow-[inset_4px_0_0_var(--color-warning)]')}>
                    <Link href={`/faults/${f.id}`} className="font-medium after:absolute after:inset-0">
                      {elevatorLabel(f.elevator)}
                    </Link>
                    <span className="block font-mono text-xs text-muted">{f.number}</span>
                  </td>
                  <td className="px-3 py-3">
                    <span className="flex flex-wrap items-center gap-1">
                      <FaultStatusBadge status={f.status} />
                      <FaultFlags f={f} />
                      <FaultTargetBadge f={f} />
                    </span>
                  </td>
                  <td className="max-w-72 px-3 py-3">
                    <span className="line-clamp-2" title={f.description}>
                      {f.description}
                    </span>
                  </td>
                  <td className={cn('px-3 py-3', !f.assignee && 'text-muted')}>{f.assignee ? fullName(f.assignee) : t('unassigned')}</td>
                  <td className="px-3 py-3 text-muted max-2xl:hidden">{f.elevator.building.region ?? '—'}</td>
                  <td className="px-3 py-3 whitespace-nowrap text-muted">{d.relative(f.createdAt)}</td>
                  <td className="relative z-10 py-1.5 pe-2">{menu.button(f)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((f) => (
              <li key={f.id} {...menu.bind(f)} className={cn('flex items-center hover:bg-canvas/60', f.trapped && f.status !== 'RESOLVED' && 'bg-danger-soft', f.urgent && !f.trapped && f.status !== 'RESOLVED' && f.status !== 'CANCELLED' && 'border-s-4 border-s-warning')}>
                <Link href={`/faults/${f.id}`} className={cn('flex min-w-0 flex-1 items-center gap-3 py-3 ps-4 pe-1')}>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{elevatorLabel(f.elevator)}</span>
                      <FaultStatusBadge status={f.status} />
                      <FaultFlags f={f} />
                      <FaultTargetBadge f={f} />
                    </span>
                    <span className="mt-0.5 block truncate text-sm">{f.description}</span>
                    <span className="block text-xs text-muted">
                      {[f.number, f.elevator.building.region, f.assignee ? fullName(f.assignee) : t('unassigned')].filter(Boolean).join(' · ')} · {d.relative(f.createdAt)}
                    </span>
                  </span>
                </Link>
                {menu.button(f, 'me-2')}
              </li>
            ))}
          </ul>
        )}
        {menu.element}
        {list.hasNextPage && (
          <div className="border-t border-line p-3 text-center">
            <Button variant="ghost" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
              {tc('loadMore')}
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}

export default function FaultsPage() {
  return (
    <Suspense>
      <FaultsList />
    </Suspense>
  );
}
