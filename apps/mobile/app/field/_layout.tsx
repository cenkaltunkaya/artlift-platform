import { Stack } from 'expo-router';
import { useTranslations } from 'use-intl';
import { HeaderBack } from '../../src/field/header-back';
import { headerTitleStyle } from '../../src/ui/font';
import { useColors } from '../../src/ui/theme';

export default function FieldLayout() {
  const c = useColors();
  const t = useTranslations('mobile.field');
  const tc = useTranslations('account.collect');
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: c.night },
        headerTitleStyle: headerTitleStyle(),
        headerTintColor: '#ffffff',
        contentStyle: { backgroundColor: c.canvas },
        // Geri oku en az 44x44 (eldiven).
        headerLeft: ({ tintColor }) => <HeaderBack tintColor={tintColor} />,
      }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="[id]" options={{ title: t('maintenance.title') }} />
      <Stack.Screen name="faults/[id]" options={{ title: t('fault.title') }} />
      <Stack.Screen name="faults/index" options={{ title: t('pool') }} />
      <Stack.Screen name="work-orders/[id]" options={{ title: t('workOrder.title') }} />
      <Stack.Screen name="inspections/new" options={{ title: t('inspection.title') }} />
      <Stack.Screen name="elevators/[id]" options={{ title: '' }} />
      <Stack.Screen name="stock" options={{ title: t('stock') }} />
      <Stack.Screen name="remote-elevator" options={{ title: t('remote.title') }} />
      <Stack.Screen name="new-fault" options={{ title: t('mobileToday.fault.title') }} />
      <Stack.Screen name="payments/new" options={{ title: tc('title') }} />
      <Stack.Screen name="payments/index" options={{ title: t('cash.link') }} />
    </Stack>
  );
}
