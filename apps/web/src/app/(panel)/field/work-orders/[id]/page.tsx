'use client';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, MapPin, Navigation, QrCode } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { use, useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { BackLink } from '@/components/registry/back-link';
import { directionsUrl } from '@/components/registry/location-picker';
import { Button } from '@/components/ui/button';
import { Alert, Card, CardHeader, EmptyState, Skeleton } from '@/components/ui/misc';
import {
  ElevatorWorkBadge,
  StepProgress,
  WorkOrderStatusBadge,
  WorkOrderTypeBadge,
} from '@/components/work-orders/badges';
import { ExtraWorkCard, SyncBanner, UsageCard } from '@/components/work-orders/field';
import {
  CallManager,
  CustomerTasksCard,
  DeliverForm,
  DeliveryCard,
  EntriesCard,
  InspectionCard,
  StepsCard,
  useFieldSubmit,
  useRefreshWorkOrder,
} from '@/components/work-orders/sections';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';
import { currentPosition } from '@/lib/maintenance';
import { useDay } from '@/lib/quotes';
import { useMe } from '@/lib/session';
import { FIELD_OPEN, fieldQueue, flushFieldQueue, type WorkOrderDetail } from '@/lib/work-orders';

function ArrivalCard({ w }: { w: WorkOrderDetail }) {
  const t = useTranslations('workOrders.field');
  const d = useDate();
  const me = useMe();
  const submit = useFieldSubmit(w);
  const [busy, setBusy] = useState(false);
  const mine = w.entries.find((e) => e.kind === 'ARRIVAL' && e.createdBy?.id === me.user.id);
  const installing = w.type === 'INSTALLATION' && w.elevators.some((e) => e.lifecycle === 'INSTALLING');
  const b = w.building;
  return (
    <Card>
      <CardHeader
        title={t('arrival')}
        description={
          mine
            ? t('arrivedAt', { time: d.dateTime(mine.occurredAt) })
            : installing
              ? t('arrivalHintInstall')
              : t('arrivalHint')
        }
      />
      <div className="grid gap-2 p-4 sm:grid-cols-2">
        <Link href={`/field/scan?mode=workorder&wo=${w.id}`}>
          <Button variant={mine ? 'secondary' : 'primary'} className="h-12 w-full text-base">
            <QrCode className="size-5" aria-hidden />
            {t('scanQr')}
          </Button>
        </Link>
        {installing && (
          <Button
            variant="secondary"
            className="h-12 w-full text-base"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              const location = await currentPosition();
              if (!location) {
                setBusy(false);
                toast.error(t('noLocation'));
                return;
              }
              const ok = await submit({
                kind: 'arrive',
                path: `/work-orders/${w.id}/arrive`,
                method: 'POST',
                data: { method: 'LOCATION', code: '', qrSkipReason: '', location },
                label: w.number,
              });
              setBusy(false);
              if (ok) toast.success(t('arrived'));
            }}
          >
            <MapPin className="size-5" aria-hidden />
            {t('byLocation')}
          </Button>
        )}
        {b.latitude !== null && b.longitude !== null && (
          <a
            href={directionsUrl(b.latitude, b.longitude)}
            target="_blank"
            rel="noreferrer"
            className="sm:col-span-2"
          >
            <Button variant="ghost" className="h-11 w-full">
              <Navigation className="size-4" aria-hidden />
              {t('directions')}
            </Button>
          </a>
        )}
      </div>
    </Card>
  );
}

