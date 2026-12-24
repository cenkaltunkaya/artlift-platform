'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { createBuildingSchema } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { Building2, Check, MapPin, StickyNote, UserRound } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useId, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Textarea } from '@/components/ui/field';
import { ContactPicker } from '@/components/contacts/contact-picker';
import { useUnsavedGuard } from '@/lib/unsaved';
import type { ContactRef } from '@/lib/contacts';
import { useRevealInvalid, useStepValidation } from '@/components/ui/accordion';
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
  managerContactId: null,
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
    managerContactId: b.managerContactId ?? null,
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
export function buildingDefaultsFromCustomer(base: BuildingFormValues, c: Pick<Customer, 'name' | 'city' | 'district' | 'address' | 'contactName' | 'contactId' | 'phone' | 'buildingCount'>): BuildingFormValues {
  const fill = (current: string | null | undefined, next: string | null | undefined) => (current && current.trim() ? current : (next ?? '').trim());
  const first = !c.buildingCount;
  // Kişi rehberi: yönetici caride seçili kişiden gelirse aynı kişiye bağlanır.
  const managerFromCustomer = !base.managerName?.trim() && !!c.contactName;
  return {
    ...base,
    managerContactId: managerFromCustomer ? (c.contactId ?? null) : (base.managerContactId ?? null),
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
  useUnsavedGuard(form.formState.isDirty);
  const apply = useApplyServerError(form.setError);
  const e = form.formState.errors;
  const regions = useQuery({ queryKey: ['regions'], queryFn: () => api<{ region: string; count: number }[]>('/buildings/regions'), staleTime: 60_000 });
  const [latitude, longitude, address, district, city] = form.watch(['latitude', 'longitude', 'address', 'district', 'city']);
  const managerName = form.watch('managerName') ?? '';
  // Kişi rehberi: seçili yönetici kartı (ad, telefon, e-posta formdan).
  const [linked, setLinked] = useState<ContactRef | null>(() =>
    defaultValues.managerContactId ? { id: defaultValues.managerContactId, name: defaultValues.managerName ?? '', phone: defaultValues.managerPhone || null, email: defaultValues.managerEmail || null } : null,
  );

  // Telefonda bölümler katlanır: hatalı alan kapalı bölümdeyse Kaydet o bölümü açar.
  const formRef = useRef<HTMLFormElement>(null);
  const reveal = useRevealInvalid(formRef);
  // Telefonda yeni kayıt adım adım (FormSteps): İleri o adımın alanlarını denetler.
  useStepValidation((names) => form.trigger(names as (keyof BuildingFormValues)[]));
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
            <Field label={t('buildings.form.managerName')} error={e.managerName?.message ?? e.managerContactId?.message}>
              {(id, d) => (
                <ContactPicker
                  id={id}
                  describedBy={d}
                  invalid={!!e.managerName}
                  disabled={disabled}
                  name={managerName}
                  linked={linked}
                  onType={(v) => form.setValue('managerName', v, { shouldDirty: true })}
                  onPick={(c) => {
                    setLinked(c);
                    form.setValue('managerContactId', c.id, { shouldDirty: true });
                    form.setValue('managerName', c.name, { shouldDirty: true });
                    // Yöneticinin telefonu ve e-postası kişiden gelir.
                    if (c.phone) form.setValue('managerPhone', formatPhone(c.phone), { shouldDirty: true });
                    if (c.email) form.setValue('managerEmail', c.email, { shouldDirty: true });
                  }}
                  onClear={() => {
                    setLinked(null);
                    form.setValue('managerContactId', null, { shouldDirty: true });
                    form.setValue('managerName', '', { shouldDirty: true });
                  }}
                />
              )}
            </Field>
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
