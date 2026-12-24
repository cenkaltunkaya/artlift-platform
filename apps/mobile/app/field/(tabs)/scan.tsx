import { codeFromQr } from '@artlift/shared';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Linking, Platform, StyleSheet, View } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { OpenSettingsButton } from '../../../src/components/permission-prompts';
import { usePackage } from '../../../src/field/data';
import { permissionStep } from '../../../src/lib/permission';
import { scanFallback } from '../../../src/field/scan-lookup';
import { formatPhone, manualCodeAllowed, telUrl } from '../../../src/field/today';
import { T } from '../../../src/ui/theme';
import { Banner, Button, Card, Field, P, Row, Screen } from '../../../src/ui/kit';

/** QR okut (doğrudan kamera + fener). Asansör telefondaki paketteyse çekimsiz açılır. */
export default function Scan() {
  const t = useTranslations('mobile.field.scan');
  const tc = useTranslations('mobile.common');
  const tr = useTranslations('mobile.field.remote');
  const tp = useTranslations('mobile.permissionDenied');
  const tm = useTranslations('mobile.field.mobileToday');
  const { services, session, online, syncNow } = useApp();
  const [checking, setChecking] = useState(false);
  const { expect } = useLocalSearchParams<{ expect?: string }>();
  const p = usePackage();
  const canSkipQr = session.status === 'signedIn' && session.me.permissions.includes('maintenance.skip_qr');
  // Elle kod yalnız işe yarıyorsa görünür (saha taraması 19.12, 2c): QR zorunlu ve atlama yetkisi yoksa gizli.
  const manual = manualCodeAllowed(p.data?.pkg?.templates.maintenanceRules.qrRequired ?? true, canSkipQr);
  const officePhone = session.status === 'signedIn' ? (session.me.tenant.phone ?? null) : null;
  const focused = useIsFocused();
  const [perm, requestPerm] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const lock = useRef(false);

  const open = async (raw: string, method: 'QR' | 'MANUAL') => {
    const c = codeFromQr(raw);
    let e = p.data?.elevatorByCode(c);
    // mobil-13: listede yoksa ve çekim varsa önce işler yenilenir (yeni atama inmiş olabilir); yine yoksa sunucuya
    // sorulur (web ile aynı kural ve yetki). Çekim yoksa bugünkü mesaj kalır.
    if (scanFallback({ inPackage: !!e, online }) === 'ASK_SERVER') {
      setChecking(true);
      try {
        await syncNow();
        const pkg = await services.sync.getPackage();
        const hit = pkg?.elevators.find((x) => x.code.toUpperCase() === c.trim().toUpperCase());
        if (!hit) {
          setError(null);
          if (expect) router.setParams({ expect: '' });
          void services.location.forAction();
          return router.push({ pathname: '/field/remote-elevator', params: { code: c, method } });
        }
        e = hit;
      } finally {
        setChecking(false);
      }
    }
    if (!e) {
      setError(tc('notInPackage'));
      return;
    }
    setError(null);
    // QR anı bir iş anıdır: konum alınır ve "son konum" olarak hatırlanır (makine dairesinde işe yarar).
    void services.location.forAction();
    if (expect) router.setParams({ expect: '' });
    router.push({ pathname: '/field/elevators/[id]', params: { id: e.id, method, code: e.code } });
  };

  return (
    <Screen scroll={false} testID="scan-screen">
      {Platform.OS !== 'web' && focused && perm?.granted ? (
        <View style={styles.camera}>
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            enableTorch={torch}
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={(r) => {
              if (lock.current) return;
              lock.current = true;
              void open(r.data, 'QR');
              setTimeout(() => (lock.current = false), 2000);
            }}
          />
        </View>
      ) : Platform.OS !== 'web' ? (
        <Card testID="scan-permission">
          {/* mobil-11: izin kalıcı reddedildiyse "İzin ver" işe yaramaz; Ayarlar'a yönlendirilir. */}
          {permissionStep(perm) === 'SETTINGS' ? (
            <>
              <P>{tp('cameraScan')}</P>
              <OpenSettingsButton testID="scan-open-settings" />
            </>
          ) : (
            <>
              <P>{t('permission')}</P>
              <Button title={t('grant')} onPress={() => void requestPerm()} />
            </>
          )}
        </Card>
      ) : null}
      <View style={{ gap: T.space.md, marginTop: T.space.md }}>
        {expect ? <Banner tone="brand" text={`${tm('scanFirst')} ${tm('expectCode', { code: expect })}`} testID="scan-expect" /> : <P small muted>{t('hint')}</P>}
        {Platform.OS !== 'web' && (
          <Button variant="secondary" title={torch ? t('torchOn') : t('torchOff')} onPress={() => setTorch((x) => !x)} testID="torch" />
        )}
        {checking && <P small muted>{tr('checking')}</P>}
        {error && <Banner tone="danger" text={error} />}
        {manual ? (
          <>
            <Row gap={T.space.sm}>
              <View style={{ flex: 1 }}>
                <Field label={t('manual')} placeholder={t('codePlaceholder')} autoCapitalize="characters" value={code} onChangeText={setCode} onSubmitEditing={() => code && void open(code, 'MANUAL')} testID="manual-code" />
              </View>
            </Row>
            <Button title={t('open')} disabled={!code.trim()} loading={checking} onPress={() => void open(code, 'MANUAL')} testID="manual-open" />
          </>
        ) : officePhone ? (
          <Button variant="secondary" title={`${t('callOffice')} · ${formatPhone(officePhone)}`} onPress={() => void Linking.openURL(telUrl(officePhone))} testID="call-office" />
        ) : (
          <P small muted>{t('noOfficePhone')}</P>
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({ camera: { height: 300, borderRadius: T.radius.lg, overflow: 'hidden', backgroundColor: '#000' } });
