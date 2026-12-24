'use client';
import { CONTACT_KINDS, type ContactKind } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { UserRoundPlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useDeferredValue, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { api, ApiError, patch, post } from '@/lib/api';
import type { Contact, ContactList } from '@/lib/contacts';
import { useErrorText } from '@/lib/errors';
import { displayPhone } from '@/lib/format';

/** Rehbere kişi ekleme / düzenleme penceresi (kısa form; yalnız ad zorunlu). */
export function ContactDialog({
  open,
  onOpenChange,
  contact,
  initialKind,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  contact?: Contact;
  initialKind?: ContactKind;
  onSaved?: (c: Contact) => void;
}) {
  const t = useTranslations('contacts');
  const tc = useTranslations('common');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [v, setV] = useState<Record<string, string>>(() => ({
    name: contact?.name ?? '',
    phone: contact?.phone ? displayPhone(contact.phone) : '',
    email: contact?.email ?? '',
    kind: contact?.kind ?? initialKind ?? 'OTHER',
    organization: contact?.organization ?? '',
    note: contact?.note ?? '',
  }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: { target: { value: string } }) => setV((cur) => ({ ...cur, [k]: e.target.value }));

  // Aynı numarayla kayıtlı kişi varsa uyarır (engellemez: ofis santrali gibi ortak numaralar olabilir).
  const digits = useDeferredValue(v.phone!.replace(/\D/g, ''));
  const same = useQuery({
    queryKey: ['contacts', 'same-phone', digits],
    queryFn: () => api<ContactList>(`/contacts?limit=3&archived=all&q=${encodeURIComponent(digits.replace(/^(90)?0?/, '0'))}`),
    enabled: open && digits.length >= 10,
    staleTime: 30_000,
  });
  const twins = (same.data?.items ?? []).filter((c) => c.id !== contact?.id);

  const save = async () => {
    if (!v.name!.trim()) return setErrors({ name: 'errors.required' });
    setErrors({});
    setBusy(true);
    const body = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'name' || k === 'kind' ? x.trim() : x.trim() || null]));
    try {
      const saved = contact ? await patch<Contact>(`/contacts/${contact.id}`, { ...body, version: contact.version }) : await post<Contact>('/contacts', body);
      void qc.invalidateQueries({ queryKey: ['contacts'] });
      void qc.invalidateQueries({ queryKey: ['contact'] });
      if (contact && saved.links.length) {
        void qc.invalidateQueries({ queryKey: ['customer'] });
        void qc.invalidateQueries({ queryKey: ['customers'] });
        void qc.invalidateQueries({ queryKey: ['building'] });
        void qc.invalidateQueries({ queryKey: ['buildings'] });
      }
      toast.success(contact ? tc('saved') : t('created', { name: saved.name }));
      onSaved?.(saved);
      onOpenChange(false);
    } catch (e) {
      if (e instanceof ApiError && e.body.fields) setErrors(e.body.fields);
      else toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      icon={<UserRoundPlus />}
      title={contact ? t('edit') : t('new')}
      description={contact?.links.length ? t('carryHint') : undefined}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} onClick={save}>
            {contact ? tc('save') : t('create')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('field.name')} error={errors.name} className="sm:col-span-2">
          {(id, d) => <Input id={id} aria-describedby={d} aria-invalid={!!errors.name} value={v.name} onChange={set('name')} autoComplete="off" autoFocus={!contact} />}
        </Field>
        <Field label={t('field.phone')} error={errors.phone}>
          {(id, d) => <Input id={id} aria-describedby={d} aria-invalid={!!errors.phone} value={v.phone} onChange={set('phone')} type="tel" inputMode="tel" dir="ltr" className="text-start rtl:text-end" autoComplete="off" />}
        </Field>
        <Field label={t('field.email')} error={errors.email}>
          {(id, d) => <Input id={id} aria-describedby={d} aria-invalid={!!errors.email} value={v.email} onChange={set('email')} type="email" dir="ltr" className="text-start rtl:text-end" autoComplete="off" />}
        </Field>
        {twins.length > 0 && (
          <p className="text-[0.8125rem] text-warning sm:col-span-2" role="status">
            {t('samePhone')}{' '}
            {twins.map((c, i) => (
              <span key={c.id}>
                {i > 0 && ', '}
                <Link href={`/contacts/${c.id}`} className="font-medium underline">
                  {c.name}
                </Link>
              </span>
            ))}
          </p>
        )}
        <Field label={t('field.kind')} error={errors.kind}>
          {(id, d) => (
            <Select id={id} aria-describedby={d} value={v.kind} onChange={set('kind')}>
              {CONTACT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`kind.${k}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t('field.organization')} hint={t('field.organizationHint')} error={errors.organization}>
          {(id, d) => <Input id={id} aria-describedby={d} value={v.organization} onChange={set('organization')} autoComplete="off" />}
        </Field>
        <Field label={t('field.note')} error={errors.note} className="sm:col-span-2">
          {(id, d) => <Textarea id={id} aria-describedby={d} rows={2} value={v.note} onChange={set('note')} />}
        </Field>
      </div>
    </Dialog>
  );
}
