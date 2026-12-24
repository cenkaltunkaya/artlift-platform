import { DESIGN_TOKENS, themeColors, type ThemeColors } from '@artlift/shared';
import { useMemo, useSyncExternalStore } from 'react';
import { useColorScheme } from 'react-native';

/** Web ile aynı tasarım belirteçleri (`packages/shared/src/design-tokens.ts`). */
export const T = DESIGN_TOKENS;

/**
 * Firmanın marka rengi (denetim 24.12.2026, marka-10): Ayarlar'da seçilen renk web'de olduğu gibi uygulamada da
 * geçerlidir. Oturum açılınca/kapanınca `setBrandColor` çağrılır (app-state); renk yoksa varsayılan mavi.
 */
let brandHex: string | null = null;
const listeners = new Set<() => void>();
export function setBrandColor(hex: string | null | undefined) {
  const next = hex ?? null;
  if (next === brandHex) return;
  brandHex = next;
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const snapshot = () => brandHex;

export function useColors(): ThemeColors {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const brand = useSyncExternalStore(subscribe, snapshot, snapshot);
  return useMemo(() => themeColors(scheme, brand), [scheme, brand]);
}
