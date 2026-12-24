import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useTranslations } from 'use-intl';
import { useApp } from '../app-state';
import { notificationTarget } from '../push/channels';
import { flattenPages, notificationsPath, unreadOf, type NotificationPage } from '../push/notification-list';
import { dateTime } from '../lib/time';
import { useLocale } from '../i18n';
import { Button, Card, Empty, H2, ListScreen, P } from '../ui/kit';
import { StatusBanners } from './banners';
import { openWeb } from './web-link';

type Notification = { id: string; type: string; title: string; body: string; data: Record<string, string | number | boolean>; readAt: string | null; createdAt: string; urgent?: boolean };

export function NotificationsScreen() {
  const { services, session } = useApp();
  const t = useTranslations('mobile.office');
  const tAll = useTranslations();
  const { locale } = useLocale();
  const qc = useQueryClient();
  const side = session.status === 'signedIn' ? session.side : null;
  const perms = new Set(session.status === 'signedIn' ? session.me.permissions : []);
  // mobil-16: liste sayfalıdır; aşağıdaki düğmeyle eski bildirimlere inilir (eskiden yalnız son 20 görünüyordu).
  const q = useInfiniteQuery({
    queryKey: ['notifications', 'list'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => services.api.get<NotificationPage<Notification>>(notificationsPath(pageParam)),
    getNextPageParam: (last) => last.nextCursor ?? null,
  });
  const items = flattenPages(q.data?.pages);
  const unread = unreadOf(q.data?.pages);
  const readAll = useMutation({ mutationFn: () => services.api.post('/notifications/read-all'), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
  const title = (n: Notification) => {
    const params = Object.fromEntries(Object.entries(n.data ?? {}).map(([k, v]) => [k, typeof v === 'number' ? v : String(v)]));
    return tAll.has(n.title as never) ? tAll(n.title as never, params as never) : n.title;
  };
  const open = (n: Notification) => {
    void services.api.post(`/notifications/${n.id}/read`).then(() => qc.invalidateQueries({ queryKey: ['notifications'] }));
    const to = notificationTarget(n, side, (p) => perms.has(p));
    if (!to) return;
    if ('app' in to) router.push(to.app as never);
    else void openWeb(to.web);
  };
  // mobil-17: liste yalnız görünen satırlarıyla çizilir; sona yaklaşınca devamı kendiliğinden istenir (düğme de durur).
  return (
    <ListScreen
      testID="notifications"
      refreshing={q.isFetching && !q.isFetchingNextPage}
      onRefresh={() => void q.refetch()}
      onEndReached={() => {
        if (q.hasNextPage && !q.isFetchingNextPage) void q.fetchNextPage();
      }}
      header={
        <>
          <StatusBanners />
          <H2 right={unread ? <Button small variant="ghost" title={t('markAllRead')} onPress={() => readAll.mutate()} /> : null}>{t('notifications')}</H2>
          {q.data && items.length === 0 && <Empty text={t('noNotifications')} />}
          {q.isError && <P tone="danger">{tAll('common.loadFailed')}</P>}
        </>
      }
      footer={q.hasNextPage ? <Button variant="secondary" title={t('loadMore')} loading={q.isFetchingNextPage} onPress={() => void q.fetchNextPage()} testID="notifications-more" /> : undefined}
      data={items}
      keyExtractor={(n) => n.id}
      renderItem={(n) => (
          <Card onPress={() => open(n)} tone={n.urgent ? 'danger' : !n.readAt ? 'brand' : undefined}>
            <P bold={!n.readAt}>{title(n)}</P>
            {n.body ? <P small muted>{n.body}</P> : null}
            <P small muted>{dateTime(n.createdAt, locale)}</P>
          </Card>
      )}
    />
  );
}
