'use client';
import { LABEL_COLORS, type LabelColor } from '@artlift/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { CalendarClock, ChevronRight, ClipboardPen, Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useDeferredValue, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { FilterBar, type FilterChip } from '@/components/ui/mobile-filters';
import { Badge, EmptyState, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { fullName } from '@/lib/format';
import type { Appointment, InspectionPage } from '@/lib/inspections';
import { useDay } from '@/lib/quotes';
import { AppointmentActions } from './appointment-dialogs';
import { AppointmentStatusBadge, ColorName, FixStateBadge, InspectionStatusBadge, KindBadge } from './badges';
import { ExportButton } from '@/components/reports/parts';
import { useSearchInUrl } from '@/lib/url-filters';

export function SearchBox({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <div className="relative sm:ms-auto sm:w-80">
      <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
      <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={label} aria-label={label} className="ps-9" type="search" />
    </div>
  );
}

export const elevatorText = (r: { elevator: { name: string; code: string }; building: { name: string } }) =>
  `${r.building.name} – ${r.elevator.name} (${r.elevator.code})`;

/** Denetim kayıtları listesi (onay bekleyenler de aynı liste, durum süzgeciyle). */
export function RecordsList({ pendingOnly, elevatorId, limit = 50, compact }: { pendingOnly?: boolean; elevatorId?: string; limit?: number; compact?: boolean }) {
  const t = useTranslations('inspections');
  const tc = useTranslations('common');
  const day = useDay();
  const [color, setColor] = useState<LabelColor | ''>('');
  const [extra, setExtra] = useState<'' | 'openDefects' | 'soon' | 'overdue'>('');
  // Arama kutusu yalnız tam listede var; kısa listeler (asansör kartı, saha sayfası) adresi okumaz.
  const [q, setQ] = useSearchInUrl(compact ? null : 'q');
  const query = useDeferredValue(q.trim());
  const list = useInfiniteQuery({
    queryKey: ['inspections', 'records', pendingOnly, elevatorId, color, extra, query, limit],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: String(limit) });
      if (pendingOnly) p.set('status', 'PENDING_APPROVAL');
      if (elevatorId) p.set('elevatorId', elevatorId);
      if (color) p.set('color', color);
      if (extra === 'openDefects') p.set('openDefects', 'true');
      if (extra === 'soon' || extra === 'overdue') p.set('fixDeadline', extra);
      if (query) p.set('q', query);
      if (pageParam) p.set('cursor', pageParam);
      return api<InspectionPage>(`/inspections?${p}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <>
      {!compact && (
        <FilterBar
          desktop={
            <div className="flex flex-col gap-2 border-b border-line p-3 sm:flex-row sm:flex-wrap sm:items-center">
              <Select aria-label={t('filter.color')} value={color} onChange={(e) => setColor(e.target.value as LabelColor | '')} className="sm:w-auto sm:min-w-36">
                <option value="">{t('filter.allColors')}</option>
                {LABEL_COLORS.map((c) => (
                  <option key={c} value={c}>
                    {t(`labelColor.${c}`)}
                  </option>
                ))}
              </Select>
              {!pendingOnly && (
                <Select aria-label={t('filter.show')} value={extra} onChange={(e) => setExtra(e.target.value as typeof extra)} className="sm:w-auto sm:min-w-44">
                  <option value="">{t('filter.allRecords')}</option>
                  <option value="openDefects">{t('filter.openDefects')}</option>
                  <option value="soon">{t('filter.fixSoon')}</option>
                  <option value="overdue">{t('filter.fixOverdue')}</option>
                </Select>
              )}
              <SearchBox value={q} onChange={setQ} label={t('filter.searchRecords')} />
              {!elevatorId && (
                <ExportButton
                  reportKey="inspections"
                  query={() => {
                    const p = new URLSearchParams();
                    if (pendingOnly) p.set('status', 'PENDING_APPROVAL');
                    if (color) p.set('color', color);
                    if (extra === 'openDefects') p.set('openDefects', 'true');
                    if (extra === 'soon' || extra === 'overdue') p.set('fixDeadline', extra);
                    if (query) p.set('q', query);
                    return p;
                  }}
                />
              )}
            </div>
          }
          search={{ value: q, onChange: setQ, placeholder: t('filter.searchRecords') }}
          chips={[
            ...(color ? [{ key: 'color', label: `${t('filter.color')}: ${t(`labelColor.${color}`)}`, onRemove: () => setColor('') }] : []),
            ...(extra
              ? [{ key: 'extra', label: t(`filter.${({ openDefects: 'openDefects', soon: 'fixSoon', overdue: 'fixOverdue' } as const)[extra]}`), onRemove: () => setExtra('') }]
              : []),
          ] satisfies FilterChip[]}
          onClear={() => {
            setColor('');
            setExtra('');
          }}
        >
          <Field label={t('filter.color')}>
            {(id) => (
              <Select id={id} value={color} onChange={(e) => setColor(e.target.value as LabelColor | '')} className="h-11">
                <option value="">{t('filter.allColors')}</option>
                {LABEL_COLORS.map((c) => (
                  <option key={c} value={c}>
                    {t(`labelColor.${c}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {!pendingOnly && (
            <Field label={t('filter.show')}>
              {(id) => (
                <Select id={id} value={extra} onChange={(e) => setExtra(e.target.value as typeof extra)} className="h-11">
                  <option value="">{t('filter.allRecords')}</option>
                  <option value="openDefects">{t('filter.openDefects')}</option>
                  <option value="soon">{t('filter.fixSoon')}</option>
                  <option value="overdue">{t('filter.fixOverdue')}</option>
                </Select>
              )}
            </Field>
          )}
          {!elevatorId && (
            <ExportButton
              reportKey="inspections"
              query={() => {
                const p = new URLSearchParams();
                if (pendingOnly) p.set('status', 'PENDING_APPROVAL');
                if (color) p.set('color', color);
                if (extra === 'openDefects') p.set('openDefects', 'true');
                if (extra === 'soon' || extra === 'overdue') p.set('fixDeadline', extra);
                if (query) p.set('q', query);
                return p;
              }}
            />
          )}
        </FilterBar>
      )}
      {list.isLoading ? (
        <Skeleton className="m-4 h-20" />
      ) : rows.length === 0 ? (
        compact ? (
          <p className="px-5 py-3 text-sm text-muted">{t('records.empty')}</p>
        ) : (
          <EmptyState icon={<ClipboardPen className="size-8" />} title={pendingOnly ? t('records.noPending') : t('records.empty')} />
        )
      ) : (
        <>
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.id}>
                <Link href={`/inspections/${r.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-canvas/60">
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-mono text-[0.8125rem] font-medium">{r.number}</span>
                      <InspectionStatusBadge status={r.status} />
                      <KindBadge kind={r.kind} />
                      <ColorName color={r.labelColor} className="text-sm" />
                      {r.corrected && <Badge>{t('records.corrected')}</Badge>}
                    </span>
                    {!elevatorId && <span className="mt-0.5 block truncate font-medium">{elevatorText(r)}</span>}
                    <span className="mt-0.5 flex flex-wrap gap-x-3 gap-y-1 text-[0.8125rem] text-muted">
                      <span>{t('records.inspectedOn', { date: day(r.inspectedOn) })}</span>
                      {r.bodyName && <span>{r.bodyName}</span>}
                      {r.defectCount > 0 && <span>{t('records.defects', { count: r.defectCount, open: r.openDefects })}</span>}
                      {r.createdBy && r.status === 'PENDING_APPROVAL' && <span>{t('records.by', { name: fullName(r.createdBy) })}</span>}
                      {r.fixState && r.fixDeadline && <FixStateBadge state={r.fixState} deadline={day(r.fixDeadline)} />}
                    </span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
          {list.hasNextPage && !compact && (
            <div className="border-t border-line p-3 text-center">
              <Button variant="ghost" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
                {tc('loadMore')}
              </Button>
            </div>
          )}
        </>
      )}
    </>
  );
}

/** Randevu listesi (ofis ve saha). */
export function AppointmentList({ status, elevatorId, manage }: { status: string; elevatorId?: string; manage: boolean }) {
  const t = useTranslations('inspections');
  const day = useDay();
  const q = useQuery({
    queryKey: ['inspections', 'appointments', status, elevatorId],
    queryFn: () => {
      const p = new URLSearchParams();
      if (status) p.set('status', status);
      if (elevatorId) p.set('elevatorId', elevatorId);
      return api<Appointment[]>(`/inspections/appointments?${p}`);
    },
  });
  if (q.isLoading) return <Skeleton className="m-4 h-20" />;
  if (!q.data?.length) return <EmptyState icon={<CalendarClock className="size-8" />} title={t('appointment.empty')} />;
  return (
    <ul className="divide-y divide-line">
      {q.data.map((a) => {
        const label = elevatorText(a);
        return (
          <li key={a.id} className="flex items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2">
                <Link href={`/inspections/appointments/${a.id}`} className="font-medium text-brand hover:underline">
                  {day(a.plannedOn)}
                </Link>
                {a.timeWindow && <span className="text-sm text-muted">{a.timeWindow}</span>}
                <AppointmentStatusBadge status={a.status} />
                {a.managerSmsAt && <Badge>{t('appointment.smsBadge')}</Badge>}
              </span>
              <Link href={`/elevators/${a.elevator.id}`} className="mt-0.5 block truncate text-sm font-medium hover:underline">
                {label}
              </Link>
              <span className="block truncate text-[0.8125rem] text-muted">
                {[a.customer.name, a.bodyName, a.technician ? fullName(a.technician) : t('appointment.noTechnician')].filter(Boolean).join(' · ')}
              </span>
              {a.postponedFrom && <span className="block text-[0.8125rem] text-warning">{t('appointment.postponedFrom', { date: day(a.postponedFrom) })}</span>}
              {a.status === 'CANCELLED' && a.cancelReason && <span className="block text-[0.8125rem] text-muted">{a.cancelReason}</span>}
              {a.inspection && (
                <Link href={`/inspections/${a.inspection.id}`} className="font-mono text-[0.8125rem] text-brand hover:underline">
                  {a.inspection.number}
                </Link>
              )}
            </div>
            {manage && <AppointmentActions appointment={a} elevatorLabel={label} />}
          </li>
        );
      })}
    </ul>
  );
}

