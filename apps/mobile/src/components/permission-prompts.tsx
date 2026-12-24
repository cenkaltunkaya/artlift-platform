import { useEffect } from 'react';
import { Alert, Linking, Platform } from 'react-native';
import { useTranslations } from 'use-intl';
import { setPermissionDeniedHandler } from '../lib/permission';
import { Button } from '../ui/kit';

const openSettings = () => void Linking.openSettings().catch(() => undefined);

/**
 * mobil-11: kamera/konum izni yokken düğmeler sessiz kalmaz. İzin reddedildiyse sorunun telefon ayarında olduğu açıkça
 * söylenir ve "Ayarları aç" ile doğrudan uygulamanın ayar sayfasına gidilir (bildirim izniyle aynı kalıp).
 */
export function PermissionPrompts() {
  const t = useTranslations('mobile.permissionDenied');
  useEffect(() => {
    if (Platform.OS === 'web') return;
    setPermissionDeniedHandler((kind) =>
      Alert.alert(t(`${kind}Title`), t(`${kind}Text`), [
        { text: t('later'), style: 'cancel' },
        { text: t('openSettings'), onPress: openSettings },
      ]),
    );
    return () => setPermissionDeniedHandler(null);
  }, [t]);
  return null;
}

export function OpenSettingsButton({ testID }: { testID?: string }) {
  const t = useTranslations('mobile.permissionDenied');
  return <Button variant="secondary" title={t('openSettings')} onPress={openSettings} testID={testID ?? 'open-settings'} />;
}
