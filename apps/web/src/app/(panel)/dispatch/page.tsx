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
import { ClipboardCheck, MapPin, MapPinned, Phone, Siren } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { DISPATCH_COLORS, DispatchMap, type MapPoint } from '@/components/dispatch/dispatch-map';
import { FaultTargetBadge } from '@/components/faults/target-badge';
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
const isDesktop = () => typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches;

function Dot({ color }: { color: string }) {
  return <span aria-hidden className="inline-block size-3 shrink-0 rounded-full ring-2 ring-white" style={{ backgroundColor: color }} />;
}

/**
 * Ar-Ge tur 10: ofisin dağıtım panosu (salt okunur). Solda açık arızalar (mahsur en üstte, kırmızı) ve günün bakımları,
 * ortada teknisyen satırları, sağda harita. Telefonda üç sekme. Atama arızanın kendi sayfasındaki akışla yapılır.
 * Dakikada bir yenilenir; hedef süre rozeti sunucu saatine göre akar.
 */
export default function DispatchPage() {
  const t = useTranslations('dispatch');
  const locale = useLocale();
  const can = useCan();
  const d = useDate();
  const allowed = can('fault.assign');
  const [day, setDay] = useState<Day>('today');
  const [tab, setTab] = useState<Tab>('list');
  const [selected, setSelected] = useState<string | null>(null);
  const today = istanbulDate(new Date(serverNow()));
  const date = day === 'today' ? today : addDays(today, day === 'yesterday' ? -1 : 1);
  const q = useQuery({
    queryKey: ['dispatch', 'board', date],
    queryFn: () => api<Board>(`/dispatch/board?date=${date}`),
    enabled: allowed,
    refetchInterval: 60_000,
  });
  const b = q.data;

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
  }, [b, t, d]);
  const placed = useMemo(() => new Set(points.map((p) => p.id)), [points]);
  const unplaced = b ? b.faults.length + (b.maintenances?.length ?? 0) - points.filter((p) => !p.id.startsWith('t:')).length : 0;

  const select = (id: string) => {
    setSelected(id);
    if (placed.has(id) && !isDesktop()) setTab('map');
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
          return (
            <li
              key={f.id}
              data-testid="dispatch-fault"
              data-priority={f.priority}
              className={cn(
                'rounded-xl border p-3 text-sm',
                trapped ? 'border-danger bg-danger-soft' : 'border-line bg-surface',
                selected === id && 'ring-2 ring-brand',
              )}
              style={{ borderInlineStartWidth: 4, borderInlineStartColor: DISPATCH_COLORS[f.priority] }}
            >
              <button type="button" onClick={() => select(id)} className="flex w-full flex-col gap-1 text-start" aria-pressed={selected === id}>
                <span className="flex flex-wrap items-center gap-1.5">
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
                <span className="text-muted">{f.assignee ? fullName(f.assignee) : t('faults.unassigned')}</span>
                {f.building.latitude === null && (
                  <span className="text-xs text-muted">
                    <MapPin className="me-1 inline size-3" aria-hidden />
                    {t('faults.noLocation')}
                  </span>
                )}
              </button>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <FaultTargetBadge f={f} />
                <Link href={`/faults/${f.id}`} className="ms-auto text-sm font-medium text-brand hover:underline">
                  {f.stage === 'POOL' ? t('faults.assign') : f.stage === 'ASSIGNED' ? t('faults.reassign') : t('faults.open')}
                </Link>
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
        <Link href="/maintenance?when=OVERDUE" className="text-sm font-medium text-danger hover:underline">
          {t('maintenance.overdueLink', { count: b.overdueMaintenances })}
        </Link>
      ) : null}
      {!b.maintenances.length && <p className="text-sm text-muted">{t('maintenance.empty')}</p>}
      <ul className="flex flex-col gap-2">
        {b.maintenances.map((m) => {
          const id = `m:${m.id}`;
          return (
            <li
              key={m.id}
              data-testid="dispatch-maintenance"
              className={cn('rounded-xl border border-line bg-surface p-3 text-sm', selected === id && 'ring-2 ring-brand')}
              style={{ borderInlineStartWidth: 4, borderInlineStartColor: DISPATCH_COLORS.MAINTENANCE }}
            >
              <button type="button" onClick={() => select(id)} className="flex w-full flex-col gap-1 text-start" aria-pressed={selected === id}>
                <span className="flex flex-wrap items-center gap-1.5">
                  <Badge tone={mTone[m.state]}>{t(`mstate.${m.state}`)}</Badge>
                  <span className="font-medium">{placeLine(m.building, m.elevator)}</span>
                </span>
                <span className="text-muted">{m.technician ? fullName(m.technician) : t('maintenance.noTechnician')}</span>
              </button>
              <div className="mt-1 flex justify-end">
                <Link href={`/maintenance/${m.id}`} className="text-sm font-medium text-brand hover:underline">
                  {t('maintenance.open')}
                </Link>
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
            <li key={x.id} data-testid="dispatch-tech" className={cn('rounded-xl border border-line bg-surface p-3 text-sm', x.onLeave && 'opacity-70', selected === id && 'ring-2 ring-brand')}>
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
                    {!x.onLeave && x.attendance && (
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
                      <button type="button" onClick={() => select(id)} className="text-xs font-medium text-brand hover:underline">
                        {t('tech.showOnMap')}
                      </button>
                    )}
                    {x.phone && (
                      <a href={`tel:${x.phone}`} className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline">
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

  const loading = q.isPending && <Skeleton className="h-40" />;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        icon={<MapPinned />}
        title={t('title')}
        description={t('description')}
        stats={
          counts
            ? [
                { key: 'trapped', label: t('band.trapped'), value: counts.trapped, tone: 'danger', alert: counts.trapped > 0 },
                { key: 'pool', label: t('band.pool'), value: counts.pool, tone: 'warning' },
                { key: 'open', label: t('band.open'), value: b!.faults.length, tone: 'neutral' },
                ...(b!.maintenances ? [{ key: 'maint', label: t('band.maintenance'), value: b!.maintenances.length, tone: 'brand' as const }] : []),
                ...(b!.overdueMaintenances ? [{ key: 'overdue', label: t('band.overdue'), value: b!.overdueMaintenances, tone: 'danger' as const, href: '/maintenance?when=OVERDUE' }] : []),
              ]
            : undefined
        }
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
        {b && <span className="text-xs text-muted">{t('updated', { time: d.time(b.generatedAt) })}</span>}
      </div>
      {day !== 'today' && <Alert tone="brand">{day === 'yesterday' ? t('pastDay') : t('futureDay')}</Alert>}
      {q.isError && <LoadError error={q.error} onRetry={() => void q.refetch()} />}

      <div role="tablist" aria-label={t('tabs.label')} className="grid grid-cols-3 rounded-lg border border-line bg-surface p-0.5 lg:hidden">
        {TABS.map((x) => (
          <button key={x} type="button" role="tab" aria-selected={tab === x} onClick={() => setTab(x)} className={cn('h-10 rounded-md text-sm font-medium', tab === x ? 'bg-brand text-on-brand' : 'text-muted')}>
            {t(`tabs.${x}`)}
          </button>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)_minmax(0,1.25fr)] lg:items-start">
        <Card className={cn('flex flex-col gap-5 p-3 lg:max-h-[calc(100dvh-12rem)] lg:overflow-y-auto', tab !== 'list' && 'max-lg:hidden')}>
          {loading}
          {faultsSection}
          {maintenanceSection}
        </Card>
        <Card className={cn('flex flex-col gap-3 p-3 lg:max-h-[calc(100dvh-12rem)] lg:overflow-y-auto', tab !== 'technicians' && 'max-lg:hidden')}>
          {loading}
          {techSection}
          <p className="text-xs text-muted">{t('privacy')}</p>
        </Card>
        <Card className={cn('flex flex-col gap-2 p-3 lg:sticky lg:top-4', tab !== 'map' && 'max-lg:hidden')}>
          <h2 className="sr-only">{t('tabs.map')}</h2>
          <DispatchMap points={points} selectedId={selected} onSelect={setSelected} locale={locale} visible={tab === 'map'} noKeyText={t('map.noKey')} failedText={t('map.failed')} />
          {legend}
          {unplaced > 0 && <p className="text-xs text-muted">{t('map.unplaced', { count: unplaced })}</p>}
        </Card>
      </div>
      {b && !b.faults.length && !b.maintenances?.length && !b.technicians.length && <EmptyState icon={<MapPinned />} title={t('emptyTitle')} />}
    </div>
  );
}
