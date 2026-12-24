import { Image, Pressable, View } from 'react-native';
import { Text } from '../ui/text';
import { useTranslations } from 'use-intl';
import type { OutboxFile } from '../offline/types';
import { T, useColors } from '../ui/theme';
import { Button, P, Row } from '../ui/kit';

export function PhotoStrip({ photos, max, onAdd, onRemove, busy }: { photos: OutboxFile[]; max: number; onAdd: () => void; onRemove: (i: number) => void; busy?: boolean }) {
  const t = useTranslations('mobile.field.maintenance');
  const c = useColors();
  return (
    <View style={{ gap: T.space.sm }}>
      <P small bold>{t('photos', { count: photos.length, max })}</P>
      <Row wrap gap={T.space.sm}>
        {photos.map((p, i) => (
          <View key={p.uri}>
            <Image source={{ uri: p.uri }} style={{ width: 88, height: 88, borderRadius: T.radius.md, backgroundColor: c.line }} />
            <Pressable accessibilityRole="button" accessibilityLabel={t('removePhoto')} onPress={() => onRemove(i)} style={{ position: 'absolute', top: 4, end: 4, backgroundColor: c.surface, borderRadius: 12, paddingHorizontal: 6 }}>
              <Text style={{ color: c.danger }}>✕</Text>
            </Pressable>
          </View>
        ))}
      </Row>
      {photos.length < max && <Button variant="secondary" title={t('addPhoto')} onPress={onAdd} loading={busy} />}
    </View>
  );
}
