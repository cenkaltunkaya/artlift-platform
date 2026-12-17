import type { Checklist, CheckResult } from '@artlift/shared';
import { View } from 'react-native';
import { useTranslations } from 'use-intl';
import { T } from '../ui/theme';
import { Card, Check, P, Segmented } from '../ui/kit';

/** Bakım kontrol listesi: her madde Uygun / Uygun değil / Yok. */
export function ChecklistEditor({ checklist, answers, onChange }: { checklist: Checklist; answers: Record<string, CheckResult>; onChange: (a: Record<string, CheckResult>) => void }) {
  const t = useTranslations('field.checklist.result');
  const opts = [
    { value: 'OK' as const, label: t('OK'), tone: 'success' as const },
    { value: 'FAULT' as const, label: t('FAULT'), tone: 'danger' as const },
    { value: 'NA' as const, label: t('NA') },
  ];
  return (
    <View style={{ gap: T.space.md }}>
      {checklist.map((g) => (
        <Card key={g.id}>
          <P bold>{g.title}</P>
          {g.items.map((it) => (
            <View key={it.id} style={{ gap: T.space.xs, paddingVertical: T.space.xs }}>
              <P small>{it.title}</P>
              <Segmented testID={`check-${it.id}`} value={answers[it.id] ?? null} options={opts} onChange={(v) => onChange({ ...answers, [it.id]: v })} />
            </View>
          ))}
        </Card>
      ))}
    </View>
  );
}

/** Arıza formu: sorunlu bulunan maddeler (çoklu seçim). */
export function FaultyItemsEditor({ checklist, value, onChange }: { checklist: Checklist; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <View style={{ gap: T.space.md }}>
      {checklist.map((g) => (
        <Card key={g.id}>
          <P bold>{g.title}</P>
          {g.items.map((it) => (
            <Check key={it.id} label={it.title} value={value.includes(it.id)} onChange={(on) => onChange(on ? [...value, it.id] : value.filter((x) => x !== it.id))} />
          ))}
        </Card>
      ))}
    </View>
  );
}
