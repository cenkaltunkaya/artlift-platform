import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState, type ComponentProps } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { Text } from '../ui/text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslations } from 'use-intl';
import { useApp } from '../app-state';
import { useLocale } from '../i18n';
import { mobileQuickMenu, quickSectionKey, type MobileQuickItem, type QuickSide } from '../lib/quick-menu';
import { T, useColors } from '../ui/theme';
import { useOpenWeb } from './use-open-web';

type IconName = ComponentProps<typeof Ionicons>['name'];

const ICONS: Record<string, IconName> = {
  maintenance: 'qr-code-outline',
  fault: 'alert-circle-outline',
  customer: 'business-outline',
  contact: 'person-add-outline',
  call: 'call-outline',
  payment: 'cash-outline',
  stock: 'swap-horizontal-outline',
  'quote-MAINTENANCE': 'clipboard-outline',
  'quote-REVISION': 'cog-outline',
  'quote-REPAIR': 'build-outline',
  'quote-INSTALLATION': 'hammer-outline',
  'quote-PARTS': 'cube-outline',
  leave: 'calendar-outline',
  expense: 'receipt-outline',
};

/** Kişinin bu taraftaki Hızlı oluştur düzeni (hesaba kayıtlı; web Ayarlar > Hızlı menü). */
export function useQuickMenu(side: QuickSide) {
  const { session } = useApp();
  if (session.status !== 'signedIn') return [];
  return mobileQuickMenu(session.me.user.quickMenu, session.me.permissions, side);
}

/**
 * Üst çubuktaki "+" ve alttan açılan Hızlı oluştur (23.12.2026): web'deki menüyle aynı başlıklar, sıra ve kapalı maddeler.
 * Uygulamada ekranı olan madde uygulamada, diğerleri web'de (↗) açılır. Kişinin hiç maddesi yoksa düğme görünmez.
 */
export function QuickCreateButton({ side }: { side: QuickSide }) {
  const t = useTranslations('quickCreate');
  const tq = useTranslations('quotes.type');
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { locale } = useLocale();
  const [open, setOpen] = useState(false);
  const sections = useQuickMenu(side);
  const openWeb = useOpenWeb();
  if (!sections.length) return null;

  const label = (i: MobileQuickItem) => (i.key.startsWith('quote-') ? tq(i.key.slice(6) as 'REPAIR') : t(i.key as 'fault'));
  const hint = (i: MobileQuickItem) => (i.key.startsWith('quote-') ? t(`quoteHint.${i.key.slice(6) as 'REPAIR'}`) : null);
  const go = (i: MobileQuickItem) => {
    setOpen(false);
    if (i.target.kind === 'app') router.push(i.target.path);
    else openWeb(i.target.path);
  };

  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={t('title')}
        testID="quick-create"
        hitSlop={8}
        style={({ pressed }) => ({ marginEnd: T.space.md, width: 36, height: 36, borderRadius: 18, backgroundColor: c.brand, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.8 : 1 })}
      >
        <Ionicons name="add" size={24} color={c.onBrand} />
      </Pressable>
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(15,17,20,0.55)' }} onPress={() => setOpen(false)} accessibilityLabel={t('close')} />
        <View testID="quick-sheet" style={{ backgroundColor: c.surface, borderTopStartRadius: 24, borderTopEndRadius: 24, maxHeight: '85%', paddingBottom: Math.max(insets.bottom, T.space.md) }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 16, paddingBottom: 8 }}>
            <Text style={{ color: c.ink, fontSize: 17, fontWeight: '600' }} accessibilityRole="header">
              {t('title')}
            </Text>
            <Pressable onPress={() => setOpen(false)} accessibilityRole="button" hitSlop={8} style={{ paddingHorizontal: 8, paddingVertical: 4 }}>
              <Text style={{ color: c.muted, fontSize: T.font.sm, fontWeight: '600' }}>{t('close')}</Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 8, gap: 16 }}>
            {sections.map((s) => (
              <View key={s.id} style={{ gap: 8 }} testID="quick-section">
                <Text style={{ color: c.muted, fontSize: 11, fontWeight: '600', letterSpacing: 1 }}>{(s.title ?? t(quickSectionKey(s.id))).toLocaleUpperCase(locale)}</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {s.items.map((i) => (
                    <Pressable
                      key={i.key}
                      onPress={() => go(i)}
                      accessibilityRole="button"
                      testID={`quick-${i.key}`}
                      style={({ pressed }) => ({
                        width: '48.5%',
                        minHeight: 56,
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 10,
                        paddingHorizontal: 12,
                        borderRadius: 12,
                        borderWidth: 1,
                        borderColor: c.line,
                        backgroundColor: pressed ? c.brandSoft : c.surface,
                      })}
                    >
                      <View style={{ width: 36, height: 36, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: i.tone === 'danger' ? c.dangerSoft : c.brandSoft }}>
                        <Ionicons name={ICONS[i.key] ?? 'add-circle-outline'} size={18} color={i.tone === 'danger' ? c.danger : c.brand} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text numberOfLines={2} style={{ color: c.ink, fontSize: T.font.sm, fontWeight: '600' }}>
                          {label(i)}
                          {i.target.kind === 'web' ? ' ↗' : ''}
                        </Text>
                        {hint(i) ? (
                          <Text numberOfLines={1} style={{ color: c.muted, fontSize: 12 }}>
                            {hint(i)}
                          </Text>
                        ) : null}
                      </View>
                    </Pressable>
                  ))}
                </View>
              </View>
            ))}
          </ScrollView>
        </View>
      </Modal>
    </>
  );
}
