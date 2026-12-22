'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveRestore, Factory, Mail, Pencil, Phone, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { use, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { BackLink } from '@/components/registry/back-link';
import { PurchaseOrderStatusBadge } from '@/components/stock/badges';
import { SupplierDialog } from '@/components/stock/supplier-dialog';
import { Button, DangerActions, LinkButton } from '@/components/ui/button';
import { Alert, Badge, Card, CardHeader, EmptyState, Skeleton } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { displayPhone, fullName, useDate } from '@/lib/format';
import { useCan } from '@/lib/session';
import { useStockFormat, type SupplierDetail } from '@/lib/stock';

export default function SupplierPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('stock.suppliers');
  const tp = useTranslations('stock.purchaseOrders');
  const tc = useTranslations('common');
  const can = useCan();
  const d = useDate();
  const f = useStockFormat();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ['supplier', id], queryFn: () => api<SupplierDetail>(`/stock/suppliers/${id}`) });

  if (q.isLoading) return <Skeleton className="h-64" />;
  if (!q.data) return <EmptyState title={t('notFound')} action={<Link href="/stock/suppliers" className="text-brand hover:underline">{t('back')}</Link>} />;
  const s = q.data;
  const manage = can('stock.manage');
  const withCost = can('stock.view_cost');

  const toggleArchive = async () => {
    setBusy(true);
    try {
      await post(`/stock/suppliers/${s.id}/${s.archivedAt ? 'restore' : 'archive'}`, {});
      void qc.invalidateQueries({ queryKey: ['supplier'] });
      void qc.invalidateQueries({ queryKey: ['suppliers'] });
      void qc.invalidateQueries({ queryKey: ['material-suppliers'] });
      toast.success(s.archivedAt ? t('restored') : t('archivedDone'));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const info: [string, ReactNode][] = [
    [t('field.contactName'), s.contactName ?? '—'],
    [
      t('field.phone'),
      s.phone ? (
        <a key="p" href={`tel:${s.phone.replace(/\s/g, '')}`} className="inline-flex items-center gap-1.5 text-brand hover:underline" dir="ltr">
          <Phone className="size-3.5" aria-hidden />
          {displayPhone(s.phone)}
        </a>
      ) : (
        '—'
      ),
    ],
    [
      t('field.email'),
      s.email ? (
        <a key="e" href={`mailto:${s.email}`} className="inline-flex items-center gap-1.5 text-brand hover:underline" dir="ltr">
          <Mail className="size-3.5" aria-hidden />
          {s.email}
        </a>
      ) : (
        '—'
      ),
    ],
    [t('field.tax'), [s.taxOffice, s.taxNumber].filter(Boolean).join(' · ') || '—'],
  ];
  if (s.address) info.push([t('field.address'), s.address]);
  if (s.note) info.push([t('field.note'), s.note]);

  return (
    <div className="flex flex-col gap-6">
      {editing && <SupplierDialog open onOpenChange={setEditing} supplier={s} />}
      <div>
        <BackLink href="/stock/suppliers">{t('back')}</BackLink>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight sm:text-2xl">
            <span className="grid size-10 place-items-center rounded-xl bg-brand-soft text-brand-strong [&>svg]:size-5">
              <Factory aria-hidden />
            </span>
            {s.name}
            {s.archivedAt && <Badge>{tc('archived')}</Badge>}
          </h1>
          <div className="flex flex-wrap gap-2">
            {manage && !s.archivedAt && (
              <LinkButton href={`/stock/purchase-orders/new?supplier=${encodeURIComponent(s.name)}`}>
                <Plus className="size-4" aria-hidden />
                {t('newOrder')}
              </LinkButton>
            )}
            {manage && (
              <Button variant="secondary" onClick={() => setEditing(true)}>
                <Pencil className="size-4" aria-hidden />
                {tc('edit')}
              </Button>
            )}
            <DangerActions>
              {manage && (
                <Button variant="secondary" loading={busy} onClick={toggleArchive}>
                  {s.archivedAt ? <ArchiveRestore className="size-4" aria-hidden /> : <Archive className="size-4" aria-hidden />}
                  {s.archivedAt ? tc('restore') : tc('archive')}
                </Button>
              )}
            </DangerActions>
          </div>
        </div>
      </div>
      {s.archivedAt && <Alert tone="warning">{t('archivedAlert')}</Alert>}

      <Card>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 p-5 text-sm sm:grid-cols-2">
          {info.map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-muted">{k}</dt>
              <dd className="mt-0.5 whitespace-pre-line wrap-anywhere">{v}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <Card>
        <CardHeader title={t('orders')} />
        {s.orders.length ? (
          <ul className="divide-y divide-line">
            {s.orders.map((o) => (
              <li key={o.id}>
                <Link href={`/stock/purchase-orders/${o.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3 text-sm hover:bg-canvas/60">
                  <span className="font-mono font-medium" dir="ltr">
                    {o.number}
                  </span>
                  <PurchaseOrderStatusBadge status={o.status} />
                  <span className="text-muted">{d.date(o.createdAt)}</span>
                  <span className="text-muted">{tp('progress', { received: o.receivedLineCount, total: o.lineCount })}</span>
                  {o.overdue && o.expectedDate && <span className="font-medium text-danger">{tp('overdueOn', { date: d.date(o.expectedDate) })}</span>}
                  {withCost && o.total && <span className="ms-auto tabular-nums text-muted">{f.money(Number(o.total), o.currency)}</span>}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-5 pb-5 text-sm text-muted">{t('noOrders')}</p>
        )}
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title={t('receipts')} description={t('receiptsHint')} />
          {s.movements.length ? (
            <ul className="divide-y divide-line">
              {s.movements.map((m) => (
                <li key={m.id}>
                  <Link href={`/stock/movements/${m.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3 text-sm hover:bg-canvas/60">
                    <span className="font-mono font-medium" dir="ltr">
                      {m.number}
                    </span>
                    <span className="text-muted">{d.date(m.createdAt)}</span>
                    <span className="text-muted">{t('lineCount', { count: m.lineCount })}</span>
                    {m.documentNo && <span className="text-muted">{tp('detail.documentNo', { no: m.documentNo })}</span>}
                    {m.purchaseOrder && <span className="text-muted" dir="ltr">{m.purchaseOrder.number}</span>}
                    {m.reversedById && <Badge>{tp('detail.reversed')}</Badge>}
                    <span className="sr-only">{fullName(m.createdBy)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-5 pb-5 text-sm text-muted">{t('noReceipts')}</p>
          )}
        </Card>
        <Card>
          <CardHeader title={t('materials')} description={t('materialsHint')} />
          {s.materials.length ? (
            <ul className="divide-y divide-line">
              {s.materials.map((m) => (
                <li key={m.id}>
                  <Link href={`/stock/materials/${m.id}`} className={cn('flex items-center gap-3 px-5 py-3 text-sm hover:bg-canvas/60')}>
                    <span className="font-mono text-[13px] text-muted">{m.code}</span>
                    <span className="font-medium">{m.name}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-5 pb-5 text-sm text-muted">{t('noMaterials')}</p>
          )}
        </Card>
      </div>
    </div>
  );
}
