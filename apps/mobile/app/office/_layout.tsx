import { Stack } from 'expo-router';
import { useTranslations } from 'use-intl';
import { headerTitleStyle } from '../../src/ui/font';
import { useColors } from '../../src/ui/theme';

export default function OfficeLayout() {
  const c = useColors();
  const t = useTranslations('mobile.office');
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: c.night }, headerTitleStyle: headerTitleStyle(), headerTintColor: '#ffffff', contentStyle: { backgroundColor: c.canvas } }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="faults/[id]" options={{ title: t('faults') }} />
      <Stack.Screen name="part-requests/[id]" options={{ title: t('parts') }} />
    </Stack>
  );
}
