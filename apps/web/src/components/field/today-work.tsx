'use client';
import { useQuery } from '@tanstack/react-query';
import { CalendarCheck, ChevronRight, CircleCheckBig, Navigation, Phone, Play, QrCode, Siren, TriangleAlert, Wrench } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { FaultFlags, FaultStatusBadge } from '@/components/faults/badges';
import { MaintenanceStatusBadge, PlannedChip } from '@/components/maintenance/status';
import { directionsUrl } from '@/components/registry/location-picker';
import { LoadError } from '@/components/ui/load-error';
import { Card, CardHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import type { FaultRow } from '@/lib/faults';
import { elevatorLabel, type MaintenanceRow } from '@/lib/maintenance';
import { useCan } from '@/lib/session';

type FaultsMine = { pool: FaultRow[]; mine: FaultRow[]; done: FaultRow[]; active: FaultRow | null };
type MaintenanceMine = { period: string; items: MaintenanceRow[]; active: MaintenanceRow | null };

/** Satır sonundaki kare simge düğmesi: eldivenle basılabilsin diye 44 px. */
function IconLink({ href, label, children, external }: { href: string; label: string; children: ReactNode; external?: boolean }) {
  return (
    <a
      href={href}
      aria-label={label}
      title={label}
      {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}
      className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-brand transition-colors hover:bg-canvas active:scale-95 [&>svg]:size-[18px]"
    >
      {children}
    </a>
  );
}

/** Arıza satırındaki yazılı düğme: üç simge yan yana başlığı sıkıştırıyordu, telefonda metnin altına iner. */
function PillLink({ href, children, external, strong }: { href: string; children: ReactNode; external?: boolean; strong?: boolean }) {
  return (
    <a
      href={href}
      {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}
      className={cn(
        'inline-flex h-10 items-center gap-1.5 rounded-lg px-3 text-[0.8125rem] font-semibold transition-colors active:scale-95 [&>svg]:size-4',
        strong ? 'bg-brand text-on-brand hover:bg-brand-strong' : 'border border-line bg-surface text-brand hover:bg-canvas',
      )}
    >
      {children}
    </a>
  );
}

function place(b: { region: string | null; address: string | null; customer: { name: string } }) {
  return [b.region, b.address].filter(Boolean).join(' · ') || b.customer.name;
}

/**
 * Teknisyenin ana sayfasındaki "Bugünkü işlerim" (31. tur, kullanıcı denemesi): sabah ilk soru "bugün nereye gidiyorum?".
 * Havuzda mahsur kalma varsa en üstte kırmızı uyarı; sonra üzerimdeki arızalar (mahsur önce), sonra bu ayın kalan bakımları.
 * Her satırda tek dokunuşla arama ve yol tarifi.
 */
export function TodayWork() {
  const t = useTranslations('dashboard.today');
  const can = useCan();
  const seeFaults = can('fault.claim');
  const seeMaintenance = can('maintenance.perform');
  const faults = useQuery({ queryKey: ['faults', 'mine'], queryFn: () => api<FaultsMine>('/faults/mine'), enabled: seeFaults, refetchInterval: 60_000 });
  const maint = useQuery({ queryKey: ['maintenance', 'mine', '', ''], queryFn: () => api<MaintenanceMine>('/maintenance/mine?'), enabled: seeMaintenance });
  if (!seeFaults && !seeMaintenance) return null;

  const loading = (seeFaults && faults.isLoading) || (seeMaintenance && maint.isLoading);
  // Liste hiç alınamadıysa "bugün iş yok" yazılmaz (denetim 24.12, web-kod-03): hata ve "Tekrar dene" gösterilir.
  const failedQuery = seeFaults && faults.isError && !faults.data ? faults : seeMaintenance && maint.isError && !maint.data ? maint : null;
  const retryFailed = () => {
    if (faults.isError) void faults.refetch();
    if (maint.isError) void maint.refetch();
  };
  const rank = (f: FaultRow) => (f.trapped ? 2 : f.urgent ? 1 : 0);
  const myFaults = [...(faults.data?.mine ?? [])].sort((a, b) => rank(b) - rank(a));
  const trappedPool = (faults.data?.pool ?? []).filter((f) => f.trapped).length;
  const todo = (maint.data?.items ?? []).filter((m) => m.status !== 'COMPLETED');
  const done = (maint.data?.items ?? []).length - todo.length;
  const activeFault = faults.data?.active;
  const activeMaint = maint.data?.active;
  const shownMaint = todo.filter((m) => m.id !== activeMaint?.id).slice(0, 4);
  const nothing = !myFaults.length && !todo.length && !trappedPool;

  const summary = [
    seeFaults && faults.data && t('summaryFaults', { count: myFaults.length }),
    seeMaintenance && maint.data && t('summaryMaintenance', { count: todo.length, done, total: maint.data.items.length }),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Card className="mb-6 overflow-hidden" data-testid="today-work">
      <CardHeader icon={<CalendarCheck />} title={t('title')} description={loading ? undefined : summary || undefined} />

      {loading ? (
        <div className="flex flex-col gap-2 p-4">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      ) : failedQuery ? (
        <LoadError error={failedQuery.error} retrying={faults.isFetching || maint.isFetching} onRetry={retryFailed} />
      ) : (
        <div className="flex flex-col">
          {trappedPool > 0 && (
            <Link
              href="/field/faults?tab=pool"
              className="flex items-center gap-3 bg-danger px-4 py-3.5 font-semibold text-white transition-opacity hover:opacity-95 sm:px-5"
            >
              <Siren className="size-5 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1">{t('trappedPool', { count: trappedPool })}</span>
              <ChevronRight className="size-5 shrink-0 rtl:rotate-180" aria-hidden />
            </Link>
          )}

          {(activeFault || activeMaint) && (
            <Link
              href={activeFault ? `/field/faults/${activeFault.id}` : `/field/${activeMaint!.id}`}
              className="flex items-center gap-3 border-b border-line bg-brand-soft px-4 py-3 sm:px-5"
            >
              <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand text-on-brand">
                <Play className="size-4.5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[0.8125rem] font-medium text-brand-strong">{activeFault ? t('activeFault') : t('activeMaintenance')}</span>
                <span className="block truncate font-semibold">{elevatorLabel((activeFault ?? activeMaint)!.elevator)}</span>
              </span>
              <span className="text-sm font-semibold text-brand">{t('continue')}</span>
            </Link>
          )}

          {nothing && (
            <div className="flex items-center gap-3 px-5 py-6">
              <span aria-hidden className="flex size-10 items-center justify-center rounded-xl bg-success-soft text-success ring-1 ring-success/15 ring-inset">
                <CircleCheckBig className="size-5" />
              </span>
              <p className="text-sm text-muted">{t('empty')}</p>
            </div>
          )}

          {seeFaults && myFaults.length > 0 && (
            <section aria-labelledby="today-faults">
              <h3 id="today-faults" className="flex items-center justify-between px-4 pt-4 pb-1 text-[0.8125rem] font-semibold text-muted sm:px-5">
                {t('faults')}
                <Link href="/field/faults" className="font-medium text-brand hover:underline">
                  {t('all')}
                </Link>
              </h3>
              <ul className="divide-y divide-line">
                {myFaults.slice(0, 5).map((f) => {
                  const b = f.elevator.building;
                  return (
                    <li key={f.id} className={cn('flex gap-3 px-4 py-3 sm:px-5', f.trapped && 'bg-danger-soft')}>
                      <span
                        aria-hidden
                        className={cn(
                          'flex size-10 shrink-0 items-center justify-center rounded-xl [&>svg]:size-[18px]',
                          f.trapped ? 'bg-danger text-white' : 'bg-warning-soft text-warning',
                        )}
                      >
                        {f.trapped ? <Siren /> : <TriangleAlert />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <Link href={`/field/faults/${f.id}`} className="block">
                          <span className="block truncate font-medium">{elevatorLabel(f.elevator)}</span>
                          <span className="line-clamp-2 text-[0.8125rem] text-muted">{f.description || place(b)}</span>
                          <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <FaultStatusBadge status={f.status} />
                            <FaultFlags f={f} />
                          </span>
                        </Link>
                        <span className="mt-2.5 flex flex-wrap gap-2">
                          {f.status === 'ASSIGNED' && !f.arrivedAt && (
                            <PillLink href={`/field/scan?mode=fault&fault=${f.id}`} strong>
                              <QrCode aria-hidden />
                              {t('arrive')}
                            </PillLink>
                          )}
                          {f.reporterPhone && (
                            <PillLink href={`tel:${f.reporterPhone.replace(/[^\d+]/g, '')}`}>
                              <Phone aria-hidden />
                              {t('callShort', { name: f.reporterName })}
                            </PillLink>
                          )}
                          {b.latitude !== null && b.longitude !== null && (
                            <PillLink href={directionsUrl(b.latitude, b.longitude)} external>
                              <Navigation aria-hidden />
                              {t('directions')}
                            </PillLink>
                          )}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {seeMaintenance && shownMaint.length > 0 && (
            <section aria-labelledby="today-maintenance" className={cn(myFaults.length > 0 && 'border-t border-line')}>
              <h3 id="today-maintenance" className="flex items-center justify-between px-4 pt-4 pb-1 text-[0.8125rem] font-semibold text-muted sm:px-5">
                {t('maintenance')}
                <Link href="/field" className="font-medium text-brand hover:underline">
                  {todo.length > shownMaint.length ? t('allCount', { count: todo.length }) : t('all')}
                </Link>
              </h3>
              <ul className="divide-y divide-line">
                {shownMaint.map((m) => {
                  const b = m.elevator.building;
                  return (
                    <li key={m.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                      <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-success-soft text-success [&>svg]:size-[18px]">
                        <Wrench />
                      </span>
                      <Link href={m.status === 'PLANNED' ? `/elevators/${m.elevator.id}` : `/field/${m.id}`} className="min-w-0 flex-1">
                        <span className="line-clamp-2 font-medium">{elevatorLabel(m.elevator)}</span>
                        <span className="block truncate text-[0.8125rem] text-muted">{place(b)}</span>
                        {(m.status !== 'PLANNED' || m.plannedDate) && (
                          <span className="mt-1 flex flex-wrap gap-1.5">
                            {m.status !== 'PLANNED' && <MaintenanceStatusBadge status={m.status} />}
                            <PlannedChip m={m} />
                          </span>
                        )}
                      </Link>
                      {b.managerPhone && (
                        <IconLink href={`tel:${b.managerPhone.replace(/[^\d+]/g, '')}`} label={t('call', { name: b.managerName ?? '' })}>
                          <Phone />
                        </IconLink>
                      )}
                      {b.latitude !== null && b.longitude !== null && (
                        <IconLink href={directionsUrl(b.latitude, b.longitude)} label={t('directions')} external>
                          <Navigation />
                        </IconLink>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {seeMaintenance && (
            <div className="border-t border-line p-3 sm:px-5">
              <Link
                href="/field/scan"
                className="flex h-12 items-center justify-center gap-2 rounded-xl bg-brand text-base font-semibold text-on-brand shadow-sm transition-colors hover:bg-brand-strong"
              >
                <QrCode className="size-5" aria-hidden />
                {t('scan')}
              </Link>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
