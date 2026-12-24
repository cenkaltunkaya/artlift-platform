import { useRef, type ReactElement, type ReactNode } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { Text, TextInput } from './text';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIosKeyboardHeight, useKeyboardScroll } from './keyboard';
import { stickMove } from './stick-end';
import { T, useColors } from './theme';

/**
 * Ortak ekran parçaları. Yön bağımsız stiller (marginStart/End, paddingStart/End); dokunma alanı en az 48 px
 * (eldivenle saha kullanımı).
 */

/** mobil-14: içerik sütununun en fazla genişliği (telefon ekranlarını etkilemez). */
export const CONTENT_MAX_WIDTH = 720;

export function Screen({
  children,
  refreshing,
  onRefresh,
  scroll = true,
  edges = ['bottom'],
  testID,
  footer,
  stickToEnd,
}: {
  children: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
  scroll?: boolean;
  edges?: ('top' | 'bottom')[];
  testID?: string;
  /** mobil-19: kaydırma alanının altına SABİTLENEN bölüm (ör. cevap kutusu); klavye açılınca klavyenin üstünde kalır. */
  footer?: ReactNode;
  /** mobil-19: sayı (ör. mesaj adedi). İlk dolduğunda içerik en alta atlar, sonra her artışta en alta kayar. */
  stickToEnd?: number;
}) {
  const c = useColors();
  // mobil-07: klavye açılınca yazılan alan görünür kalır (iOS: kaydırma alanı içeri çekilir; Android: alt boşluk).
  const kb = useKeyboardScroll();
  const insets = useSafeAreaInsets();
  const iosKb = useIosKeyboardHeight(!!footer);
  const seen = useRef(0);
  const pendingEnd = useRef<'jump' | 'animate' | null>(null);
  const move = stickMove(seen.current, stickToEnd);
  if (move) pendingEnd.current = move;
  if (stickToEnd !== undefined) seen.current = stickToEnd;
  const toEnd = () => {
    const how = pendingEnd.current;
    if (!how) return;
    pendingEnd.current = null;
    kb.scrollRef.current?.scrollToEnd({ animated: how === 'animate' });
  };
  if (!scroll)
    return (
      <SafeAreaView edges={edges} style={[s.flex, { backgroundColor: c.canvas }]} testID={testID}>
        <View style={[s.flex, s.pad, s.narrow]}>{children}</View>
      </SafeAreaView>
    );
  // Sabit alt bölüm varken klavye boşluğu içeriğe değil alt bölüme verilir (kutu klavyenin üstüne çıkar, liste kısalır).
  const footerPad = footer ? Math.max(0, iosKb - (edges.includes('bottom') ? insets.bottom : 0)) + kb.padBottom : 0;
  const scrollProps = footer ? { ...kb.props, automaticallyAdjustKeyboardInsets: false } : kb.props;
  return (
    <SafeAreaView edges={edges} style={[s.flex, { backgroundColor: c.canvas }]} testID={testID} onLayout={kb.onLayout}>
      <ScrollView
        ref={kb.scrollRef}
        style={s.flex}
        contentContainerStyle={[s.pad, s.narrow, { gap: T.space.md }, !footer && kb.padBottom > 0 && { paddingBottom: T.space.xxl + kb.padBottom }]}
        {...scrollProps}
        onContentSizeChange={stickToEnd !== undefined ? toEnd : undefined}
        onLayout={footer && stickToEnd !== undefined ? () => kb.scrollRef.current?.scrollToEnd({ animated: false }) : undefined}
        refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={c.brand} /> : undefined}
      >
        {children}
      </ScrollView>
      {footer ? (
        <View style={[s.narrow, { paddingHorizontal: T.space.lg, paddingTop: T.space.sm, paddingBottom: T.space.sm + footerPad, gap: T.space.sm, borderTopWidth: 1, borderTopColor: c.line, backgroundColor: c.surface }]} testID="screen-footer">
          {footer}
        </View>
      ) : null}
    </SafeAreaView>
  );
}

