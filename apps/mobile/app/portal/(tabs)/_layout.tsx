import { Tabs } from 'expo-router';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { tabIcon, tabScreenOptions } from '../../../src/ui/icon';
import { useColors } from '../../../src/ui/theme';

export default function PortalTabs() {
  const t = useTranslations('mobile.tabs');
  const c = useColors();
  const { session } = useApp();
  const canReport = session.status === 'signedIn' && session.me.permissions.includes('portal.report');
  return (
    <Tabs screenOptions={tabScreenOptions(c)}>
      <Tabs.Screen name="index" options={{ title: t('home'), tabBarIcon: tabIcon('business-outline') }} />
      <Tabs.Screen name="report" options={{ title: t('report'), href: canReport ? undefined : null, tabBarIcon: tabIcon('alert-circle-outline') }} />
      <Tabs.Screen name="notifications" options={{ title: t('notifications'), tabBarIcon: tabIcon('notifications-outline') }} />
      <Tabs.Screen name="me" options={{ title: t('me'), tabBarIcon: tabIcon('person-outline') }} />
    </Tabs>
  );
}
