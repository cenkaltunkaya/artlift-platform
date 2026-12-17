import type { AccountDeletionMode, AccountDeletionWarning } from '@artlift/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../../src/app-state';
import { useErrorText } from '../../src/i18n';
import { Banner, Button, Card, Field, H1, P, Screen } from '../../src/ui/kit';

type Preview = { mode: AccountDeletionMode; warnings: AccountDeletionWarning[] };

/**
 * Hesabımı sil (Apple ve Google zorunlu; mimari M.6). Müşteri tarafı kişi: anonimleştirme (oturumlar kapanır, sunucu
 * SESSION_WIPE sinyali verir). Personel: silme talebi (yasal saklama nedeniyle hemen silinmez).
 */
export default function DeleteAccount() {
  const { services, session } = useApp();
  const t = useTranslations('mobile.account');
  const tc = useTranslations('mobile.common');
  const errorText = useErrorText();
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const totpOn = session.status === 'signedIn' && session.me.user.totpEnabled;
  const pre = useQuery({ queryKey: ['delete-account'], queryFn: () => services.api.get<Preview>('/me/delete-account') });
  const del = useMutation({
    mutationFn: () => services.api.post<{ mode: AccountDeletionMode }>('/me/delete-account', { password, ...(totpOn && totp ? { totp: totp.trim() } : {}), source: 'APP' }),
    onSuccess: async (r) => {
      if (r.mode === 'ANONYMIZE') {
        Alert.alert(t('deleteTitle'), t('doneAnonymized'));
        await services.session.wipe(); // oturumlar sunucuda kapandı; telefondaki veri de silinir
      } else setDone(t('doneRequest'));
    },
  });
  const mode = pre.data?.mode;
  return (
    <Screen>
      <Stack.Screen options={{ title: t('deleteTitle'), headerShown: true }} />
      <H1>{t('deleteTitle')}</H1>
      {pre.isError && <Banner tone="danger" text={errorText(pre.error)} />}
      {mode && <P>{mode === 'ANONYMIZE' ? t('anonymizeIntro') : t('requestIntro')}</P>}
      {pre.data?.warnings.includes('LAST_MANAGER') && <Banner tone="danger" text={t('lastManager')} />}
      {pre.data?.warnings.includes('REQUEST_OPEN') && <Banner tone="warning" text={t('requestOpen')} />}
      {done ? (
        <Banner tone="success" text={done} />
      ) : (
        <Card>
          <Field label={t('password')} secureTextEntry value={password} onChangeText={setPassword} />
          {totpOn && <Field label={t('totp')} keyboardType="number-pad" maxLength={6} value={totp} onChangeText={setTotp} />}
          {del.isError && <P tone="danger">{errorText(del.error)}</P>}
          <Button
            variant="danger"
            title={mode === 'REQUEST' ? t('confirmRequest') : t('confirmDelete')}
            disabled={!mode || !password || pre.data?.warnings.includes('REQUEST_OPEN')}
            loading={del.isPending}
            onPress={() => del.mutate()}
          />
          <P small muted>{tc('required')}</P>
        </Card>
      )}
    </Screen>
  );
}
