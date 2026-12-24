'use client';
import { WEEKDAYS, addDays, type WorkHours } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, ChevronLeft, ChevronRight, Phone, Repeat, Settings } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { RotationDialog } from '@/components/staff/rotation-dialog';
import { Button, LinkButton } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { TechnicianSelect } from '@/components/faults/assign-picker';
import { Alert, Badge, Card, CardHeader, PageHeader, Skeleton } from '@/components/ui/misc';
import { api, put } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { formatPhone, fullName } from '@/lib/format';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/cn';

export type OnCallUser = {
  id: string;
  firstName: string;
  lastName: string;
  phone: string;
  onLeave?: boolean;
  /** Pasife alınmış personel: nöbetçi sayılmaz, hafta yeniden atanmalı. */
  inactive?: boolean;
};
type LeaveSpan = { user: { id: string } | null; startDate: string; endDate: string };
type Week = {
  weekStart: string;
  weekEnd: string;
  user: OnCallUser | null;
  note: string;
  version: number | null;
};
type ListResponse = { current: string; weeks: Week[] };
type NowResponse = {
  inWorkHours: boolean;
  localDate: string;
  weekStart: string;
  user: OnCallUser | null;
  onLeave?: boolean;
  /** Nöbet haftası pasife alınmış bir personelde kalmış (nöbetçi yok sayılır). */
  inactiveUser?: boolean;
};

const WEEKS = 12;

