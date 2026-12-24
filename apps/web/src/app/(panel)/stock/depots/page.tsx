'use client';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, PackageCheck, Plus, Truck, Warehouse } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ARCHIVE_FILTERS, type ArchiveFilter } from '@/components/registry/list-toolbar';
import { DepotDialog } from '@/components/stock/depot-dialog';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardHeader, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { fullName, useDate } from '@/lib/format';
import { useCan } from '@/lib/session';
import type { StockUnit } from '@artlift/shared';
import { useStockFormat, type Depot } from '@/lib/stock';

/** urun-15: müşterinin onayladığı acil parça talepleri; depo görevlisine fiyatsız. */
interface ToPrepare {
  id: string;
  approvedAt: string | null;
  faultNumber: string;
  elevator: { code: string; name: string | null };
  buildingName: string;
  technician: { firstName: string; lastName: string };
  lines: { id: string; materialId: string | null; code: string | null; name: string; quantity: number; unit: StockUnit | null }[];
}

function ToPrepareCard() {
  const t = useTranslations('stock.depots.toPrepare');
  const f = useStockFormat();
  const d = useDate();
  const q = useQuery({ queryKey: ['part-requests', 'to-prepare'], queryFn: () => api<{ items: ToPrepare[] }>('/fault-part-requests/to-prepare') });
  const items = q.data?.items ?? [];
  if (items.length === 0) return null;
  return (
    <Card className="mb-4" data-testid="to-prepare">
      <CardHeader title={t('title')} description={t('description')} />
      <ul className="divide-y divide-line">
        {items.map((r) => (
          <li key={r.id} className="flex gap-3 px-4 py-3 sm:px-5">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand">
              <PackageCheck className="size-5" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-medium break-words">
                {t('for', { technician: fullName(r.technician) })}
                <span className="font-normal text-muted"> · {[r.buildingName, r.elevator.name ?? r.elevator.code].filter(Boolean).join(' – ')}</span>
              </p>
              <ul className="mt-1 text-sm">
                {r.lines.map((l) => (
                  <li key={l.id} className="break-words">
                    <span className="font-medium tabular-nums">{f.qtyUnit(l.quantity, l.unit)}</span> {l.name}
                    {l.code ? <span className="text-muted"> ({l.code})</span> : !l.materialId ? <span className="text-muted"> ({t('unregistered')})</span> : null}
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-xs text-muted">
                {t('fault', { number: r.faultNumber })}
                {r.approvedAt ? ` · ${t('approvedAt', { date: d.dateTime(r.approvedAt) })}` : ''}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** urun-25: teknisyenlerin "aracımdaki eksikleri iste" talepleri; eksikler transferle kapanınca listeden düşer. */
interface RestockRow {
  id: string;
  depot: { id: string; name: string; plate: string | null };
  technician: { firstName: string; lastName: string } | null;
  requestedAt: string;
  note: string | null;
  items: { materialId: string; code: string; name: string; unit: StockUnit; requested: number; stillMissing: number }[];
}

function RestockRequestsCard() {
  const t = useTranslations('stock.depots.restock');
  const f = useStockFormat();
  const d = useDate();
  const q = useQuery({ queryKey: ['stock', 'restock-requests'], queryFn: () => api<{ items: RestockRow[] }>('/stock/restock-requests') });
  const items = q.data?.items ?? [];
  if (items.length === 0) return null;
  return (
    <Card className="mb-4" data-testid="restock-requests">
      <CardHeader title={t('title')} description={t('description')} />
      <ul className="divide-y divide-line">
        {items.map((r) => (
          <li key={r.id}>
            <Link href={`/stock/depots/${r.depot.id}`} className="flex gap-3 px-4 py-3 hover:bg-canvas/60 active:bg-canvas sm:px-5">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-warning-soft text-warning">
                <Truck className="size-5" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-medium break-words">
                  {r.depot.name}
                  {r.technician && <span className="font-normal text-muted"> · {fullName(r.technician)}</span>}
                </p>
                <ul className="mt-1 text-sm">
                  {r.items.filter((i) => i.stillMissing > 0).map((i) => (
                    <li key={i.materialId} className="break-words">
                      <span className="font-medium tabular-nums">{f.qtyUnit(i.stillMissing, i.unit)}</span> {i.name} <span className="text-muted">({i.code})</span>
                    </li>
                  ))}
                </ul>
                {r.note && <p className="mt-1 text-sm break-words">{t('note', { note: r.note })}</p>}
                <p className="mt-1 text-xs text-muted">{t('requestedAt', { date: d.dateTime(r.requestedAt) })}</p>
              </div>
              <ChevronRight className="mt-3 size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export default function DepotsPage() {
  const t = useTranslations('stock.depots');
  const ts = useTranslations('stock');
  const tc = useTranslations('common');
  const can = useCan();
  const f = useStockFormat();
  const router = useRouter();
  const withCost = can('stock.view_cost');
  const [archived, setArchived] = useState<ArchiveFilter>('false');
  const [creating, setCreating] = useState(false);
  const list = useQuery({ queryKey: ['depots', archived], queryFn: () => api<Depot[]>(`/depots?archived=${archived}`) });
  const rows = list.data ?? [];

  return (
    <div>
      {creating && <DepotDialog open onOpenChange={setCreating} onSaved={(d) => router.push(`/stock/depots/${d.id}`)} />}
      <PageHeader
        icon={<Warehouse />}
        title={t('title')}
        description={t('description')}
        actions={
          can('stock.manage') && (
            <Button onClick={() => setCreating(true)}>
              <Plus className="size-4" aria-hidden />
              {t('new')}
            </Button>
          )
        }
      />
      {can('stock.move') && <RestockRequestsCard />}
      {can('stock.move') && <ToPrepareCard />}
      <Card>
        <div className="border-b border-line p-3">
          <div role="tablist" className="inline-flex gap-1 rounded-lg bg-canvas p-1">
            {ARCHIVE_FILTERS.map((s) => (
              <button
                key={s}
                role="tab"
                aria-selected={archived === s}
                onClick={() => setArchived(s)}
                className={cn('h-8 shrink-0 rounded-md px-3 text-sm font-medium', archived === s ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink')}
              >
                {tc(`filterArchive.${s}`)}
              </button>
            ))}
          </div>
        </div>
        {list.isLoading ? (
          <div className="flex flex-col gap-3 p-4">
            {Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState icon={<Warehouse className="size-8" />} title={t('empty')} />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((d) => (
              <li key={d.id}>
                <Link href={`/stock/depots/${d.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-canvas/60 active:bg-canvas sm:px-5">
                  <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-lg', d.type === 'VEHICLE' ? 'bg-brand-soft text-brand' : 'bg-canvas text-ink')}>
                    {d.type === 'VEHICLE' ? <Truck className="size-5" aria-hidden /> : <Warehouse className="size-5" aria-hidden />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2 font-medium">
                      {d.name}
                      {d.isDefault && <Badge tone="brand">{t('default')}</Badge>}
                      {d.negativeCount > 0 && <Badge tone="danger">{t('negativeCount', { count: d.negativeCount })}</Badge>}
                      {d.missingCount > 0 && <Badge tone="warning">{t('kit.missingCount', { count: d.missingCount })}</Badge>}
                      {d.archivedAt && <Badge>{tc('archived')}</Badge>}
                    </span>
                    <span className="block truncate text-sm text-muted">
                      {[ts(`depotType.${d.type}`), d.user && fullName(d.user), d.plate].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <span className="flex flex-col items-end text-end text-sm">
                    <span>{t('itemCount', { count: d.itemCount })}</span>
                    {withCost && <span className="text-xs text-muted tabular-nums">{f.money(d.stockValue)}</span>}
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
