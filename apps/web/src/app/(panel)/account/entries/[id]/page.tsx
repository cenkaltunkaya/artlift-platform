'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ReceiptText, RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { use, useState } from 'react';
import { toast } from 'sonner';
import { InvoiceStatusBadge, ReasonDialog, useMoney } from '@/components/account/parts';
import { DeleteMenuButton, DeletedBanner, type DeletedFields } from '@/components/delete-record';
import { BackLink } from '@/components/registry/back-link';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardHeader, EmptyState, FactStrip, HeaderIcon, Skeleton } from '@/components/ui/misc';
import type { InvoiceStatus } from '@artlift/shared';
import { api, post } from '@/lib/api';
import { useDay } from '@/lib/quotes';
import { useCan } from '@/lib/session';

type EntryDetail = DeletedFields & {
  id: string;
  number: string;
  customer: { id: string; name: string; code: string | null };
  workOrderId: string | null;
  entryDate: string;
  dueDate: string;
  kind: string;
  direction: 'DEBIT' | 'CREDIT';
  netAmount: string;
  vatAmount: string;
  withholdingAmount: string;
  totalAmount: string;
  openAmount?: string;
  currency: string;
  description: string;
  refType: string | null;
  refId: string | null;
  invoiceStatus: InvoiceStatus;
  invoiceNo: string | null;
  reversedById: string | null;
  reversalOfId: string | null;
  reason: string;
  allocations: { id: string; amount: string; manual: boolean; entry: { id: string; number: string; kind: string } | null }[];
};

/** Kaynak kaydın adresi (teklif, bakım, iş emri, ters kaydın asıl hareketi). */
function sourceHref(e: EntryDetail): string | null {
  if (e.refType === 'QUOTE' && e.refId) return `/quotes/${e.refId}`;
  if (e.refType === 'MAINTENANCE' && e.refId) return `/maintenance/${e.refId}`;
  if (e.workOrderId) return `/work-orders/${e.workOrderId}`;
  if (e.reversalOfId) return `/account/entries/${e.reversalOfId}`;
  return null;
}

/**
 * Cari hareketi (borç/alacak satırı) ayrıntısı (22.12.2026, "Sil" eksikleri): tutarlar, kaynak kayıt, ters kaydı,
 * eşleştirmeler; "Ters kayıt" ve "Sil" burada da; silinmiş satırda "Bu kayıt silindi" bandı ve "Geri getir".
 */
