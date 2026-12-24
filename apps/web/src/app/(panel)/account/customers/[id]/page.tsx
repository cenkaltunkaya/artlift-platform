'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileDown, Minus, Plus, ReceiptText, RotateCcw, ScrollText, Wallet } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { use, useState } from 'react';
import { toast } from 'sonner';
import { ManualEntryDialog, OpeningDialog } from '@/components/account/entry-dialogs';
import { BalanceText, ReasonDialog, useMoney } from '@/components/account/parts';
import { BackLink } from '@/components/registry/back-link';
import { EmailSendButton } from '@/components/messages/email-send';
import { Button, LinkButton } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { Alert, Badge, Card, CardHeader, EmptyState, HeaderIcon, Skeleton, StatTile } from '@/components/ui/misc';
import { type AccountSummary, type Statement, type StatementRow } from '@/lib/account';
import { api, post } from '@/lib/api';
import { useDay } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import { PdfButton } from '@/components/pdf-actions';

/** Cari ekstresi: tarih aralığı, PDF indir/paylaş, elle borç/alacak, gerekçeli ters kayıt, tekil Açılış Fişi. */
export default function StatementPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('account');
  const can = useCan();
  const qc = useQueryClient();
  const money = useMoney();
  const day = useDay();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [manual, setManual] = useState(false);
  const [opening, setOpening] = useState(false);
  const [reverse, setReverse] = useState<StatementRow | null>(null);

  const summary = useQuery({ queryKey: ['account', 'summary', id], queryFn: () => api<AccountSummary>(`/account/customers/${id}`) });
  const range = new URLSearchParams();
  if (from) range.set('from', from);
  if (to) range.set('to', to);
  const statement = useQuery({ queryKey: ['account', 'statement', id, from, to], queryFn: () => api<Statement>(`/account/customers/${id}/statement?${range}`) });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['account'] });
  };

  if (summary.isLoading) return <Skeleton className="h-96" />;
  if (!summary.data) return <EmptyState title={t('statement.notFound')} action={<Link href="/account" className="text-brand hover:underline">{t('balances.title')}</Link>} />;
  const s = summary.data;
  const manage = can('account.manage');

  return (
    <div className="flex flex-col gap-6">
      <div>
        <BackLink href="/account">{t('balances.title')}</BackLink>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4">
            <HeaderIcon>
              <ScrollText />
            </HeaderIcon>
            <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{s.customer.name}</h1>
            <p className="mt-1 text-sm text-muted">
              {[s.customer.code, t('statement.title')].filter(Boolean).join(' · ')}{' '}
              <Link href={`/customers/${id}`} className="text-brand hover:underline">
                {t('statement.customerCard')}
              </Link>
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {manage && (
              <Button variant="secondary" onClick={() => setManual(true)}>
                <Plus className="size-4" aria-hidden />
                {t('manual.open')}
              </Button>
            )}
            {can('payment.collect') && can('payment.read') && (
              <LinkButton href={`/account/payments/new?customer=${id}`}>
                <ReceiptText className="size-4" aria-hidden />
                {t('payments.new')}
              </LinkButton>
            )}
          </div>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile icon={<Wallet />} label={t('summary.balance')} value={<BalanceText value={s.balance} />} />
        <StatTile icon={<Plus />} tone="warning" label={t('summary.openDebit')} value={money(s.openDebit)} />
        <StatTile icon={<Minus />} tone="success" label={t('summary.unallocatedCredit')} value={money(s.unallocatedCredit)} />
        <StatTile
          icon={<ReceiptText />}
          tone="neutral"
          label={s.lastPayment ? t('summary.lastPaymentOn', { date: day(s.lastPayment.paidOn) }) : t('summary.noPayment')}
          value={s.lastPayment ? money(s.lastPayment.amount) : '—'}
        />
      </div>

      {s.opening ? (
        <Alert tone="brand">
          {t('summary.opening', { number: s.opening.number, date: day(s.opening.date), amount: money(s.opening.amount), side: t(`side.${s.opening.direction === 'DEBIT' ? 'debit' : 'credit'}`) })}
        </Alert>
      ) : (
        manage && (
          <Alert tone="warning">
            <span className="flex flex-wrap items-center gap-3">
              <span className="flex-1">{t('summary.noOpening')}</span>
              <Button size="sm" variant="secondary" onClick={() => setOpening(true)}>
                {t('openingSingle.open')}
              </Button>
            </span>
          </Alert>
        )
      )}

      <Card>
        <CardHeader
          icon={<ScrollText />}
          title={t('statement.movements')}
          actions={
            <>
              <EmailSendButton
                size="sm"
                path={`/account/customers/${id}/statement/email`}
                body={{ ...(from ? { from } : {}), ...(to ? { to } : {}) }}
                title={t('statement.emailTitle')}
                description={t('statement.emailText')}
              />
              <PdfButton
                size="sm"
                url={`/api/v1/account/customers/${id}/statement.pdf?${range}`}
                filename={`${t('statement.fileName')}-${s.customer.code ?? s.customer.name}.pdf`}
                label={t('statement.pdf')}
                icon={<FileDown className="size-4" aria-hidden />}
                downloadedMessage={t('statement.downloaded')}
              />
            </>
          }
        />
        <div className="grid grid-cols-2 gap-2 border-b border-line p-3 sm:flex">
          <Input type="date" aria-label={t('statement.from')} value={from} onChange={(e) => setFrom(e.target.value)} className="sm:w-44" />
          <Input type="date" aria-label={t('statement.to')} value={to} onChange={(e) => setTo(e.target.value)} className="sm:w-44" />
        </div>
        {statement.isLoading || !statement.data ? (
          <Skeleton className="m-4 h-40" />
        ) : (
          <>
            {statement.data.truncated && (
              <div className="border-b border-line p-3">
                <Alert tone="brand">{t('statement.truncated', { count: statement.data.rowCount ?? 0, shown: statement.data.rows.length })}</Alert>
              </div>
            )}
            {from && (
              <div className="flex justify-between border-b border-line px-4 py-2 text-sm">
                <span className="text-muted">{t('statement.openingBalance')}</span>
                <BalanceText value={statement.data.openingBalance} />
              </div>
            )}
            {statement.data.rows.length === 0 ? (
              <EmptyState title={t('statement.empty')} />
            ) : (
              <ul role="table" aria-label={t('statement.movements')} className="divide-y divide-line" data-testid="statement-table">
                {/* 24.12.2026 denetim (ekran-masaustu-para-06): bilgisayarda sabit sütun başlıkları (telefonda her tutarın üstünde etiketi yazar). */}
                <li role="row" className="sticky top-0 z-10 hidden items-center gap-4 border-b border-line bg-canvas px-4 py-2 text-xs font-semibold tracking-wide text-muted uppercase sm:flex">
                  <span role="columnheader" className="min-w-0 flex-1">
                    {t('statement.colRecord')}
                  </span>
                  <span className="grid grid-cols-3 gap-3 sm:w-96">
                    <span role="columnheader" className="text-end">
                      {t('statement.debit')}
                    </span>
                    <span role="columnheader" className="text-end">
                      {t('statement.credit')}
                    </span>
                    <span role="columnheader" className="text-end">
                      {t('statement.balance')}
                    </span>
                  </span>
                  <span role="columnheader" className="w-20 shrink-0 text-end">
                    <span className="sr-only">{t('statement.colActions')}</span>
                  </span>
                </li>
                {statement.data.rows.map((r) => (
                  <li role="row" key={r.id} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
                    <div role="cell" className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="tabular-nums text-muted">{day(r.date)}</span>
                        <Link href={`/account/entries/${r.id}`} className="font-mono text-xs text-brand hover:underline">
                          {r.number}
                        </Link>
                        <Badge tone={r.kind === 'OPENING' ? 'brand' : 'neutral'}>{t(`kind.${r.kind}`)}</Badge>
                        {r.reversed && <Badge tone="danger">{t('reversedBadge')}</Badge>}
                        {r.invoiceNo && <span className="text-xs text-muted">{t('statement.invoiceNo', { no: r.invoiceNo })}</span>}
                      </p>
                      <p className={`mt-0.5 font-medium ${r.reversed ? 'text-muted line-through' : ''}`}>{r.description}</p>
                    </div>
                    <div className="grid grid-cols-3 gap-3 text-sm tabular-nums sm:w-96">
                      <span role="cell" className="text-end">
                        <span className="block text-[11px] text-muted sm:hidden">{t('statement.debit')}</span>
                        {r.debit ? money(r.debit) : ''}
                      </span>
                      <span role="cell" className="text-end">
                        <span className="block text-[11px] text-muted sm:hidden">{t('statement.credit')}</span>
                        {r.credit ? money(r.credit) : ''}
                      </span>
                      <span role="cell" className="text-end">
                        <span className="block text-[11px] text-muted sm:hidden">{t('statement.balance')}</span>
                        <BalanceText value={r.balance} />
                      </span>
                    </div>
                    <div role="cell" className="flex w-20 shrink-0 justify-end gap-1">
                      {manage && !r.reversed && !r.isReversal && r.kind !== 'PAYMENT' && (
                        <Button size="sm" variant="ghost" aria-label={t('reverse.button', { number: r.number })} title={t('reverse.button', { number: r.number })} onClick={() => setReverse(r)}>
                          <RotateCcw className="size-4" aria-hidden />
                        </Button>
                      )}
                      {/* 24.12.2026 denetim (ekran-masaustu-para-11): satırda tek yol "ters kaydet"; "Sil" hareketin kendi sayfasında, menü içinde. */}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap justify-end gap-x-6 gap-y-1 border-t border-line px-4 py-3 text-sm">
              <span>
                {t('statement.debit')}: <strong className="tabular-nums">{money(statement.data.totalDebit)}</strong>
              </span>
              <span>
                {t('statement.credit')}: <strong className="tabular-nums">{money(statement.data.totalCredit)}</strong>
              </span>
              <span className="flex gap-1.5">
                {t('statement.closingBalance')}: <BalanceText value={statement.data.closingBalance} />
              </span>
            </div>
          </>
        )}
      </Card>
      <p className="text-[13px] text-muted">
        {t('statement.paymentHint')}{' '}
        <Link href={`/account/payments?customer=${id}`} className="text-brand underline underline-offset-2">
          {t('statement.paymentsLink')}
        </Link>
      </p>

      <ManualEntryDialog
        customerId={id}
        defaultWithholdingTenths={summary.data?.customer.defaultWithholdingTenths ?? 0}
        open={manual}
        onOpenChange={setManual}
        onDone={() => { toast.success(t('manual.done')); refresh(); }}
        hasOpening={!!s.opening}
        onCarryover={() => setOpening(true)}
      />
      <OpeningDialog customerId={id} open={opening} onOpenChange={setOpening} onDone={() => { toast.success(t('openingSingle.done')); refresh(); }} />
      <ReasonDialog
        open={!!reverse}
        onOpenChange={(o) => !o && setReverse(null)}
        title={t('reverse.title', { number: reverse?.number ?? '' })}
        description={t('reverse.text')}
        confirmLabel={t('reverse.confirm')}
        onSubmit={async (reason) => {
          const r = await post<{ warning: string | null }>(`/account/entries/${reverse!.id}/reverse`, { reason });
          if (r.warning === 'BAYT_CORRECTION_REQUIRED') toast.warning(t('reverse.baytWarning'), { duration: 10_000 });
          else toast.success(t('reverse.done'));
          refresh();
        }}
      />
    </div>
  );
}
