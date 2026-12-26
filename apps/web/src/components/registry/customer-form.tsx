'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { createCustomerSchema, CUSTOMER_CONTACT_ROLES, CUSTOMER_TYPES, WITHHOLDING_TENTHS } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { BellRing, Briefcase, Building2, Check, Network, Phone, Receipt, UserRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useDeferredValue, useRef, useState, type ReactNode } from 'react';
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
import { formatPhone } from '@/lib/format';
import type { Customer, Page } from '@/lib/types';
import { DuplicateHint } from './duplicate-hint';
import { ContactPicker } from '@/components/contacts/contact-picker';
import type { ContactRef } from '@/lib/contacts';

export type CustomerFormValues = z.input<typeof createCustomerSchema>;
export type CustomerFormOutput = z.output<typeof createCustomerSchema>;

export const emptyCustomer: CustomerFormValues = {
  type: 'CORPORATE',
  name: '',
  code: '',
  contactName: '',
  contactId: null,
  contactRole: 'CUSTOMER_CONTACT',
  phone: '',
  email: '',
  city: 'Bursa',
  district: '',
  address: '',
  taxNumber: '',
  taxOffice: '',
  smsEnabled: true,
  emailEnabled: true,
  addVat: true,
  eInvoice: false,
  defaultWithholdingTenths: 0,
  paymentTermDays: 0,
  notes: '',
  isManagementCompany: false,
  parentCustomerId: null,
};

export function customerToForm(c: Customer): CustomerFormValues {
  return {
    type: c.type,
    name: c.name,
    code: c.code ?? '',
    contactName: c.contactName ?? '',
    contactId: c.contactId ?? null,
    contactRole: c.contactRole ?? 'CUSTOMER_CONTACT',
    phone: c.phone ? formatPhone(c.phone) : '',
    email: c.email ?? '',
    city: c.city ?? '',
    district: c.district ?? '',
    address: c.address ?? '',
    taxNumber: c.taxNumber ?? '',
    taxOffice: c.taxOffice ?? '',
    smsEnabled: c.smsEnabled,
    emailEnabled: c.emailEnabled,
    addVat: c.addVat,
    eInvoice: c.eInvoice,
    defaultWithholdingTenths: c.defaultWithholdingTenths ?? 0,
    paymentTermDays: c.paymentTermDays ?? 0,
    notes: c.notes ?? '',
    isManagementCompany: c.isManagementCompany ?? false,
    parentCustomerId: c.parentCustomerId ?? null,
  };
}

type Dup = { id: string; name: string; code: string | null };

/**
 * Yeni caride tür kartları (26.12.2026): "Apartman / Site" ve "Şirket / Şahıs" yalnız ekran seçimidir (asansör sayacının
 * varsayılanını belirler); "Yönetim şirketi" kayda `isManagementCompany` olarak yazılır.
 */
export const CUSTOMER_KINDS = ['BUILDING', 'COMPANY', 'MANAGEMENT'] as const;
export type CustomerKind = (typeof CUSTOMER_KINDS)[number];
const KIND_ICON = { BUILDING: Building2, COMPANY: Briefcase, MANAGEMENT: Network } as const;

