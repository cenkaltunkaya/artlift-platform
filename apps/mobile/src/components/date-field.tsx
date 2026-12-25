import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../ui/text';
import { useTranslations } from 'use-intl';
import { useLocale } from '../i18n';
import { displayDate, maskDate, monthGrid, parseDisplayDate, parseIso, shiftMonth, toIso } from '../lib/date-input';
import { todayIso } from '../lib/time';
import { T, useColors } from '../ui/theme';
import { Button, Row } from '../ui/kit';

/**
 * mobil-12 — tarih alanı: "24.12.2026" biçiminde gösterilir; rakam klavyesiyle yazılır (noktalar kendiliğinden) ya da
 * takvimden seçilir. Değer dışarıya sunucunun beklediği "2026-12-24" biçiminde verilir; yarım/yanlış tarihte `''`.
 * Yerel modül gerektirmez (uygulama derlemesi değişmez).
 */
export function DateField({ label, value, onChange, error, hint, testID }: { label: string; value: string; onChange: (iso: string) => void; error?: string | null; hint?: string; testID?: string }) {
  const c = useColors();
  const t = useTranslations('mobile.date');
  const { locale } = useLocale();
  const [text, setText] = useState(displayDate(value));
  const [open, setOpen] = useState(false);
  const base = parseIso(value) ?? parseIso(todayIso())!;
  const [view, setView] = useState({ y: base.y, m: base.m });

  // Dışarıdan gelen değer (taslak yüklendi, takvimden seçildi) alana yansır; yazılmakta olan yarım metin bozulmaz.
  useEffect(() => {
    if (value && parseDisplayDate(text) !== value) setText(displayDate(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- yalnız değer değişince
  }, [value]);

  const type = (raw: string) => {
    const next = maskDate(raw);
    setText(next);
    onChange(parseDisplayDate(next) ?? '');
  };
  const invalid = text.length > 0 && !parseDisplayDate(text);
  const sel = parseIso(value);
  const today = parseIso(todayIso())!;
  const monthTitle = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(view.y, view.m - 1, 1)));
  // 2024-01-01 Pazartesi: hafta günü kısaltmaları dile göre.
  const weekdays = Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 1 + i))));

  const openPicker = () => {
    const b = parseIso(value) ?? today;
    setView({ y: b.y, m: b.m });
    setOpen(true);
  };

  return (
    <View style={{ gap: T.space.xs }}>
      <Text style={{ color: c.ink, fontSize: T.font.sm, fontWeight: '600' }}>{label}</Text>
      <Row gap={T.space.sm}>
        <TextInput
          testID={testID}
          accessibilityLabel={label}
          value={text}
          onChangeText={type}
          placeholder={t('placeholder')}
          placeholderTextColor={c.muted}
          keyboardType="number-pad"
          maxLength={10}
          style={[st.input, { color: c.ink, backgroundColor: c.surface, borderColor: error || invalid ? c.danger : c.line }]}
        />
        <Button variant="secondary" title={t('pick')} onPress={openPicker} testID={testID ? `${testID}-pick` : undefined} />
      </Row>
      {error || invalid ? (
        <Text style={{ color: c.danger, fontSize: T.font.sm }}>{invalid ? t('invalid') : error}</Text>
      ) : hint ? (
        <Text style={{ color: c.muted, fontSize: T.font.sm }}>{hint}</Text>
      ) : null}

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={st.backdrop} onPress={() => setOpen(false)} accessibilityLabel={t('close')}>
          <Pressable style={[st.sheet, { backgroundColor: c.surface, borderColor: c.line }]} onPress={() => undefined} testID="date-picker">
            <Row style={{ justifyContent: 'space-between' }}>
              <Button small variant="secondary" title="‹" onPress={() => setView((v) => shiftMonth(v.y, v.m, -1))} testID="date-prev" />
              <Text style={{ color: c.ink, fontSize: T.font.md, fontWeight: '700' }} accessibilityRole="header">
                {monthTitle}
              </Text>
              <Button small variant="secondary" title="›" onPress={() => setView((v) => shiftMonth(v.y, v.m, 1))} testID="date-next" />
            </Row>
            <View style={st.week}>
              {weekdays.map((w) => (
                <Text key={w} style={[st.cell, { color: c.muted, fontSize: T.font.xs }]}>{w}</Text>
              ))}
            </View>
            {monthGrid(view.y, view.m).map((week, i) => (
              <View key={i} style={st.week}>
                {week.map((d, j) => {
                  if (!d) return <View key={j} style={st.cellBox} />;
                  const isSel = !!sel && sel.y === view.y && sel.m === view.m && sel.d === d;
                  const isToday = today.y === view.y && today.m === view.m && today.d === d;
                  return (
                    <Pressable
                      key={j}
                      accessibilityRole="button"
                      accessibilityLabel={displayDate(toIso(view.y, view.m, d))}
                      accessibilityState={{ selected: isSel }}
                      testID={`date-day-${d}`}
                      onPress={() => {
                        const iso = toIso(view.y, view.m, d);
                        setText(displayDate(iso));
                        onChange(iso);
                        setOpen(false);
                      }}
                      style={[st.cellBox, st.day, { backgroundColor: isSel ? c.brand : 'transparent', borderColor: isToday ? c.brand : 'transparent' }]}
                    >
                      <Text style={{ color: isSel ? c.onBrand : c.ink, fontSize: T.font.md, fontWeight: isSel || isToday ? '700' : '400' }}>{d}</Text>
                    </Pressable>
                  );
                })}
              </View>
            ))}
            <Row gap={T.space.sm}>
              <Button
                flex
                small
                variant="secondary"
                title={t('today')}
                testID="date-today"
                onPress={() => {
                  const iso = todayIso();
                  setText(displayDate(iso));
                  onChange(iso);
                  setOpen(false);
                }}
              />
              <Button flex small variant="ghost" title={t('close')} onPress={() => setOpen(false)} />
            </Row>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const st = StyleSheet.create({
  input: { flex: 1, minHeight: T.touch, borderWidth: 1, borderRadius: T.radius.md, paddingHorizontal: T.space.md, fontSize: T.font.md },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: T.space.lg },
  sheet: { width: '100%', maxWidth: 380, borderRadius: T.radius.lg, borderWidth: 1, padding: T.space.lg, gap: T.space.sm },
  week: { flexDirection: 'row' },
  cell: { flex: 1, textAlign: 'center', paddingVertical: T.space.xs },
  cellBox: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  day: { borderRadius: T.radius.md, borderWidth: 1.5 },
});
