'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, FileText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { use, useState } from 'react';
import { toast } from 'sonner';
import { BackLink } from '@/components/registry/back-link';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Alert, Badge, Card, CardHeader, EmptyState, Skeleton } from '@/components/ui/misc';
import { StepProgress, WorkOrderStatusBadge, WorkOrderTypeBadge } from '@/components/work-orders/badges';
import { api, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { fullName, useDate } from '@/lib/format';
import { useDay } from '@/lib/quotes';
import type { PortalWorkOrder } from '@/lib/work-orders';

/** Bina yöneticisi iş emrini izler; teslimden sonra tutanağı indirir ve "Teslim aldım" der. */
export default function PortalWorkOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('workOrders.portal');
  const tw = useTranslations('workOrders');
  const qc = useQueryClient();
  const d = useDate();
  const day = useDay();
  const errorText = useErrorText();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const key = ['portal', 'work-order', id];
  const q = useQuery({
    queryKey: key,
    queryFn: () => api<PortalWorkOrder>(`/portal/work-orders/${id}`),
    retry: false,
  });
  if (q.isLoading) return <Skeleton className="h-96" />;
  if (!q.data)
    return (
      <EmptyState
        title={t('notFound')}
        action={
          <Link href="/portal/work-orders" className="text-brand hover:underline">
            {t('title')}
          </Link>
        }
      />
    );
  const w = q.data;
  const ack = async () => {
    setBusy(true);
    try {
      qc.setQueryData(key, await post<PortalWorkOrder>(`/portal/work-orders/${id}/ack-delivery`));
      void qc.invalidateQueries({ queryKey: ['portal', 'work-orders'] });
      toast.success(t('acked'));
      setConfirm(false);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const pending = w.status === 'DELIVERED' ? [] : w.pendingCustomerTasks;
  return (
    <div className={w.canAcknowledge ? 'flex flex-col gap-6 pb-24' : 'flex flex-col gap-6'}>
      <div>
        <BackLink href="/portal/work-orders">{t('title')}</BackLink>
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
          {w.title || tw(`type.${w.type}`)}
        </h1>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
          <span className="font-mono">{w.number}</span>
          <WorkOrderTypeBadge type={w.type} />
          <WorkOrderStatusBadge status={w.status} holdReason={w.holdReason} />
          <span>{w.building.name}</span>
        </p>
        {w.elevators.length > 0 && (
          <p className="mt-1 text-sm">{w.elevators.map((e) => `${e.name} (${e.code})`).join(', ')}</p>
        )}
      </div>

      {pending.length > 0 && (
        <Card className="border-warning/50">
          <CardHeader title={t('fromYou')} description={t('fromYouText')} />
          <ul className="divide-y divide-line">
            {pending.map((x) => (
              <li key={x.id} className="bg-warning-soft/40 px-5 py-3 text-sm font-medium">
                {x.title}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <CardHeader title={t('progress')} />
        <div className="flex flex-col gap-4 p-5 text-sm">
          <StepProgress done={w.steps.done} total={w.steps.total} />
          <dl className="grid gap-3 sm:grid-cols-3">
            <div>
              <dt className="text-muted">{t('planned')}</dt>
              <dd>{w.plannedStart ? `${day(w.plannedStart)} – ${day(w.plannedEnd)}` : t('notPlanned')}</dd>
            </div>
            <div>
              <dt className="text-muted">{t('started')}</dt>
              <dd>{d.date(w.startedAt)}</dd>
            </div>
            <div>
              <dt className="text-muted">{t('completed')}</dt>
              <dd>{d.date(w.completedAt)}</dd>
            </div>
          </dl>
        </div>
      </Card>

      {w.customerTasks.length > 0 && (
        <Card>
          <CardHeader title={t('tasks')} />
          <ul className="divide-y divide-line">
            {w.customerTasks.map((x) => (
              <li
                key={x.id}
                className={cn(
                  'flex items-center gap-3 px-5 py-3 text-sm',
                  x.status === 'PENDING' && 'bg-warning-soft/40',
                )}
              >
                <span className="flex-1">{x.title}</span>
                <Badge tone={x.status === 'DONE' ? 'success' : 'warning'}>
                  {tw(`taskStatus.${x.status}`)}
                </Badge>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {w.delivery && (
        <Card>
          <CardHeader
            title={t('delivery')}
            actions={
              w.hasDeliveryPdf && (
                <a href={`/api/v1/portal/work-orders/${id}/delivery-pdf`} target="_blank" rel="noreferrer">
                  <Button size="sm" variant="secondary">
                    <FileText className="size-4" aria-hidden />
                    {t('pdf')}
                  </Button>
                </a>
              )
            }
          />
          <dl className="grid gap-3 p-5 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted">{t('deliveredAt')}</dt>
              <dd>{d.dateTime(w.delivery.deliveredAt)}</dd>
            </div>
            <div>
              <dt className="text-muted">{t('receiver')}</dt>
              <dd>
                {w.delivery.receiverName}
                {!w.delivery.signed ? ` · ${t('unsigned')}` : ''}
              </dd>
            </div>
            <div>
              <dt className="text-muted">{t('warrantyUntil')}</dt>
              <dd>{day(w.delivery.warrantyUntil)}</dd>
            </div>
            <div>
              <dt className="text-muted">{t('ack')}</dt>
              <dd>
                {w.delivery.acknowledgedAt
                  ? t('ackedBy', {
                      name: w.delivery.acknowledgedBy ? fullName(w.delivery.acknowledgedBy) : '—',
                      time: d.dateTime(w.delivery.acknowledgedAt),
                    })
                  : t('ackWaiting')}
              </dd>
            </div>
          </dl>
        </Card>
      )}
      {w.delivery?.acknowledgedAt && <Alert tone="success">{t('ackDone')}</Alert>}

      {w.canAcknowledge && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface/95 p-3 backdrop-blur lg:ps-68">
          <div className="mx-auto max-w-xl">
            <Button className="h-12 w-full text-base" onClick={() => setConfirm(true)}>
              <CheckCircle2 className="size-5" aria-hidden />
              {t('ackButton')}
            </Button>
          </div>
        </div>
      )}
      <Dialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t('ackTitle')}
        description={t('ackText', { number: w.number })}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirm(false)}>
              {t('back')}
            </Button>
            <Button loading={busy} onClick={ack}>
              {t('ackConfirm')}
            </Button>
          </>
        }
      />
    </div>
  );
}
