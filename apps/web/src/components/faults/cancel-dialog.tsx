'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/confirm';
import { Field, Textarea } from '@/components/ui/field';
import { post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';

/**
 * Arıza iptali (gerekçeli). Cenk 19.12: hazır seçenek (Asansör çalıştı / Hatalı ihbar) + isteğe bağlı açıklama tek
 * gerekçe olarak yazılır. Arıza sayfası ve listedeki basılı tutma menüsü aynı pencereyi kullanır.
 */
export function FaultCancelDialog({ faultId, open, onOpenChange }: { faultId: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('faults');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [reason, setReason] = useState('');
  const [cancelKind, setCancelKind] = useState<'working' | 'falseAlarm' | null>(null);
  const [busy, setBusy] = useState(false);
  const cancel = async () => {
    setBusy(true);
    try {
      const note = reason.trim();
      const kind = cancelKind ? t(`cancelKind.${cancelKind}`) : '';
      await post(`/faults/${faultId}/cancel`, { reason: kind && note ? `${kind}: ${note}` : kind || note });
      onOpenChange(false);
      toast.success(t('cancelledToast'));
      void qc.invalidateQueries({ queryKey: ['faults'] });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('cancelTitle')}
      description={t('cancelText')}
      confirmLabel={t('cancel')}
      danger
      busy={busy}
      confirmDisabled={!cancelKind && reason.trim().length < 3}
      onConfirm={cancel}
    >
      <div className="flex flex-col gap-4">
        <div role="group" aria-label={t('cancelKind.label')} className="grid grid-cols-2 gap-2">
          {(['working', 'falseAlarm'] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={cancelKind === k}
              onClick={() => setCancelKind(cancelKind === k ? null : k)}
              className={`min-h-12 rounded-lg border px-3 py-2.5 text-sm font-medium transition-colors ${cancelKind === k ? 'border-brand bg-brand/10 text-brand' : 'border-line bg-surface text-ink hover:border-muted/50'}`}
            >
              {t(`cancelKind.${k}`)}
            </button>
          ))}
        </div>
        <Field label={cancelKind ? t('cancelNote') : t('cancelReason')}>{(fid) => <Textarea id={fid} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
      </div>
    </ConfirmDialog>
  );
}
