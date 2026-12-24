'use client';
import { moneyInputError } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Banknote, CheckCircle2, CloudUpload, FileDown, HandCoins, Search, UserRound, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useDeferredValue, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { BalanceText, MoneyInput, useMoney } from '@/components/account/parts';
import { BackLink } from '@/components/registry/back-link';
import { Button, LinkButton } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Card, EmptyState, Skeleton } from '@/components/ui/misc';
import { clearCollectDraft, fieldCustomers, loadCollectDraft, saveCollectDraft, submitPayment, type CollectDraft, type CreatedPayment, type FieldCustomer } from '@/lib/account';
import { api, ApiError } from '@/lib/api';
import { fetchFault } from '@/lib/faults';
import { fetchMaintenance } from '@/lib/maintenance';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { normDecimal } from '@/lib/quotes';
import { newClientId } from '@/lib/work-orders';
import { PdfButton } from '@/components/pdf-actions';

function PickCustomer({ onPick }: { onPick: (c: FieldCustomer) => void }) {
  const t = useTranslations('account.collect');
  const [q, setQ] = useState('');
  const query = useDeferredValue(q.trim());
  const res = useQuery({ queryKey: ['payments', 'field-customers', query], queryFn: () => fieldCustomers(query), staleTime: 30_000 });
  return (
    <Card>
      <div className="border-b border-line p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-5 -translate-y-1/2 text-muted" aria-hidden />
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('searchCustomer')} aria-label={t('searchCustomer')} className="h-12 ps-10 text-base" />
        </div>
      </div>
      {res.isLoading ? (
        <Skeleton className="m-4 h-32" />
      ) : !res.data?.length ? (
        <EmptyState title={t('noCustomer')} description={t('noCustomerText')} />
      ) : (
        <ul className="divide-y divide-line">
          {res.data.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => onPick(c)} className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-start active:bg-canvas">
                <span className="min-w-0 flex-1 truncate font-medium">{c.name}</span>
                <BalanceText value={c.balance} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Collect() {
  const t = useTranslations('account.collect');
  const ta = useTranslations('account');
  const params = useSearchParams();
  const qc = useQueryClient();
  const money = useMoney();
  const errorText = useErrorText();
  const maintenanceId = params.get('maintenanceId') ?? undefined;
  const faultId = params.get('faultId') ?? undefined;
  const presetCustomer = params.get('customerId') ?? undefined;
  const ctxKey = maintenanceId ? `m.${maintenanceId}` : faultId ? `f.${faultId}` : presetCustomer ? `c.${presetCustomer}` : null;
  const ctx = useQuery({
    queryKey: ['payments', 'context', ctxKey],
    queryFn: async () => {
      const p = new URLSearchParams();
      if (maintenanceId) p.set('maintenanceId', maintenanceId);
      else if (faultId) p.set('faultId', faultId);
      else if (presetCustomer) p.set('customerId', presetCustomer);
      const r = await api<{ customer: { id: string; name: string }; balance: string }>(`/payments/collect-context?${p}`);
      return { ...r.customer, balance: r.balance } as FieldCustomer;
    },
    enabled: !!ctxKey,
    retry: false,
  });
  // Ödeyen çoğu zaman bina yöneticisidir: bakım/arızadan gelindiyse adı tek dokunuşla doldurulur (denetim 24.12.2026,
  // ekran-telefon-07). Kendiliğinden yazılmaz: makbuza yanlış ad geçmesin, teknisyen bilerek seçsin.
  const site = useQuery({
    queryKey: faultId ? ['faults', faultId] : ['maintenance', maintenanceId],
    queryFn: async (): Promise<{ elevator: { building: { managerName?: string | null } } }> => (faultId ? fetchFault(faultId) : fetchMaintenance(maintenanceId!)),
    enabled: !!(faultId || maintenanceId),
    retry: false,
  });
  const managerName = site.data?.elevator.building.managerName?.trim() || null;
  const [picked, setPicked] = useState<FieldCustomer | null>(null);
  const customer = picked ?? ctx.data ?? null;
  const draftCtx = customer ? `${ctxKey ?? 'c'}.${customer.id}` : null;

  const fresh = (): CollectDraft => ({ amount: '', method: 'CASH', payerName: '', chequeNo: '', dueOn: '', bank: '', clientId: newClientId() });
  const [d, setD] = useState<CollectDraft>(fresh);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ queued: true } | { queued: false; payment: CreatedPayment } | null>(null);

  // Taslak: telefonda saklanır; çekim yokken veya ekran kapanırsa yazılan kaybolmaz.
  useEffect(() => {
    if (!draftCtx || loadedFor === draftCtx) return;
    const saved = loadCollectDraft(draftCtx);
    setD({ ...fresh(), ...(saved ?? {}) });
    setLoadedFor(draftCtx);
  }, [draftCtx, loadedFor]);
  useEffect(() => {
    if (draftCtx && loadedFor === draftCtx) saveCollectDraft(draftCtx, d);
  }, [d, draftCtx, loadedFor]);

  const set = (p: Partial<CollectDraft>) => setD((x) => ({ ...x, ...p }));

  const submit = async () => {
    if (!customer) return;
    const amount = normDecimal(d.amount);
    const e: Record<string, string> = {};
    const amountError = moneyInputError(d.amount);
    if (amountError) e.amount = amountError;
    else if (!amount || Number(amount) <= 0) e.amount = 'errors.amount_positive';
    if (d.payerName.trim().length < 2) e.payerName = 'errors.required';
    if (d.method === 'CHEQUE' && !d.chequeNo.trim()) e.chequeNo = 'errors.required';
    if (d.method === 'CHEQUE' && !d.dueOn) e.dueOn = 'errors.required';
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const r = await submitPayment({
        clientId: d.clientId,
        customerName: customer.name,
        body: {
          customerId: customer.id,
          amount: amount!,
          method: d.method,
          payerName: d.payerName.trim(),
          ...(d.method === 'CHEQUE' ? { cheque: { chequeNo: d.chequeNo.trim(), dueOn: d.dueOn, bank: d.bank.trim() } } : {}),
          ...(maintenanceId ? { maintenanceId } : {}),
          ...(faultId ? { faultId } : {}),
        },
      });
      if (draftCtx) clearCollectDraft(draftCtx);
      setDone(r);
      void qc.invalidateQueries({ queryKey: ['payments'] });
    } catch (err) {
      if (err instanceof ApiError && err.body.fields) {
        const f: Record<string, string> = {};
        for (const [k, v] of Object.entries(err.body.fields)) f[k.replace(/^cheque\./, '')] = v;
        setErrors(f);
      } else toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const back = maintenanceId ? `/field/${maintenanceId}` : faultId ? `/field/faults/${faultId}` : '/field/payments';

  if (done) {
    return (
      <div className="flex flex-col gap-4">
        <Card className="flex flex-col items-center gap-3 p-6 text-center">
          {done.queued ? <CloudUpload className="size-12 text-warning" aria-hidden /> : <CheckCircle2 className="size-12 text-success" aria-hidden />}
          <p className="text-lg font-semibold" role="status">
            {done.queued ? t('queued') : t('saved', { number: done.payment.number })}
          </p>
          {!done.queued && <p className="text-sm text-muted">{done.payment.receiptSmsSent ? t('smsSent') : t('smsNotSent')}</p>}
          {!done.queued && (
            <PdfButton className="h-12 w-full" url={`/api/v1/payments/${done.payment.id}/receipt.pdf`} filename={`${done.payment.number}-makbuz.pdf`} label={t('receipt')} icon={<FileDown className="size-5" aria-hidden />} />
          )}
          <LinkButton href="/field/payments" className="h-12 w-full">
            {t('toMine')}
          </LinkButton>
          <Link href={back} className="text-sm text-brand hover:underline">
            {t('back')}
          </Link>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 pb-28">
      <div>
        <BackLink href={back}>{ta('field.title')}</BackLink>
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <HandCoins className="size-6 text-brand" aria-hidden />
          {t('title')}
        </h1>
      </div>
      {ctxKey && ctx.isLoading ? (
        <Skeleton className="h-40" />
      ) : !customer ? (
        <PickCustomer onPick={setPicked} />
      ) : (
        <>
          <Card className="flex items-center gap-3 p-4">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-base font-semibold">{customer.name}</span>
              <span className="text-sm text-muted">{t('balance')}</span>
              <span className="block">
                <BalanceText value={customer.balance} size="lg" />
              </span>
            </span>
            {(!ctxKey || picked) && (
              <Button variant="ghost" size="sm" onClick={() => setPicked(null)} aria-label={t('change')}>
                <X className="size-4" aria-hidden />
                {t('change')}
              </Button>
            )}
          </Card>
          <Card className="flex flex-col gap-5 p-4">
            <Field label={t('amount')} error={errors.amount}>
              {(id, dd) => <MoneyInput id={id} aria-describedby={dd} aria-invalid={!!errors.amount} value={d.amount} onChange={(e) => set({ amount: e.target.value })} className="h-14 text-2xl font-semibold" placeholder="0,00" />}
            </Field>
            {Number(customer.balance) > 0 && !d.amount && (
              // Tam genişlikte büyük düğme (denetim 24.12.2026, ekran-telefon-15): ince yazıya basarken tutar kutusu açılıyordu.
              <Button variant="secondary" className="-mt-2 h-12 w-full text-base" onClick={() => set({ amount: customer.balance.replace('.', ',') })}>
                {t('fillBalance', { amount: money(customer.balance) })}
              </Button>
            )}
            <div role="radiogroup" aria-label={t('method')} className="grid grid-cols-2 gap-2">
              {(['CASH', 'CHEQUE'] as const).map((m) => (
                <label key={m} className={cn('flex h-14 cursor-pointer items-center justify-center gap-2 rounded-xl border text-base font-medium', d.method === m ? 'border-brand bg-brand-soft text-brand-strong ring-2 ring-brand' : 'border-line')}>
                  <input type="radio" className="sr-only" checked={d.method === m} onChange={() => set({ method: m })} />
                  <Banknote className="size-5" aria-hidden />
                  {ta(`method.${m}`)}
                </label>
              ))}
            </div>
            <Field label={t('payerName')} error={errors.payerName}>
              {(id, dd) => <Input id={id} aria-describedby={dd} aria-invalid={!!errors.payerName} value={d.payerName} onChange={(e) => set({ payerName: e.target.value })} className="h-12 text-base" autoComplete="name" />}
            </Field>
            {managerName && !picked && !d.payerName.trim() && (
              <Button variant="secondary" className="-mt-2 h-12 w-full justify-start text-base" onClick={() => set({ payerName: managerName })}>
                <UserRound className="size-5 shrink-0" aria-hidden />
                <span className="truncate">{t('payerManager', { name: managerName })}</span>
              </Button>
            )}
            {d.method === 'CHEQUE' && (
              <div className="grid gap-4 rounded-xl border border-line p-3">
                <Field label={ta('cheque.no')} error={errors.chequeNo}>
                  {(id, dd) => <Input id={id} aria-describedby={dd} aria-invalid={!!errors.chequeNo} value={d.chequeNo} onChange={(e) => set({ chequeNo: e.target.value })} className="h-12" inputMode="numeric" />}
                </Field>
                <Field label={ta('cheque.dueOn')} error={errors.dueOn}>
                  {(id, dd) => <Input id={id} aria-describedby={dd} aria-invalid={!!errors.dueOn} type="date" value={d.dueOn} onChange={(e) => set({ dueOn: e.target.value })} className="h-12" />}
                </Field>
                <Field label={ta('cheque.bank')}>{(id) => <Input id={id} value={d.bank} onChange={(e) => set({ bank: e.target.value })} className="h-12" />}</Field>
              </div>
            )}
          </Card>
          <div className="fixed inset-x-0 bottom-(--tabbar-h) z-20 border-t border-line bg-surface px-4 py-3 backdrop-blur ps-[calc(var(--side-w)+1rem)]">
            <Button className="h-14 w-full text-base" loading={busy} onClick={submit}>
              <HandCoins className="size-5" aria-hidden />
              {t('submit')}
            </Button>
          </div>
        </>
      )}
      {ctx.isError && !picked && <p className="text-sm text-muted">{t('contextFailed')}</p>}
    </div>
  );
}

export default function CollectPage() {
  return (
    <Suspense>
      <Collect />
    </Suspense>
  );
}
