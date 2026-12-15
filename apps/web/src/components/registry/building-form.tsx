'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { createBuildingSchema } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { useId } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Field, Input, Textarea } from '@/components/ui/field';
import { api } from '@/lib/api';
import { useApplyServerError } from '@/lib/errors';
import { formatPhone } from '@/lib/format';
import type { Building } from '@/lib/types';
import { LocationPicker } from './location-picker';

export type BuildingFormValues = z.input<typeof createBuildingSchema>;
export type BuildingFormOutput = z.output<typeof createBuildingSchema>;

export const emptyBuilding = (customerId: string, city = 'Bursa'): BuildingFormValues => ({
  customerId,
  name: '',
  region: '',
  city,
  district: '',
  address: '',
  latitude: null,
  longitude: null,
  managerName: '',
  managerPhone: '',
  notes: '',
});

export function buildingToForm(b: Building): BuildingFormValues {
  return {
    customerId: b.customerId,
    name: b.name,
    region: b.region ?? '',
    city: b.city ?? '',
    district: b.district ?? '',
    address: b.address ?? '',
    latitude: b.latitude,
    longitude: b.longitude,
    managerName: b.managerName ?? '',
    managerPhone: b.managerPhone ? formatPhone(b.managerPhone) : '',
    notes: b.notes ?? '',
  };
}

export function BuildingForm({
  isNew,
  defaultValues,
  onSubmit,
  submitLabel,
  disabled,
}: {
  /** Yeni kayıt: ön dolu alanlar değiştirilmeden de kaydedilebilir. */
  isNew?: boolean;
  defaultValues: BuildingFormValues;
  onSubmit: (v: BuildingFormOutput) => Promise<void>;
  submitLabel: string;
  disabled?: boolean;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const listId = useId();
  const form = useForm<BuildingFormValues, unknown, BuildingFormOutput>({ resolver: zodResolver(createBuildingSchema), defaultValues });
  const apply = useApplyServerError(form.setError);
  const e = form.formState.errors;
  const regions = useQuery({ queryKey: ['regions'], queryFn: () => api<{ region: string; count: number }[]>('/buildings/regions'), staleTime: 60_000 });
  const [latitude, longitude, address, district, city] = form.watch(['latitude', 'longitude', 'address', 'district', 'city']);

  const submit = form.handleSubmit(async (v) => {
    try {
      await onSubmit(v);
      form.reset(form.getValues());
    } catch (err) {
      apply(err);
    }
  });

  const text = (k: 'name' | 'region' | 'city' | 'district' | 'managerName' | 'managerPhone', label: string, opts: { hint?: string; type?: string; list?: string; className?: string } = {}) => (
    <Field label={label} error={e[k]?.message} hint={opts.hint} className={opts.className}>
      {(id, d) => <Input id={id} aria-describedby={d} aria-invalid={!!e[k]} type={opts.type ?? 'text'} list={opts.list} autoComplete="off" {...form.register(k)} />}
    </Field>
  );

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-6">
      <fieldset disabled={disabled} className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          {text('name', t('buildings.form.name'))}
          {text('region', t('buildings.form.region'), { hint: t('buildings.form.regionHint'), list: listId })}
          <datalist id={listId}>
            {regions.data?.map((r) => <option key={r.region} value={r.region} />)}
          </datalist>
        </div>
        <Field label={t('buildings.form.address')} error={e.address?.message}>
          {(id, d) => <Textarea id={id} aria-describedby={d} rows={2} {...form.register('address')} />}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          {text('district', t('buildings.form.district'))}
          {text('city', t('buildings.form.city'))}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {text('managerName', t('buildings.form.managerName'))}
          {text('managerPhone', t('buildings.form.managerPhone'), { type: 'tel' })}
        </div>
      </fieldset>

      <fieldset className="border-t border-line pt-5">
        <legend className="float-start mb-3 w-full text-sm font-semibold">{t('buildings.form.location')}</legend>
        <div className="clear-both">
          <LocationPicker
            locale={locale}
            disabled={disabled}
            addressHint={[address, district, city].filter(Boolean).join(' ')}
            value={{ latitude: (latitude as number | null) ?? null, longitude: (longitude as number | null) ?? null }}
            onChange={(v) => {
              form.setValue('latitude', v.latitude, { shouldDirty: true });
              form.setValue('longitude', v.longitude, { shouldDirty: true });
            }}
          />
        </div>
        {(e.latitude || e.longitude) && (
          <p className="mt-2 text-[13px] text-danger" role="alert">
            {t('errors.invalid_coordinate')}
          </p>
        )}
      </fieldset>

      <fieldset disabled={disabled} className="border-t border-line pt-5">
        <Field label={t('common.notes')} error={e.notes?.message}>
          {(id, d) => <Textarea id={id} aria-describedby={d} rows={3} {...form.register('notes')} />}
        </Field>
      </fieldset>

      {!disabled && (
        <div className="flex justify-end">
          <Button type="submit" loading={form.formState.isSubmitting} disabled={!isNew && !form.formState.isDirty}>
            {submitLabel}
          </Button>
        </div>
      )}
    </form>
  );
}
