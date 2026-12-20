'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Undo2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { use, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { BackLink } from '@/components/registry/back-link';
import { MovementTypeBadge, Qty } from '@/components/stock/badges';
import { MovementRoute } from '@/components/stock/movement-list';
import { PdfButton } from '@/components/pdf-actions';
import { DeleteButton, DeletedBanner, type DeletedFields } from '@/components/delete-record';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Textarea } from '@/components/ui/field';
import { Alert, Badge, Card, CardHeader, EmptyState, Skeleton } from '@/components/ui/misc';
import { api, ApiError, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName, useDate } from '@/lib/format';
import { useCan } from '@/lib/session';
import { depotLabel, useStockFormat, type Movement } from '@/lib/stock';

function ReverseDialog({ m, onClose }: { m: Movement; onClose: () => void }) {
  const t = useTranslations('stock.movement');
  const tc = useTranslations('common');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (reason.trim().length < 3) return setError('errors.reason_required');
    setBusy(true);
    try {
      const r = await post<Movement>(`/stock/movements/${m.id}/reverse`, { reason: reason.trim() });
      void qc.invalidateQueries();
      toast.success(t('reversedDone', { number: r.number }));
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.body.fields?.reason) setError(e.body.fields.reason);
      else toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      title={t('reverseTitle', { number: m.number })}
      description={t('reverseText')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Button variant="danger" loading={busy} onClick={run}>
            {t('reverse')}
          </Button>
        </>
      }
    >
      <Field label={t('reverseReason')} error={error}>
        {(id, d) => <Textarea id={id} aria-describedby={d} aria-invalid={!!error} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />}
      </Field>
    </Dialog>
  );
}

