import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../src/app-state';
import { sideHome } from '../src/auth/gate';
import { APP_VERSION } from '../src/config';
import { updateView } from '../src/lib/update-view';
import { Banner, Button, Card, H1, P, Screen } from '../src/ui/kit';

/**
 * 426 APP_UPDATE_REQUIRED (mimari M.7): yeni iş başlatılamaz; bekleyen kayıtlar yine gönderilir (saha gönderim uçları
 * sürüm denetiminden muaf). mobil-20: isteğe bağlı güncellemede ayrı metin + "Sonra"; mağaza adresi yoksa yol tarifi;
 * bekleyen gönderimler düğmesi yalnız saha tarafında.
 */
export default function Update() {
  const { update, storeUrl, services, flushNow, session } = useApp();
  const t = useTranslations('mobile.update');
  const tf = useTranslations('mobile.field.outbox');
  const tm = useTranslations('mobile.field.me');
  const [pending, setPending] = useState(0);
  const signedIn = session.status === 'signedIn';
  const side = signedIn ? session.side : null;
  const v = updateView({ required: update, optionalStoreUrl: storeUrl, signedIn, side });
  useEffect(() => {
    if (!v.showOutbox) return;
    void services.outbox.pendingSummary().then((s) => setPending(s.count));
    void flushNow().then(() => services.outbox.pendingSummary().then((s) => setPending(s.count)));
  }, [services, flushNow, v.showOutbox]);
  const later = () => {
    if (router.canGoBack()) router.back();
    else router.replace((side ? sideHome(side) : '/') as never);
  };
  return (
    <Screen edges={['top', 'bottom']} testID="update-screen">
      <Card tone={v.mode === 'required' ? 'warning' : 'brand'}>
        <H1>{v.mode === 'required' ? t('title') : t('optionalTitle')}</H1>
        <P>{v.mode === 'required' ? t('body') : t('optionalBody')}</P>
        <P small muted>
          {v.showMinVersion ? `${t('minVersion', { version: update?.minVersion ?? '' })} · ` : ''}
          {tm('version', { version: APP_VERSION })}
        </P>
        {v.storeUrl ? (
          <Button title={t('store')} onPress={() => void Linking.openURL(v.storeUrl ?? '').catch(() => undefined)} testID="update-store" />
        ) : (
          <P small>{t('noStore')}</P>
        )}
      </Card>
      {v.showOutbox && pending > 0 && <Banner tone="brand" text={t('pending', { count: pending })} />}
      {v.showOutbox && <Button variant="secondary" title={tf('title')} onPress={() => router.push('/field/outbox')} testID="update-outbox" />}
      {v.canLater && <Button variant="ghost" title={t('later')} onPress={later} testID="update-later" />}
    </Screen>
  );
}
