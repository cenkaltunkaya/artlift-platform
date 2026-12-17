import type { StockUnit } from '@artlift/shared';
import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useTranslations } from 'use-intl';
import type { DraftPart } from '../field/drafts';
import type { CatalogItem } from '../field/types';
import { T, useColors } from '../ui/theme';
import { Button, Field, P, Row } from '../ui/kit';

const norm = (s: string) => s.toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** Parça listesi: katalogdan seç (stoktan düşer) veya elle yaz (kayıtsız parça). Fiyat alanı YOK. */
export function PartsEditor({ parts, onChange, catalog, testID }: { parts: DraftPart[]; onChange: (p: DraftPart[]) => void; catalog: CatalogItem[]; testID?: string }) {
  const t = useTranslations('mobile.field.maintenance');
  const tu = useTranslations('stock.unit');
  const c = useColors();
  const [q, setQ] = useState('');
  const hits = useMemo(() => {
    const n = norm(q.trim());
    if (n.length < 2) return [];
    return catalog.filter((m) => norm(`${m.code} ${m.name} ${m.barcode ?? ''}`).includes(n)).slice(0, 8);
  }, [q, catalog]);
  const unitLabel = (u: StockUnit | null | undefined) => (u ? tu(u) : '');
  const add = (p: DraftPart) => {
    onChange([...parts, p]);
    setQ('');
  };
  return (
    <View style={{ gap: T.space.sm }} testID={testID}>
      {parts.map((p, i) => (
        <Row key={i} gap={T.space.sm}>
          <View style={{ flex: 1 }}>
            <P small bold>{p.name}</P>
          </View>
          <View style={{ width: 90 }}>
            <Field
              label={`${t('quantity')} ${unitLabel(p.unit)}`}
              keyboardType="decimal-pad"
              value={String(p.quantity)}
              onChangeText={(v) => {
                const n = Number(v.replace(',', '.'));
                onChange(parts.map((x, j) => (j === i ? { ...x, quantity: Number.isFinite(n) ? n : 0 } : x)));
              }}
            />
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={t('removePart')} onPress={() => onChange(parts.filter((_, j) => j !== i))} style={{ padding: T.space.sm }}>
            <Text style={{ color: c.danger, fontSize: T.font.lg }}>✕</Text>
          </Pressable>
        </Row>
      ))}
      <Field label={t('partSearch')} value={q} onChangeText={setQ} placeholder={t('partName')} />
      {hits.map((m) => (
        <Pressable key={m.id} onPress={() => add({ materialId: m.id, name: m.name, quantity: 1, unit: m.unit })} style={{ paddingVertical: T.space.sm }}>
          <P small>
            {m.code} · {m.name}
          </P>
        </Pressable>
      ))}
      {q.trim().length >= 2 && <Button small variant="secondary" title={`${t('addPart')}: ${q.trim()}`} onPress={() => add({ materialId: null, name: q.trim(), quantity: 1, unit: null })} />}
    </View>
  );
}
