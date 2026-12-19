'use client';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Bell, BellOff, CheckCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { groupNotifications, NotificationItems, type Notification } from '@/components/notification-list';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/field';
import { LoadError } from '@/components/ui/load-error';
import { Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { useFiltersInUrl } from '@/lib/url-filters';

type NotificationPage = { items: Notification[]; nextCursor: string | null; unread: number };

/**
 * Ar-Ge tur 7: "Tüm bildirimler" — zil yalnız son 20'yi gösterir; burada eskilere sayfa sayfa inilir. Menüde yok:
 * zildeki "Tümünü gör" ve Ctrl+K ile açılır. Müşteri tarafı kişi de kendi bildirimlerini görür.
 */
function NotificationsList() {
  const t = useTranslations('notifications');
  const params = useSearchParams();
  const [onlyUnread, setOnlyUnread] = useState(params.get('unread') === 'true');
  const urlFilters = new URLSearchParams();
  if (onlyUnread) urlFilters.set('unread', 'true');
  useFiltersInUrl(urlFilters);
  const qc = useQueryClient();
  const list = useInfiniteQuery({
    queryKey: ['notifications', 'all', onlyUnread],
    queryFn: ({ pageParam }) => api<NotificationPage>(`/notifications?limit=30${onlyUnread ? '&unread=true' : ''}${pageParam ? `&cursor=${pageParam}` : ''}`),
    initialPageParam: '',
    getNextPageParam: (l) => l.nextCursor ?? undefined,
  });
  const readAll = useMutation({
    mutationFn: () => post('/notifications/read-all'),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
  const rows = groupNotifications(list.data?.pages.flatMap((p) => p.items) ?? []);
  const unread = list.data?.pages[0]?.unread ?? 0;
  return (
    <div>
      <PageHeader
        icon={<Bell />}
        title={t('pageTitle')}
        description={t('pageDescription')}
        actions={
          unread > 0 ? (
            <Button variant="secondary" loading={readAll.isPending} onClick={() => readAll.mutate()}>
              <CheckCheck className="size-4" aria-hidden />
              {t('markAllRead')}
            </Button>
          ) : undefined
        }
      />
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <Checkbox checked={onlyUnread} onChange={(e) => setOnlyUnread(e.target.checked)} label={t('onlyUnread')} />
          {unread > 0 && <span className="text-sm text-muted">{t('unreadCount', { count: unread })}</span>}
        </div>
        {list.isError ? (
          <LoadError error={list.error} retrying={list.isRefetching} onRetry={() => list.refetch()} />
        ) : list.isLoading ? (
          <div className="p-4">
            <Skeleton className="h-40" />
          </div>
        ) : !rows.length ? (
          <EmptyState icon={<BellOff className="size-8" />} title={onlyUnread ? t('emptyUnread') : t('empty')} description={onlyUnread ? undefined : t('emptyHint')} />
        ) : (
          <NotificationItems items={rows} />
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

export default function NotificationsPage() {
  return (
    <Suspense>
      <NotificationsList />
    </Suspense>
  );
}
