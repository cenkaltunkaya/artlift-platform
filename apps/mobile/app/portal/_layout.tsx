import { Stack } from 'expo-router';
import { useTranslations } from 'use-intl';
import { headerTitleStyle } from '../../src/ui/font';
import { useColors } from '../../src/ui/theme';

export default function PortalLayout() {
  const c = useColors();
  const t = useTranslations('mobile.portal');
  const tm = useTranslations('portalMessages');
  const tq = useTranslations('portalQuotes');
  const tu = useTranslations('portalUsers');
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: c.night }, headerTitleStyle: headerTitleStyle(), headerTintColor: '#ffffff', contentStyle: { backgroundColor: c.canvas } }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="elevators/[id]" options={{ title: t('home') }} />
      <Stack.Screen name="account" options={{ title: t('account.title') }} />
      <Stack.Screen name="quotes/index" options={{ title: tq('title') }} />
      <Stack.Screen name="quotes/[id]" options={{ title: tq('title') }} />
      <Stack.Screen name="approvals" options={{ title: tu('approvalsTitle') }} />
      <Stack.Screen name="messages/new" options={{ title: tm('new.title') }} />
      <Stack.Screen name="messages/[id]" options={{ title: tm('title') }} />
    </Stack>
  );
}
