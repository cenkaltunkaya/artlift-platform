'use client';
import { quoteDisplayNumber } from '@artlift/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ChevronRight, PackageSearch, Siren } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { Button } from '@/components/ui/button';
import { MobileTabSelect } from '@/components/ui/mobile-filters';
import { Badge, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { fullName } from '@/lib/format';
import { PART_REQUEST_TONE, waitingText, type PartRequestPage } from '@/lib/part-requests';
import { useQuoteFormat } from '@/lib/quotes';
import { LoadError } from '@/components/ui/load-error';

const TABS = ['open', 'AWAITING_PRICE', 'QUOTED', 'APPROVED', 'all'] as const;
type Tab = (typeof TABS)[number];

/** Acil parça talepleri listesi (ofis): fiyat bekleyen, müşteri bekleyen, onaylanan ve tümü; sayılar sekmelerde. */
function PartRequestsList() {
  const t = useTranslations('partRequests.list');
  const ts = useTranslations('partRequests.status');
  const tw = useTranslations('faults.duration');
  const tc = useTranslations('common');
  const money = useQuoteFormat().money;
  const params = useSearchParams();
  const router = useRouter();
  const raw = params.get('tab');
  const tab: Tab = TABS.includes(raw as Tab) ? (raw as Tab) : 'open';
  const list = useInfiniteQuery({
    queryKey: ['part-requests', 'list', tab],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (tab === 'open' || tab === 'all') p.set('view', tab);
      else {
        p.set('view', 'all');
        p.set('status', tab);
      }
      if (pageParam) p.set('cursor', pageParam);
      return api<PartRequestPage>(`/fault-part-requests?${p}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: 30_000,
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const counts = list.data?.pages[0]?.counts;
  const count = (k: Tab) =>
    !counts
      ? null
      : k === 'open'
        ? counts.AWAITING_PRICE + counts.QUOTED + counts.APPROVED
        : k === 'all'
          ? null
          : counts[k];

  const setTab = (k: Tab) => router.replace(k === 'open' ? '/part-requests' : `/part-requests?tab=${k}`, { scroll: false });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader icon={<PackageSearch />} title={t('title')} description={t('description')} />
      <Card>
        <div className="overflow-x-auto border-b border-line p-3 max-lg:hidden">
          <div className="flex w-max gap-1 rounded-lg bg-canvas p-1" role="tablist" aria-label={t('tabs')}>
            {TABS.map((k) => {
              const n = count(k);
              return (
                <button
                  key={k}
                  role="tab"
                  aria-selected={tab === k}
                  onClick={() => setTab(k)}
                  className={cn(
                    'flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap',
                    tab === k ? 'bg-surface shadow-sm' : 'text-muted',
                  )}
                >
                  {t(`tab.${k}`)}
                  {n !== null && (
                    <span
                      className={cn(
                        'rounded-full px-1.5 text-xs tabular-nums',
                        k === 'AWAITING_PRICE' && n > 0 ? 'bg-danger text-white' : 'bg-line/70',
                      )}
                    >
                      {n}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
        <div className="border-b border-line p-3 lg:hidden">
          <MobileTabSelect
            label={t('tabs')}
            value={tab}
            onChange={setTab}
            className="w-full max-w-none"
            tabs={TABS.map((k) => ({ key: k, label: t(`tab.${k}`), count: count(k), tone: k === 'AWAITING_PRICE' ? ('danger' as const) : undefined }))}
          />
        </div>
        {list.isError && list.data && <LoadError compact error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />}
        {list.isLoading ? (
          <div className="flex flex-col gap-3 p-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </div>
        ) : list.isError && !list.data ? (
          <LoadError error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState icon={<PackageSearch />} title={t('empty')} description={t('emptyHint')} />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.id}>
                <Link
                  href={`/part-requests/${r.id}`}
                  className={cn(
                    'flex items-center gap-3 px-4 py-3 hover:bg-canvas/60',
                    r.status === 'AWAITING_PRICE' && 'bg-danger-soft/60',
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">
                        {r.building.name} – {r.elevator.name}
                      </span>
                      <Badge tone={PART_REQUEST_TONE[r.status]}>{ts(r.status)}</Badge>
                      {r.fault.trapped && (
                        <Badge tone="danger">
                          <Siren className="size-3.5" aria-hidden />
                        </Badge>
                      )}
                      {r.late && <Badge tone="warning">{t('late')}</Badge>}
                    </span>
                    <span className="mt-0.5 block text-[0.8125rem] text-muted">
                      <span className="font-mono">{r.fault.number}</span> · {fullName(r.requestedBy)} ·{' '}
                      {t('lines', { count: r.lineCount })}
                      {r.unregisteredCount > 0 && ` · ${t('unregistered', { count: r.unregisteredCount })}`}
                    </span>
                    <span className="block text-[0.8125rem] text-muted">
                      {r.status === 'AWAITING_PRICE'
                        ? t('waiting', { wait: waitingText(r.minutesWaiting, (k, v) => tw(k, v)) })
                        : r.quote
                          ? `${quoteDisplayNumber(r.quote.number, r.quote.revision)} · ${money(r.quote.grandTotal)}`
                          : ''}
                      {r.claimedBy &&
                        r.status === 'AWAITING_PRICE' &&
                        ` · ${t('claimedBy', { name: fullName(r.claimedBy) })}`}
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

export default function PartRequestsPage() {
  return (
    <Suspense>
      <PartRequestsList />
    </Suspense>
  );
}
