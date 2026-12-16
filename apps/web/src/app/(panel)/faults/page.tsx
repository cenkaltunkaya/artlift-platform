'use client';
import { FAULT_TABS } from '@artlift/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ChevronRight, CircleAlert, Plus, Search, TriangleAlert, UserCheck, Wrench } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useDeferredValue, useState } from 'react';
import { FaultFlags, FaultStatusBadge } from '@/components/faults/badges';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/field';
import { Card, EmptyState, PageHeader, Skeleton, StatTile } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { fullName, useDate } from '@/lib/format';
import type { FaultRow } from '@/lib/faults';
import { elevatorLabel } from '@/lib/maintenance';
import { useCan } from '@/lib/session';
import type { Page, StaffRef } from '@/lib/types';

type ListResponse = Page<FaultRow> & { counts: { OPEN: number; ASSIGNED: number; IN_PROGRESS: number } };
type Tab = (typeof FAULT_TABS)[number];

export default function FaultsPage() {
  const t = useTranslations('faults');
  const tc = useTranslations('common');
  const can = useCan();
  const d = useDate();
  const [tab, setTab] = useState<Tab>('open');
  const [tech, setTech] = useState('');
  const [region, setRegion] = useState('');
  const [trapped, setTrapped] = useState(false);
  const [q, setQ] = useState('');
  const query = useDeferredValue(q.trim());
  const staff = useQuery({
    queryKey: ['staff-options'],
    queryFn: () => api<StaffRef[]>('/elevators/staff-options'),
    staleTime: 60_000,
  });
  const regions = useQuery({
    queryKey: ['regions'],
    queryFn: () => api<{ region: string; count: number }[]>('/buildings/regions'),
    staleTime: 60_000,
  });
  const list = useInfiniteQuery({
    queryKey: ['faults', 'list', tab, tech, region, trapped, query],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ tab, limit: '100' });
      if (tech) p.set('assigneeId', tech);
      if (region) p.set('region', region);
      if (trapped) p.set('trapped', 'true');
      if (query) p.set('q', query);
      if (pageParam) p.set('cursor', pageParam);
      return api<ListResponse>(`/faults?${p}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: 30_000,
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const counts = list.data?.pages[0]?.counts;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        icon={<TriangleAlert />}
        title={t('title')}
        description={t('description')}
        actions={
          can('fault.open') && (
            <Link href="/faults/new">
              <Button>
                <Plus className="size-4" aria-hidden />
                {t('new')}
              </Button>
            </Link>
          )
        }
      />
      <div className="grid gap-3 sm:grid-cols-3">
        {(
          [
            ['OPEN', <CircleAlert key="i" />, 'danger'],
            ['ASSIGNED', <UserCheck key="i" />, 'brand'],
            ['IN_PROGRESS', <Wrench key="i" />, 'warning'],
          ] as const
        ).map(([s, icon, tone]) => (
          <StatTile
            key={s}
            icon={icon}
            tone={tone}
            alert={s === 'OPEN' && !!counts?.OPEN}
            label={t(`countLabel.${s}`)}
            value={counts ? counts[s] : '–'}
          />
        ))}
      </div>
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <div className="flex gap-1 rounded-lg bg-canvas p-1" role="tablist">
            {FAULT_TABS.map((k) => (
              <button
                key={k}
                role="tab"
                aria-selected={tab === k}
                onClick={() => setTab(k)}
                className={cn(
                  'h-8 rounded-md px-3 text-sm font-medium',
                  tab === k ? 'bg-surface shadow-sm' : 'text-muted',
                )}
              >
                {t(`tab.${k}`)}
              </button>
            ))}
          </div>
          <div className="relative min-w-52 flex-1">
            <Search
              className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted"
              aria-hidden
            />
            <Input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t('search')}
              aria-label={t('search')}
              className="h-9 ps-9"
            />
          </div>
          <Select
            aria-label={t('filter.technician')}
            value={tech}
            onChange={(e) => setTech(e.target.value)}
            className="h-9 w-auto! max-w-52 text-sm"
          >
            <option value="">
              {t('filter.technician')}: {tc('all')}
            </option>
            {staff.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {fullName(s)}
              </option>
            ))}
          </Select>
          <Select
            aria-label={t('filter.region')}
            value={region}
            onChange={(e) => setRegion(e.target.value)}
            className="h-9 w-auto! max-w-52 text-sm"
          >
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
            <input
              type="checkbox"
              checked={trapped}
              onChange={(e) => setTrapped(e.target.checked)}
              className="size-4 accent-[var(--color-danger)]"
            />
            {t('filter.trapped')}
          </label>
        </div>
        {list.isLoading ? (
          <div className="flex flex-col gap-3 p-4">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<TriangleAlert className="size-8" />}
            title={tab === 'open' ? t('emptyOpen') : t('empty')}
          />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((f) => (
              <li key={f.id}>
                <Link
                  href={`/faults/${f.id}`}
                  className={cn(
                    'flex items-center gap-3 px-4 py-3 hover:bg-canvas/60',
                    f.trapped && f.status !== 'RESOLVED' && 'bg-danger-soft',
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{elevatorLabel(f.elevator)}</span>
                      <FaultStatusBadge status={f.status} />
                      <FaultFlags f={f} />
                    </span>
                    <span className="mt-0.5 block truncate text-sm">{f.description}</span>
                    <span className="block text-xs text-muted">
                      {[
                        f.number,
                        f.elevator.building.region,
                        f.assignee ? fullName(f.assignee) : t('unassigned'),
                      ]
                        .filter(Boolean)
                        .join(' · ')}{' '}
                      · {d.relative(f.createdAt)}
                    </span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}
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
