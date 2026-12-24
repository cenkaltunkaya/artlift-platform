'use client';
import { SavedViews } from '@/components/saved-views';
import { MAINTENANCE_FLAGS, MAINTENANCE_STATUSES, MAINTENANCE_WHEN, periodOf, type MaintenanceStatus, type MaintenanceWhen } from '@artlift/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { CalendarDays, ChevronLeft, ChevronRight, CircleOff, Search, UserRoundCog, Wrench, X } from 'lucide-react';
import { MaintenanceIcon } from '@/components/icons';
import { useFormatter, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useDeferredValue, useEffect, useState } from 'react';
import { MaintenanceQuickToggles } from '@/components/maintenance/quick-toggles';
import { ReassignButton } from '@/components/staff/reassign-dialog';
import { SortTh } from '@/components/ui/sort-th';
import { useCan } from '@/lib/session';
import { MaintenanceFlags, MaintenanceStatusBadge } from '@/components/maintenance/status';
import { PlanDialog, type PlanMode } from '@/components/maintenance/plan-dialog';
import { SkipDialog } from '@/components/maintenance/skip-dialog';
import { WorkloadCard } from '@/components/maintenance/workload';
import { useMaintenanceMenu } from '@/components/maintenance/maintenance-menu';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { FilterBar, type FilterChip } from '@/components/ui/mobile-filters';
import { Badge, Card, EmptyState, PageHeader, Skeleton, ActionsTh } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { fullName, useDate } from '@/lib/format';
import { elevatorLabel, type MaintenanceRow } from '@/lib/maintenance';
import type { Page, StaffRef } from '@/lib/types';
import { MAINTENANCE_STATUS_TONE } from '@/lib/status-tones';
import { ExportButton } from '@/components/reports/parts';
import { LoadError } from '@/components/ui/load-error';

// Sayılar yalnız ilk sayfada gelir (mimari-08).
type ListResponse = Page<MaintenanceRow> & { period?: string; counts?: Record<MaintenanceStatus, number>; when?: Record<MaintenanceWhen, number> };

