import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRef, useState } from 'react';
import { Modal, Platform, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslations } from 'use-intl';
import { OpenSettingsButton } from '../components/permission-prompts';
import { permissionStep } from '../lib/permission';
import { T, useColors } from '../ui/theme';
import { Banner, Button, Card, H2, P } from '../ui/kit';

/**
 * Bakım ekranının içinden QR okutma (saha incelemesi 19.12, 2b/2c): listeden açılan bakımda "QR okut" doğrudan kamerayı
 * açar; QR sekmesine → asansör kartına → yeniden başlat zinciri kalkar. Okunan metin üst bileşene verilir; eşleşme
 * ve başlatma orada yapılır. `error` okunan kod yanlışsa gösterilir, kamera açık kalır.
 */
export function QrScanSheet({ visible, onClose, onCode, error }: { visible: boolean; onClose: () => void; onCode: (raw: string) => void; error?: string | null }) {
  const t = useTranslations('mobile.field.scan');
  const tm = useTranslations('mobile.field.mobileMaintenance');
  const tc = useTranslations('mobile.common');
  const tw = useTranslations('field.scan');
  const tp = useTranslations('mobile.permissionDenied');
  const c = useColors();
  const [perm, requestPerm] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const lock = useRef(false);
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} presentationStyle="fullScreen">
      <SafeAreaView style={[s.flex, { backgroundColor: c.canvas }]} edges={['top', 'bottom']}>
        <View style={[s.flex, { padding: T.space.lg, gap: T.space.md }]} testID="maintenance-qr-sheet">
          <H2>{t('title')}</H2>
          {Platform.OS === 'web' ? (
            <Card>
              <P>{tw('cameraError')}</P>
            </Card>
          ) : perm?.granted ? (
            <View style={s.camera}>
              {visible && (
                <CameraView
                  style={StyleSheet.absoluteFill}
                  facing="back"
                  enableTorch={torch}
                  barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                  onBarcodeScanned={(r) => {
                    if (lock.current) return;
                    lock.current = true;
                    onCode(r.data);
                    setTimeout(() => (lock.current = false), 2000);
                  }}
                />
              )}
            </View>
          ) : (
            <Card>
              {permissionStep(perm) === 'SETTINGS' ? (
                <>
                  <P>{tp('cameraScan')}</P>
                  <OpenSettingsButton testID="qr-sheet-open-settings" />
                </>
              ) : (
                <>
                  <P>{t('permission')}</P>
                  <Button title={t('grant')} onPress={() => void requestPerm()} />
                </>
              )}
            </Card>
          )}
          <P small muted>{t('hint')}</P>
          {error && <Banner tone="danger" text={error} testID="maintenance-qr-error" />}
          {Platform.OS !== 'web' && perm?.granted && (
            <Button variant="secondary" title={torch ? tm('torchOn') : tm('torchOff')} onPress={() => setTorch((x) => !x)} />
          )}
          <View style={s.flex} />
          <Button variant="secondary" title={tc('close')} onPress={onClose} testID="maintenance-qr-close" />
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  camera: { height: 320, borderRadius: T.radius.lg, overflow: 'hidden', backgroundColor: '#000' },
});
