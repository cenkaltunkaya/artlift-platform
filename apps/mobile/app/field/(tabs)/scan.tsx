import { codeFromQr } from '@artlift/shared';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { router, useIsFocused } from 'expo-router';
import { useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { usePackage } from '../../../src/field/data';
import { T } from '../../../src/ui/theme';
import { Banner, Button, Card, Field, P, Row, Screen } from '../../../src/ui/kit';

/** QR okut (doğrudan kamera + fener). Asansör telefondaki paketteyse çekimsiz açılır. */
export default function Scan() {
  const t = useTranslations('mobile.field.scan');
  const tc = useTranslations('mobile.common');
  const { services } = useApp();
  const p = usePackage();
  const focused = useIsFocused();
  const [perm, requestPerm] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const lock = useRef(false);

  const open = (raw: string, method: 'QR' | 'MANUAL') => {
    const c = codeFromQr(raw);
    const e = p.data?.elevatorByCode(c);
    if (!e) {
      setError(tc('notInPackage'));
      return;
    }
    setError(null);
    // QR anı bir iş anıdır: konum alınır ve "son konum" olarak hatırlanır (makine dairesinde işe yarar).
    void services.location.forAction();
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
              open(r.data, 'QR');
              setTimeout(() => (lock.current = false), 2000);
            }}
          />
        </View>
      ) : Platform.OS !== 'web' ? (
        <Card>
          <P>{t('permission')}</P>
          <Button title={t('grant')} onPress={() => void requestPerm()} />
        </Card>
      ) : null}
      <View style={{ gap: T.space.md, marginTop: T.space.md }}>
        <P small muted>{t('hint')}</P>
        {Platform.OS !== 'web' && <Button variant="secondary" title={`${t('torch')} ${torch ? '●' : '○'}`} onPress={() => setTorch((x) => !x)} />}
        {error && <Banner tone="danger" text={error} />}
        <Row gap={T.space.sm}>
          <View style={{ flex: 1 }}>
            <Field label={t('manual')} placeholder={t('codePlaceholder')} autoCapitalize="characters" value={code} onChangeText={setCode} onSubmitEditing={() => code && open(code, 'MANUAL')} testID="manual-code" />
          </View>
        </Row>
        <Button title={t('open')} disabled={!code.trim()} onPress={() => open(code, 'MANUAL')} testID="manual-open" />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({ camera: { height: 300, borderRadius: T.radius.lg, overflow: 'hidden', backgroundColor: '#000' } });
