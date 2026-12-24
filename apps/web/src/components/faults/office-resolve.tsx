'use client';
import { FAULT_CAUSES, type RunState } from '@artlift/shared';
import { useQueryClient } from '@tanstack/react-query';
import { CircleCheckBig, CircleSlash, PackageSearch, Wrench } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Select, Textarea } from '@/components/ui/field';
import { Alert } from '@/components/ui/misc';
import { ApiError, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName } from '@/lib/format';
import { cn } from '@/lib/cn';
import { TechnicianSelect } from './assign-picker';

const STATES: { value: RunState; icon: typeof Wrench; on: string; idle: string }[] = [
  { value: 'WORKING', icon: CircleCheckBig, on: 'border-success bg-success-soft ring-2 ring-success/30', idle: 'text-success' },
  { value: 'NOT_WORKING', icon: CircleSlash, on: 'border-danger bg-danger-soft ring-2 ring-danger/30', idle: 'text-danger' },
  { value: 'WAITING_PARTS', icon: PackageSearch, on: 'border-warning bg-warning-soft ring-2 ring-warning/40', idle: 'text-warning' },
];

/**
 * 18.12.2026 (Cenk): ofisten "Arızayı gider". Asansörün son durumu seçilir: çalışıyor (arıza geçmişe düşer),
 * servis dışı (asansör arızalı görünmeye devam eder), yedek parça bekleniyor ("Parça bekleyen asansörler"de görünür).
 */
export function OfficeResolveButton({
  faultId,
  assignee,
  secondary,
  open: openProp,
  onOpenChange,
}: {
  faultId: string;
  assignee: { id: string; firstName: string; lastName: string } | null;
  secondary?: boolean;
  /** Verilirse düğme çizilmez; pencere dışarıdan açılır (basılı tutma menüsü). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const assigneeId = assignee?.id ?? null;
  // Atanmamış arızada öne çıkan iş atamadır; atanmışsa giderme.
  const t = useTranslations('faults.officeResolve');
  const tc = useTranslations('faults.cause');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [openState, setOpenState] = useState(false);
  const controlled = openProp !== undefined;
  const open = controlled ? openProp : openState;
  const setOpen = (o: boolean) => (controlled ? onOpenChange?.(o) : setOpenState(o));
  const [runState, setRunState] = useState<RunState | ''>('');
  const [cause, setCause] = useState('');
  const [technicianId, setTechnicianId] = useState(assigneeId ?? '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [fields, setFields] = useState<Record<string, string>>({});
  // Denetim 24.12.2026 (backend-saha-08): açık parça talebi varsa sunucu sorar; ikinci basış talepleri iptal ederek kapatır.
  const [openParts, setOpenParts] = useState(0);

  const save = async () => {
    setBusy(true);
    setFields({});
    try {
      await post(`/faults/${faultId}/office-resolve`, { runState, cause, note, technicianId: technicianId || null, ...(openParts ? { openPartRequests: 'CANCEL' } : {}) });
      setOpenParts(0);
      toast.success(t(`done.${runState}`));
      setOpen(false);
      void qc.invalidateQueries({ queryKey: ['faults'] });
      void qc.invalidateQueries({ queryKey: ['elevators'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    } catch (e) {
      if (e instanceof ApiError && e.body.code === 'FAULT_HAS_OPEN_PART_REQUESTS') setOpenParts(Number(e.body.meta?.count ?? 1));
      else if (e instanceof ApiError && e.body.fields) setFields(e.body.fields);
      else toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {!controlled && (
        <Button variant={assigneeId && !secondary ? 'primary' : 'secondary'} onClick={() => setOpen(true)}>
          <Wrench className="size-4" aria-hidden />
          {t('button')}
        </Button>
      )}
      <Dialog
        open={open}
        onOpenChange={setOpen}
        icon={<Wrench />}
        title={t('title')}
        description={t('description')}
        size="md"
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => {
                setOpenParts(0);
                setOpen(false);
              }}
            >
              {t('back')}
            </Button>
            <Button loading={busy} disabled={!runState || !cause || note.trim().length < 3} onClick={save}>
              {openParts ? t('submitCancelParts') : t('submit')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-5">
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium text-ink">{t('state')}</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {STATES.map((s) => {
                const active = runState === s.value;
                const Icon = s.icon;
                return (
                  <label
                    key={s.value}
                    className={cn(
                      'flex cursor-pointer items-start gap-3 rounded-lg border border-line px-3 py-3 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand',
                      active ? s.on : 'hover:bg-canvas',
                    )}
                  >
                    <input type="radio" name="runState" value={s.value} checked={active} onChange={() => setRunState(s.value)} className="sr-only" />
                    <Icon className={cn('mt-0.5 size-5 shrink-0', s.idle)} aria-hidden />
                    <span className="font-semibold text-ink">
                      {t(`option.${s.value}`)}
                      <span className="block text-[0.8125rem] font-normal text-muted">{t(`hint.${s.value}`)}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('cause')} error={fields.cause}>
              {(id, d) => (
                <Select id={id} aria-describedby={d} value={cause} onChange={(e) => setCause(e.target.value)}>
                  <option value="">{t('choose')}</option>
                  {FAULT_CAUSES.map((c) => (
                    <option key={c} value={c}>
                      {tc(c)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t('technician')}>
              {(id) => (
                <TechnicianSelect
                  id={id}
                  value={technicianId}
                  onChange={setTechnicianId}
                  emptyLabel={t('noTechnician')}
                  selectedName={assignee && technicianId === assignee.id ? fullName(assignee) : null}
                  title={t('technician')}
                />
              )}
            </Field>
          </div>
          <Field label={t('note')} error={fields.note}>
            {(id, d) => <Textarea id={id} aria-describedby={d} rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('notePlaceholder')} />}
          </Field>
          <Alert tone="warning">{t('warning')}</Alert>
          {openParts > 0 && <Alert tone="danger">{t('openParts', { count: openParts })}</Alert>}
        </div>
      </Dialog>
    </>
  );
}
