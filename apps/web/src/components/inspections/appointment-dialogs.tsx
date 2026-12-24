'use client';
import { bodyForDistrict } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, CalendarClock, CalendarPlus, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { DeleteDialog } from '@/components/delete-record';
import { SimpleDialog } from '@/components/quotes/quote-dialogs';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert } from '@/components/ui/misc';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu';
import { api, patch, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName } from '@/lib/format';
import { useInspectionSettings, type Appointment } from '@/lib/inspections';
import { todayIso } from '@/lib/quotes';
import { TechnicianSelect } from '@/components/faults/assign-picker';

/** Denetimle ilgili listelerin hepsi yenilensin (genel görünüm, kayıtlar, randevular, asansör kartı). */
export function useRefreshInspections() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['inspections'] });
    void qc.invalidateQueries({ queryKey: ['inspection'] });
    void qc.invalidateQueries({ queryKey: ['elevator'] });
  };
}

/**
 * Binanın ilçesine bağlı muayene kuruluşu (ayarlardaki ilçe eşlemesi): alan boşsa bir kez kendiliğinden doldurulur.
 * Kullanıcı sonradan "—" seçerse aynı ilçe için yeniden doldurulmaz.
 */
export function useDistrictBody(district: string | null | undefined, value: string | null, onChange: (v: string) => void) {
  const settings = useInspectionSettings();
  const applied = useRef<string | null>(null);
  const suggested = bodyForDistrict(settings.data, district);
  useEffect(() => {
    if (value === null || !suggested || applied.current === district) return;
    applied.current = district ?? null;
    if (!value) onChange(suggested);
    // onChange her çizimde yeni olabilir; yalnızca öneri/değer değişince bakılır.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggested, district, value === null]);
  return suggested;
}

/**
 * Muayene kuruluşu: ayarlardaki listeden açılır menüyle seçilir. Kayıtlı ad listede yoksa (eski kayıt) seçenek
 * olarak korunur. `district` verilirse binanın ilçesine bağlı kuruluş boş alana kendiliğinden gelir.
 */
export function BodySelect({
  value,
  onChange,
  id,
  describedBy,
  district,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  id: string;
  describedBy?: string;
  district?: string | null;
  className?: string;
}) {
  const t = useTranslations('inspections.settings');
  const settings = useInspectionSettings();
  useDistrictBody(district, district === undefined ? null : value, onChange);
  const bodies = settings.data?.bodies ?? [];
  const options = value && !bodies.includes(value) ? [value, ...bodies] : bodies;
  return (
    <Select id={id} aria-describedby={describedBy} value={value} onChange={(e) => onChange(e.target.value)} className={className}>
      <option value="">{t('noBody')}</option>
      {options.map((b) => (
        <option key={b} value={b}>
          {b}
        </option>
      ))}
    </Select>
  );
}

/** Bina yöneticisine randevu SMS'i: gidecek (gizlenmiş) numara; carinin SMS ayarı kapalıysa seçilemez. */
function NotifyManager({ elevatorId, value, onChange }: { elevatorId: string; value: boolean; onChange: (v: boolean) => void }) {
  const t = useTranslations('inspections.appointment');
  const preview = useQuery({
    queryKey: ['inspections', 'sms-preview', elevatorId],
    queryFn: () => api<{ sms: boolean; phone: string | null }>(`/inspections/appointments/sms-preview?elevatorId=${elevatorId}`),
  });
  const off = preview.data && !preview.data.sms;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-line p-3">
      <Checkbox label={t('notifyManager')} checked={value && !off} disabled={!preview.data || off} onChange={(e) => onChange(e.target.checked)} />
      {off ? (
        <p className="text-[0.8125rem] text-muted">{t('smsOff')}</p>
      ) : value && preview.data?.phone ? (
        <p className="text-[0.8125rem] text-muted">
          {t('smsTo')} <span className="ltr-nums font-medium text-ink">{preview.data.phone}</span>
        </p>
      ) : null}
    </div>
  );
}

type Mode = 'create' | 'edit' | 'postpone';

/** Randevu ver / düzenle / ertele. */
export function AppointmentDialog({
  open,
  onOpenChange,
  mode,
  elevator,
  appointment,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  mode: Mode;
  elevator: { id: string; label: string; district?: string | null };
  appointment?: Appointment | null;
}) {
  const t = useTranslations('inspections.appointment');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const refresh = useRefreshInspections();
  const [plannedOn, setPlannedOn] = useState(mode === 'postpone' ? '' : (appointment?.plannedOn ?? ''));
  const [timeWindow, setTimeWindow] = useState(appointment?.timeWindow ?? '');
  const [bodyName, setBodyName] = useState(appointment?.bodyName ?? '');
  const [technicianId, setTechnicianId] = useState(appointment?.technician?.id ?? '');
  const [note, setNote] = useState(appointment?.note ?? '');
  const [reason, setReason] = useState('');
  const [notify, setNotify] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const today = todayIso();
  const dateOk = mode === 'edit' || (/^\d{4}-\d{2}-\d{2}$/.test(plannedOn) && plannedOn >= today);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      let r: Appointment;
      if (mode === 'create')
        r = await post<Appointment>('/inspections/appointments', { elevatorId: elevator.id, plannedOn, timeWindow, bodyName, technicianId: technicianId || null, note, notifyManager: notify });
      else if (mode === 'edit')
        r = await patch<Appointment>(`/inspections/appointments/${appointment!.id}`, { timeWindow, bodyName, technicianId: technicianId || null, note, version: appointment!.version });
      else
        r = await post<Appointment>(`/inspections/appointments/${appointment!.id}/postpone`, { plannedOn, timeWindow, reason, notifyManager: notify, version: appointment!.version });
      toast.success(t(`done.${mode}`));
      if (r.smsSent) toast.success(t('smsSent'));
      refresh();
      onOpenChange(false);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      icon={<CalendarClock />}
      size="md"
      title={t(`title.${mode}`)}
      description={elevator.label}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} disabled={!dateOk} onClick={submit}>
            {t(`submit.${mode}`)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {mode !== 'edit' && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={mode === 'postpone' ? t('newDate') : t('plannedOn')}>
              {(id) => <Input id={id} type="date" min={today} value={plannedOn} onChange={(e) => setPlannedOn(e.target.value)} />}
            </Field>
            <Field label={t('timeWindow')} hint={t('timeWindowHint')}>
              {(id, d) => <Input id={id} aria-describedby={d} value={timeWindow} maxLength={40} onChange={(e) => setTimeWindow(e.target.value)} />}
            </Field>
          </div>
        )}
        {mode === 'edit' && (
          <Field label={t('timeWindow')} hint={t('timeWindowHint')}>
            {(id, d) => <Input id={id} aria-describedby={d} value={timeWindow} maxLength={40} onChange={(e) => setTimeWindow(e.target.value)} />}
          </Field>
        )}
        {mode !== 'postpone' && (
          <>
            <Field label={t('body')} hint={t('bodyHint')}>
              {(id, d) => <BodySelect id={id} describedBy={d} value={bodyName} onChange={setBodyName} district={mode === 'create' ? (elevator.district ?? null) : undefined} />}
            </Field>
            <Field label={t('technician')} hint={t('technicianHint')}>
              {(id, d) => (
                <TechnicianSelect
                  id={id}
                  describedBy={d}
                  value={technicianId}
                  onChange={setTechnicianId}
                  emptyLabel={t('noTechnician')}
                  selectedName={appointment?.technician && technicianId === appointment.technician.id ? fullName(appointment.technician) : null}
                  from={plannedOn || appointment?.plannedOn || null}
                  title={t('technician')}
                />
              )}
            </Field>
            <Field label={t('note')}>{(id) => <Textarea id={id} rows={2} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />}</Field>
          </>
        )}
        {mode === 'postpone' && (
          <Field label={t('postponeReason')}>{(id) => <Textarea id={id} rows={2} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />}</Field>
        )}
        {mode !== 'edit' && <NotifyManager elevatorId={elevator.id} value={notify} onChange={setNotify} />}
        {error && <Alert>{error}</Alert>}
      </div>
    </Dialog>
  );
}

