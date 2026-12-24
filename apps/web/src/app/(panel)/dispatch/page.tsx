'use client';
import {
  addDays,
  istanbulDate,
  nameInitials,
  type DispatchFaultStage,
  type DispatchLocationSource,
  type DispatchMaintenanceState,
  type DispatchPriority,
  type FaultStatus,
} from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { ClipboardCheck, GripVertical, MapPin, MapPinned, Phone, Siren, UserRoundCog } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState, type DragEvent } from 'react';
import { DISPATCH_COLORS, DispatchMap, type MapPoint } from '@/components/dispatch/dispatch-map';
import { hasMapsKey } from '@/components/registry/location-picker';
import { useBoardAssign, type AssignJob, type AssignTarget, type Overlay } from '@/components/dispatch/use-board-assign';
import { AssignPicker, useTechnicianOptions } from '@/components/faults/assign-picker';
import { FaultTargetBadge } from '@/components/faults/target-badge';
import { Button } from '@/components/ui/button';
import { NoAccess } from '@/components/reports/parts';
import { LoadError } from '@/components/ui/load-error';
import { Alert, Badge, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { fullName, useDate } from '@/lib/format';
import { serverNow } from '@/lib/server-clock';
import { useCan } from '@/lib/session';

type Ref = { id: string; firstName: string; lastName: string };
type Place = { id: string; name: string; address: string | null; district: string | null; region: string | null; latitude: number | null; longitude: number | null };
type BoardFault = {
  id: string;
  number: string;
  status: FaultStatus;
  stage: DispatchFaultStage;
  priority: DispatchPriority;
  description: string;
  createdAt: string;
  arrivedAt: string | null;
  targetMinutes: number;
  awaitingParts: boolean;
  assignee: Ref | null;
  elevator: { id: string; code: string; name: string };
  building: Place;
  customer: { id: string; name: string };
};
type BoardMaintenance = {
  id: string;
  state: DispatchMaintenanceState;
  completedAt: string | null;
  technician: Ref | null;
  elevator: { id: string; code: string; name: string };
  building: Place;
  customer: { id: string; name: string };
};
type BoardTech = Ref & {
  phone: string | null;
  onCall: boolean;
  onLeave: boolean;
  attendance: { checkedIn: boolean; startedAt: string | null; endedAt: string | null } | null;
  openFaults: number;
  onSite: boolean;
  maintenances: number;
  maintenancesDone: number;
  faultIds: string[];
  maintenanceIds: string[];
  lastLocation: { latitude: number; longitude: number; at: string; source: DispatchLocationSource; buildingName: string | null } | null;
};
type Board = {
  date: string;
  today: string;
  generatedAt: string;
  faults: BoardFault[];
  truncated: boolean;
  maintenances: BoardMaintenance[] | null;
  overdueMaintenances: number | null;
  technicians: BoardTech[];
};

const DAYS = ['yesterday', 'today', 'tomorrow'] as const;
type Day = (typeof DAYS)[number];
const TABS = ['list', 'technicians', 'map'] as const;
type Tab = (typeof TABS)[number];

const priorityTone: Record<DispatchPriority, 'danger' | 'warning' | 'neutral'> = { TRAPPED: 'danger', URGENT: 'warning', NORMAL: 'neutral' };
const stageTone: Record<DispatchFaultStage, 'danger' | 'warning' | 'brand' | 'success'> = { POOL: 'danger', ASSIGNED: 'warning', EN_ROUTE: 'brand', ON_SITE: 'success' };
const mTone: Record<DispatchMaintenanceState, 'neutral' | 'brand' | 'danger' | 'success'> = { PLANNED: 'neutral', IN_PROGRESS: 'brand', OVERDUE: 'danger', DONE: 'success' };
const placeLine = (b: Place, e: { name: string }) => `${b.name} · ${e.name}`;
// Üç sütun (liste, teknisyenler, harita) yalnız 1280 px ve üstünde; tablette iki sütun + açılır harita; telefonda sekmeler.
const isDesktop = () => typeof window !== 'undefined' && window.matchMedia('(min-width: 1280px)').matches;
const isTablet = () => typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches;

/** Panodan verilebilir mi (docs/01 ikinci adım): sahadaki arıza ve başlamış/yapılmış bakım verilmez. */
const faultAssignable = (f: BoardFault) => f.stage !== 'ON_SITE';
const maintAssignable = (m: BoardMaintenance) => m.state === 'PLANNED' || m.state === 'OVERDUE';
const finePointer = () => typeof window !== 'undefined' && window.matchMedia('(pointer: fine)').matches;

/**
 * Bekleyen/kaydedilen atamaları panoya bindirir: iş hemen yeni sahibinde görünür, teknisyen sayıları ona göre değişir.
 * Sunucu verisi yenilenince bindirme kalkar.
 */
function applyOverlay(b: Board, overlay: Record<string, Overlay>): Board {
  const keys = Object.keys(overlay);
  if (!keys.length) return b;
  const techRef = new Map(b.technicians.map((x) => [x.id, { id: x.id, firstName: x.firstName, lastName: x.lastName }]));
  const moved = new Map<string, string>();
  const faults = b.faults.map((f) => {
    const o = overlay[`fault:${f.id}`];
    const to = o && techRef.get(o.toId);
    if (!o || !to) return f;
    moved.set(`f:${f.id}`, o.toId);
    return { ...f, assignee: to, status: 'ASSIGNED' as FaultStatus, stage: 'ASSIGNED' as DispatchFaultStage };
  });
  const maintenances =
    b.maintenances?.map((m) => {
      const o = overlay[`maintenance:${m.id}`];
      const to = o && techRef.get(o.toId);
      if (!o || !to) return m;
      moved.set(`m:${m.id}`, o.toId);
      return { ...m, technician: to };
    }) ?? null;
  if (!moved.size) return b;
  const technicians = b.technicians.map((x) => {
    const faultIds = x.faultIds.filter((id) => !moved.has(`f:${id}`) || moved.get(`f:${id}`) === x.id);
    const maintenanceIds = x.maintenanceIds.filter((id) => !moved.has(`m:${id}`) || moved.get(`m:${id}`) === x.id);
    for (const [k, to] of moved) {
      if (to !== x.id) continue;
      const id = k.slice(2);
      if (k.startsWith('f:') && !faultIds.includes(id)) faultIds.push(id);
      if (k.startsWith('m:') && !maintenanceIds.includes(id)) maintenanceIds.push(id);
    }
    return {
      ...x,
      faultIds,
      maintenanceIds,
      openFaults: x.openFaults + faultIds.length - x.faultIds.length,
      maintenances: x.maintenances + maintenanceIds.length - x.maintenanceIds.length,
    };
  });
  return { ...b, faults, maintenances, technicians };
}

function Dot({ color }: { color: string }) {
  return <span aria-hidden className="inline-block size-3 shrink-0 rounded-full ring-2 ring-white" style={{ backgroundColor: color }} />;
}

/**
 * Ar-Ge tur 10: ofisin dağıtım panosu. İkinci adım (23.12.2026): kart teknisyen satırına sürükle-bırak (masaüstü, fare)
 * ya da "Ata" düğmesi / harita penceresindeki "Teknisyene ata" ile verilir; var olan atama uçları, 5 sn "Geri al". Solda açık arızalar (mahsur en üstte, kırmızı) ve günün bakımları,
 * ortada teknisyen satırları, sağda harita. Telefonda üç sekme. Atama arızanın kendi sayfasındaki akışla yapılır.
 * Dakikada bir yenilenir; hedef süre rozeti sunucu saatine göre akar.
 */
export default function DispatchPage() {
  const t = useTranslations('dispatch');
  const locale = useLocale();
  const can = useCan();
  const d = useDate();
  const allowed = can('fault.assign');
  // Bakımı panodan vermek bakım planlama iznine bağlı (bakım planı "Teknisyen ver" ile aynı).
  const canPlanMaintenance = can('maintenance.manage');
  const tw = useTranslations('dispatch.assign');
  const [day, setDay] = useState<Day>('today');
  const [tab, setTab] = useState<Tab>('list');
  // Tablet: harita, iki sütunun üstünde açılır-kapanır şerittir (denetim 24.12.2026, ekran-tablet-06/07).
  const [mapOpen, setMapOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const today = istanbulDate(new Date(serverNow()));
  const date = day === 'today' ? today : addDays(today, day === 'yesterday' ? -1 : 1);
  const q = useQuery({
    queryKey: ['dispatch', 'board', date],
    queryFn: () => api<Board>(`/dispatch/board?date=${date}`),
    enabled: allowed,
    refetchInterval: 60_000,
  });
  const today_ = q.data?.today;
  const leaveWarningFor = useCallback(
    (job: AssignJob, to: AssignTarget) => {
      if (!to.onLeave) return null;
      // Arıza şimdi atanır: izin uyarısı yalnız bugün seçiliyken panodaki bilgiden; bakımda seçilen günün izni.
      if (job.kind === 'fault') return q.data && q.data.date === today_ ? tw('onLeaveToday', { name: to.name }) : null;
      return tw('onLeaveDay', { name: to.name });
    },
    [q.data, today_, tw],
  );
  const { assign, overlay } = useBoardAssign({ leaveWarningFor });
  const b = useMemo(() => (q.data ? applyOverlay(q.data, overlay) : undefined), [q.data, overlay]);
  const [picker, setPicker] = useState<AssignJob | null>(null);
  const [dragging, setDragging] = useState<AssignJob | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [canDrag, setCanDrag] = useState(false);
  // Dokunmatik ekranda sürükleme kapalıdır; başlıktaki açıklama da "sürükleyin" demez (ekran-tablet-08).
  const [touchOnly, setTouchOnly] = useState(false);
  useEffect(() => {
    setCanDrag(finePointer());
    setTouchOnly(!finePointer());
  }, []);
  const pickerOptions = useTechnicianOptions({ enabled: !!picker });

  const faultJob = (f: BoardFault): AssignJob => ({ kind: 'fault', id: f.id, label: f.number, ownerId: q.data?.faults.find((x) => x.id === f.id)?.assignee?.id ?? null });
  const maintJob = (m: BoardMaintenance): AssignJob => ({
    kind: 'maintenance',
    id: m.id,
    label: `${t('maintenance.marker')} · ${m.building.name}`,
    ownerId: q.data?.maintenances?.find((x) => x.id === m.id)?.technician?.id ?? null,
  });
  const targetOf = (id: string): AssignTarget | null => {
    const x = b?.technicians.find((y) => y.id === id);
    if (x) return { id, name: fullName(x), onLeave: x.onLeave };
    const o = pickerOptions.data?.find((y) => y.id === id);
    return o ? { id, name: fullName(o), onLeave: !!o.onLeave } : null;
  };
  const give = (job: AssignJob, techId: string) => {
    const to = targetOf(techId);
    if (to) assign(job, to);
  };
  const jobOfPoint = (pid: string): AssignJob | null => {
    if (pid.startsWith('f:')) {
      const f = b?.faults.find((x) => x.id === pid.slice(2));
      return f && faultAssignable(f) ? faultJob(f) : null;
    }
    if (pid.startsWith('m:') && canPlanMaintenance) {
      const m = b?.maintenances?.find((x) => x.id === pid.slice(2));
      return m && maintAssignable(m) ? maintJob(m) : null;
    }
    return null;
  };
  const dragProps = (job: AssignJob, enabled: boolean) =>
    enabled && canDrag
      ? {
          draggable: true,
          onDragStart: (e: DragEvent) => {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', `${job.kind}:${job.id}`);
            setDragging(job);
          },
          onDragEnd: () => {
            setDragging(null);
            setOver(null);
          },
        }
      : {};

  const faultsById = useMemo(() => new Map((b?.faults ?? []).map((f) => [f.id, f])), [b]);
  const maintById = useMemo(() => new Map((b?.maintenances ?? []).map((m) => [m.id, m])), [b]);

  const points = useMemo<MapPoint[]>(() => {
    if (!b) return [];
    const out: MapPoint[] = [];
    for (const f of b.faults) {
      if (f.building.latitude === null || f.building.longitude === null) continue;
      out.push({
        id: `f:${f.id}`,
        kind: f.priority,
        lat: f.building.latitude,
        lng: f.building.longitude,
        title: `${f.number} · ${t(`priority.${f.priority}`)}`,
        lines: [placeLine(f.building, f.elevator), `${t(`stage.${f.stage}`)} · ${f.assignee ? fullName(f.assignee) : t('faults.unassigned')}`],
        href: `/faults/${f.id}`,
        linkLabel: t('faults.open'),
        assignLabel: faultAssignable(f) ? t('assign.toTechnician') : undefined,
      });
    }
    for (const m of b.maintenances ?? []) {
      if (m.building.latitude === null || m.building.longitude === null) continue;
      out.push({
        id: `m:${m.id}`,
        kind: 'MAINTENANCE',
        lat: m.building.latitude,
        lng: m.building.longitude,
        title: `${t('maintenance.marker')} · ${t(`mstate.${m.state}`)}`,
        lines: [placeLine(m.building, m.elevator), m.technician ? fullName(m.technician) : t('maintenance.noTechnician')],
        href: `/maintenance/${m.id}`,
        linkLabel: t('maintenance.open'),
        assignLabel: canPlanMaintenance && maintAssignable(m) ? t('assign.toTechnician') : undefined,
      });
    }
    for (const x of b.technicians) {
      const l = x.lastLocation;
      if (!l || x.onLeave) continue;
      out.push({
        id: `t:${x.id}`,
        kind: 'TECH',
        lat: l.latitude,
        lng: l.longitude,
        title: fullName(x),
        lines: [`${t(`source.${l.source}`)}${l.buildingName ? ` · ${l.buildingName}` : ''}`, d.dateTime(l.at)],
        initials: nameInitials(x.firstName, x.lastName),
      });
    }
    return out;
  }, [b, t, d, canPlanMaintenance]);
  const placed = useMemo(() => new Set(points.map((p) => p.id)), [points]);
  const unplaced = b ? b.faults.length + (b.maintenances?.length ?? 0) - points.filter((p) => !p.id.startsWith('t:')).length : 0;

  const select = (id: string) => {
    setSelected(id);
    if (!placed.has(id) || isDesktop()) return;
    if (isTablet()) setMapOpen(true);
    else setTab('map');
  };

  if (!allowed) return <NoAccess />;

  const counts = b && {
    trapped: b.faults.filter((f) => f.priority === 'TRAPPED').length,
    pool: b.faults.filter((f) => f.stage === 'POOL').length,
  };

  const faultsSection = (
    <section aria-labelledby="dispatch-faults" className="flex flex-col gap-2">
      <h2 id="dispatch-faults" className="flex items-center gap-2 text-sm font-semibold">
        <Siren className="size-4 text-danger" aria-hidden />
        {t('faults.title')} {b && <span className="text-muted tabular-nums">({b.faults.length})</span>}
      </h2>
      {b?.truncated && <Alert tone="warning">{t('faults.truncated')}</Alert>}
      {b && !b.faults.length && <p className="text-sm text-muted">{t('faults.empty')}</p>}
      <ul className="flex flex-col gap-2">
        {b?.faults.map((f) => {
          const id = `f:${f.id}`;
          const trapped = f.priority === 'TRAPPED';
          const job = faultJob(f);
          const movable = faultAssignable(f);
          const o = overlay[`fault:${f.id}`];
          return (
            <li
              key={f.id}
              data-testid="dispatch-fault"
              data-priority={f.priority}
              data-draggable={movable && canDrag ? 'true' : undefined}
              {...dragProps(job, movable)}
              className={cn(
                'rounded-xl border p-3 text-sm',
                trapped ? 'border-danger bg-danger-soft' : 'border-line bg-surface',
                selected === id && 'ring-2 ring-brand',
                movable && canDrag && 'cursor-grab active:cursor-grabbing',
                dragging?.kind === 'fault' && dragging.id === f.id && 'opacity-50',
              )}
              style={{ borderInlineStartWidth: 4, borderInlineStartColor: DISPATCH_COLORS[f.priority] }}
            >
              <button type="button" onClick={() => select(id)} className="flex w-full flex-col gap-1 text-start" aria-pressed={selected === id}>
                <span className="flex flex-wrap items-center gap-1.5">
                  {movable && canDrag && <GripVertical className="-ms-1 size-4 shrink-0 text-muted" aria-hidden />}
                  <Badge tone={priorityTone[f.priority]} className={trapped ? 'font-semibold' : undefined}>
                    {t(`priority.${f.priority}`)}
                  </Badge>
                  <span className="font-semibold tabular-nums">{f.number}</span>
                  <Badge tone={stageTone[f.stage]}>{t(`stage.${f.stage}`)}</Badge>
                </span>
                <span className="font-medium">{placeLine(f.building, f.elevator)}</span>
                <span className="text-muted">
                  {f.customer.name}
                  {f.building.district ? ` · ${f.building.district}` : ''}
                </span>
                <span className="text-muted">
                  {f.assignee ? fullName(f.assignee) : t('faults.unassigned')}
                  {o && <span className="ms-1.5 text-xs font-medium text-brand">{o.saving ? t('assign.saving') : t('assign.pending')}</span>}
                </span>
                {f.building.latitude === null && (
                  <span className="text-xs text-muted">
                    <MapPin className="me-1 inline size-3" aria-hidden />
                    {t('faults.noLocation')}
                  </span>
                )}
              </button>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <FaultTargetBadge f={f} />
                <span className="ms-auto flex items-center gap-3">
                  <Link href={`/faults/${f.id}`} className="tap-44 tap-inline text-sm font-medium text-brand hover:underline">
                    {t('faults.open')}
                  </Link>
                  {movable && (
                    <Button size="sm" variant={f.assignee ? 'secondary' : 'primary'} onClick={() => setPicker(job)} aria-label={`${f.assignee ? t('faults.reassign') : t('faults.assign')}: ${f.number}`}>
                      <UserRoundCog className="size-4" aria-hidden />
                      {f.assignee ? t('faults.reassign') : t('faults.assign')}
                    </Button>
                  )}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );

  const maintenanceSection = b?.maintenances && (
    <section aria-labelledby="dispatch-maint" className="flex flex-col gap-2">
      <h2 id="dispatch-maint" className="flex items-center gap-2 text-sm font-semibold">
        <ClipboardCheck className="size-4" style={{ color: DISPATCH_COLORS.MAINTENANCE }} aria-hidden />
        {t('maintenance.title')} <span className="text-muted tabular-nums">({b.maintenances.length})</span>
      </h2>
      {b.overdueMaintenances ? (
        <Link href="/maintenance?when=OVERDUE" className="tap-inline text-sm font-medium text-danger hover:underline">
          {t('maintenance.overdueLink', { count: b.overdueMaintenances })}
        </Link>
      ) : null}
      {!b.maintenances.length && <p className="text-sm text-muted">{t('maintenance.empty')}</p>}
      <ul className="flex flex-col gap-2">
        {b.maintenances.map((m) => {
          const id = `m:${m.id}`;
          const job = maintJob(m);
          const movable = canPlanMaintenance && maintAssignable(m);
          const o = overlay[`maintenance:${m.id}`];
          return (
            <li
              key={m.id}
              data-testid="dispatch-maintenance"
              data-draggable={movable && canDrag ? 'true' : undefined}
              {...dragProps(job, movable)}
              className={cn(
                'rounded-xl border border-line bg-surface p-3 text-sm',
                selected === id && 'ring-2 ring-brand',
                movable && canDrag && 'cursor-grab active:cursor-grabbing',
                dragging?.kind === 'maintenance' && dragging.id === m.id && 'opacity-50',
              )}
              style={{ borderInlineStartWidth: 4, borderInlineStartColor: DISPATCH_COLORS.MAINTENANCE }}
            >
              <button type="button" onClick={() => select(id)} className="flex w-full flex-col gap-1 text-start" aria-pressed={selected === id}>
                <span className="flex flex-wrap items-center gap-1.5">
                  {movable && canDrag && <GripVertical className="-ms-1 size-4 shrink-0 text-muted" aria-hidden />}
                  <Badge tone={mTone[m.state]}>{t(`mstate.${m.state}`)}</Badge>
                  <span className="font-medium">{placeLine(m.building, m.elevator)}</span>
                </span>
                <span className="text-muted">
                  {m.technician ? fullName(m.technician) : t('maintenance.noTechnician')}
                  {o && <span className="ms-1.5 text-xs font-medium text-brand">{o.saving ? t('assign.saving') : t('assign.pending')}</span>}
                </span>
              </button>
              <div className="mt-1 flex items-center justify-end gap-3">
                <Link href={`/maintenance/${m.id}`} className="tap-44 tap-inline text-sm font-medium text-brand hover:underline">
                  {t('maintenance.open')}
                </Link>
                {movable && (
                  <Button size="sm" variant="secondary" onClick={() => setPicker(job)} aria-label={`${m.technician ? t('faults.reassign') : t('faults.assign')}: ${job.label}`}>
                    <UserRoundCog className="size-4" aria-hidden />
                    {m.technician ? t('faults.reassign') : t('faults.assign')}
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );

  const techSection = (
    <section aria-labelledby="dispatch-tech" className="flex flex-col gap-2">
      <h2 id="dispatch-tech" className="text-sm font-semibold">
        {t('tech.title')} {b && <span className="text-muted tabular-nums">({b.technicians.length})</span>}
      </h2>
      {b && !b.technicians.length && <p className="text-sm text-muted">{t('tech.empty')}</p>}
      <ul className="flex flex-col gap-2">
        {b?.technicians.map((x) => {
          const id = `t:${x.id}`;
          const l = x.lastLocation;
          return (
            <li
              key={x.id}
              data-testid="dispatch-tech"
              data-drop-over={over === x.id ? 'true' : undefined}
              onDragOver={
                dragging
                  ? (e) => {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (over !== x.id) setOver(x.id);
                    }
                  : undefined
              }
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((v) => (v === x.id ? null : v));
              }}
              onDrop={(e) => {
                e.preventDefault();
                const job = dragging;
                setDragging(null);
                setOver(null);
                if (job) give(job, x.id);
              }}
              className={cn(
                'rounded-xl border border-line bg-surface p-3 text-sm transition-colors',
                x.onLeave && 'opacity-70',
                selected === id && 'ring-2 ring-brand',
                dragging && 'outline-2 outline-offset-2 outline-brand/40 outline-dashed',
                over === x.id && 'bg-brand-soft outline-brand outline-solid',
              )}
            >
              <div className="flex items-start gap-3">
                <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white" style={{ backgroundColor: DISPATCH_COLORS.TECH }}>
                  {nameInitials(x.firstName, x.lastName)}
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold">{fullName(x)}</span>
                    {x.onCall && <Badge tone="brand">{t('tech.onCall')}</Badge>}
                    {x.onLeave && <Badge tone="warning">{t('tech.onLeave')}</Badge>}
                    {x.onSite && <Badge tone="success">{t('tech.onSite')}</Badge>}
                    {/* 24.12.2026 denetim (ekran-masaustu-saha-14): "Sahada" yazarken "Günü başlatmadı" yazmaz (çelişkili görünüyordu). */}
                    {!x.onLeave && x.attendance && !(x.onSite && !x.attendance.checkedIn) && (
                      <Badge tone={x.attendance.checkedIn ? 'success' : 'neutral'}>
                        {x.attendance.checkedIn ? t('tech.checkedIn') : x.attendance.endedAt ? t('tech.dayEnded') : t('tech.notStarted')}
                      </Badge>
                    )}
                  </span>
                  <span className="text-muted">{t('tech.counts', { faults: x.openFaults, maintenances: x.maintenances, done: x.maintenancesDone })}</span>
                  {(x.faultIds.length > 0 || x.maintenanceIds.length > 0) && (
                    <span className="flex flex-wrap gap-1.5" aria-label={t('tech.jobs')}>
                      {x.faultIds.map((fid) => {
                        const f = faultsById.get(fid);
                        if (!f) return null;
                        return (
                          <button key={fid} type="button" onClick={() => select(`f:${fid}`)} className="inline-flex items-center gap-1.5 rounded-md bg-canvas px-2 py-1 text-xs hover:bg-line">
                            <Dot color={DISPATCH_COLORS[f.priority]} />
                            {f.number} · {f.building.name}
                          </button>
                        );
                      })}
                      {x.maintenanceIds.map((mid) => {
                        const m = maintById.get(mid);
                        if (!m) return null;
                        return (
                          <button key={mid} type="button" onClick={() => select(`m:${mid}`)} className="inline-flex items-center gap-1.5 rounded-md bg-canvas px-2 py-1 text-xs hover:bg-line">
                            <Dot color={DISPATCH_COLORS.MAINTENANCE} />
                            {m.building.name}
                          </button>
                        );
                      })}
                    </span>
                  )}
                  <span className="text-xs text-muted">
                    {l
                      ? l.buildingName
                        ? t('tech.lastLocationBuilding', { source: t(`source.${l.source}`), building: l.buildingName, time: d.dateTime(l.at) })
                        : t('tech.lastLocation', { source: t(`source.${l.source}`), time: d.dateTime(l.at) })
                      : t('tech.noLocation')}
                  </span>
                  <span className="flex flex-wrap gap-3">
                    {l && !x.onLeave && (
                      <button type="button" onClick={() => select(id)} className="tap-inline text-xs font-medium text-brand hover:underline">
                        {t('tech.showOnMap')}
                      </button>
                    )}
                    {x.phone && (
                      <a href={`tel:${x.phone}`} className="tap-inline inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline">
                        <Phone className="size-3.5" aria-hidden />
                        {t('tech.call')}
                      </a>
                    )}
                  </span>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );

  const mapOn = hasMapsKey();
  const legend = (
    <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted" aria-label={t('map.legend')}>
      {(['TRAPPED', 'URGENT', 'NORMAL', 'MAINTENANCE', 'TECH'] as const).map((k) => (
        <li key={k} className="inline-flex items-center gap-1.5">
          <Dot color={DISPATCH_COLORS[k]} />
          {t(`map.legendItem.${k}`)}
        </li>
      ))}
    </ul>
  );

  const loading = q.isPending && <Skeleton className="h-72" />;
  const selectedJob = (() => {
    if (!b || !selected) return null;
    if (selected.startsWith('f:')) {
      const f = b.faults.find((x) => x.id === selected.slice(2));
      return f ? { title: `${f.number} · ${placeLine(f.building, f.elevator)}`, owner: f.assignee ? fullName(f.assignee) : t('faults.unassigned'), job: jobOfPoint(selected) } : null;
    }
    if (selected.startsWith('m:')) {
      const m = b.maintenances?.find((x) => x.id === selected.slice(2));
      return m ? { title: `${t('maintenance.marker')} · ${placeLine(m.building, m.elevator)}`, owner: m.technician ? fullName(m.technician) : t('maintenance.noTechnician'), job: jobOfPoint(selected) } : null;
    }
    return null;
  })();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        icon={<MapPinned />}
        title={t('title')}
        description={touchOnly ? t('descriptionTouch') : t('description')}
        stats={
          counts
            ? [
                { key: 'trapped', label: t('band.trapped'), value: counts.trapped, tone: 'danger', alert: counts.trapped > 0 },
                { key: 'pool', label: t('band.pool'), value: counts.pool, tone: 'warning' },
                { key: 'open', label: t('band.open'), value: b!.faults.length, tone: 'neutral' },
                // Günün bakımı = bugüne planlı bekleyenler + bugün yapılanlar; ikisi ayrı yazılır (Bakım listesindeki "Bugün" ile aynı sayı).
                ...(b!.maintenances
                  ? [
                      { key: 'maint', label: t('band.maintenancePending'), value: b!.maintenances.filter((m) => m.state !== 'DONE').length, tone: 'brand' as const },
                      { key: 'maintDone', label: t('band.maintenanceDone'), value: b!.maintenances.filter((m) => m.state === 'DONE').length, tone: 'success' as const },
                    ]
                  : []),
                ...(b!.overdueMaintenances ? [{ key: 'overdue', label: t('band.overdue'), value: b!.overdueMaintenances, tone: 'danger' as const, href: '/maintenance?when=OVERDUE' }] : []),
              ]
            : undefined
        }
        statsPending={q.isPending}
      />

      <div className="flex flex-wrap items-center gap-3">
        <div role="group" aria-label={t('day.label')} className="inline-flex rounded-lg border border-line bg-surface p-0.5">
          {DAYS.map((x) => (
            <button
              key={x}
              type="button"
              aria-pressed={day === x}
              onClick={() => {
                setDay(x);
                setSelected(null);
              }}
              className={cn('h-9 rounded-md px-3 text-sm font-medium', day === x ? 'bg-brand text-on-brand' : 'text-muted hover:text-ink')}
            >
              {t(`day.${x}`)}
            </button>
          ))}
        </div>
        <span className="text-sm text-muted">{d.longDate(`${date}T12:00:00+03:00`)}</span>
        {/* Yükleme sürerken de yer tutar: veri gelince satır (telefonda ikiye) bölünüp alttakileri itmesin (hiz-erisilebilirlik-07). */}
        {b ? <span className="text-xs text-muted">{t('updated', { time: d.time(b.generatedAt) })}</span> : q.isPending && <span aria-hidden className="invisible text-xs">{t('updated', { time: '00:00' })}</span>}
        {mapOn && (
          <Button variant="secondary" aria-expanded={mapOpen} aria-controls="dispatch-map" onClick={() => setMapOpen((o) => !o)} className="ms-auto h-11 max-md:hidden xl:hidden">
            <MapPinned className="size-4" aria-hidden />
            {mapOpen ? t('map.hide') : t('map.show')}
          </Button>
        )}
      </div>
      {canDrag && (b ? b.faults.some(faultAssignable) || (canPlanMaintenance && b.maintenances?.some(maintAssignable)) : q.isPending) && <p className="text-sm text-muted max-md:hidden">{t('assign.hint')}</p>}
      {/* Başlıktaki açıklama sayaçlar varken gizlidir: dokunmatikte ne yapılacağı burada yazar (ekran-tablet-08). */}
      {touchOnly && <p className="text-sm text-muted max-md:hidden">{t('descriptionTouch')}</p>}
      {day !== 'today' && <Alert tone="brand">{day === 'yesterday' ? t('pastDay') : t('futureDay')}</Alert>}
      {q.isError && <LoadError error={q.error} onRetry={() => void q.refetch()} />}

      <div role="tablist" aria-label={t('tabs.label')} className="grid grid-cols-3 rounded-lg border border-line bg-surface p-0.5 md:hidden">
        {TABS.map((x) => (
          <button key={x} type="button" role="tab" aria-selected={tab === x} onClick={() => setTab(x)} className={cn('h-10 rounded-md text-sm font-medium', tab === x ? 'bg-brand text-on-brand' : 'text-muted')}>
            {t(`tabs.${x}`)}
          </button>
        ))}
      </div>

      {/* Harita anahtarı yokken boş harita sütunu gösterilmez; tablette (768-1279) harita düğmeyle açılır. */}
      <div className={cn('grid gap-4 md:grid-cols-2 md:items-start', mapOn && 'xl:grid-cols-[minmax(0,22rem)_minmax(0,1fr)_minmax(0,1.25fr)]')}>
        <Card data-testid="dispatch-list" className={cn('flex min-w-0 flex-col gap-5 p-3 md:max-h-[calc(100dvh-12rem)] md:overflow-y-auto', tab !== 'list' && 'max-md:hidden')}>
          {loading || (
            <>
              {faultsSection}
              {maintenanceSection}
            </>
          )}
        </Card>
        <Card data-testid="dispatch-techs" className={cn('flex min-w-0 flex-col gap-3 p-3 md:max-h-[calc(100dvh-12rem)] md:overflow-y-auto', tab !== 'technicians' && 'max-md:hidden')}>
          {loading || techSection}
          {/* Yüklenirken gösterilmez: liste gelince aşağı itilip sayfayı zıplatmasın (hiz-erisilebilirlik-07). */}
          {!q.isPending && <p className="text-xs text-muted">{t('privacy')}</p>}
        </Card>
        <Card id="dispatch-map" className={cn('flex min-w-0 flex-col gap-2 p-3 md:max-xl:order-first md:max-xl:col-span-2 xl:sticky xl:top-4', tab !== 'map' && 'max-md:hidden', !mapOpen && 'md:max-xl:hidden', !mapOn && 'md:hidden')}>
          <h2 className="sr-only">{t('tabs.map')}</h2>
          <DispatchMap
            points={points}
            selectedId={selected}
            onSelect={setSelected}
            onAssign={(pid) => {
              const job = jobOfPoint(pid);
              if (job) setPicker(job);
            }}
            locale={locale}
            visible={tab === 'map' || mapOpen}
            noKeyText={t('map.noKey')}
            failedText={t('map.failed')}
          />
          {selectedJob && (
            <div data-testid="dispatch-selected" className="flex flex-wrap items-center gap-2 rounded-lg bg-canvas p-2 text-sm">
              <span className="min-w-0 flex-1">
                <span className="font-medium">{selectedJob.title}</span>
                <span className="block text-xs text-muted">{selectedJob.owner}</span>
              </span>
              {selectedJob.job && (
                <Button size="sm" onClick={() => setPicker(selectedJob.job)}>
                  <UserRoundCog className="size-4" aria-hidden />
                  {t('assign.toTechnician')}
                </Button>
              )}
            </div>
          )}
          {legend}
          {unplaced > 0 && <p className="text-xs text-muted">{t('map.unplaced', { count: unplaced })}</p>}
        </Card>
      </div>
      {!mapOn && <p data-testid="dispatch-no-map-note" className="text-xs text-muted max-lg:hidden">{t('map.noKey')}</p>}
      {b && !b.faults.length && !b.maintenances?.length && !b.technicians.length && <EmptyState icon={<MapPinned />} title={t('emptyTitle')} />}
      {picker && (
        <AssignPicker
          open
          onOpenChange={(o) => !o && setPicker(null)}
          current={(() => {
            const cur = picker.kind === 'fault' ? b?.faults.find((x) => x.id === picker.id)?.assignee : b?.maintenances?.find((x) => x.id === picker.id)?.technician;
            return cur ? { id: cur.id } : null;
          })()}
          onPick={(uid) => {
            give(picker, uid);
            setPicker(null);
          }}
        />
      )}
    </div>
  );
}
