'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownToLine, CircleSlash } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { use, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/confirm';
import { PdfButton } from '@/components/pdf-actions';
import { BackLink } from '@/components/registry/back-link';
import { PurchaseOrderStatusBadge, Qty } from '@/components/stock/badges';
import { Button, DangerActions, LinkButton } from '@/components/ui/button';
import { Field, Textarea } from '@/components/ui/field';
import { Alert, Badge, Card, CardHeader, EmptyState, Skeleton } from '@/components/ui/misc';
import { api, ApiError, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { displayPhone, fullName, useDate } from '@/lib/format';
import { useCan } from '@/lib/session';
import { useStockFormat, type PurchaseOrderDetail } from '@/lib/stock';

export default function PurchaseOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('stock.purchaseOrders');
  const can = useCan();
  const d = useDate();
  const f = useStockFormat();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [closing, setClosing] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonErr, setReasonErr] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ['purchase-order', id], queryFn: () => api<PurchaseOrderDetail>(`/stock/purchase-orders/${id}`) });

  if (q.isLoading) return <Skeleton className="h-64" />;
  if (!q.data) return <EmptyState title={t('notFound')} action={<Link href="/stock/purchase-orders" className="text-brand hover:underline">{t('back')}</Link>} />;
  const o = q.data;
  const withCost = can('stock.view_cost');
  const open = o.status === 'OPEN' || o.status === 'PARTIAL';

  const close = async () => {
    if (reason.trim().length < 3) return setReasonErr('errors.reason_required');
    setBusy(true);
    try {
      await post(`/stock/purchase-orders/${o.id}/close`, { reason: reason.trim() });
      void qc.invalidateQueries({ queryKey: ['purchase-order'] });
      void qc.invalidateQueries({ queryKey: ['purchase-orders'] });
      void qc.invalidateQueries({ queryKey: ['materials'] });
      toast.success(t('closedDone', { number: o.number }));
      setClosing(false);
    } catch (e) {
      if (e instanceof ApiError && e.body.fields?.reason) setReasonErr(e.body.fields.reason);
      else toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const info: [string, ReactNode][] = [
    [
      t('detail.supplier'),
      <span key="s" className="flex flex-col gap-0.5">
        {o.supplierCard ? (
          <Link href={`/stock/suppliers/${o.supplierCard.id}`} className="font-medium text-brand hover:underline">
            {o.supplier}
          </Link>
        ) : (
          <span className="font-medium">{o.supplier}</span>
        )}
        {o.supplierCard && (o.supplierCard.phone || o.supplierCard.email) && (
          <span className="flex flex-wrap gap-x-3 text-[13px]">
            {o.supplierCard.contactName && <span className="text-muted">{o.supplierCard.contactName}</span>}
            {o.supplierCard.phone && (
              <a href={`tel:${o.supplierCard.phone.replace(/\s/g, '')}`} className="text-brand hover:underline" dir="ltr">
                {displayPhone(o.supplierCard.phone)}
              </a>
            )}
            {o.supplierCard.email && (
              <a href={`mailto:${o.supplierCard.email}?subject=${encodeURIComponent(t('mailSubject', { number: o.number }))}`} className="text-brand hover:underline" dir="ltr">
                {o.supplierCard.email}
              </a>
            )}
          </span>
        )}
        {!o.supplierCard && can('stock.manage') && (
          <Link href="/stock/suppliers" className="text-[13px] text-brand hover:underline">
            {t('detail.noCard')}
          </Link>
        )}
      </span>,
    ],
    [t('detail.depot'), o.depot.name],
    [
      t('detail.expected'),
      o.expectedDate ? (
        <span key="e" className={cn(o.overdue && 'font-medium text-danger')}>
          {d.date(o.expectedDate)}
          {o.overdue && ` · ${t('overdue')}`}
        </span>
      ) : (
        '—'
      ),
    ],
    [t('detail.created'), `${d.dateTime(o.createdAt)} · ${fullName(o.createdBy)}`],
  ];
  if (o.note) info.push([t('detail.note'), o.note]);
  if (withCost && o.total) info.push([t('detail.total'), f.money(Number(o.total), o.currency)]);

  return (
    <div className="flex flex-col gap-6">
      <ConfirmDialog
        open={closing}
        onOpenChange={(v) => {
          setClosing(v);
          setReasonErr(undefined);
        }}
        title={t('closeTitle', { number: o.number })}
        description={o.status === 'PARTIAL' ? t('closeTextPartial') : t('closeText')}
        confirmLabel={t('close')}
        danger
        busy={busy}
        onConfirm={close}
      >
        <Field label={t('closeReason')} error={reasonErr}>
          {(fid, dd) => <Textarea id={fid} aria-describedby={dd} aria-invalid={!!reasonErr} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />}
        </Field>
      </ConfirmDialog>
      <div>
        <BackLink href="/stock/purchase-orders">{t('back')}</BackLink>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight sm:text-2xl">
            <span dir="ltr">{o.number}</span>
            <PurchaseOrderStatusBadge status={o.status} />
          </h1>
          <div className="flex flex-wrap gap-2">
            {open && can('stock.move') && (
              <LinkButton href={`/stock/movements/new?type=IN&po=${o.id}`}>
                <ArrowDownToLine className="size-4" aria-hidden />
                {o.status === 'PARTIAL' ? t('receiveRest') : t('receive')}
              </LinkButton>
            )}
            <PdfButton url={`/api/v1/stock/purchase-orders/${o.id}/pdf`} filename={`${o.number}.pdf`} label={t('pdf')} />
            <DangerActions>
              {open && can('stock.manage') && (
                <Button variant="secondary" onClick={() => setClosing(true)}>
                  <CircleSlash className="size-4" aria-hidden />
                  {t('close')}
                </Button>
              )}
            </DangerActions>
          </div>
        </div>
      </div>

      {(o.status === 'CLOSED' || o.status === 'CANCELLED') && (
        <Alert tone="warning">
          {t('closedAlert', { date: d.dateTime(o.closedAt) })} {o.closeReason}
        </Alert>
      )}

      <Card>
        <dl className="grid gap-x-6 gap-y-3 p-5 text-sm sm:grid-cols-2">
          {info.map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-muted">{k}</dt>
              <dd className="mt-0.5">{v}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <Card>
        <CardHeader title={t('detail.lines')} description={t('progress', { received: o.receivedLineCount, total: o.lineCount })} />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-xs text-muted">
                <th className="px-4 py-2.5 text-start font-medium">{t('col.material')}</th>
                <th className="px-4 py-2.5 text-end font-medium">{t('col.ordered')}</th>
                <th className="px-4 py-2.5 text-end font-medium">{t('col.received')}</th>
                <th className="px-4 py-2.5 text-end font-medium">{t('col.remaining')}</th>
                {withCost && <th className="px-4 py-2.5 text-end font-medium">{t('col.unitPrice')}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {o.lines.map((l) => (
                <tr key={l.id}>
                  <td className="px-4 py-3">
                    <Link href={`/stock/materials/${l.material.id}`} className="font-medium hover:underline">
                      {l.material.name}
                    </Link>
                    <span className="block text-xs text-muted">{l.material.code}</span>
                  </td>
                  <td className="px-4 py-3 text-end">
                    <Qty value={l.quantity} unit={l.material.unit} />
                  </td>
                  <td className={cn('px-4 py-3 text-end', l.receivedQuantity > 0 && 'text-success')}>
                    <Qty value={l.receivedQuantity} unit={l.material.unit} className={l.receivedQuantity > 0 ? 'text-success' : 'text-muted'} />
                  </td>
                  <td className="px-4 py-3 text-end font-medium">
                    {l.remainingQuantity > 0 && open ? <Qty value={l.remainingQuantity} unit={l.material.unit} /> : <span className="text-muted">—</span>}
                  </td>
                  {withCost && <td className="px-4 py-3 text-end text-muted tabular-nums">{l.unitPrice == null ? '—' : f.money(Number(l.unitPrice), o.currency)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card>
        <CardHeader title={t('detail.receipts')} />
        {o.movements.length ? (
          <ul className="divide-y divide-line">
            {o.movements.map((m) => (
              <li key={m.id}>
                <Link href={`/stock/movements/${m.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3 text-sm hover:bg-canvas/60">
                  <span className="font-mono font-medium" dir="ltr">
                    {m.number}
                  </span>
                  <span className="text-muted">{d.dateTime(m.createdAt)}</span>
                  <span className="text-muted">{fullName(m.createdBy)}</span>
                  {m.documentNo && <span className="text-muted">{t('detail.documentNo', { no: m.documentNo })}</span>}
                  {m.reversedById && <Badge>{t('detail.reversed')}</Badge>}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-5 pb-5 text-sm text-muted">{t('detail.noReceipts')}</p>
        )}
      </Card>
    </div>
  );
}
