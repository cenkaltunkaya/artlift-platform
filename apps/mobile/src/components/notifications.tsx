import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { View } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../app-state';
import { appRouteForUrl } from '../push/channels';
import { dateTime } from '../lib/time';
import { useLocale } from '../i18n';
import { T } from '../ui/theme';
import { Button, Card, Empty, H2, P, Screen } from '../ui/kit';
import { StatusBanners } from './banners';
import { openWeb } from './web-link';

type Notification = { id: string; type: string; title: string; body: string; data: Record<string, string | number | boolean>; readAt: string | null; createdAt: string; urgent?: boolean };

/** Web zilindeki bağlantı kuralının sade hâli: kayıt sayfası, uygulamada varsa uygulamada açılır. */
function webHref(n: Notification, can: (p: string) => boolean): string | null {
  const d = n.data ?? {};
  if (typeof d.partRequestId === 'string' && can('quote.create') && n.type !== 'fault.parts_approved' && n.type !== 'fault.parts_rejected')
    return `/part-requests/${d.partRequestId}`;
  if (typeof d.workOrderId === 'string') return can('workorder.read') ? `/work-orders/${d.workOrderId}` : `/field/work-orders/${d.workOrderId}`;
  if (typeof d.faultId === 'string') return can('fault.read') ? `/faults/${d.faultId}` : `/field/faults/${d.faultId}`;
  if (typeof d.quoteId === 'string') return `/quotes/${d.quoteId}`;
  if (typeof d.elevatorId === 'string' && n.type.startsWith('portal.')) return `/portal/elevators/${d.elevatorId}`;
  if (typeof d.url === 'string') return d.url;
  return null;
}

export function NotificationsScreen() {
  const { services, session } = useApp();
  const t = useTranslations('mobile.office');
  const tAll = useTranslations();
  const { locale } = useLocale();
  const qc = useQueryClient();
  const side = session.status === 'signedIn' ? session.side : null;
  const perms = new Set(session.status === 'signedIn' ? session.me.permissions : []);
  const q = useQuery({ queryKey: ['notifications'], queryFn: () => services.api.get<{ items: Notification[]; unread: number }>('/notifications') });
  const readAll = useMutation({ mutationFn: () => services.api.post('/notifications/read-all'), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
  const title = (n: Notification) => {
    const params = Object.fromEntries(Object.entries(n.data ?? {}).map(([k, v]) => [k, typeof v === 'number' ? v : String(v)]));
    return tAll.has(n.title as never) ? tAll(n.title as never, params as never) : n.title;
  };
  const open = (n: Notification) => {
    void services.api.post(`/notifications/${n.id}/read`).then(() => qc.invalidateQueries({ queryKey: ['notifications'] }));
    const href = webHref(n, (p) => perms.has(p));
    if (!href) return;
    const inApp = appRouteForUrl(href, side);
    if (inApp) router.push(inApp as never);
    else void openWeb(href);
  };
  return (
    <Screen refreshing={q.isFetching} onRefresh={() => void q.refetch()}>
      <StatusBanners />
      <H2 right={q.data?.unread ? <Button small variant="ghost" title={t('markAllRead')} onPress={() => readAll.mutate()} /> : null}>{t('notifications')}</H2>
      {q.data?.items.length === 0 && <Empty text={t('noNotifications')} />}
      {q.isError && <P tone="danger">{tAll('common.loadFailed')}</P>}
      <View style={{ gap: T.space.sm }}>
        {q.data?.items.map((n) => (
          <Card key={n.id} onPress={() => open(n)} tone={n.urgent ? 'danger' : !n.readAt ? 'brand' : undefined}>
            <P bold={!n.readAt}>{title(n)}</P>
            {n.body ? <P small muted>{n.body}</P> : null}
            <P small muted>{dateTime(n.createdAt, locale)}</P>
          </Card>
        ))}
      </View>
    </Screen>
  );
}
