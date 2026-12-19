'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { createBuildingSchema } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { Building2, Check, MapPin, StickyNote, UserRound } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useId, useRef } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Textarea } from '@/components/ui/field';
import { useRevealInvalid } from '@/components/ui/accordion';
import { FormActions, FormSection } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useApplyServerError } from '@/lib/errors';
import { formatPhone } from '@/lib/format';
import type { Building, Customer } from '@/lib/types';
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
  managerEmail: '',
  notes: '',
  residentsSeeBalance: true,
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
    managerEmail: b.managerEmail ?? '',
    notes: b.notes ?? '',
    residentsSeeBalance: b.residentsSeeBalance ?? true,
  };
}

/**
 * Ar-Ge tur 7: yeni bina caridan ön dolar: il/ilçe ve yönetici (carinin yetkilisi: ad, telefon). Yalnız boş alanlar
 * doldurulur, dolu alanın üstüne yazılmaz; kullanıcı formda hepsini değiştirebilir. Tek binalı (ilk bina) caride ad ve adres
 * de gelir; addaki "Yönetimi" eki atılır ("Yeşilvadi Sitesi Yönetimi" -> "Yeşilvadi Sitesi").
 */
export function buildingDefaultsFromCustomer(base: BuildingFormValues, c: Pick<Customer, 'name' | 'city' | 'district' | 'address' | 'contactName' | 'phone' | 'buildingCount'>): BuildingFormValues {
  const fill = (current: string | null | undefined, next: string | null | undefined) => (current && current.trim() ? current : (next ?? '').trim());
  const first = !c.buildingCount;
  return {
    ...base,
    name: fill(base.name, first ? c.name.replace(/\s+y[öo]netimi$/i, '') : ''),
    address: fill(base.address, first ? c.address : ''),
    city: fill(base.city, c.city),
    district: fill(base.district, c.district),
    managerName: fill(base.managerName, c.contactName),
    managerPhone: fill(base.managerPhone, c.phone ? formatPhone(c.phone) : ''),
  };
}

export function BuildingForm({
  isNew,
  defaultValues,
  onSubmit,
  submitLabel,
  disabled,
  cancelHref,
}: {
  /** Yeni kayıt: ön dolu alanlar değiştirilmeden de kaydedilebilir. */
  isNew?: boolean;
  defaultValues: BuildingFormValues;
  onSubmit: (v: BuildingFormOutput) => Promise<void>;
  submitLabel: string;
  disabled?: boolean;
  /** Verilirse kaydet çubuğunda Vazgeç bağlantısı gösterilir. */
  cancelHref?: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const listId = useId();
  const form = useForm<BuildingFormValues, unknown, BuildingFormOutput>({ resolver: zodResolver(createBuildingSchema), defaultValues });
  const apply = useApplyServerError(form.setError);
  const e = form.formState.errors;
  const regions = useQuery({ queryKey: ['regions'], queryFn: () => api<{ region: string; count: number }[]>('/buildings/regions'), staleTime: 60_000 });
  const [latitude, longitude, address, district, city] = form.watch(['latitude', 'longitude', 'address', 'district', 'city']);

  // Telefonda bölümler katlanır: hatalı alan kapalı bölümdeyse Kaydet o bölümü açar.
  const formRef = useRef<HTMLFormElement>(null);
  const reveal = useRevealInvalid(formRef);
  const submit = form.handleSubmit(async (v) => {
    try {
      await onSubmit(v);
      form.reset(form.getValues());
    } catch (err) {
      apply(err);
    }
  }, reveal);

  const text = (k: 'name' | 'region' | 'city' | 'district' | 'managerName' | 'managerPhone' | 'managerEmail', label: string, opts: { hint?: string; type?: string; list?: string; className?: string; ltr?: boolean } = {}) => (
    <Field label={label} error={e[k]?.message} hint={opts.hint} className={opts.className}>
      {(id, d) => <Input id={id} aria-describedby={d} aria-invalid={!!e[k]} type={opts.type ?? 'text'} list={opts.list} autoComplete="off" dir={opts.ltr ? 'ltr' : undefined} className={opts.ltr ? 'text-start rtl:text-end' : undefined} {...form.register(k)} />}
    </Field>
  );

  return (
    <form ref={formRef} onSubmit={submit} noValidate>
      <fieldset disabled={disabled}>
        <FormSection icon={<Building2 />} id="bu-identity" title={t('buildings.form.sectionIdentity')} description={t('buildings.form.sectionIdentityHint')}>
          <div className="flex flex-col gap-4">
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
          </div>
        </FormSection>

        <FormSection icon={<UserRound />} id="bu-manager" title={t('buildings.form.sectionManager')} description={t('buildings.form.sectionManagerHint')}>
          <div className="grid gap-4 sm:grid-cols-2">
            {text('managerName', t('buildings.form.managerName'))}
            {text('managerPhone', t('buildings.form.managerPhone'), { type: 'tel' })}
            {text('managerEmail', t('buildings.form.managerEmail'), { type: 'email', ltr: true, hint: t('buildings.form.managerEmailHint'), className: 'sm:col-span-2' })}
            <div className="sm:col-span-2">
              <Checkbox label={t('buildings.form.residentsSeeBalance')} {...form.register('residentsSeeBalance')} />
              <p className="mt-1 text-[13px] text-muted">{t('buildings.form.residentsSeeBalanceHint')}</p>
            </div>
          </div>
        </FormSection>
      </fieldset>

      <FormSection icon={<MapPin />} id="bu-location" title={t('buildings.form.location')} description={t('buildings.form.sectionLocationHint')}>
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
        {(e.latitude || e.longitude) && (
          <p className="mt-2 text-[13px] text-danger" role="alert">
            {t('errors.invalid_coordinate')}
          </p>
        )}
      </FormSection>

      <fieldset disabled={disabled}>
        <FormSection icon={<StickyNote />} id="bu-notes" title={t('common.extraInfo')}>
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
