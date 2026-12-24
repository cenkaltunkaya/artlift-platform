'use client';
import { SUPPLIER_DEPARTMENTS, type SupplierDepartment } from '@artlift/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, UserRound, UserX } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { ContactActions } from '@/components/contacts/contact-actions';
import { useConfirm } from '@/components/confirm';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/field';
import { Card, CardHeader } from '@/components/ui/misc';
import { ApiError, patch, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { displayPhone } from '@/lib/format';
import type { SupplierContact } from '@/lib/stock';

/**
 * Çözüm ortağındaki kişiler (24.12.2026, Cenk): bölüm bölüm (Teknik / Satış / Muhasebe / Yönetim / Diğer), her birinde
 * Ara / WhatsApp / E-posta. Kaldırılan kişi silinmez, arşivlenir.
 */
export function SupplierContacts({ supplierId, contacts, manage }: { supplierId: string; contacts: SupplierContact[]; manage: boolean }) {
  const t = useTranslations('stock.suppliers');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const [editing, setEditing] = useState<SupplierContact | 'new' | null>(null);

  const remove = (c: SupplierContact) =>
    confirm({
      title: t('contact.removeTitle', { name: c.name }),
      description: t('contact.removeText'),
      confirmLabel: t('contact.remove'),
      danger: true,
      run: async () => {
        try {
          await post(`/stock/suppliers/${supplierId}/contacts/${c.id}/archive`, {});
          void qc.invalidateQueries({ queryKey: ['supplier', supplierId] });
          toast.success(t('contact.removed'));
        } catch (e) {
          toast.error(errorText(e));
        }
      },
    });

  return (
    <Card>
      <CardHeader
        title={t('contacts')}
        description={t('contactsHint')}
        actions={
          manage && (
            <Button variant="secondary" size="sm" onClick={() => setEditing('new')}>
              <Plus className="size-4" aria-hidden />
              {t('contact.add')}
            </Button>
          )
        }
      />
      {contacts.length ? (
        <ul className="divide-y divide-line" data-testid="supplier-contacts">
          {contacts.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
              <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-soft text-brand-strong">
                <UserRound className="size-4" />
              </span>
              {/* Telefonda ad tam satır; düğmeler alt satırda (ad kesilmesin). */}
              <span className="min-w-0 flex-1 max-sm:basis-[calc(100%-3rem)]">
                <span className="block truncate font-medium">{c.name}</span>
                <span className="block truncate text-sm text-muted">
                  {[t(`department.${c.department}`), c.phone && displayPhone(c.phone), c.email].filter(Boolean).join(' · ')}
                </span>
              </span>
              <ContactActions name={c.name} phone={c.phone} email={c.email} compact className="max-sm:ms-12" />
              {manage && (
                <span className="flex gap-1 sm:ms-0 max-sm:ms-auto">
                  <Button variant="ghost" size="sm" className="size-10 px-0" onClick={() => setEditing(c)} aria-label={t('contact.editLabel', { name: c.name })}>
                    <Pencil className="size-4" aria-hidden />
                  </Button>
                  <Button variant="ghost" size="sm" className="size-10 px-0 text-danger" onClick={() => remove(c)} aria-label={t('contact.removeLabel', { name: c.name })}>
                    <UserX className="size-4" aria-hidden />
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-5 pb-5 text-sm text-muted">{t('noContacts')}</p>
      )}
      {dialog}
      {editing && <ContactDialog supplierId={supplierId} contact={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </Card>
  );
}

function ContactDialog({ supplierId, contact, onClose }: { supplierId: string; contact?: SupplierContact; onClose: () => void }) {
  const t = useTranslations('stock.suppliers');
  const tc = useTranslations('common');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [name, setName] = useState(contact?.name ?? '');
  const [department, setDepartment] = useState<SupplierDepartment>(contact?.department ?? 'TECHNICAL');
  const [phone, setPhone] = useState(contact?.phone ?? '');
  const [email, setEmail] = useState(contact?.email ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!name.trim()) return setErrors({ name: 'errors.required' });
    setErrors({});
    setBusy(true);
    const body = { name: name.trim(), department, phone: phone.trim() || null, email: email.trim() || null };
    try {
      if (contact) await patch(`/stock/suppliers/${supplierId}/contacts/${contact.id}`, { ...body, version: contact.version });
      else await post(`/stock/suppliers/${supplierId}/contacts`, body);
      void qc.invalidateQueries({ queryKey: ['supplier', supplierId] });
      toast.success(tc('saved'));
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.body.fields) setErrors(e.body.fields);
      else toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      icon={<UserRound />}
      title={contact ? t('contact.edit') : t('contact.add')}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} onClick={save}>
            {tc('save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('contact.name')} error={errors.name}>
          {(id, d) => <Input id={id} aria-describedby={d} aria-invalid={!!errors.name} value={name} onChange={(e) => setName(e.target.value)} autoFocus autoComplete="off" />}
        </Field>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-ink" id="dept-label">
            {t('contact.department')}
          </span>
          <Select aria-labelledby="dept-label" value={department} onChange={(e) => setDepartment(e.target.value as SupplierDepartment)}>
            {SUPPLIER_DEPARTMENTS.map((k) => (
              <option key={k} value={k}>
                {t(`department.${k}`)}
              </option>
            ))}
          </Select>
        </div>
        <Field label={t('field.phone')} error={errors.phone}>
          {(id, d) => <Input id={id} aria-describedby={d} type="tel" inputMode="tel" dir="ltr" className="text-start rtl:text-end" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0532 000 00 00" />}
        </Field>
        <Field label={t('field.email')} error={errors.email}>
          {(id, d) => <Input id={id} aria-describedby={d} aria-invalid={!!errors.email} type="email" dir="ltr" className="text-start rtl:text-end" value={email} onChange={(e) => setEmail(e.target.value)} />}
        </Field>
      </div>
    </Dialog>
  );
}
