'use client';
import { SUPPLIER_KINDS, type SupplierKind } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Factory, Plus, Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useDeferredValue, useState } from 'react';
import { PurchasingTabs } from '@/components/section-tabs';
import { SupplierDialog } from '@/components/stock/supplier-dialog';
import { ListBar } from '@/components/ui/list-bar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { Badge, Card, CardHeader, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { displayPhone, useDate } from '@/lib/format';
import { useCan } from '@/lib/session';
import type { SupplierList, SupplierStats } from '@/lib/stock';
import { useSearchInUrl } from '@/lib/url-filters';

type Archived = 'false' | 'true';

/** Tedarikçiler: kartlar ve girişlerde/siparişlerde yazılıp kartı açılmamış adlar. */
export default function SuppliersPage() {
  const t = useTranslations('stock.suppliers');
  const tc = useTranslations('common');
  const can = useCan();
  const d = useDate();
  const router = useRouter();
  const [archived, setArchived] = useState<Archived>('false');
  const [kind, setKind] = useState<SupplierKind | ''>('');
  const [q, setQ] = useSearchInUrl();
  const [dialog, setDialog] = useState<{ name?: string } | null>(null);
  const query = useDeferredValue(q.trim());
  const list = useQuery({
    queryKey: ['suppliers', archived, query, kind],
    queryFn: () => api<SupplierList>(`/stock/suppliers?${new URLSearchParams({ archived, ...(query ? { q: query } : {}), ...(kind ? { kind } : {}) })}`),
  });
  const items = list.data?.items ?? [];
  const unlinked = list.data?.unlinked ?? [];
  const manage = can('stock.manage');

  const facts = (s: SupplierStats) =>
    [
      s.openOrders ? t('openOrders', { count: s.openOrders }) : null,
      s.materialCount ? t('materialCount', { count: s.materialCount }) : null,
      s.lastPurchaseAt ? t('lastPurchase', { date: d.date(s.lastPurchaseAt) }) : null,
    ].filter(Boolean);

  return (
    <div>
      {dialog && (
        <SupplierDialog open onOpenChange={(o) => !o && setDialog(null)} initialName={dialog.name} onSaved={(s) => router.push(`/stock/suppliers/${s.id}`)} />
      )}
      <PurchasingTabs />
      <PageHeader
        icon={<Factory />}
        title={t('title')}
        description={t('description')}
        actions={
          manage && (
            <Button onClick={() => setDialog({})}>
              <Plus className="size-4" aria-hidden />
              {t('new')}
            </Button>
          )
        }
      />
      <div className="flex flex-col gap-6">
        <Card>
          <ListBar className="flex flex-wrap items-center gap-3 border-b border-line p-3">
            <div role="tablist" aria-label={t('viewLabel')} className="inline-flex rounded-lg border border-line p-0.5">
              {(['false', 'true'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={archived === v}
                  onClick={() => setArchived(v)}
                  className={cn('h-9 rounded-md px-3 text-sm font-medium', archived === v ? 'bg-brand-soft text-brand-strong' : 'text-muted hover:text-ink')}
                >
                  {t(`view.${v === 'false' ? 'active' : 'archived'}`)}
                </button>
              ))}
            </div>
            <div role="group" aria-label={t('kindLabel')} className="flex gap-1.5 overflow-x-auto">
              {(['', ...SUPPLIER_KINDS] as const).map((k) => (
                <button
                  key={k || 'all'}
                  type="button"
                  aria-pressed={kind === k}
                  onClick={() => setKind(k)}
                  className={cn(
                    'h-9 shrink-0 rounded-full border px-3 text-note font-medium whitespace-nowrap',
                    kind === k ? 'border-brand bg-brand-soft text-brand-strong' : 'border-line text-muted hover:text-ink',
                  )}
                >
                  {k ? t(`kindPlural.${k}`) : t('kindAll')}
                </button>
              ))}
            </div>
            <label className="relative min-w-48 flex-1">
              <span className="sr-only">{t('search')}</span>
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search')} className="ps-9" />
            </label>
          </ListBar>
          {list.isLoading ? (
            <div className="flex flex-col gap-2 p-4">
              <Skeleton className="h-12" />
              <Skeleton className="h-12" />
            </div>
          ) : !items.length ? (
            <EmptyState icon={<Factory />} title={query ? t('emptySearch') : archived === 'true' ? t('emptyArchived') : t('empty')} description={!query && archived === 'false' ? t('emptyHint') : undefined} />
          ) : (
            <ul className="divide-y divide-line">
              {items.map((s) => (
                <li key={s.id}>
                  <Link href={`/stock/suppliers/${s.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-canvas/60 active:bg-canvas">
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{s.name}</span>
                        {s.kind !== 'SUPPLIER' && <Badge>{t(`kind.${s.kind}`)}</Badge>}
                        {s.archivedAt && <Badge>{tc('archived')}</Badge>}
                      </span>
                      <span className="block truncate text-sm text-muted">
                        {[s.district, s.phone && displayPhone(s.phone), s.email].filter(Boolean).join(' · ') || t('noContact')}
                      </span>
                      {facts(s).length > 0 && <span className="block truncate text-xs text-muted">{facts(s).join(' · ')}</span>}
                    </span>
                    {s.openOrders > 0 && <Badge tone="brand">{t('openOrdersShort', { count: s.openOrders })}</Badge>}
                    <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {archived === 'false' && unlinked.length > 0 && (
          <Card>
            <CardHeader title={t('unlinkedTitle', { count: unlinked.length })} description={t('unlinkedHint')} />
            <ul className="divide-y divide-line">
              {unlinked.map((s) => (
                <li key={s.name} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{s.name}</span>
                    <span className="block truncate text-xs text-muted">{facts(s).join(' · ')}</span>
                  </span>
                  {manage && (
                    <Button variant="secondary" size="sm" onClick={() => setDialog({ name: s.name })}>
                      <Plus className="size-4" aria-hidden />
                      {t('createCard')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </div>
  );
}