export default function MovementDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('stock.movement');
  const can = useCan();
  const d = useDate();
  const f = useStockFormat();
  const [reversing, setReversing] = useState(false);
  const q = useQuery({ queryKey: ['stock-movement', id], queryFn: () => api<Movement>(`/stock/movements/${id}`) });

  if (q.isLoading) return <Skeleton className="h-64" />;
  if (!q.data) return <EmptyState title={t('notFound')} action={<Link href="/stock/movements" className="text-brand hover:underline">{t('back')}</Link>} />;
  const m = q.data as Movement & DeletedFields;
  const deleted = Boolean(m.deletedAt);
  const withCost = can('stock.view_cost');
  const reversible = can('stock.move') && !m.reversedById && m.type !== 'REVERSAL' && !deleted;
  const refHref = !m.ref
    ? null
    : m.ref.type === 'MAINTENANCE'
      ? `/maintenance/${m.ref.id}`
      : m.ref.type === 'FAULT'
        ? `/faults/${m.ref.id}`
        : m.ref.type === 'QUOTE'
          ? `/quotes/${m.ref.id}`
          : m.ref.workOrderId
            ? `/work-orders/${m.ref.workOrderId}`
            : null;
  const isCount = m.type === 'COUNT';
  const depotName = (depotId: string) => depotLabel([m.sourceDepot, m.targetDepot].find((x) => x?.id === depotId));
  const showDepotPerLine = m.type === 'TRANSFER' || (m.type === 'REVERSAL' && m.sourceDepot && m.targetDepot);

  const info: [string, ReactNode][] = [
    [t('date'), d.dateTime(m.createdAt)],
    [t('route'), <MovementRoute key="r" m={m} />],
    [t('createdBy'), m.createdBy ? fullName(m.createdBy) : '—'],
  ];
  if (m.supplier) info.push([t('supplier'), m.supplier]);
  if (m.documentNo) info.push([t('documentNo'), m.documentNo]);
  if (m.reason) info.push([t('reason'), m.reason]);
  if (m.purchaseOrder)
    info.push([
      t('purchaseOrder'),
      <Link key="po" href={`/stock/purchase-orders/${m.purchaseOrder.id}`} className="inline-flex items-center gap-1 text-brand hover:underline">
        {m.purchaseOrder.number}
        <ExternalLink className="size-3.5" aria-hidden />
      </Link>,
    ]);
  if (m.ref && refHref)
    info.push([
      t(`ref.${m.ref.type}`),
      <Link key="ref" href={refHref} className="inline-flex items-center gap-1 text-brand hover:underline">
        {m.ref.number ?? t('openRef')}
        <ExternalLink className="size-3.5" aria-hidden />
      </Link>,
    ]);

  return (
    <div className="flex flex-col gap-6">
      {reversing && <ReverseDialog m={m} onClose={() => setReversing(false)} />}
      <div>
        <BackLink href="/stock/movements">{t('back')}</BackLink>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight sm:text-2xl">
            <span dir="ltr">{m.number}</span>
            <MovementTypeBadge type={m.type} />
            {m.reversedById && <Badge>{t('reversedBadge')}</Badge>}
          </h1>
          <div className="flex flex-wrap gap-2">
            {/* Sevk / çıkış / giriş fişi: teslim eden ve alan imzalar; fiyat yok. */}
            {(m.type === 'TRANSFER' || m.type === 'OUT' || m.type === 'IN') && (
              <PdfButton url={`/api/v1/stock/movements/${m.id}/pdf`} filename={`${m.number}.pdf`} label={t(`pdf.${m.type}`)} />
            )}
            {reversible && (
              <Button variant="secondary" onClick={() => setReversing(true)}>
                <Undo2 className="size-4" aria-hidden />
                {t('reverse')}
              </Button>
            )}
            {!deleted && can('stock.move') && m.type !== 'REVERSAL' && <DeleteButton path={`/stock/movements/${m.id}`} listHref="/stock/movements" />}
          </div>
        </div>
      </div>
      <DeletedBanner record={m} path={`/stock/movements/${m.id}`} canRestore={can('stock.move')} />
      {m.reversedById && (
        <Alert tone="warning">
          {t('reversedAlert')}{' '}
          <Link href={`/stock/movements/${m.reversedById}`} className="font-medium underline">
            {t('openReversal')}
          </Link>
        </Alert>
      )}
      {m.reversalOfId && (
        <Alert tone="brand">
          {t('reversalOf')}{' '}
          <Link href={`/stock/movements/${m.reversalOfId}`} className="font-medium underline">
            {t('openOriginal')}
          </Link>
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
        <CardHeader title={t('lines')} />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-xs text-muted">
                <th className="px-4 py-2.5 text-start font-medium">{t('col.material')}</th>
                {showDepotPerLine && <th className="px-4 py-2.5 text-start font-medium">{t('col.depot')}</th>}
                {isCount && <th className="px-4 py-2.5 text-end font-medium">{t('col.expected')}</th>}
                {isCount && <th className="px-4 py-2.5 text-end font-medium">{t('col.counted')}</th>}
                <th className="px-4 py-2.5 text-end font-medium">{isCount ? t('col.difference') : t('col.quantity')}</th>
                {withCost && m.type === 'IN' && <th className="px-4 py-2.5 text-end font-medium">{t('col.unitCost')}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {m.lines.map((l) => (
                <tr key={l.id}>
                  <td className="px-4 py-3">
                    <Link href={`/stock/materials/${l.material.id}`} className="font-medium hover:underline">
                      {l.material.name}
                    </Link>
                    <span className="block text-xs text-muted">{l.material.code}</span>
                  </td>
                  {showDepotPerLine && <td className="px-4 py-3 text-muted">{depotName(l.depotId)}</td>}
                  {isCount && <td className="px-4 py-3 text-end">{l.expectedQuantity === null ? '—' : <Qty value={l.expectedQuantity} unit={l.material.unit} />}</td>}
                  {isCount && <td className="px-4 py-3 text-end">{l.countedQuantity === null ? '—' : <Qty value={l.countedQuantity} unit={l.material.unit} />}</td>}
                  <td className="px-4 py-3 text-end">
                    <span className={l.quantity > 0 ? 'text-success' : 'text-danger'}>
                      {l.quantity > 0 ? '+' : ''}
                      <Qty value={l.quantity} unit={l.material.unit} className={l.quantity > 0 ? 'text-success' : ''} />
                    </span>
                  </td>
                  {withCost && m.type === 'IN' && <td className="px-4 py-3 text-end tabular-nums text-muted">{f.money(l.unitCost)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
