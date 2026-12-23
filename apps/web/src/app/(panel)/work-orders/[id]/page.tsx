'use client';
import { useQuery } from '@tanstack/react-query';
import {
  Ban,
  CalendarClock,
  CalendarRange,
  CheckCircle2,
  FilePlus2,
  Pause,
  Play,
  Truck,
  UsersRound,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { QuoteStatusBadge } from '@/components/quotes/badges';
import { SimpleDialog } from '@/components/quotes/quote-dialogs';
import { BackLink } from '@/components/registry/back-link';
import { DeleteButton, DeletedBanner, type DeletedFields } from '@/components/delete-record';
import { LinkedRecordsBand } from '@/components/chain/linked-records';
import { Button, DangerActions } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox } from '@/components/ui/field';
import { Alert, Badge, Card, CardHeader, EmptyState, Skeleton } from '@/components/ui/misc';
import { WorkOrderBillingCard } from '@/components/account/customer-cards';
import { useCan } from '@/lib/session';
import {
  ElevatorWorkBadge,
  StepProgress,
  WorkOrderPriorityBadge,
  WorkOrderStatusBadge,
  WorkOrderTypeBadge,
} from '@/components/work-orders/badges';
import { HoldDialog, MaterialsCard, PlanDialog } from '@/components/work-orders/office';
import {
  CallManager,
  CustomerTasksCard,
  DeliverForm,
  DeliveryCard,
  EntriesCard,
  InspectionCard,
  StepsCard,
  useRefreshWorkOrder,
} from '@/components/work-orders/sections';
import { api, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { formatPhone, fullName, useDate } from '@/lib/format';
import { useDay } from '@/lib/quotes';
import { canPostponeWorkOrder, FIELD_OPEN, type WorkOrderDetail } from '@/lib/work-orders';
import { WorkOrderPostponeDialog } from '@/components/work-orders/work-order-menu';
import { PdfButton } from '@/components/pdf-actions';

type Tab = 'steps' | 'materials' | 'tasks' | 'inspection' | 'entries' | 'delivery';
type DialogKind = 'plan' | 'postpone' | 'hold' | 'cancel' | 'deliver' | 'addendum' | 'complete' | null;

/** Ofisten kapatma: kalan zorunlu adımlar listelenir; "yapıldı say" işaretli gelir (kapatanın adıyla yazılır). */
function OfficeCompleteDialog({ pending, onOpenChange, onConfirm }: { pending: string[]; onOpenChange: (o: boolean) => void; onConfirm: (markRemainingDone: boolean) => Promise<void> }) {
  const t = useTranslations('workOrders.detail');
  const tc = useTranslations('common');
  const [mark, setMark] = useState(true);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      icon={<CheckCircle2 />}
      title={t('completeTitle')}
      description={t('officeComplete.text')}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {tc('cancel')}
          </Button>
          <Button
            loading={busy}
            disabled={!mark}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm(true);
              } finally {
                setBusy(false);
              }
            }}
          >
            {t('complete')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Checkbox label={t('officeComplete.mark', { count: pending.length })} checked={mark} onChange={(e) => setMark(e.target.checked)} />
        <ul className="list-inside list-disc ps-1 text-sm text-muted">
          {pending.slice(0, 8).map((p, i) => (
            <li key={i}>{p}</li>
          ))}
          {pending.length > 8 && <li>{t('officeComplete.more', { count: pending.length - 8 })}</li>}
        </ul>
        {!mark && <Alert tone="warning">{t('officeComplete.unmarked')}</Alert>}
      </div>
    </Dialog>
  );
}

