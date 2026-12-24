'use client';
import { useQueryClient } from '@tanstack/react-query';
import { CircleOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Textarea } from '@/components/ui/field';
import { post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';

/**
 * Denetim 24.12.2026 (backend-saha-14): yapılmayan eski ay bakımlarını toplu "yapılmadı olarak kapat" (gerekçeli,
 * borç yazılmaz). Sunucu yalnız önceki aylardan kalan ve hiç başlanmamış bakımları kapatır; kalanı sayıyla bildirir.
 */
export function SkipDialog({ open, onOpenChange, ids, onDone }: { open: boolean; onOpenChange: (open: boolean) => void; ids: string[]; onDone: () => void }) {
  const t = useTranslations('maintenance.skip');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      const r = await post<{ skipped: number; ignored: number }>('/maintenance/skip', { ids, reason });
      if (!r.skipped) toast.warning(t('none'));
      else toast.success(r.ignored ? t('doneIgnored', r) : t('done', r));
      setReason('');
      onOpenChange(false);
      if (r.skipped) {
        onDone();
        void qc.invalidateQueries({ queryKey: ['maintenance'] });
        void qc.invalidateQueries({ queryKey: ['dashboard'] });
      }
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      icon={<CircleOff />}
      tone="danger"
      title={t('title')}
      description={t('description', { count: ids.length })}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('back')}
          </Button>
          <Button variant="danger" loading={busy} disabled={reason.trim().length < 3} onClick={save}>
            {t('submit')}
          </Button>
        </>
      }
    >
      <Field label={t('reason')}>{(id) => <Textarea id={id} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('reasonPlaceholder')} />}</Field>
    </Dialog>
  );
}