/**
 * mobil-17 — uzun listeler için ekran kalıbı: yalnız görünen satırlar çizilir (FlatList). `header` listenin üstündeki
 * sabit olmayan içerik (bantlar, başlıklar), `footer` altındaki. Çek-yenile, klavye boşluğu ve içerik genişliği
 * `Screen` ile aynıdır.
 */
export function ListScreen<T>({
  data,
  keyExtractor,
  renderItem,
  header,
  footer,
  refreshing,
  onRefresh,
  onEndReached,
  testID,
}: {
  data: readonly T[];
  keyExtractor: (item: T) => string;
  renderItem: (item: T) => ReactElement | null;
  header?: ReactNode;
  footer?: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
  onEndReached?: () => void;
  testID?: string;
}) {
  const c = useColors();
  return (
    <SafeAreaView edges={['bottom']} style={[s.flex, { backgroundColor: c.canvas }]} testID={testID}>
      <FlatList
        data={data}
        keyExtractor={keyExtractor}
        renderItem={({ item }) => renderItem(item)}
        ListHeaderComponent={header ? <View style={s.listEdge}>{header}</View> : undefined}
        ListFooterComponent={footer ? <View style={[s.listEdge, { paddingTop: T.space.sm }]}>{footer}</View> : undefined}
        ItemSeparatorComponent={ListGap}
        contentContainerStyle={[s.pad, s.narrow]}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={12}
        maxToRenderPerBatch={12}
        windowSize={9}
        removeClippedSubviews={Platform.OS === 'android'}
        onEndReached={onEndReached}
        onEndReachedThreshold={0.6}
        refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={c.brand} /> : undefined}
      />
    </SafeAreaView>
  );
}

function ListGap() {
  return <View style={{ height: T.space.sm }} />;
}

export function Card({ children, onPress, tone, style, testID }: { children: ReactNode; onPress?: () => void; tone?: 'danger' | 'warning' | 'brand'; style?: ViewStyle; testID?: string }) {
  const c = useColors();
  const border = tone === 'danger' ? c.danger : tone === 'warning' ? c.warning : tone === 'brand' ? c.brand : c.line;
  const body = (
    <View style={[s.card, { backgroundColor: c.surface, borderColor: border, borderStartWidth: tone ? 4 : 1 }, style]}>{children}</View>
  );
  if (!onPress) return <View testID={testID}>{body}</View>;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" testID={testID} style={({ pressed }) => ({ opacity: pressed ? 0.75 : 1 })}>
      {body}
    </Pressable>
  );
}

export function H1({ children }: { children: ReactNode }) {
  const c = useColors();
  return <Text style={[s.h1, { color: c.ink }]} accessibilityRole="header">{children}</Text>;
}

export function H2({ children, right }: { children: ReactNode; right?: ReactNode }) {
  const c = useColors();
  return (
    <View style={s.rowBetween}>
      <Text style={[s.h2, { color: c.ink }]} accessibilityRole="header">
        {children}
      </Text>
      {right}
    </View>
  );
}

export function P({ children, muted, small, bold, tone, numberOfLines }: { children: ReactNode; muted?: boolean; small?: boolean; bold?: boolean; tone?: 'danger' | 'success' | 'warning' | 'brand'; numberOfLines?: number }) {
  const c = useColors();
  const color = tone ? c[tone] : muted ? c.muted : c.ink;
  return (
    <Text numberOfLines={numberOfLines} style={{ color, fontSize: small ? T.font.sm : T.font.md, fontWeight: bold ? '600' : '400', lineHeight: small ? 20 : 22 }}>
      {children}
    </Text>
  );
}

export function Row({ children, gap = T.space.sm, wrap, style }: { children: ReactNode; gap?: number; wrap?: boolean; style?: ViewStyle }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap, flexWrap: wrap ? 'wrap' : 'nowrap' }, style]}>{children}</View>;
}

type ButtonProps = {
  title: string;
  onPress?: () => void;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost' | 'success';
  disabled?: boolean;
  loading?: boolean;
  /** Düğme sönükken altında yazan sebep (ör. "Bu işlem için çekim gerekli"). */
  disabledReason?: string | null;
  small?: boolean;
  testID?: string;
  flex?: boolean;
};

