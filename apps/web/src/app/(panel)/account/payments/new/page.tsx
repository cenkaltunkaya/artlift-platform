'use client';
import { accountFitsMethod, moneyInputError, PAYMENT_METHODS } from '@artlift/shared';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banknote, Building2, Check, FileUp, Link2, ReceiptText, Search, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useDeferredValue, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { toast } from 'sonner';
import { BalanceText, MoneyInput, useMoney } from '@/components/account/parts';
import { BackLink } from '@/components/registry/back-link';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/field';
import { FormSteps, useWideScreen } from '@/components/ui/accordion';
import { Card, FormActions, FormSection, PageHeader } from '@/components/ui/misc';
import { fieldCustomers, type CashAccount, type Entry, type FieldCustomer, type Payment } from '@/lib/account';
import { api, ApiError, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatPhone } from '@/lib/format';
import { useErrorText } from '@/lib/errors';
import { normDecimal, todayIso, useDay } from '@/lib/quotes';
import { useCan, useMe } from '@/lib/session';
import type { Page } from '@/lib/types';

type Method = (typeof PAYMENT_METHODS)[number];
type CollectContext = {
  customer: { id: string; name: string };
  balance: string;
  receipt?: { phone: string | null; email: string | null; smsEnabled: boolean };
  payerSuggestion?: string | null;
};
const OFFICE_METHODS = PAYMENT_METHODS.filter((m) => m !== 'ONLINE') as Exclude<Method, 'ONLINE'>[];

function CustomerStep({ onPick }: { onPick: (c: FieldCustomer) => void }) {
  const t = useTranslations('account.collect');
  // Bilgisayarda imleç cari aramada başlar (ekran-masaustu-para-05); telefonda klavye kendiliğinden açılmasın.
  const wide = useWideScreen();
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (wide) ref.current?.focus();
  }, [wide]);
  const [q, setQ] = useState('');
  const query = useDeferredValue(q.trim());
  const res = useQuery({ queryKey: ['payments', 'customers', query], queryFn: () => fieldCustomers(query), staleTime: 15_000 });
  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <Input
          ref={ref}
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            // Enter: listedeki ilk cariyi seçer (klavyeyle hızlı giriş).
            const first = res.data?.[0];
            if (e.key === 'Enter' && first) {
              e.preventDefault();
              onPick(first);
            }
          }}
          aria-label={t('searchCustomer')} placeholder={t('searchCustomer')} className="h-12 ps-9" />
      </div>
      <ul className="max-h-80 divide-y divide-line overflow-y-auto rounded-lg border border-line">
        {(res.data ?? []).map((c) => (
          <li key={c.id}>
            <button type="button" onClick={() => onPick(c)} className="flex min-h-14 w-full items-center gap-3 px-3 py-2 text-start hover:bg-canvas">
              <span className="min-w-0 flex-1 truncate font-medium">{c.name}</span>
              <BalanceText value={c.balance} />
            </button>
          </li>
        ))}
        {res.data && res.data.length === 0 && <li className="px-3 py-3 text-sm text-muted">{t('noCustomer')}</li>}
      </ul>
    </div>
  );
}

