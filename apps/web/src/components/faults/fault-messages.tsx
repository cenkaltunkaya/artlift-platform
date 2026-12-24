'use client';
import {
  FAULT_SMS_MAX,
  FAULT_SMS_PRESETS,
  inQuietHours,
  localParts,
  smsLength,
  type FaultSmsPreset,
  type FaultSmsTarget,
  type MessagingSettings,
} from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, MessageSquareText, Moon, Send } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { ChannelIcon, MessageStatusBadge } from '@/components/messages/badges';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Textarea } from '@/components/ui/field';
import { Alert, Card, CardHeader } from '@/components/ui/misc';
import { SwitchRow } from '@/components/ui/switch';
import { api, ApiError, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { formatPhone, useDate } from '@/lib/format';
import type { FaultDetail } from '@/lib/faults';
import { recipientText, type MessageRow } from '@/lib/messages';
import { useCan, useMe } from '@/lib/session';
import type { Page } from '@/lib/types';

type SmsResult = { id: string | null; status: 'QUEUED' | 'SKIPPED' | 'DUPLICATE'; to: string; skipReason: string | null; notBefore: string | null };

/**
 * Arıza sayfasında "Mesajlar" (20.12.2026, ofis kullanıcı denemesi): bu arıza için giden SMS/e-postalar gerçek durumuyla
 * (gönderildi, sessiz saatte sabahı bekliyor, neden atlandı) ve ofisin "SMS gönder" düğmesi.
 */
export function FaultMessagesCard({ f }: { f: FaultDetail }) {
  const t = useTranslations('faults.sms');
  const tm = useTranslations('messages');
  const can = useCan();
  const d = useDate();
  const [open, setOpen] = useState(false);
  const read = can('message.read');
  const send = can('fault.manage');
  const q = useQuery({
    queryKey: ['messages', 'fault', f.id],
    queryFn: () => api<Page<MessageRow>>(`/messages?refType=fault&refId=${f.id}&limit=20`),
    enabled: read,
    refetchInterval: 30_000,
  });
  if (!read && !send) return null;
  const items = q.data?.items ?? [];

  const detail = (m: MessageRow) => {
    if (m.status === 'QUEUED' && m.holdReason === 'QUIET_HOURS') return t('willSend', { time: d.dateTime(m.notBefore) });
    if (m.status === 'SKIPPED' && m.skipReason) return tm(`skip.${m.skipReason}`);
    if (m.status === 'FAILED' || m.status === 'UNDELIVERED') return m.error ?? null;
    return null;
  };

  return (
    <Card data-testid="fault-messages">
      {open && <FaultSmsDialog f={f} onClose={() => setOpen(false)} />}
      <CardHeader
        icon={<MessageSquareText />}
        title={t('cardTitle')}
        description={t('cardHint')}
        actions={
          send && (
            <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
              <Send className="size-4" aria-hidden />
              {t('send')}
            </Button>
          )
        }
      />
      {read &&
        (q.data && !items.length ? (
          <p className="px-5 py-4 text-sm text-muted">{t('empty')}</p>
        ) : (
          <ul className="divide-y divide-line">
            {items.map((m) => {
              const extra = detail(m);
              return (
                <li key={m.id}>
                  <Link href={`/messages/${m.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-canvas/60">
                    <ChannelIcon channel={m.channel} className="shrink-0 text-muted" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{tm(`kind.${m.kind}`)}</span>
                      <span className="block truncate text-[0.8125rem] text-muted">
                        {d.dateTime(m.createdAt)} · <span dir="ltr">{recipientText(m)}</span>
                      </span>
                      {extra && <span className={cn('block text-[0.8125rem]', m.status === 'QUEUED' ? 'text-warning' : 'text-muted')}>{extra}</span>}
                    </span>
                    <MessageStatusBadge m={m} />
                    <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        ))}
    </Card>
  );
}

function FaultSmsDialog({ f, onClose }: { f: FaultDetail; onClose: () => void }) {
  const t = useTranslations('faults.sms');
  const tm = useTranslations('messages');
  const tc = useTranslations('common');
  const me = useMe();
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const d = useDate();
  const b = f.elevator.building;
  const targets: { key: FaultSmsTarget; label: string; phone: string | null }[] = [
    { key: 'MANAGER', label: b.managerName ? t('target.MANAGER_named', { name: b.managerName }) : t('target.MANAGER'), phone: b.managerPhone ?? null },
    { key: 'REPORTER', label: f.reporterName ? t('target.REPORTER_named', { name: f.reporterName }) : t('target.REPORTER'), phone: f.reporterPhone ?? null },
    { key: 'CUSTOMER', label: t('target.CUSTOMER_named', { name: b.customer.name }), phone: b.customer.phone ?? null },
    { key: 'OTHER', label: t('target.OTHER'), phone: null },
  ];
  const first = targets.find((x) => x.phone)?.key ?? 'OTHER';
  const [target, setTarget] = useState<FaultSmsTarget>(first);
  const [phone, setPhone] = useState('');
  const [preset, setPreset] = useState<FaultSmsPreset | null>(null);
  const [text, setText] = useState('');
  const [now, setNow] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const settings = useQuery({
    queryKey: ['settings', 'messaging'],
    queryFn: () => api<MessagingSettings>('/settings/messaging'),
    enabled: can('message.read'),
    staleTime: 60_000,
  });
  const quiet = settings.data?.quietHours;
  const isQuiet = !!quiet?.enabled && inQuietHours(localParts(new Date()).minutes, quiet);

  const choose = (k: FaultSmsPreset) => {
    setPreset(k);
    setText(t(`preset.${k}.text`, { building: b.name, number: f.number }));
  };
  const full = `${me.tenant.name}: ${text.trim()}`;
  const len = smsLength(full);

  const save = async () => {
    const next: Record<string, string> = {};
    if (!text.trim()) next.text = 'errors.required';
    if (target === 'OTHER' && !phone.trim()) next.phone = 'errors.required';
    if (Object.keys(next).length) return setErrors(next);
    setErrors({});
    setBusy(true);
    try {
      const r = await post<SmsResult>(`/faults/${f.id}/sms`, { target, phone: target === 'OTHER' ? phone.trim() : null, text: text.trim(), now });
      void qc.invalidateQueries({ queryKey: ['messages'] });
      if (r.status === 'SKIPPED') toast.error(t('resultSkipped', { reason: r.skipReason ? tm(`skip.${r.skipReason}`) : '' }));
      else if (r.notBefore && new Date(r.notBefore).getTime() > Date.now() + 60_000) toast.success(t('resultQuiet', { time: d.time(r.notBefore) }));
      else toast.success(t('resultSent', { phone: formatPhone(r.to) }));
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.body.fields && Object.keys(e.body.fields).length) setErrors(e.body.fields);
      else toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      icon={<MessageSquareText />}
      title={t('title', { number: f.number })}
      description={t('hint')}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} onClick={save}>
            <Send className="size-4" aria-hidden />
            {t('sendNow')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div role="radiogroup" aria-label={t('targetLabel')} className="grid gap-2 sm:grid-cols-2">
          {targets.map((x) => {
            const disabled = x.key !== 'OTHER' && !x.phone;
            return (
              <button
                key={x.key}
                type="button"
                role="radio"
                aria-checked={target === x.key}
                disabled={disabled}
                onClick={() => setTarget(x.key)}
                className={cn(
                  'flex min-h-14 flex-col items-start justify-center rounded-lg border px-3 py-2 text-start transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                  target === x.key ? 'border-brand bg-brand-soft/50 ring-1 ring-brand' : 'border-line hover:border-muted/50',
                )}
              >
                <span className="text-sm font-medium">{x.label}</span>
                <span className="text-xs text-muted" dir={x.phone ? 'ltr' : undefined}>
                  {x.key === 'OTHER' ? t('target.OTHER_hint') : x.phone ? formatPhone(x.phone) : t('noPhone')}
                </span>
              </button>
            );
          })}
        </div>
        {target === 'OTHER' && (
          <Field label={t('phone')} error={errors.phone}>
            {(id, dd) => <Input id={id} aria-describedby={dd} aria-invalid={!!errors.phone} value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" inputMode="tel" dir="ltr" className="text-start rtl:text-end" autoComplete="off" autoFocus />}
          </Field>
        )}

        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-ink" id="sms-preset-label">
            {t('presetLabel')}
          </span>
          <div role="group" aria-labelledby="sms-preset-label" className="flex flex-wrap gap-2">
            {FAULT_SMS_PRESETS.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={preset === k}
                onClick={() => choose(k)}
                className={cn(
                  'h-9 shrink-0 rounded-full border px-3 text-[0.8125rem] font-medium whitespace-nowrap transition-colors',
                  preset === k ? 'border-brand bg-brand-soft text-brand-strong' : 'border-line text-muted hover:text-ink',
                )}
              >
                {t(`preset.${k}.label`)}
              </button>
            ))}
          </div>
        </div>

        <Field label={t('text')} hint={t('counter', { count: text.trim().length, max: FAULT_SMS_MAX, segments: len.segments })} error={errors.text}>
          {(id, dd) => (
            <Textarea id={id} aria-describedby={dd} aria-invalid={!!errors.text} rows={3} maxLength={FAULT_SMS_MAX} value={text} onChange={(e) => setText(e.target.value)} placeholder={t('textPlaceholder')} />
          )}
        </Field>
        {text.trim() && (
          <div className="rounded-lg bg-canvas px-3 py-2.5 text-sm" data-testid="sms-preview">
            <span className="block text-[0.8125rem] font-medium text-muted">{t('preview')}</span>
            {full}
          </div>
        )}
        {isQuiet && quiet && (
          <>
            <Alert tone="warning">
              <span className="inline-flex items-start gap-2">
                <Moon className="mt-0.5 size-4 shrink-0" aria-hidden />
                {now ? t('quietNow') : t('quietWait', { start: quiet.start, end: quiet.end })}
              </span>
            </Alert>
            <SwitchRow label={t('nowLabel')} description={t('nowHint')} checked={now} onChange={setNow} />
          </>
        )}
      </div>
    </Dialog>
  );
}