export function Button({ title, onPress, variant = 'primary', disabled, loading, disabledReason, small, testID, flex }: ButtonProps) {
  const c = useColors();
  const off = disabled || loading;
  const bg = variant === 'primary' ? c.brand : variant === 'danger' ? c.danger : variant === 'success' ? c.success : variant === 'secondary' ? c.surface : 'transparent';
  const fg = variant === 'secondary' || variant === 'ghost' ? c.ink : c.onBrand;
  return (
    <View style={flex ? s.flex : undefined}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityState={{ disabled: !!off, busy: !!loading }}
        disabled={off}
        onPress={onPress}
        style={({ pressed }) => [
          s.button,
          small && s.buttonSmall,
          { backgroundColor: bg, borderColor: variant === 'secondary' ? c.line : bg, opacity: off ? 0.45 : pressed ? 0.8 : 1 },
        ]}
      >
        {loading ? <ActivityIndicator color={fg} /> : <Text style={[s.buttonText, { color: fg }, small && { fontSize: T.font.sm }]}>{title}</Text>}
      </Pressable>
      {disabled && disabledReason ? (
        <Text style={{ color: c.muted, fontSize: T.font.sm, marginTop: T.space.xs }}>{disabledReason}</Text>
      ) : null}
    </View>
  );
}

export function Field({ label, error, hint, style, ...rest }: TextInputProps & { label: string; error?: string | null; hint?: string }) {
  const c = useColors();
  return (
    <View style={{ gap: T.space.xs }}>
      <Text style={{ color: c.ink, fontSize: T.font.sm, fontWeight: '600' }}>{label}</Text>
      <TextInput
        placeholderTextColor={c.muted}
        accessibilityLabel={label}
        style={[s.input, { color: c.ink, backgroundColor: c.surface, borderColor: error ? c.danger : c.line }, rest.multiline && { minHeight: 96, textAlignVertical: 'top' }, style]}
        {...rest}
      />
      {error ? <Text style={{ color: c.danger, fontSize: T.font.sm }}>{error}</Text> : hint ? <Text style={{ color: c.muted, fontSize: T.font.sm }}>{hint}</Text> : null}
    </View>
  );
}

export function Badge({ label, tone = 'muted' }: { label: string; tone?: 'muted' | 'danger' | 'success' | 'warning' | 'brand' }) {
  const c = useColors();
  const map = {
    muted: [c.canvas, c.muted],
    danger: [c.dangerSoft, c.danger],
    success: [c.successSoft, c.success],
    warning: [c.warningSoft, c.warning],
    brand: [c.brandSoft, c.brandText],
  } as const;
  const [bg, fg] = map[tone];
  return (
    <View style={[s.badge, { backgroundColor: bg }]}>
      <Text style={{ color: fg, fontSize: T.font.xs, fontWeight: T.weight.semibold }}>{label}</Text>
    </View>
  );
}

export function Banner({ text, tone = 'warning', onPress, testID }: { text: string; tone?: 'warning' | 'danger' | 'brand' | 'success'; onPress?: () => void; testID?: string }) {
  const c = useColors();
  const bg = tone === 'danger' ? c.dangerSoft : tone === 'brand' ? c.brandSoft : tone === 'success' ? c.successSoft : c.warningSoft;
  const fg = tone === 'danger' ? c.danger : tone === 'brand' ? c.brandText : tone === 'success' ? c.success : c.warning;
  const body = (
    <View style={[s.banner, { backgroundColor: bg, borderColor: fg }]} testID={testID}>
      <Text style={{ color: fg, fontSize: T.font.sm, fontWeight: '600' }}>{text}</Text>
    </View>
  );
  return onPress ? (
    <Pressable onPress={onPress} accessibilityRole="button">
      {body}
    </Pressable>
  ) : (
    body
  );
}

