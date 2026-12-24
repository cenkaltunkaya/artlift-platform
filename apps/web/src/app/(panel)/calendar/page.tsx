'use client';
import { addDays, CALENDAR_KINDS, eachDay, istanbulDate, monthGrid, weekStartOf, type CalendarKind, type DispatchMaintenanceState, type LeaveType } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, ChevronLeft, ChevronRight, TriangleAlert } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useMemo, useState } from 'react';
import { NoAccess } from '@/components/reports/parts';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/field';
import { LoadError } from '@/components/ui/load-error';
import { Alert, Badge, Card, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { fullName } from '@/lib/format';
import { serverNow } from '@/lib/server-clock';
import { useCan } from '@/lib/session';
import { MAINTENANCE_STATE_TONE, type StatusTone } from '@/lib/status-tones';
import { pickParam, useFiltersInUrl } from '@/lib/url-filters';

type Ref = { id: string; firstName: string; lastName: string };
type Named = { id: string; name: string };
type LeaveMark = { leaveId: string | null } | null;
type CalMaintenance = { id: string; date: string; period: string; state: DispatchMaintenanceState; technician: Ref | null; elevator: { id: string; code: string; name: string }; building: Named; customer: Named; leave: LeaveMark };
type CalInspection = { id: string; date: string; status: string; timeWindow: string; bodyName: string; technician: Ref | null; elevator: { id: string; code: string; name: string }; building: Named; customer: Named; leave: LeaveMark };
type CalLeave = { id: string; number: string; user: Ref | null; type: LeaveType; status: 'APPROVED' | 'REQUESTED'; startDate: string; endDate: string; startHalf: boolean; endHalf: boolean };
/** 24.12.2026 denetim (ekran-masaustu-saha-13): planlı iş emirleri (gün aralığı) ve son günü olan açık görevler. */
type CalWorkOrder = { id: string; number: string; type: 'REVISION' | 'INSTALLATION'; status: string; title: string; startDate: string; endDate: string; responsible: Ref | null; building: Named; customer: Named; leave: LeaveMark };
type CalTask = { id: string; title: string; date: string; dueAt: string; allDay: boolean; priority: string; assignee: Ref };
type CalOnCall = { weekStart: string; weekEnd: string; user: Ref; onLeave: boolean };
type Calendar = {
  from: string;
  to: string;
  today: string;
  mode: 'ALL' | 'SELF';
  technicianId: string | null;
  maintenances: CalMaintenance[];
  inspections: CalInspection[] | null;
  workOrders?: CalWorkOrder[] | null;
  tasks?: CalTask[] | null;
  leaves: CalLeave[] | null;
  onCall: CalOnCall[] | null;
  holidays: { date: string; name: string }[];
  truncated: boolean;
  technicians: Ref[];
  canReassign: boolean;
};
type Day = { maintenances: CalMaintenance[]; inspections: CalInspection[]; workOrders: CalWorkOrder[]; tasks: CalTask[]; leaves: CalLeave[]; onCall: CalOnCall | null; holiday: string | null };

/**
 * Türe göre renk: ızgaradaki şeritler, gün ayrıntısı, açıklama ve üstteki sayaç noktaları aynı tasarım belirtecini
 * kullanır (marka-06; globals.css). Koyu temada belirteçler kendiliğinden açılır. Bakım rengi dağıtım panosuyla aynı.
 */
const CALENDAR_COLORS: Record<CalendarKind, string> = {
  MAINTENANCE: 'var(--color-info)',
  INSPECTION: 'var(--color-kind-inspection)',
  WORKORDER: 'var(--color-kind-workorder)',
  TASK: 'var(--color-muted)',
  LEAVE: 'var(--color-warning)',
  ONCALL: 'var(--color-success)',
  HOLIDAY: 'var(--color-prio-critical)',
};
/** Koyu başlık bandındaki sayaç noktası: aynı rengin açık tonu. */
const bandDot = (kind: CalendarKind) => `color-mix(in oklab, ${CALENDAR_COLORS[kind]} 55%, white)`;
const VIEWS = ['month', 'week'] as const;
type View = (typeof VIEWS)[number];
const mTone: Record<DispatchMaintenanceState, StatusTone> = MAINTENANCE_STATE_TONE;
const isDate = (v: string | null) => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)));
const utc = (d: string) => new Date(`${d}T00:00:00Z`);

