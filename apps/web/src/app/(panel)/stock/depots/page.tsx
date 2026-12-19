'use client';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Plus, Truck, Warehouse } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ARCHIVE_FILTERS, type ArchiveFilter } from '@/components/registry/list-toolbar';
import { DepotDialog } from '@/components/stock/depot-dialog';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { fullName } from '@/lib/format';
import { useCan } from '@/lib/session';
import { useStockFormat, type Depot } from '@/lib/stock';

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
