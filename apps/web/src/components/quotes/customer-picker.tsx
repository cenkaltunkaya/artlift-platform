'use client';
import { useQuery } from '@tanstack/react-query';
import { Search, UserPlus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useDeferredValue, useState } from 'react';
import { ProspectBadge } from '@/components/quotes/badges';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input } from '@/components/ui/field';
import { api, ApiError, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useCan } from '@/lib/session';
import type { Customer, Page } from '@/lib/types';

/** Seçilen cari; varsayılan tevkifat yeni teklife ön değer olarak gelir. */
export type PickedCustomer = Pick<Customer, 'id' | 'name' | 'status' | 'addVat'> & { defaultWithholdingTenths?: number };

/** Cari seçimi (müşteri ve aday cariler birlikte aranır) + hızlı "Aday müşteri" kaydı (ad + telefon). */
export function CustomerPicker({ value, onChange, disabled }: { value: PickedCustomer | null; onChange: (c: PickedCustomer | null) => void; disabled?: boolean }) {
  const t = useTranslations('quotes.customerPicker');
  const can = useCan();
  const errorText = useErrorText();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  // Aday için SMS varsayılan kapalı: kullanıcı görmeden müşteriye mesaj gitmesin.
  const [sms, setSms] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const query = useDeferredValue(q.trim());
  const results = useQuery({
    queryKey: ['customers', 'pick', query],
    queryFn: () => api<Page<Customer>>(`/customers?customerStatus=all&limit=12${query ? `&q=${encodeURIComponent(query)}` : ''}`),
    enabled: open && !value,
    staleTime: 15_000,
  });

  const createProspect = async () => {
    setBusy(true);
    setErrors({});
    setFormError('');
    try {
      const c = await post<Customer>('/customers', { name: name.trim(), phone: phone.trim(), status: 'PROSPECT', smsEnabled: sms });
      onChange({ id: c.id, name: c.name, status: c.status, addVat: c.addVat, defaultWithholdingTenths: c.defaultWithholdingTenths });
      setDialog(false);
      setName('');
      setPhone('');
      setSms(false);
    } catch (e) {
      if (e instanceof ApiError && e.body.fields && Object.keys(e.body.fields).length) setErrors(e.body.fields);
      else setFormError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (value) {
    return (
      <div className="flex min-h-12 items-center gap-3 rounded-lg border border-line bg-canvas/50 px-3 py-2">
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{value.name}</span>
          <ProspectBadge status={value.status} className="mt-0.5" />
        </span>
        {!disabled && (
          <Button variant="ghost" size="sm" onClick={() => onChange(null)} aria-label={t('change')}>
            <X className="size-4" aria-hidden />
            {t('change')}
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            type="search"
            value={q}
            aria-label={t('search')}
            placeholder={t('search')}
            onFocus={() => setOpen(true)}
            onChange={(e) => {
              setQ(e.target.value);
              setOpen(true);
            }}
            className="h-12 ps-9 sm:h-10"
            autoComplete="off"
            disabled={disabled}
          />
        </div>
        {can('customer.create') && (
          <Button variant="secondary" className="h-12 sm:h-10" onClick={() => setDialog(true)} disabled={disabled}>
            <UserPlus className="size-4" aria-hidden />
            {t('newProspect')}
          </Button>
        )}
      </div>
      {open && (
        <div className="rounded-lg border border-line">
          {results.isLoading ? (
            <p className="px-3 py-3 text-sm text-muted">{t('loading')}</p>
          ) : !results.data?.items.length ? (
            <p className="px-3 py-3 text-sm text-muted">{t('noResults')}</p>
          ) : (
            <ul className="max-h-72 divide-y divide-line overflow-y-auto">
              {results.data.items.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onChange({ id: c.id, name: c.name, status: c.status, addVat: c.addVat, defaultWithholdingTenths: c.defaultWithholdingTenths });
                      setQ('');
                      setOpen(false);
                    }}
                    className="flex min-h-12 w-full items-center gap-3 px-3 py-2 text-start hover:bg-canvas focus-visible:bg-canvas focus-visible:outline-none"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{c.name}</span>
                      <span className="block truncate text-xs text-muted">{[c.code, c.contactName, t('counts', { buildings: c.buildingCount, elevators: c.elevatorCount })].filter(Boolean).join(' · ')}</span>
                    </span>
                    <ProspectBadge status={c.status} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <Dialog
        open={dialog}
        onOpenChange={setDialog}
        title={t('prospectTitle')}
        description={t('prospectText')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialog(false)}>
              {t('cancel')}
            </Button>
            <Button loading={busy} disabled={name.trim().length < 2 || phone.replace(/\D/g, '').length < 10} onClick={createProspect}>
              {t('prospectSave')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <Field label={t('prospectName')} error={errors.name}>
            {(id, d) => <Input id={id} aria-describedby={d} aria-invalid={!!errors.name} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />}
          </Field>
          <Field label={t('prospectPhone')} error={errors.phone}>
            {(id, d) => <Input id={id} aria-describedby={d} aria-invalid={!!errors.phone} value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" dir="ltr" className="text-start rtl:text-end" placeholder="0532 000 00 00" />}
          </Field>
          <div className="flex flex-col gap-1">
            <Checkbox label={t('prospectSms')} checked={sms} onChange={(e) => setSms(e.target.checked)} />
            <p className="ps-7 text-[0.8125rem] text-muted">{t('prospectSmsHint')}</p>
          </div>
          {formError && <p className="text-sm text-danger" role="alert">{formError}</p>}
        </div>
      </Dialog>
    </div>
  );
}
