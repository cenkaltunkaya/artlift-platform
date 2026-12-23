'use client';
import { useQueryClient } from '@tanstack/react-query';
import { LifeBuoy } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { Button } from '@/components/ui/button';
import { post } from '@/lib/api';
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
export function RescueButton({ faultId, big }: { faultId: string; big?: boolean }) {
  const t = useTranslations('faults.rescue');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const run = async () => {
    try {
      await post(`/faults/${faultId}/rescued`, { at: new Date().toISOString() });
      toast.success(t('done'));
      void qc.invalidateQueries({ queryKey: ['faults'] });
    } catch (e) {
      toast.error(errorText(e));
    }
  };
  return (
    <>
      {dialog}
      <Button
        data-testid="rescue-button"
        variant={big ? 'primary' : 'secondary'}
        className={cn(big && 'h-12 w-full text-base')}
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
