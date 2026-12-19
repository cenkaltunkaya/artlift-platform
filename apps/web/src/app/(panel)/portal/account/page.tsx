'use client';
import { useQuery } from '@tanstack/react-query';
import { CreditCard, FileDown, Landmark, ReceiptText, ScrollText, Wallet } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { toast } from 'sonner';
import { BalanceText, MoneyInput, useMoney } from '@/components/account/parts';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/field';
import { Alert, Badge, Card, CardHeader, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { sharePdf, type OnlineStatus, type PortalAccountHome, type PortalPayment, type Statement } from '@/lib/account';
import { api, ApiError, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { normDecimal, useDay } from '@/lib/quotes';

/** Online ödeme dönüşü: sonuç sunucudan sorulur (adres satırındaki "başarılı" bilgisine güvenilmez). */
function PaymentResult({ id }: { id: string }) {
  const t = useTranslations('account.portal');
  const money = useMoney();
  const q = useQuery({
    queryKey: ['portal', 'online', id],
    queryFn: () => api<OnlineStatus>(`/portal/account/online/${id}`),
    refetchInterval: (query) => (query.state.data?.status === 'PENDING' ? 3000 : false),
  });
  if (!q.data) return null;
  const s = q.data;
  return (
    <Alert tone={s.status === 'SUCCEEDED' ? 'success' : s.status === 'PENDING' ? 'brand' : 'danger'}>
      {s.status === 'SUCCEEDED' ? t('paySuccess', { amount: money(s.amount), number: s.payment?.number ?? '' }) : s.status === 'PENDING' ? t('payPending') : t('payFailed')}
    </Alert>
  );
}

function PayDialog({ customer, open, onOpenChange }: { customer: { id: string; name: string; balance: string }; open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('account.portal');
  const tc = useTranslations('common');
  const money = useMoney();
  const errorText = useErrorText();
  const [full, setFull] = useState(true);
  const [amount, setAmount] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pay = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await post<{ id: string; paymentPageUrl: string | null }>('/portal/account/pay', { customerId: customer.id, ...(full ? {} : { amount: normDecimal(amount) ?? amount }) });
      if (r.paymentPageUrl) window.location.assign(r.paymentPageUrl);
      else setError(t('payNoPage'));
    } catch (e) {
      if (e instanceof ApiError && e.body.fields?.amount) setError(e.body.fields.amount);
      else setError(errorText(e));
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={t('payTitle')}
      description={t('payText')}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} onClick={pay}>
            <CreditCard className="size-4" aria-hidden />
            {t('payGo')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div role="radiogroup" aria-label={t('payAmount')} className="grid gap-2">
          {[true, false].map((v) => (
            <label key={String(v)} className={cn('flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border px-3', full === v ? 'border-brand bg-brand-soft ring-1 ring-brand' : 'border-line')}>
              <input type="radio" className="accent-(--color-brand)" checked={full === v} onChange={() => setFull(v)} />
              <span className="text-sm font-medium">{v ? t('payFull', { amount: money(customer.balance) }) : t('payOther')}</span>
            </label>
          ))}
        </div>
        {!full && (
          <Field label={t('payAmount')} error={error.startsWith('errors.') ? error : undefined}>
            {(id, d) => <MoneyInput id={id} aria-describedby={d} value={amount} onChange={(e) => setAmount(e.target.value)} className="h-12 text-lg" />}
          </Field>
        )}
        {error && !error.startsWith('errors.') && (
          <p role="alert" className="text-[13px] text-danger">
            {error}
          </p>
        )}
        <p className="text-[13px] text-muted">{t('paySecure')}</p>
      </div>
    </Dialog>
  );
}

function CustomerAccount({ c, onlinePayment }: { c: PortalAccountHome['customers'][number]; onlinePayment: boolean }) {
  const t = useTranslations('account.portal');
  const ta = useTranslations('account');
  const money = useMoney();
  const day = useDay();
  const errorText = useErrorText();
  const [tab, setTab] = useState<'movements' | 'receipts'>('movements');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [paying, setPaying] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const full = c.level === 'FULL';
  const range = new URLSearchParams();
  if (from) range.set('from', from);
  if (to) range.set('to', to);
  const statement = useQuery({ queryKey: ['portal', 'statement', c.id, from, to], queryFn: () => api<Statement>(`/portal/account/${c.id}/statement?${range}`), enabled: full && tab === 'movements' });
  const receipts = useQuery({ queryKey: ['portal', 'receipts', c.id], queryFn: () => api<PortalPayment[]>(`/portal/account/${c.id}/payments`), enabled: full && tab === 'receipts' });
  const pdf = async (url: string, name: string) => {
    setPdfBusy(true);
    try {
      await sharePdf(url, name);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setPdfBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
        <span aria-hidden className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-brand text-white">
          <Wallet className="size-6" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm text-muted">{c.name}</p>
          <p className="text-sm font-medium">{t('balance')}</p>
          <BalanceText value={c.balance} size="lg" />
        </div>
        {c.canPay && onlinePayment && Number(c.balance) > 0 && (
          <Button className="h-12 text-base" onClick={() => setPaying(true)}>
            <CreditCard className="size-5" aria-hidden />
            {t('pay')}
          </Button>
        )}
      </Card>
      {full && (
        <Card>
          <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
            <div role="tablist" className="flex flex-1 gap-1 rounded-lg bg-canvas p-1">
              {(['movements', 'receipts'] as const).map((k) => (
                <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn('h-9 flex-1 rounded-md text-sm font-medium', tab === k ? 'bg-surface shadow-sm' : 'text-muted')}>
                  {t(`tab.${k}`)}
                </button>
              ))}
            </div>
            <Button size="sm" variant="secondary" loading={pdfBusy} onClick={() => pdf(`/api/v1/portal/account/${c.id}/statement.pdf?${range}`, `${t('statementFile')}.pdf`)}>
              <FileDown className="size-4" aria-hidden />
              {t('statementPdf')}
            </Button>
          </div>
          {tab === 'movements' ? (
            <>
              <div className="grid grid-cols-2 gap-2 border-b border-line p-3 sm:flex">
                <Input type="date" aria-label={ta('statement.from')} value={from} onChange={(e) => setFrom(e.target.value)} className="sm:w-44" />
                <Input type="date" aria-label={ta('statement.to')} value={to} onChange={(e) => setTo(e.target.value)} className="sm:w-44" />
              </div>
              {statement.isLoading ? (
                <Skeleton className="m-4 h-32" />
              ) : !statement.data?.rows.length ? (
                <EmptyState icon={<ScrollText />} title={ta('statement.empty')} />
              ) : (
                <ul className="divide-y divide-line">
                  {[...statement.data.rows].reverse().map((r) => (
                    <li key={r.id} className="flex items-center gap-3 px-4 py-3">
                      <span className="min-w-0 flex-1">
                        <span className={cn('block text-sm font-medium', r.reversed && 'text-muted line-through')}>{r.description}</span>
                        <span className="block text-[13px] text-muted">
                          {day(r.date)}
                          {r.invoiceNo ? ` · ${ta('statement.invoiceNo', { no: r.invoiceNo })}` : ''}
                        </span>
                      </span>
                      <span className={cn('text-end font-semibold tabular-nums', r.credit && 'text-success')}>{r.debit ? money(r.debit) : `−${money(r.credit)}`}</span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : receipts.isLoading ? (
            <Skeleton className="m-4 h-24" />
          ) : !receipts.data?.length ? (
            <EmptyState icon={<ReceiptText />} title={t('noReceipts')} />
          ) : (
            <ul className="divide-y divide-line">
              {receipts.data.map((p) => (
                <li key={p.id} className="flex items-center gap-3 px-4 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      {p.number}
                      {p.status === 'REVERSED' && <Badge tone="danger">{ta('reversedBadge')}</Badge>}
                    </span>
                    <span className="block text-[13px] text-muted">
                      {day(p.paidOn)} · {ta(`method.${p.method}`)}
                    </span>
                  </span>
                  <span className="font-semibold tabular-nums">{money(p.amount)}</span>
                  <Button size="sm" variant="ghost" aria-label={t('receiptPdf', { number: p.number })} onClick={() => pdf(`/api/v1/portal/account/payments/${p.id}/receipt.pdf`, `${p.number}.pdf`)}>
                    <FileDown className="size-4" aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
      {paying && <PayDialog customer={c} open={paying} onOpenChange={setPaying} />}
    </div>
  );
}

function PortalAccount() {
  const t = useTranslations('account.portal');
  const params = useSearchParams();
  const resultId = params.get('id');
  const result = params.get('payment');
  const q = useQuery({ queryKey: ['portal', 'account'], queryFn: () => api<PortalAccountHome>('/portal/account') });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader icon={<Wallet />} title={t('title')} description={t('description')} />
      {resultId ? <PaymentResult id={resultId} /> : result === 'failed' ? <Alert tone="danger">{t('payFailed')}</Alert> : null}
      {q.isLoading ? (
        <Skeleton className="h-40" />
      ) : !q.data?.customers.length ? (
        <EmptyState icon={<Wallet />} title={t('none')} description={t('noneText')} />
      ) : (
        <>
          {q.data.customers.map((c) => (
            <CustomerAccount key={c.id} c={c} onlinePayment={q.data.onlinePayment} />
          ))}
          {/* Havale bilgisi yalnız ödeme yapana (yönetici); sakin/görevli ödeme yapmaz (19.12.2026). */}
          {q.data.bank && q.data.customers.some((c) => c.payer && Number(c.balance) > 0) && (
            <Card>
              <CardHeader icon={<Landmark />} title={t('bankTitle')} description={t('bankText')} />
              <dl className="grid gap-2 p-5 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-muted">{t('bankName')}</dt>
                  <dd className="font-medium">{q.data.bank.bankName || '—'}</dd>
                </div>
                <div>
                  <dt className="text-muted">{t('accountHolder')}</dt>
                  <dd className="font-medium">{q.data.bank.accountHolder || '—'}</dd>
                </div>
                <div>
                  <dt className="text-muted">IBAN</dt>
                  <dd className="font-mono font-medium" dir="ltr">
                    {q.data.bank.iban.replace(/(.{4})/g, '$1 ').trim()}
                  </dd>
                </div>
              </dl>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

export default function PortalAccountPage() {
  return (
    <Suspense>
      <PortalAccount />
    </Suspense>
  );
}
