'use client';
import { CalendarRange, FileSignature, ScrollText } from 'lucide-react';
import { defaultContractEnd } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { CustomerPicker, type PickedCustomer } from '@/components/quotes/customer-picker';
import { BackLink } from '@/components/registry/back-link';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Textarea } from '@/components/ui/field';
import { Alert, Card, CardHeader, FormSection, PageHeader } from '@/components/ui/misc';
import { allowLeave, useUnsavedGuard } from '@/lib/unsaved';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { normDecimal, todayIso, type ContractDetail, type ContractSettingsView } from '@/lib/quotes';
import type { Elevator, Page } from '@/lib/types';

/** Elle sözleşme: taslak açılır, asansör ve aylık ücretler girilir; sonra "Aktifleştir". */
export default function NewContractPage() {
  const t = useTranslations('contracts.form');
  const router = useRouter();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [customer, setCustomer] = useState<PickedCustomer | null>(null);
  const [start, setStart] = useState(todayIso());
  const [end, setEnd] = useState('');
  const [autoRenew, setAutoRenew] = useState(true);
  const [paymentNote, setPaymentNote] = useState('');
  const [terms, setTerms] = useState<string | null>(null);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Yazılan sözleşme varken sayfadan çıkışta sorulur (denetim 24.12, web-kod-07).
  useUnsavedGuard(!busy && (!!customer || paymentNote !== '' || Object.keys(prices).length > 0));
  const settings = useQuery({ queryKey: ['contract-settings'], queryFn: () => api<ContractSettingsView>('/settings/contracts'), staleTime: 60_000 });
  const elevators = useQuery({
    queryKey: ['elevators', 'of', customer?.id, 'contract'],
    queryFn: () => api<Page<Elevator>>(`/elevators?customerId=${customer!.id}&limit=200`),
    enabled: !!customer,
  });
  // Denetim 24.12.2026 (urun-24): "Sözleşmesiz asansörler"den gelindiğinde cari ve asansörleri seçili gelir
  // (?customer=<id>&elevators=<id,id>); ücretler boş kalır, kullanıcı doldurur.
  const params = useSearchParams();
  const presetCustomer = params.get('customer');
  const presetElevators = params.get('elevators');
  const preset = useQuery({
    queryKey: ['customer', presetCustomer, 'contract-preset'],
    queryFn: () => api<PickedCustomer>(`/customers/${presetCustomer}`),
    enabled: !!presetCustomer,
    staleTime: 60_000,
  });
  const applied = useRef(false);
  useEffect(() => {
    if (applied.current || !preset.data) return;
    applied.current = true;
    setCustomer({ id: preset.data.id, name: preset.data.name, status: preset.data.status, addVat: preset.data.addVat });
  }, [preset.data]);
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || !presetElevators || !elevators.data || customer?.id !== presetCustomer) return;
    seeded.current = true;
    const wanted = new Set(presetElevators.split(','));
    setPrices(Object.fromEntries(elevators.data.items.filter((e) => wanted.has(e.id)).map((e) => [e.id, ''])));
  }, [elevators.data, presetElevators, presetCustomer, customer?.id]);
  const chosen = Object.entries(prices);
  const bad = chosen.some(([, v]) => normDecimal(v) === null);
  const validStart = /^\d{4}-\d{2}-\d{2}$/.test(start);
  const autoEnd = validStart ? defaultContractEnd(start) : '';

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const c = await post<ContractDetail>('/contracts', {
        customerId: customer!.id,
        startDate: start,
        ...(end ? { endDate: end } : {}),
        autoRenew,
        paymentNote: paymentNote.trim(),
        terms: (terms ?? settings.data?.defaultTerms ?? '').trim(),
        elevators: chosen.map(([elevatorId, v]) => ({ elevatorId, monthlyPrice: normDecimal(v) })),
      });
      allowLeave();
      void qc.invalidateQueries({ queryKey: ['contracts'] });
      toast.success(t('saved', { number: c.number }));
      router.replace(`/contracts/${c.id}`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pb-24">
      <BackLink href="/contracts">{t('back')}</BackLink>
      <PageHeader icon={<FileSignature />} title={t('title')} description={t('description')} />
      <div className="flex flex-col gap-5">
        <Card>
          <FormSection icon={<CalendarRange />} title={t('sectionMain')} description={t('sectionMainHint')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5 sm:col-span-2">
                <span className="text-sm font-medium">{t('customer')}</span>
                <CustomerPicker
                  value={customer}
                  onChange={(c) => {
                    setCustomer(c);
                    setPrices({});
                  }}
                />
                {customer?.status === 'PROSPECT' && <Alert tone="warning">{t('prospect')}</Alert>}
              </div>
              <Field label={t('startDate')}>{(id) => <Input id={id} type="date" value={start} onChange={(e) => setStart(e.target.value)} />}</Field>
              <Field label={t('endDate')} hint={autoEnd ? t('endHint', { date: autoEnd }) : undefined}>
                {(id, d) => <Input id={id} aria-describedby={d} type="date" value={end} onChange={(e) => setEnd(e.target.value)} />}
              </Field>
              <div className="sm:col-span-2">
                <Checkbox label={t('autoRenew')} checked={autoRenew} onChange={(e) => setAutoRenew(e.target.checked)} />
              </div>
            </div>
          </FormSection>
          <FormSection icon={<ScrollText />} title={t('sectionTerms')} description={t('sectionTermsHint')}>
            <div className="grid gap-4">
              <Field label={t('paymentNote')}>{(id) => <Input id={id} value={paymentNote} onChange={(e) => setPaymentNote(e.target.value)} />}</Field>
              <Field label={t('terms')}>
                {(id) => <Textarea id={id} rows={4} value={terms ?? settings.data?.defaultTerms ?? ''} onChange={(e) => setTerms(e.target.value)} />}
              </Field>
            </div>
          </FormSection>
        </Card>
        {customer && (
          <Card>
            <CardHeader title={t('elevators')} description={t('elevatorsHint')} />
            {elevators.data?.items.length ? (
              <ul className="divide-y divide-line">
                {elevators.data.items.map((e) => {
                  const on = e.id in prices;
                  return (
                    <li key={e.id} className="flex flex-wrap items-center gap-3 px-5 py-2">
                      <label className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-3">
                        <Checkbox
                          checked={on}
                          onChange={() =>
                            setPrices((p) => {
                              const n = { ...p };
                              if (on) delete n[e.id];
                              else n[e.id] = '';
                              return n;
                            })
                          }
                        />
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium">{e.name}</span>
                          <span className="block truncate text-xs text-muted">
                            <span className="font-mono">{e.code}</span> · {e.building.name}
                          </span>
                        </span>
                      </label>
                      {on && (
                        <Input
                          aria-label={t('priceOf', { name: e.name })}
                          inputMode="decimal"
                          value={prices[e.id]}
                          onChange={(ev) => setPrices((p) => ({ ...p, [e.id]: ev.target.value }))}
                          aria-invalid={prices[e.id] !== '' && normDecimal(prices[e.id]) === null}
                          placeholder={t('monthlyPrice')}
                          className="h-11 w-36! text-end tabular-nums"
                          dir="ltr"
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="px-5 py-4 text-sm text-muted">{elevators.isLoading ? t('loading') : t('noElevators')}</p>
            )}
          </Card>
        )}
        {error && <Alert>{error}</Alert>}
      </div>
      <div className="fixed inset-x-0 bottom-(--tabbar-h) z-20 border-t border-line bg-surface px-4 py-3 backdrop-blur ps-[calc(var(--side-w)+1rem)] flex flex-col items-center [&>*]:w-full [&>*]:max-w-(--page-w)">
        <div className="flex items-center justify-end gap-3">
          {(!customer || bad) && <p className="me-auto text-[0.8125rem] text-muted">{!customer ? t('needCustomer') : t('needPrice')}</p>}
          <Button className="h-12 px-6 text-base" disabled={!customer || bad || !validStart} loading={busy} onClick={save}>
            {t('save')}
          </Button>
        </div>
      </div>
    </div>
  );
}
