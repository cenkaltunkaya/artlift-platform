import { Stack } from 'expo-router';
import { useTranslations } from 'use-intl';
import { useColors } from '../../src/ui/theme';

export default function FieldLayout() {
  const c = useColors();
  const t = useTranslations('mobile.field');
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: c.night }, headerTintColor: '#ffffff', contentStyle: { backgroundColor: c.canvas } }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="[id]" options={{ title: t('maintenance.title') }} />
      <Stack.Screen name="faults/[id]" options={{ title: t('fault.title') }} />
      <Stack.Screen name="faults/index" options={{ title: t('pool') }} />
      <Stack.Screen name="work-orders/[id]" options={{ title: t('workOrder.title') }} />
      <Stack.Screen name="inspections/new" options={{ title: t('inspection.title') }} />
      <Stack.Screen name="elevators/[id]" options={{ title: '' }} />
      <Stack.Screen name="stock" options={{ title: t('stock') }} />
    </Stack>
  );
}
