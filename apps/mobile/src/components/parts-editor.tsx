import type { StockUnit } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text, TextInput } from '../ui/text';
import { useLocale, useTranslations } from 'use-intl';
import { useApp } from '../app-state';
import { usePackage } from '../field/data';
import type { DraftPart } from '../field/drafts';
import { changeQuantity, partMatches, pickPart, vehicleQty } from '../field/maintenance-form';
import { activeWarranties, loadPartWarranties } from '../field/part-warranty';
import { day, todayIso } from '../lib/time';
import type { CatalogItem, SyncStock } from '../field/types';
import { T, useColors } from '../ui/theme';
import { Badge, Button, Field, P } from '../ui/kit';

const LIST_MAX = 8;

/** Kare 44 px düğme (– + ✕). */
function SquareButton({ label, text, onPress, tone, testID }: { label: string; text: string; onPress: () => void; tone?: 'danger'; testID?: string }) {
  const c = useColors();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        borderRadius: T.radius.md,
        borderWidth: 1,
        borderColor: c.line,
        backgroundColor: c.surface,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Text style={{ color: tone === 'danger' ? c.danger : c.ink, fontSize: T.font.lg, fontWeight: '700' }}>{text}</Text>
    </Pressable>
  );
}

/**
 * Parça listesi (web `field/form-parts.tsx` PartsCard ile aynı iş): arama boşken aracımdaki parçalar listelenir ("araçta: N"),
 * dokununca 1 eklenir (aynısı varsa 1 artar), miktar – / + ile (0 olunca satır silinir). Yazınca telefondaki katalogda
 * aranır, araçtakiler önce. Listede olmayan parça elle yazılır (stoktan düşmez). Fiyat alanı YOK. Çekim gerekmez (paket).
 * `stock` verilmezse paketteki araç stoğu kullanılır ve liste kapalı gelir (arıza ekranı da aynı bileşeni kullanır; props geriye uyumlu).
 * `elevatorId` verilirse bu asansörde garantisi süren parça işaretlenir (urun-19; web ile aynı uyarı).
 */
