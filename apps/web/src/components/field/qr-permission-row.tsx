'use client';
import { useQueryClient } from '@tanstack/react-query';
import { Check, QrCode, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/field';
import { post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName, useDate } from '@/lib/format';
import type { QrPermissionRow } from '@/lib/qr-permissions';

/**
 * Ar-Ge tur 6 kalanları: Onaylar kutusunda "QR izni" satırı. Teknisyen sahada bekliyor: tek dokunuşla Onayla; Reddet'te
 * neden isteğe bağlı. Sunucu `maintenance.manage` ister.
 */
export function QrPermissionDecisionRow({ r }: { r: QrPermissionRow }) {
  const t = useTranslations('qrPermission');
  const dt = useDate();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [busy, setBusy] = useState<null | 'approve' | 'reject'>(null);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const decide = async (approve: boolean) => {
    setBusy(approve ? 'approve' : 'reject');
    try {
      await post(`/field/qr-permissions/${r.id}/${approve ? 'approve' : 'reject'}`, approve ? {} : { note: note.trim() });
      toast.success(approve ? t('approved') : t('rejected'));
      setRejecting(false);
      void qc.invalidateQueries({ queryKey: ['approval-inbox', 'qr'] });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  const work = r.fault ? t('workFault', { number: r.fault.number }) : t('workMaintenance');
  return (
    <li className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center" data-testid="qr-permission-row">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-warning-soft text-warning [&>svg]:size-5">
          <QrCode />
        </span>
        <span className="min-w-0">
          <span className="block font-medium">
            {r.user ? fullName(r.user) : ''} · {t(`reason.${r.reason}`)}
          </span>
          <span className="block text-[0.8125rem] text-muted">
            {[r.elevator ? `${r.elevator.code} · ${r.elevator.building.name}` : null, work, dt.relative(r.createdAt)].filter(Boolean).join(' · ')}
          </span>
          {r.note && <span className="block text-[0.8125rem] text-ink">“{r.note}”</span>}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:flex">
        <Button variant="secondary" className="h-11" disabled={!!busy} onClick={() => setRejecting(true)}>
          <X className="size-4" aria-hidden />
          {t('reject')}
        </Button>
        <Button className="h-11" loading={busy === 'approve'} disabled={!!busy} onClick={() => void decide(true)} data-testid="qr-approve">
          <Check className="size-4" aria-hidden />
          {t('approve')}
        </Button>
      </div>
      <Dialog
        open={rejecting}
        onOpenChange={setRejecting}
        title={t('rejectTitle')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRejecting(false)}>
              {t('cancel')}
            </Button>
            <Button variant="danger" loading={busy === 'reject'} onClick={() => void decide(false)}>
              {t('reject')}
            </Button>
          </>
        }
      >
        <Field label={t('rejectNote')}>{(id) => <Input id={id} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />}</Field>
      </Dialog>
    </li>
  );
}
