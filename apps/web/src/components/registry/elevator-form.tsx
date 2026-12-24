'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { createElevatorSchema, DRIVE_TYPES, ELEVATOR_TYPES, LABEL_COLORS, WARRANTY_STATUSES } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { BadgeCheck, Building2, Check, Cog, Search, StickyNote, UsersRound } from 'lucide-react';
import { ElevatorIcon } from '@/components/icons';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useDeferredValue, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/field';
import { useRevealInvalid, useStepValidation } from '@/components/ui/accordion';
import { FormActions, FormSection } from '@/components/ui/misc';
import { useUnsavedGuard } from '@/lib/unsaved';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useApplyServerError } from '@/lib/errors';
import type { Building, Elevator, Page } from '@/lib/types';
import { TechnicianSelect } from '@/components/faults/assign-picker';
import { DuplicateHint } from './duplicate-hint';

export type ElevatorFormValues = z.input<typeof createElevatorSchema>;
export type ElevatorFormOutput = z.output<typeof createElevatorSchema>;

export const emptyElevator = (buildingId: string): ElevatorFormValues => ({
  buildingId,
  name: '',
  type: 'PASSENGER',
  driveType: null,
  identityNo: '',
  brand: '',
  installYear: '',
  capacityKg: '',
  stopCount: '',
  installerCompany: '',
  labelColor: 'NONE',
  labelDate: '',
  labelValidUntil: '',
  detectionReportDone: false,
  warrantyStatus: 'UNKNOWN',
  warrantyUntil: '',
  handoverDate: '',
  maintenanceTechnicianId: null,
  maintenanceDay: null,
  faultTechnicianId: null,
  notes: '',
});

export function elevatorToForm(e: Elevator): ElevatorFormValues {
  return {
    buildingId: e.buildingId,
    name: e.name,
    type: e.type as ElevatorFormValues['type'],
    driveType: e.driveType,
    identityNo: e.identityNo ?? '',
    brand: e.brand ?? '',
    installYear: e.installYear ?? '',
    capacityKg: e.capacityKg ?? '',
    stopCount: e.stopCount ?? '',
    installerCompany: e.installerCompany ?? '',
    labelColor: e.labelColor,
    labelDate: e.labelDate ?? '',
    labelValidUntil: e.labelValidUntil ?? '',
    detectionReportDone: e.detectionReportDone,
    warrantyStatus: e.warrantyStatus,
    warrantyUntil: e.warrantyUntil ?? '',
    handoverDate: e.handoverDate ?? '',
    maintenanceTechnicianId: e.maintenanceTechnicianId,
    maintenanceDay: e.maintenanceDay ?? null,
    faultTechnicianId: e.faultTechnicianId,
    notes: e.notes ?? '',
  };
}