export function PartsEditor({ parts, onChange, catalog, testID, stock, elevatorId }: { parts: DraftPart[]; onChange: (p: DraftPart[]) => void; catalog: CatalogItem[]; testID?: string; stock?: SyncStock[]; elevatorId?: string | null }) {
  const t = useTranslations('mobile.field.maintenance');
  const tf = useTranslations('field.form');
  const tn = useTranslations('mobile.field.mobileMaintenance');
  const tu = useTranslations('stock.unit');
  const locale = useLocale();
  const c = useColors();
  const pkg = usePackage();
  const vehicle = stock ?? pkg.data?.pkg?.vehicleStock ?? [];
  const { services } = useApp();
  const warranties = useQuery({
    queryKey: ['part-warranties', elevatorId],
    enabled: !!elevatorId,
    networkMode: 'always',
    staleTime: 60_000,
    queryFn: () => loadPartWarranties(services.api, services.db, elevatorId!),
  });
  const underWarranty = activeWarranties(elevatorId ? (warranties.data ?? []) : [], todayIso());
  const [q, setQ] = useState('');
  // `stock` verilen ekranda (bakım) liste boş formda açık gelir; vermeyen ekranlarda (arıza) "Parça listesi" ile açılır.
  const [open, setOpen] = useState(stock !== undefined && parts.length === 0);
  const unitLabel = (u: StockUnit | null | undefined) => (u ? tu(u) : '');
  const qty = (n: number) => n.toLocaleString(locale, { maximumFractionDigits: 3 });

  type Option = { id: string; code: string; name: string; unit: StockUnit; inVehicle: number | null };
  const options = useMemo((): Option[] => {
    const query = q.trim();
    if (!query) {
      return [...vehicle]
        .filter((s) => Number(s.quantity) > 0)
        .sort((a, b) => a.name.localeCompare(b.name, 'tr'))
        .slice(0, LIST_MAX)
        .map((s) => ({ id: s.materialId, code: s.code, name: s.name, unit: s.unit, inVehicle: Number(s.quantity) }));
    }
    if (query.length < 2) return [];
    const fromCatalog = catalog.filter((m) => partMatches(`${m.code} ${m.name} ${m.barcode ?? ''}`, query)).map((m) => ({ id: m.id, code: m.code, name: m.name, unit: m.unit, inVehicle: vehicleQty(vehicle, m.id) }));
    // Katalogda olmayan ama araçta duran parça da bulunur.
    const known = new Set(fromCatalog.map((o) => o.id));
    const fromVehicle = vehicle.filter((s) => !known.has(s.materialId) && partMatches(`${s.code} ${s.name}`, query)).map((s) => ({ id: s.materialId, code: s.code, name: s.name, unit: s.unit, inVehicle: Number(s.quantity) }));
    return [...fromCatalog, ...fromVehicle].sort((a, b) => Number((b.inVehicle ?? 0) > 0) - Number((a.inVehicle ?? 0) > 0)).slice(0, LIST_MAX);
  }, [q, catalog, vehicle]);

  const pick = (o: Option) => {
    onChange(pickPart(parts, { materialId: o.id, name: o.name, quantity: 1, unit: o.unit }));
    setQ('');
  };
  const addManual = () => {
    onChange([...parts, { materialId: null, name: q.trim(), quantity: 1, unit: null }]);
    setQ('');
  };
  const showList = open || q.trim().length > 0;

  return (
    <View style={{ gap: T.space.sm }} testID={testID}>
      {parts.map((p, i) => {
        const inV = vehicleQty(vehicle, p.materialId);
        const w = p.materialId ? underWarranty.get(p.materialId) : undefined;
        return (
          <View key={`${p.materialId ?? 'm'}-${i}`} style={{ borderWidth: 1, borderColor: c.line, borderRadius: T.radius.md, backgroundColor: c.surface, padding: T.space.sm, gap: T.space.xs }}>
            <P small bold>{p.name}</P>
            {!p.materialId ? <P small tone="warning">{tf('manualPart')}</P> : inV !== null ? <P small muted>{tf('inVehicle', { qty: `${qty(inV)} ${unitLabel(p.unit)}`.trim() })}</P> : null}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: T.space.xs }}>
              <SquareButton label={tf('decrease', { name: p.name })} text="–" onPress={() => onChange(changeQuantity(parts, i, p.quantity - 1))} testID={`part-${i}-dec`} />
              <TextInput
                key={p.quantity}
                accessibilityLabel={tf('quantityOf', { name: p.name })}
                keyboardType="decimal-pad"
                defaultValue={qty(p.quantity)}
                onEndEditing={(e) => {
                  const n = Number(e.nativeEvent.text.replace(',', '.'));
                  if (n > 0) onChange(changeQuantity(parts, i, n));
                }}
                style={{ width: 60, height: 44, borderWidth: 1, borderColor: c.line, borderRadius: T.radius.md, textAlign: 'center', color: c.ink, fontSize: T.font.md, backgroundColor: c.surface }}
                testID={`part-${i}-qty`}
              />
              <SquareButton label={tf('increase', { name: p.name })} text="+" onPress={() => onChange(changeQuantity(parts, i, p.quantity + 1))} testID={`part-${i}-inc`} />
              <Text style={{ color: c.muted, fontSize: T.font.sm, flex: 1, marginStart: T.space.xs }}>{unitLabel(p.unit)}</Text>
              <SquareButton label={tf('removePart', { name: p.name })} text="✕" tone="danger" onPress={() => onChange(parts.filter((_, j) => j !== i))} testID={`part-${i}-remove`} />
            </View>
            {w && (
              <View testID="part-under-warranty" accessibilityRole="alert">
                <P small bold tone="warning">{tf('underWarranty', { usedOn: day(w.usedOn, locale), until: day(w.warrantyUntil, locale) })}</P>
              </View>
            )}
          </View>
        );
      })}

      <Field label={tf('searchPart')} value={q} onChangeText={setQ} onFocus={() => setOpen(true)} placeholder={t('partName')} testID={testID ? `${testID}-search` : 'part-search'} />

      {showList && (
        <View style={{ borderWidth: 1, borderColor: c.line, borderRadius: T.radius.md, backgroundColor: c.surface }}>
          {!q.trim() && options.length > 0 && (
            <View style={{ paddingHorizontal: T.space.md, paddingTop: T.space.sm }}>
              <P small muted>{tn('vehicleParts')}</P>
            </View>
          )}
          {options.length === 0 && q.trim().length !== 1 ? (
            <View style={{ padding: T.space.md }}>
              <P small muted>{q.trim() ? tf('noPartFound') : tn('vehicleEmpty')}</P>
            </View>
          ) : (
            options.map((o, i) => (
              <Pressable
                key={o.id}
                accessibilityRole="button"
                onPress={() => pick(o)}
                testID={`part-option-${o.code}`}
                style={({ pressed }) => ({
                  minHeight: 56,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: T.space.sm,
                  paddingHorizontal: T.space.md,
                  paddingVertical: T.space.xs,
                  borderTopWidth: i ? 1 : 0,
                  borderColor: c.line,
                  backgroundColor: pressed ? c.canvas : 'transparent',
                })}
              >
                <View style={{ flex: 1 }}>
                  <P small bold>{o.name}</P>
                  <P small muted>{o.code}</P>
                </View>
                {underWarranty.has(o.id) && <Badge tone="warning" label={tf('warrantyTag')} />}
                {o.inVehicle !== null && o.inVehicle > 0 ? <Badge tone="success" label={tf('inVehicle', { qty: `${qty(o.inVehicle)} ${unitLabel(o.unit)}`.trim() })} /> : q.trim() ? <P small muted>{tf('notInVehicle')}</P> : null}
                <Text style={{ color: c.brandText, fontSize: T.font.xl, fontWeight: '700' }}>+</Text>
              </Pressable>
            ))
          )}
        </View>
      )}
      {q.trim().length >= 2 && <Button variant="secondary" title={`${t('addPart')}: ${q.trim()}`} onPress={addManual} />}
      {showList && !q.trim() ? (
        <Button variant="ghost" title={tf('partsDone')} onPress={() => setOpen(false)} />
      ) : !showList ? (
        <Button variant="ghost" title={tf('partOptions')} onPress={() => setOpen(true)} />
      ) : null}
    </View>
  );
}
