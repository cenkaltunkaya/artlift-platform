'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileDown, Paperclip, ReceiptText, RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { use, useState } from 'react';
import { toast } from 'sonner';
import { ChequeStatusBadge, PaymentStatusBadge, ReasonDialog, useMoney } from '@/components/account/parts';
import { BackLink } from '@/components/registry/back-link';
import { DeleteMenuButton, DeletedBanner, type DeletedFields } from '@/components/delete-record';
import { Button } from '@/components/ui/button';
import { Alert, Card, CardHeader, EmptyState, HeaderIcon, Skeleton } from '@/components/ui/misc';
import { type Payment } from '@/lib/account';
import { api, post } from '@/lib/api';
import { fullName, useDate } from '@/lib/format';
import { useDay } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import { PdfButton } from '@/components/pdf-actions';
import { MediaLink } from '@/components/ui/media-viewer';

/** Tahsilat ayrıntısı: makbuz PDF'i, eşleştirmeler, dekontlar, gerekçeli ters kayıt. */
export default function PaymentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('account');
  const can = useCan();
  const qc = useQueryClient();
  const money = useMoney();
  const day = useDay();
  const d = useDate();
  const [reverse, setReverse] = useState(false);
  const q = useQuery({ queryKey: ['account', 'payment', id], queryFn: () => api<Payment>(`/payments/${id}`) });
  if (q.isLoading) return <Skeleton className="h-96" />;
  if (!q.data) return <EmptyState title={t('payments.notFound')} action={<Link href="/account/payments" className="text-brand hover:underline">{t('payments.title')}</Link>} />;
  const p = q.data as Payment & DeletedFields;
  const deleted = Boolean(p.deletedAt);
  const reversed = p.status === 'REVERSED';

  const rows: [string, React.ReactNode][] = [
    [t('payments.customer'), <Link key="c" href={`/account/customers/${p.customer.id}`} className="text-brand hover:underline">{p.customer.name}</Link>],
    [t('payments.date'), day(p.paidOn)],
    [t('payments.method'), t(`method.${p.method}`)],
    [t('payments.account'), p.cashAccount.name],
    [t('payments.payerName'), p.payerName || '—'],
    [t('payments.collectedBy'), p.collectedBy ? fullName(p.collectedBy) : t(`source.${p.source}`)],
    [t('payments.receiptSms'), p.receiptSmsAt ? d.dateTime(p.receiptSmsAt) : t('payments.receiptSmsNo')],
  ];
  if (p.note) rows.push([t('payments.note'), p.note]);
  if (p.handedOverAt) rows.push([t('payments.handedOver'), `${d.dateTime(p.handedOverAt)}${p.handedOverBy ? ` · ${fullName(p.handedOverBy)}` : ''}`]);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <BackLink href="/account/payments">{t('payments.title')}</BackLink>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4">
            <HeaderIcon>
              <ReceiptText />
            </HeaderIcon>
            <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight sm:text-2xl">
              {p.number}
              <PaymentStatusBadge status={p.status} />
            </h1>
            <p className={`mt-1 text-2xl font-semibold tabular-nums ${reversed ? 'text-muted line-through' : ''}`}>{money(p.amount)}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <PdfButton url={`/api/v1/payments/${id}/receipt.pdf`} filename={`${p.number}.pdf`} label={t('payments.receipt')} icon={<FileDown className="size-4" aria-hidden />} />
            {can('payment.manage') && !reversed && !deleted && (
              <Button variant="secondary" onClick={() => setReverse(true)}>
                <RotateCcw className="size-4" aria-hidden />
                {t('payments.reverse')}
              </Button>
            )}
            {can('payment.manage') && !deleted && <DeleteMenuButton path={`/payments/${id}`} listHref="/account/payments" />}
          </div>
        </div>
      </div>
      <DeletedBanner record={p} path={`/payments/${id}`} canRestore={can('payment.manage')} />
      {reversed && <Alert tone="danger">{t('payments.reversedText', { date: d.dateTime(p.reversedAt), reason: p.reverseReason ?? '' })}</Alert>}
      {p.undelivered && <Alert tone="warning">{t('payments.atStaffText', { days: p.daysAtStaff ?? 0 })}</Alert>}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 [&>*]:min-w-0">
        <Card>
          <CardHeader icon={<ReceiptText />} title={t('payments.details')} />
          <dl className="divide-y divide-line">
            {rows.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4 px-5 py-2.5 text-sm">
                <dt className="text-muted">{k}</dt>
                <dd className="min-w-0 break-words text-end">{v}</dd>
              </div>
            ))}
          </dl>
        </Card>
        <div className="flex flex-col gap-6">
          {p.cheque && (
            <Card>
              <CardHeader title={t('cheque.title')} actions={<ChequeStatusBadge status={p.cheque.status} />} />
              <dl className="grid grid-cols-2 gap-3 p-5 text-sm">
                <dt className="text-muted">{t('cheque.no')}</dt>
                <dd>{p.cheque.chequeNo}</dd>
                <dt className="text-muted">{t('cheque.dueOn')}</dt>
                <dd>{day(p.cheque.dueOn)}</dd>
                <dt className="text-muted">{t('cheque.bank')}</dt>
                <dd>{p.cheque.bank || '—'}</dd>
                <dt className="text-muted">{t('cheque.drawer')}</dt>
                <dd>{p.cheque.drawer || '—'}</dd>
              </dl>
            </Card>
          )}
          <Card>
            <CardHeader title={t('payments.allocations')} description={t('payments.allocationsHint')} />
            {p.allocations?.length ? (
              <ul className="divide-y divide-line">
                {p.allocations.map((a, i) => (
                  <li key={i} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{a.entry?.description ?? '—'}</span>
                      <span className="text-xs text-muted">
                        {a.entry?.number} · {a.entry ? day(a.entry.date) : ''}
                      </span>
                    </span>
                    <span className="shrink-0 tabular-nums">{money(a.amount)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-5 py-4 text-sm text-muted">{t('payments.noAllocations')}</p>
            )}
          </Card>
          {p.fileIds.length > 0 && (
            <Card>
              <CardHeader icon={<Paperclip />} title={t('payments.files')} />
              <ul className="flex flex-wrap gap-2 p-5">
                {p.fileIds.map((f, i) => (
                  <li key={f}>
                    <MediaLink items={p.fileIds.map((x, k) => ({ url: `/api/v1/payments/${id}/files/${x}`, label: t('payments.fileN', { n: k + 1 }), kind: 'file' as const }))} index={i} className="text-sm text-brand hover:underline">
                      {t('payments.fileN', { n: i + 1 })}
                    </MediaLink>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>

      <ReasonDialog
        open={reverse}
        onOpenChange={setReverse}
        title={t('payments.reverseTitle', { number: p.number })}
        description={t('payments.reverseText')}
        confirmLabel={t('payments.reverse')}
        onSubmit={async (reason) => {
          const r = await post<{ warning?: string | null }>(`/payments/${id}/reverse`, { reason });
          toast.success(t('payments.reversedDone'));
          if (r?.warning === 'BAYT_CORRECTION_REQUIRED') toast.warning(t('payments.baytWarning'), { duration: 10_000 });
          void qc.invalidateQueries({ queryKey: ['account'] });
          void qc.invalidateQueries({ queryKey: ['cash-accounts'] });
        }}
      />
    </div>
  );
}