export function CustomerForm({
  isNew,
  defaultValues,
  onSubmit,
  submitLabel,
  disabled,
  excludeId,
  cancelHref,
  linkedContact,
  identityExtra,
  kind,
  onKindChange,
  lockedParent,
}: {
  /** Yeni caride tür kartları: seçili tür ve değişimi (verilmezse kartlar çizilmez; düzenlemede işaret kutusu vardır). */
  kind?: CustomerKind;
  onKindChange?: (k: CustomerKind) => void;
  /** Yönetim şirketinin sayfasından "Bina ekle" ile gelindiyse bağ sabittir. */
  lockedParent?: { id: string; name: string } | null;
  /** Kimlik bölümünün sonuna eklenen alan (yeni caride "Kaç asansör var?"). */
  identityExtra?: ReactNode;
  /** Kişi rehberi: carinin rehberdeki yetkilisi (düzenlemede) */
  linkedContact?: ContactRef | null;
  /** Yeni kayıt: ön dolu alanlar değiştirilmeden de kaydedilebilir. */
  isNew?: boolean;
  defaultValues: CustomerFormValues;
  onSubmit: (v: CustomerFormOutput) => Promise<void>;
  submitLabel: string;
  disabled?: boolean;
  excludeId?: string;
  /** Verilirse kaydet çubuğunda Vazgeç bağlantısı gösterilir. */
  cancelHref?: string;
}) {
  const t = useTranslations();
  const form = useForm<CustomerFormValues, unknown, CustomerFormOutput>({ resolver: zodResolver(createCustomerSchema), defaultValues });
  useUnsavedGuard(form.formState.isDirty);
  const apply = useApplyServerError(form.setError);
  const [linked, setLinked] = useState<ContactRef | null>(linkedContact ?? null);
  const contactName = form.watch('contactName') ?? '';
  const e = form.formState.errors;
  const type = form.watch('type');
  const individual = type === 'INDIVIDUAL';
  const isCompany = form.watch('isManagementCompany') ?? false;
  const parentId = form.watch('parentCustomerId');
  // Yönetim şirketleri (az sayıda): cari bir şirkete bağlanabilsin diye.
  const companies = useQuery({
    queryKey: ['customers', 'management'],
    queryFn: () => api<Page<Pick<Customer, 'id' | 'name'>>>('/customers?management=true&limit=200'),
    enabled: !disabled && !lockedParent,
    staleTime: 60_000,
  });

  // Mükerrer uyarısı: ad, vergi no, telefon veya kod benzeri kayıt var mı?
  const [name, taxNumber, phone, code] = form.watch(['name', 'taxNumber', 'phone', 'code']);
  const probe = useDeferredValue({ name: name ?? '', taxNumber: taxNumber ?? '', phone: phone ?? '', code: code ?? '' });
  const dupParams = new URLSearchParams(Object.entries(probe).filter(([, v]) => v.trim().length >= 3) as [string, string][]);
  if (excludeId) dupParams.set('excludeId', excludeId);
  const dups = useQuery({
    queryKey: ['customer-dups', dupParams.toString()],
    queryFn: () => api<Dup[]>(`/customers/duplicates?${dupParams}`),
    enabled: !disabled && [...dupParams.keys()].some((k) => k !== 'excludeId'),
    staleTime: 30_000,
  });

  // Telefonda bölümler katlanır: hatalı alan kapalı bölümdeyse Kaydet o bölümü açar.
  const formRef = useRef<HTMLFormElement>(null);
  const reveal = useRevealInvalid(formRef);
  // Telefonda yeni kayıt adım adım (FormSteps): İleri o adımın alanlarını denetler.
  useStepValidation((names) => form.trigger(names as (keyof CustomerFormValues)[]));
  const submit = form.handleSubmit(async (v) => {
    try {
      await onSubmit(v);
      form.reset(form.getValues());
    } catch (err) {
      apply(err);
    }
  }, reveal);

  const text = (k: keyof CustomerFormValues, label: string, opts: { hint?: string; type?: string; ltr?: boolean; className?: string } = {}) => (
    <Field label={label} error={e[k]?.message as string | undefined} hint={opts.hint} className={opts.className}>
      {(id, d) => (
        <Input
          id={id}
          aria-describedby={d}
          aria-invalid={!!e[k]}
          type={opts.type ?? 'text'}
          dir={opts.ltr ? 'ltr' : undefined}
          className={opts.ltr ? 'text-start' : undefined}
          autoComplete="off"
          {...form.register(k)}
        />
      )}
    </Field>
  );

  return (
    <form ref={formRef} onSubmit={submit} noValidate>
      <fieldset disabled={disabled}>
        <FormSection icon={<Building2 />} id="cu-identity" title={t('customers.form.sectionIdentity')} description={t('customers.form.sectionIdentityHint')}>
          <div className="flex flex-col gap-4">
            {kind && onKindChange && !lockedParent && (
              <div role="radiogroup" aria-label={t('customers.form.kind')} className="grid gap-2 sm:grid-cols-3">
                {CUSTOMER_KINDS.map((k) => {
                  const Icon = KIND_ICON[k];
                  return (
                    <button
                      key={k}
                      type="button"
                      role="radio"
                      aria-checked={kind === k}
                      onClick={() => {
                        onKindChange(k);
                        form.setValue('isManagementCompany', k === 'MANAGEMENT', { shouldDirty: true });
                        if (k === 'MANAGEMENT') form.setValue('parentCustomerId', null, { shouldDirty: true });
                      }}
                      className={cn(
                        'flex min-h-14 items-center gap-3 rounded-lg border px-3 py-2 text-start transition-colors',
                        kind === k ? 'border-brand bg-brand-soft ring-1 ring-brand' : 'border-line hover:border-muted/50',
                      )}
                    >
                      <Icon className={cn('size-5 shrink-0', kind === k ? 'text-brand-strong' : 'text-muted')} aria-hidden />
                      <span className="min-w-0">
                        <span className={cn('block text-sm font-medium', kind === k && 'text-brand-strong')}>{t(`customers.kind.${k}.label`)}</span>
                        <span className="block text-xs text-muted">{t(`customers.kind.${k}.hint`)}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
            {lockedParent && (
              <p className="rounded-lg bg-brand-soft px-3 py-2 text-sm text-brand-strong" data-testid="locked-parent">
                {t('customers.form.lockedParent', { name: lockedParent.name })}
              </p>
            )}
            <div className="grid gap-4 sm:grid-cols-3">
              {text('name', individual ? t('customers.form.nameIndividual') : t('customers.form.name'), { className: 'sm:col-span-2' })}
              {text('code', t('customers.form.code'), { hint: t('customers.form.codeHint') })}
            </div>
            <DuplicateHint
              title={t('common.duplicateWarning')}
              items={(dups.data ?? []).map((d) => ({ id: d.id, href: `/customers/${d.id}`, label: d.code ? `${d.name} (${d.code})` : d.name }))}
            />
            {!kind && !lockedParent && <Checkbox label={t('customers.form.isManagementCompany')} {...form.register('isManagementCompany')} />}
            {!isCompany && !lockedParent && (companies.data?.items.length || parentId) ? (
              <Field label={t('customers.form.parent')} hint={t('customers.form.parentHint')} error={e.parentCustomerId?.message}>
                {(id, d) => (
                  <Select id={id} aria-describedby={d} value={parentId ?? ''} onChange={(ev) => form.setValue('parentCustomerId', ev.target.value || null, { shouldDirty: true })}>
                    <option value="">{t('customers.form.parentNone')}</option>
                    {(companies.data?.items ?? []).filter((c) => c.id !== excludeId).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            ) : null}
            {identityExtra}
          </div>
        </FormSection>

        <FormSection icon={<Phone />} id="cu-contact" title={t('customers.form.sectionContact')} description={t('customers.form.sectionContactHint')}>
          <div className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label={t('customers.form.contactName')} error={e.contactName?.message ?? e.contactId?.message} className="sm:col-span-2">
                {(id, d) => (
                  <ContactPicker
                    id={id}
                    describedBy={d}
                    invalid={!!e.contactName}
                    disabled={disabled}
                    name={contactName}
                    linked={linked}
                    onType={(v) => form.setValue('contactName', v, { shouldDirty: true })}
                    onPick={(c) => {
                      setLinked(c);
                      form.setValue('contactId', c.id, { shouldDirty: true });
                      form.setValue('contactName', c.name, { shouldDirty: true });
                      // Carinin boş telefon/e-postası kişininkiyle dolar.
                      if (c.phone && !form.getValues('phone')?.trim()) form.setValue('phone', formatPhone(c.phone), { shouldDirty: true });
                      if (c.email && !form.getValues('email')?.trim()) form.setValue('email', c.email, { shouldDirty: true });
                    }}
                    onClear={() => {
                      setLinked(null);
                      form.setValue('contactId', null, { shouldDirty: true });
                      form.setValue('contactName', '', { shouldDirty: true });
                    }}
                  />
                )}
              </Field>
              <Field label={t('contacts.picker.role')} error={e.contactRole?.message}>
                {(id, d) => (
                  <Select id={id} aria-describedby={d} {...form.register('contactRole')}>
                    {CUSTOMER_CONTACT_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {t(`contacts.kind.${r}`)}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {text('phone', t('customers.form.phone'), { type: 'tel', ltr: true })}
              {text('email', t('customers.form.email'), { type: 'email', ltr: true })}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {text('city', t('customers.form.city'))}
              {text('district', t('customers.form.district'))}
            </div>
            <Field label={t('customers.form.address')} error={e.address?.message}>
              {(id, d) => <Textarea id={id} aria-describedby={d} rows={2} {...form.register('address')} />}
            </Field>
          </div>
        </FormSection>

        <FormSection icon={<Receipt />} id="cu-tax" title={t('customers.form.tax')} description={t('customers.form.sectionTaxHint')}>
          <div className="flex flex-col gap-4">
          <div role="radiogroup" aria-label={t('customers.form.type')} className="grid grid-cols-2 gap-2 sm:max-w-sm">
            {CUSTOMER_TYPES.map((ct) => (
              <label
                key={ct}
                className={cn(
                  'flex h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border text-sm font-medium transition-colors',
                  type === ct ? 'border-brand bg-brand-soft text-brand-strong ring-1 ring-brand' : 'border-line hover:border-muted/50',
                )}
              >
                <input type="radio" value={ct} className="sr-only" {...form.register('type')} />
                {ct === 'INDIVIDUAL' ? <UserRound className="size-4" aria-hidden /> : <Building2 className="size-4" aria-hidden />}
                {t(`customers.type.${ct}`)}
              </label>
            ))}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {text('taxNumber', individual ? t('customers.form.taxNumberIndividual') : t('customers.form.taxNumber'), { ltr: true })}
            {text('taxOffice', t('customers.form.taxOffice'))}
            <Field label={t('customers.form.defaultWithholding')} hint={t('customers.form.defaultWithholdingHint')} error={e.defaultWithholdingTenths?.message}>
              {(id, d) => (
                <Select id={id} aria-describedby={d} {...form.register('defaultWithholdingTenths', { valueAsNumber: true })}>
                  {WITHHOLDING_TENTHS.map((n) => (
                    <option key={n} value={n}>
                      {n === 0 ? t('customers.form.withholdingNone') : `${n}/10`}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t('customers.form.paymentTermDays')} hint={t('customers.form.paymentTermDaysHint')} error={e.paymentTermDays?.message}>
              {(id, d) => <Input id={id} aria-describedby={d} type="number" inputMode="numeric" min={0} max={365} {...form.register('paymentTermDays', { valueAsNumber: true })} />}
            </Field>
          </div>
          </div>
        </FormSection>

        <FormSection icon={<BellRing />} id="cu-prefs" title={t('customers.form.preferences')} description={t('customers.form.sectionPrefsHint')}>
          <div className="flex flex-col gap-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <Checkbox label={t('customers.form.smsEnabled')} {...form.register('smsEnabled')} />
              <Checkbox label={t('customers.form.emailEnabled')} {...form.register('emailEnabled')} />
              <Checkbox label={t('customers.form.addVat')} {...form.register('addVat')} />
              <Checkbox label={t('customers.form.eInvoice')} {...form.register('eInvoice')} />
            </div>
            <Field label={t('common.notes')} error={e.notes?.message}>
              {(id, d) => <Textarea id={id} aria-describedby={d} rows={3} {...form.register('notes')} />}
            </Field>
          </div>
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
