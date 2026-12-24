import { normalizePhone } from '@artlift/shared';
import { useState } from 'react';
import { Alert, Image, View } from 'react-native';
import { Text } from '../src/ui/text';
import { useTranslations } from 'use-intl';
import { ApiError } from '../src/api/client';
import { useApp } from '../src/app-state';
import { openWeb } from '../src/components/web-link';
import { useErrorText } from '../src/i18n';
import { T, useColors } from '../src/ui/theme';
import { LegalLinks } from '../src/components/legal-links';
import { Banner, Button, Card, Field, H1, P, Screen } from '../src/ui/kit';

/** Giriş: telefon + şifre; iki adımlı doğrulama açıksa ikinci adımda 6 haneli kod (mimari M.2). */
export default function Login() {
  const { services, session } = useApp();
  const t = useTranslations('mobile.auth');
  const tc = useTranslations('mobile.common');
  const errorText = useErrorText();
  const c = useColors();
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [needTotp, setNeedTotp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reason = session.status === 'signedOut' ? session.reason : null;

  const submit = async (discardOthers = false) => {
    const e164 = normalizePhone(phone);
    if (!e164) {
      setError(errorText({ body: { messageKey: 'errors.invalid_phone' } }));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await services.session.login({ phone: e164, password, ...(needTotp ? { totp: totp.trim() } : {}) }, { discardOthers });
      if (!r.ok) {
        Alert.alert(t('otherUserPendingTitle'), t('otherUserPending', { count: r.pending }), [
          { text: tc('cancel'), style: 'cancel' },
          { text: t('continueAnyway'), style: 'destructive', onPress: () => void submit(true) },
        ]);
        return;
      }
      if (r.mustChangePassword) {
        Alert.alert(t('title'), t('mustChangePassword'));
        void openWeb('/change-password');
      }
    } catch (e) {
      if (e instanceof ApiError && e.code === 'TOTP_REQUIRED') {
        setNeedTotp(true);
        return;
      }
      if (e instanceof ApiError && e.code === 'NO_CLIENT_ACCESS') setError(t('noMobileAccess'));
      else setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    // mobil-07: klavye boşluğunu ortak ekran kalıbı (Screen) sağlar; burada ayrıca sarmalamak iki kez kaydırırdı.
    <>
      <Screen edges={['top', 'bottom']} testID="login-screen">
        <View style={{ alignItems: 'center', paddingVertical: T.space.xl, backgroundColor: c.night, borderRadius: T.radius.lg }}>
          <Image source={require('../assets/icon.png')} style={{ width: 72, height: 72, borderRadius: 16 }} accessibilityIgnoresInvertColors />
          <Text style={{ color: '#ffffff', fontSize: T.font.xl, fontWeight: '800', marginTop: T.space.sm }}>Artlift</Text>
        </View>
        {reason === 'wiped' && <Banner tone="danger" text={t('wiped')} testID="banner-wiped" />}
        {reason === 'expired' && <Banner tone="warning" text={t('expired')} />}
        <Card>
          <H1>{needTotp ? t('totpTitle') : t('title')}</H1>
          <P muted small>{needTotp ? t('totpHint') : t('subtitle')}</P>
          {!needTotp ? (
            <>
              <Field testID="phone" label={t('phone')} placeholder={t('phonePlaceholder')} keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" value={phone} onChangeText={setPhone} />
              <Field testID="password" label={t('password')} secureTextEntry autoComplete="password" textContentType="password" value={password} onChangeText={setPassword} onSubmitEditing={() => void submit()} />
            </>
          ) : (
            <Field testID="totp" label={t('totpCode')} keyboardType="number-pad" maxLength={12} autoComplete="one-time-code" textContentType="oneTimeCode" value={totp} onChangeText={setTotp} onSubmitEditing={() => void submit()} />
          )}
          {error && <P tone="danger">{error}</P>}
          <Button testID="login-submit" title={t('login')} loading={busy} disabled={!phone || !password || (needTotp && ![6, 10].includes(totp.replace(/\D/g, '').length))} onPress={() => void submit()} />
          <Button variant="ghost" title={t('forgot')} onPress={() => void openWeb('/forgot-password')} />
        </Card>
        <LegalLinks />
      </Screen>
    </>
  );
}
