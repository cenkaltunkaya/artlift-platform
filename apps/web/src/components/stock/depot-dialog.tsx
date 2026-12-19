'use client';
import { DEPOT_TYPES, type DepotType } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Truck, Warehouse } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { api, ApiError, patch, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { fullName } from '@/lib/format';
import type { Depot } from '@/lib/stock';
import type { StaffRef } from '@/lib/types';

/**
 * Yeni depo / depo düzenleme penceresi. Araç deposunda teknisyen seçilir; ad boş bırakılırsa
 * "Araç – Ad Soyad" önerilir (en kısa yol: yalnızca teknisyeni seç, kaydet).
 */
export function DepotDialog({ open, onOpenChange, depot, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; depot?: Depot; onSaved?: (d: Depot) => void }) {
  const t = useTranslations('stock.depots');
  const ts = useTranslations('stock');
  const tc = useTranslations('common');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [type, setType] = useState<DepotType>(depot?.type ?? 'VEHICLE');
  const [name, setName] = useState(depot?.name ?? '');
  const [userId, setUserId] = useState(depot?.user?.id ?? '');
  const [plate, setPlate] = useState(depot?.plate ?? '');
  const [note, setNote] = useState(depot?.note ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const staff = useQuery({ queryKey: ['staff-options'], queryFn: () => api<(StaffRef & { field?: boolean })[]>('/elevators/staff-options'), staleTime: 60_000, enabled: open });
  const vehicle = type === 'VEHICLE';
  const tech = staff.data?.find((s) => s.id === userId);
  const suggested = vehicle && tech ? t('vehicleName', { name: fullName(tech) }) : '';

  const save = async () => {
    const finalName = name.trim() || suggested;
    const errs: Record<string, string> = {};
    if (!finalName) errs.name = 'errors.required';
    if (vehicle && !userId) errs.userId = 'errors.required';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const body = { name: finalName, plate: plate.trim() || null, note: note.trim() || null, ...(vehicle ? { userId } : {}) };
      const saved = depot ? await patch<Depot>(`/depots/${depot.id}`, { ...body, version: depot.version }) : await post<Depot>('/depots', { ...body, type });
      void qc.invalidateQueries({ queryKey: ['depots'] });
      void qc.invalidateQueries({ queryKey: ['depot'] });
      toast.success(depot ? tc('saved') : t('created'));
      onSaved?.(saved);
      onOpenChange(false);
    } catch (e) {
      if (e instanceof ApiError && e.body.fields) setErrors(e.body.fields);
      else toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      icon={<Warehouse />}
      title={depot ? t('edit') : t('new')}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} onClick={save}>
            {depot ? tc('save') : t('create')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {!depot && (
          <div role="radiogroup" aria-label={t('type')} className="grid grid-cols-2 gap-2">
            {[...DEPOT_TYPES].reverse().map((dt) => (
              <label
                key={dt}
                className={cn(
                  'flex min-h-12 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm font-medium has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-brand/30',
                  type === dt ? 'border-brand bg-brand-soft text-brand-strong' : 'border-line',
                )}
              >
                <input type="radio" name="depot-type" value={dt} checked={type === dt} onChange={() => setType(dt)} className="sr-only" />
                {dt === 'VEHICLE' ? <Truck className="size-4" aria-hidden /> : <Warehouse className="size-4" aria-hidden />}
                {ts(`depotType.${dt}`)}
              </label>
            ))}
          </div>
        )}
        {vehicle && (
          <Field label={t('technician')} error={errors.userId} hint={t('technicianHint')}>
            {(id, d) => (
              <Select id={id} aria-describedby={d} aria-invalid={!!errors.userId} value={userId} onChange={(e) => setUserId(e.target.value)}>
                <option value="">{t('chooseTechnician')}</option>
                {/* Önce saha personeli (araç deposu teknisyenindir); diğerleri ayrı grupta. */}
                {([true, false] as const).map((isField) => {
                  const group = (staff.data ?? []).filter((s) => !!s.field === isField);
                  return group.length ? (
                    <optgroup key={String(isField)} label={t(isField ? 'fieldStaff' : 'otherStaff')}>
                      {group.map((s) => (
                        <option key={s.id} value={s.id}>
                          {fullName(s)}
                        </option>
                      ))}
                    </optgroup>
                  ) : null;
                })}
              </Select>
            )}
          </Field>
        )}
        <Field label={t('name')} error={errors.name} hint={!name.trim() && suggested ? t('nameSuggested', { name: suggested }) : undefined}>
          {(id, d) => <Input id={id} aria-describedby={d} aria-invalid={!!errors.name} value={name} placeholder={suggested} onChange={(e) => setName(e.target.value)} autoComplete="off" />}
        </Field>
        {vehicle && (
          <Field label={t('plate')} error={errors.plate}>
            {(id, d) => <Input id={id} aria-describedby={d} value={plate} onChange={(e) => setPlate(e.target.value.toLocaleUpperCase('tr'))} dir="ltr" className="text-start rtl:text-end" autoComplete="off" />}
          </Field>
        )}
        <Field label={t('note')} error={errors.note}>
          {(id, d) => <Textarea id={id} aria-describedby={d} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />}
        </Field>
      </div>
    </Dialog>
  );
}
