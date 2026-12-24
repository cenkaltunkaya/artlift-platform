import { Tabs } from 'expo-router';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { QuickCreateButton } from '../../../src/components/quick-create';
import { useUnreadNotifications } from '../../../src/components/use-unread';
import { useOutbox } from '../../../src/field/data';
import { tabBadge } from '../../../src/push/notification-list';
import { countsAsWaiting } from '../../../src/offline/outbox';
import { tabIcon, tabScreenOptions } from '../../../src/ui/icon';
import { useColors } from '../../../src/ui/theme';

export default function FieldTabs() {
  const t = useTranslations('mobile.tabs');
  const c = useColors();
  useApp();
  const ob = useOutbox();
  // mobil-16: zil sekmesinde okunmamış bildirim sayısı (simgedeki sayı da buradan güncellenir).
  const unread = useUnreadNotifications();
  // mobil-10: ofise iletilemeyeceği kesinleşen kayıt rozette sayılmaz (yapılacak gönderim kalmadı).
  const pending = (ob.data ?? []).filter(countsAsWaiting).length;
  return (
    <Tabs screenOptions={{ ...tabScreenOptions(c), headerRight: () => <QuickCreateButton side="field" /> }}>
      <Tabs.Screen name="index" options={{ title: t('today'), tabBarIcon: tabIcon('today-outline') }} />
      <Tabs.Screen name="scan" options={{ title: t('scan'), tabBarIcon: tabIcon('qr-code-outline') }} />
      <Tabs.Screen
        name="outbox"
        options={{
          // Ad her yerde "Bekleyen işlemler" (24.12.2026); beş sekmeli alt çubuğa sığmadığı için sekme etiketi kısadır.
          title: t('outbox'),
          tabBarLabel: t('outboxShort'),
          tabBarAccessibilityLabel: t('outbox'),
          tabBarBadge: pending || undefined,
          tabBarIcon: tabIcon('cloud-upload-outline'),
        }}
      />
      <Tabs.Screen name="notifications" options={{ title: t('notifications'), tabBarIcon: tabIcon('notifications-outline'), tabBarBadge: tabBadge(unread) }} />
      <Tabs.Screen name="me" options={{ title: t('me'), tabBarIcon: tabIcon('person-outline') }} />
    </Tabs>
  );
}