/** Randevu satırındaki işlemler (ofis): düzenle, ertele, iptal. Açık randevularda görünür. */
export function AppointmentActions({ appointment, elevatorLabel }: { appointment: Appointment; elevatorLabel: string }) {
  const t = useTranslations('inspections.appointment');
  const td = useTranslations('deleted');
  const refresh = useRefreshInspections();
  const [mode, setMode] = useState<Mode | 'cancel' | 'delete' | null>(null);
  const active = appointment.status === 'PLANNED' || appointment.status === 'POSTPONED';
  // "Sil": açık randevu iptal edilip gizlenir, iptal randevu yalnız gizlenir; yapılmış randevu silinmez.
  if (!active && appointment.status !== 'CANCELLED') return null;
  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <Button variant="ghost" className="size-11 px-0 sm:size-9" aria-label={t('actions', { name: elevatorLabel })}>
            <MoreHorizontal className="size-4" aria-hidden />
          </Button>
        </MenuTrigger>
        <MenuContent>
          {active && (
            <>
              <MenuItem icon={<Pencil />} onSelect={() => setMode('edit')}>
                {t('edit')}
              </MenuItem>
              <MenuItem icon={<CalendarClock />} onSelect={() => setMode('postpone')}>
                {t('postpone')}
              </MenuItem>
              <MenuItem icon={<Ban />} danger onSelect={() => setMode('cancel')}>
                {t('cancel')}
              </MenuItem>
            </>
          )}
          <MenuItem icon={<Trash2 />} danger onSelect={() => setMode('delete')}>
            {td('delete')}
          </MenuItem>
        </MenuContent>
      </Menu>
      {(mode === 'edit' || mode === 'postpone') && (
        <AppointmentDialog open mode={mode} onOpenChange={(o) => !o && setMode(null)} elevator={{ id: appointment.elevator.id, label: elevatorLabel }} appointment={appointment} />
      )}
      <SimpleDialog
        open={mode === 'cancel'}
        onOpenChange={(o) => !o && setMode(null)}
        title={t('cancelTitle')}
        description={elevatorLabel}
        label={t('cancelReason')}
        kind="reason"
        danger
        confirmLabel={t('cancel')}
        onSubmit={async (reason) => {
          await post(`/inspections/appointments/${appointment.id}/cancel`, { reason, version: appointment.version });
          toast.success(t('done.cancel'));
          refresh();
        }}
      />
      <DeleteDialog open={mode === 'delete'} onOpenChange={(o) => !o && setMode(null)} path={`/inspections/appointments/${appointment.id}`} onDone={refresh} />
    </>
  );
}

/** "Randevu ver" düğmesi + penceresi (asansör belli). */
export function NewAppointmentButton({ elevator, variant = 'secondary', className }: { elevator: { id: string; label: string; district?: string | null }; variant?: 'primary' | 'secondary'; className?: string }) {
  const t = useTranslations('inspections.appointment');
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant={variant} className={className} onClick={() => setOpen(true)}>
        <CalendarPlus className="size-4" aria-hidden />
        {t('new')}
      </Button>
      {open && <AppointmentDialog open mode="create" onOpenChange={setOpen} elevator={elevator} />}
    </>
  );
}
