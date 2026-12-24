import { Tabs } from 'expo-router';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { QuickCreateButton } from '../../../src/components/quick-create';
import { useUnreadNotifications } from '../../../src/components/use-unread';
import { tabBadge } from '../../../src/push/notification-list';
import { tabIcon, tabScreenOptions } from '../../../src/ui/icon';
import { useColors } from '../../../src/ui/theme';

export default function OfficeTabs() {
  const t = useTranslations('mobile.tabs');
  const to = useTranslations('mobile.office');
  const c = useColors();
  const { session } = useApp();
  const unread = useUnreadNotifications();
  const perms = new Set(session.status === 'signedIn' ? session.me.permissions : []);
  return (
    <Tabs screenOptions={{ ...tabScreenOptions(c), headerRight: () => <QuickCreateButton side="office" /> }}>
      <Tabs.Screen name="index" options={{ title: t('notifications'), tabBarIcon: tabIcon('notifications-outline'), tabBarBadge: tabBadge(unread) }} />
      <Tabs.Screen name="faults" options={{ title: t('faults'), href: perms.has('fault.read') ? undefined : null, tabBarIcon: tabIcon('warning-outline') }} />
      <Tabs.Screen name="parts" options={{ title: t('parts'), href: perms.has('quote.create') ? undefined : null, tabBarIcon: tabIcon('construct-outline') }} />
      <Tabs.Screen name="search" options={{ title: t('search'), tabBarIcon: tabIcon('search-outline') }} />
      <Tabs.Screen name="more" options={{ title: to('more'), tabBarIcon: tabIcon('ellipsis-horizontal') }} />
    </Tabs>
  );
}