function shiftPeriod(p: string, n: number) {
  const [y, m] = p.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

const pickEnum = <T extends string>(all: readonly T[], v: string | null): T | '' => ((all as readonly string[]).includes(v ?? '') ? (v as T) : '');

const WHEN_TONE: Record<MaintenanceWhen, string> = {
  OVERDUE: 'text-danger',
  TODAY: 'text-brand',
  WEEK: 'text-ink',
  UNPLANNED: 'text-warning',
};

/** Planlanan gün: "12 Ara Cum"; geçmiş ve bitmemişse kırmızı "Gecikti". */
function PlannedDay({ m, inline }: { m: MaintenanceRow; inline?: boolean }) {
  const t = useTranslations('maintenance');
  const f = useFormatter();
  // Önceki aydan kalan bakım: ayın adı yazılır ("Kasım bakımı"), her zaman "Gecikti" (saha 19.12, hata 11).
  const carried = m.carriedOver ? (
    <span className="text-xs text-danger">{t('plan.carriedOver', { month: f.dateTime(new Date(`${m.period}-01T00:00:00Z`), { month: 'long', timeZone: 'UTC' }) })}</span>
  ) : null;
  if (!m.plannedDate)
    return m.status === 'COMPLETED' ? (
      <span className="text-muted">—</span>
    ) : m.carriedOver ? (
      <span className={cn('flex items-start gap-1', inline ? 'flex-row items-center gap-2' : 'flex-col')}>
        <Badge tone="danger">{t('plan.overdue')}</Badge>
        {carried}
      </span>
    ) : (
      <span className="text-xs text-warning">{t('plan.none')}</span>
    );
  const label = f.dateTime(new Date(`${m.plannedDate}T00:00:00Z`), { day: 'numeric', month: 'short', weekday: 'short', timeZone: 'UTC' });
  const today = m.status !== 'COMPLETED' && m.plannedDate === new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' });
  return (
    <span className={cn('flex items-start gap-1', inline ? 'flex-row items-center gap-2' : 'flex-col')}>
      <span className={cn('tabular-nums', m.overdue && 'font-medium text-danger', today && 'font-medium text-brand')}>{today ? `${t('plan.when.TODAY')} · ${label}` : label}</span>
      {m.overdue && <Badge tone="danger">{t('plan.overdue')}</Badge>}
      {carried}
    </span>
  );
}

function MaintenanceList() {
  const t = useTranslations('maintenance');
  const tc = useTranslations('common');
  const can = useCan();
  const f = useFormatter();
  const d = useDate();
  const current = periodOf(new Date());
  // Süzgeçler adreste tutulur: kayda girip geri dönünce kaybolmaz; yönetim paneli ve raporlar da bu adresle açar.
  const params = useSearchParams();
  const [period, setPeriod] = useState(() => (/^\d{4}-\d{2}$/.test(params.get('period') ?? '') ? params.get('period')! : current));
  const [status, setStatus] = useState<MaintenanceStatus | ''>(() => pickEnum(MAINTENANCE_STATUSES, params.get('status')));
  const [when, setWhen] = useState<MaintenanceWhen | ''>(() => pickEnum(MAINTENANCE_WHEN, params.get('when')));
  const [tech, setTech] = useState(params.get('technicianId') ?? '');
  const [region, setRegion] = useState(params.get('region') ?? '');
  const [flag, setFlag] = useState(() => pickEnum(MAINTENANCE_FLAGS, params.get('flag')));
  const [q, setQ] = useState(params.get('q') ?? '');
  // Sütun başlığına tıklayınca sıralama (24.12.2026 denetim, ekran-masaustu-saha-04); adreste tutulur.
  const [sort, setSort] = useState(() => (/^-?[a-zA-Z]{1,20}$/.test(params.get('sort') ?? '') ? params.get('sort')! : ''));
  const query = useDeferredValue(q.trim());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<PlanMode | null>(null);
  const [skipOpen, setSkipOpen] = useState(false);
  const planner = can('maintenance.manage');
  const menu = useMaintenanceMenu();

  const staff = useQuery({ queryKey: ['staff-options'], queryFn: () => api<StaffRef[]>('/elevators/staff-options'), staleTime: 60_000 });
  const regions = useQuery({ queryKey: ['regions'], queryFn: () => api<{ region: string; count: number }[]>('/buildings/regions'), staleTime: 60_000 });
  /** Ekrandaki süzgeçler: liste, Excel ve adres aynı süzgeci kullanır. */
  function filters() {
    const p = new URLSearchParams({ period });
    if (status) p.set('status', status);
    if (when) p.set('when', when);
    if (tech) p.set('technicianId', tech);
    if (region) p.set('region', region);
    if (flag) p.set('flag', flag);
    if (query) p.set('q', query);
    return p;
  }
  const list = useInfiniteQuery({
    queryKey: ['maintenance', 'list', period, status, when, tech, region, flag, query, sort],
    queryFn: ({ pageParam }) => {
      const p = filters();
      p.set('limit', '100');
      if (sort) p.set('sort', sort);
      if (pageParam) p.set('cursor', pageParam);
      return api<ListResponse>(`/maintenance?${p}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const exportQuery = () => {
    const p = filters();
    p.set('limit', '100');
    return p;
  };
  useEffect(() => {
    const p = filters();
    if (p.get('period') === current) p.delete('period');
    const norm = (x: URLSearchParams) => [...x.entries()].map(([k, v]) => `${k}=${v}`).sort().join('&');
    const cur = new URLSearchParams(window.location.search);
    if (cur.get('period') === current) cur.delete('period');
    if (norm(p) !== norm(cur)) window.history.replaceState(window.history.state, '', p.size ? `?${p}` : window.location.pathname);
    // Süzgeç değişince görünmeyen satırlar seçili kalmasın.
    setSelected(new Set());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, status, when, tech, region, flag, query]);

  const techName = tech === 'none' ? t('unassigned') : (staff.data?.find((s) => s.id === tech) ?? null);
  const chips: FilterChip[] = [
    ...(tech ? [{ key: 'tech', label: typeof techName === 'string' ? techName : `${t('filter.technician')}: ${techName ? fullName(techName) : '…'}`, onRemove: () => setTech('') }] : []),
    ...(region ? [{ key: 'region', label: `${t('filter.region')}: ${region}`, onRemove: () => setRegion('') }] : []),
    ...(flag ? [{ key: 'flag', label: `${t('filter.flag')}: ${t(`flag.${flag}`)}`, onRemove: () => setFlag('') }] : []),
  ];
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const first = list.data?.pages[0];
  const counts = first?.counts;
  const whenCounts = first?.when;
  const total = counts ? counts.PLANNED + counts.IN_PROGRESS + counts.COMPLETED : 0;
  const pct = total && counts ? Math.round((counts.COMPLETED / total) * 100) : 0;
  const monthLabel = f.dateTime(new Date(`${period}-01T00:00:00Z`), { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const monthShort = f.dateTime(new Date(`${period}-01T00:00:00Z`), { month: 'short', year: 'numeric', timeZone: 'UTC' });
  const plannable = rows.filter((m) => m.status === 'PLANNED');
  const allSelected = plannable.length > 0 && plannable.every((m) => selected.has(m.id));
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(plannable.map((m) => m.id)));
  const selectBox = (m: MaintenanceRow, className?: string) =>
    planner && m.status === 'PLANNED' ? (
      // Dokunmatikte dokunma alanı 42 px (ekran-telefon-14); görünüm aynı.
      <label className={cn('relative z-10 inline-flex shrink-0 cursor-pointer items-center justify-center pointer-coarse:-m-3 pointer-coarse:p-3', className)}>
        <input
          type="checkbox"
          className="size-4.5 cursor-pointer accent-brand"
          checked={selected.has(m.id)}
          onChange={() => toggle(m.id)}
          aria-label={t('plan.select', { name: elevatorLabel(m.elevator) })}
        />
      </label>
    ) : null;

  return (
    <div className={cn('flex flex-col gap-6', planner && selected.size > 0 && 'pb-24 md:pb-20')}>
      <PageHeader
        icon={<MaintenanceIcon />}
        title={t('title')}
        description={t('description')}
        stats={[
          { key: 'pct', label: t('band.done'), value: counts ? `%${pct}` : '–', tone: 'success', progress: pct },
          ...MAINTENANCE_STATUSES.map((s) => ({
            key: s,
            label: t(`statusPlural.${s}`),
            value: counts ? counts[s] : '–',
            tone: MAINTENANCE_STATUS_TONE[s],
            active: status === s,
            onClick: () => setStatus(status === s ? '' : s),
          })),
          { key: 'all', label: t('all'), value: counts ? total : '–', tone: 'neutral', active: status === '', onClick: () => setStatus('') },
        ]}
        actions={
          <>
            {/* Ay seçici telefonda başlık satırında kısa haliyle kalır ("‹ Ara 2026 ›"); Excel vb. "⋯" altında (Cenk 22.12). */}
            <div data-testid="month-picker" data-header-keep className="flex items-center gap-0.5 rounded-lg border border-line bg-surface p-0.5 sm:gap-1 sm:p-1">
              <Button size="sm" variant="ghost" aria-label={t('prevMonth')} onClick={() => setPeriod(shiftPeriod(period, -1))} className="max-sm:w-8 max-sm:px-0">
                <ChevronLeft className="size-4" aria-hidden />
              </Button>
              <span className="text-center text-sm font-medium capitalize tabular-nums sm:min-w-32">
                <span className="sm:hidden" aria-hidden>{monthShort}</span>
                <span className="max-sm:sr-only">{monthLabel}</span>
              </span>
              {/* Sonraki ay önceden planlanabilir; daha ilerisi açılmaz. */}
              <Button size="sm" variant="ghost" aria-label={t('nextMonth')} disabled={period >= shiftPeriod(current, 1)} onClick={() => setPeriod(shiftPeriod(period, 1))} className="max-sm:w-8 max-sm:px-0">
                <ChevronRight className="size-4" aria-hidden />
              </Button>
            </div>
            <ExportButton reportKey="maintenance" query={exportQuery} />
            <MaintenanceQuickToggles />
            {planner && period >= current && <ReassignButton period={period} defaultFrom={tech && tech !== 'none' ? tech : undefined} />}
          </>
        }
      />
      {/* Denetim 24.12.2026 (urun-33): kayıtlı görünümler */}
      <SavedViews path="/maintenance" />

      <WorkloadCard period={period} region={region} active={tech} onPick={setTech} />

      <Card>
        <FilterBar
          desktop={
            <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
              <div className="relative min-w-56 flex-1">
                <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
                <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search')} aria-label={t('search')} className="h-9 ps-9" />
              </div>
              <Select aria-label={t('filter.technician')} value={tech} onChange={(e) => setTech(e.target.value)} className="h-9 w-auto! max-w-56 text-sm">
                <option value="">
                  {t('filter.technician')}: {tc('all')}
                </option>
                <option value="none">{t('unassigned')}</option>
                {staff.data?.map((s) => (
                  <option key={s.id} value={s.id}>
                    {fullName(s)}
                  </option>
                ))}
              </Select>
              <Select aria-label={t('filter.region')} value={region} onChange={(e) => setRegion(e.target.value)} className="h-9 w-auto! max-w-56 text-sm">
                <option value="">
                  {t('filter.region')}: {tc('all')}
                </option>
                {regions.data?.map((r) => (
                  <option key={r.region} value={r.region}>
                    {r.region}
                  </option>
                ))}
              </Select>
              <Select aria-label={t('filter.flag')} value={flag} onChange={(e) => setFlag(e.target.value as typeof flag)} className="h-9 w-auto! max-w-56 text-sm">
                <option value="">
                  {t('filter.flag')}: {tc('all')}
                </option>
                {MAINTENANCE_FLAGS.map((k) => (
                  <option key={k} value={k}>
                    {t(`flag.${k}`)}
                  </option>
                ))}
              </Select>
            </div>
          }
          search={{ value: q, onChange: setQ, placeholder: t('search') }}
          chips={chips}
          onClear={() => {
            setTech('');
            setRegion('');
            setFlag('');
          }}
        >
          <Field label={t('filter.technician')}>
            {(id) => (
              <Select id={id} value={tech} onChange={(e) => setTech(e.target.value)} className="h-11">
                <option value="">{tc('all')}</option>
                <option value="none">{t('unassigned')}</option>
                {staff.data?.map((s) => (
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
          <Field label={t('filter.flag')}>
            {(id) => (
              <Select id={id} value={flag} onChange={(e) => setFlag(e.target.value as typeof flag)} className="h-11">
                <option value="">{tc('all')}</option>
                {MAINTENANCE_FLAGS.map((k) => (
                  <option key={k} value={k}>
                    {t(`flag.${k}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </FilterBar>

        {/* Planlama süzgeçleri: kaç bakım gecikti, bugüne/bu haftaya planlı, günü verilmemiş. */}
        <div className="flex gap-1.5 overflow-x-auto border-b border-line px-3 py-2 [scrollbar-width:none] lg:gap-2 lg:py-2.5" role="group" aria-label={t('plan.whenGroup')}>
          {MAINTENANCE_WHEN.map((w) => {
            const n = whenCounts?.[w] ?? 0;
            const on = when === w;
            return (
              <button
                key={w}
                type="button"
                aria-pressed={on}
                onClick={() => setWhen(on ? '' : w)}
                className={cn(
                  'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[0.8125rem] transition-colors lg:gap-2 lg:px-3 lg:text-sm',
                  on ? 'border-brand bg-brand text-on-brand' : 'border-line bg-surface hover:border-brand/40',
                  !on && n === 0 && 'text-muted',
                )}
              >
                {t(`plan.when.${w}`)}
                <span className={cn('font-semibold tabular-nums', !on && n > 0 && WHEN_TONE[w])}>{whenCounts ? n : '–'}</span>
              </button>
            );
          })}
        </div>

        {list.isError && list.data && <LoadError compact error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />}
        {list.isLoading ? (
          <div className="flex flex-col gap-3 p-4">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : list.isError && !list.data ? (
          <LoadError error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState icon={<Wrench className="size-8" />} title={t('empty')} />
        ) : (
          <>
            <table className="hidden w-full text-sm md:table">
              <thead>
                <tr className="border-b border-line text-xs text-muted">
                  {planner && (
                    <th className="w-10 ps-4">
                      <input type="checkbox" className="size-4.5 cursor-pointer accent-brand" checked={allSelected} disabled={!plannable.length} onChange={toggleAll} aria-label={t('plan.selectAll')} />
                    </th>
                  )}
                  <SortTh k="elevator" sort={sort} onSort={setSort}>{t('col.elevator')}</SortTh>
                  <SortTh k="planned" sort={sort} onSort={setSort}>{t('col.planned')}</SortTh>
                  <SortTh k="technician" sort={sort} onSort={setSort}>{t('col.technician')}</SortTh>
                  <SortTh k="status" sort={sort} onSort={setSort}>{t('col.status')}</SortTh>
                  <SortTh k="date" sort={sort} onSort={setSort} firstDesc>{t('col.date')}</SortTh>
                  <ActionsTh className="w-8" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((m) => {
                  const b = m.elevator.building;
                  const who = m.responsible;
                  return (
                    <tr key={m.id} {...menu.bind(m)} className={cn('relative hover:bg-canvas/60', selected.has(m.id) && 'bg-brand-soft/40', m.overdue && 'shadow-[inset_3px_0_0_var(--color-danger)]')}>
                      {planner && <td className="ps-4">{selectBox(m)}</td>}
                      <td className="px-4 py-3">
                        <Link href={`/maintenance/${m.id}`} className="font-medium after:absolute after:inset-0">
                          {elevatorLabel(m.elevator)}
                        </Link>
                        <span className="block text-xs text-muted">
                          {[m.number ?? m.elevator.code, b.region, b.customer.name !== b.name ? b.customer.name : null].filter(Boolean).join(' · ')}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {menu.canPlan(m) ? (
                          <button
                            type="button"
                            data-testid="plan-day-cell"
                            onClick={() => menu.openPlan('date', m)}
                            title={m.plannedDate ? t('plan.edit') : t('plan.giveDate')}
                            aria-label={`${elevatorLabel(m.elevator)}: ${m.plannedDate ? t('plan.edit') : t('plan.giveDate')}`}
                            className="group/cell relative z-10 -mx-2 -my-1 flex items-center gap-1.5 rounded-lg px-2 py-1 text-start hover:bg-brand-soft/60 focus-visible:outline-2 focus-visible:outline-brand"
                          >
                            <PlannedDay m={m} />
                            <CalendarDays className="size-3.5 shrink-0 text-muted opacity-0 group-hover/cell:opacity-100 group-focus-visible/cell:opacity-100" aria-hidden />
                          </button>
                        ) : (
                          <PlannedDay m={m} />
                        )}
                      </td>
                      <td className={cn('px-4 py-3', who ? 'text-muted' : 'text-warning')}>
                        {menu.canPlan(m) ? (
                          <button
                            type="button"
                            data-testid="plan-tech-cell"
                            onClick={() => menu.openPlan('tech', m)}
                            title={t('plan.giveTech')}
                            aria-label={`${elevatorLabel(m.elevator)}: ${t('plan.giveTech')}`}
                            className="group/cell relative z-10 -mx-2 -my-1 flex items-center gap-1.5 rounded-lg px-2 py-1 text-start hover:bg-brand-soft/60 focus-visible:outline-2 focus-visible:outline-brand"
                          >
                            {who ? fullName(who) : t('unassigned')}
                            <UserRoundCog className="size-3.5 shrink-0 text-muted opacity-0 group-hover/cell:opacity-100 group-focus-visible/cell:opacity-100" aria-hidden />
                          </button>
                        ) : who ? (
                          fullName(who)
                        ) : (
                          t('unassigned')
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col items-start gap-1">
                          <MaintenanceStatusBadge status={m.status} skipped={!!m.skippedAt} />
                          <MaintenanceFlags m={m} />
                        </div>
                      </td>
                      <td className="px-4 py-3 text-muted tabular-nums">{m.completedAt ? d.dateTime(m.completedAt) : m.startedAt ? d.dateTime(m.startedAt) : '—'}</td>
                      <td className="pe-2 text-muted">{menu.button(m)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <ul className="divide-y divide-line md:hidden">
              {rows.map((m) => (
                <li key={m.id} {...menu.bind(m)} className={cn('relative flex items-start gap-3 py-3 ps-4 pe-2', selected.has(m.id) && 'bg-brand-soft/40', m.overdue && 'shadow-[inset_3px_0_0_var(--color-danger)]')}>
                  {selectBox(m, 'mt-1')}
                  <Link href={`/maintenance/${m.id}`} className="flex min-w-0 flex-1 flex-col gap-1 after:absolute after:inset-0">
                    <span className="font-medium">{elevatorLabel(m.elevator)}</span>
                    <span className="text-xs text-muted">
                      {m.responsible ? fullName(m.responsible) : <span className="text-warning">{t('unassigned')}</span>}
                    </span>
                    <span className="flex flex-wrap items-center gap-2 text-sm">
                      <MaintenanceStatusBadge status={m.status} skipped={!!m.skippedAt} />
                      {m.status !== 'COMPLETED' && <PlannedDay m={m} inline />}
                      <MaintenanceFlags m={m} />
                    </span>
                  </Link>
                  {menu.button(m, '-my-1')}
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

      {/* Seçim çubuğu: seçili bekleyen bakımlara toplu gün veya teknisyen ver. */}
      {planner && selected.size > 0 && (
        <div
          data-testid="plan-bar"
          className="sticky bottom-[calc(var(--tabbar-h,0px)+0.75rem)] z-20 mx-auto flex w-full max-w-2xl items-center gap-2 rounded-xl bg-night px-3 py-2.5 sm:px-4 sm:py-3 text-white shadow-lg shadow-black/20"
        >
          <span className="me-auto text-sm font-medium whitespace-nowrap">
            <span className="sm:hidden">{t('plan.selectedShort', { count: selected.size })}</span>
            <span className="max-sm:hidden">{t('plan.selected', { count: selected.size })}</span>
          </span>
          <Button size="sm" onClick={() => setDialog('date')}>
            <CalendarDays className="size-4" aria-hidden />
            {t('plan.giveDate')}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setDialog('tech')}>
            <UserRoundCog className="size-4" aria-hidden />
            {t('plan.giveTech')}
          </Button>
          {/* Denetim 24.12.2026 (backend-saha-14): seçilenler arasında önceki aylardan kalan bakım varsa "yapılmadı olarak kapat". */}
          {rows.some((m) => selected.has(m.id) && m.status === 'PLANNED' && m.period < current) && (
            <Button size="sm" variant="secondary" onClick={() => setSkipOpen(true)}>
              <CircleOff className="size-4" aria-hidden />
              {t('skip.button')}
            </Button>
          )}
          <Button size="sm" variant="ghost" className="text-white hover:bg-white/10" aria-label={t('plan.clearSelection')} onClick={() => setSelected(new Set())}>
            <X className="size-4" aria-hidden />
          </Button>
        </div>
      )}
      {menu.element}
      <SkipDialog open={skipOpen} onOpenChange={setSkipOpen} ids={[...selected]} onDone={() => setSelected(new Set())} />
      <PlanDialog
        open={dialog !== null}
        onOpenChange={(v) => !v && setDialog(null)}
        mode={dialog ?? 'date'}
        ids={[...selected]}
        period={period}
        onDone={() => setSelected(new Set())}
      />
    </div>
  );
}

export default function MaintenanceListPage() {
  return (
    <Suspense>
      <MaintenanceList />
    </Suspense>
  );
}
