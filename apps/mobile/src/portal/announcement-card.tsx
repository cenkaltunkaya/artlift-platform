import type { AnnouncementLevel } from '@artlift/shared';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, View } from 'react-native';
import { Text } from '../ui/text';
import { useTranslations } from 'use-intl';
import { useLocale } from '../i18n';
import { dateTime } from '../lib/time';
import { T, useColors } from '../ui/theme';

export type MyAnnouncement = { id: string; title: string; body: string; level: AnnouncementLevel; createdAt: string; readAt: string | null };

const ICON = { CRITICAL: 'alert-circle', URGENT: 'warning', IMPORTANT: 'megaphone' } as const;

/** Seviyeye göre renkli duyuru kartı (web portal kartıyla aynı renk kuralı: kritik kırmızı, acil turuncu, önemli mavi). */
export function AnnouncementCard({ a, onPress, highlight }: { a: MyAnnouncement; onPress?: () => void; highlight?: boolean }) {
  const c = useColors();
  const t = useTranslations('announcements');
  const { locale } = useLocale();
  const [fg, bg] = a.level === 'CRITICAL' ? [c.danger, c.dangerSoft] : a.level === 'URGENT' ? [c.warning, c.warningSoft] : [c.info, c.infoSoft];
  const unread = !a.readAt;
  return (
    <Pressable onPress={onPress} disabled={!onPress} accessibilityRole="button" testID="announcement-card" style={({ pressed }) => ({ opacity: pressed ? 0.8 : 1 })}>
      <View style={{ borderWidth: highlight ? 2 : 1, borderColor: highlight ? c.brand : fg, borderStartWidth: 5, borderRadius: T.radius.md, backgroundColor: bg, padding: T.space.md, gap: 6 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Ionicons name={ICON[a.level]} size={18} color={fg} />
          <Text style={{ color: fg, fontWeight: '800', fontSize: T.font.sm }}>{t(`level.${a.level}`)}</Text>
          {unread && (
            <View style={{ backgroundColor: c.danger, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 }}>
              <Text style={{ color: '#ffffff', fontSize: T.font.xs, fontWeight: '700' }}>{t('new_badge')}</Text>
            </View>
          )}
          <Text style={{ color: c.muted, fontSize: T.font.xs, marginStart: 'auto' }}>{dateTime(a.createdAt, locale)}</Text>
        </View>
        <Text style={{ color: c.ink, fontSize: T.font.md, fontWeight: unread ? '800' : '600' }}>{a.title}</Text>
        <Text style={{ color: c.ink, fontSize: T.font.sm }}>{a.body}</Text>
      </View>
    </Pressable>
  );
}
