'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { DESIGN_TOKENS, brandColorHardToRead, brandTextAdjusted, brandTextColor, LOCALES, onBrandColor, tenantSettingsSchema } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, DatabaseBackup, Eraser, Image as ImageIcon, ImageUp, Palette, ScrollText, Settings, ShieldCheck, Stethoscope, Upload, Zap } from 'lucide-react';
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
import { LanguageCard } from '@/components/locale-switcher';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/field';
import { AccordionGroup, AccordionItem } from '@/components/ui/accordion';
import { SettingsLink, SettingsList } from '@/components/ui/settings-list';
import { ThemeRow } from '@/components/theme-row';
import { SetupReopen } from '@/components/dashboard/setup-card';
import { CompanyDocumentsCard } from '@/components/settings/company-documents-card';
import { Alert, Card, CardHeader, PageHeader, Skeleton } from '@/components/ui/misc';
import { useUnsavedGuard } from '@/lib/unsaved';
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
  useUnsavedGuard(form.formState.isDirty);
  const apply = useApplyServerError(form.setError);
  const e = form.formState.errors;
  const color = form.watch('primaryColor') ?? DESIGN_TOKENS.light.brand;
  const validColor = /^#[0-9a-fA-F]{6}$/.test(color);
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

  const text = (name: 'companyName' | 'phone' | 'nightPhone' | 'email' | 'taxOffice' | 'taxNumber', extra?: object, hint?: string) => (
    <Field label={t(`form.${name}`)} error={e[name]?.message} hint={hint}>
      {(id, d) => <Input id={id} aria-describedby={d} aria-invalid={!!e[name]} {...extra} {...form.register(name)} />}
    </Field>
  );

  return (
    <form onSubmit={submit} noValidate className="divide-y divide-line">
      <AccordionItem id="company">
        <Card>
          <CardHeader icon={<Building2 />} title={t('companyTitle')} description={t('companyText')} />
          {/* Ar-Ge tur 7: telefon boşsa portaldaki "Firmayı ara" görünmez (mahsur anında arama yolu kalmaz). */}
          {!initial.phone.trim() && (
            <div className="px-5 pt-5" data-testid="company-phone-missing">
              <Alert tone="warning">{t('phoneMissing')}</Alert>
            </div>
          )}
          <fieldset disabled={!editable} className="grid gap-4 p-5 sm:grid-cols-2">
            {text('companyName')}
            {text('phone', { type: 'tel', dir: 'ltr', className: 'text-start' })}
            {text('nightPhone', { type: 'tel', dir: 'ltr', className: 'text-start' }, t('form.nightPhoneHint'))}
            {text('email', { type: 'email', dir: 'ltr', className: 'text-start' })}
            {text('taxOffice')}
            {text('taxNumber', { inputMode: 'numeric', dir: 'ltr', className: 'text-start' })}
            <Field label={t('form.address')} error={e.address?.message} className="sm:col-span-2">
              {(id, d) => <Textarea id={id} aria-describedby={d} {...form.register('address')} />}
            </Field>
          </fieldset>
          {/* Denetim 24.12.2026 (urun-27): veriler elle giriliyor; Liftdesk aktarım düğmeleri varsayılan gizli. */}
          <fieldset disabled={!editable} className="flex flex-col gap-1.5 border-t border-line p-5">
            <Checkbox
              data-testid="show-liftdesk-tools"
              label={t('showLiftdeskTools')}
              checked={form.watch('showLiftdeskTools') ?? false}
              onChange={(ev) => form.setValue('showLiftdeskTools', ev.target.checked, { shouldDirty: true })}
            />
            <p className="text-sm text-muted">{t('showLiftdeskToolsText')}</p>
          </fieldset>
        </Card>
      </AccordionItem>

      <AccordionItem id="appearance">
        <Card>
          <CardHeader icon={<Palette />} title={t('appearanceTitle')} description={t('appearanceText')} />
          <fieldset disabled={!editable} className="grid gap-4 p-5 sm:grid-cols-2">
            <Field label={t('form.primaryColor')} error={e.primaryColor?.message} hint={validColor && brandColorHardToRead(color) ? t('form.colorHardToRead') : validColor && brandTextAdjusted(color) ? t('form.colorTextAdjusted') : t('form.colorHint')}>
              {(id, d) => (
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    aria-label={t('form.primaryColor')}
                    value={validColor ? color : DESIGN_TOKENS.light.brand}
                    onChange={(ev) => form.setValue('primaryColor', ev.target.value.toUpperCase(), { shouldDirty: true, shouldValidate: true })}
                    className="h-10 w-12 shrink-0 cursor-pointer rounded-lg border border-line bg-surface p-1"
                  />
                  <Input id={id} aria-describedby={d} aria-invalid={!!e.primaryColor} dir="ltr" className="font-mono uppercase" {...form.register('primaryColor')} />
                  {validColor && (
                    // Kaydetmeden önce ana düğmenin bu renkte nasıl okunacağı (açık renkte yazı koyu olur).
                    <span aria-hidden data-testid="brand-preview" style={{ backgroundColor: color, color: onBrandColor(color) }} className="inline-flex h-10 shrink-0 items-center rounded-lg px-3 text-sm font-medium">
                      {t('form.colorPreview')}
                    </span>
                  )}
                  {validColor && (
                    // Bağlantı ve renkli yazıların bu renkte nasıl okunacağı (açık renkte koyu tonu kullanılır; marka-13).
                    <span aria-hidden data-testid="brand-text-preview" style={{ color: brandTextColor(color) }} className="hidden shrink-0 rounded bg-white px-1.5 text-sm font-medium underline sm:inline">
                      {t('form.colorLinkPreview')}
                    </span>
                  )}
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
      </AccordionItem>

      <AccordionItem id="security">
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
          {/* Denetim guvenlik-02: kayıt başına 1 SMS maliyeti olduğu için varsayılan kapalı. */}
          <fieldset disabled={!editable} className="flex flex-col gap-1.5 border-t border-line p-5">
            <Checkbox
              data-testid="portal-register-phone-code"
              label={t('portalRegisterPhoneCode')}
              checked={form.watch('portalRegisterPhoneCode') ?? false}
              onChange={(ev) => form.setValue('portalRegisterPhoneCode', ev.target.checked, { shouldDirty: true })}
            />
            <p className="text-sm text-muted">{t('portalRegisterPhoneCodeText')}</p>
          </fieldset>
          {/* Denetim guvenlik-07: saklama süreleri; 0 = süresiz (varsayılan). Süreler avukatla belirlenince girilir. */}
          <fieldset disabled={!editable} className="flex flex-col gap-3 border-t border-line p-5">
            <div>
              <p className="font-medium">{t('retentionTitle')}</p>
              <p className="text-sm text-muted">{t('retentionText')}</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('retentionSessionMonths')} hint={t('retentionSessionHint')} error={e.retentionSessionMonths?.message}>
                {(id, d) => <Input id={id} aria-describedby={d} data-testid="retention-session-months" type="number" inputMode="numeric" min={0} max={120} {...form.register('retentionSessionMonths', { valueAsNumber: true })} />}
              </Field>
              <Field label={t('retentionMessageMonths')} hint={t('retentionMessageHint')} error={e.retentionMessageMonths?.message}>
                {(id, d) => <Input id={id} aria-describedby={d} data-testid="retention-message-months" type="number" inputMode="numeric" min={0} max={120} {...form.register('retentionMessageMonths', { valueAsNumber: true })} />}
              </Field>
              <Field label={t('retentionNotificationMonths')} hint={t('retentionNotificationHint')} error={e.retentionNotificationMonths?.message}>
                {(id, d) => <Input id={id} aria-describedby={d} data-testid="retention-notification-months" type="number" inputMode="numeric" min={0} max={120} {...form.register('retentionNotificationMonths', { valueAsNumber: true })} />}
              </Field>
            </div>
          </fieldset>
        </Card>
      </AccordionItem>

      {editable && form.formState.isDirty && (
        <div className="fixed inset-x-0 bottom-(--tabbar-h) z-20 border-t border-line bg-surface px-4 py-3 backdrop-blur ps-[calc(var(--side-w)+1rem)] flex flex-col items-center [&>*]:w-full [&>*]:max-w-(--page-w)">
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

/**
 * Menü sadeleştirme (19.12.2026): seyrek kullanılan yönetim işleri menüden Ayarlar'ın içine taşındı. Sayfaların
 * adresleri ve izinleri aynen duruyor; her bağlantı kendi izniyle görünür.
 */
function AdminLinks() {
  const t = useTranslations('settings');
  const tn = useTranslations('nav');
  const can = useCan();
  const links = [
    can('role.read') && { href: '/roles', icon: <ShieldCheck />, title: tn('roles') },
    can('customer.import') && { href: '/import', icon: <Upload />, title: tn('import') },
    can('account.manage') && { href: '/account/opening', icon: <ScrollText />, title: tn('opening') },
    can('system.backup') && { href: '/system/backups', icon: <DatabaseBackup />, title: tn('backups') },
    can('system.backup') && { href: '/system/data-cleanup', icon: <Eraser />, title: tn('dataCleanup') },
    can('system.diagnose') && { href: '/system/diagnostics', icon: <Stethoscope />, title: tn('diagnostics') },
  ].filter((x) => !!x);
  if (!links.length) return null;
  return (
    <SettingsList title={t('hub.title')}>
      {links.map((l) => (
        <SettingsLink key={l.href} {...l} />
      ))}
    </SettingsList>
  );
}

/** Tek tip, sık satırlı ayar listesi (Cenk 25.12.2026); bir satır açılınca açık olan kapanır. */
export default function SettingsPage() {
  const t = useTranslations('settings');
  const tn = useTranslations('nav');
  const can = useCan();
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => api<TenantSettingsView>('/settings') });
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api<Role[]>('/roles') });
  const money = can('quote.read') || can('contract.read') || can('account.read') || can('payment.settings') || can('report.read');
  const messages = can('message.read') || can('message.settings') || can('settings.manage');
  return (
    <div className="pb-20">
      <PageHeader icon={<Settings />} title={t('title')} actions={can('settings.manage') ? <SetupReopen /> : undefined} />
      <AccordionGroup compact>
        <div className="flex flex-col gap-4">
          <SettingsList>
            <ThemeRow />
          </SettingsList>
          {settings.data && roles.data ? (
            <>
              <SettingsList title={t('groups.company')}>
                <SettingsForm initial={settings.data} roles={roles.data} />
                <AccordionItem id="logo"><LogoCard logoFileId={settings.data.logoFileId} /></AccordionItem>
                <AccordionItem id="company-documents"><CompanyDocumentsCard /></AccordionItem>
              </SettingsList>
              <SettingsList title={t('groups.work')}>
                <AccordionItem id="work-hours"><WorkHoursCard /></AccordionItem>
                {(can('staff.read') || can('staff.manage') || can('settings.manage')) && <AccordionItem id="staff"><StaffSettingsCard /></AccordionItem>}
                <AccordionItem id="maintenance"><MaintenanceSettingsCard /></AccordionItem>
                <AccordionItem id="faults"><FaultSettingsCard /></AccordionItem>
                {(can('inspection.read') || can('inspection.manage')) && <AccordionItem id="inspections"><InspectionSettingsCard /></AccordionItem>}
                {(can('workorder.read') || can('quote.read')) && <AccordionItem id="work-orders"><WorkOrderSettingsCard /></AccordionItem>}
                <AccordionItem id="stock"><StockSettingsCard /></AccordionItem>
              </SettingsList>
              {money && (
                <SettingsList title={t('groups.money')}>
                  {can('quote.read') && <AccordionItem id="quotes"><QuoteSettingsCard /></AccordionItem>}
                  {can('contract.read') && <AccordionItem id="contracts"><ContractSettingsCard /></AccordionItem>}
                  {can('account.read') && <AccordionItem id="accounts"><AccountSettingsCard /></AccordionItem>}
                  {can('payment.settings') && <AccordionItem id="online-payment"><OnlinePaymentCard /></AccordionItem>}
                  {can('report.read') && <AccordionItem id="reports"><ReportSettingsCard /></AccordionItem>}
                </SettingsList>
              )}
              {messages && (
                <SettingsList title={t('groups.messages')}>
                  {(can('message.read') || can('message.settings')) && <AccordionItem id="messaging"><MessagingSettingsCard /></AccordionItem>}
                  {can('settings.manage') && <AccordionItem id="sms-test"><SmsTestCard /></AccordionItem>}
                </SettingsList>
              )}
            </>
          ) : (
            <Skeleton className="h-96" />
          )}
          <AdminLinks />
          {/* Dil ve Hızlı menü en altta (Cenk 23.12.2026: dil bir kez seçilir, sık kullanılmaz; ortalıkta durmasın). */}
          <SettingsList title={t('personal.title')}>
            <SettingsLink href="/settings/quick-menu" icon={<Zap />} title={tn('quickMenu')} />
            <AccordionItem id="language">
              <LanguageCard />
            </AccordionItem>
          </SettingsList>
        </div>
      </AccordionGroup>
    </div>
  );
}
