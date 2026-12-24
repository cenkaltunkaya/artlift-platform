'use client';
import { SUPPLIER_KINDS } from '@artlift/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Factory } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { ApiError, patch, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import type { Supplier, SupplierDetail } from '@/lib/stock';

// Kişiler kartta bölüm bölüm eklenir (24.12.2026); eski tek "yetkili kişi" alanı formdan kalktı.
const FIELDS = ['phone', 'email', 'district', 'website', 'taxOffice', 'taxNumber'] as const;
const LTR = new Set<string>(['email', 'phone', 'taxNumber', 'website', 'iban']);

/**
 * Yeni çözüm ortağı (tedarikçi kartı) / düzenleme penceresi (kısa form). Yalnız ad zorunlu; kartı olmayan bir addan açılınca ad dolu gelir.
 */
export function SupplierDialog({
  open,
  onOpenChange,
  supplier,
  initialName,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  supplier?: Supplier;
  initialName?: string;
  onSaved?: (s: SupplierDetail) => void;
}) {
  const t = useTranslations('stock.suppliers');
  const tc = useTranslations('common');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [v, setV] = useState<Record<string, string>>(() => ({
    name: supplier?.name ?? initialName ?? '',
    kind: supplier?.kind ?? 'SUPPLIER',
    district: supplier?.district ?? '',
    website: supplier?.website ?? '',
    iban: supplier?.iban ?? '',
    phone: supplier?.phone ?? '',
    email: supplier?.email ?? '',
    taxOffice: supplier?.taxOffice ?? '',
    taxNumber: supplier?.taxNumber ?? '',
    address: supplier?.address ?? '',
    note: supplier?.note ?? '',
  }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: { target: { value: string } }) => setV((cur) => ({ ...cur, [k]: e.target.value }));

  const save = async () => {
    if (!v.name!.trim()) return setErrors({ name: 'errors.required' });
    setErrors({});
    setBusy(true);
    const body = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'name' ? x.trim() : x.trim() || null]));
    try {
      const saved = supplier ? await patch<SupplierDetail>(`/stock/suppliers/${supplier.id}`, { ...body, version: supplier.version }) : await post<SupplierDetail>('/stock/suppliers', body);
      void qc.invalidateQueries({ queryKey: ['suppliers'] });
      void qc.invalidateQueries({ queryKey: ['supplier'] });
      void qc.invalidateQueries({ queryKey: ['material-suppliers'] });
      if (supplier && saved.name !== supplier.name) {
        void qc.invalidateQueries({ queryKey: ['purchase-orders'] });
        void qc.invalidateQueries({ queryKey: ['materials'] });
      }
      toast.success(supplier ? tc('saved') : t('created', { name: saved.name }));
      onSaved?.(saved);
      onOpenChange(false);
    } catch (e) {
      if (e instanceof ApiError && e.body.fields) setErrors(e.body.fields);
      else if (e instanceof ApiError && e.body.code === 'SUPPLIER_NAME_TAKEN') setErrors({ name: 'errors.supplier_name_taken' });
      else toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      icon={<Factory />}
      title={supplier ? t('edit') : t('new')}
      description={supplier ? t('renameHint') : undefined}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} onClick={save}>
            {supplier ? tc('save') : t('create')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('field.name')} error={errors.name} className="sm:col-span-2">
          {(id, d) => <Input id={id} aria-describedby={d} aria-invalid={!!errors.name} value={v.name} onChange={set('name')} autoComplete="off" autoFocus={!supplier} />}
        </Field>
        <Field label={t('field.kind')} error={errors.kind} className="sm:col-span-2">
          {(id, d) => (
            <Select id={id} aria-describedby={d} value={v.kind} onChange={set('kind')}>
              {SUPPLIER_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`kind.${k}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {FIELDS.map((k) => (
          <Field key={k} label={t(`field.${k}`)} error={errors[k]}>
            {(id, d) => (
              <Input
                id={id}
                aria-describedby={d}
                aria-invalid={!!errors[k]}
                value={v[k]}
                onChange={set(k)}
                autoComplete="off"
                type={k === 'email' ? 'email' : k === 'phone' ? 'tel' : 'text'}
                inputMode={k === 'phone' || k === 'taxNumber' ? 'tel' : k === 'website' ? 'url' : undefined}
                dir={LTR.has(k) ? 'ltr' : undefined}
                className={LTR.has(k) ? 'text-start rtl:text-end' : undefined}
              />
            )}
          </Field>
        ))}
        <Field label={t('field.iban')} error={errors.iban} className="sm:col-span-2">
          {(id, d) => <Input id={id} aria-describedby={d} aria-invalid={!!errors.iban} value={v.iban} onChange={set('iban')} autoComplete="off" dir="ltr" className="text-start font-mono rtl:text-end" placeholder="TR00 0000 0000 0000 0000 0000 00" />}
        </Field>
        <Field label={t('field.address')} error={errors.address} className="sm:col-span-2">
          {(id, d) => <Textarea id={id} aria-describedby={d} rows={2} value={v.address} onChange={set('address')} />}
        </Field>
        <Field label={t('field.note')} error={errors.note} className="sm:col-span-2">
          {(id, d) => <Textarea id={id} aria-describedby={d} rows={2} value={v.note} onChange={set('note')} />}
        </Field>
      </div>
    </Dialog>
  );
}
