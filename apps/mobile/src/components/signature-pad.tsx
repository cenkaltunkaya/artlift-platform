import { useRef, useState } from 'react';
import { PanResponder, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { useTranslations } from 'use-intl';
import { hasInk, type Signature, type Stroke } from '../lib/signature-png';
import { T, useColors } from '../ui/theme';

/**
 * Parmakla imza alanı (web `maintenance/signature-pad.tsx` ile aynı iş). Yerel modül yok: çizgiler ince
 * döndürülmüş kutularla gösterilir, gönderimde `signatureToPng` ile PNG'ye çevrilir. Değer çizgi listesidir;
 * taslağa yazıldığı için uygulama kapansa da imza kaybolmaz.
 */
const HEIGHT = 170;
const INK = '#111827';

export function SignaturePad({ value, onChange, label, testID }: { value: Signature | null; onChange: (v: Signature | null) => void; label: string; testID?: string }) {
  const t = useTranslations('field.signature');
  const c = useColors();
  const [width, setWidth] = useState(0);
  const [live, setLive] = useState<Stroke | null>(null);
  const cur = useRef<Stroke | null>(null);
  const valueRef = useRef(value);
  valueRef.current = value;
  const widthRef = useRef(0);

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        cur.current = [e.nativeEvent.locationX, e.nativeEvent.locationY];
        setLive([...cur.current]);
      },
      onPanResponderMove: (e) => {
        if (!cur.current) return;
        const x = Math.max(0, Math.min(widthRef.current, e.nativeEvent.locationX));
        const y = Math.max(0, Math.min(HEIGHT, e.nativeEvent.locationY));
        const n = cur.current.length;
        if (Math.hypot(x - cur.current[n - 2]!, y - cur.current[n - 1]!) < 1.5) return;
        cur.current.push(x, y);
        setLive([...cur.current]);
      },
      onPanResponderRelease: () => finish(),
      onPanResponderTerminate: () => finish(),
    }),
  ).current;

  function finish() {
    const st = cur.current;
    cur.current = null;
    setLive(null);
    if (!st) return;
    const prev = valueRef.current;
    onChange({ width: widthRef.current, height: HEIGHT, strokes: [...(prev?.strokes ?? []), st.length === 2 ? [...st, st[0]! + 0.5, st[1]! + 0.5] : st] });
  }

  const onLayout = (e: LayoutChangeEvent) => {
    widthRef.current = e.nativeEvent.layout.width;
    setWidth(e.nativeEvent.layout.width);
  };

  // Kayıtlı imza başka genişlikte atıldıysa (ekran döndü) orantılı gösterilir.
  const k = value && value.width > 0 && width > 0 ? width / value.width : 1;
  const strokes = [...(value?.strokes ?? []).map((s) => s.map((p) => p * k)), ...(live ? [live] : [])];
  const signed = hasInk(value);

  return (
    <View style={{ gap: T.space.xs }}>
      <Text style={{ color: c.ink, fontSize: 14, fontWeight: '600' }}>{label}</Text>
      <View
        onLayout={onLayout}
        accessibilityLabel={label}
        testID={testID}
        style={[s.pad, { borderColor: signed ? c.brand : c.line }]}
        {...pan.panHandlers}
      >
        {!signed && !live && (
          <Text style={[s.hint, { color: '#6b7280' }]} pointerEvents="none">
            {t('hint')}
          </Text>
        )}
        {strokes.map((st, i) => (
          <Segments key={i} points={st} />
        ))}
      </View>
      {signed && (
        <Pressable onPress={() => onChange(null)} accessibilityRole="button" style={s.clear} hitSlop={8}>
          <Text style={{ color: c.brandText, fontSize: 15, fontWeight: '600' }}>{t('clear')}</Text>
        </Pressable>
      )}
    </View>
  );
}

function Segments({ points }: { points: Stroke }) {
  const out = [];
  if (points.length === 2) out.push(<View key="d" pointerEvents="none" style={[s.dot, { left: points[0]! - 1.5, top: points[1]! - 1.5 }]} />);
  for (let i = 2; i + 1 < points.length; i += 2) {
    const x0 = points[i - 2]!;
    const y0 = points[i - 1]!;
    const x1 = points[i]!;
    const y1 = points[i + 1]!;
    const len = Math.hypot(x1 - x0, y1 - y0);
    const angle = Math.atan2(y1 - y0, x1 - x0);
    out.push(
      <View
        key={i}
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: (x0 + x1) / 2 - (len + 2.4) / 2,
          top: (y0 + y1) / 2 - 1.2,
          width: len + 2.4,
          height: 2.4,
          borderRadius: 1.2,
          backgroundColor: INK,
          transform: [{ rotate: `${angle}rad` }],
        }}
      />,
    );
  }
  return <>{out}</>;
}

const s = StyleSheet.create({
  pad: { height: HEIGHT, borderWidth: 1.5, borderRadius: T.radius.md, backgroundColor: '#ffffff', overflow: 'hidden' },
  hint: { position: 'absolute', alignSelf: 'center', top: HEIGHT / 2 - 10, fontSize: 15 },
  dot: { position: 'absolute', width: 3, height: 3, borderRadius: 1.5, backgroundColor: INK },
  clear: { alignSelf: 'flex-end', minHeight: 44, justifyContent: 'center', paddingHorizontal: T.space.sm },
});
