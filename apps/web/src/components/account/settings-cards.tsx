'use client';
import { SwitchRow } from '@/components/ui/switch';
import { SERVICE_CODE_KEYS, type AccountSettings } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CreditCard, Wallet } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { Alert, Badge, Card, CardHeader, Skeleton } from '@/components/ui/misc';
import type { OnlineSettingsView } from '@/lib/account';
import { api, ApiError, put } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { useCan } from '@/lib/session';

function AccountForm({ initial, editable }: { initial: AccountSettings; editable: boolean }) {
  const t = useTranslations('account.settings');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [v, setV] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(v) !== JSON.stringify(initial);
  const { confirm, dialog } = useConfirm();
  // Başlangıç tarihi geri çekilince eski işlere borç yazılacaksa sunucu 409 döner; sayılar gösterilip açık onay alınır.
  const save = async (confirmBackfill = false) => {
    setBusy(true);
    setErrors({});
    try {
      const saved = await put<AccountSettings>(`/account/settings${confirmBackfill ? '?confirmBackfill=true' : ''}`, v);
      qc.setQueryData(['account-settings'], saved);
      toast.success(t('saved'));
    } catch (e) {
      if (e instanceof ApiError && e.body.fields) setErrors(e.body.fields);
      else if (!confirmBackfill && e instanceof ApiError && e.body.code === 'ACCOUNT_START_DATE_BACKFILL') {
        const m = (e.body.meta ?? {}) as { maintenances?: number; maintenanceTotal?: string; workOrders?: number };
        confirm({
          title: t('backfillTitle'),
          description: t('backfillText', { maintenances: m.maintenances ?? 0, maintenanceTotal: m.maintenanceTotal ?? '0.00', workOrders: m.workOrders ?? 0 }),
          confirmLabel: t('backfillConfirm'),
          danger: true,
          run: () => save(true),
        });
      } else toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const num = (k: 'handoverDays' | 'chequeReminderDays' | 'reminderIntervalDays') => (
    <Field label={t(k)} hint={t(`${k}Hint`)} error={errors[k]}>
      {(id, d) => <Input id={id} aria-describedby={d} type="number" inputMode="numeric" min={0} value={v[k]} onChange={(e) => setV({ ...v, [k]: Number(e.target.value) })} />}
    </Field>
  );
  return (
    <fieldset disabled={!editable} className="flex flex-col gap-5 p-5">
      <div>
        <p className="mb-2 text-sm font-semibold">{t('serviceCodes')}</p>
        <p className="mb-3 text-[0.8125rem] text-muted">{t('serviceCodesHint')}</p>
        <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
          {SERVICE_CODE_KEYS.map((k) => (
            <Field key={k} label={t(`service.${k}`)} error={errors[`serviceCodes.${k}`]}>
              {(id) => <Input id={id} value={v.serviceCodes[k]} onChange={(e) => setV({ ...v, serviceCodes: { ...v.serviceCodes, [k]: e.target.value } })} />}
            </Field>
          ))}
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {num('handoverDays')}
        {num('chequeReminderDays')}
        {num('reminderIntervalDays')}
      </div>
      {/* Denetim 24.12.2026 (urun-05): kendiliğinden ödeme hatırlatması; varsayılan kapalı (her SMS ücretli). */}
      <div data-testid="auto-reminder">
        <p className="mb-2 text-sm font-semibold">{t('autoReminderTitle')}</p>
        <SwitchRow
          label={t('autoReminderEnabled')}
          description={t('autoReminderHint')}
          checked={v.autoReminder?.enabled ?? false}
          disabled={!editable}
          onChange={(next) => setV({ ...v, autoReminder: { ...(v.autoReminder ?? { overdueDays: 7, maxPerMonth: 1 }), enabled: next } })}
        />
        {v.autoReminder?.enabled && (
          <div className="mt-3 grid gap-4 sm:grid-cols-3">
            <Field label={t('autoReminderDays')} error={errors['autoReminder.overdueDays']}>
              {(id) => <Input id={id} type="number" inputMode="numeric" min={1} max={180} value={v.autoReminder.overdueDays} onChange={(e) => setV({ ...v, autoReminder: { ...v.autoReminder, overdueDays: Number(e.target.value) } })} />}
            </Field>
            <Field label={t('autoReminderMax')} error={errors['autoReminder.maxPerMonth']}>
              {(id) => <Input id={id} type="number" inputMode="numeric" min={1} max={4} value={v.autoReminder.maxPerMonth} onChange={(e) => setV({ ...v, autoReminder: { ...v.autoReminder, maxPerMonth: Number(e.target.value) } })} />}
            </Field>
          </div>
        )}
      </div>
      <Field label={t('startDate')} hint={t('startDateHint')} error={errors.startDate} className="sm:max-w-xs">
        {(id, d) => <Input id={id} aria-describedby={d} type="date" value={v.startDate ?? ''} onChange={(e) => setV({ ...v, startDate: e.target.value || null })} />}
      </Field>
      <div>
        <p className="mb-2 text-sm font-semibold">{t('bankTitle')}</p>
        <p className="mb-3 text-[0.8125rem] text-muted">{t('bankHint')}</p>
        {/* ekran-portal-04: IBAN boşken (online ödeme de kapalıysa) borçlu müşteri portalda ödeme yolu göremez. */}
        {!initial.iban.trim() && (
          <p data-testid="bank-missing" className="mb-3 rounded-lg border border-warning/25 bg-warning-soft px-3 py-2 text-[0.8125rem] text-warning">
            {t('bankMissing')}
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={t('bankName')} error={errors.bankName}>
            {(id) => <Input id={id} value={v.bankName} onChange={(e) => setV({ ...v, bankName: e.target.value })} />}
          </Field>
          <Field label={t('accountHolder')} error={errors.accountHolder}>
            {(id) => <Input id={id} value={v.accountHolder} onChange={(e) => setV({ ...v, accountHolder: e.target.value })} />}
          </Field>
          <Field label={t('iban')} error={errors.iban}>
            {(id, d) => <Input id={id} aria-describedby={d} aria-invalid={!!errors.iban} dir="ltr" className="font-mono" value={v.iban} onChange={(e) => setV({ ...v, iban: e.target.value })} />}
          </Field>
        </div>
      </div>
      {dialog}
      {editable && (
        <div className="flex justify-end">
          <Button loading={busy} disabled={!dirty} onClick={() => void save()}>
            {t('save')}
          </Button>
        </div>
      )}
    </fieldset>
  );
}

/** Firma ayarları: cari (hizmet kodları, teslim günü, hatırlatma aralığı, başlangıç tarihi, IBAN). */
export function AccountSettingsCard() {
  const t = useTranslations('account.settings');
  const can = useCan();
  const q = useQuery({ queryKey: ['account-settings'], queryFn: () => api<AccountSettings>('/account/settings') });
  return (
    <Card>
      <CardHeader icon={<Wallet />} title={t('title')} description={t('description')} />
      {q.data ? <AccountForm key={JSON.stringify(q.data)} initial={q.data} editable={can('settings.manage') || can('account.manage')} /> : <Skeleton className="m-5 h-32" />}
    </Card>
  );
}

/** Online ödeme (yalnızca payment.settings): açık/kapalı, mod; anahtarlar sunucuda, ekranda yalnızca son 4 hane. */
export function OnlinePaymentCard() {
  const t = useTranslations('account.online');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ['online-settings'], queryFn: () => api<OnlineSettingsView>('/payments/online-settings') });
  const save = async (next: { enabled: boolean; mode: 'SANDBOX' | 'LIVE' }) => {
    setBusy(true);
    try {
      qc.setQueryData(['online-settings'], await put<OnlineSettingsView>('/payments/online-settings', next));
      toast.success(t('saved'));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const s = q.data;
  return (
    <Card>
      <CardHeader icon={<CreditCard />} title={t('title')} description={t('description')} />
      {!s ? (
        <Skeleton className="m-5 h-24" />
      ) : (
        <div className="flex flex-col gap-4 p-5">
          <button
            type="button"
            role="switch"
            aria-checked={s.enabled}
            disabled={busy}
            onClick={() => void save({ enabled: !s.enabled, mode: s.mode })}
            className="flex min-h-12 w-full items-center gap-4 rounded-lg border border-line px-4 py-2 text-start disabled:opacity-70"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{t('enabled')}</span>
              <span className="block text-[0.8125rem] text-muted">{t('enabledHint')}</span>
            </span>
            <span className={cn('relative h-6 w-11 shrink-0 rounded-full transition-colors', s.enabled ? 'bg-brand' : 'bg-line')} aria-hidden>
              <span className={cn('absolute top-0.5 size-5 rounded-full bg-white shadow-sm transition-[inset-inline-start]', s.enabled ? 'start-5.5' : 'start-0.5')} />
            </span>
          </button>
          <Field label={t('mode')} className="sm:max-w-xs">
            {(id) => (
              <Select id={id} value={s.mode} disabled={busy} onChange={(e) => void save({ enabled: s.enabled, mode: e.target.value as 'LIVE' })}>
                <option value="SANDBOX">{t('modeName.SANDBOX')}</option>
                <option value="LIVE">{t('modeName.LIVE')}</option>
              </Select>
            )}
          </Field>
          <div className="grid gap-2 text-sm sm:grid-cols-2">
            {(['sandbox', 'live'] as const).map((k) => (
              <div key={k} className="flex items-center gap-2 rounded-lg border border-line px-3 py-2">
                <span className="flex-1">{t(`keys.${k}`)}</span>
                {s[k].configured ? <Badge tone="success">{s[k].apiKeyLast4 ? t('keyLast4', { last4: s[k].apiKeyLast4! }) : t('configured')}</Badge> : <Badge tone="warning">{t('notConfigured')}</Badge>}
              </div>
            ))}
          </div>
          {s.provider === 'fake' && <Alert tone="warning">{t('fakeProvider')}</Alert>}
          <p className="text-[0.8125rem] text-muted">{t('keysNote')}</p>
        </div>
      )}
    </Card>
  );
}
