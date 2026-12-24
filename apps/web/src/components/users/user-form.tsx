'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { createUserSchema, LOCALES } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { Check, IdCard, ShieldCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { Badge, FormActions, FormSection } from '@/components/ui/misc';
import { useUnsavedGuard } from '@/lib/unsaved';
import { api } from '@/lib/api';
import { useApplyServerError } from '@/lib/errors';
import type { Role } from '@/lib/types';

const userFormSchema = createUserSchema.omit({ permissionOverrides: true });
export type UserFormValues = z.input<typeof userFormSchema>;
export type UserFormOutput = z.output<typeof userFormSchema>;

/** Personel bilgileri + rol seçimi. Oluşturma ve düzenlemede ortak. */
export function UserForm({
  isNew,
  defaultValues,
  onSubmit,
  submitLabel,
  disabled,
  lockOwnerRole,
  cancelHref,
}: {
  /** Yeni kayıt: ön dolu alanlar değiştirilmeden de kaydedilebilir. */
  isNew?: boolean;
  defaultValues: UserFormValues;
  onSubmit: (v: UserFormOutput) => Promise<void>;
  submitLabel: string;
  disabled?: boolean;
  lockOwnerRole?: boolean;
  /** Verilirse kaydet çubuğunda Vazgeç bağlantısı gösterilir. */
  cancelHref?: string;
}) {
  const t = useTranslations();
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api<Role[]>('/roles') });
  const form = useForm<UserFormValues, unknown, UserFormOutput>({
    resolver: zodResolver(userFormSchema),
    defaultValues,
  });
  useUnsavedGuard(form.formState.isDirty);
  const apply = useApplyServerError(form.setError);
  const e = form.formState.errors;
  const selected = form.watch('roleAssignments').map((r) => r.roleId);

  const toggleRole = (id: string, on: boolean) => {
    const cur = form.getValues('roleAssignments');
    form.setValue('roleAssignments', on ? [...cur, { roleId: id }] : cur.filter((r) => r.roleId !== id), {
      shouldDirty: true,
      shouldValidate: form.formState.isSubmitted,
    });
  };

  const submit = form.handleSubmit(async (v) => {
    try {
      await onSubmit(v);
      form.reset(form.getValues());
    } catch (err) {
      apply(err);
    }
  });

  return (
    <form onSubmit={submit} noValidate>
      <fieldset disabled={disabled}>
        <legend className="sr-only">{t('users.form.personal')}</legend>
        <FormSection icon={<IdCard />} title={t('users.form.personal')} description={t('users.form.personalHint')}>
        <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('users.form.firstName')} error={e.firstName?.message}>
          {(id, d) => <Input id={id} aria-describedby={d} aria-invalid={!!e.firstName} autoComplete="off" {...form.register('firstName')} />}
        </Field>
        <Field label={t('users.form.lastName')} error={e.lastName?.message}>
          {(id, d) => <Input id={id} aria-describedby={d} aria-invalid={!!e.lastName} autoComplete="off" {...form.register('lastName')} />}
        </Field>
        <Field label={t('users.form.phone')} error={e.phone?.message} hint={t('users.form.phoneHint')}>
          {(id, d) => (
            <Input id={id} aria-describedby={d} aria-invalid={!!e.phone} type="tel" inputMode="tel" dir="ltr" className="text-start rtl:text-end" placeholder="05XX XXX XX XX" {...form.register('phone')} />
          )}
        </Field>
        <Field label={t('users.form.email')} error={e.email?.message} hint={t('common.optional')}>
          {(id, d) => <Input id={id} aria-describedby={d} aria-invalid={!!e.email} type="email" dir="ltr" className="text-start rtl:text-end" {...form.register('email')} />}
        </Field>
        <Field label={t('users.form.locale')} hint={t('users.form.localeHint')}>
          {(id, d) => (
            <Select id={id} aria-describedby={d} {...form.register('locale')}>
              {LOCALES.map((l) => (
                <option key={l} value={l}>
                  {t(`locale.${l}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        </div>
        </FormSection>
      </fieldset>

      <fieldset disabled={disabled}>
        <legend className="sr-only">{t('users.form.roles')}</legend>
        <FormSection icon={<ShieldCheck />} title={t('users.form.roles')} description={t('users.form.rolesHint')}>
        <div className="grid gap-2 sm:grid-cols-2">
          {roles.data
            ?.filter((r) => !r.archivedAt)
            .map((r) => {
              const customer = r.side === 'CUSTOMER';
              const locked = lockOwnerRole && r.systemKey === 'owner';
              return (
                <label
                  key={r.id}
                  className={`flex items-start gap-3 rounded-lg border p-3 ${selected.includes(r.id) ? 'border-brand/50 bg-brand-soft/50' : 'border-line'} ${customer ? 'opacity-60' : 'cursor-pointer'}`}
                >
                  <Checkbox
                    className="mt-0.5"
                    checked={selected.includes(r.id)}
                    disabled={customer || locked}
                    onChange={(ev) => toggleRole(r.id, ev.target.checked)}
                  />
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                      {r.name}
                      {customer && <Badge>{t('roles.side.CUSTOMER')}</Badge>}
                    </span>
                    <span className="mt-0.5 block text-[0.8125rem] text-muted">{customer ? t('users.form.customerRoleLater') : r.description}</span>
                  </span>
                </label>
              );
            })}
        </div>
        {e.roleAssignments && (
          <p className="mt-2 text-[0.8125rem] text-danger" role="alert">
            {t(e.roleAssignments.message ?? e.roleAssignments.root?.message ?? 'errors.role_required')}
          </p>
        )}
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
