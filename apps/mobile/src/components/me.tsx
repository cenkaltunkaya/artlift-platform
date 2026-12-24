import * as LocalAuthentication from 'expo-local-authentication';
import { router } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { Alert, Linking, Platform, View } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../app-state';
import { availableSides } from '../auth/session';
import { APP_VERSION } from '../config';
import { hasLogoutRisk, logoutRisk } from '../field/logout-risk';
import { LOCALES, useLocale } from '../i18n';
import { kv, KV } from '../lib/kv';
import { T } from '../ui/theme';
import { useSchemeChoice } from '../ui/use-scheme';
import { Badge, Banner, Button, Card, Check, H2, P, Row, Screen, Segmented } from '../ui/kit';
import { StatusBanners } from './banners';
import { LegalLinks } from './legal-links';
import { ProfilePhoto } from './profile-photo';
import { useOpenWeb } from './use-open-web';

/** "Ben": profil (fotoğraf dahil), dil, bildirim, yüz/parmak izi, taraf değiştirme, web bağlantıları, hesap silme, çıkış. */
export type AppLink = { label: string; onPress: () => void; testID?: string };

/**
 * `work`: uygulama içi işler (ör. Tahsilat al, Araç stoğum) ve `webLinks`: web'de açılan işler, "Benim işlerim" başlığı
 * altında ayrı ayrı düğmeler (saha taraması 19.12, 2f: tek "Diğer işler (web)" düğmesi işleri gizliyordu).
 * `top`: profil kartından sonra gösterilen ek bölüm (ör. Günü başlat).
 */