/** Seçim düğmeleri (tek seçim). */
export function Segmented<V extends string>({ value, options, onChange, testID }: { value: V | null; options: { value: V; label: string; tone?: 'danger' | 'success' | 'warning' }[]; onChange: (v: V) => void; testID?: string }) {
  const c = useColors();
  return (
    <Row wrap gap={T.space.sm}>
      {options.map((o) => {
        const active = o.value === value;
        const tone = o.tone ? c[o.tone] : c.brandText;
        return (
          <Pressable
            key={o.value}
            testID={testID ? `${testID}-${o.value}` : undefined}
            accessibilityRole="radio"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(o.value)}
            style={[s.segment, { borderColor: active ? tone : c.line, backgroundColor: active ? c.brandSoft : c.surface }]}
          >
            <Text style={{ color: active ? tone : c.ink, fontWeight: active ? T.weight.semibold : T.weight.medium, fontSize: T.font.sm }}>{o.label}</Text>
          </Pressable>
        );
      })}
    </Row>
  );
}

export function Check({ label, value, onChange, testID }: { label: string; value: boolean; onChange: (v: boolean) => void; testID?: string }) {
  const c = useColors();
  return (
    <Pressable testID={testID} accessibilityRole="checkbox" accessibilityState={{ checked: value }} onPress={() => onChange(!value)} style={[s.check]}>
      <View style={[s.box, { borderColor: value ? c.brand : c.line, backgroundColor: value ? c.brand : c.surface }]}>
        {value ? <Text style={{ color: c.onBrand, fontWeight: '800' }}>✓</Text> : null}
      </View>
      <Text style={{ color: c.ink, fontSize: T.font.md, flex: 1 }}>{label}</Text>
    </Pressable>
  );
}

export function Empty({ text }: { text: string }) {
  const c = useColors();
  return <Text style={{ color: c.muted, fontSize: T.font.sm, paddingVertical: T.space.sm }}>{text}</Text>;
}

export function Loading() {
  const c = useColors();
  return (
    <View style={[s.flex, s.center, { backgroundColor: c.canvas }]}>
      <ActivityIndicator color={c.brand} size="large" />
    </View>
  );
}

export function Divider() {
  const c = useColors();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.line, marginVertical: T.space.xs }} />;
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  pad: { padding: T.space.lg, paddingBottom: T.space.xxl },
  // mobil-14: geniş ekranda (Android tablet, yatay) içerik boydan boya uzamaz; ortada, okunur genişlikte kalır.
  narrow: { width: '100%', maxWidth: CONTENT_MAX_WIDTH, alignSelf: 'center' },
  listEdge: { gap: T.space.md, paddingBottom: T.space.sm },
  card: { borderWidth: 1, borderRadius: T.radius.lg, padding: T.space.lg, gap: T.space.sm },
  h1: { fontSize: T.font.xl, fontWeight: T.weight.semibold },
  h2: { fontSize: T.font.lg, fontWeight: T.weight.semibold },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: T.space.sm, marginTop: T.space.sm },
  button: { minHeight: T.touch, borderRadius: T.radius.md, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: T.space.lg },
  // Küçük düğme de en az 44 px (eldiven; saha taraması 19.12).
  buttonSmall: { minHeight: 44, paddingHorizontal: T.space.md },
  buttonText: { fontSize: T.font.md, fontWeight: T.weight.semibold },
  input: { minHeight: T.touch, borderWidth: 1, borderRadius: T.radius.md, paddingHorizontal: T.space.md, fontSize: T.font.md },
  badge: { borderRadius: T.radius.pill, paddingHorizontal: T.space.sm, paddingVertical: 2, alignSelf: 'flex-start' },
  banner: { borderRadius: T.radius.md, borderWidth: 1, padding: T.space.md },
  segment: { minHeight: 44, borderWidth: 1, borderRadius: T.radius.md, paddingHorizontal: T.space.md, alignItems: 'center', justifyContent: 'center' },
  check: { flexDirection: 'row', alignItems: 'center', gap: T.space.md, minHeight: T.touch },
  box: { width: 28, height: 28, borderRadius: T.radius.sm, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
});
