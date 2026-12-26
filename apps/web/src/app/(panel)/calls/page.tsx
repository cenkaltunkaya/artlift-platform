'use client';
import { CALL_TOPICS, type CallTopic } from '@artlift/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { PhoneCall, Plus, Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useDeferredValue, useEffect, useState } from 'react';
import { CallNoteDialog } from '@/components/calls/call-note-dialog';
import { CallNoteRow } from '@/components/calls/call-note-row';
import { ListBar } from '@/components/ui/list-bar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { LoadError } from '@/components/ui/load-error';
import { api } from '@/lib/api';
import type { CallNoteList } from '@/lib/calls';
import { cn } from '@/lib/cn';
import { useCan } from '@/lib/session';
import { useSearchInUrl } from '@/lib/url-filters';

type Status = 'open' | 'all';

/**
 * Görüşmeler (20.12.2026, ofis kullanıcı denemesi): arıza dışı telefon görüşmelerinin notları.
 * "Geri dönülecek" sekmesi ofisin yapılacak aramaları; "Tümü" geçmiş.
 */
export default function CallsPage() {
  const t = useTranslations('calls');
  const can = useCan();
  const [status, setStatus] = useState<Status>('all');
  const [topic, setTopic] = useState<CallTopic | ''>('');
  const [q, setQ] = useSearchInUrl();
  const [adding, setAdding] = useState(false);
  const [customerId, setCustomerId] = useState<string | null>(null);
  const query = useDeferredValue(q.trim());
  const manage = can('call.manage');

  // ?new=1 (hızlı oluştur), ?status=open, ?customerId= (cari kartındaki "Tümü")
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get('status') === 'open') setStatus('open');
    if (p.get('customerId')) setCustomerId(p.get('customerId'));
    if (manage && p.get('new') === '1') {
      setAdding(true);
      p.delete('new');
      window.history.replaceState(null, '', `/calls${p.size ? `?${p}` : ''}`);
    }
  }, [manage]);

  const list = useInfiniteQuery({
    queryKey: ['calls', 'list', status, topic, query, customerId],
    initialPageParam: '',
    queryFn: ({ pageParam }) =>
      api<CallNoteList>(
        `/calls?${new URLSearchParams({
          status,
          limit: '50',
          ...(topic ? { topic } : {}),
          ...(query ? { q: query } : {}),
          ...(customerId ? { customerId } : {}),
          ...(pageParam ? { before: pageParam } : {}),
        })}`,
      ),
    getNextPageParam: (last) => (last.hasMore ? last.items.at(-1)?.createdAt : undefined),
  });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const openCount = list.data?.pages[0]?.openCount ?? 0;
  const filtered = !!(query || topic || customerId);

  return (
    <div>
      {adding && <CallNoteDialog open onOpenChange={setAdding} />}
      <PageHeader
        icon={<PhoneCall />}
        title={t('title')}
        description={t('description')}
        stats={[
          { key: 'open', label: t('stat.open'), value: openCount, tone: openCount ? 'warning' : 'neutral', active: status === 'open', onClick: () => setStatus(status === 'open' ? 'all' : 'open') },
        ]}
        actions={
          manage && (
            <Button onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden />
              {t('new')}
            </Button>
          )
        }
      />
      <Card>
        <ListBar className="flex flex-col gap-3 border-b border-line p-3">
          <div className="flex flex-wrap items-center gap-3">
            <div role="tablist" aria-label={t('viewLabel')} className="inline-flex rounded-lg border border-line p-0.5">
              {(['all', 'open'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={status === v}
                  onClick={() => setStatus(v)}
                  className={cn('h-9 rounded-md px-3 text-sm font-medium', status === v ? 'bg-brand-soft text-brand-strong' : 'text-muted hover:text-ink')}
                >
                  {v === 'open' ? t('view.open', { count: openCount }) : t('view.all')}
                </button>
              ))}
            </div>
            <label className="relative min-w-48 flex-1">
              <span className="sr-only">{t('search')}</span>
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search')} className="ps-9" />
            </label>
          </div>
          <div role="group" aria-label={t('topicsLabel')} className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-0.5">
            {(['', ...CALL_TOPICS] as const).map((k) => (
              <button
                key={k || 'all'}
                type="button"
                aria-pressed={topic === k}
                onClick={() => setTopic(k)}
                className={cn(
                  'h-8 shrink-0 rounded-full border px-3 text-note font-medium whitespace-nowrap transition-colors',
                  topic === k ? 'border-brand bg-brand-soft text-brand-strong' : 'border-line text-muted hover:text-ink',
                )}
              >
                {k ? t(`topic.${k}`) : t('allTopics')}
              </button>
            ))}
            {customerId && (
              <button type="button" onClick={() => setCustomerId(null)} className="h-8 shrink-0 rounded-full border border-brand bg-brand-soft px-3 text-note font-medium whitespace-nowrap text-brand-strong">
                {t('customerFilterClear')}
              </button>
            )}
          </div>
        </ListBar>
        {list.isLoading ? (
          <div className="flex flex-col gap-2 p-4">
            <Skeleton className="h-16" />
            <Skeleton className="h-16" />
            <Skeleton className="h-16" />
          </div>
        ) : list.error ? (
          <LoadError error={list.error} retrying={list.isFetching} onRetry={() => void list.refetch()} />
        ) : !items.length ? (
          <EmptyState
            icon={<PhoneCall />}
            title={filtered ? t('emptySearch') : status === 'open' ? t('emptyOpen') : t('empty')}
            description={!filtered && status === 'all' ? t('emptyHint') : undefined}
          />
        ) : (
          <>
            <ul className="divide-y divide-line" data-testid="call-list">
              {items.map((n) => (
                <CallNoteRow key={n.id} n={n} />
              ))}
            </ul>
            {list.hasNextPage && (
              <div className="border-t border-line p-3 text-center">
                <Button variant="secondary" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
                  {t('more')}
                </Button>
              </div>
            )}
          </>
        )}
      </Card>
    </div>
  );
}