function NewPayment() {
  const t = useTranslations('account');
  const tc = useTranslations('common');
  const tAll = useTranslations();
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();
  const can = useCan();
  const me = useMe();
  const money = useMoney();
  const day = useDay();
  const errorText = useErrorText();
  const preset = params.get('customer');
  const [customer, setCustomer] = useState<FieldCustomer | null>(null);
  // Seçilen carinin bakiyesi + makbuzun kime gideceği + "ödeyen kişi" önerisi (ekran-masaustu-para-01/-03).
  const ctxId = customer?.id ?? preset;
  const ctx = useQuery({
    queryKey: ['payments', 'context', ctxId],
    queryFn: () => api<CollectContext>(`/payments/collect-context?customerId=${ctxId}`),
    enabled: !!ctxId,
  });
  const receipt = ctx.data?.receipt;
  const receiptTo = [receipt?.phone ? formatPhone(receipt.phone) : '', receipt?.email ?? ''].filter(Boolean).join(' · ');
  const [sendReceipt, setSendReceipt] = useState(true);
  const current = customer ?? (ctx.data ? { ...ctx.data.customer, balance: ctx.data.balance } : null);
  const [method, setMethod] = useState<Exclude<Method, 'ONLINE'>>('CASH');
  const [amount, setAmount] = useState('');
  const [paidOn, setPaidOn] = useState(todayIso());
  const [accountId, setAccountId] = useState('');
  const [payerTyped, setPayerName] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [cheque, setCheque] = useState({ chequeNo: '', dueOn: '', bank: '', drawer: '' });
  const [files, setFiles] = useState<File[]>([]);
  const [manual, setManual] = useState(false);
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // "Ödeyen kişi" carinin yetkilisi / bina yöneticisi adıyla dolu gelir; kullanıcı yazınca onunki geçerlidir.
  const payerName = payerTyped ?? ctx.data?.payerSuggestion ?? '';
  const payerRequired = method === 'CASH' || method === 'CHEQUE';

  const accounts = useQuery({ queryKey: ['cash-accounts'], queryFn: () => api<CashAccount[]>('/cash-accounts'), enabled: can('payment.read') });
  const usable = (accounts.data ?? []).filter((a) => !a.archivedAt && (a.type === 'CASH' || a.type === 'BANK' || (a.type === 'STAFF' && a.user?.id === me.user.id)));
  // Hesap ödeme türüne göre süzülür: nakit kasaya, havale/kart bankaya (sunucu da denetler). Tek uygun hesap kendiliğinden seçilir.
  const targets = usable.filter((a) => accountFitsMethod(method, a.type));
  const preferred = targets.length === 1 ? targets[0] : targets.find((a) => a.isDefault);
  const chosenAccount = targets.some((a) => a.id === accountId) ? accountId : (preferred?.id ?? '');

  // Elle eşleştirme: carinin açık borçları (en eski önce).
  const entries = useQuery({
    queryKey: ['account', 'entries', current?.id],
    queryFn: () => api<Page<Entry>>(`/account/entries?customerId=${current!.id}&limit=200`),
    enabled: manual && !!current && can('account.read'),
  });
  const debitIds = (entries.data?.items ?? []).filter((e) => e.direction === 'DEBIT' && !e.reversedById && e.kind !== 'REVERSAL').map((e) => e.id).slice(0, 40);
  const details = useQueries({ queries: debitIds.map((id) => ({ queryKey: ['account', 'entry', id], queryFn: () => api<Entry>(`/account/entries/${id}`) })) });
  const open = details
    .map((d) => d.data)
    .filter((e): e is Entry => !!e && Number(e.openAmount ?? 0) > 0)
    .sort((a, b) => a.entryDate.localeCompare(b.entryDate));

  // Cari seçilince imleç tutara geçer; tek satırlık alanlarda Enter (her yerde Ctrl+Enter) kaydeder (ekran-masaustu-para-05).
  const wide = useWideScreen();
  const amountRef = useRef<HTMLInputElement>(null);
  const currentId = current?.id;
  useEffect(() => {
    if (wide && currentId) amountRef.current?.focus();
  }, [wide, currentId]);
  const saveRef = useRef<() => void>(() => {});
  const onEnter = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    const el = e.target as HTMLElement;
    const single = el instanceof HTMLInputElement && ['text', 'date', 'search', ''].includes(el.type) && !el.closest('[data-no-enter]');
    if (e.ctrlKey || e.metaKey || single) {
      e.preventDefault();
      saveRef.current();
    }
  };
  const amountValue = normDecimal(amount);
  const amountOk = !!amountValue && !moneyInputError(amount);

  const save = async () => {
    if (busy) return;
    if (!current) return setErrors({ customerId: 'errors.customer_required' });
    const local: Record<string, string> = {};
    const amountError = moneyInputError(amount);
    if (amountError) local.amount = amountError;
    // Nakit ve çekte hesap seçilmezse sunucu merkez kasaya yazar; havale/kartta banka seçimi zorunlu.
    if (!chosenAccount && (method === 'TRANSFER' || method === 'CARD')) local.cashAccountId = targets.length ? 'errors.required' : 'errors.payment_account_mismatch';
    if (payerRequired && payerName.trim().length < 2) local.payerName = 'errors.required';
    for (const [entryId, v] of Object.entries(alloc)) {
      const err = moneyInputError(v);
      if (manual && err) local[`alloc_${entryId}`] = err;
    }
    if (Object.keys(local).length) return setErrors(local);
    setBusy(true);
    setErrors({});
    try {
      const body = {
        customerId: current.id,
        amount: normDecimal(amount) ?? amount,
        method,
        paidOn,
        cashAccountId: chosenAccount || undefined,
        payerName,
        note,
        sendReceipt: sendReceipt && !!receiptTo,
        ...(method === 'CHEQUE' ? { cheque } : {}),
        allocations: manual
          ? Object.entries(alloc)
              .map(([entryId, v]) => ({ entryId, amount: normDecimal(v) ?? '' }))
              .filter((a) => a.amount && Number(a.amount) > 0)
          : [],
      };
      const p = await post<Payment>('/payments', body);
      for (const f of files) {
        const fd = new FormData();
        fd.append('file', f);
        await api(`/payments/${p.id}/files`, { method: 'POST', form: fd }).catch((e) => toast.error(errorText(e)));
      }
      void qc.invalidateQueries({ queryKey: ['account'] });
      void qc.invalidateQueries({ queryKey: ['cash-accounts'] });
      toast.success(t('payments.saved', { number: p.number }), { action: { label: t('payments.newAnother'), onClick: () => router.push('/account/payments/new') } });
      router.push(`/account/payments/${p.id}`);
    } catch (e) {
      if (e instanceof ApiError && e.body.fields) {
        const f: Record<string, string> = {};
        for (const [k, v] of Object.entries(e.body.fields)) f[k.replace(/^cheque\./, 'cheque_')] = v;
        setErrors(f);
      } else toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  saveRef.current = () => void save();
  return (
    <div className="flex flex-col gap-4">
      <div>
        <BackLink href="/account/payments">{t('payments.title')}</BackLink>
        <PageHeader icon={<ReceiptText />} title={t('payments.new')} description={t('payments.newText')} />
      </div>
      <Card>
        {/* Telefonda adım adım: cari → tutar → borçlara dağıtım (Cenk 20.12); geniş ekranda tek sayfa. */}
        <FormSteps
          validate={(_, step) => {
            if (step === 'pay-customer') return !!current || t('collect.pickCustomer');
            if (step === 'pay-amount') {
              const local: Record<string, string> = {};
              const amountError = moneyInputError(amount);
              if (amountError) local.amount = amountError;
              if (!chosenAccount && (method === 'TRANSFER' || method === 'CARD')) local.cashAccountId = targets.length ? 'errors.required' : 'errors.payment_account_mismatch';
              setErrors(local);
              return Object.keys(local).length === 0;
            }
            return true;
          }}
        >
        <FormSection id="pay-customer" icon={<Building2 />} title={t('collect.customer')} description={t('payments.customerHint')}>
          {current ? (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line p-3">
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{current.name}</span>
                <span className="text-sm text-muted">
                  {t('collect.balance')}: <BalanceText value={current.balance} />
                </span>
              </span>
              <Button variant="ghost" size="sm" onClick={() => { setCustomer(null); router.replace('/account/payments/new'); setAlloc({}); setPayerName(null); }}>
                <X className="size-4" aria-hidden />
                {t('collect.change')}
              </Button>
            </div>
          ) : (
            <>
              <CustomerStep onPick={setCustomer} />
              {errors.customerId && <p role="alert" className="mt-1 text-[13px] text-danger">{t('collect.pickCustomer')}</p>}
            </>
          )}
        </FormSection>

        <FormSection id="pay-amount" icon={<Banknote />} title={t('payments.sectionAmount')} description={t('payments.sectionAmountHint')}>
          <div className="flex flex-col gap-4" onKeyDown={onEnter}>
            <div role="radiogroup" aria-label={t('payments.method')} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {OFFICE_METHODS.map((m) => (
                <label key={m} className={cn('flex h-11 cursor-pointer items-center justify-center rounded-lg border text-sm font-medium', method === m ? 'border-brand bg-brand-soft text-brand-strong ring-1 ring-brand' : 'border-line hover:border-muted/50')}>
                  <input type="radio" className="sr-only" checked={method === m} onChange={() => setMethod(m)} />
                  {t(`method.${m}`)}
                </label>
              ))}
            </div>
            {/* 24.12.2026 denetim (ekran-masaustu-para-17): hesap adı kesilmesin diye üçüncü sütun daha geniş. */}
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.6fr)]">
              <Field label={t('payments.amount')} required error={errors.amount}>
                {(id, d) => <MoneyInput ref={amountRef} id={id} name="amount" aria-required aria-describedby={d} aria-invalid={!!errors.amount} value={amount} onChange={(e) => setAmount(e.target.value)} formatOnBlur={setAmount} />}
              </Field>
              <Field label={t('payments.date')} error={errors.paidOn}>
                {(id, d) => <Input id={id} aria-describedby={d} type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />}
              </Field>
              <Field label={t('payments.account')} required={method === 'TRANSFER' || method === 'CARD'} error={errors.cashAccountId}>
                {(id, d) => (
                  <Select id={id} aria-describedby={d} aria-invalid={!!errors.cashAccountId} value={chosenAccount} onChange={(e) => setAccountId(e.target.value)}>
                    {!chosenAccount && <option value="">{targets.length ? t('payments.pickAccount') : t('payments.noAccountForMethod')}</option>}
                    {targets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('payments.payerName')} required={payerRequired} hint={payerRequired ? undefined : t('payments.payerOptionalHint')} error={errors.payerName}>
                {(id, d) => <Input id={id} aria-describedby={d} aria-invalid={!!errors.payerName} aria-required={payerRequired} value={payerName} onChange={(e) => setPayerName(e.target.value)} />}
              </Field>
              <Field label={tc('notes')} error={errors.note}>
                {(id, d) => <Textarea id={id} aria-describedby={d} rows={1} value={note} onChange={(e) => setNote(e.target.value)} />}
              </Field>
            </div>
            {method === 'CHEQUE' && (
              <div className="grid gap-4 rounded-lg border border-line p-3 sm:grid-cols-2">
                <Field label={t('cheque.no')} error={errors.cheque_chequeNo}>
                  {(id, d) => <Input id={id} aria-describedby={d} aria-invalid={!!errors.cheque_chequeNo} value={cheque.chequeNo} onChange={(e) => setCheque({ ...cheque, chequeNo: e.target.value })} />}
                </Field>
                <Field label={t('cheque.dueOn')} error={errors.cheque_dueOn}>
                  {(id, d) => <Input id={id} aria-describedby={d} type="date" value={cheque.dueOn} onChange={(e) => setCheque({ ...cheque, dueOn: e.target.value })} />}
                </Field>
                <Field label={t('cheque.bank')}>{(id) => <Input id={id} value={cheque.bank} onChange={(e) => setCheque({ ...cheque, bank: e.target.value })} />}</Field>
                <Field label={t('cheque.drawer')}>{(id) => <Input id={id} value={cheque.drawer} onChange={(e) => setCheque({ ...cheque, drawer: e.target.value })} />}</Field>
              </div>
            )}
            {(method === 'TRANSFER' || method === 'CARD' || method === 'CHEQUE') && (
              <Field label={t('payments.receiptFile')} hint={t('payments.receiptFileHint')}>
                {(id, d) => (
                  <label htmlFor={id} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-dashed border-line px-3 py-2 text-sm hover:border-brand">
                    <FileUp className="size-4 text-brand" aria-hidden />
                    {files.length ? files.map((f) => f.name).join(', ') : t('payments.pickFile')}
                    <input id={id} aria-describedby={d} type="file" accept="image/*,application/pdf" multiple className="sr-only" onChange={(e) => setFiles(Array.from(e.target.files ?? []).slice(0, 3))} />
                  </label>
                )}
              </Field>
            )}
            {current && ctx.data?.receipt && (
              <div data-testid="receipt-notice" className="rounded-lg border border-line bg-canvas/50 px-3 py-2.5">
                {receiptTo ? (
                  <>
                    <Checkbox label={t('payments.sendReceipt')} checked={sendReceipt} onChange={(e) => setSendReceipt(e.target.checked)} />
                    <p className="ms-7 mt-1 text-[13px] text-muted">{sendReceipt ? t('payments.sendReceiptTo', { to: receiptTo }) : t('payments.sendReceiptOff')}</p>
                  </>
                ) : (
                  <p className="text-[13px] text-muted">{t('payments.sendReceiptNone')}</p>
                )}
              </div>
            )}
          </div>
        </FormSection>

        {can('account.read') && (
          <FormSection id="pay-alloc" icon={<Link2 />} title={t('payments.sectionAlloc')} description={t('payments.sectionAllocHint')}>
            <div className="flex flex-col gap-3">
              <div role="radiogroup" aria-label={t('payments.sectionAlloc')} className="grid grid-cols-2 gap-2 sm:max-w-md">
                {[false, true].map((m) => (
                  <label key={String(m)} className={cn('flex h-11 cursor-pointer items-center justify-center rounded-lg border text-sm font-medium', manual === m ? 'border-brand bg-brand-soft text-brand-strong ring-1 ring-brand' : 'border-line')}>
                    <input type="radio" className="sr-only" checked={manual === m} onChange={() => setManual(m)} />
                    {m ? t('payments.allocManual') : t('payments.allocAuto')}
                  </label>
                ))}
              </div>
              {manual &&
                (!current ? (
                  <p className="text-sm text-muted">{t('payments.pickCustomerFirst')}</p>
                ) : open.length === 0 ? (
                  <p className="text-sm text-muted">{entries.isLoading || details.some((d) => d.isLoading) ? tc('loading') : t('payments.noOpenDebt')}</p>
                ) : (
                  <ul className="divide-y divide-line rounded-lg border border-line">
                    {open.map((e) => (
                      <li key={e.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center">
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-medium">{e.description}</span>
                          <span className="text-xs text-muted">
                            {e.number} · {day(e.entryDate)} · {t('payments.openAmount', { amount: money(e.openAmount!) })}
                          </span>
                        </span>
                        <span className="flex flex-col gap-1 sm:w-36">
                          <MoneyInput aria-label={t('payments.allocFor', { number: e.number })} aria-invalid={!!errors[`alloc_${e.id}`]} value={alloc[e.id] ?? ''} onChange={(ev) => setAlloc({ ...alloc, [e.id]: ev.target.value })} />
                          {errors[`alloc_${e.id}`] && (
                            <span role="alert" className="text-[13px] text-danger">
                              {tAll(errors[`alloc_${e.id}`]!)}
                            </span>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                ))}
            </div>
          </FormSection>
        )}
        <FormActions>
          {amountOk && (
            <span data-testid="will-collect" className="me-auto text-sm font-medium tabular-nums">
              {t('payments.willCollect', { amount: money(amountValue!) })}
            </span>
          )}
          <Button onClick={save} loading={busy} disabled={!current} title={t('payments.enterHint')}>
            <Check className="size-4" aria-hidden />
            {t('payments.save')}
          </Button>
        </FormActions>
        </FormSteps>
      </Card>
    </div>
  );
}

export default function NewPaymentPage() {
  return (
    <Suspense>
      <NewPayment />
    </Suspense>
  );
}