function useDay() {
  const f = useFormatter();
  return (d: string, withYear = false) =>
    f.dateTime(new Date(`${d}T00:00:00Z`), { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' });
}

function NowCard({ workHours }: { workHours?: WorkHours }) {
  const t = useTranslations('onCall');
  const now = useQuery({ queryKey: ['on-call', 'now'], queryFn: () => api<NowResponse>('/on-call/now'), refetchInterval: 60_000 });
  if (!now.data) return <Skeleton className="h-28" />;
  const { inWorkHours, user, onLeave, inactiveUser } = now.data;
  return (
    <Card className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
      <span className={cn('flex size-11 shrink-0 items-center justify-center rounded-xl', inWorkHours ? 'bg-success/10 text-success' : 'bg-brand-soft text-brand')}>
        <CalendarClock className="size-5.5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm text-muted">{inWorkHours ? t('now.inHours') : t('now.outOfHours')}</p>
        {user ? (
          <p className="mt-0.5 flex flex-wrap items-center gap-2 text-lg font-semibold">
            {t('now.person', { name: fullName(user) })}
            {onLeave && <Badge tone="danger">{t('onLeave')}</Badge>}
          </p>
        ) : (
          <p className="mt-0.5 text-lg font-semibold text-warning">{inactiveUser ? t('now.inactive') : t('now.nobody')}</p>
        )}
        {workHours && <p className="mt-1 text-[0.8125rem] text-muted">{t('now.handover', { time: workHours.handoverTime })}</p>}
      </div>
      {user && (
        <a href={`tel:${user.phone}`} className="inline-flex h-10 items-center gap-2 self-start rounded-lg border border-line px-4 text-sm font-medium hover:bg-canvas sm:self-center" dir="ltr">
          <Phone className="size-4" aria-hidden />
          {formatPhone(user.phone)}
        </a>
      )}
    </Card>
  );
}

function WorkHoursSummary({ workHours }: { workHours: WorkHours }) {
  const t = useTranslations('onCall.hours');
  const tw = useTranslations('workHours.weekday');
  const can = useCan();
  // Aynı saatleri olan ardışık günler birleştirilir: "Pzt–Cum 09:00–19:00".
  const groups: { from: number; to: number; label: string }[] = [];
  workHours.days.forEach((d, i) => {
    const label = d.open ? `${d.start}–${d.end}` : t('closed');
    const last = groups.at(-1);
    if (last && last.label === label && last.to === i - 1) last.to = i;
    else groups.push({ from: i, to: i, label });
  });
  return (
    <Card>
      <CardHeader
        title={t('title')}
        description={t('description')}
        actions={
          can('settings.manage') && (
            <LinkButton href="/settings#work-hours" size="sm" variant="secondary">
              <Settings className="size-4" aria-hidden />
              {t('edit')}
            </LinkButton>
          )
        }
      />
      <ul className="flex flex-col gap-1 border-t border-line px-5 py-4 text-sm">
        {groups.map((g) => (
          <li key={g.from} className="flex justify-between gap-4">
            <span>{g.from === g.to ? tw(WEEKDAYS[g.from]!) : `${tw(WEEKDAYS[g.from]!)} – ${tw(WEEKDAYS[g.to]!)}`}</span>
            <span className="text-muted tabular-nums" dir="ltr">
              {g.label}
            </span>
          </li>
        ))}
        {workHours.holidays.length > 0 && <li className="mt-2 text-[0.8125rem] text-muted">{t('holidays', { count: workHours.holidays.length })}</li>}
      </ul>
    </Card>
  );
}

function WeekRow({
  week,
  current,
  staff,
  editable,
  leaves,
}: {
  week: Week;
  current: string;
  staff: OnCallUser[];
  editable: boolean;
  leaves: LeaveSpan[];
}) {
  const t = useTranslations('onCall');
  const day = useDay();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [note, setNote] = useState(week.note);
  // Saha taraması 19.12 (hata 17): seçim anında kaydedilmez; değişiklik "Kaydet" ile kaydedilir, "Vazgeç" geri alır.
  const [userId, setUserId] = useState(week.user?.id ?? '');
  const [busy, setBusy] = useState(false);
  const isCurrent = week.weekStart === current;
  const past = week.weekStart < current;
  const dirty = userId !== (week.user?.id ?? '') || note.trim() !== week.note;
  const picked = staff.find((s) => s.id === userId) ?? (week.user?.id === userId ? week.user : null);

  const save = async () => {
    setBusy(true);
    try {
      await put(`/on-call/${week.weekStart}`, { userId: userId || null, note });
      void qc.invalidateQueries({ queryKey: ['on-call'] });
      toast.success(picked ? t('savedPerson', { name: fullName(picked), week: day(week.weekStart, true) }) : t('saved'));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const reset = () => {
    setUserId(week.user?.id ?? '');
    setNote(week.note);
  };

  return (
    <li className={cn('flex flex-col gap-2 px-5 py-3 md:flex-row md:flex-wrap md:items-center md:gap-4', isCurrent && 'bg-brand-soft/40', past && 'opacity-70', dirty && 'bg-warning-soft/40')}>
      <div className="flex items-center gap-2 md:w-60 md:shrink-0">
        <span className="font-medium tabular-nums">
          {day(week.weekStart)} – {day(week.weekEnd, true)}
        </span>
        {isCurrent && <Badge tone="brand">{t('thisWeek')}</Badge>}
        {week.user?.inactive && !past && <Badge tone="danger">{t('inactivePerson')}</Badge>}
        {week.user &&
          leaves.some(
            (l) => l.user?.id === week.user!.id && l.startDate <= week.weekEnd && l.endDate >= week.weekStart,
          ) && <Badge tone="danger">{t('onLeaveWeek')}</Badge>}
      </div>
      {editable ? (
        <>
          <TechnicianSelect
            ariaLabel={t('person', { week: day(week.weekStart, true) })}
            value={userId}
            disabled={busy}
            onChange={setUserId}
            emptyLabel={t('unassigned')}
            selectedName={picked ? fullName(picked) : null}
            from={week.weekStart}
            to={week.weekEnd}
            title={t('person', { week: day(week.weekStart, true) })}
            className={cn('md:w-60', !userId && '[&_button]:text-warning')}
          />
          <Input
            aria-label={t('note', { week: day(week.weekStart, true) })}
            placeholder={t('notePlaceholder')}
            value={note}
            maxLength={200}
            disabled={busy}
            onChange={(e) => setNote(e.target.value)}
            className="h-9 text-sm md:flex-1"
          />
          {dirty && (
            <div className="flex items-center gap-2 md:basis-full md:justify-end">
              {/* Bu hafta ve geçmiş haftalar için değişiklik açıkça söylenir (gece arızası bu kişiye gider). */}
              {(isCurrent || past) && <span className="me-auto text-[0.8125rem] text-warning">{t(isCurrent ? 'confirmCurrent' : 'confirmPast')}</span>}
              <Button size="sm" variant="ghost" disabled={busy} onClick={reset}>
                {t('discard')}
              </Button>
              <Button size="sm" loading={busy} onClick={() => void save()}>
                {t('saveWeek')}
              </Button>
            </div>
          )}
        </>
      ) : (
        <>
          <span className={cn('md:w-60', !week.user && 'text-warning')}>{week.user ? fullName(week.user) : t('unassigned')}</span>
          {week.note && <span className="text-sm text-muted md:flex-1">{week.note}</span>}
        </>
      )}
    </li>
  );
}

export default function OnCallPage() {
  const t = useTranslations('onCall');
  const can = useCan();
  const editable = can('oncall.manage');
  const [from, setFrom] = useState<string | undefined>(undefined);
  const [rotateOpen, setRotateOpen] = useState(false);

  const workHours = useQuery({ queryKey: ['work-hours'], queryFn: () => api<WorkHours>('/settings/work-hours') });
  const staff = useQuery({ queryKey: ['on-call', 'staff'], queryFn: () => api<OnCallUser[]>('/on-call/staff'), staleTime: 60_000 });
  const list = useQuery({
    queryKey: ['on-call', 'list', from ?? ''],
    queryFn: () => api<ListResponse>(`/on-call?weeks=${WEEKS}${from ? `&from=${from}` : ''}`),
  });
  const leaves = useQuery({
    queryKey: ['leave', 'approved'],
    queryFn: () => api<LeaveSpan[]>('/leave?status=APPROVED&limit=500'),
    enabled: can('leave.read') || can('leave.approve'),
    staleTime: 60_000,
  });
  const start = list.data?.weeks[0]?.weekStart;
  // Saha taraması 19.12 (hata 17): uyarı "önümüzdeki N hafta" demez; ekrandaki boş haftaların tarihlerini yazar
  // (bu hafta ve sonrası). Bu hafta veya gelecek hafta boşsa ayrıca kırmızı uyarı çıkar.
  const day = useDay();
  const emptyWeeks = list.data?.weeks.filter((w) => w.weekStart >= list.data!.current && !w.user) ?? [];
  const soonEmpty = list.data ? emptyWeeks.filter((w) => w.weekStart <= addDays(list.data!.current, 7)) : [];
  const SHOWN = 4;
  const emptyText = emptyWeeks
    .slice(0, SHOWN)
    .map((w) => day(w.weekStart))
    .join(', ');

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        icon={<CalendarClock />}
        title={t('title')}
        description={t('description')}
        actions={
          editable && (
            <Button onClick={() => setRotateOpen(true)}>
              <Repeat className="size-4" aria-hidden />
              {t('rotate.button')}
            </Button>
          )
        }
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="flex flex-col gap-6">
          <NowCard workHours={workHours.data} />
          {emptyWeeks.length > 0 && (
            <Alert tone={soonEmpty.length ? 'danger' : 'warning'}>
              {t('unassignedWeeks', { count: emptyWeeks.length, weeks: emptyText, more: Math.max(0, emptyWeeks.length - SHOWN) })}
            </Alert>
          )}
          <Card>
            <div className="flex items-center justify-between gap-2 border-b border-line px-5 py-3">
              <h2 className="text-sm font-semibold">{t('weeks')}</h2>
              <div className="flex items-center gap-1">
                <Button size="sm" variant="ghost" aria-label={t('prev')} disabled={!start} onClick={() => start && setFrom(addDays(start, -7 * WEEKS))}>
                  <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setFrom(undefined)}>
                  {t('today')}
                </Button>
                <Button size="sm" variant="ghost" aria-label={t('next')} disabled={!start} onClick={() => start && setFrom(addDays(start, 7 * WEEKS))}>
                  <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
                </Button>
              </div>
            </div>
            {list.data ? (
              <ul className="divide-y divide-line">
                {list.data.weeks.map((w) => (
                  <WeekRow
                    key={`${w.weekStart}:${w.version ?? 0}`}
                    week={w}
                    current={list.data.current}
                    staff={staff.data ?? []}
                    editable={editable}
                    leaves={leaves.data ?? []}
                  />
                ))}
              </ul>
            ) : (
              <div className="flex flex-col gap-3 p-4">
                {Array.from({ length: 6 }, (_, i) => (
                  <Skeleton key={i} className="h-10" />
                ))}
              </div>
            )}
          </Card>
        </div>
        {workHours.data && (
          <div>
            <WorkHoursSummary workHours={workHours.data} />
          </div>
        )}
      </div>
      {editable && list.data && (
        <RotationDialog open={rotateOpen} onOpenChange={setRotateOpen} current={list.data.current} staff={staff.data ?? []} />
      )}
    </div>
  );
}
