import { router } from 'expo-router';
import { Linking, Platform } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../app-state';
import { Banner } from '../ui/kit';

/** Ekran üstü uyarıları: çekim yok, bildirim kapalı (B.5: kalıcı kırmızı uyarı), yeni sürüm. */
export function StatusBanners({ showPush = true }: { showPush?: boolean }) {
  const { online, push, refreshPush, updateAvailable } = useApp();
  const t = useTranslations('mobile');
  return (
    <>
      {!online && <Banner testID="banner-offline" text={t('common.offline')} tone="warning" />}
      {showPush && Platform.OS !== 'web' && push && (push.pushStatus === 'DENIED' || push.pushStatus === 'NOT_ASKED') && (
        <Banner
          testID="banner-push-off"
          tone="danger"
          text={t('push.off')}
          onPress={() => {
            if (push.pushStatus === 'DENIED') void Linking.openSettings();
            else void refreshPush(true);
          }}
        />
      )}
      {showPush && push?.pushStatus === 'UNSUPPORTED' && Platform.OS !== 'web' && <Banner tone="warning" text={t('push.unsupported')} />}
      {Platform.OS === 'android' && push?.pushStatus === 'GRANTED' && !push.dndOverride && (
        <Banner tone="brand" text={t('push.dndHint')} onPress={() => void Linking.openSettings()} />
      )}
      {updateAvailable && <Banner tone="brand" text={t('update.available')} onPress={() => router.push('/update')} />}
    </>
  );
}