export function MeScreen({ webLinks = [], work = [], top }: { webLinks?: { label: string; path: string }[]; work?: AppLink[]; top?: ReactNode }) {
  const { services, session, push, refreshPush, online } = useApp();
  const openWeb = useOpenWeb();
  const t = useTranslations('mobile');
  const { locale, setLocale } = useLocale();
  const [scheme, setScheme] = useSchemeChoice();
  const [bio, setBio] = useState(false);
  const [bioAvailable, setBioAvailable] = useState(false);
  useEffect(() => {
    void kv.get(KV.biometric).then((v) => setBio(v === '1'));
    if (Platform.OS !== 'web') void LocalAuthentication.hasHardwareAsync().then(async (h) => setBioAvailable(h && (await LocalAuthentication.isEnrolledAsync())));
  }, []);
  if (session.status !== 'signedIn') return null;
  const me = session.me;
  const sides = availableSides(me);

  // mobil-05: çıkış HER ZAMAN onay sorar. Silinecek emek (bekleyen kayıt, ofise iletilmemiş kayıt, yarım form) varsa
  // sayılarıyla yazılır ve onay düğmesi "Sil ve çık" olur.
  const logout = async () => {
    const risk = await logoutRisk(services.db, services.outbox);
    const risky = hasLogoutRisk(risk);
    const lines = [
      risk.pending ? `• ${t('field.me.logoutRiskPending', { count: risk.pending })}` : null,
      risk.unreported ? `• ${t('field.me.logoutRiskUnreported', { count: risk.unreported })}` : null,
      risk.drafts ? `• ${t('field.me.logoutRiskDrafts', { count: risk.drafts })}` : null,
    ].filter(Boolean);
    const title = risky ? t('field.me.logoutRiskTitle') : t('field.me.logoutConfirmTitle');
    const text = risky ? `${lines.join('\n')}\n\n${t('field.me.logoutRiskHint')}` : t('field.me.logoutConfirm');
    const run = () => void services.session.logout({ force: true });
    if (Platform.OS === 'web') {
      // Web ön izlemesinde Alert yok: tarayıcının onay penceresi.
      const ask = (globalThis as { confirm?: (m: string) => boolean }).confirm;
      if (!ask || ask(`${title}\n\n${text}`)) run();
      return;
    }
    Alert.alert(title, text, [
      { text: t('common.cancel'), style: 'cancel' },
      { text: risky ? t('field.me.logoutDelete') : t('field.me.logout'), style: 'destructive', onPress: run },
    ]);
  };

  return (
    <Screen>
      <StatusBanners />
      <Card>
        <ProfilePhoto />
        <P bold>
          {me.user.firstName} {me.user.lastName}
        </P>
        <P small muted>
          {me.user.phone} · {me.tenant.name}
        </P>
        <Row wrap>
          {me.roles.map((r) => (
            <Badge key={r.id} label={r.name} tone="brand" />
          ))}
        </Row>
      </Card>

      {top}

      {work.length > 0 && (
        <>
          <H2>{t('field.mobileToday.me.work')}</H2>
          <View style={{ gap: T.space.sm }}>
            {work.map((l) => (
              <Button key={l.label} variant="secondary" title={l.label} onPress={l.onPress} testID={l.testID} />
            ))}
            {/* Web'de açılan işler internet ister: çekimsizken sönük, sebebi bir kez yazılır. */}
            {!online && webLinks.length > 0 && <Banner tone="warning" text={t('common.webNeedsInternet')} testID="me-web-offline" />}
            {webLinks.map((l) => (
              <Button key={l.path} variant="secondary" title={`${l.label} ↗`} disabled={!online} onPress={() => openWeb(l.path)} />
            ))}
          </View>
        </>
      )}

      <H2>{t('field.me.language')}</H2>
      <Segmented testID="locale" value={locale} options={LOCALES.map((l) => ({ value: l, label: l === 'tr' ? 'Türkçe' : 'English' }))} onChange={setLocale} />

      {/* mobil-27: tema seçimi (varsayılan: telefonla aynı). Web ön izlemesinde tarayıcının teması geçerlidir. */}
      {Platform.OS !== 'web' && (
        <>
          <H2>{t('field.me.theme')}</H2>
          <Segmented
            testID="theme"
            value={scheme}
            options={[
              { value: 'system', label: t('field.me.themeSystem') },
              { value: 'light', label: t('field.me.themeLight') },
              { value: 'dark', label: t('field.me.themeDark') },
            ]}
            onChange={setScheme}
          />
        </>
      )}

      {Platform.OS !== 'web' && (
        <>
          <H2>{t('field.me.push')}</H2>
          <Card>
            <Row style={{ justifyContent: 'space-between' }}>
              <P>{t('field.me.push')}</P>
              <Badge label={t(`push.status.${push?.pushStatus ?? 'NOT_ASKED'}`)} tone={push?.pushStatus === 'GRANTED' ? 'success' : 'danger'} />
            </Row>
            {push?.pushStatus !== 'GRANTED' && (
              <Button
                variant="secondary"
                title={t('field.me.enablePush')}
                onPress={() => (push?.pushStatus === 'DENIED' ? void Linking.openSettings() : void refreshPush(true))}
              />
            )}
          </Card>
        </>
      )}

      {bioAvailable && (
        <Check
          label={t('field.me.biometric')}
          value={bio}
          onChange={(v) => {
            setBio(v);
            void kv.set(KV.biometric, v ? '1' : null);
          }}
        />
      )}

      {sides.length > 1 && <Button variant="secondary" title={t('side.change')} onPress={() => router.push('/choose-side')} />}

      {webLinks.length > 0 && work.length === 0 && (
        <>
          <H2>{t('field.me.web')}</H2>
          <View style={{ gap: T.space.sm }}>
            {/* Web'de açılan işler internet ister: çekimsizken sönük, sebebi bir kez yazılır. */}
            {!online && webLinks.length > 0 && <Banner tone="warning" text={t('common.webNeedsInternet')} testID="me-web-offline" />}
            {webLinks.map((l) => (
              <Button key={l.path} variant="secondary" title={`${l.label} ↗`} disabled={!online} onPress={() => openWeb(l.path)} />
            ))}
          </View>
        </>
      )}

      <View style={{ gap: T.space.sm, marginTop: T.space.lg }}>
        <Button variant="danger" title={t('field.me.logout')} onPress={() => void logout()} testID="logout" />
        <P small muted>{t('field.me.version', { version: APP_VERSION })}</P>
        {/* mobil-23: Apple 5.1.1 — gizlilik politikası ve destek uygulamanın içinde kolay bulunur yerde. */}
        <LegalLinks />
        {/* Hesap silme "Çıkış yap"ın yanında değil, en altta ve küçük (yanlışlıkla basılmasın). */}
        <View style={{ marginTop: T.space.lg }}>
          <Button small variant="ghost" title={t('field.me.deleteAccount')} onPress={() => router.push('/account/delete')} testID="delete-account" />
        </View>
      </View>
    </Screen>
  );
}
