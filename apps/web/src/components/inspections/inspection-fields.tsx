'use client';
import { addDays, DEFAULT_INSPECTION_SETTINGS, defaultLabelValidUntil, fixDaysFor, FOLLOW_UP_COLORS, LABEL_COLORS, type LabelColor } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { FileText, Paperclip, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { api } from '@/lib/api';
import { fullName } from '@/lib/format';
import { useInspectionSettings } from '@/lib/inspections';
import { compressImage } from '@/lib/maintenance';
import { todayIso } from '@/lib/quotes';
import type { StaffRef } from '@/lib/types';
import { BodySelect } from './appointment-dialogs';
import { ColorPicker } from './badges';

export type InspectionValues = {
  inspectedOn: string;
  bodyName: string;
  inspectorName: string;
  reportNo: string;
  labelColor: LabelColor | null;
  validUntil: string;
  fixDeadline: string;
  note: string;
  accompaniedById: string;
  /** Kullanıcı tarihleri elle değiştirdiyse otomatik hesap üzerine yazmaz. */
  touched: { validUntil?: boolean; fixDeadline?: boolean };
};

export const emptyInspection = (): InspectionValues => ({
  inspectedOn: todayIso(),
  bodyName: '',
  inspectorName: '',
  reportNo: '',
  labelColor: null,
  validUntil: defaultLabelValidUntil(todayIso()),
  fixDeadline: '',
  note: '',
  accompaniedById: '',
  touched: {},
});

export const needsFix = (c: LabelColor | null) => !!c && FOLLOW_UP_COLORS.includes(c);

/**
 * Denetim kaydı alanları (ofis: yeni kayıt, onay bekleyeni tamamlama, düzeltme). Geçerlilik bitişi denetim tarihi
 * + 1 yıl, sarı/kırmızıda kusur giderme son tarihi denetim + ayardaki gün olarak kendiliğinden dolar; değiştirilebilir.
 */
export function InspectionFields({
  value,
  onChange,
  errors = {},
  district,
}: {
  value: InspectionValues;
  onChange: (v: InspectionValues) => void;
  errors?: Record<string, string>;
  /** Binanın ilçesi: verilirse kuruluş alanı boşken ilçeye bağlı kuruluş kendiliğinden seçilir. */
  district?: string | null;
}) {
  const t = useTranslations('inspections.form');
  const ti = useTranslations('inspections');
  const settings = useInspectionSettings();
  const staff = useQuery({ queryKey: ['staff-options'], queryFn: () => api<StaffRef[]>('/elevators/staff-options'), staleTime: 60_000 });
  /** Kusur giderme süresi renge göre (sarı 120, kırmızı 60; ayardan). */
  const daysFor = (c: LabelColor | null) => fixDaysFor(c, settings.data ?? DEFAULT_INSPECTION_SETTINGS) ?? 0;
  const fixDays = daysFor(value.labelColor);

  const recompute = (next: InspectionValues): InspectionValues => {
    const valid = /^\d{4}-\d{2}-\d{2}$/.test(next.inspectedOn);
    return {
      ...next,
      validUntil: next.labelColor === 'NONE' ? '' : !next.touched.validUntil && valid ? defaultLabelValidUntil(next.inspectedOn) : next.validUntil,
      fixDeadline: !needsFix(next.labelColor) ? '' : !next.touched.fixDeadline && valid ? addDays(next.inspectedOn, daysFor(next.labelColor)) : next.fixDeadline,
    };
  };
  const set = (patch: Partial<InspectionValues>) => onChange(recompute({ ...value, ...patch }));

  return (
    <div className="flex flex-col gap-5">
      <div>
        <p className="mb-2 text-sm font-medium">{ti('form.color')}</p>
        <ColorPicker label={ti('form.color')} options={LABEL_COLORS} value={value.labelColor} onChange={(c) => set({ labelColor: c })} big />
        {errors.labelColor && (
          <p className="mt-1.5 text-[0.8125rem] text-danger" role="alert">
            {t('colorRequired')}
          </p>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={t('inspectedOn')} error={errors.inspectedOn}>
          {(id, d) => <Input id={id} aria-describedby={d} type="date" max={todayIso()} value={value.inspectedOn} onChange={(e) => set({ inspectedOn: e.target.value })} />}
        </Field>
        <Field label={t('validUntil')} hint={t('validUntilHint')} error={errors.validUntil}>
          {(id, d) => (
            <Input
              id={id}
              aria-describedby={d}
              type="date"
              disabled={value.labelColor === 'NONE'}
              value={value.validUntil}
              onChange={(e) => set({ validUntil: e.target.value, touched: { ...value.touched, validUntil: true } })}
            />
          )}
        </Field>
        {needsFix(value.labelColor) && (
          <Field label={t('fixDeadline')} hint={t('fixDeadlineHint', { days: fixDays })} error={errors.fixDeadline}>
            {(id, d) => (
              <Input
                id={id}
                aria-describedby={d}
                type="date"
                value={value.fixDeadline}
                onChange={(e) => set({ fixDeadline: e.target.value, touched: { ...value.touched, fixDeadline: true } })}
              />
            )}
          </Field>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={t('body')} hint={t('bodyHint')} error={errors.bodyName}>
          {(id, d) => <BodySelect id={id} describedBy={d} value={value.bodyName} district={district} onChange={(v) => set({ bodyName: v })} />}
        </Field>
        <Field label={t('inspector')} error={errors.inspectorName}>
          {(id, d) => <Input id={id} aria-describedby={d} value={value.inspectorName} maxLength={120} onChange={(e) => set({ inspectorName: e.target.value })} />}
        </Field>
        <Field label={t('reportNo')} error={errors.reportNo}>
          {(id, d) => <Input id={id} aria-describedby={d} value={value.reportNo} maxLength={80} onChange={(e) => set({ reportNo: e.target.value })} />}
        </Field>
      </div>
      <Field label={t('accompanied')} hint={t('accompaniedHint')}>
        {(id, d) => (
          <Select id={id} aria-describedby={d} value={value.accompaniedById} onChange={(e) => set({ accompaniedById: e.target.value })} className="sm:max-w-80">
            <option value="">{t('nobody')}</option>
            {staff.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {fullName(s)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label={t('note')} hint={t('noteHint')} error={errors.note}>
        {(id, d) => <Textarea id={id} aria-describedby={d} rows={3} maxLength={2000} value={value.note} onChange={(e) => set({ note: e.target.value })} />}
      </Field>
    </div>
  );
}

/** Rapor/etiket dosyaları (fotoğraf veya PDF, en fazla `max`); büyük fotoğraflar telefonda/tarayıcıda küçültülür. */
export function FilePicker({ files, onChange, max }: { files: File[]; onChange: (f: File[]) => void; max: number }) {
  const t = useTranslations('inspections.form');
  const input = useRef<HTMLInputElement>(null);
  const add = async (list: FileList | null) => {
    if (!list) return;
    const next: File[] = [];
    for (const f of [...list].slice(0, max - files.length)) {
      if (f.type === 'application/pdf') next.push(f);
      else if (f.type.startsWith('image/')) {
        try {
          const url = await compressImage(f);
          next.push(new File([await (await fetch(url)).blob()], f.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }));
        } catch {
          toast.error(t('fileError'));
        }
      } else toast.error(t('fileType'));
    }
    onChange([...files, ...next]);
    if (input.current) input.current.value = '';
  };
  return (
    <div className="flex flex-col gap-2">
      {files.length > 0 && (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-2 px-3 py-2 text-sm">
              <FileText className="size-4 shrink-0 text-muted" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              <Button variant="ghost" className="size-10 px-0" aria-label={t('removeFile', { name: f.name })} onClick={() => onChange(files.filter((_, j) => j !== i))}>
                <X className="size-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <input ref={input} type="file" accept="image/*,application/pdf" multiple className="hidden" aria-hidden tabIndex={-1} onChange={(e) => void add(e.target.files)} />
      <Button variant="secondary" className="self-start" disabled={files.length >= max} onClick={() => input.current?.click()}>
        <Paperclip className="size-4" aria-hidden />
        {t('addFiles', { count: files.length, max })}
      </Button>
    </div>
  );
}
