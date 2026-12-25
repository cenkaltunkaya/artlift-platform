import type { Checklist, CheckResult } from '@artlift/shared';
import { useEffect, useRef, useState } from 'react';
import { I18nManager, Pressable, View } from 'react-native';
import { Text } from '../ui/text';
import { useTranslations } from 'use-intl';
import { applyAnswers, groupOf, groupProgress, initialClosed, RESULT_ORDER } from '../field/maintenance-form';
import { T, useColors } from '../ui/theme';
import { Card, Check, P } from '../ui/kit';

const ICON: Record<CheckResult, string> = { FAULT: '✗', OK: '✓', NA: '–' };

/** 44x44 sonuç düğmesi (web `ResultButton` ile aynı: ✗ ✓ –, seçiliyken dolu renk). */
function ResultButton({ value, active, onPress, label, testID }: { value: CheckResult; active: boolean; onPress: () => void; label: string; testID?: string }) {
  const c = useColors();
  const fill = value === 'OK' ? c.success : value === 'FAULT' ? c.danger : c.muted;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        borderRadius: T.radius.md,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
        borderColor: active ? fill : c.line,
        backgroundColor: active ? fill : c.surface,
        opacity: pressed ? 0.75 : 1,
      })}
    >
      <Text style={{ color: active ? '#ffffff' : c.muted, fontSize: T.font.lg, fontWeight: '700' }}>{ICON[value]}</Text>
    </Pressable>
  );
}

/**
 * Bakım kontrol listesi, web saha ekranıyla aynı (apps/web/src/components/maintenance/checklist.tsx): gruplu, başlıkta
 * sayaç ("3/7 · 1 uygun değil"), yalnız sıradaki grup açık, grup dolunca kapanır ve sonraki eksik grup açılır.
 * Grup başlığındaki düğmeler tüm grubu işaretler. `reveal` verilen maddenin grubunu açar; konumu `onScrollTo`
 * ile (bu bileşenin üstüne göre y) üst bileşene bildirilir.
 */
export function ChecklistEditor({
  checklist,
  answers,
  onChange,
  reveal,
  onScrollTo,
}: {
  checklist: Checklist;
  answers: Record<string, CheckResult>;
  onChange: (a: Record<string, CheckResult>) => void;
  reveal?: { id: string; n: number } | null;
  onScrollTo?: (y: number) => void;
}) {
  const t = useTranslations('field.checklist');
  const c = useColors();
  const [closed, setClosed] = useState<Set<string>>(() => initialClosed(checklist, answers));
  const groupY = useRef(new Map<string, number>());
  const listY = useRef(new Map<string, number>());
  const itemY = useRef(new Map<string, number>());

  const setMany = (g: Checklist[number], ids: string[], v: CheckResult) => {
    const r = applyAnswers(checklist, answers, closed, g, ids, v);
    if (r.closed !== closed) setClosed(r.closed);
    onChange(r.answers);
  };
  const toggle = (id: string) => setClosed((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])));

  useEffect(() => {
    if (!reveal) return;
    const g = groupOf(checklist, reveal.id);
    if (!g) return;
    setClosed((s) => new Set([...s].filter((x) => x !== g.id)));
    // Grup açılıp ölçülene kadar kısa bekleme; sonra maddenin konumu bildirilir.
    const h = setTimeout(() => {
      const y = (groupY.current.get(g.id) ?? 0) + (listY.current.get(g.id) ?? 0) + (itemY.current.get(reveal.id) ?? 0);
      onScrollTo?.(y);
    }, 150);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- yalnız yeni "git" isteğinde
  }, [reveal]);

  return (
    <View style={{ gap: T.space.md }}>
      {checklist.map((g) => {
        const ids = g.items.map((i) => i.id);
        const pr = groupProgress(g, answers);
        const open = !closed.has(g.id);
        const border = pr.full ? (pr.faults ? c.danger : c.success) : c.line;
        return (
          <View
            key={g.id}
            testID={`checkgroup-${g.id}`}
            onLayout={(e) => groupY.current.set(g.id, e.nativeEvent.layout.y)}
            style={{ borderWidth: 1, borderColor: border, borderRadius: T.radius.lg, backgroundColor: c.surface, overflow: 'hidden' }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: T.space.sm, paddingVertical: T.space.sm, paddingHorizontal: T.space.md }}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: open }}
                onPress={() => toggle(g.id)}
                testID={`checkgroup-${g.id}-toggle`}
                style={{ flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: T.space.sm }}
              >
                <Text style={{ color: c.muted, fontSize: T.font.md, width: 14 }}>{open ? '▾' : I18nManager.isRTL ? '◂' : '▸'}</Text>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ color: c.ink, fontSize: T.font.md, fontWeight: '600' }}>
                    {pr.full && !pr.faults ? <Text style={{ color: c.success }}>{'✓ '}</Text> : null}
                    {g.title}
                  </Text>
                  <Text style={{ fontSize: T.font.sm }}>
                    <Text style={{ color: pr.full ? c.success : c.muted, fontWeight: pr.full ? '600' : '400' }}>
                      {pr.allNa ? t('allNa') : t('progress', { done: pr.done, total: pr.total })}
                    </Text>
                    {pr.faults > 0 ? <Text style={{ color: c.danger, fontWeight: '600' }}>{` · ${t('faultCount', { count: pr.faults })}`}</Text> : null}
                  </Text>
                  {!pr.full && (
                    <View style={{ height: 4, maxWidth: 160, borderRadius: 2, backgroundColor: c.canvas, overflow: 'hidden' }}>
                      <View style={{ height: 4, width: `${(pr.done / Math.max(pr.total, 1)) * 100}%`, backgroundColor: c.success }} />
                    </View>
                  )}
                </View>
              </Pressable>
              <View style={{ flexDirection: 'row', gap: 6 }} accessibilityLabel={t('groupAll', { group: g.title })}>
                {RESULT_ORDER.map((v) => (
                  <ResultButton
                    key={v}
                    value={v}
                    testID={`checkgroup-${g.id}-${v}`}
                    active={ids.every((id) => answers[id] === v)}
                    onPress={() => setMany(g, ids, v)}
                    label={t(`all.${v}`, { group: g.title })}
                  />
                ))}
              </View>
            </View>
            {open && (
              <View onLayout={(e) => listY.current.set(g.id, e.nativeEvent.layout.y)} style={{ borderTopWidth: 1, borderColor: c.line }}>
                {g.items.map((it, i) => {
                  const a = answers[it.id];
                  const highlight = !a && reveal?.id === it.id;
                  return (
                    <View
                      key={it.id}
                      onLayout={(e) => itemY.current.set(it.id, e.nativeEvent.layout.y)}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: T.space.sm,
                        paddingVertical: T.space.xs,
                        paddingHorizontal: T.space.md,
                        borderTopWidth: i ? 1 : 0,
                        borderColor: c.line,
                        backgroundColor: a === 'FAULT' ? c.dangerSoft : highlight ? c.warningSoft : 'transparent',
                      }}
                    >
                      <View style={{ flex: 1 }}>
                        <P small>{it.title}</P>
                      </View>
                      <View style={{ flexDirection: 'row', gap: 6 }} accessibilityLabel={it.title}>
                        {RESULT_ORDER.map((v) => (
                          <ResultButton
                            key={v}
                            value={v}
                            testID={`check-${it.id}-${v}`}
                            active={a === v}
                            onPress={() => setMany(g, [it.id], v)}
                            label={`${it.title}: ${t(`result.${v}`)}`}
                          />
                        ))}
                      </View>
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        );
      })}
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