function Dot({ kind }: { kind: CalendarKind }) {
  return <span aria-hidden className="inline-block size-2.5 shrink-0 rounded-full" style={{ backgroundColor: CALENDAR_COLORS[kind] }} />;
}

/** Izgaradaki tek satırlık renkli şerit. */
function Chip({ kind, children, warn }: { kind: CalendarKind; children: React.ReactNode; warn?: boolean }) {
  return (
    <span
      className="flex min-w-0 items-center gap-1 truncate rounded px-1.5 py-0.5 text-xs leading-4 font-medium"
      // Yazı, zemin renginin koyusu (koyu temada açığı): küçük etiket güneşte de okunur (hiz-erisilebilirlik-10).
      style={{ backgroundColor: `color-mix(in oklab, ${CALENDAR_COLORS[kind]} 13%, transparent)`, color: `color-mix(in oklab, ${CALENDAR_COLORS[kind]} 72%, var(--color-ink))` }}
    >
      {warn && <TriangleAlert className="size-3 shrink-0 text-danger" aria-hidden />}
      <span className="truncate">{children}</span>
    </span>
  );
}

/**
 * Ar-Ge tur 11: tek takvim. Bakım planı, denetim randevuları, izinler, nöbet ve resmi tatiller; ay (masaüstünde ızgara,
 * telefonda gün listesi) ve hafta görünümü, teknisyen süzgeci adreste. Güne basınca o günün öğeleri ve ilgili kayda
 * bağlantılar. İzindeki teknisyenin bakımı uyarıyla işaretlenir; devretme bakım planındaki toplu atamadan yapılır.
 */
