'use client';
import { useQueryClient } from '@tanstack/react-query';
import { activePostponement, canPostponeFault } from '@artlift/shared';
import { Ban, CalendarClock, CalendarX2, FileDown, Phone, PhoneCall, Siren, Trash2, UserRoundCog, Wrench, Zap } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { DeleteDialog } from '@/components/delete-record';
import { useStar } from '@/components/important';
import { useRecordMenu } from '@/components/ui/record-menu';
import { post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName } from '@/lib/format';
import type { FaultRow } from '@/lib/faults';
import { elevatorLabel } from '@/lib/maintenance';
import { useCan } from '@/lib/session';
import { AssignPicker } from './assign-picker';
import { FaultCancelDialog } from './cancel-dialog';
import { OfficeResolveButton } from './office-resolve';
import { PostponeDialog, todayIstanbul, useUnpostpone } from './postpone-dialog';

type Pending = { kind: 'assign' | 'resolve' | 'cancel' | 'delete' | 'postpone'; f: FaultRow } | null;

/**
 * Arıza listesinde basılı tutma menüsü (Cenk 22.12). Arıza sayfasındaki düğmelerle aynı kurallar: atama/öncelik
 * `fault.assign`, giderme/iptal/silme `fault.manage`; kapanmış arızada yalnız arama ve PDF kalır. Mahsur arızanın
 * önceliği değiştirilemez (docs/01 "Öncelik"). Ertele (23.12.2026): açık/atanmış, mahsur olmayan arızada `fault.assign`.
 */
export function useFaultMenu() {
  const t = useTranslations('faults');
  const tm = useTranslations('faults.menu');
  const tp = useTranslations('faults.postpone');
  const unpostpone = useUnpostpone();
  const tw = useTranslations('staff.warning');
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [pending, setPending] = useState<Pending>(null);

  const priority = async (f: FaultRow, urgent: boolean) => {
    try {
      await post(`/faults/${f.id}/priority`, { urgent });
      toast.success(t(urgent ? 'priority.madeUrgent' : 'priority.madeNormal'));
      void qc.invalidateQueries({ queryKey: ['faults'] });
    } catch (e) {
      toast.error(errorText(e));
    }
  };
  const assign = async (f: FaultRow, userId: string) => {
    try {
      const r = await post<{ warnings?: string[] }>(`/faults/${f.id}/assign`, { userId });
      if (r?.warnings?.includes('ASSIGNEE_ON_LEAVE')) toast.warning(tw('ASSIGNEE_ON_LEAVE'));
      else toast.success(t('assigned'));
      void qc.invalidateQueries({ queryKey: ['faults'] });
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  const star = useStar();
  const menu = useRecordMenu<FaultRow>((f) => {
    const open = f.status === 'OPEN' || f.status === 'ASSIGNED';
    const active = f.status !== 'RESOLVED' && f.status !== 'CANCELLED';
    const callable = !!f.assignee?.phone && (open || f.status === 'IN_PROGRESS');
    const postponed = activePostponement(f, todayIstanbul());
    return {
      title: elevatorLabel(f.elevator),
      subtitle: [f.number, t(`status.${f.status}`), f.assignee ? fullName(f.assignee) : null].filter(Boolean).join(' · '),
      icon: <Siren />,
      actions: [
        star.action('fault', f.id, f.status),
        open && can('fault.assign') && { key: 'assign', label: f.assignee ? t('reassign') : t('assignTo'), icon: <UserRoundCog />, onSelect: () => setPending({ kind: 'assign', f }) },
        active && !f.trapped && can('fault.assign') && { key: 'priority', label: t(f.urgent ? 'priority.makeNormal' : 'priority.makeUrgent'), icon: <Zap />, onSelect: () => void priority(f, !f.urgent) },
        canPostponeFault(f) && can('fault.assign') && { key: 'postpone', label: postponed ? tp('change') : tp('button'), icon: <CalendarClock />, onSelect: () => setPending({ kind: 'postpone', f }) },
        postponed && can('fault.assign') && { key: 'unpostpone', label: tp('remove'), icon: <CalendarX2 />, onSelect: () => void unpostpone(f.id) },
        callable && { key: 'callTech', label: t('callTechnician'), icon: <Phone />, href: `tel:${f.assignee!.phone}` },
        f.reporterPhone && { key: 'callReporter', label: tm('callReporter', { name: f.reporterName }), icon: <PhoneCall />, href: `tel:${f.reporterPhone}` },
        active && can('fault.manage') && { key: 'resolve', label: t('officeResolve.button'), icon: <Wrench />, onSelect: () => setPending({ kind: 'resolve', f }) },
        f.status === 'RESOLVED' && { key: 'pdf', label: t('pdf'), icon: <FileDown />, href: `/api/v1/faults/${f.id}/pdf`, newTab: true },
        active && can('fault.manage') && { key: 'cancel', label: t('cancel'), icon: <Ban />, danger: true, onSelect: () => setPending({ kind: 'cancel', f }) },
        f.status !== 'RESOLVED' && can('fault.manage') && { key: 'delete', label: tm('delete'), icon: <Trash2 />, danger: true, onSelect: () => setPending({ kind: 'delete', f }) },
      ],
    };
  });

  const close = (o: boolean) => !o && setPending(null);
  const f = pending?.f;
  const element = (
    <>
      {menu.element}
      {f && pending.kind === 'assign' && (
        <AssignPicker
          open
          onOpenChange={close}
          current={f.assignee}
          faultTechnicianId={f.elevator.faultTechnicianId}
          maintenanceTechnicianId={f.elevator.maintenanceTechnicianId}
          onPick={(id) => assign(f, id)}
        />
      )}
      {f && pending.kind === 'resolve' && <OfficeResolveButton open onOpenChange={close} faultId={f.id} assignee={f.assignee} />}
      {f && pending.kind === 'postpone' && <PostponeDialog open onOpenChange={close} faultId={f.id} current={f.postponedUntil} />}
      {f && pending.kind === 'cancel' && <FaultCancelDialog open onOpenChange={close} faultId={f.id} />}
      {f && pending.kind === 'delete' && <DeleteDialog open onOpenChange={close} path={`/faults/${f.id}`} onDone={() => setPending(null)} />}
    </>
  );
  return { bind: menu.bind, button: menu.button, element };
}
