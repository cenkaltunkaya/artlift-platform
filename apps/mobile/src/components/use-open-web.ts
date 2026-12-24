import { useCallback } from 'react';
import { Alert } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../app-state';
import { openWeb } from './web-link';

/**
 * 24.12.2026 — web'de açılan işler (izin, harcama, zimmet…) internet ister. Çekim yokken tarayıcıyı boş sayfayla
 * açmak yerine sebep söylenir. Uygulamanın kendi ekranları (bakım, arıza, tahsilat, günü başlat) çekimsiz çalışır.
 */
export function useOpenWeb() {
  const { online } = useApp();
  const t = useTranslations('mobile.common');
  return useCallback(
    (path: string) => {
      if (!online) {
        Alert.alert(t('needsConnection'), t('webNeedsInternet'));
        return;
      }
      void openWeb(path);
    },
    [online, t],
  );
}
