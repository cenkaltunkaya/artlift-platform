import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { I18nManager, Pressable, type ColorValue } from 'react-native';
import { useTranslations } from 'use-intl';

/**
 * Saha ekranlarının başlığındaki geri düğmesi: eldivenle basılabilsin diye en az 44x44 (saha taraması 19.12, 2a: 30 px
 * kalıyordu). Yön bağımsız: sağdan sola dilde ok döner. Geri gidilecek ekran yoksa Bugün'e döner.
 */
export function HeaderBack({ tintColor }: { tintColor?: ColorValue }) {
  const t = useTranslations('mobile.common');
  return (
    <Pressable
      testID="header-back"
      accessibilityRole="button"
      accessibilityLabel={t('back')}
      hitSlop={4}
      onPress={() => (router.canGoBack() ? router.back() : router.replace('/field'))}
      style={({ pressed }) => ({ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', marginStart: -8, opacity: pressed ? 0.6 : 1 })}
    >
      <Ionicons name={I18nManager.isRTL ? 'chevron-forward' : 'chevron-back'} size={28} color={typeof tintColor === 'string' ? tintColor : '#ffffff'} />
    </Pressable>
  );
}
