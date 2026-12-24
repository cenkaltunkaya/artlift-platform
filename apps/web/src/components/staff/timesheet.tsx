'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlarmClockOff,
  CalendarOff,
  Clock,
  Lock,
  MessageSquareWarning,
  Moon,
  PencilLine,
  Plus,
  Siren,
} from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Badge, Card, Skeleton, StatTile } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { useDay } from '@/lib/quotes';
import { useCan, useMe } from '@/lib/session';
import type { AttendanceEvent, Timesheet, TimesheetDay } from '@/lib/staff';
import { useDuration } from './parts';

/** "2026-12-16T08:30" (Türkiye saati) → ISO. Telefonun saat dilimine bağlı kalmasın diye +03:00 sabit. */
const localToIso = (date: string, time: string) => new Date(`${date}T${time}:00+03:00`).toISOString();

/** Puantaj özeti + gün gün liste. Ofis (attendance.manage) güne dokununca kayıtları düzeltir; personel "düzeltme ister". */
export function TimesheetView({
  ts,
  userId,
  self,
  onChanged,
}: {
  ts: Timesheet | undefined;
  userId: string;
  self?: boolean;
  onChanged: () => void;
}) {
  const t = useTranslations('hr.timesheet');
  const tl = useTranslations('staff.leaveType');
  const tw = useTranslations('hr.timesheet.warning');
  const day = useDay();
  const dur = useDuration();
  const f = useFormatter();
  const [open, setOpen] = useState<TimesheetDay | null>(null);
  const [showEmpty, setShowEmpty] = useState(false);
  const th = useTranslations('hr');
  if (!ts) return <Skeleton className="h-64" />;
  const s = ts.summary;
  const weekday = (d: string) =>
    f.dateTime(new Date(`${d}T12:00:00Z`), { weekday: 'short', timeZone: 'UTC' });
  const all = ts.days.filter(
    (d) => d.checkIn || d.checkOut || d.leave || d.calloutMinutes || d.dayType === 'WORKDAY',
  );
  // Kendi puantajında kaydı olmayan iş günleri baştan dizilmez (denetim 24.12.2026, ekran-telefon-16: boş ay 3 ekran
  // "Kayıt yok" satırıydı); düzeltme istemek için alttaki düğmeyle açılır. Ofis görünümünde boş günler hep görünür.
  const filled = all.filter((d) => d.checkIn || d.checkOut || d.leave || d.calloutMinutes);
  const hiddenCount = self && !showEmpty ? all.length - filled.length : 0;
  const days = hiddenCount ? filled : all;
  // Özet kutusu dar: tam saat "0 sa", dakikalı süre "7 sa 30 dk" (iki satıra kırılmasın).
  const tile = (minutes: number) => (
    <span className="whitespace-nowrap max-sm:text-xl">{Math.round(minutes) % 60 === 0 ? th('durationHours', { h: Math.round(minutes) / 60 }) : dur(minutes)}</span>
  );
  return (
    <div className="flex flex-col gap-4">
      {ts.locked && (
        <Alert tone="brand">
          <span className="flex items-center gap-2">
            <Lock className="size-4" aria-hidden />
            {t('locked')}
          </span>
        </Alert>
      )}
      {ts.warnings.length > 0 && (
        <Alert tone="warning">
          <ul>
            {ts.warnings.map((w, i) => (
              <li key={i}>
                {tw(w.code, {
                  week: w.weekStart ? day(w.weekStart) : '',
                  hours: Math.round((w.minutes ?? 0) / 60),
                })}
              </li>
            ))}
          </ul>
        </Alert>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          icon={<Clock />}
          label={t('worked')}
          value={<span data-testid="ts-worked">{tile(s.workedMinutes)}</span>}
        />
        <StatTile
          icon={<AlarmClockOff />}
          label={t('overtime')}
          value={tile(s.overtimeMinutes)}
          tone="warning"
        />
        <StatTile icon={<CalendarOff />} label={t('holiday')} value={tile(s.holidayMinutes)} tone="neutral" />
        <StatTile icon={<Siren />} label={t('callout')} value={tile(s.calloutMinutes)} tone="danger" />
      </div>
      <Card>
        {days.length === 0 && <p className="px-4 py-5 text-sm text-muted">{t('noRecordMonth')}</p>}
        <ul className="divide-y divide-line">
          {days.map((d) => (
            <li key={d.date}>
              <button
                type="button"
                onClick={() => setOpen(d)}
                className={cn(
                  'flex w-full items-center gap-3 px-4 py-3 text-start hover:bg-canvas',
                  d.dayType !== 'WORKDAY' && 'bg-canvas/60',
                )}
                aria-label={t('dayLabel', { date: day(d.date) })}
              >
                <span className="w-16 shrink-0">
                  <span className="block text-sm font-medium tabular-nums">
                    {day(d.date).replace(/\s?\d{4}$/, '')}
                  </span>
                  <span className="block text-xs text-muted capitalize">{weekday(d.date)}</span>
                </span>
                <span className="min-w-0 flex-1">
                  {d.leave ? (
                    <Badge tone="brand">{tl(d.leave)}</Badge>
                  ) : d.checkIn || d.checkOut ? (
                    <span className="text-sm tabular-nums" dir="ltr">
                      {d.checkIn ?? '—'} – {d.checkOut ?? '—'}
                    </span>
                  ) : (
                    <span className="text-sm text-muted">
                      {d.dayType === 'WORKDAY' ? t('noRecord') : t(`dayType.${d.dayType}`)}
                    </span>
                  )}
                  <span className="mt-1 flex flex-wrap gap-1">
                    {d.estimated && <Badge tone="warning">{t('estimated')}</Badge>}
                    {d.warnings.includes('NO_CHECK_OUT') && <Badge tone="danger">{t('noCheckOut')}</Badge>}
                    {d.warnings.includes('DAY_OVER_LIMIT') && <Badge tone="danger">{t('overLimit')}</Badge>}
                    {d.calloutMinutes > 0 && (
                      <Badge tone="danger">
                        <Moon className="size-3" aria-hidden />
                        {dur(d.calloutMinutes)}
                        {d.calloutEstimated ? ` · ${t('estimated')}` : ''}
                      </Badge>
                    )}
                    {d.dayType === 'HOLIDAY' && <Badge>{t('dayType.HOLIDAY')}</Badge>}
                  </span>
                </span>
                <span className="text-end text-sm font-semibold tabular-nums">
                  {d.workedMinutes ? dur(d.workedMinutes) : ''}
                  {d.overtimeMinutes > 0 && (
                    <span className="block text-xs font-normal text-warning">+{dur(d.overtimeMinutes)}</span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {hiddenCount > 0 && (
          <div className="border-t border-line p-2">
            <Button variant="ghost" size="touch" className="w-full" onClick={() => setShowEmpty(true)}>
              {t('showEmptyDays', { count: hiddenCount })}
            </Button>
          </div>
        )}
      </Card>
      <p className="text-xs text-muted">{t('legalNote')}</p>
      {open && (
        <DayDialog
          d={open}
          userId={userId}
          self={self}
          locked={ts.locked}
          onClose={() => setOpen(null)}
          onChanged={onChanged}
        />
      )}
    </div>
  );
}

function DayDialog({
  d,
  userId,
  self,
  locked,
  onClose,
  onChanged,
}: {
  d: TimesheetDay;
  userId: string;
  self?: boolean;
  locked: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const t = useTranslations('hr.timesheet');
  const tc = useTranslations('common');
  const can = useCan();
  const day = useDay();
  const f = useFormatter();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const me = useMe();
  // İç kontrol: kişi kendi mesai kaydını düzeltemez/onaylayamaz (sunucu da engeller); "düzeltme iste" yolunu kullanır.
  const ownRecord = self || userId === me.user.id;
  const manage = can('attendance.manage') && !locked && !ownRecord;
  const events = useQuery({
    queryKey: ['attendance', 'day', userId, d.date],
    queryFn: () => api<AttendanceEvent[]>(`/attendance/day?userId=${userId}&date=${d.date}`),
  });
  const [editing, setEditing] = useState<AttendanceEvent | 'new' | null>(null);
  const [kind, setKind] = useState<'CHECK_IN' | 'CHECK_OUT'>('CHECK_IN');
  const [time, setTime] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const replaced = new Set((events.data ?? []).map((e) => e.supersedesId).filter(Boolean));
  const time5 = (iso: string) =>
    f.dateTime(new Date(iso), { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' });

  const done = (msg: string) => {
    toast.success(msg);
    setEditing(null);
    setReason('');
    void events.refetch();
    void qc.invalidateQueries({ queryKey: ['attendance'] });
    onChanged();
  };
  const save = async () => {
    setBusy(true);
    try {
      if (ownRecord && !manage) {
        await post('/attendance/correction-requests', { workDate: d.date, note: reason });
        done(t('requestSent'));
      } else if (editing === 'new') {
        await post('/attendance/manual', { userId, kind, at: localToIso(d.date, time), reason });
        done(t('saved'));
      } else if (editing) {
        await post(`/attendance/events/${editing.id}/correct`, { at: localToIso(d.date, time), reason });
        done(t('saved'));
      }
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const approve = async (id: string) => {
    try {
      await post(`/attendance/events/${id}/approve`);
      done(t('approvedEstimate'));
    } catch (e) {
      toast.error(errorText(e));
    }
  };
  const requesting = ownRecord;

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      icon={<Clock />}
      title={day(d.date)}
      size="md"
      footer={
        editing || requesting ? (
          <>
            <Button variant="secondary" onClick={() => (editing ? setEditing(null) : onClose())}>
              {tc('cancel')}
            </Button>
            <Button
              loading={busy}
              disabled={reason.trim().length < 3 || (!requesting && !time)}
              onClick={save}
            >
              {requesting ? t('requestCorrection') : tc('save')}
            </Button>
          </>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-4">
        {events.isLoading ? (
          <Skeleton className="h-20" />
        ) : !events.data?.length ? (
          <p className="text-sm text-muted">{t('noEvents')}</p>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {events.data.map((e) => (
              <li
                key={e.id}
                className={cn(
                  'flex flex-wrap items-center gap-2 px-3 py-2 text-sm',
                  replaced.has(e.id) && 'text-muted line-through',
                )}
              >
                <span className="font-medium">{t(`kind.${e.kind}`)}</span>
                <span className="tabular-nums">{time5(e.at)}</span>
                <span className="flex flex-1 flex-wrap gap-1">
                  {e.source !== 'BUTTON' && <Badge>{t(`source.${e.source}`)}</Badge>}
                  {e.estimated && !e.approvedAt && <Badge tone="warning">{t('estimated')}</Badge>}
                  {e.clockSkew && <Badge tone="danger">{t('clockSkew')}</Badge>}
                  {e.locationMissing && e.source === 'BUTTON' && (
                    <Badge tone="warning">{t('noLocation')}</Badge>
                  )}
                  {e.reason && e.source === 'OFFICE' && (
                    <span className="text-xs text-muted">{e.reason}</span>
                  )}
                </span>
                {manage && !replaced.has(e.id) && (
                  <span className="flex gap-1">
                    {e.estimated && !e.approvedAt && (
                      <Button size="sm" variant="secondary" onClick={() => approve(e.id)}>
                        {t('approveEstimate')}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t('correct')}
                      onClick={() => {
                        setEditing(e);
                        setTime(time5(e.at));
                      }}
                    >
                      <PencilLine className="size-4" aria-hidden />
                    </Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {manage && !editing && (
          <Button
            variant="secondary"
            onClick={() => {
              setEditing('new');
              setTime('');
            }}
          >
            <Plus className="size-4" aria-hidden />
            {t('addManual')}
          </Button>
        )}
        {editing && (
          <div className="flex flex-col gap-3 rounded-lg border border-line p-3">
            {editing === 'new' && (
              <Field label={t('kindLabel')}>
                {(id) => (
                  <Select id={id} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
                    <option value="CHECK_IN">{t('kind.CHECK_IN')}</option>
                    <option value="CHECK_OUT">{t('kind.CHECK_OUT')}</option>
                  </Select>
                )}
              </Field>
            )}
            <Field label={t('time')}>
              {(id) => <Input id={id} type="time" value={time} onChange={(e) => setTime(e.target.value)} />}
            </Field>
            <Field label={t('reason')}>
              {(id) => (
                <Textarea id={id} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
              )}
            </Field>
          </div>
        )}
        {requesting && (
          <>
            <p className="flex items-start gap-2 text-[0.8125rem] text-muted">
              <MessageSquareWarning className="mt-0.5 size-4 shrink-0" aria-hidden />
              {t('requestHint')}
            </p>
            <Field label={t('requestNote')}>
              {(id) => (
                <Textarea id={id} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
              )}
            </Field>
          </>
        )}
      </div>
    </Dialog>
  );
}
