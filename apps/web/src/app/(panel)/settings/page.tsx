'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { LOCALES, tenantSettingsSchema } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Image as ImageIcon, ImageUp, Palette, Settings, ShieldCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';
import { FaultSettingsCard } from '@/components/faults/settings-card';
import { MaintenanceSettingsCard } from '@/components/maintenance/settings-card';
import { StockSettingsCard } from '@/components/stock/settings-card';
import { ContractSettingsCard, QuoteSettingsCard } from '@/components/quotes/settings-cards';
import { WorkOrderSettingsCard } from '@/components/work-orders/settings-card';
import { InspectionSettingsCard } from '@/components/inspections/settings-card';
import { WorkHoursCard } from '@/components/staff/work-hours-card';
import { StaffSettingsCard } from '@/components/staff/settings-card';
import { SmsTestCard } from '@/components/settings/sms-test-card';
import { ReportSettingsCard } from '@/components/reports/settings-card';
import { MessagingSettingsCard } from '@/components/messages/settings-card';
import { AccountSettingsCard, OnlinePaymentCard } from '@/components/account/settings-cards';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/field';
import { Card, CardHeader, PageHeader, Skeleton } from '@/components/ui/misc';
import { trimImageMargins } from '@/lib/trim-image';
import { api, put } from '@/lib/api';
import { useApplyServerError, useErrorText } from '@/lib/errors';
import { useCan } from '@/lib/session';
import type { Role, TenantSettingsView } from '@/lib/types';

type Values = z.input<typeof tenantSettingsSchema>;

