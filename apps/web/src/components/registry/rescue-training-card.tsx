'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LifeBuoy, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Textarea } from '@/components/ui/field';
import { Badge, Card, CardHeader } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';
import { todayIso } from '@/lib/quotes';

/** Denetim 24.12.2026 (urun-17): bina kartında kurtarma eğitimi kayıtları ve yıllık yenileme durumu. */
interface Training {
  id: string;
  trainedOn: string;
  trainerName: string;
  traineeName: string;
  traineeRole: string;
  note: string;
}
interface Data {
  state: 'NONE' | 'VALID' | 'DUE_SOON' | 'EXPIRED';
  lastTrainedOn: string | null;
  nextDueOn: string | null;
  items: Training[];
}
const TONE = { NONE: 'warning', VALID: 'success', DUE_SOON: 'warning', EXPIRED: 'danger' } as const;

export function RescueTrainingCard({ buildingId, canEdit }: { buildingId: string; canEdit: boolean }) {
  const t = useTranslations('buildings.rescueTraining');
  const tc = useTranslations('common');
  const d = useDate();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const key = ['building', buildingId, 'rescue-trainings'];
  const q = useQuery({ queryKey: key, queryFn: () => api<Data>(`/buildings/${buildingId}/rescue-trainings`) });
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Training | null>(null);
  const [busy, setBusy] = useState(false);
  const [trainedOn, setTrainedOn] = useState(todayIso());
  const [trainerName, setTrainerName] = useState('');
  const [traineeName, setTraineeName] = useState('');
  const [traineeRole, setTraineeRole] = useState('');
  const [note, setNote] = useState('');
  const [remind, setRemind] = useState(true);
  const data = q.data;
  const valid = trainedOn && trainedOn <= todayIso() && trainerName.trim() && traineeName.trim();

  const save = async () => {
    setBusy(true);
    try {
      const next = await post<Data>(`/buildings/${buildingId}/rescue-trainings`, {
        trainedOn,
        trainerName,
        traineeName,
        ...(traineeRole.trim() ? { traineeRole } : {}),
        ...(note.trim() ? { note } : {}),
        remind,
      });
      qc.setQueryData(key, next);
      toast.success(t('saved'));
      setAdding(false);
      setTrainerName('');
      setTraineeName('');
      setTraineeRole('');
      setNote('');
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card data-testid="rescue-training">
      <CardHeader
        title={t('title')}
        description={t('description')}
        summary={data ? t(`state.${data.state}`) : undefined}
        actions={
          canEdit && (
            <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden />
              {t('add')}
            </Button>
          )
        }
      />
      {data && (
        <div className="flex flex-wrap items-center gap-2 px-4 pb-3 text-sm sm:px-5">
          <Badge tone={TONE[data.state]}>{t(`state.${data.state}`)}</Badge>
          {data.lastTrainedOn && <span className="text-muted">{t('summary', { date: d.date(data.lastTrainedOn), due: d.date(data.nextDueOn) })}</span>}
        </div>
      )}
      {data && data.items.length === 0 ? (
        <p className="px-4 pb-4 text-sm text-muted sm:px-5">{t('empty')}</p>
      ) : (
        <ul className="divide-y divide-line border-t border-line">
          {data?.items.map((r) => (
            <li key={r.id} className="flex items-start gap-3 px-4 py-3 sm:px-5">
              <LifeBuoy className="mt-0.5 size-5 shrink-0 text-muted" aria-hidden />
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-medium">{d.date(r.trainedOn)}</p>
                <p className="break-words text-muted">
                  {t('row', { trainee: r.traineeRole ? `${r.traineeName} (${r.traineeRole})` : r.traineeName, trainer: r.trainerName })}
                </p>
                {r.note && <p className="mt-0.5 break-words whitespace-pre-line">{r.note}</p>}
              </div>
              {canEdit && (
                <Button size="sm" variant="ghost" aria-label={t('delete')} title={t('delete')} onClick={() => setRemoving(r)}>
                  <Trash2 className="size-4" aria-hidden />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={adding}
        onOpenChange={(o) => !busy && setAdding(o)}
        icon={<LifeBuoy />}
        title={t('addTitle')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setAdding(false)} disabled={busy}>
              {tc('cancel')}
            </Button>
            <Button onClick={save} disabled={busy || !valid}>
              {tc('save')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <Field label={t('trainedOn')} required>
            {(id) => <Input id={id} type="date" value={trainedOn} max={todayIso()} onChange={(e) => setTrainedOn(e.target.value)} />}
          </Field>
          <Field label={t('trainerName')} required>
            {(id) => <Input id={id} value={trainerName} maxLength={120} onChange={(e) => setTrainerName(e.target.value)} />}
          </Field>
          <Field label={t('traineeName')} required>
            {(id) => <Input id={id} value={traineeName} maxLength={120} onChange={(e) => setTraineeName(e.target.value)} />}
          </Field>
          <Field label={t('traineeRole')} hint={t('traineeRoleHint')}>
            {(id) => <Input id={id} value={traineeRole} maxLength={80} onChange={(e) => setTraineeRole(e.target.value)} />}
          </Field>
          <Field label={t('note')}>
            {(id) => <Textarea id={id} rows={2} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />}
          </Field>
          <Checkbox label={t('remind')} checked={remind} onChange={(e) => setRemind(e.target.checked)} />
        </div>
      </Dialog>

      <Dialog
        open={!!removing}
        onOpenChange={(o) => !busy && !o && setRemoving(null)}
        tone="danger"
        icon={<Trash2 />}
        title={t('deleteTitle')}
        description={t('deleteText')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRemoving(null)} disabled={busy}>
              {tc('cancel')}
            </Button>
            <Button
              variant="danger"
              disabled={busy}
              onClick={async () => {
                if (!removing) return;
                setBusy(true);
                try {
                  qc.setQueryData(key, await post<Data>(`/buildings/${buildingId}/rescue-trainings/${removing.id}/delete`, {}));
                  toast.success(t('deleted'));
                  setRemoving(null);
                } catch (e) {
                  toast.error(errorText(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {t('delete')}
            </Button>
          </>
        }
      />
    </Card>
  );
}
