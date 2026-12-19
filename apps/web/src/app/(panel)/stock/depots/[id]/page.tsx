'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, ClipboardList, ListChecks, Package, PackagePlus, Pencil, Search, Star, Undo2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { use, useState } from 'react';
import { toast } from 'sonner';
import { ArchiveButton } from '@/components/registry/archive-button';
import { BackLink } from '@/components/registry/back-link';
import { Qty } from '@/components/stock/badges';
import { DepotDialog } from '@/components/stock/depot-dialog';
import { MovementList } from '@/components/stock/movement-list';
import { fillMissingHref, VehicleKitCard } from '@/components/stock/vehicle-kit';
import { Button, LinkButton } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { Alert, Badge, Card, CardHeader, EmptyState, Skeleton } from '@/components/ui/misc';
import { api, patch } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName } from '@/lib/format';
import { useCan } from '@/lib/session';
import { useStockFormat, type DepotDetail, type Movement } from '@/lib/stock';
import type { Page } from '@/lib/types';
import { searchKey } from '@artlift/shared';

export default function DepotDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('stock.depots');
  const ts = useTranslations('stock');
  const tc = useTranslations('common');
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const f = useStockFormat();
  const [editing, setEditing] = useState(false);
  const [q, setQ] = useState('');
  const key = ['depot', id];
  const depot = useQuery({ queryKey: key, queryFn: () => api<DepotDetail>(`/depots/${id}`) });
  const movements = useQuery({ queryKey: ['stock-movements', 'depot', id], queryFn: () => api<Page<Movement>>(`/stock/movements?depotId=${id}&limit=10`) });

  if (depot.isLoading) return <Skeleton className="h-64" />;
  if (depot.error || !depot.data) {
    return <EmptyState title={t('notFound')} action={<Link href="/stock/depots" className="text-brand hover:underline">{t('title')}</Link>} />;
  }
  const d = depot.data;
  const archived = !!d.archivedAt;
  const withCost = can('stock.view_cost');
  const words = searchKey(q).split(' ').filter(Boolean);
  // Donanım listesinde olup araçta hiç olmayan malzemeler stok listesinde değil, donanım kartında görünür.
  const stocked = d.items.filter((i) => i.quantity !== 0);
  const items = stocked.filter((i) => words.every((w) => searchKey(`${i.material.code} ${i.material.name} ${i.material.category ?? ''} ${i.material.brand ?? ''}`).includes(w)));
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: key });
    void qc.invalidateQueries({ queryKey: ['depots'] });
  };
  const makeDefault = async () => {
    try {
      await patch(`/depots/${id}`, { isDefault: true, version: d.version });
      toast.success(t('defaultDone'));
      refresh();
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  return (
    <div className="flex flex-col gap-6">
      {editing && <DepotDialog open onOpenChange={setEditing} depot={d} onSaved={refresh} />}
      <div>
        <BackLink href="/stock/depots">{t('title')}</BackLink>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight sm:text-2xl">
              {d.name}
              {d.isDefault && <Badge tone="brand">{t('default')}</Badge>}
              {archived && <Badge>{tc('archived')}</Badge>}
            </h1>
            <p className="mt-1 text-sm text-muted">{[ts(`depotType.${d.type}`), d.user && fullName(d.user), d.plate, d.note].filter(Boolean).join(' · ')}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {can('stock.move') && !archived && d.type !== 'CENTRAL' && (
              <>
                {/* Araç sayfasında en sık iş araca göndermek; ikinci sık iş merkeze iade. Eksik varsa önce eksikler. */}
                {d.type === 'VEHICLE' && d.missingCount > 0 && (
                  <LinkButton href={fillMissingHref(id)}>
                    <ListChecks className="size-4" aria-hidden />
                    {t('kit.fill', { count: d.missingCount })}
                  </LinkButton>
                )}
                <LinkButton href={`/stock/movements/new?type=TRANSFER&target=${id}`} variant={d.type === 'VEHICLE' && d.missingCount > 0 ? 'secondary' : undefined}>
                  <PackagePlus className="size-4" aria-hidden />
                  {t('sendHere')}
                </LinkButton>
                <LinkButton href={`/stock/movements/new?type=TRANSFER&source=${id}`} variant="secondary">
                  <Undo2 className="size-4" aria-hidden />
                  {t('returnToCentral')}
                </LinkButton>
              </>
            )}
            {can('stock.move') && !archived && d.type === 'CENTRAL' && (
              <LinkButton href={`/stock/movements/new?type=TRANSFER&source=${id}`} variant="secondary">
                <ArrowLeftRight className="size-4" aria-hidden />
                {t('transfer')}
              </LinkButton>
            )}
            {can('stock.count') && !archived && (
              <LinkButton href={`/stock/count?depot=${id}`} variant="secondary">
                <ClipboardList className="size-4" aria-hidden />
                {t('count')}
              </LinkButton>
            )}
            {can('stock.manage') && !archived && (
              <Button variant="secondary" onClick={() => setEditing(true)}>
                <Pencil className="size-4" aria-hidden />
                {tc('edit')}
              </Button>
            )}
            {can('stock.manage') && !archived && d.type === 'CENTRAL' && !d.isDefault && (
              <Button variant="secondary" onClick={makeDefault}>
                <Star className="size-4" aria-hidden />
                {t('makeDefault')}
              </Button>
            )}
            {can('stock.manage') && !d.isDefault && (
              <ArchiveButton
                path={`/depots/${id}`}
                archived={archived}
                title={t('archiveTitle')}
                text={t('archiveText')}
                doneArchive={t('archived')}
                doneRestore={t('restored')}
                onDone={refresh}
              />
            )}
          </div>
        </div>
      </div>
      {archived && <Alert tone="warning">{tc('archivedBanner')}</Alert>}
      {d.negativeCount > 0 && <Alert tone="danger">{t('negativeAlert', { count: d.negativeCount })}</Alert>}

      {d.type === 'VEHICLE' && <VehicleKitCard depot={d} canManage={can('stock.manage')} onSaved={refresh} />}

      <Card>
        <CardHeader
          title={t('items')}
          description={[t('itemCount', { count: d.itemCount }), withCost ? t('value', { value: f.money(d.stockValue) }) : null].filter(Boolean).join(' · ')}
        />
        {stocked.length > 5 && (
          <div className="border-b border-line p-3">
            <div className="relative sm:max-w-80">
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('searchItems')} aria-label={t('searchItems')} className="ps-9" type="search" />
            </div>
          </div>
        )}
        {items.length ? (
          <ul className="divide-y divide-line">
            {items.map((i) => (
              <li key={i.material.id}>
                <Link href={`/stock/materials/${i.material.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-canvas/60 sm:px-5">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{i.material.name}</span>
                    <span className="block truncate text-sm text-muted">{[i.material.code, i.material.category, i.material.brand].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className="flex flex-col items-end">
                    <Qty value={i.quantity} unit={i.material.unit} className="font-medium" />
                    {withCost && <span className="text-xs text-muted tabular-nums">{f.money(i.value)}</span>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState icon={<Package className="size-8" />} title={q ? t('itemsEmptySearch') : t('itemsEmpty')} />
        )}
      </Card>

      <Card>
        <CardHeader
          title={t('recentMovements')}
          actions={
            <Link href={`/stock/movements?depot=${id}`} className="text-sm text-brand hover:underline">
              {t('allMovements')}
            </Link>
          }
        />
        {movements.data?.items.length ? <MovementList items={movements.data.items} /> : <EmptyState title={t('noMovements')} />}
      </Card>
    </div>
  );
}
