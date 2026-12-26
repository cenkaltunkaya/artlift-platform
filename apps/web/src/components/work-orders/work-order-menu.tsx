'use client';
import { addDays } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, CalendarClock, CalendarRange, ClipboardList, Cpu, FileDown, FileText, Pause, Play, Trash2, UserRoundCog } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { DeleteDialog } from '@/components/delete-record';
import { usePostponeDate, DayPickerDialog } from '@/components/faults/postpone-dialog';
import { SimpleDialog } from '@/components/quotes/quote-dialogs';
import { useStar } from '@/components/important';
import { useRecordMenu } from '@/components/ui/record-menu';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName } from '@/lib/format';
import { useCan, useMe } from '@/lib/session';
import { canPostponeWorkOrder, FIELD_OPEN, type WorkOrderDetail, type WorkOrderListItem } from '@/lib/work-orders';
import { HoldDialog, PlanDialog } from './office';

/**
 * Şantiyeyi ertele (24.12.2026, docs/01 "Aktif şantiyeler"): arıza Ertele penceresinin aynısı. Seçilen gün yeni başlangıç
 * olur, bitiş aynı gün sayısı kadar kayar. En erken gün yarın ve mevcut başlangıçtan sonraki gün.
 */
export function WorkOrderPostponeDialog({
  w,
  open,
  onOpenChange,
}: {
  w: { id: string; plannedStart: string | null; plannedEnd: string | null; version: number };
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations('workOrders.postpone');
  const qc = useQueryClient();
  const fmt = usePostponeDate();
  return (
    <DayPickerDialog
      open={open}
      onOpenChange={onOpenChange}
      idPrefix={`wo-postpone-${w.id}`}
      title={t('title')}
      confirmLabel={t('confirm')}
      description={w.plannedEnd ? t('descriptionEnd') : t('description')}
      min={w.plannedStart ? addDays(w.plannedStart, 1) : undefined}
      onSave={async (day, reason) => {
        await post(`/work-orders/${w.id}/postpone`, { start: day, reason, version: w.version });
        toast.success(t('done', { date: fmt.long(day) }));
        void qc.invalidateQueries({ queryKey: ['work-orders'] });
        void qc.invalidateQueries({ queryKey: ['work-order', w.id] });
      }}
    />
  );
}

/** Ayrıntı isteyen pencereler (planla, beklemeye al) listeden açılınca iş emrini yükler. */
function WithDetail({ id, children }: { id: string; children: (w: WorkOrderDetail) => ReactNode }) {
  const q = useQuery({ queryKey: ['work-order', id], queryFn: () => api<WorkOrderDetail>(`/work-orders/${id}`) });
  return q.data ? <>{children(q.data)}</> : null;
}

type Kind = 'plan' | 'postpone' | 'hold' | 'cancel' | 'delete';
type Pending = { kind: Kind; w: WorkOrderListItem } | null;

/**
 * Aktif şantiyeler listesinde basılı tutma / "⋯" menüsü (docs/01 "Aktif şantiyeler"). İş emri sayfasındaki düğmelerle aynı
 * izinler ve durum kuralları; sunucu yine denetler. Planla / Personele ata / Tarihi değiştir aynı planla penceresini açar.
 */
export function useWorkOrderMenu() {
  const t = useTranslations('workOrders.menu');
  const tdt = useTranslations('workOrders.detail');
  const tm = useTranslations('recordMenu');
  const can = useCan();
  const me = useMe();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [pending, setPending] = useState<Pending>(null);
  const manage = can('workorder.manage');

  const resume = async (w: WorkOrderListItem) => {
    try {
      await post(`/work-orders/${w.id}/resume`);
      toast.success(tdt('resumed'));
      void qc.invalidateQueries({ queryKey: ['work-orders'] });
      void qc.invalidateQueries({ queryKey: ['work-order', w.id] });
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  const star = useStar();
  const menu = useRecordMenu<WorkOrderListItem>((r) => {
    const open = FIELD_OPEN.includes(r.status);
    const responsible = r.responsible?.id === me.user.id && can('workorder.perform');
    const set = (kind: Kind) => () => setPending({ kind, w: r });
    return {
      title: `${r.number} · ${r.title || r.building.name}`,
      subtitle: [r.customer.name, r.responsible ? fullName(r.responsible) : null].filter(Boolean).join(' · '),
      icon: <ClipboardList />,
      actions: [
        { key: 'open', label: tm('open'), icon: <ClipboardList />, href: `/work-orders/${r.id}` },
        star.action('work_order', r.id, r.status),
        open && manage && r.status === 'TO_PLAN' && { key: 'plan', label: tdt('plan'), icon: <CalendarRange />, onSelect: set('plan') },
        open && manage && r.status !== 'TO_PLAN' && { key: 'assign', label: t('assign'), icon: <UserRoundCog />, onSelect: set('plan') },
        open && manage && r.status !== 'TO_PLAN' && { key: 'dates', label: t('dates'), icon: <CalendarRange />, onSelect: set('plan') },
        manage && canPostponeWorkOrder(r) && { key: 'postpone', label: t('postpone'), icon: <CalendarClock />, onSelect: set('postpone') },
        (manage || responsible) && open && r.status !== 'ON_HOLD' && { key: 'hold', label: tdt('hold'), icon: <Pause />, onSelect: set('hold') },
        (manage || responsible) && r.status === 'ON_HOLD' && { key: 'resume', label: tdt('resume'), icon: <Play />, onSelect: () => void resume(r) },
        r.quote && can('quote.read') && { key: 'quote', label: tm('quoteNumber', { number: r.quote.number }), icon: <FileText />, href: `/quotes/${r.quote.id}` },
        r.elevators.length === 1 && can('elevator.read') && { key: 'elevator', label: tm('elevatorCard'), icon: <Cpu />, href: `/elevators/${r.elevators[0]!.id}` },
        r.status === 'DELIVERED' && { key: 'pdf', label: tdt('deliveryPdf'), icon: <FileDown />, href: `/api/v1/work-orders/${r.id}/delivery-pdf`, newTab: true },
        manage && (open || r.status === 'COMPLETED') && { key: 'cancel', label: tdt('cancel'), icon: <Ban />, danger: true, onSelect: set('cancel') },
        manage && r.status !== 'DELIVERED' && { key: 'delete', label: t('delete'), icon: <Trash2 />, danger: true, onSelect: set('delete') },
      ],
    };
  });

  const close = (o: boolean) => !o && setPending(null);
  const w = pending?.w;
  const element = (
    <>
      {menu.element}
      {w && pending.kind === 'plan' && <WithDetail id={w.id}>{(d) => <PlanDialog w={d} open onOpenChange={close} />}</WithDetail>}
      {w && pending.kind === 'hold' && <WithDetail id={w.id}>{(d) => <HoldDialog w={d} open onOpenChange={close} />}</WithDetail>}
      {w && pending.kind === 'postpone' && <WorkOrderPostponeDialog w={w} open onOpenChange={close} />}
      {w && pending.kind === 'cancel' && (
        <SimpleDialog
          open
          onOpenChange={close}
          title={tdt('cancelTitle')}
          description={w.type === 'INSTALLATION' ? tdt('cancelTextInstallation') : tdt('cancelText')}
          label={tdt('cancelReason')}
          kind="reason"
          danger
          confirmLabel={tdt('cancelConfirm')}
          onSubmit={async (reason) => {
            await post(`/work-orders/${w.id}/cancel`, { reason });
            toast.success(tdt('cancelledToast'));
            void qc.invalidateQueries({ queryKey: ['work-orders'] });
          }}
        />
      )}
      {w && pending.kind === 'delete' && <DeleteDialog open onOpenChange={close} path={`/work-orders/${w.id}`} onDone={() => setPending(null)} />}
    </>
  );
  return { bind: menu.bind, button: menu.button, element };
}
