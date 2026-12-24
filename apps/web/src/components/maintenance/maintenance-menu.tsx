'use client';
import { periodOf } from '@artlift/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Ban, CalendarDays, ClipboardCheck, Cpu, FileDown, Phone, Trash2, UserRoundCog } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { DeleteDialog } from '@/components/delete-record';
import { useRecordMenu } from '@/components/ui/record-menu';
import { post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName } from '@/lib/format';
import { elevatorLabel, type MaintenanceRow } from '@/lib/maintenance';
import { useCan } from '@/lib/session';
import { PlanDialog, type PlanMode } from './plan-dialog';

/**
 * Bakım listesinde basılı tutma menüsü (Cenk 22.12). Bakım sayfasındaki düğmelerle aynı kurallar: gün/teknisyen yalnız
 * bekleyen bakımda ve `maintenance.manage` ile; PDF yalnız biten bakımda; silme bitmemiş bakımda.
 */
export function useMaintenanceMenu() {
  const t = useTranslations('maintenance');
  const tm = useTranslations('recordMenu');
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const [plan, setPlan] = useState<{ mode: PlanMode; m: MaintenanceRow } | null>(null);
  const [del, setDel] = useState<MaintenanceRow | null>(null);
  const manage = can('maintenance.manage');

  const menu = useRecordMenu<MaintenanceRow>((m) => {
    const b = m.elevator.building;
    return {
      title: elevatorLabel(m.elevator),
      subtitle: [m.number ?? m.elevator.code, m.responsible ? fullName(m.responsible) : t('unassigned')].join(' · '),
      icon: <ClipboardCheck />,
      actions: [
        { key: 'open', label: tm('open'), icon: <ClipboardCheck />, href: `/maintenance/${m.id}` },
        m.status === 'PLANNED' && manage && { key: 'date', label: m.plannedDate ? t('plan.edit') : t('plan.giveDate'), icon: <CalendarDays />, onSelect: () => setPlan({ mode: 'date', m }) },
        m.status === 'PLANNED' && manage && { key: 'tech', label: t('plan.giveTech'), icon: <UserRoundCog />, onSelect: () => setPlan({ mode: 'tech', m }) },
        b.managerPhone && { key: 'callManager', label: tm('callManager'), icon: <Phone />, href: `tel:${b.managerPhone}` },
        can('elevator.read') && { key: 'elevator', label: tm('elevatorCard'), icon: <Cpu />, href: `/elevators/${m.elevator.id}` },
        m.status === 'COMPLETED' && { key: 'pdf', label: t('pdf'), icon: <FileDown />, href: `/api/v1/maintenance/${m.id}/pdf`, newTab: true },
        m.status === 'IN_PROGRESS' &&
          manage && {
            key: 'cancel',
            label: t('cancel'),
            icon: <Ban />,
            danger: true,
            onSelect: () =>
              confirm({
                title: t('cancel'),
                description: t('cancelConfirm'),
                confirmLabel: t('cancel'),
                danger: true,
                run: async () => {
                  try {
                    await post(`/maintenance/${m.id}/cancel`);
                    void qc.invalidateQueries({ queryKey: ['maintenance'] });
                  } catch (e) {
                    toast.error(errorText(e));
                  }
                },
              }),
          },
        m.status !== 'COMPLETED' && manage && { key: 'delete', label: tm('delete'), icon: <Trash2 />, danger: true, onSelect: () => setDel(m) },
      ],
    };
  });

  const element = (
    <>
      {menu.element}
      {dialog}
      {plan && (
        <PlanDialog
          open
          onOpenChange={(v) => !v && setPlan(null)}
          mode={plan.mode}
          ids={[plan.m.id]}
          period={plan.m.carriedOver ? periodOf(new Date()) : plan.m.period}
          initialDate={plan.m.plannedDate}
        />
      )}
      {del && <DeleteDialog open onOpenChange={(o) => !o && setDel(null)} path={`/maintenance/${del.id}`} onDone={() => setDel(null)} />}
    </>
  );
  /** Hücreye tıklayınca doğrudan gün / teknisyen penceresi (24.12.2026 denetim, ekran-masaustu-saha-11). */
  const openPlan = (mode: PlanMode, m: MaintenanceRow) => setPlan({ mode, m });
  return { bind: menu.bind, button: menu.button, element, openPlan, canPlan: (m: MaintenanceRow) => manage && m.status === 'PLANNED' };
}
