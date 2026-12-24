'use client';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ChevronRight, CloudOff, Paperclip } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { MobileTabSelect } from '@/components/ui/mobile-filters';
import { errorReason, type UnprocessedPage } from '@/lib/field-unprocessed';
import { fullName, useDate } from '@/lib/format';
import { LoadError } from '@/components/ui/load-error';
import { UNPROCESSED_STATUS_TONE } from '@/lib/status-tones';

const TABS = ['OPEN', 'LINKED', 'CLOSED', 'ALL'] as const;
type Tab = (typeof TABS)[number];

/**
 * Aşama 14 (mimari M.4): telefondan gönderilip sunucunun kabul etmediği saha kayıtları. Saha emeği kaybolmasın diye
 * ofis burada görür; ayrıntıdan kayda bağlar veya gerekçeyle kapatır. İzin: field.unprocessed (sunucu da denetler).
 */
function UnprocessedList() {
  const t = useTranslations('fieldUnprocessed');
  const tr = useTranslations();
  const d = useDate();
  const params = useSearchParams();
  const router = useRouter();
  const raw = params.get('status');
  const tab: Tab = TABS.includes(raw as Tab) ? (raw as Tab) : 'OPEN';
  const list = useInfiniteQuery({
    queryKey: ['field-unprocessed', 'list', tab],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ status: tab, limit: '50' });
      if (pageParam) p.set('cursor', pageParam);
      return api<UnprocessedPage>(`/field/unprocessed?${p}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: 60_000,
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const openCount = list.data?.pages[0]?.openCount ?? null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader icon={<CloudOff />} title={t('title')} description={t('description')} />
      <Card>
        <div className="border-b border-line p-3 lg:hidden">
          <MobileTabSelect
            label={t('tabs')}
            value={tab}
            onChange={(k) => router.replace(k === 'OPEN' ? '/field-unprocessed' : `/field-unprocessed?status=${k}`, { scroll: false })}
            className="w-full max-w-none"
            tabs={TABS.map((k) => ({ key: k, label: t(`tab.${k}`), count: k === 'OPEN' ? openCount : null, tone: 'danger' as const }))}
          />
        </div>
        <div className="overflow-x-auto border-b border-line p-3 max-lg:hidden">
          <div className="flex w-max gap-1 rounded-lg bg-canvas p-1" role="tablist" aria-label={t('tabs')}>
            {TABS.map((k) => (
              <button
                key={k}
                role="tab"
                aria-selected={tab === k}
                onClick={() => router.replace(k === 'OPEN' ? '/field-unprocessed' : `/field-unprocessed?status=${k}`, { scroll: false })}
                className={cn('flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap', tab === k ? 'bg-surface shadow-sm' : 'text-muted')}
              >
                {t(`tab.${k}`)}
                {k === 'OPEN' && openCount !== null && (
                  <span data-testid="unprocessed-open-count" className={cn('rounded-full px-1.5 text-xs tabular-nums', openCount > 0 ? 'bg-danger text-white' : 'bg-line/70')}>
                    {openCount}
                  </span>
                )}
              </button>
            ))}
          </div>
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
          <EmptyState icon={<CloudOff />} title={t(`empty.${tab}`)} description={tab === 'OPEN' ? t('emptyHint') : undefined} />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.id}>
                <Link href={`/field-unprocessed/${r.id}`} className={cn('flex min-h-16 items-center gap-3 px-4 py-3 hover:bg-canvas/60', r.status === 'OPEN' && 'bg-danger-soft/40')}>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{t(`action.${r.action}`)}</span>
                      <Badge tone={UNPROCESSED_STATUS_TONE[r.status]}>{t(`status.${r.status}`)}</Badge>
                      {r.fileCount > 0 && (
                        <Badge>
                          <Paperclip className="size-3.5" aria-hidden />
                          {t('files', { count: r.fileCount })}
                        </Badge>
                      )}
                    </span>
                    <span className="mt-0.5 block text-[0.8125rem] text-muted">
                      {r.user ? fullName(r.user) : '—'} · {t('occurredAt', { time: d.dateTime(r.occurredAt) })}
                    </span>
                    <span className="block text-[0.8125rem] text-muted">{errorReason(r.errorCode, r.errorStatus, tr)}</span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}
        {list.hasNextPage && (
          <div className="border-t border-line p-3 text-center">
            <Button variant="ghost" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
              {t('loadMore')}
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}

export default function FieldUnprocessedPage() {
  return (
    <Suspense>
      <UnprocessedList />
    </Suspense>
  );
}
