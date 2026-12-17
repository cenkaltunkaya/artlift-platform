'use client';
import { MAINTENANCE_FLAGS, MAINTENANCE_STATUSES, periodOf, type MaintenanceStatus } from '@artlift/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { CalendarDays, ChevronLeft, ChevronRight, CircleCheckBig, ClipboardList, Search, Wrench, ClipboardCheck } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useDeferredValue, useState } from 'react';
import { MaintenanceQuickToggles } from '@/components/maintenance/quick-toggles';
import { ReassignButton } from '@/components/staff/reassign-dialog';
import { useCan } from '@/lib/session';
import { MaintenanceFlags, MaintenanceStatusBadge } from '@/components/maintenance/status';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/field';
import { Card, EmptyState, PageHeader, Skeleton, StatTile } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { fullName, useDate } from '@/lib/format';
import { elevatorLabel, type MaintenanceRow } from '@/lib/maintenance';
import type { Page, StaffRef } from '@/lib/types';
import { ExportButton } from '@/components/reports/parts';

type ListResponse = Page<MaintenanceRow> & { period: string; counts: Record<MaintenanceStatus, number> };

function shiftPeriod(p: string, n: number) {
  const [y, m] = p.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

function MaintenanceList() {
  const t = useTranslations('maintenance');
  const tc = useTranslations('common');
  const can = useCan();
  const f = useFormatter();
  const d = useDate();
  const current = periodOf(new Date());
  // Yönetim paneli ve raporlar menüsü listeyi ay ve işaret süzgeciyle açar (?period=2026-12&flag=UNSIGNED).
  const params = useSearchParams();
  const [period, setPeriod] = useState(() => (/^\d{4}-\d{2}$/.test(params.get('period') ?? '') ? params.get('period')! : current));
  const [status, setStatus] = useState<MaintenanceStatus | ''>('');
  const [tech, setTech] = useState('');
  const [region, setRegion] = useState('');
  const [flag, setFlag] = useState(() => ((MAINTENANCE_FLAGS as readonly string[]).includes(params.get('flag') ?? '') ? params.get('flag')! : ''));
  const [q, setQ] = useState('');
  const query = useDeferredValue(q.trim());

  const staff = useQuery({ queryKey: ['staff-options'], queryFn: () => api<StaffRef[]>('/elevators/staff-options'), staleTime: 60_000 });
  const regions = useQuery({ queryKey: ['regions'], queryFn: () => api<{ region: string; count: number }[]>('/buildings/regions'), staleTime: 60_000 });
  const list = useInfiniteQuery({
    queryKey: ['maintenance', 'list', period, status, tech, region, flag, query],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ period, limit: '100' });
      if (status) p.set('status', status);
      if (tech) p.set('technicianId', tech);
      if (region) p.set('region', region);
      if (flag) p.set('flag', flag);
      if (query) p.set('q', query);
      if (pageParam) p.set('cursor', pageParam);
      return api<ListResponse>(`/maintenance?${p}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  /** Ekrandaki süzgeçler: Excel'e aynen gider (sayfalama alanlarını sunucu yok sayar). */
  const exportQuery = () => {
    const p = new URLSearchParams({ period, limit: '100' });
    if (status) p.set('status', status);
    if (tech) p.set('technicianId', tech);
    if (region) p.set('region', region);
    if (flag) p.set('flag', flag);
    if (query) p.set('q', query);
    return p;
  };
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const counts = list.data?.pages[0]?.counts;
  const total = counts ? counts.PLANNED + counts.IN_PROGRESS + counts.COMPLETED : 0;
  const pct = total && counts ? Math.round((counts.COMPLETED / total) * 100) : 0;
  const monthLabel = f.dateTime(new Date(`${period}-01T00:00:00Z`), { month: 'long', year: 'numeric', timeZone: 'UTC' });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        icon={<ClipboardCheck />}
        title={t('title')}
        description={t('description')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExportButton reportKey="maintenance" query={exportQuery} />
            <MaintenanceQuickToggles />
            {can('maintenance.manage') && period >= current && (
              <ReassignButton period={period} defaultFrom={tech || undefined} />
            )}
            <div className="flex items-center gap-1 rounded-lg border border-line bg-surface p-1">
              <Button
                size="sm"
                variant="ghost"
                aria-label={t('prevMonth')}
                onClick={() => setPeriod(shiftPeriod(period, -1))}
              >
                <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
              </Button>
              <span className="min-w-32 text-center text-sm font-medium capitalize">{monthLabel}</span>
              <Button
                size="sm"
                variant="ghost"
                aria-label={t('nextMonth')}
                disabled={period >= current}
                onClick={() => setPeriod(shiftPeriod(period, 1))}
              >
                <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
              </Button>
            </div>
          </div>
        }
      />

      <div className="grid gap-3 sm:grid-cols-4">
        {(['', ...MAINTENANCE_STATUSES] as const).map((s) => {
          const n = s === '' ? total : (counts?.[s] ?? 0);
          const look = {
            '': [<ClipboardList key="i" />, 'brand'],
            PLANNED: [<CalendarDays key="i" />, 'neutral'],
            IN_PROGRESS: [<Wrench key="i" />, 'warning'],
            COMPLETED: [<CircleCheckBig key="i" />, 'success'],
          } as const;
          return (
            <StatTile
              key={s || 'all'}
              icon={look[s][0]}
              tone={look[s][1]}
              alert={s === 'COMPLETED'}
              pressed={status === s}
              onClick={() => setStatus(s)}
              label={s === '' ? t('all') : t(`statusPlural.${s}`)}
              value={counts ? n : '–'}
            >
              {s === 'COMPLETED' && counts && total > 0 && (
                <span className="mt-3 block h-1.5 overflow-hidden rounded-full bg-canvas">
                  <span className="block h-full rounded-full bg-success" style={{ inlineSize: `${pct}%` }} />
                </span>
              )}
            </StatTile>
          );
        })}
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <div className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search')} aria-label={t('search')} className="h-9 ps-9" />
          </div>
          <Select aria-label={t('filter.technician')} value={tech} onChange={(e) => setTech(e.target.value)} className="h-9 w-auto! max-w-56 text-sm">
            <option value="">
              {t('filter.technician')}: {tc('all')}
            </option>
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
          <Select aria-label={t('filter.flag')} value={flag} onChange={(e) => setFlag(e.target.value)} className="h-9 w-auto! max-w-56 text-sm">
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

        {list.isLoading ? (
          <div className="flex flex-col gap-3 p-4">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState icon={<Wrench className="size-8" />} title={t('empty')} />
        ) : (
          <>
            <table className="hidden w-full text-sm md:table">
              <thead>
                <tr className="border-b border-line text-xs text-muted">
                  <th className="px-4 py-2.5 text-start font-medium">{t('col.elevator')}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{t('col.technician')}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{t('col.status')}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{t('col.date')}</th>
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((m) => {
                  const b = m.elevator.building;
                  const who = m.performedBy ?? m.elevator.maintenanceTechnician;
                  return (
                    <tr key={m.id} className="relative hover:bg-canvas/60">
                      <td className="px-4 py-3">
                        <Link href={`/maintenance/${m.id}`} className="font-medium after:absolute after:inset-0">
                          {elevatorLabel(m.elevator)}
                        </Link>
                        <span className="block text-xs text-muted">
                          {[m.number ?? m.elevator.code, b.region, b.customer.name !== b.name ? b.customer.name : null].filter(Boolean).join(' · ')}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-muted">{who ? fullName(who) : t('unassigned')}</td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col items-start gap-1">
                          <MaintenanceStatusBadge status={m.status} />
                          <MaintenanceFlags m={m} />
                        </div>
                      </td>
                      <td className="px-4 py-3 text-muted tabular-nums">{m.completedAt ? d.dateTime(m.completedAt) : m.startedAt ? d.dateTime(m.startedAt) : '—'}</td>
                      <td className="pe-3 text-muted">
                        <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <ul className="divide-y divide-line md:hidden">
              {rows.map((m) => (
                <li key={m.id}>
                  <Link href={`/maintenance/${m.id}`} className="flex flex-col gap-1 px-4 py-3">
                    <span className="font-medium">
                      {elevatorLabel(m.elevator)}
                    </span>
                    <span className="flex flex-wrap items-center gap-2">
                      <MaintenanceStatusBadge status={m.status} />
                      <MaintenanceFlags m={m} />
                    </span>
                  </Link>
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

export default function MaintenanceListPage() {
  return (
    <Suspense>
      <MaintenanceList />
    </Suspense>
  );
}
