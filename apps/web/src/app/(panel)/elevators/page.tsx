'use client';
import { SavedViews } from '@/components/saved-views';
import { LABEL_COLORS } from '@artlift/shared';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Cpu, FilePlus2, History, Plus, QrCode, UserCog } from 'lucide-react';
import { ElevatorIcon, FaultIcon, MaintenanceIcon } from '@/components/icons';
import { useRecordMenu } from '@/components/ui/record-menu';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useDeferredValue, useState } from 'react';
import { AssignTechnicianDialog } from '@/components/registry/assign-technician-dialog';
import { RunStateBadge } from '@/components/faults/badges';
import { ElevatorTile } from '@/components/registry/elevator-tile';
import { LabelBadge } from '@/components/registry/label-badge';
import { ARCHIVE_FILTERS, ListToolbar, type ArchiveFilter } from '@/components/registry/list-toolbar';
import { pickParam, useFiltersInUrl } from '@/lib/url-filters';
import { ElevatorWorkBadge } from '@/components/work-orders/badges';
import { Button, LinkButton } from '@/components/ui/button';
import { ClearSearch } from '@/components/ui/clear-search';
import { Checkbox, Select } from '@/components/ui/field';
import { Badge, Card, EmptyState, PageHeader, Skeleton, ActionsTh } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { fullName } from '@/lib/format';
import { setLabelIds } from '@/lib/labels';
import { SortTh } from '@/components/ui/sort-th';
import { useCan } from '@/lib/session';
import type { Elevator, Page, StaffRef } from '@/lib/types';
import { LoadError } from '@/components/ui/load-error';

