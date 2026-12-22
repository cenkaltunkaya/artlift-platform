import { Stack } from 'expo-router';
import { useTranslations } from 'use-intl';
import { useColors } from '../../src/ui/theme';

export default function PortalLayout() {
  const c = useColors();
  const t = useTranslations('mobile.portal');
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: c.night }, headerTintColor: '#ffffff', contentStyle: { backgroundColor: c.canvas } }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="elevators/[id]" options={{ title: t('home') }} />
      <Stack.Screen name="account" options={{ title: t('account.title') }} />
    </Stack>
  );
}
