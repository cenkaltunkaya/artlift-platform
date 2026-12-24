import { useQuery } from '@tanstack/react-query';
import { Tabs } from 'expo-router';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { useUnreadNotifications } from '../../../src/components/use-unread';
import { tabBadge } from '../../../src/push/notification-list';
import { tabIcon, tabScreenOptions } from '../../../src/ui/icon';
import { useColors } from '../../../src/ui/theme';

export default function PortalTabs() {
  const t = useTranslations('mobile.tabs');
  const c = useColors();
  const { session, services } = useApp();
  const canReport = session.status === 'signedIn' && session.me.permissions.includes('portal.report');
  // 22.12.2026: Mesajlar sekmesinde okunmamış duyuru + yanıtı okunmamış konuşma sayısı.
  const inbox = useQuery({ queryKey: ['portal-inbox'], queryFn: () => services.api.get<{ total: number }>('/portal/inbox'), refetchInterval: 60_000, enabled: session.status === 'signedIn' });
  const unread = inbox.data?.total ?? 0;
  const unreadNotifications = useUnreadNotifications();
  return (
    <Tabs screenOptions={tabScreenOptions(c)}>
      <Tabs.Screen name="index" options={{ title: t('home'), tabBarIcon: tabIcon('business-outline') }} />
      <Tabs.Screen name="report" options={{ title: t('report'), href: canReport ? undefined : null, tabBarIcon: tabIcon('alert-circle-outline') }} />
      <Tabs.Screen name="messages" options={{ title: t('messages'), tabBarIcon: tabIcon('chatbubbles-outline'), tabBarBadge: unread ? (unread > 99 ? '99+' : unread) : undefined }} />
      <Tabs.Screen name="notifications" options={{ title: t('notifications'), tabBarIcon: tabIcon('notifications-outline'), tabBarBadge: tabBadge(unreadNotifications) }} />
      <Tabs.Screen name="me" options={{ title: t('me'), tabBarIcon: tabIcon('person-outline') }} />
    </Tabs>
  );
}
