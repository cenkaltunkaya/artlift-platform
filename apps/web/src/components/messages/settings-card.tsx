'use client';
import { SURVEY_INTERVAL_DAYS, type MessagingSettings } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Gauge, Mail, MessageCircle, MessageSquareHeart, MessagesSquare, Moon, Siren, Smartphone } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button, LinkButton } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { Badge, Card, CardHeader, FormActions, FormSection, Skeleton } from '@/components/ui/misc';
import { SwitchRow } from '@/components/ui/switch';
import { api, ApiError, put } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useCan } from '@/lib/session';

/** GET /settings/messaging: ayarlar + uygulama bildirimi açık bina yöneticisi sayısı (Aşama 14; kayıtta saklanmaz). */
type MessagingSettingsView = MessagingSettings & { appManagerCount?: number };

function MessagingForm({ initial, editable, appManagerCount }: { initial: MessagingSettings; editable: boolean; appManagerCount: number | null }) {
  const t = useTranslations('messages.settings');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [v, setV] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(v) !== JSON.stringify(initial);
  const save = async () => {
    setBusy(true);
    setErrors({});
    try {
      const saved = await put<MessagingSettings>('/settings/messaging', v);
      qc.setQueryData<MessagingSettingsView>(['settings', 'messaging'], (old) => ({ ...saved, appManagerCount: old?.appManagerCount }));
      void qc.invalidateQueries({ queryKey: ['messages', 'usage'] });
      toast.success(t('saved'));
    } catch (e) {
      if (e instanceof ApiError && e.body.fields) setErrors(e.body.fields);
      else toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const optNum = (s: string) => (s.trim() === '' ? null : Number(s));

  return (
    <div>
      <fieldset disabled={!editable}>
        <FormSection icon={<Moon />} title={t('quietTitle')} description={t('quietText')}>
          <div className="flex flex-col gap-4">
            <SwitchRow label={t('quietEnabled')} checked={v.quietHours.enabled} disabled={!editable} onChange={(enabled) => setV({ ...v, quietHours: { ...v.quietHours, enabled } })} />
            <div className="grid grid-cols-2 gap-4 sm:max-w-sm">
              <Field label={t('quietStart')} error={errors['quietHours.start']}>
                {(id, d) => <Input id={id} aria-describedby={d} type="time" disabled={!v.quietHours.enabled} value={v.quietHours.start} onChange={(e) => setV({ ...v, quietHours: { ...v.quietHours, start: e.target.value } })} />}
              </Field>
              <Field label={t('quietEnd')} error={errors['quietHours.end']}>
                {(id, d) => <Input id={id} aria-describedby={d} type="time" disabled={!v.quietHours.enabled} value={v.quietHours.end} onChange={(e) => setV({ ...v, quietHours: { ...v.quietHours, end: e.target.value } })} />}
              </Field>
            </div>
          </div>
        </FormSection>

        <FormSection icon={<Gauge />} title={t('limitTitle')} description={t('limitText')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('smsMonthlyLimit')} hint={t('smsMonthlyLimitHint')} error={errors.smsMonthlyLimit}>
              {(id, d) => (
                <Input id={id} aria-describedby={d} aria-invalid={!!errors.smsMonthlyLimit} type="number" inputMode="numeric" min={1} value={v.smsMonthlyLimit ?? ''} onChange={(e) => setV({ ...v, smsMonthlyLimit: optNum(e.target.value) })} />
              )}
            </Field>
            <Field label={t('smsLimitAction')} hint={t(`limitActionHint.${v.smsLimitAction}`)}>
              {(id, d) => (
                <Select id={id} aria-describedby={d} disabled={!v.smsMonthlyLimit} value={v.smsLimitAction} onChange={(e) => setV({ ...v, smsLimitAction: e.target.value as 'WARN' | 'STOP' })}>
                  <option value="WARN">{t('limitAction.WARN')}</option>
                  <option value="STOP">{t('limitAction.STOP')}</option>
                </Select>
              )}
            </Field>
          </div>
        </FormSection>

        <FormSection icon={<Siren />} title={t('trappedTitle')} description={t('trappedText')}>
          <Field label={t('trappedMinutes')} hint={t('trappedMinutesHint')} error={errors.trappedSmsInHoursMinutes} className="sm:max-w-xs">
            {(id, d) => (
              <Input
                id={id}
                aria-describedby={d}
                aria-invalid={!!errors.trappedSmsInHoursMinutes}
                type="number"
                inputMode="numeric"
                min={1}
                max={120}
                value={v.trappedSmsInHoursMinutes ?? ''}
                onChange={(e) => setV({ ...v, trappedSmsInHoursMinutes: optNum(e.target.value) })}
              />
            )}
          </Field>
        </FormSection>

        {/* Ar-Ge tur 11: memnuniyet anketi — SMS maliyeti nedeniyle varsayılan kapalı; aynı binaya en çok 30 günde bir */}
        <FormSection icon={<MessageSquareHeart />} title={t('surveyTitle')} description={t('surveyText', { days: SURVEY_INTERVAL_DAYS })}>
          <SwitchRow
            label={t('surveyEnabled')}
            description={t('surveyEnabledHint')}
            checked={v.surveyEnabled}
            disabled={!editable}
            onChange={(surveyEnabled) => setV({ ...v, surveyEnabled })}
          />
        </FormSection>

        {/* Aşama 14 (Karar 6): uygulamada bildirimi açık müşteriye SMS gönderme — varsayılan kapalı; acil SMS hiç atlanmaz */}
        <FormSection icon={<Smartphone />} title={t('appTitle')} description={t('appText')}>
          <div className="flex flex-col gap-3">
            <SwitchRow
              label={t('skipSmsWhenPush')}
              description={t('skipSmsWhenPushHint')}
              checked={v.skipSmsWhenPush}
              disabled={!editable}
              onChange={(skipSmsWhenPush) => setV({ ...v, skipSmsWhenPush })}
            />
            {appManagerCount !== null && (
              <p data-testid="app-manager-count" className="flex items-center gap-2 rounded-lg bg-canvas px-4 py-3 text-sm">
                <Smartphone className="size-4 shrink-0 text-muted" aria-hidden />
                {t('appManagerCount', { count: appManagerCount })}
              </p>
            )}
          </div>
        </FormSection>

        <FormSection icon={<Mail />} title={t('emailTitle')} description={t('emailText')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('senderName')} hint={t('senderNameHint')} error={errors.senderName}>
              {(id, d) => <Input id={id} aria-describedby={d} maxLength={80} value={v.senderName} onChange={(e) => setV({ ...v, senderName: e.target.value })} />}
            </Field>
            <Field label={t('replyToEmail')} hint={t('replyToEmailHint')} error={errors.replyToEmail}>
              {(id, d) => (
                <Input id={id} aria-describedby={d} aria-invalid={!!errors.replyToEmail} type="email" dir="ltr" className="text-start rtl:text-end" value={v.replyToEmail} onChange={(e) => setV({ ...v, replyToEmail: e.target.value })} />
              )}
            </Field>
          </div>
        </FormSection>

        <FormSection icon={<MessageCircle />} title={t('whatsappTitle')} description={t('whatsappText')}>
          <div className="flex items-center gap-2 rounded-lg border border-line px-4 py-3 text-sm">
            <span className="flex-1">{t('whatsappStatus')}</span>
            <Badge>{t('whatsappOff')}</Badge>
          </div>
        </FormSection>
      </fieldset>
      {editable && (
        <FormActions>
          {dirty && (
            <Button variant="ghost" onClick={() => setV(initial)}>
              {t('discard')}
            </Button>
          )}
          <Button loading={busy} disabled={!dirty} onClick={save}>
            <Check className="size-4" aria-hidden />
            {t('save')}
          </Button>
        </FormActions>
      )}
    </div>
  );
}

/** Firma ayarları: sessiz saat, aylık SMS sınırı, mahsur SMS süresi, e-posta gönderen bilgileri, WhatsApp (kapalı). */
export function MessagingSettingsCard() {
  const t = useTranslations('messages.settings');
  const can = useCan();
  const q = useQuery({ queryKey: ['settings', 'messaging'], queryFn: () => api<MessagingSettingsView>('/settings/messaging') });
  const split = (d: MessagingSettingsView) => {
    const { appManagerCount, ...settings } = d;
    return { settings: settings as MessagingSettings, appManagerCount: appManagerCount ?? null };
  };
  const data = q.data ? split(q.data) : null;
  const editable = can('message.settings');
  return (
    <Card id="messaging">
      <CardHeader
        icon={<MessagesSquare />}
        title={t('title')}
        description={editable ? t('description') : t('readOnly')}
        actions={
          <>
            {can('message.read') && (
              <LinkButton size="sm" variant="ghost" href="/messages">
                {t('history')}
              </LinkButton>
            )}
            {editable && (
              <LinkButton size="sm" variant="secondary" href="/settings/message-templates">
                {t('templates')}
              </LinkButton>
            )}
          </>
        }
      />
      {data ? <MessagingForm key={JSON.stringify(data.settings)} initial={data.settings} editable={editable} appManagerCount={data.appManagerCount} /> : <Skeleton className="m-5 h-40" />}
    </Card>
  );
}