/** Bina seçimi: bina veya cari adıyla arar. */
function BuildingPicker({ value, onChange, error }: { value: string; onChange: (b: Building) => void; error?: string }) {
  const t = useTranslations();
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Building | null>(null);
  const query = useDeferredValue(q.trim());
  const list = useQuery({
    queryKey: ['building-pick', query],
    queryFn: () => api<Page<Building>>(`/buildings?limit=8${query ? `&q=${encodeURIComponent(query)}` : ''}`),
    enabled: !value || !!query,
  });
  return (
    <Field label={t('elevators.form.building')} error={error}>
      {(id, d) => (
        <div className="flex flex-col gap-2">
          {picked && value ? (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-brand/40 bg-brand-soft/50 px-3 py-2 text-sm">
              <span className="flex items-center gap-2">
                <Building2 className="size-4 text-brand" aria-hidden />
                <span>
                  <span className="font-medium">{picked.name}</span> <span className="text-muted">· {picked.customer.name}</span>
                </span>
              </span>
              <Button size="sm" variant="ghost" onClick={() => setPicked(null)}>
                {t('common.edit')}
              </Button>
            </div>
          ) : (
            <>
              <div className="relative">
                <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
                <Input id={id} aria-describedby={d} aria-invalid={!!error} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('elevators.form.buildingSearch')} className="ps-9" type="search" autoComplete="off" />
              </div>
              {list.isSuccess && list.data.items.length === 0 && (
                <p className="rounded-lg border border-dashed border-line px-3 py-3 text-sm text-muted" role="status">
                  {t('elevators.form.noBuilding')}{' '}
                  <Link href="/customers" className="text-brand underline-offset-2 hover:underline">
                    {t('elevators.form.goCustomers')}
                  </Link>
                </p>
              )}
              <ul className={cn('max-h-60 divide-y divide-line overflow-y-auto rounded-lg border border-line', !list.data?.items.length && 'hidden')}>
                {list.data?.items.map((b) => (
                  <li key={b.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setPicked(b);
                        onChange(b);
                      }}
                      className={cn('flex w-full flex-col items-start px-3 py-2 text-start text-sm hover:bg-canvas', b.id === value && 'bg-brand-soft/50')}
                    >
                      <span className="font-medium">{b.name}</span>
                      <span className="text-[13px] text-muted">
                        {b.customer.name}
                        {b.region ? ` · ${b.region}` : ''}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </Field>
  );
}

export function ElevatorForm({
  isNew,
  defaultValues,
  onSubmit,
  submitLabel,
  disabled,
  excludeId,
  pickBuilding,
  cancelHref,
}: {
  /** Yeni kayıt: ön dolu alanlar değiştirilmeden de kaydedilebilir. */
  isNew?: boolean;
  defaultValues: ElevatorFormValues;
  onSubmit: (v: ElevatorFormOutput) => Promise<void>;
  submitLabel: string;
  disabled?: boolean;
  excludeId?: string;
  /** Bina önceden belli değilse (Asansörler > Yeni) bina seçici gösterilir. */
  pickBuilding?: boolean;
  /** Verilirse kaydet çubuğunda Vazgeç bağlantısı gösterilir. */
  cancelHref?: string;
}) {
  const t = useTranslations();
  const form = useForm<ElevatorFormValues, unknown, ElevatorFormOutput>({ resolver: zodResolver(createElevatorSchema), defaultValues });
  useUnsavedGuard(form.formState.isDirty);
  const apply = useApplyServerError(form.setError);
  const e = form.formState.errors;

  const identityNo = useDeferredValue((form.watch('identityNo') ?? '').trim());
  const dups = useQuery({
    queryKey: ['elevator-dups', identityNo, excludeId],
    queryFn: () =>
      api<{ id: string; code: string; name: string; building: { name: string } }[]>(
        `/elevators/duplicates?identityNo=${encodeURIComponent(identityNo)}${excludeId ? `&excludeId=${excludeId}` : ''}`,
      ),
    enabled: !disabled && identityNo.length >= 3,
  });

  // Telefonda bölümler katlanır: hatalı alan kapalı bölümdeyse Kaydet o bölümü açar.
  const formRef = useRef<HTMLFormElement>(null);
  const reveal = useRevealInvalid(formRef);
  // Telefonda yeni kayıt adım adım (FormSteps): İleri o adımın alanlarını denetler.
  useStepValidation((names) => form.trigger(names as (keyof ElevatorFormValues)[]));
  const submit = form.handleSubmit(async (v) => {
    try {
      await onSubmit(v);
      form.reset(form.getValues());
    } catch (err) {
      apply(err);
    }
  }, reveal);

  type TextKey = 'name' | 'identityNo' | 'brand' | 'installYear' | 'capacityKg' | 'stopCount' | 'installerCompany' | 'labelDate' | 'labelValidUntil' | 'warrantyUntil' | 'handoverDate';
  const text = (k: TextKey, label: string, opts: { hint?: string; type?: string; numeric?: boolean; className?: string } = {}) => (
    <Field label={label} error={e[k]?.message} hint={opts.hint} className={opts.className}>
      {(id, d) => (
        <Input
          id={id}
          aria-describedby={d}
          aria-invalid={!!e[k]}
          type={opts.type ?? 'text'}
          inputMode={opts.numeric ? 'numeric' : undefined}
          autoComplete="off"
          {...form.register(k)}
          // 24.12.2026 denetim (ekran-masaustu-saha-17): sayı alanı yalnız rakam kabul eder (harf yazılınca silinir).
          onChange={(ev) => {
            if (opts.numeric) ev.target.value = ev.target.value.replace(/\D/g, '');
            return form.register(k).onChange(ev);
          }}
        />
      )}
    </Field>
  );
  // Saha taraması 19.12 (hata 19): seçenekler sunucudan sonra gelir; `register` ile bağlı <select> o an seçeneği olmayan
  // değeri gösteremiyor ve sayfa yenilenince atanmış teknisyen "Atanmadı" görünüyordu. Değer formdan okunur (kontrollü).
  const staffSelect = (k: 'maintenanceTechnicianId' | 'faultTechnicianId', label: string, hint: string) => {
    const value = form.watch(k) ?? '';
    return (
      <Field label={label} hint={hint} error={e[k]?.message}>
        {(id, d) => (
          <TechnicianSelect
            id={id}
            describedBy={d}
            value={value}
            onChange={(v) => form.setValue(k, v || null, { shouldDirty: true })}
            emptyLabel={t('elevators.form.unassigned')}
            unknownLabel={t('elevators.form.staffNotListed')}
            title={label}
          />
        )}
      </Field>
    );
  };

  return (
    <form ref={formRef} onSubmit={submit} noValidate>
      <fieldset disabled={disabled}>
        <FormSection icon={<ElevatorIcon />} id="el-identity" title={t('elevators.form.sectionIdentity')} description={t('elevators.form.sectionIdentityHint')}>
        <div className="flex flex-col gap-4">
        {/* Adımlı formda İleri bina seçimini de denetlesin (alan adı DOM'da olmalı). */}
        {pickBuilding && <input type="hidden" {...form.register('buildingId')} />}
        {pickBuilding && (
          <BuildingPicker
            value={form.watch('buildingId')}
            error={e.buildingId ? 'errors.required' : undefined}
            onChange={(b) => form.setValue('buildingId', b.id, { shouldDirty: true, shouldValidate: form.formState.isSubmitted })}
          />
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          {text('name', t('elevators.form.name'), { hint: t('elevators.form.nameHint') })}
          <Field label={t('elevators.type._label')}>
            {(id) => (
              <Select id={id} {...form.register('type')}>
                {ELEVATOR_TYPES.map((v) => (
                  <option key={v} value={v}>
                    {t(`elevators.type.${v}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {text('identityNo', t('elevators.form.identityNo'), { hint: t('elevators.form.identityNoHint') })}
        </div>
        <DuplicateHint
          title={t('elevators.duplicateIdentity')}
          items={(dups.data ?? []).map((d) => ({ id: d.id, href: `/elevators/${d.id}`, label: `${d.code} · ${d.building.name} – ${d.name}` }))}
        />
        </div>
        </FormSection>
      </fieldset>

      <fieldset disabled={disabled}>
        <FormSection icon={<Cog />} id="el-technical" title={t('elevators.form.technical')} description={t('elevators.form.technicalHint')}>
        <div className="grid gap-4 sm:grid-cols-3">
          {text('brand', t('elevators.form.brand'))}
          {text('installYear', t('elevators.form.installYear'), { numeric: true })}
          {text('installerCompany', t('elevators.form.installerCompany'))}
          <Field label={t('elevators.form.driveType')} hint={t('elevators.form.driveTypeHint')}>
            {(id, d) => (
              <Select id={id} aria-describedby={d} {...form.register('driveType', { setValueAs: (v: string) => v || null })}>
                <option value="">{t('elevators.form.driveTypeUnknown')}</option>
                {DRIVE_TYPES.map((v) => (
                  <option key={v} value={v}>
                    {t(`workOrders.driveType.${v}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {text('capacityKg', t('elevators.form.capacityKg'), { numeric: true })}
          {text('stopCount', t('elevators.form.stopCount'), { numeric: true })}
        </div>
        </FormSection>
      </fieldset>

      <fieldset disabled={disabled}>
        <FormSection icon={<BadgeCheck />} id="el-inspection" title={t('elevators.form.inspection')} description={t('elevators.form.inspectionHint')}>
        <div className="grid gap-4 sm:grid-cols-3">
          {isNew ? (
            <>
              <Field label={t('elevators.label._label')} hint={t('elevators.form.labelBaselineHint')}>
                {(id, d) => (
                  <Select id={id} aria-describedby={d} {...form.register('labelColor')}>
                    {LABEL_COLORS.map((v) => (
                      <option key={v} value={v}>
                        {t(`elevators.label.${v}`)}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              {text('labelDate', t('elevators.form.labelDate'), { type: 'date' })}
              {text('labelValidUntil', t('elevators.form.labelValidUntil'), { type: 'date' })}
            </>
          ) : (
            <p className="text-[13px] text-muted sm:col-span-3">{t('elevators.form.labelFromInspections')}</p>
          )}
          <Field label={t('elevators.warranty._label')}>
            {(id) => (
              <Select id={id} {...form.register('warrantyStatus')}>
                {WARRANTY_STATUSES.map((v) => (
                  <option key={v} value={v}>
                    {t(`elevators.warranty.${v}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {/* Ar-Ge tur 11: montaj teslim tarihi; garanti bitişi boşsa sunucu teslim + ayardaki ay olarak doldurur */}
          {text('handoverDate', t('elevators.form.handoverDate'), { type: 'date', hint: t('elevators.form.handoverDateHint') })}
          {text('warrantyUntil', t('elevators.form.warrantyUntil'), { type: 'date' })}
          <div className="flex items-end pb-2.5">
            <Checkbox label={t('elevators.form.detectionReportDone')} {...form.register('detectionReportDone')} />
          </div>
        </div>
        </FormSection>
      </fieldset>

      <fieldset disabled={disabled}>
        <FormSection icon={<UsersRound />} id="el-assignment" title={t('elevators.form.assignment')} description={t('elevators.form.assignmentHint')}>
        <div className="grid gap-4 sm:grid-cols-2">
          {staffSelect('maintenanceTechnicianId', t('elevators.form.maintenanceTechnician'), t('elevators.form.maintenanceTechnicianHint'))}
          {staffSelect('faultTechnicianId', t('elevators.form.faultTechnician'), t('elevators.form.faultTechnicianHint'))}
          <Field label={t('elevators.form.maintenanceDay')} hint={t('elevators.form.maintenanceDayHint')} error={e.maintenanceDay?.message}>
            {(id, d) => (
              <Select id={id} aria-describedby={d} {...form.register('maintenanceDay', { setValueAs: (v: string | number | null) => (v === '' || v === null ? null : Number(v)) })}>
                <option value="">{t('elevators.form.maintenanceDayNone')}</option>
                {Array.from({ length: 28 }, (_, i) => (
                  <option key={i + 1} value={i + 1}>
                    {t('elevators.form.maintenanceDayOption', { day: i + 1 })}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        </FormSection>
      </fieldset>

      <fieldset disabled={disabled}>
        <FormSection icon={<StickyNote />} id="el-notes" title={t('common.extraInfo')}>
          <Field label={t('common.notes')} error={e.notes?.message}>
            {(id, d) => <Textarea id={id} aria-describedby={d} rows={3} {...form.register('notes')} />}
          </Field>
        </FormSection>
      </fieldset>

      {!disabled && (
        <FormActions>
          {cancelHref && (
            <Link href={cancelHref} className="inline-flex h-10 items-center rounded-lg px-4 text-sm font-medium text-muted hover:bg-canvas hover:text-ink">
              {t('common.cancel')}
            </Link>
          )}
          <Button type="submit" loading={form.formState.isSubmitting} disabled={!isNew && !form.formState.isDirty}>
            <Check className="size-4" aria-hidden />
            {submitLabel}
          </Button>
        </FormActions>
      )}
    </form>
  );
}
