import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';
import type { ColorValue } from 'react-native';

type Name = ComponentProps<typeof Ionicons>['name'];

/** Alt sekme simgesi. */
export const tabIcon =
  (name: Name) =>
  ({ color, size }: { color: ColorValue; size: number }) => <Ionicons name={name} color={color as string} size={size} />;

/** Üç tarafın (saha/ofis/portal) ortak alt sekme ve başlık görünümü. */
export const tabScreenOptions = (c: { night: string; brand: string; brandText?: string }) => ({
  headerStyle: { backgroundColor: c.night },
  headerTintColor: '#ffffff',
  tabBarActiveTintColor: c.brandText ?? c.brand,
  tabBarStyle: { minHeight: 60 },
  tabBarLabelStyle: { fontSize: 12, fontWeight: '600' as const },
});
