'use client';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Search, Unlink } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useDeferredValue, useMemo } from 'react';
import { ContractStatusBadge } from '@/components/quotes/badges';
import { BackLink } from '@/components/registry/back-link';
import { ListBar } from '@/components/ui/list-bar';
import { LinkButton } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useDay, type UncoveredElevator } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import { LoadError } from '@/components/ui/load-error';
import { ContractsTabs } from '@/components/section-tabs';
import { useSearchInUrl } from '@/lib/url-filters';

/** Sözleşmesi olmayan veya sözleşmesi bitmiş aktif asansörler (bakım yine açılır; burada işaretlenir). */
export default function UncoveredElevatorsPage() {
  const t = useTranslations('contracts.uncovered');
  const can = useCan();
  const day = useDay();
  const [q, setQ] = useSearchInUrl();
  const query = useDeferredValue(q.trim());
  const list = useQuery({
    queryKey: ['contracts', 'uncovered', query],
    queryFn: () => api<UncoveredElevator[]>(`/contracts/uncovered-elevators?limit=500${query ? `&q=${encodeURIComponent(query)}` : ''}`),
  });
  const rows = list.data ?? [];
  const groups = useMemo(() => {
    const m = new Map<string, { customer: UncoveredElevator['building']['customer']; items: UncoveredElevator[] }>();
    for (const e of list.data ?? []) {
      const g = m.get(e.building.customer.id) ?? { customer: e.building.customer, items: [] };
      g.items.push(e);
      m.set(e.building.customer.id, g);
    }
    return [...m.values()];
  }, [list.data]);
  return (
    <div>
      <BackLink href="/contracts">{t('back')}</BackLink>
      <ContractsTabs />
      <PageHeader icon={<Unlink />} title={t('title')} description={t('description')} />
      <Card>
        <ListBar className="border-b border-line p-3">
          <div className="relative sm:w-80">
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search')} aria-label={t('search')} className="ps-9" type="search" />
          </div>
        </ListBar>
        {list.isError && list.data && <LoadError compact error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />}
        {list.isLoading ? (
          <div className="flex flex-col gap-3 p-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : list.isError && !list.data ? (
          <LoadError error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState icon={<Unlink className="size-8" />} title={query ? t('emptySearch') : t('empty')} />
        ) : (
          // Denetim 24.12.2026 (urun-24): cariye göre gruplu; grup başına tek dokunuşla sözleşme ya da bakım teklifi.
          <ul className="divide-y divide-line">
            {groups.map((g) => (
              <li key={g.customer.id} data-testid="uncovered-group">
                <div className="flex flex-wrap items-center gap-2 bg-canvas/60 px-4 py-2.5">
                  <Link href={`/customers/${g.customer.id}`} className="min-w-0 flex-1 basis-full font-medium break-words hover:underline sm:basis-0">
                    {g.customer.name} <span className="font-normal text-muted">· {t('groupCount', { count: g.items.length })}</span>
                  </Link>
                  {can('contract.manage') && (
                    <LinkButton href={`/contracts/new?customer=${g.customer.id}&elevators=${g.items.map((x) => x.id).join(',')}`} size="sm" data-testid="uncovered-open-contract">
                      {t('openContract')}
                    </LinkButton>
                  )}
                  {can('quote.create') && (
                    <LinkButton href={`/quotes/new?type=MAINTENANCE&customer=${g.customer.id}`} size="sm" variant="secondary">
                      {t('quote')}
                    </LinkButton>
                  )}
                </div>
                <ul className="divide-y divide-line">
                  {g.items.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                    <Link href={`/elevators/${e.id}`} className="min-w-0 flex-1">
                      <span className="block truncate font-medium">
                        {e.name} <span className="font-mono text-xs text-muted">{e.code}</span>
                      </span>
                      <span className="block truncate text-note text-muted">
                        {e.building.name}
                      </span>
                      {e.lastContract ? (
                        <span className="mt-1 flex flex-wrap items-center gap-2 text-note text-muted">
                          <ContractStatusBadge status={e.lastContract.status} />
                          {/* 24.12.2026 denetim (ekran-masaustu-para-15): taslak henüz yürürlükte değil; "son sözleşme / bitiş" denmez. */}
                          {e.lastContract.status === 'DRAFT' ? t('draftContract', { number: e.lastContract.number }) : t('lastContract', { number: e.lastContract.number, date: day(e.lastContract.endDate) })}
                        </span>
                      ) : (
                        <span className="mt-1 block text-note text-warning">{t('never')}</span>
                      )}
                    </Link>
                    {can('quote.create') && (
                      <LinkButton href={`/quotes/new?type=MAINTENANCE&customer=${e.building.customer.id}&building=${e.building.id}&elevator=${e.id}`} size="sm" variant="secondary">
                        {t('quote')}
                      </LinkButton>
                    )}
                    <ChevronRight className="hidden size-4 shrink-0 text-muted sm:block" aria-hidden />
                  </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
