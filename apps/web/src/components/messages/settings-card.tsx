'use client';
import type { MessagingSettings } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Gauge, Mail, MessageCircle, MessagesSquare, Moon, Siren } from 'lucide-react';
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

function MessagingForm({ initial, editable }: { initial: MessagingSettings; editable: boolean }) {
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
      qc.setQueryData(['settings', 'messaging'], await put<MessagingSettings>('/settings/messaging', v));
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
  const q = useQuery({ queryKey: ['settings', 'messaging'], queryFn: () => api<MessagingSettings>('/settings/messaging') });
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
      {q.data ? <MessagingForm key={JSON.stringify(q.data)} initial={q.data} editable={editable} /> : <Skeleton className="m-5 h-40" />}
    </Card>
  );
}