function ElevatorsList() {
  const t = useTranslations('elevators');
  const tc = useTranslations('common');
  const can = useCan();
  const router = useRouter();
  // 18.12 (Cenk): "Parça bekleyen asansörler" / servis dışı süzgeci; ana sayfa kartından adresle gelir.
  // 22.12.2026: bütün süzgeçler adreste tutulur (asansöre girip geri dönünce kaybolmaz).
  const params = useSearchParams();
  const [archived, setArchived] = useState<ArchiveFilter>(() => pickParam(params, 'archived', ARCHIVE_FILTERS) || 'false');
  const [q, setQ] = useState(params.get('q') ?? '');
  const [region, setRegion] = useState(params.get('region') ?? '');
  const [label, setLabel] = useState(params.get('labelColor') ?? '');
  const [tech, setTech] = useState(params.get('technicianId') ?? '');
  const [runState, setRunState] = useState(() => (['WAITING_PARTS', 'NOT_WORKING'].includes(params.get('runState') ?? '') ? (params.get('runState') as string) : ''));
  // Ar-Ge tur 11: "Garantisi bitenler (60 gün)" (garanti bitişi bugünden itibaren 60 gün içinde)
  const [warranty, setWarranty] = useState(() => (params.get('warranty') === 'EXPIRING' ? 'EXPIRING' : ''));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Sütun başlığına tıklayınca sıralama (24.12.2026 denetim, ekran-masaustu-saha-04); adreste tutulur.
  const [sort, setSort] = useState(() => (/^-?[a-zA-Z]{1,20}$/.test(params.get('sort') ?? '') ? params.get('sort')! : ''));
  const query = useDeferredValue(q.trim());
  const urlFilters = new URLSearchParams();
  if (archived !== 'false') urlFilters.set('archived', archived);
  if (region) urlFilters.set('region', region);
  if (label) urlFilters.set('labelColor', label);
  if (tech) urlFilters.set('technicianId', tech);
  if (runState) urlFilters.set('runState', runState);
  if (warranty) urlFilters.set('warranty', warranty);
  if (query) urlFilters.set('q', query);
  if (sort) urlFilters.set('sort', sort);
  useFiltersInUrl(urlFilters);
  const canPrint = can('elevator.print_label');
  const canAssign = can('elevator.assign_technician');
  const canSelect = canPrint || canAssign;
  const [assignOpen, setAssignOpen] = useState(false);
  const qc = useQueryClient();
  const clearRunState = () => setRunState('');

  const regions = useQuery({ queryKey: ['regions'], queryFn: () => api<{ region: string; count: number }[]>('/buildings/regions'), staleTime: 60_000 });
  const staff = useQuery({ queryKey: ['staff-options'], queryFn: () => api<StaffRef[]>('/elevators/staff-options'), staleTime: 60_000 });

  const list = useInfiniteQuery({
    queryKey: ['elevators', archived, query, region, label, tech, runState, warranty, sort],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ archived, limit: '100' });
      if (query) p.set('q', query);
      if (region) p.set('region', region);
      if (label) p.set('labelColor', label);
      if (tech) p.set('technicianId', tech);
      if (runState) p.set('runState', runState);
      if (warranty) p.set('warranty', warranty);
      if (sort) p.set('sort', sort);
      if (pageParam) p.set('cursor', pageParam);
      return api<Page<Elevator>>(`/elevators?${p}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const allShown = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const toggle = (id: string, on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  const [assignOne, setAssignOne] = useState<string | null>(null);
  const tm = useTranslations('recordMenu');
  // Basılı tutma menüsü (Cenk 22.12): asansör kartındaki işlemlerle aynı izinler.
  const menu = useRecordMenu<Elevator>((e) => {
    const live = !e.archivedAt;
    return {
      title: e.name,
      subtitle: [e.code, e.building.name].join(' · '),
      icon: <Cpu />,
      actions: [
        live && can('fault.open') && { key: 'fault', label: t('openFault'), icon: <FaultIcon />, href: `/faults/new?elevator=${e.id}` },
        can('fault.read') && { key: 'faults', label: tm('faultHistory'), icon: <History />, href: `/elevators/${e.id}#faults` },
        can('maintenance.read') && { key: 'maintenance', label: tm('maintenanceHistory'), icon: <MaintenanceIcon />, href: `/elevators/${e.id}#maintenance` },
        live && canPrint && {
          key: 'qr',
          label: t('printLabels'),
          icon: <QrCode />,
          onSelect: () => {
            setLabelIds([e.id]);
            router.push('/elevators/labels');
          },
        },
        live && canAssign && { key: 'assign', label: t('assign.button'), icon: <UserCog />, onSelect: () => setAssignOne(e.id) },
        live && can('quote.create') && { key: 'quote', label: tm('newQuote'), icon: <FilePlus2 />, href: `/quotes/new?customer=${e.building.customer.id}&building=${e.building.id}&elevator=${e.id}` },
      ],
    };
  });
  const print = () => {
    setLabelIds(rows.filter((r) => selected.has(r.id)).map((r) => r.id));
    router.push('/elevators/labels');
  };

  return (
    <div>
      <PageHeader
        icon={<ElevatorIcon />}
        title={t('title')}
        description={t('description')}
        actions={
          can('elevator.create') && (
            <LinkButton href="/elevators/new">
              <Plus className="size-4" aria-hidden />
              {t('new')}
            </LinkButton>
          )
        }
      />
      {/* Denetim 24.12.2026 (urun-33): kayıtlı görünümler */}
      <SavedViews path="/elevators" />
      <Card>
        <ListToolbar
          archived={archived}
          onArchived={setArchived}
          q={q}
          onQ={setQ}
          placeholder={t('search')}
          chips={[
            ...(region ? [{ key: 'region', label: `${t('filter.region')}: ${region}`, onRemove: () => setRegion('') }] : []),
            ...(label ? [{ key: 'label', label: `${t('filter.label')}: ${t(`label.${label as (typeof LABEL_COLORS)[number]}`)}`, onRemove: () => setLabel('') }] : []),
            ...(runState ? [{ key: 'run', label: t(`filter.${runState as 'WAITING_PARTS' | 'NOT_WORKING'}`), onRemove: () => clearRunState() }] : []),
            ...(warranty ? [{ key: 'warranty', label: t('filter.warrantyExpiring'), onRemove: () => setWarranty('') }] : []),
            ...(tech ? [{ key: 'tech', label: `${t('filter.technician')}: ${(() => { const x = staff.data?.find((s) => s.id === tech); return x ? fullName(x) : '…'; })()}`, onRemove: () => setTech('') }] : []),
          ]}
          onClear={() => {
            setRegion('');
            setLabel('');
            setTech('');
            setWarranty('');
            clearRunState();
          }}
        >
          <Select aria-label={t('filter.region')} value={region} onChange={(e) => setRegion(e.target.value)} className="h-9 w-auto! max-w-60 min-w-36 text-sm">
            <option value="">
              {t('filter.region')}: {tc('all')}
            </option>
            {regions.data?.map((r) => (
              <option key={r.region} value={r.region}>
                {r.region} ({r.count})
              </option>
            ))}
          </Select>
          <Select aria-label={t('filter.label')} value={label} onChange={(e) => setLabel(e.target.value)} className="h-9 w-auto! min-w-32 text-sm">
            <option value="">
              {t('filter.label')}: {tc('all')}
            </option>
            {LABEL_COLORS.map((c) => (
              <option key={c} value={c}>
                {t(`label.${c}`)}
              </option>
            ))}
          </Select>
          <Select
            aria-label={t('filter.runState')}
            value={runState}
            onChange={(e) => setRunState(e.target.value)}
            className="h-9 w-auto! min-w-36 text-sm"
          >
            <option value="">
              {t('filter.runState')}: {tc('all')}
            </option>
            <option value="WAITING_PARTS">{t('filter.WAITING_PARTS')}</option>
            <option value="NOT_WORKING">{t('filter.NOT_WORKING')}</option>
          </Select>
          <Select aria-label={t('filter.warranty')} value={warranty} onChange={(e) => setWarranty(e.target.value)} className="h-9 w-auto! min-w-36 text-sm">
            <option value="">
              {t('filter.warranty')}: {tc('all')}
            </option>
            <option value="EXPIRING">{t('filter.warrantyExpiring')}</option>
          </Select>
          <Select aria-label={t('filter.technician')} value={tech} onChange={(e) => setTech(e.target.value)} className="h-9 w-auto! max-w-60 min-w-36 text-sm">
            <option value="">
              {t('filter.technician')}: {tc('all')}
            </option>
            {staff.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {fullName(s)}
              </option>
            ))}
          </Select>
        </ListToolbar>

        {canSelect && rows.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-canvas/50 px-4 py-2">
            <Checkbox
              label={selected.size ? t('selected', { count: selected.size }) : t('selectAll')}
              checked={allShown}
              onChange={(e) => setSelected(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())}
            />
            <div className="flex flex-wrap gap-2">
              {canAssign && (
                <Button size="sm" variant="secondary" disabled={!selected.size} onClick={() => setAssignOpen(true)}>
                  <UserCog className="size-4" aria-hidden />
                  {t('assign.button')}
                </Button>
              )}
              {canPrint && (
                <Button size="sm" variant="secondary" disabled={!selected.size} onClick={print}>
                  <QrCode className="size-4" aria-hidden />
                  {t('printLabels')}
                </Button>
              )}
            </div>
          </div>
        )}

        {list.isError && list.data && <LoadError compact error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />}
        {list.isLoading ? (
          <div className="flex flex-col gap-3 p-4">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : list.isError && !list.data ? (
          <LoadError error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<ElevatorIcon className="size-8" />}
            title={query || region || label || tech || runState || warranty ? t('emptySearch') : t('empty')}
            action={
              (query || region || label || tech || runState || warranty) && (
                <ClearSearch
                  onClear={() => {
                    setQ('');
                    setRegion('');
                    setLabel('');
                    setTech('');
                    setWarranty('');
                    clearRunState();
                  }}
                >
                  {can('elevator.create') && (
                    <LinkButton href="/elevators/new">
                      <Plus className="size-4" aria-hidden />
                      {t('new')}
                    </LinkButton>
                  )}
                </ClearSearch>
              )
            }
          />
        ) : (
          <>
            <table className="hidden w-full text-sm md:table">
              <thead>
                <tr className="border-b border-line text-xs text-muted">
                  {canSelect && <ActionsTh className="w-10" select />}
                  <SortTh k="name" sort={sort} onSort={setSort}>{t('col.name')}</SortTh>
                  <SortTh k="building" sort={sort || 'building'} onSort={setSort}>{t('col.building')}</SortTh>
                  <SortTh k="region" sort={sort} onSort={setSort}>{t('col.region')}</SortTh>
                  <SortTh k="label" sort={sort} onSort={setSort}>{t('col.label')}</SortTh>
                  <SortTh k="technician" sort={sort} onSort={setSort}>{t('col.technician')}</SortTh>
                  <ActionsTh className="w-8" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((e) => (
                  <tr key={e.id} {...menu.bind(e)} className="relative hover:bg-canvas/60">
                    {canSelect && (
                      <td className="relative z-10 ps-4">
                        <Checkbox aria-label={e.name} checked={selected.has(e.id)} onChange={(ev) => toggle(e.id, ev.target.checked)} />
                      </td>
                    )}
                    <td className="px-4 py-3">
                      <span className="flex items-center gap-3">
                        <ElevatorTile type={e.type} runState={e.runState} />
                        <span className="min-w-0">
                          <Link href={`/elevators/${e.id}`} className="font-medium after:absolute after:inset-0">
                            {e.name}
                          </Link>
                          {e.archivedAt && <Badge className="ms-2">{tc('archived')}</Badge>}
                          {e.lifecycle === 'INSTALLING' && (
                            <span className="ms-2 inline-block">
                              <ElevatorWorkBadge status="INSTALLING" />
                            </span>
                          )}
                          <span className="ms-2 inline-block">
                            <RunStateBadge state={e.runState} hideWorking />
                          </span>
                          <span className="block font-mono text-xs text-muted">{e.code}</span>
                        </span>
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="block">{e.building.name}</span>
                      {e.building.customer.name !== e.building.name && <span className="block text-xs text-muted">{e.building.customer.name}</span>}
                    </td>
                    <td className="px-4 py-3 text-muted">{e.building.region ?? '—'}</td>
                    <td className="px-4 py-3">
                      <LabelBadge color={e.labelColor} validUntil={e.labelValidUntil} />
                    </td>
                    <td className="px-4 py-3 text-muted">{e.maintenanceTechnician ? fullName(e.maintenanceTechnician) : '—'}</td>
                    <td className="pe-2 text-muted">{menu.button(e)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="divide-y divide-line md:hidden">
              {rows.map((e) => (
                <li key={e.id} {...menu.bind(e)} className="flex items-center gap-3 py-3 ps-4 pe-2">
                  {canSelect && <Checkbox aria-label={e.name} checked={selected.has(e.id)} onChange={(ev) => toggle(e.id, ev.target.checked)} />}
                  <Link href={`/elevators/${e.id}`} className="flex min-w-0 flex-1 items-center gap-3">
                    <ElevatorTile type={e.type} runState={e.runState} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate font-medium">{e.name}</span>
                        <span className="shrink-0 font-mono text-xs text-muted">{e.code}</span>
                        {e.lifecycle === 'INSTALLING' && <ElevatorWorkBadge status="INSTALLING" />}
                      </span>
                      <span className="block truncate text-sm text-muted">{[e.building.name, e.building.region].filter(Boolean).join(' · ')}</span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
                        <RunStateBadge state={e.runState} hideWorking />
                        <LabelBadge color={e.labelColor} validUntil={e.labelValidUntil} />
                      </span>
                    </span>
                  </Link>
                  {menu.button(e)}
                </li>
              ))}
            </ul>
            {list.hasNextPage && (
              <div className="border-t border-line p-3 text-center">
                <Button variant="ghost" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
                  {tc('loadMore')}
                </Button>
              </div>
            )}
          </>
        )}
      </Card>
      {menu.element}
      {canAssign && assignOne && (
        <AssignTechnicianDialog
          ids={[assignOne]}
          open
          onOpenChange={(o) => !o && setAssignOne(null)}
          onDone={() => {
            setAssignOne(null);
            void qc.invalidateQueries({ queryKey: ['elevators'] });
          }}
        />
      )}
      {canAssign && (
        <AssignTechnicianDialog
          ids={[...selected]}
          open={assignOpen}
          onOpenChange={setAssignOpen}
          onDone={() => {
            setSelected(new Set());
            void qc.invalidateQueries({ queryKey: ['elevators'] });
          }}
        />
      )}
    </div>
  );
}

export default function ElevatorsPage() {
  return (
    <Suspense>
      <ElevatorsList />
    </Suspense>
  );
}
