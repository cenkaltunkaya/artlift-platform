'use client';
import { CALL_DIRECTIONS, CALL_TOPICS, type CallDirection, type CallTopic } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { PhoneCall, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useDeferredValue, useState } from 'react';
import { toast } from 'sonner';
import { CustomerPicker, type PickedCustomer } from '@/components/quotes/customer-picker';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Textarea } from '@/components/ui/field';
import { SwitchRow } from '@/components/ui/switch';
import { api, ApiError, post } from '@/lib/api';
import { type CallerLookup, type CallerMatch, type CallNote } from '@/lib/calls';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';

/** Notun bağlandığı kayıt (cari kartından açılınca cari hazır gelir). */
export type CallLink = {
  customer?: { id: string; name: string } | null;
  building?: { id: string; name: string } | null;
  contact?: { id: string; name: string } | null;
};

const chip = (on: boolean) =>
  cn(
    'h-9 shrink-0 rounded-full border px-3 text-[0.8125rem] font-medium whitespace-nowrap transition-colors',
    on ? 'border-brand bg-brand-soft text-brand-strong' : 'border-line text-muted hover:text-ink',
  );

/**
 * Görüşme notu penceresi (20.12.2026). Telefon yazılınca arayan rehberden / cariden / bina yöneticisinden tanınır ve
 * o numarayla son görüşmeler gösterilir. Kayıtlı değilse ad yazılır, istenirse cari seçilir.
 */