function FieldWorkOrder({ w }: { w: WorkOrderDetail }) {
  const t = useTranslations('workOrders.field');
  const tw = useTranslations('workOrders');
  const day = useDay();
  const errorText = useErrorText();
  const refresh = useRefreshWorkOrder(w.id);
  const { confirm, dialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  const open = FIELD_OPEN.includes(w.status);
  const field = w.permissions.field && open;
  const canComplete = w.permissions.deliver && w.status === 'IN_PROGRESS';
  const showInspection = w.inspectionRequired || !!w.inspection;

  const complete = async () => {
    setBusy(true);
    try {
      // Önce bekleyen saha kayıtları gitmeli; aksi halde sunucu eksik adım görür.
      await flushFieldQueue();
      if (fieldQueue().some((o) => o.workOrderId === w.id)) {
        toast.error(t('syncFirst'));
        return;
      }
      await post(`/work-orders/${w.id}/complete`);
      toast.success(t('completed'));
      refresh();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={canComplete ? 'flex flex-col gap-4 pb-28' : 'flex flex-col gap-4'}>
      {dialog}
      <div>
        <BackLink href="/field/work-orders">{t('listTitle')}</BackLink>
        <h1 className="text-xl font-semibold tracking-tight">{w.building.name}</h1>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
          <span className="font-mono">{w.number}</span>
          <WorkOrderTypeBadge type={w.type} />
          <WorkOrderStatusBadge status={w.status} holdReason={w.holdReason} />
        </p>
        {w.title && <p className="mt-1 text-sm">{w.title}</p>}
        <p className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-muted">
          {w.elevators.map((e) => (
            <span key={e.id} className="inline-flex items-center gap-1">
              {e.name} <span className="font-mono">{e.code}</span>
              {e.lifecycle === 'INSTALLING' && <ElevatorWorkBadge status="INSTALLING" />}
            </span>
          ))}
          {w.plannedStart && <span>· {`${day(w.plannedStart)} – ${day(w.plannedEnd)}`}</span>}
        </p>
      </div>
      <SyncBanner workOrderId={w.id} />
      <CallManager w={w} />
      {w.status === 'ON_HOLD' && (
        <Alert tone="warning">
          {tw('detail.onHoldShort', { reason: w.holdReason ? tw(`hold.${w.holdReason}`) : '' })}
        </Alert>
      )}
      {w.status === 'CANCELLED' && (
        <Alert tone="warning">{tw('detail.cancelled', { reason: w.cancelReason ?? '' })}</Alert>
      )}
      {field && <ArrivalCard w={w} />}
      <StepProgress done={w.stepCounts.done} total={w.stepCounts.total} />
      <StepsCard w={w} canMark={w.permissions.field} />
      <CustomerTasksCard w={w} canMark={w.permissions.field} />
      {showInspection && <InspectionCard w={w} canAnswer={w.permissions.field} />}
      {field && <UsageCard w={w} />}
      {w.permissions.field && [...FIELD_OPEN, 'COMPLETED'].includes(w.status) && <ExtraWorkCard w={w} />}
      {w.status === 'COMPLETED' && w.permissions.deliver && (
        <Card>
          <CardHeader title={t('deliverTitle')} description={t('deliverHint')} />
          <div className="p-4">
            <DeliverForm w={w} onDone={() => window.scrollTo({ top: 0 })} />
          </div>
        </Card>
      )}
      {w.status === 'COMPLETED' && !w.permissions.deliver && (
        <Alert tone="success">{t('completedWaiting')}</Alert>
      )}
      {w.status === 'DELIVERED' && <DeliveryCard w={w} />}
      <EntriesCard w={w} limit={5} />
      {canComplete && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface/95 p-3 backdrop-blur lg:ps-68">
          <div className="flex flex-col gap-1.5">
            {w.stepCounts.requiredDone < w.stepCounts.required && (
              <p className="text-center text-[13px] text-muted">
                {t('stepsLeft', { count: w.stepCounts.required - w.stepCounts.requiredDone })}
              </p>
            )}
            <Button
              className="h-12 w-full text-base"
              loading={busy}
              onClick={() =>
                confirm({
                  title: tw('detail.completeTitle'),
                  description: tw('detail.completeText'),
                  confirmLabel: tw('detail.complete'),
                  run: complete,
                })
              }
            >
              <CheckCircle2 className="size-5" aria-hidden />
              {tw('detail.complete')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function FieldWorkOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('workOrders.field');
  const q = useQuery({
    queryKey: ['work-order', id],
    queryFn: () => api<WorkOrderDetail>(`/work-orders/${id}`),
    retry: false,
  });
  if (q.isLoading) return <Skeleton className="h-96" />;
  if (!q.data)
    return (
      <EmptyState
        title={t('notFound')}
        description={t('notFoundText')}
        action={
          <Link href="/field/work-orders" className="text-brand hover:underline">
            {t('listTitle')}
          </Link>
        }
      />
    );
  return <FieldWorkOrder w={q.data} />;
}