function SettingsForm({ initial, roles }: { initial: TenantSettingsView; roles: Role[] }) {
  const t = useTranslations('settings');
  const can = useCan();
  const qc = useQueryClient();
  const editable = can('settings.manage');
  const { logoFileId: _logo, ...values } = initial;
  const form = useForm<Values>({ resolver: zodResolver(tenantSettingsSchema), defaultValues: values });
  const apply = useApplyServerError(form.setError);
  const e = form.formState.errors;
  const color = form.watch('primaryColor') ?? '#3E6CBD';
  const required = form.watch('twoFactorRequiredRoleIds') ?? [];

  const submit = form.handleSubmit(async (v) => {
    try {
      const saved = await put<TenantSettingsView>('/settings', v);
      qc.setQueryData(['settings'], saved);
      void qc.invalidateQueries({ queryKey: ['me'] });
      void qc.invalidateQueries({ queryKey: ['branding'] });
      const { logoFileId: _l, ...rest } = saved;
      form.reset(rest);
      toast.success(t('saved'));
    } catch (err) {
      apply(err);
    }
  });

  const text = (name: 'companyName' | 'phone' | 'email' | 'taxOffice' | 'taxNumber', extra?: object) => (
    <Field label={t(`form.${name}`)} error={e[name]?.message}>
      {(id, d) => <Input id={id} aria-describedby={d} aria-invalid={!!e[name]} {...extra} {...form.register(name)} />}
    </Field>
  );

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-6 pb-20">
      <Card>
        <CardHeader icon={<Building2 />} title={t('companyTitle')} description={t('companyText')} />
        <fieldset disabled={!editable} className="grid gap-4 p-5 sm:grid-cols-2">
          {text('companyName')}
          {text('phone', { type: 'tel', dir: 'ltr', className: 'text-start rtl:text-end' })}
          {text('email', { type: 'email', dir: 'ltr', className: 'text-start rtl:text-end' })}
          {text('taxOffice')}
          {text('taxNumber', { inputMode: 'numeric', dir: 'ltr', className: 'text-start rtl:text-end' })}
          <Field label={t('form.address')} error={e.address?.message} className="sm:col-span-2">
            {(id, d) => <Textarea id={id} aria-describedby={d} {...form.register('address')} />}
          </Field>
        </fieldset>
      </Card>

      <Card>
        <CardHeader icon={<Palette />} title={t('appearanceTitle')} description={t('appearanceText')} />
        <fieldset disabled={!editable} className="grid gap-4 p-5 sm:grid-cols-2">
          <Field label={t('form.primaryColor')} error={e.primaryColor?.message}>
            {(id, d) => (
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  aria-label={t('form.primaryColor')}
                  value={/^#[0-9a-fA-F]{6}$/.test(color) ? color : '#3E6CBD'}
                  onChange={(ev) => form.setValue('primaryColor', ev.target.value.toUpperCase(), { shouldDirty: true, shouldValidate: true })}
                  className="h-10 w-12 shrink-0 cursor-pointer rounded-lg border border-line bg-surface p-1"
                />
                <Input id={id} aria-describedby={d} aria-invalid={!!e.primaryColor} dir="ltr" className="font-mono uppercase" {...form.register('primaryColor')} />
              </div>
            )}
          </Field>
          <Field label={t('form.defaultLocale')} hint={t('form.defaultLocaleHint')}>
            {(id, d) => (
              <Select id={id} aria-describedby={d} {...form.register('defaultLocale')}>
                {LOCALES.map((l) => (
                  <option key={l} value={l}>
                    {t(`locales.${l}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </fieldset>
      </Card>

      <Card>
        <CardHeader icon={<ShieldCheck />} title={t('securityTitle')} description={t('securityText')} />
        <fieldset disabled={!editable} className="grid gap-2.5 p-5 sm:grid-cols-2">
          {roles
            .filter((r) => !r.archivedAt)
            .map((r) => (
              <Checkbox
                key={r.id}
                label={r.name}
                checked={required.includes(r.id)}
                onChange={(ev) =>
                  form.setValue(
                    'twoFactorRequiredRoleIds',
                    ev.target.checked ? [...required, r.id] : required.filter((x) => x !== r.id),
                    { shouldDirty: true },
                  )
                }
              />
            ))}
        </fieldset>
      </Card>

      {editable && form.formState.isDirty && (
        <div className="fixed inset-x-0 bottom-(--tabbar-h) z-20 border-t border-line bg-surface/95 px-4 py-3 backdrop-blur lg:ps-68 flex flex-col items-center [&>*]:w-full [&>*]:max-w-(--page-w)">
          <div className="flex items-center justify-end gap-2">
            <p className="me-auto hidden text-sm text-muted sm:block">{t('unsaved')}</p>
            <Button variant="ghost" onClick={() => form.reset()}>
              {t('discard')}
            </Button>
            <Button type="submit" loading={form.formState.isSubmitting}>
              {t('save')}
            </Button>
          </div>
        </div>
      )}
    </form>
  );
}

function LogoCard({ logoFileId }: { logoFileId: string | null }) {
  const t = useTranslations('settings');
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const upload = async (picked: File) => {
    setBusy(true);
    try {
      const file = await trimImageMargins(picked);
      const fd = new FormData();
      fd.append('file', file);
      const saved = await api<TenantSettingsView>('/settings/logo', { method: 'POST', form: fd });
      qc.setQueryData(['settings'], saved);
      void qc.invalidateQueries({ queryKey: ['me'] });
      void qc.invalidateQueries({ queryKey: ['branding'] });
      toast.success(t('logoSaved'));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <Card>
      <CardHeader icon={<ImageIcon />} title={t('logoTitle')} description={t('logoText')} />
      <div className="flex flex-wrap items-center gap-5 p-5">
        <div className="flex h-20 w-44 items-center justify-center rounded-lg border border-dashed border-line bg-canvas p-2">
          {logoFileId ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`/api/v1/public/logo?v=${logoFileId}`} alt={t('logoTitle')} className="max-h-full max-w-full object-contain" />
          ) : (
            <span className="text-xs text-muted">{t('noLogo')}</span>
          )}
        </div>
        {can('settings.manage') && (
          <>
            <input
              ref={input}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
            />
            <Button variant="secondary" loading={busy} onClick={() => input.current?.click()}>
              <ImageUp className="size-4" aria-hidden />
              {logoFileId ? t('changeLogo') : t('uploadLogo')}
            </Button>
          </>
        )}
      </div>
    </Card>
  );
}

export default function SettingsPage() {
  const t = useTranslations('settings');
  const can = useCan();
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => api<TenantSettingsView>('/settings') });
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api<Role[]>('/roles') });
  return (
    <div>
      <PageHeader icon={<Settings />} title={t('title')} description={t('description')} />
      {settings.data && roles.data ? (
        <div className="flex flex-col gap-6">
          <LogoCard logoFileId={settings.data.logoFileId} />
          <WorkHoursCard />
          <MaintenanceSettingsCard />
          <FaultSettingsCard />
          <StockSettingsCard />
          {can('quote.read') && <QuoteSettingsCard />}
          {can('contract.read') && <ContractSettingsCard />}
          {(can('workorder.read') || can('quote.read')) && <WorkOrderSettingsCard />}
          {(can('inspection.read') || can('inspection.manage')) && <InspectionSettingsCard />}
          {can('account.read') && <AccountSettingsCard />}
          {can('payment.settings') && <OnlinePaymentCard />}
          {(can('message.read') || can('message.settings')) && <MessagingSettingsCard />}
          {(can('staff.read') || can('staff.manage') || can('settings.manage')) && <StaffSettingsCard />}
          {can('report.read') && <ReportSettingsCard />}
          {can('settings.manage') && <SmsTestCard />}
          <SettingsForm initial={settings.data} roles={roles.data} />
        </div>
      ) : (
        <Skeleton className="h-96" />
      )}
    </div>
  );
}
