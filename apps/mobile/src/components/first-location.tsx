import { OpenSettingsButton } from './permission-prompts';
import { accurateEnough, BUILDING_LOCATION_HINT_AFTER_S, BUILDING_LOCATION_MAX_ACCURACY_M, type FieldLocation } from '@artlift/shared';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Modal, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../ui/text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslations } from 'use-intl';
import { useApp } from '../app-state';
import { T, useColors } from '../ui/theme';
import { Banner, Button, P } from '../ui/kit';

export type FirstLocationFix = FieldLocation & { accuracy: number };

/**
 * İlk işlemde konum kaydı penceresi (gereksinimler "İlk işlemde konum kaydı"; web `first-location-dialog.tsx` ile aynı
 * kural). Kapatılamaz: geri tuşu ve dışarı dokunma kapatmaz, yalnız "Konumu kaydet" ve "Vazgeç". Konum sürekli alınır,
 * en iyi okuma tutulur; ≤ 50 m olunca kaydet açılır; 30 sn'de inmezse "açık alana çıkın" uyarısı. Makine dairesinde son
 * 10 dakikada alınmış iyi konum (PREVIOUS) başlangıç değeri olarak kullanılabilir.
 */
export function FirstLocationModal({ visible, buildingName, onSave, onCancel }: { visible: boolean; buildingName: string; onSave: (fix: FirstLocationFix) => Promise<void>; onCancel: () => void }) {
  const { services } = useApp();
  const t = useTranslations('firstLocation');
  const c = useColors();
  const insets = useSafeAreaInsets();
  const [fix, setFix] = useState<FirstLocationFix | null>(null);
  const [geo, setGeo] = useState<'waiting' | 'tracking' | 'denied' | 'unavailable'>('waiting');
  const [slow, setSlow] = useState(false);
  const [saving, setSaving] = useState(false);
  const best = useRef<FirstLocationFix | null>(null);

  useEffect(() => {
    if (!visible) return;
    best.current = null;
    setFix(null);
    setGeo('waiting');
    setSlow(false);
    const take = (f: FirstLocationFix) => {
      if (!best.current || f.accuracy <= best.current.accuracy) {
        best.current = f;
        setFix(f);
      }
    };
    // Son 10 dk'daki iyi konum (ör. binaya girerken alınan) başlangıç değeri olur.
    const prev = services.location.previousFor(Date.now());
    if (prev && accurateEnough(prev.accuracy)) take({ ...prev, accuracy: prev.accuracy! });
    let stop: (() => void) | null = null;
    let cancelled = false;
    void services.location
      .watch(
        (co, at) => {
          if (co.accuracy == null) return;
          take({ latitude: co.latitude, longitude: co.longitude, accuracy: co.accuracy, source: 'LIVE', capturedAt: new Date(at).toISOString() });
          setGeo('tracking');
        },
        (kind) => setGeo(kind),
      )
      .then((s) => (cancelled ? s() : (stop = s)));
    const timer = setTimeout(() => setSlow(true), BUILDING_LOCATION_HINT_AFTER_S * 1000);
    return () => {
      cancelled = true;
      stop?.();
      clearTimeout(timer);
    };
  }, [visible, services.location]);

  const good = !!fix && accurateEnough(fix.accuracy);
  const max = BUILDING_LOCATION_MAX_ACCURACY_M;
  const save = async () => {
    if (!fix || !good) return;
    setSaving(true);
    try {
      await onSave(fix);
    } finally {
      setSaving(false);
    }
  };
  const minutesAgo = fix?.source === 'PREVIOUS' && fix.capturedAt ? Math.max(0, Math.round((Date.now() - new Date(fix.capturedAt).getTime()) / 60_000)) : null;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={() => undefined} statusBarTranslucent testID="first-location">
      <View style={[st.backdrop, { backgroundColor: 'rgba(15,23,42,0.55)' }]}>
        <View style={[st.sheet, { backgroundColor: c.surface, paddingBottom: Math.max(insets.bottom, T.space.lg) }]}>
          <Text style={{ color: c.ink, fontSize: T.font.lg, fontWeight: '700' }} accessibilityRole="header">
            {t('title')}
          </Text>
          <P small muted>{t('text', { building: buildingName })}</P>
          {fix && (
            <View style={[st.coords, { borderColor: c.line, backgroundColor: c.canvas }]}>
              <Text style={{ color: c.ink, fontSize: T.font.sm, fontVariant: ['tabular-nums'] }}>{t('coords', { lat: fix.latitude.toFixed(6), lng: fix.longitude.toFixed(6) })}</Text>
              <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${fix.latitude},${fix.longitude}`)}>
                <Text style={{ color: c.brandText, fontSize: T.font.sm, fontWeight: '600' }}>{t('openInMaps')}</Text>
              </Pressable>
            </View>
          )}
          {geo === 'denied' ? (
            <>
              <Banner tone="danger" text={t('denied')} />
              <OpenSettingsButton testID="first-location-settings" />
            </>
          ) : geo === 'unavailable' && !fix ? (
            <Banner tone="danger" text={t('unavailable')} />
          ) : !fix ? (
            <View style={st.row}>
              <ActivityIndicator color={c.brand} />
              <P small tone="brand">{t('waiting')}</P>
            </View>
          ) : (
            <>
              <View style={st.row}>
                <View style={[st.dot, { backgroundColor: good ? c.success : c.warning }]} />
                <Text style={{ color: c.ink, fontSize: T.font.sm, fontWeight: '600' }} testID="first-location-accuracy">
                  {t('accuracy', { meters: Math.round(fix.accuracy) })}
                </Text>
              </View>
              {minutesAgo !== null && <P small muted>{t('previous', { count: minutesAgo })}</P>}
              {good ? <Banner tone="success" text={t('good', { max })} /> : <Banner tone="brand" text={`${t('improving')} ${t('needBetter', { max })}`} />}
            </>
          )}
          {slow && !good && geo !== 'denied' && <Banner tone="warning" text={t('hint')} testID="first-location-hint" />}
          <Button title={saving ? t('saving') : t('save')} loading={saving} disabled={!good} onPress={() => void save()} testID="first-location-save" />
          <Button variant="ghost" title={t('cancel')} disabled={saving} onPress={onCancel} testID="first-location-cancel" />
        </View>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: T.radius.lg, borderTopRightRadius: T.radius.lg, paddingHorizontal: T.space.lg, paddingTop: T.space.lg, gap: T.space.md },
  coords: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: T.space.sm, borderWidth: 1, borderRadius: T.radius.md, paddingHorizontal: T.space.md, paddingVertical: T.space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: T.space.sm },
  dot: { width: 10, height: 10, borderRadius: 5 },
});
