import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';
import type { ColorValue } from 'react-native';
import { headerTitleStyle, withBrandFont } from './font';

type Name = ComponentProps<typeof Ionicons>['name'];

/** Alt sekme simgesi. */
export const tabIcon =
  (name: Name) =>
  ({ color, size }: { color: ColorValue; size: number }) => <Ionicons name={name} color={color as string} size={size} />;

/** Üç tarafın (saha/ofis/portal) ortak alt sekme ve başlık görünümü. */
export const tabScreenOptions = (c: { night: string; brand: string; brandText?: string }) => ({
  headerStyle: { backgroundColor: c.night },
  headerTitleStyle: headerTitleStyle(),
  headerTintColor: '#ffffff',
  tabBarActiveTintColor: c.brandText ?? c.brand,
  tabBarStyle: { minHeight: 60 },
  tabBarLabelStyle: withBrandFont({ fontSize: 12, fontWeight: '600' as const }),
});
