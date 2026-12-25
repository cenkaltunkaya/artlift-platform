'use client';
import { useQueryClient } from '@tanstack/react-query';
import { LifeBuoy } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { Button } from '@/components/ui/button';
import { WaitingToSend } from '@/components/offline-hint';
import { submitAction, usePendingActions } from '@/lib/field-actions';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';

/** Mahsur arızada "Yolcular kurtarıldı" düğmesi gösterilir mi (açık, mahsur, henüz işaretlenmemiş). */
export const canMarkRescued = (f: { trapped: boolean; status: string; rescuedAt?: string | null }) =>
  f.trapped && !f.rescuedAt && f.status !== 'RESOLVED' && f.status !== 'CANCELLED';

/**
 * Ar-Ge tur 6 kalanları (docs/01): "Yolcular kurtarıldı". Saha ekranında büyük, ofiste ikincil düğme; onay sorulur, an
 * basılan andır. Mahsur tekrar uyarıları sunucuda durur.
 */
export function RescueButton({ faultId, big, label }: { faultId: string; big?: boolean; label?: string }) {
  const t = useTranslations('faults.rescue');
  const to = useTranslations('offline');
  const queued = usePendingActions().find((o) => o.kind === 'rescued' && o.refId === faultId);
  const qc = useQueryClient();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const run = async () => {
    try {
      // An basılan andır: çekim yoksa kayıt telefonda bekler ve o anla gider.
      const r = await submitAction({ kind: 'rescued', path: `/faults/${faultId}/rescued`, body: { at: new Date().toISOString() }, label: label ?? '', refId: faultId });
      if (r.queued) toast.warning(to('queued'));
      else toast.success(t('done'));
      void qc.invalidateQueries({ queryKey: ['faults'] });
    } catch (e) {
      toast.error(errorText(e));
    }
  };
  if (queued)
    return (
      <div className="flex flex-col gap-1">
        <RescuedNote at={queued.createdAt} />
        <WaitingToSend />
      </div>
    );
  return (
    <>
      {dialog}
      <Button
        data-testid="rescue-button"
        variant={big ? 'primary' : 'secondary'}
        size={big ? 'lg' : 'md'}
        className={cn(big && 'w-full')}
        onClick={() => confirm({ title: t('confirmTitle'), description: t('confirmText'), confirmLabel: t('button'), run })}
      >
        <LifeBuoy className={big ? 'size-5' : 'size-4'} aria-hidden />
        {t('button')}
      </Button>
    </>
  );
}

/** "Yolcular kurtarıldı · 14:32" satırı (saha ekranı ve ofis şeridi). */
export function RescuedNote({ at, by, className }: { at: string; by?: string | null; className?: string }) {
  const t = useTranslations('faults.rescue');
  const d = useDate();
  return (
    <p data-testid="rescued-note" className={cn('flex items-center gap-2 text-sm font-medium text-success', className)}>
      <LifeBuoy className="size-4 shrink-0" aria-hidden />
      {by ? t('doneAtBy', { time: d.dateTime(at), name: by }) : t('doneAt', { time: d.dateTime(at) })}
    </p>
  );
}
