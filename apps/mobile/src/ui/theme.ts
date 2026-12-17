import { DESIGN_TOKENS, type ThemeColors } from '@artlift/shared';
import { useColorScheme } from 'react-native';

/** Web ile aynı tasarım belirteçleri (`packages/shared/src/design-tokens.ts`). */
export const T = DESIGN_TOKENS;

export function useColors(): ThemeColors {
  return useColorScheme() === 'dark' ? T.dark : T.light;
}