export default function AccountEntryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('account');
  const te = useTranslations('account.entryPage');
  const can = useCan();
  const money = useMoney();
  const day = useDay();
  const qc = useQueryClient();
  const [reverse, setReverse] = useState(false);
  const q = useQuery({ queryKey: ['account', 'entry', id], queryFn: () => api<EntryDetail>(`/account/entries/${id}`) });
  if (q.isLoading) return <Skeleton className="h-96" />;
  if (!q.data) return <EmptyState title={te('notFound')} action={<Link href="/account" className="text-brand hover:underline">{t('balances.title')}</Link>} />;
  const e = q.data;
  const deleted = Boolean(e.deletedAt);
  const manage = can('account.manage');
  const own = e.kind !== 'PAYMENT' && e.kind !== 'REVERSAL';
  const src = sourceHref(e);
  const listHref = `/account/customers/${e.customer.id}`;
  return (
    <div className="flex flex-col gap-6">
      <div>
        <BackLink href={listHref}>{e.customer.name}</BackLink>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-4">
            <HeaderIcon>
              <ReceiptText />
            </HeaderIcon>
            <div className="min-w-0">
              <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight sm:text-2xl">
                <span className="font-mono">{e.number}</span>
                <Badge tone={e.direction === 'DEBIT' ? 'warning' : 'success'}>{t(`kind.${e.kind}`)}</Badge>
                {e.reversedById && <Badge tone="danger">{t('reversedBadge')}</Badge>}
              </h1>
              <p className="mt-1 text-sm text-muted">
                <Link href={`/customers/${e.customer.id}`} className="text-brand hover:underline">
                  {e.customer.name}
                </Link>
              </p>
              {e.description && <p className="mt-1 text-sm">{e.description}</p>}
            </div>
          </div>
          {!deleted && manage && own && (
            <div className="flex flex-wrap gap-2">
              {!e.reversedById && (
                <Button variant="secondary" onClick={() => setReverse(true)}>
                  <RotateCcw className="size-4" aria-hidden />
                  {te('reverse')}
                </Button>
              )}
              <DeleteMenuButton path={`/account/entries/${id}`} listHref={listHref} />
            </div>
          )}
        </div>
      </div>

      <DeletedBanner record={e} path={`/account/entries/${id}`} canRestore={manage && own} />

      <FactStrip
        items={[
          { label: te('date'), value: day(e.entryDate) },
          { label: te('dueDate'), value: day(e.dueDate) },
          { label: te('total'), value: <span className="tabular-nums">{money(e.totalAmount, e.currency)}</span> },
          { label: te('invoice'), value: <InvoiceStatusBadge status={e.invoiceStatus} /> },
        ]}
      />

      <Card>
        <CardHeader icon={<ReceiptText />} title={te('amounts')} />
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 px-5 py-4 text-sm">
          <dt className="text-muted">{te('net')}</dt>
          <dd className="text-end tabular-nums">{money(e.netAmount, e.currency)}</dd>
          <dt className="text-muted">{te('vat')}</dt>
          <dd className="text-end tabular-nums">{money(e.vatAmount, e.currency)}</dd>
          {Number(e.withholdingAmount) > 0 && (
            <>
              <dt className="text-muted">{te('withholding')}</dt>
              <dd className="text-end tabular-nums">−{money(e.withholdingAmount, e.currency)}</dd>
            </>
          )}
          <dt className="font-medium">{te('total')}</dt>
          <dd className="text-end font-semibold tabular-nums">{money(e.totalAmount, e.currency)}</dd>
          {e.openAmount !== undefined && (
            <>
              <dt className="text-muted">{te('open')}</dt>
              <dd className="text-end tabular-nums">{money(e.openAmount, e.currency)}</dd>
            </>
          )}
          {e.invoiceNo && (
            <>
              <dt className="text-muted">{te('invoiceNo')}</dt>
              <dd className="text-end">{e.invoiceNo}</dd>
            </>
          )}
          {e.reason && (
            <>
              <dt className="text-muted">{te('reason')}</dt>
              <dd className="text-end">{e.reason}</dd>
            </>
          )}
        </dl>
        {(src || e.reversedById) && (
          <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-line px-5 py-3 text-sm">
            {src && (
              <Link href={src} className="text-brand hover:underline">
                {e.reversalOfId ? te('original') : te('source')}
              </Link>
            )}
            {e.reversedById && (
              <Link href={`/account/entries/${e.reversedById}`} className="text-brand hover:underline">
                {te('reversal')}
              </Link>
            )}
          </div>
        )}
      </Card>

      {e.allocations.length > 0 && (
        <Card>
          <CardHeader title={te('allocations')} description={te('allocationsHint')} />
          <ul className="divide-y divide-line">
            {e.allocations.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
                {a.entry ? (
                  <Link href={`/account/entries/${a.entry.id}`} className="font-mono text-brand hover:underline">
                    {a.entry.number}
                  </Link>
                ) : (
                  <span>—</span>
                )}
                <span className="tabular-nums">{money(a.amount, e.currency)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <ReasonDialog
        open={reverse}
        onOpenChange={setReverse}
        title={t('reverse.title', { number: e.number })}
        description={t('reverse.text')}
        confirmLabel={t('reverse.confirm')}
        onSubmit={async (reason) => {
          const r = await post<{ warning: string | null }>(`/account/entries/${id}/reverse`, { reason });
          if (r.warning === 'BAYT_CORRECTION_REQUIRED') toast.warning(t('reverse.baytWarning'), { duration: 10_000 });
          else toast.success(t('reverse.done'));
          void qc.invalidateQueries({ queryKey: ['account'] });
        }}
      />
    </div>
  );
}
