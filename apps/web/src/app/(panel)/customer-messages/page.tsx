'use client';
import { CONVERSATION_FILTERS, type ConversationFilter } from '@artlift/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { MessagesSquare, Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useDeferredValue, useEffect, useState } from 'react';
import { ListBar } from '@/components/ui/list-bar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { LoadError } from '@/components/ui/load-error';
import { api } from '@/lib/api';
import { ConversationRow } from '@/components/conversations/conversation-row';
import { rememberConversationFilter } from '@/components/conversations/side-list';
import { useConversationSummary, type StaffConversation } from '@/lib/conversations';
import { useDate } from '@/lib/format';
import { useSearchInUrl } from '@/lib/url-filters';

/**
 * Müşteri mesajları (22.12.2026, Cenk): müşterilerin portal/uygulamadan yazdığı konular. Süzgeçler: atanmamış, bana
 * atanan, açık, çözüldü, tümü; cariye göre (`?customerId=`, cari kartındaki "Tümü") ve aramayla. Teknisyen yalnız
 * kendisine/binasına yazılanları görür (sunucu süzer).
 */
export default function CustomerMessagesPage() {
  const t = useTranslations('conversations');
  const tc = useTranslations('common');
  const d = useDate();
  const [filter, setFilterState] = useState<ConversationFilter>('open');
  // Seçili süzgeç hatırlanır: geniş ekranda ayrıntının yanındaki liste aynı süzgeçle gelir (ekran-tablet-09).
  const setFilter = (f: ConversationFilter) => {
    setFilterState(f);
    rememberConversationFilter(f);
  };
  const [q, setQ] = useSearchInUrl();
  const [customer, setCustomer] = useState<{ id: string; name: string | null } | null>(null);
  const query = useDeferredValue(q.trim());
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const f = p.get('filter');
    if (f && (CONVERSATION_FILTERS as readonly string[]).includes(f)) setFilter(f as ConversationFilter);
    if (p.get('customerId')) setCustomer({ id: p.get('customerId')!, name: p.get('customerName') });
  }, []);
  const summary = useConversationSummary(customer?.id);
  const s = summary.data;
  const list = useInfiniteQuery({
    queryKey: ['conversations', 'list', filter, query, customer?.id ?? ''],
    initialPageParam: '',
    queryFn: ({ pageParam }) =>
      api<{ items: StaffConversation[]; nextCursor: string | null }>(
        `/conversations?${new URLSearchParams({ filter, limit: '30', ...(query ? { q: query } : {}), ...(customer ? { customerId: customer.id } : {}), ...(pageParam ? { cursor: pageParam } : {}) })}`,
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const tabs: ConversationFilter[] = ['unassigned', 'mine', 'open', 'resolved', 'all'];
  return (
    <div>
      <PageHeader
        icon={<MessagesSquare />}
        title={t('title')}
        description={t('description')}
        stats={tabs.map((f) => ({
          key: f,
          label: t(`filter.${f}`),
          value: s?.[f] ?? '–',
          tone: f === 'unassigned' && s?.unassigned ? 'warning' : f === 'resolved' ? 'success' : 'neutral',
          active: filter === f,
          onClick: () => setFilter(f),
        }))}
      />
      <Card>
        <ListBar className="flex flex-wrap items-center gap-3 border-b border-line p-3">
          <label className="relative min-w-48 flex-1">
            <span className="sr-only">{t('search')}</span>
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search')} className="ps-9" />
          </label>
          {customer && (
            <button type="button" onClick={() => setCustomer(null)} className="h-8 shrink-0 rounded-full border border-brand bg-brand-soft px-3 text-note font-medium whitespace-nowrap text-brand-strong">
              {t('customerFilterClear', { name: customer.name ?? '' })}
            </button>
          )}
        </ListBar>
        {list.isLoading ? (
          <div className="flex flex-col gap-2 p-4">
            <Skeleton className="h-16" />
            <Skeleton className="h-16" />
          </div>
        ) : list.isError ? (
          <LoadError error={list.error} retrying={list.isFetching} onRetry={() => void list.refetch()} />
        ) : !rows.length ? (
          <EmptyState icon={<MessagesSquare />} title={query || customer ? t('emptySearch') : t(`empty.${filter}`)} description={t('emptyHint')} />
        ) : (
          <ul className="divide-y divide-line" data-testid="conversation-list">
            {rows.map((c) => (
              <ConversationRow key={c.id} c={c} when={d.relative(c.lastMessageAt)} />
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
