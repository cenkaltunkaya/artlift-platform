'use client';
import { STOCK_MOVEMENT_TYPES } from '@artlift/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, Plus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { MaterialSearch } from '@/components/stock/material-search';
import { MovementList } from '@/components/stock/movement-list';
import { Button, LinkButton } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { FilterBar, type FilterChip } from '@/components/ui/mobile-filters';
import { Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { depotOption, type Depot, type MaterialDetail, type Movement } from '@/lib/stock';
import type { Page } from '@/lib/types';
import { ExportButton } from '@/components/reports/parts';

function Movements() {
  const t = useTranslations('stock.movements');
  const ts = useTranslations('stock');
  const tc = useTranslations('common');
  const can = useCan();
  const params = useSearchParams();
  const [type, setType] = useState('');
  const [depotId, setDepotId] = useState(params.get('depot') ?? '');
  const [materialId, setMaterialId] = useState(params.get('material') ?? '');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const depots = useQuery({ queryKey: ['depots', 'all'], queryFn: () => api<Depot[]>('/depots?archived=all'), staleTime: 60_000 });
  const material = useQuery({ queryKey: ['material', materialId], queryFn: () => api<MaterialDetail>(`/materials/${materialId}`), enabled: !!materialId });
  const list = useInfiniteQuery({
    queryKey: ['stock-movements', type, depotId, materialId, from, to],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (type) p.set('type', type);
      if (depotId) p.set('depotId', depotId);
      if (materialId) p.set('materialId', materialId);
      if (from) p.set('from', from);
      if (to) p.set('to', to);
      if (pageParam) p.set('cursor', pageParam);
      return api<Page<Movement>>(`/stock/movements?${p}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  /** Ekrandaki süzgeçler: Excel'e aynen gider (sayfalama alanlarını sunucu yok sayar). */
  const exportQuery = () => {
    const p = new URLSearchParams({ limit: '50' });
    if (type) p.set('type', type);
    if (depotId) p.set('depotId', depotId);
    if (materialId) p.set('materialId', materialId);
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    return p;
  };
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const filtered = Boolean(type || depotId || materialId || from || to);

  return (
    <div>
      <PageHeader
        icon={<ArrowLeftRight />}
        title={t('title')}
        description={t('description')}
        actions={
          <>
            <ExportButton reportKey="stock-movements" query={exportQuery} />
            {can('stock.move') && (
            <LinkButton href="/stock/movements/new">
              <Plus className="size-4" aria-hidden />
              {t('new')}
            </LinkButton>
          )}
          </>
        }
      />
      <Card>
        <FilterBar
          desktop={
            <div className="flex flex-col gap-2 border-b border-line p-3 sm:flex-row sm:flex-wrap sm:items-start">
              <Select aria-label={t('filterType')} value={type} onChange={(e) => setType(e.target.value)} className="sm:w-40">
                <option value="">{t('allTypes')}</option>
                {STOCK_MOVEMENT_TYPES.map((m) => (
                  <option key={m} value={m}>
                    {ts(`movementType.${m}`)}
                  </option>
                ))}
              </Select>
              <Select aria-label={t('filterDepot')} value={depotId} onChange={(e) => setDepotId(e.target.value)} className="sm:w-56">
                <option value="">{t('allDepots')}</option>
                {(depots.data ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {depotOption(d)}
                  </option>
                ))}
              </Select>
              <div className="grid grid-cols-2 gap-2 sm:flex">
                <Input type="date" aria-label={t('from')} value={from} onChange={(e) => setFrom(e.target.value)} className="sm:w-40" />
                <Input type="date" aria-label={t('to')} value={to} onChange={(e) => setTo(e.target.value)} className="sm:w-40" />
              </div>
              {!materialId && (
                <div className="sm:w-72" data-testid="movement-material-filter">
                  <MaterialSearch label={t('filterMaterial')} exclude={[]} closeOnPick onPick={(m) => setMaterialId(m.id)} />
                </div>
              )}
              {materialId && (
                <button
                  type="button"
                  onClick={() => setMaterialId('')}
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-brand/30 bg-brand-soft px-3 text-sm font-medium text-brand-strong"
                  aria-label={t('clearMaterial', { name: material.data?.name ?? '' })}
                >
                  {material.data?.name ?? '…'}
                  <X className="size-4" aria-hidden />
                </button>
              )}
            </div>
          }
          chips={[
            ...(type ? [{ key: 'type', label: `${t('filterType')}: ${ts(`movementType.${type as (typeof STOCK_MOVEMENT_TYPES)[number]}`)}`, onRemove: () => setType('') }] : []),
            ...(depotId ? [{ key: 'depot', label: `${t('filterDepot')}: ${(() => { const d = depots.data?.find((x) => x.id === depotId); return d ? depotOption(d) : '…'; })()}`, onRemove: () => setDepotId('') }] : []),
            ...(from ? [{ key: 'from', label: `${t('from')}: ${from}`, onRemove: () => setFrom('') }] : []),
            ...(to ? [{ key: 'to', label: `${t('to')}: ${to}`, onRemove: () => setTo('') }] : []),
            ...(materialId ? [{ key: 'material', label: material.data?.name ?? '…', onRemove: () => setMaterialId('') }] : []),
          ] satisfies FilterChip[]}
          onClear={() => {
            setType('');
            setDepotId('');
            setFrom('');
            setTo('');
            setMaterialId('');
          }}
        >
          <Field label={t('filterType')}>
            {(id) => (
              <Select id={id} value={type} onChange={(e) => setType(e.target.value)} className="h-11">
                <option value="">{t('allTypes')}</option>
                {STOCK_MOVEMENT_TYPES.map((m) => (
                  <option key={m} value={m}>
                    {ts(`movementType.${m}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('filterDepot')}>
            {(id) => (
              <Select id={id} value={depotId} onChange={(e) => setDepotId(e.target.value)} className="h-11">
                <option value="">{t('allDepots')}</option>
                {(depots.data ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {depotOption(d)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {!materialId && <MaterialSearch label={t('filterMaterial')} exclude={[]} closeOnPick onPick={(m) => setMaterialId(m.id)} />}
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('from')}>{(id) => <Input id={id} type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-11" />}</Field>
            <Field label={t('to')}>{(id) => <Input id={id} type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-11" />}</Field>
          </div>
        </FilterBar>
        {list.isLoading ? (
          <div className="flex flex-col gap-3 p-4">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState icon={<ArrowLeftRight className="size-8" />} title={filtered ? t('emptyFiltered') : t('empty')} />
        ) : (
          <>
            <MovementList items={rows} materialId={materialId || undefined} />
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
    </div>
  );
}

export default function MovementsPage() {
  return (
    <Suspense>
      <Movements />
    </Suspense>
  );
}