function CalendarView() {
  const t = useTranslations('calendar');
  const ts = useTranslations('staff.leaveType');
  const td = useTranslations('dispatch.mstate');
  const tw = useTranslations('calendar.workOrderType');
  const f = useFormatter();
  const can = useCan();
  const allowed = can('maintenance.read') || can('maintenance.perform');
  const params = useSearchParams();
  const today = istanbulDate(new Date(serverNow()));
  const [view, setView] = useState<View>(() => pickParam(params, 'view', VIEWS) || 'month');
  const [anchor, setAnchor] = useState(() => (isDate(params.get('date')) ? params.get('date')! : today));
  const [tech, setTech] = useState(params.get('technicianId') ?? '');
  const [selected, setSelected] = useState<string | null>(null);

  const url = new URLSearchParams();
  if (view !== 'month') url.set('view', view);
  if (anchor !== today) url.set('date', anchor);
  if (tech) url.set('technicianId', tech);
  useFiltersInUrl(url);

  const month = anchor.slice(0, 7);
  const grid = useMemo(() => monthGrid(month), [month]);
  const weekFrom = weekStartOf(anchor);
  const from = view === 'month' ? grid.from : weekFrom;
  const to = view === 'month' ? grid.to : addDays(weekFrom, 6);

  const q = useQuery({
    queryKey: ['calendar', from, to, tech],
    queryFn: () => api<Calendar>(`/calendar?from=${from}&to=${to}${tech ? `&technicianId=${tech}` : ''}`),
    enabled: allowed,
  });
  const c = q.data;

  const days = useMemo(() => {
    const map = new Map<string, Day>();
    for (const d of eachDay(from, to)) map.set(d, { maintenances: [], inspections: [], workOrders: [], tasks: [], leaves: [], onCall: null, holiday: null });
    if (!c) return map;
    for (const m of c.maintenances) map.get(m.date)?.maintenances.push(m);
    for (const i of c.inspections ?? []) map.get(i.date)?.inspections.push(i);
    for (const k of c.tasks ?? []) map.get(k.date)?.tasks.push(k);
    for (const h of c.holidays) {
      const d = map.get(h.date);
      if (d) d.holiday = h.name || t('kind.HOLIDAY');
    }
    for (const [d, day] of map) {
      day.leaves = (c.leaves ?? []).filter((l) => d >= l.startDate && d <= l.endDate);
      day.workOrders = (c.workOrders ?? []).filter((w) => d >= w.startDate && d <= w.endDate);
      day.onCall = (c.onCall ?? []).find((w) => d >= w.weekStart && d <= w.weekEnd) ?? null;
    }
    return map;
  }, [c, from, to, t]);

  if (!allowed) return <NoAccess />;

  const conflicts = c ? c.maintenances.filter((m) => m.leave).length + (c.inspections ?? []).filter((i) => i.leave).length + (c.workOrders ?? []).filter((w) => w.leave).length : 0;
  const move = (n: number) => {
    setSelected(null);
    if (view === 'week') setAnchor(addDays(anchor, 7 * n));
    else {
      const [y, m] = month.split('-').map(Number) as [number, number];
      setAnchor(new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10));
    }
  };
  const title =
    view === 'month'
      ? f.dateTime(utc(`${month}-01`), { month: 'long', year: 'numeric', timeZone: 'UTC' })
      : `${f.dateTime(utc(from), { day: 'numeric', month: 'short', timeZone: 'UTC' })} – ${f.dateTime(utc(to), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}`;
  const weekdayNames = grid.weeks[0]!.map((d) => f.dateTime(utc(d), { weekday: 'short', timeZone: 'UTC' }));
  const dayLabel = (d: string) => f.dateTime(utc(d), { day: 'numeric', month: 'long', weekday: 'long', timeZone: 'UTC' });
  const hasAny = (d: Day) => d.maintenances.length + d.inspections.length + d.workOrders.length + d.tasks.length + d.leaves.length > 0 || d.holiday || d.onCall;

  /** Izgara hücresinin özeti: tatil, bakım ve denetim sayısı, izinli kişiler, nöbetçi (haftanın ilk günü). */
  const summary = (d: string, day: Day, full: boolean) => {
    const warn = day.maintenances.some((m) => m.leave) || day.inspections.some((i) => i.leave) || day.workOrders.some((w) => w.leave);
    const chips = [
      day.holiday && <Chip key="h" kind="HOLIDAY">{day.holiday}</Chip>,
      day.maintenances.length > 0 && (
        <Chip key="m" kind="MAINTENANCE" warn={day.maintenances.some((m) => m.leave)}>
          {t('count.maintenance', { count: day.maintenances.length })}
        </Chip>
      ),
      day.inspections.length > 0 && (
        <Chip key="i" kind="INSPECTION" warn={day.inspections.some((i) => i.leave)}>
          {t('count.inspection', { count: day.inspections.length })}
        </Chip>
      ),
      ...day.workOrders.map((w) => (
        <Chip key={`w${w.id}`} kind="WORKORDER" warn={Boolean(w.leave)}>
          {tw(w.type)} · {w.building.name}
        </Chip>
      )),
      day.tasks.length > 0 && (
        <Chip key="k" kind="TASK">
          {t('count.task', { count: day.tasks.length })}
        </Chip>
      ),
      ...day.leaves.map((l) => (
        <Chip key={`l${l.id}`} kind="LEAVE">
          {l.user ? fullName(l.user) : t('kind.LEAVE')}
          {l.status === 'REQUESTED' ? ` (${t('leave.pendingShort')})` : ''}
        </Chip>
      )),
      day.onCall && (full || d === from || d === day.onCall.weekStart) && (
        <Chip key="o" kind="ONCALL">
          {t('onCallLine', { name: fullName(day.onCall.user) })}
        </Chip>
      ),
    ].filter(Boolean);
    return { chips, warn };
  };

  const details = (d: string) => {
    const day = days.get(d);
    if (!day) return null;
    const reassignHref = (m: CalMaintenance) => `/maintenance?${new URLSearchParams({ period: m.period, technicianId: m.technician!.id, status: 'PLANNED' })}`;
    return (
      <section aria-label={dayLabel(d)} data-testid="calendar-day-details" className="flex flex-col gap-3 text-sm">
        <h2 className="font-semibold capitalize">{dayLabel(d)}</h2>
        {!hasAny(day) && <p className="text-muted">{t('noItems')}</p>}
        {day.holiday && (
          <p className="flex items-center gap-2 font-medium" style={{ color: CALENDAR_COLORS.HOLIDAY }}>
            <Dot kind="HOLIDAY" />
            {t('kind.HOLIDAY')}: {day.holiday}
          </p>
        )}
        {day.onCall && (
          <Link href="/on-call" className="flex items-center gap-2 hover:underline" data-kind="ONCALL">
            <Dot kind="ONCALL" />
            {t('onCallLine', { name: fullName(day.onCall.user) })}
            {day.onCall.onLeave && <Badge tone="warning">{t('onLeave')}</Badge>}
          </Link>
        )}
        {day.leaves.length > 0 && (
          <ul className="flex flex-col gap-1.5">
            {day.leaves.map((l) => (
              <li key={l.id} data-kind="LEAVE">
                <Link href={`/leave/${l.id}`} className="flex flex-wrap items-center gap-2 hover:underline">
                  <Dot kind="LEAVE" />
                  <span className="font-medium">{l.user ? fullName(l.user) : '—'}</span>
                  <span className="text-muted">{ts(l.type)}</span>
                  {((l.startHalf && l.startDate === d) || (l.endHalf && l.endDate === d)) && <span className="text-muted">· {t('leave.half')}</span>}
                  {l.status === 'REQUESTED' && <Badge tone="warning">{t('leave.pending')}</Badge>}
                </Link>
              </li>
            ))}
          </ul>
        )}
        {day.inspections.length > 0 && (
          <ul className="flex flex-col gap-1.5">
            {day.inspections.map((i) => (
              <li key={i.id} data-kind="INSPECTION" className={cn('rounded-lg border border-line p-2', i.leave && 'border-warning bg-warning-soft')}>
                <Link href={`/inspections/appointments/${i.id}`} className="flex flex-col gap-0.5 hover:underline">
                  <span className="flex items-center gap-2 font-medium">
                    <Dot kind="INSPECTION" />
                    {t('kind.INSPECTION')} · {i.building.name} · {i.elevator.name}
                  </span>
                  <span className="text-muted">{[i.timeWindow, i.bodyName, i.technician ? fullName(i.technician) : t('noTechnician')].filter(Boolean).join(' · ')}</span>
                </Link>
                {i.leave && (
                  <p className="mt-1 flex items-center gap-1 text-xs font-medium text-danger">
                    <TriangleAlert className="size-3.5" aria-hidden />
                    {t('onLeaveWarning')}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
        {day.workOrders.length > 0 && (
          <ul className="flex flex-col gap-1.5">
            {day.workOrders.map((w) => (
              <li key={w.id} data-kind="WORKORDER" data-testid="calendar-workorder" className={cn('rounded-lg border border-line p-2', w.leave && 'border-warning bg-warning-soft')}>
                <Link href={`/work-orders/${w.id}`} className="flex flex-col gap-0.5 hover:underline">
                  <span className="flex flex-wrap items-center gap-2 font-medium">
                    <Dot kind="WORKORDER" />
                    {tw(w.type)} · {w.building.name}
                  </span>
                  <span className="text-muted">
                    {[w.number, w.title, w.startDate !== w.endDate ? `${f.dateTime(utc(w.startDate), { day: 'numeric', month: 'short', timeZone: 'UTC' })} – ${f.dateTime(utc(w.endDate), { day: 'numeric', month: 'short', timeZone: 'UTC' })}` : '', w.responsible ? fullName(w.responsible) : t('noTechnician')].filter(Boolean).join(' · ')}
                  </span>
                </Link>
                {w.leave && (
                  <p className="mt-1 flex items-center gap-1 text-xs font-medium text-danger">
                    <TriangleAlert className="size-3.5" aria-hidden />
                    {t('workOrderLeaveWarning')}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
        {day.tasks.length > 0 && (
          <ul className="flex flex-col gap-1.5">
            {day.tasks.map((k) => (
              <li key={k.id} data-kind="TASK" data-testid="calendar-task" className="rounded-lg border border-line p-2">
                <Link href="/tasks" className="flex flex-col gap-0.5 hover:underline">
                  <span className="flex flex-wrap items-center gap-2 font-medium">
                    <Dot kind="TASK" />
                    {t('kind.TASK')} · {k.title}
                  </span>
                  <span className="text-muted">{[k.allDay ? '' : f.dateTime(new Date(k.dueAt), { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' }), fullName(k.assignee)].filter(Boolean).join(' · ')}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {day.maintenances.length > 0 && (
          <ul className="flex flex-col gap-1.5">
            {day.maintenances.map((m) => (
              <li key={m.id} data-kind="MAINTENANCE" data-testid="calendar-maintenance" className={cn('rounded-lg border border-line p-2', m.leave && 'border-warning bg-warning-soft')}>
                <Link href={`/maintenance/${m.id}`} className="flex flex-col gap-0.5 hover:underline">
                  <span className="flex flex-wrap items-center gap-2 font-medium">
                    <Dot kind="MAINTENANCE" />
                    {m.building.name} · {m.elevator.name}
                    <Badge tone={mTone[m.state]}>{td(m.state)}</Badge>
                  </span>
                  <span className="text-muted">{m.technician ? fullName(m.technician) : t('noTechnician')}</span>
                </Link>
                {m.leave && (
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                    <span className="flex items-center gap-1 font-medium text-danger">
                      <TriangleAlert className="size-3.5" aria-hidden />
                      {t('onLeaveWarning')}
                    </span>
                    {c?.canReassign && m.technician && (
                      <Link href={reassignHref(m)} className="ms-auto font-medium text-brand hover:underline">
                        {t('reassign')}
                      </Link>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  };

  const pick = (d: string) => setSelected(selected === d ? null : d);

  /** Masaüstü ızgarası (ay: tüm haftalar; hafta: tek satır, öğeler açık). */
  const desktopGrid = (weeks: string[][], full: boolean) => (
    <div className="hidden md:block" role="grid" aria-label={title}>
      <div role="row" className="grid grid-cols-7 border-b border-line text-xs font-medium text-muted">
        {weekdayNames.map((n) => (
          <span role="columnheader" key={n} className="px-2 py-1.5 capitalize">
            {n}
          </span>
        ))}
      </div>
      {weeks.map((w) => (
        <div role="row" key={w[0]} className="grid grid-cols-7 border-b border-line last:border-b-0">
          {w.map((d) => {
            const day = days.get(d)!;
            const { chips } = summary(d, day, full);
            const out = view === 'month' && d.slice(0, 7) !== month;
            return (
              <button
                role="gridcell"
                key={d}
                type="button"
                data-date={d}
                aria-selected={selected === d}
                onClick={() => pick(d)}
                className={cn(
                  'flex flex-col gap-1 border-e border-line p-1.5 text-start last:border-e-0 hover:bg-canvas/60',
                  full ? 'min-h-40' : 'min-h-24',
                  out && 'bg-canvas/40 text-muted',
                  day.holiday && 'bg-danger-soft/40',
                  selected === d && 'ring-2 ring-brand ring-inset',
                )}
              >
                <span aria-hidden className={cn('inline-flex size-6 items-center justify-center rounded-full text-xs tabular-nums', d === today && 'bg-brand font-semibold text-on-brand')}>{Number(d.slice(8))}</span>
                {/* Ekran okuyucu tam tarihi, ardından görünen etiketleri okur (hiz-erisilebilirlik-14). */}
                <span className="sr-only">{dayLabel(d)}</span>
                {chips.slice(0, full ? 12 : 4)}
                {chips.length > (full ? 12 : 4) && <span className="text-[11px] text-muted">{t('more', { count: chips.length - (full ? 12 : 4) })}</span>}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );

  /** Telefonda gün listesi: kaydı olan günler (ayda yalnız o ayın günleri); basınca gün açılır. */
  const phoneList = (list: string[]) => {
    const shown = list.filter((d) => hasAny(days.get(d)!) || d === today);
    return (
      <ul className="flex flex-col divide-y divide-line md:hidden" aria-label={title}>
        {!shown.length && <li className="p-3 text-sm text-muted">{t('emptyRange')}</li>}
        {shown.map((d) => {
          const day = days.get(d)!;
          const { chips } = summary(d, day, true);
          return (
            <li key={d} data-date={d}>
              <button type="button" onClick={() => pick(d)} aria-expanded={selected === d} className="flex w-full flex-col gap-1.5 px-3 py-2.5 text-start">
                <span className={cn('text-sm font-medium capitalize', d === today && 'text-brand')}>{dayLabel(d)}</span>
                <span className="flex flex-wrap gap-1">{chips}</span>
              </button>
              {selected === d && <div className="px-3 pb-3">{details(d)}</div>}
            </li>
          );
        })}
      </ul>
    );
  };

  const monthDays = eachDay(`${month}-01`, grid.weeks.flat().filter((d) => d.slice(0, 7) === month).at(-1)!);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        icon={<CalendarDays />}
        title={t('title')}
        description={c?.mode === 'SELF' ? t('selfNote') : t('description')}
        stats={
          c
            ? [
                { key: 'm', label: t('band.maintenance'), value: c.maintenances.length, tone: 'brand', dot: bandDot('MAINTENANCE') },
                ...(c.inspections ? [{ key: 'i', label: t('band.inspection'), value: c.inspections.length, tone: 'neutral' as const, dot: bandDot('INSPECTION') }] : []),
                ...(c.workOrders ? [{ key: 'w', label: t('band.workOrder'), value: c.workOrders.length, tone: 'neutral' as const, dot: bandDot('WORKORDER') }] : []),
                ...(c.tasks ? [{ key: 'k', label: t('band.task'), value: c.tasks.length, tone: 'neutral' as const, dot: bandDot('TASK') }] : []),
                ...(c.leaves ? [{ key: 'l', label: t('band.leave'), value: c.leaves.length, tone: 'warning' as const, dot: bandDot('LEAVE') }] : []),
                { key: 'c', label: t('band.conflicts'), value: conflicts, tone: 'danger', alert: conflicts > 0 },
              ]
            : undefined
        }
        statsPending={q.isPending}
      />

      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label={t('view.label')} className="inline-flex rounded-lg border border-line bg-surface p-0.5">
          {VIEWS.map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={cn('h-9 rounded-md px-3 text-sm font-medium', view === v ? 'bg-brand text-on-brand' : 'text-muted hover:text-ink')}>
              {t(`view.${v}`)}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-line bg-surface p-0.5">
          <Button size="sm" variant="ghost" aria-label={t(`prev.${view}`)} onClick={() => move(-1)}>
            <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
          </Button>
          <span data-testid="calendar-title" className="min-w-36 text-center text-sm font-medium capitalize tabular-nums">
            {title}
          </span>
          <Button size="sm" variant="ghost" aria-label={t(`next.${view}`)} onClick={() => move(1)}>
            <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
          </Button>
        </div>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            setAnchor(today);
            setSelected(today);
          }}
        >
          {t('today')}
        </Button>
        {c?.mode === 'ALL' && (
          <Select aria-label={t('filter.technician')} value={tech} onChange={(e) => setTech(e.target.value)} className="h-9 w-auto! max-w-60 text-sm">
            <option value="">{t('filter.all')}</option>
            {c.technicians.map((u) => (
              <option key={u.id} value={u.id}>
                {fullName(u)}
              </option>
            ))}
          </Select>
        )}
      </div>

      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted" aria-label={t('legend')}>
        {CALENDAR_KINDS.map((k) => (
          <li key={k} className="inline-flex items-center gap-1.5">
            <Dot kind={k} />
            {t(`kind.${k}`)}
          </li>
        ))}
        <li className="inline-flex items-center gap-1.5">
          <TriangleAlert className="size-3.5 text-danger" aria-hidden />
          {t('legendConflict')}
        </li>
      </ul>

      {c?.truncated && <Alert tone="warning">{t('truncated')}</Alert>}
      {conflicts > 0 && c?.canReassign && <Alert tone="warning">{t('conflictHint', { count: conflicts })}</Alert>}
      {q.isError && <LoadError error={q.error} onRetry={() => void q.refetch()} />}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <Card className="overflow-hidden">
          {q.isPending ? (
            <Skeleton className="m-3 h-80" />
          ) : view === 'month' ? (
            <>
              {desktopGrid(grid.weeks, false)}
              {phoneList(monthDays)}
            </>
          ) : (
            <>
              {desktopGrid([eachDay(from, to)], true)}
              {phoneList(eachDay(from, to))}
            </>
          )}
        </Card>
        <Card className="hidden p-3 md:block lg:sticky lg:top-4">{selected && days.has(selected) ? details(selected) : <p className="text-sm text-muted">{t('pickDay')}</p>}</Card>
      </div>
    </div>
  );
}

export default function CalendarPage() {
  return (
    <Suspense>
      <CalendarView />
    </Suspense>
  );
}
