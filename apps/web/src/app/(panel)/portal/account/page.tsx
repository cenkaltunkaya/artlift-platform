'use client';
import { LIST_CAP } from '@artlift/shared';
import { ListCapNote } from '@/components/list-cap-note';
import { useQuery } from '@tanstack/react-query';
import { Copy, CreditCard, FileDown, Landmark, ReceiptText, ScrollText, Wallet } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { BalanceText, MoneyInput, useMoney } from '@/components/account/parts';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/field';
import { Alert, Badge, Card, CardHeader, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { type OnlineStatus, type PortalAccountHome, type PortalPayment, type Statement } from '@/lib/account';
import { api, ApiError, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { normDecimal, useDay } from '@/lib/quotes';
import { PdfButton } from '@/components/pdf-actions';
import { CallCompany } from '@/components/portal/call-company';
import { useMe } from '@/lib/session';
import { toast } from 'sonner';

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
          <p role="alert" className="text-[0.8125rem] text-danger">
            {error}
          </p>
        )}
        <p className="text-[0.8125rem] text-muted">{t('paySecure')}</p>
      </div>
    </Dialog>
  );
}

/** Hazır dönem: İstanbul gününe göre başlangıç/bitiş (YYYY-AA-GG); "all" ikisini de boşaltır. */
function presetRange(k: 'all' | 'month' | 'quarter' | 'year'): { from: string; to: string } {
  if (k === 'all') return { from: '', to: '' };
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());
  const [y, m] = today.split('-').map(Number) as [number, number];
  const pad = (n: number) => String(n).padStart(2, '0');
  if (k === 'year') return { from: `${y}-01-01`, to: today };
  if (k === 'month') return { from: `${y}-${pad(m)}-01`, to: today };
  const d = new Date(Date.UTC(y, m - 1 - 2, 1));
  return { from: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-01`, to: today };
}

/** Tek dokunuşla panoya kopyalar (IBAN, alıcı adı). */
function CopyRow({ label, value, shown, mono }: { label: string; value: string; shown?: string; mono?: boolean }) {
  const t = useTranslations('account.portal');
  return (
    <div className="flex items-center gap-3 rounded-lg border border-line px-3 py-2">
      <div className="min-w-0 flex-1">
        <dt className="text-sm text-muted">{label}</dt>
        <dd className={cn('text-base font-medium wrap-anywhere', mono && 'font-mono')} dir={mono ? 'ltr' : undefined}>
          {shown ?? value}
        </dd>
      </div>
      <Button
        type="button"
        variant="secondary"
        size="touch" className="shrink-0"
        aria-label={t('copyOf', { label })}
        onClick={() => void navigator.clipboard?.writeText(value).then(() => toast.success(t('copied', { label })))}
      >
        <Copy className="size-4" aria-hidden />
        {t('copy')}
      </Button>
    </div>
  );
}

/**
 * "Nasıl öderim?" (ekran-portal-04, 24.12.2026 denetim): borcu görünen yöneticiye her durumda bir ödeme yolu gösterilir:
 * online ödeme açıksa "Öde" düğmesi (bakiye kutusunda), değilse IBAN + alıcı adı (kopyala düğmesiyle), o da yoksa firma
 * telefonu. Yalnız ödeme yapana (yönetici) görünür; sakin/görevli ödeme yapmaz (19.12.2026).
 */
function HowToPay({ bank, online }: { bank: PortalAccountHome['bank']; online: boolean }) {
  const t = useTranslations('account.portal');
  const me = useMe();
  const hasPhone = !!(me.tenant.callPhone ?? me.tenant.phone);
  return (
    <Card data-testid="how-to-pay">
      <CardHeader icon={<Landmark />} title={t('howTitle')} description={online ? t('howOnline') : bank ? t('bankText') : hasPhone ? t('howCall') : t('howNone')} />
      {bank && (
        <dl className="flex flex-col gap-2 px-5 pb-5">
          <CopyRow label="IBAN" value={bank.iban} shown={bank.iban.replace(/(.{4})/g, '$1 ').trim()} mono />
          {bank.accountHolder && <CopyRow label={t('accountHolder')} value={bank.accountHolder} />}
          {bank.bankName && (
            <div className="px-3">
              <dt className="text-sm text-muted">{t('bankName')}</dt>
              <dd className="text-base font-medium">{bank.bankName}</dd>
            </div>
          )}
        </dl>
      )}
      {!bank && !online && hasPhone && (
        <div className="px-5 pb-5">
          <CallCompany className="w-full sm:w-auto" />
        </div>
      )}
    </Card>
  );
}

function CustomerAccount({ c, onlinePayment, howToPay }: { c: PortalAccountHome['customers'][number]; onlinePayment: boolean; howToPay?: React.ReactNode }) {
  const t = useTranslations('account.portal');
  const ta = useTranslations('account');
  const money = useMoney();
  const day = useDay();
  const [tab, setTab] = useState<'movements' | 'receipts'>('movements');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [paying, setPaying] = useState(false);
  const full = c.level === 'FULL';
  const range = new URLSearchParams();
  if (from) range.set('from', from);
  if (to) range.set('to', to);
  const statement = useQuery({ queryKey: ['portal', 'statement', c.id, from, to], queryFn: () => api<Statement>(`/portal/account/${c.id}/statement?${range}`), enabled: full && tab === 'movements' });
  const receipts = useQuery({ queryKey: ['portal', 'receipts', c.id], queryFn: () => api<PortalPayment[]>(`/portal/account/${c.id}/payments`), enabled: full && tab === 'receipts' });
  return (
    // ekran-portal-13: bilgisayarda solda bakiye + ödeme yolu, sağda hareketler; telefonda alt alta.
    <div className={cn('flex flex-col gap-4', full && 'lg:grid lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:items-start')} data-testid="portal-account-cols">
      <div className="flex min-w-0 flex-col gap-4">
      <Card className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center lg:flex-col lg:items-start">
        <span aria-hidden className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-brand text-on-brand">
          <Wallet className="size-6" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm text-muted">{c.name}</p>
          <p className="text-sm font-medium">{t('balance')}</p>
          <BalanceText value={c.balance} size="lg" />
        </div>
        {c.canPay && onlinePayment && Number(c.balance) > 0 && (
          <Button size="lg" onClick={() => setPaying(true)}>
            <CreditCard className="size-5" aria-hidden />
            {t('pay')}
          </Button>
        )}
      </Card>
      {howToPay}
      </div>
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
            <PdfButton size="sm" url={`/api/v1/portal/account/${c.id}/statement.pdf?${range}`} filename={`${t('statementFile')}.pdf`} label={t('statementPdf')} icon={<FileDown className="size-4" aria-hidden />} />
          </div>
          {tab === 'movements' ? (
            <>
              {/* ekran-portal-20: tarih kutuları başlıklı + hazır dönem düğmeleri (Bu ay / Son 3 ay / Bu yıl / Tümü). */}
              <div className="flex flex-col gap-3 border-b border-line p-3">
                <div role="group" aria-label={t('range.label')} className="flex flex-wrap gap-2">
                  {(['all', 'month', 'quarter', 'year'] as const).map((k) => {
                    const r = presetRange(k);
                    const on = r.from === from && r.to === to;
                    return (
                      <button
                        key={k}
                        type="button"
                        aria-pressed={on}
                        onClick={() => {
                          setFrom(r.from);
                          setTo(r.to);
                        }}
                        className={cn('min-h-11 rounded-full border px-4 text-sm font-medium', on ? 'border-brand bg-brand-soft text-brand-strong' : 'border-line text-ink')}
                      >
                        {t(`range.${k}`)}
                      </button>
                    );
                  })}
                </div>
                <div className="grid grid-cols-2 gap-2 sm:flex">
                  <Field label={ta('statement.from')} className="sm:w-44">
                    {(id) => <Input id={id} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />}
                  </Field>
                  <Field label={ta('statement.to')} className="sm:w-44">
                    {(id) => <Input id={id} type="date" value={to} onChange={(e) => setTo(e.target.value)} />}
                  </Field>
                </div>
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
                        <span className="block text-[0.8125rem] text-muted">
                          {day(r.date)}
                          {r.invoiceNo ? ` · ${ta('statement.invoiceNo', { no: r.invoiceNo })}` : ''}
                        </span>
                      </span>
                      <span className={cn('shrink-0 text-end font-semibold tabular-nums', r.credit && 'text-success')}>
                        {/* Borç / ödeme yalnız renkle ayrılmasın (ekran-portal-20). */}
                        <span className="block text-sm font-medium">{r.debit ? t('rowDebit') : t('rowCredit')}</span>
                        {r.debit ? money(r.debit) : `−${money(r.credit)}`}
                      </span>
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
                    <span className="block text-[0.8125rem] text-muted">
                      {day(p.paidOn)} · {ta(`method.${p.method}`)}
                    </span>
                  </span>
                  <span className="font-semibold tabular-nums">{money(p.amount)}</span>
                  <PdfButton iconOnly url={`/api/v1/portal/account/payments/${p.id}/receipt.pdf`} filename={`${p.number}.pdf`} label={t('receiptPdf', { number: p.number })} icon={<FileDown className="size-5" aria-hidden />} />
                </li>
              ))}
            </ul>
          )}
          <ListCapNote count={receipts.data?.length} cap={LIST_CAP.portalPayments} />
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
          {q.data.customers.map((c, i) => (
            <CustomerAccount
              key={c.id}
              c={c}
              onlinePayment={q.data.onlinePayment}
              // Ödeme yolu kutusu borçlu ilk hesabın bakiyesinin hemen altında (hareketlerin üstünde) durur.
              howToPay={i === q.data.customers.findIndex((x) => x.payer && Number(x.balance) > 0) ? <HowToPay bank={q.data.bank} online={q.data.onlinePayment && c.canPay} /> : null}
            />
          ))}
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