export function CallNoteDialog({
  open,
  onOpenChange,
  link: initialLink,
  phone: initialPhone,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  link?: CallLink;
  phone?: string | null;
  onSaved?: (n: CallNote) => void;
}) {
  const t = useTranslations('calls');
  const tc = useTranslations('common');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const d = useDate();
  const fixed = !!(initialLink?.customer || initialLink?.contact || initialLink?.building);
  const [link, setLink] = useState<CallLink>(initialLink ?? {});
  const [direction, setDirection] = useState<CallDirection>('IN');
  const [topic, setTopic] = useState<CallTopic | null>(null);
  const [phone, setPhone] = useState(initialPhone ?? '');
  const [callerName, setCallerName] = useState('');
  const [note, setNote] = useState('');
  const [callback, setCallback] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const digits = useDeferredValue(phone.replace(/\D/g, ''));
  const lookup = useQuery({
    queryKey: ['calls', 'lookup', digits],
    queryFn: () => api<CallerLookup>(`/calls/lookup?phone=${encodeURIComponent(digits)}`),
    enabled: open && digits.length >= 10,
    staleTime: 30_000,
  });
  const linked = !!(link.customer || link.contact || link.building);
  const matches = linked ? [] : (lookup.data?.matches ?? []);
  const recent = lookup.data?.recent ?? [];

  const pick = (m: CallerMatch) =>
    setLink({
      contact: m.contactId ? { id: m.contactId, name: m.name } : null,
      building: m.buildingId ? { id: m.buildingId, name: m.name } : null,
      customer: m.customerId ? { id: m.customerId, name: m.customerName ?? m.name } : null,
    });

  const save = async () => {
    const next: Record<string, string> = {};
    if (!note.trim()) next.note = 'errors.required';
    if (!linked && !callerName.trim() && !phone.trim()) next.callerName = 'errors.call_note_who';
    if (Object.keys(next).length) return setErrors(next);
    setErrors({});
    setBusy(true);
    try {
      const saved = await post<CallNote>('/calls', {
        direction,
        topic: topic ?? 'OTHER',
        note: note.trim(),
        customerId: link.customer?.id ?? null,
        buildingId: link.building?.id ?? null,
        contactId: link.contact?.id ?? null,
        callerName: callerName.trim() || null,
        callerPhone: phone.trim() || null,
        callback,
      });
      void qc.invalidateQueries({ queryKey: ['calls'] });
      toast.success(callback ? t('savedCallback') : t('saved'));
      onSaved?.(saved);
      onOpenChange(false);
    } catch (e) {
      if (e instanceof ApiError && e.body.fields && Object.keys(e.body.fields).length) setErrors(e.body.fields);
      else toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const linkLabel = [link.contact?.name, link.building?.name ?? (link.customer && link.customer.name !== link.contact?.name ? link.customer.name : null)].filter(Boolean).join(' · ');

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      icon={<PhoneCall />}
      title={t('new')}
      description={t('newHint')}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} onClick={save}>
            {tc('save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div role="radiogroup" aria-label={t('directionLabel')} className="grid grid-cols-2 rounded-lg border border-line p-0.5">
          {CALL_DIRECTIONS.map((v) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={direction === v}
              onClick={() => setDirection(v)}
              className={cn('h-10 rounded-md px-3 text-sm font-medium', direction === v ? 'bg-brand-soft text-brand-strong' : 'text-muted hover:text-ink')}
            >
              {t(`direction.${v}`)}
            </button>
          ))}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('field.phone')} error={errors.callerPhone}>
            {(id, dd) => (
              <Input
                id={id}
                aria-describedby={dd}
                aria-invalid={!!errors.callerPhone}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                type="tel"
                inputMode="tel"
                dir="ltr"
                className="text-start rtl:text-end"
                autoComplete="off"
                autoFocus={!fixed}
              />
            )}
          </Field>
          <Field label={linked ? t('field.personOptional') : t('field.person')} error={errors.callerName}>
            {(id, dd) => <Input id={id} aria-describedby={dd} aria-invalid={!!errors.callerName} value={callerName} onChange={(e) => setCallerName(e.target.value)} autoComplete="off" />}
          </Field>
        </div>

        {linked ? (
          <div className="flex min-h-12 items-center gap-3 rounded-lg border border-line bg-canvas/50 px-3 py-2" data-testid="call-link">
            <span className="min-w-0 flex-1">
              <span className="block text-xs text-muted">{t('linkedTo')}</span>
              <span className="block truncate font-medium">{linkLabel}</span>
            </span>
            {!fixed && (
              <Button variant="ghost" size="sm" onClick={() => setLink({})} aria-label={t('unlink')}>
                <X className="size-4" aria-hidden />
                {t('unlink')}
              </Button>
            )}
          </div>
        ) : matches.length > 0 ? (
          <div className="flex flex-col gap-2" role="group" aria-label={t('matchesLabel')}>
            <p className="text-[0.8125rem] text-muted">{t('matchesLabel')}</p>
            {matches.map((m) => (
              <button
                key={`${m.kind}-${m.id}`}
                type="button"
                onClick={() => pick(m)}
                className="flex min-h-12 items-center gap-3 rounded-lg border border-line px-3 py-2 text-start hover:border-brand hover:bg-brand-soft/40"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{m.name}</span>
                  <span className="block truncate text-xs text-muted">
                    {[t(`matchKind.${m.kind}`), m.kind !== 'customer' ? m.customerName : null].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <span className="text-sm font-medium text-brand">{t('choose')}</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-ink">{t('field.customer')}</span>
            {digits.length >= 10 && lookup.isSuccess && <p className="text-[0.8125rem] text-muted">{t('unknownCaller')}</p>}
            <CustomerPicker value={null} onChange={(c: PickedCustomer | null) => c && setLink({ customer: { id: c.id, name: c.name } })} />
          </div>
        )}

        {recent.length > 0 && (
          <div className="rounded-lg bg-canvas px-3 py-2.5" data-testid="call-recent">
            <p className="text-[0.8125rem] font-medium text-muted">{t('recentForPhone')}</p>
            <ul className="mt-1 flex flex-col gap-1.5">
              {recent.map((r) => (
                <li key={r.id} className="text-sm">
                  <span className="text-muted">{d.relative(r.createdAt)} · {t(`topic.${r.topic}`)}:</span> <span className="line-clamp-2">{r.note}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-ink" id="call-topic-label">
            {t('field.topic')}
          </span>
          <div role="group" aria-labelledby="call-topic-label" className="flex flex-wrap gap-2">
            {CALL_TOPICS.map((k) => (
              <button key={k} type="button" aria-pressed={topic === k} onClick={() => setTopic(topic === k ? null : k)} className={chip(topic === k)}>
                {t(`topic.${k}`)}
              </button>
            ))}
          </div>
        </div>

        <Field label={t('field.note')} error={errors.note}>
          {(id, dd) => <Textarea id={id} aria-describedby={dd} aria-invalid={!!errors.note} rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('field.notePlaceholder')} />}
        </Field>

        <SwitchRow label={t('field.callback')} description={t('field.callbackHint')} checked={callback} onChange={setCallback} />
      </div>
    </Dialog>
  );
}