function Detail({ w }: { w: WorkOrderDetail }) {
  const t = useTranslations('workOrders.detail');
  const tw = useTranslations('workOrders');
  const d = useDate();
  const day = useDay();
  const router = useRouter();
  const errorText = useErrorText();
  const refresh = useRefreshWorkOrder(w.id);
  const { confirm, dialog: confirmDialog } = useConfirm();
  const [tab, setTab] = useState<Tab>(w.status === 'DELIVERED' ? 'delivery' : 'steps');
  const open = FIELD_OPEN.includes(w.status);
  // Listedeki basılı tutma menüsünden "Planla" ile gelince plan penceresi açık gelir (Cenk 22.12).
  const [dialog, setDialog] = useState<DialogKind>(() => {
    if (typeof window === 'undefined' || new URLSearchParams(window.location.search).get('open') !== 'plan') return null;
    window.history.replaceState(window.history.state, '', window.location.pathname);
    return w.permissions.manage && open ? 'plan' : null;
  });
  const [busy, setBusy] = useState(false);
  const delivered = w.status === 'DELIVERED';
  const deleted = Boolean((w as typeof w & DeletedFields).deletedAt);
  const manage = w.permissions.manage && !deleted;
  const can = useCan();
  const pendingTasks = w.customerTasks.filter((x) => x.status === 'PENDING').length;
  const extraEntries = w.entries.filter((e) => e.kind === 'EXTRA_WORK').length;
  const pendingSteps = w.steps.filter((x) => x.required && x.status === 'TODO');

  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try {
      await fn();
      if (done) toast.success(done);
      refresh();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const tabs: { key: Tab; label: string; badge?: number | null; tone?: 'danger' | 'warning' }[] = [
    { key: 'steps', label: tw('tab.steps'), badge: null },
    {
      key: 'materials',
      label: tw('tab.materials'),
      badge: w.materials.filter((m) => m.missing > 0).length || null,
      tone: 'danger',
    },
    { key: 'tasks', label: tw('tab.tasks'), badge: pendingTasks || null, tone: 'warning' },
    ...(w.inspectionRequired || w.inspection || open
      ? [
          {
            key: 'inspection' as const,
            label: tw('tab.inspection'),
            badge: w.inspection?.summary.notOk || null,
            tone: 'danger' as const,
          },
        ]
      : []),
    { key: 'entries', label: tw('tab.entries'), badge: extraEntries || null, tone: 'warning' },
    ...(delivered ? [{ key: 'delivery' as const, label: tw('tab.delivery') }] : []),
  ];

  return (
    <div className="flex flex-col gap-6">
      {confirmDialog}
      <div>
        <BackLink href="/work-orders">{t('back')}</BackLink>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight sm:text-2xl">
              <span className="font-mono">{w.number}</span>
              <WorkOrderStatusBadge status={w.status} holdReason={w.holdReason} />
              <WorkOrderTypeBadge type={w.type} />
              <WorkOrderPriorityBadge priority={w.priority} />
            </h1>
            {w.title && <p className="mt-1 font-medium">{w.title}</p>}
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
              <Link href={`/customers/${w.customer.id}`} className="text-brand hover:underline">
                {w.customer.name}
              </Link>
              ·
              <Link href={`/buildings/${w.building.id}`} className="hover:underline">
                {w.building.name}
              </Link>
              {w.quote && (
                <>
                  ·
                  <Link href={`/quotes/${w.quote.id}`} className="font-mono hover:underline">
                    {w.quote.number}
                  </Link>
                </>
              )}
            </p>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm">
              {w.elevators.map((e) => (
                <Link
                  key={e.id}
                  href={`/elevators/${e.id}`}
                  className="inline-flex items-center gap-1.5 hover:underline"
                >
                  {e.name} <span className="font-mono text-xs text-muted">{e.code}</span>
                  {e.lifecycle === 'INSTALLING' && <ElevatorWorkBadge status="INSTALLING" />}
                </Link>
              ))}
            </p>
          </div>
          {!deleted && <div className="flex flex-wrap gap-2">
            {manage && open && (
              <Button
                variant={w.status === 'TO_PLAN' ? 'primary' : 'secondary'}
                onClick={() => setDialog('plan')}
              >
                <CalendarRange className="size-4" aria-hidden />
                {w.status === 'TO_PLAN' ? t('plan') : t('replan')}
              </Button>
            )}
            {manage && canPostponeWorkOrder(w) && (
              <Button variant="secondary" onClick={() => setDialog('postpone')}>
                <CalendarClock className="size-4" aria-hidden />
                {tw('menu.postpone')}
              </Button>
            )}
            {((w.permissions.deliver && w.status === 'IN_PROGRESS') || (manage && (w.status === 'PLANNED' || w.status === 'IN_PROGRESS'))) && (
              <Button
                loading={busy}
                variant={w.status === 'PLANNED' ? 'secondary' : 'primary'}
                onClick={() =>
                  // 19.12.2026: ofis kalan zorunlu adımları tek seferde "yapıldı" sayarak kapatır.
                  manage && pendingSteps.length
                    ? setDialog('complete')
                    : confirm({
                        title: t('completeTitle'),
                        description: t('completeText'),
                        confirmLabel: t('complete'),
                        run: () => run(() => post(`/work-orders/${w.id}/complete`, {}), t('completed')),
                      })
                }
              >
                <CheckCircle2 className="size-4" aria-hidden />
                {t('complete')}
              </Button>
            )}
            {w.permissions.deliver && w.status === 'COMPLETED' && (
              <Button onClick={() => setDialog('deliver')}>
                <Truck className="size-4" aria-hidden />
                {t('deliver')}
              </Button>
            )}
            {(manage || (w.permissions.field && w.permissions.responsible)) &&
              open &&
              w.status !== 'ON_HOLD' && (
                <Button variant="secondary" onClick={() => setDialog('hold')}>
                  <Pause className="size-4" aria-hidden />
                  {t('hold')}
                </Button>
              )}
            {(manage || (w.permissions.field && w.permissions.responsible)) && w.status === 'ON_HOLD' && (
              <Button
                variant="secondary"
                loading={busy}
                onClick={() => run(() => post(`/work-orders/${w.id}/resume`), t('resumed'))}
              >
                <Play className="size-4" aria-hidden />
                {t('resume')}
              </Button>
            )}
            {delivered && (
              <PdfButton url={`/api/v1/work-orders/${w.id}/delivery-pdf`} filename={`${w.number}-teslim-tutanagi.pdf`} label={t('deliveryPdf')} />
            )}
            {delivered && (manage || w.permissions.deliver) && (
              <Button variant="secondary" onClick={() => setDialog('addendum')}>
                <FilePlus2 className="size-4" aria-hidden />
                {t('addendum')}
              </Button>
            )}
            <DangerActions>
              {manage && (open || w.status === 'COMPLETED') && (
                <Button variant="dangerOutline" onClick={() => setDialog('cancel')}>
                  <Ban className="size-4" aria-hidden />
                  {t('cancel')}
                </Button>
              )}
              {manage && !delivered && <DeleteButton path={`/work-orders/${w.id}`} listHref="/work-orders" />}
            </DangerActions>
          </div>}
        </div>
      </div>
      <DeletedBanner record={w as typeof w & DeletedFields} path={`/work-orders/${w.id}`} canRestore={w.permissions.manage} />
      <LinkedRecordsBand type="work_order" id={w.id} listHref="/work-orders" />

      {w.status === 'ON_HOLD' && (
        <Alert tone="warning">
          {t('onHold', {
            reason: w.holdReason ? tw(`hold.${w.holdReason}`) : '',
            time: d.dateTime(w.heldAt),
          })}
          {w.holdNote ? ` · ${w.holdNote}` : ''}
        </Alert>
      )}
      {w.overdue && <Alert tone="danger">{t('overdue', { date: day(w.plannedEnd) })}</Alert>}
      {w.materialMissing && open && (
        <Alert tone="danger">
          {t('materialMissing')}{' '}
          <button type="button" className="font-medium underline" onClick={() => setTab('materials')}>
            {t('seeMaterials')}
          </button>
        </Alert>
      )}
      {w.status === 'CANCELLED' && (
        <Alert tone="warning">{t('cancelled', { reason: w.cancelReason ?? '' })}</Alert>
      )}
      {delivered && <Alert tone="success">{t('deliveredLocked')}</Alert>}
      {w.reason && <Alert tone="brand">{t('noQuoteReason', { reason: w.reason })}</Alert>}

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <div role="tablist" aria-label={t('sections')} className="-mx-1 flex gap-1 overflow-x-auto px-1">
            {tabs.map((x) => (
              <button
                key={x.key}
                role="tab"
                aria-selected={tab === x.key}
                onClick={() => setTab(x.key)}
                className={cn(
                  'inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm font-medium whitespace-nowrap',
                  tab === x.key
                    ? 'bg-brand-soft text-brand-strong'
                    : 'text-muted hover:bg-surface hover:text-ink',
                )}
              >
                {x.label}
                {x.badge ? <Badge tone={x.tone}>{x.badge}</Badge> : null}
              </button>
            ))}
          </div>
          {tab === 'steps' && <StepsCard w={w} canMark={w.permissions.field} />}
          {tab === 'materials' && <MaterialsCard w={w} />}
          {tab === 'tasks' && <CustomerTasksCard w={w} canMark={w.permissions.field} />}
          {tab === 'tasks' && !w.customerTasks.length && !manage && <EmptyState title={tw('tasks.none')} />}
          {tab === 'inspection' && <InspectionCard w={w} canAnswer={w.permissions.field} />}
          {tab === 'entries' && (
            <>
              {w.extraQuotes.length > 0 && (
                <Card>
                  <CardHeader title={t('extraQuotes')} />
                  <ul className="divide-y divide-line">
                    {w.extraQuotes.map((q) => (
                      <li key={q.id}>
                        <Link
                          href={`/quotes/${q.id}`}
                          className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-canvas/60"
                        >
                          <span className="flex-1 font-mono">{q.number}</span>
                          <QuoteStatusBadge status={q.status as 'DRAFT'} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
              <EntriesCard w={w} />
            </>
          )}
          {tab === 'delivery' && <DeliveryCard w={w} />}
        </div>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader title={t('summary')} />
            <div className="flex flex-col gap-4 p-5 text-sm">
              <StepProgress done={w.stepCounts.done} total={w.stepCounts.total} />
              <dl className="flex flex-col gap-2.5">
                <div>
                  <dt className="text-muted">{t('planned')}</dt>
                  <dd className={cn(w.overdue && 'font-medium text-danger')}>
                    {w.plannedStart ? `${day(w.plannedStart)} – ${day(w.plannedEnd)}` : t('notPlanned')}
                  </dd>
                </div>
                {w.startedAt && (
                  <div>
                    <dt className="text-muted">{t('started')}</dt>
                    <dd>{d.dateTime(w.startedAt)}</dd>
                  </div>
                )}
                {w.completedAt && (
                  <div>
                    <dt className="text-muted">{t('completedAt')}</dt>
                    <dd>
                      {d.dateTime(w.completedAt)}
                      {w.completedBy ? ` · ${fullName(w.completedBy)}` : ''}
                    </dd>
                  </div>
                )}
                {w.elevators.some((e) => e.warrantyUntil) && (
                  <div>
                    <dt className="text-muted">{t('warrantyUntil')}</dt>
                    <dd>{day(w.elevators.find((e) => e.warrantyUntil)!.warrantyUntil)}</dd>
                  </div>
                )}
              </dl>
            </div>
          </Card>
          <Card>
            <CardHeader title={t('team')} />
            <div className="p-5 text-sm">
              {w.members.length === 0 ? (
                <p className="text-muted">{t('noTeam')}</p>
              ) : (
                <ul className="flex flex-col gap-2.5">
                  {w.members.map((m) => (
                    <li key={m.id} className="flex items-center gap-2">
                      <UsersRound className="size-4 text-muted" aria-hidden />
                      <span className="flex-1">
                        <span className="font-medium">{fullName(m.user)}</span>
                        <span className="block text-xs text-muted">{tw(`role.${m.role}`)}</span>
                      </span>
                      {m.user.phone && (
                        <a
                          href={`tel:${m.user.phone}`}
                          className="text-xs text-brand hover:underline"
                          dir="ltr"
                        >
                          {formatPhone(m.user.phone)}
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Card>
          {can('account.read') && <WorkOrderBillingCard workOrderId={w.id} billingStatus={w.billingStatus} canPartial={can('account.manage')} />}
          <Card className="p-5">
            <p className="mb-2 text-sm font-medium">{t('manager')}</p>
            <CallManager w={w} />
          </Card>
        </div>
      </div>

      {dialog === 'plan' && <PlanDialog w={w} open onOpenChange={(o) => !o && setDialog(null)} />}
      {dialog === 'postpone' && <WorkOrderPostponeDialog w={w} open onOpenChange={(o) => !o && setDialog(null)} />}
      {dialog === 'hold' && <HoldDialog w={w} open onOpenChange={(o) => !o && setDialog(null)} />}
      {dialog === 'complete' && (
        <OfficeCompleteDialog
          pending={pendingSteps.map((x) => x.title)}
          onOpenChange={(o) => !o && setDialog(null)}
          onConfirm={(markRemainingDone) =>
            run(async () => {
              await post(`/work-orders/${w.id}/complete`, { markRemainingDone });
              setDialog(null);
            }, t('completed'))
          }
        />
      )}
      <SimpleDialog
        open={dialog === 'cancel'}
        onOpenChange={(o) => setDialog(o ? 'cancel' : null)}
        title={t('cancelTitle')}
        description={w.type === 'INSTALLATION' ? t('cancelTextInstallation') : t('cancelText')}
        label={t('cancelReason')}
        kind="reason"
        danger
        confirmLabel={t('cancelConfirm')}
        onSubmit={async (reason) => {
          await post(`/work-orders/${w.id}/cancel`, { reason });
          toast.success(t('cancelledToast'));
          refresh();
        }}
      />
      <SimpleDialog
        open={dialog === 'addendum'}
        onOpenChange={(o) => setDialog(o ? 'addendum' : null)}
        title={t('addendum')}
        description={t('addendumText')}
        label={t('addendumLabel')}
        kind="reason"
        confirmLabel={t('addendumConfirm')}
        onSubmit={async (text) => {
          await post(`/work-orders/${w.id}/addenda`, { text });
          refresh();
          setTab('entries');
        }}
      />
      <Dialog
        open={dialog === 'deliver'}
        onOpenChange={(o) => setDialog(o ? 'deliver' : null)}
        size="md"
        title={t('deliverTitle')}
        description={t('deliverText')}
      >
        {dialog === 'deliver' && (
          <div className="pb-1">
            <DeliverForm
              w={w}
              onDone={() => {
                setDialog(null);
                setTab('delivery');
                router.refresh();
              }}
            />
          </div>
        )}
      </Dialog>
    </div>
  );
}

export default function WorkOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('workOrders.detail');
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
        action={
          <Link href="/work-orders" className="text-brand hover:underline">
            {t('back')}
          </Link>
        }
      />
    );
  return <Detail w={q.data} />;
}
