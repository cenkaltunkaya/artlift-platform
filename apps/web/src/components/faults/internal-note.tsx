'use client';
import { useQueryClient } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Field, Textarea } from '@/components/ui/field';
import { post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';

/**
 * Gizlilik turu (19.12.2026): ofisin arızaya yazdığı iç not. Açıklamadan ayrıdır; müşteri tarafına (portal, form, SMS)
 * hiç gitmez. Yazma yetkisi sunucuda `fault.assign` (ofis) ile denetlenir.
 */
export function FaultInternalNote({ faultId, note, canEdit }: { faultId: string; note: string; canEdit: boolean }) {
  const t = useTranslations('faults.internalNote');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(note);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      await post(`/faults/${faultId}/internal-note`, { internalNote: value });
      toast.success(t('saved'));
      setEditing(false);
      void qc.invalidateQueries({ queryKey: ['faults', faultId] });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-dashed border-line bg-canvas p-3">
      <p className="flex items-center gap-1.5 text-[0.8125rem] font-semibold text-muted">
        <Lock className="size-3.5" aria-hidden />
        {t('title')}
      </p>
      {editing ? (
        <>
          <Field label={t('edit')} hint={t('hint')}>
            {(id, d) => <Textarea id={id} aria-describedby={d} rows={3} value={value} onChange={(e) => setValue(e.target.value)} />}
          </Field>
          <div className="flex gap-2">
            <Button size="sm" loading={busy} onClick={save}>
              {t('save')}
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="whitespace-pre-line text-sm">{note || t('empty')}</p>
          {canEdit && (
            <Button
              size="sm"
              variant="secondary"
              className="self-start"
              onClick={() => {
                setValue(note);
                setEditing(true);
              }}
            >
              {note ? t('edit') : t('add')}
            </Button>
          )}
        </>
      )}
    </div>
  );
}
