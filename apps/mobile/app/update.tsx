import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../src/app-state';
import { APP_VERSION } from '../src/config';
import { Banner, Button, Card, H1, P, Screen } from '../src/ui/kit';

/**
 * 426 APP_UPDATE_REQUIRED (mimari M.7): yeni iş başlatılamaz; bekleyen kayıtlar yine gönderilir (saha gönderim uçları
 * sürüm denetiminden muaf).
 */
export default function Update() {
  const { update, services, flushNow, session } = useApp();
  const t = useTranslations('mobile.update');
  const tf = useTranslations('mobile.field.outbox');
  const tm = useTranslations('mobile.field.me');
  const [pending, setPending] = useState(0);
  useEffect(() => {
    void services.outbox.pendingSummary().then((s) => setPending(s.count));
    void flushNow().then(() => services.outbox.pendingSummary().then((s) => setPending(s.count)));
  }, [services, flushNow]);
  return (
    <Screen edges={['top', 'bottom']} testID="update-screen">
      <Card tone="warning">
        <H1>{update ? t('title') : t('available')}</H1>
        <P>{t('body')}</P>
        <P small muted>
          {t('minVersion', { version: update?.minVersion ?? '-' })} · {tm('version', { version: APP_VERSION })}
        </P>
        {update?.storeUrl ? <Button title={t('store')} onPress={() => void Linking.openURL(update.storeUrl)} /> : null}
      </Card>
      {pending > 0 && <Banner tone="brand" text={t('pending', { count: pending })} />}
      {session.status === 'signedIn' && (
        <Button variant="secondary" title={tf('title')} onPress={() => router.push('/field/outbox')} />
      )}
    </Screen>
  );
}
