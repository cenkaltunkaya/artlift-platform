'use client';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Plus, Search, ShoppingCart } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useDeferredValue, useState } from 'react';
import { PurchaseOrderStatusBadge } from '@/components/stock/badges';
import { PurchasingTabs } from '@/components/section-tabs';
import { ListBar } from '@/components/ui/list-bar';
import { LinkButton } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { Card, EmptyState, PageHeader, Skeleton, ActionsTh } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useDate } from '@/lib/format';
import { useCan } from '@/lib/session';
import { useStockFormat, type PurchaseOrder } from '@/lib/stock';
import type { Page } from '@/lib/types';
import { useSearchInUrl } from '@/lib/url-filters';

type View = 'open' | 'all';

/** Satın alma siparişleri: bekleyenler (gelmesi beklenen, en eski önce) ve tümü. */
export default function PurchaseOrdersPage() {
  const t = useTranslations('stock.purchaseOrders');
  const can = useCan();
  const d = useDate();
  const f = useStockFormat();
  const withCost = can('stock.view_cost');
  const [view, setView] = useState<View>('open');
  const [q, setQ] = useSearchInUrl();
  const query = useDeferredValue(q.trim());
  const list = useQuery({
    queryKey: ['purchase-orders', view, query],
    queryFn: () => {
      const p = new URLSearchParams({ view, limit: '200' });
      if (query) p.set('q', query);
      return api<Page<PurchaseOrder>>(`/stock/purchase-orders?${p}`);
    },
  });
  const rows = list.data?.items ?? [];
  const progress = (o: PurchaseOrder) => t('progress', { received: o.receivedLineCount, total: o.lineCount });

  return (
    <div>
      <PurchasingTabs />
      <PageHeader
        icon={<ShoppingCart />}
        title={t('title')}
        description={t('description')}
        actions={
          can('stock.manage') && (
            <LinkButton href="/stock/purchase-orders/new">
              <Plus className="size-4" aria-hidden />
              {t('new')}
            </LinkButton>
          )
        }
      />
      <Card>
        <ListBar className="flex flex-wrap items-center gap-3 border-b border-line p-3">
          <div role="tablist" aria-label={t('viewLabel')} className="inline-flex rounded-lg border border-line p-0.5">
            {(['open', 'all'] as const).map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={view === v}
                onClick={() => setView(v)}
                className={cn('h-9 rounded-md px-3 text-sm font-medium', view === v ? 'bg-brand-soft text-brand-strong' : 'text-muted hover:text-ink')}
              >
                {t(`view.${v}`)}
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
        ) : !rows.length ? (
          <EmptyState
            icon={<ShoppingCart />}
            title={query ? t('emptySearch') : view === 'open' ? t('emptyOpen') : t('empty')}
            description={!query && view === 'open' ? t('emptyOpenHint') : undefined}
            action={
              !query &&
              can('stock.manage') && (
                <LinkButton href="/stock/materials?belowCritical=true" variant="secondary">
                  {t('fromCritical')}
                </LinkButton>
              )
            }
          />
        ) : (
          <>
            <table className="hidden w-full text-sm md:table">
              <thead>
                <tr className="border-b border-line text-xs text-muted">
                  <th className="px-4 py-2.5 text-start font-medium">{t('col.number')}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{t('col.supplier')}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{t('col.status')}</th>
                  <th className="px-4 py-2.5 text-end font-medium">{t('col.lines')}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{t('col.expected')}</th>
                  {withCost && <th className="px-4 py-2.5 text-end font-medium">{t('col.total')}</th>}
                  <th className="px-4 py-2.5 text-start font-medium">{t('col.created')}</th>
                  <ActionsTh className="w-8" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((o) => (
                  <tr key={o.id} className="relative hover:bg-canvas/60">
                    <td className="px-4 py-3 font-mono text-note whitespace-nowrap">
                      <Link href={`/stock/purchase-orders/${o.id}`} className="font-medium after:absolute after:inset-0" dir="ltr">
                        {o.number}
                      </Link>
                    </td>
                    <td className="px-4 py-3 font-medium">{o.supplier}</td>
                    <td className="px-4 py-3">
                      <PurchaseOrderStatusBadge status={o.status} />
                    </td>
                    <td className="px-4 py-3 text-end text-muted tabular-nums">{progress(o)}</td>
                    <td className={cn('px-4 py-3 whitespace-nowrap', o.overdue ? 'font-medium text-danger' : 'text-muted')}>
                      {o.expectedDate ? d.date(o.expectedDate) : '—'}
                      {o.overdue && <span className="block text-xs">{t('overdue')}</span>}
                    </td>
                    {withCost && <td className="px-4 py-3 text-end text-muted tabular-nums">{o.total == null ? '—' : f.money(Number(o.total), o.currency)}</td>}
                    <td className="px-4 py-3 whitespace-nowrap text-muted">{d.date(o.createdAt)}</td>
                    <td className="pe-3 text-muted">
                      <ChevronRight className="size-4" aria-hidden />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="divide-y divide-line md:hidden">
              {rows.map((o) => (
                <li key={o.id}>
                  <Link href={`/stock/purchase-orders/${o.id}`} className="flex items-center gap-3 px-4 py-3 active:bg-canvas">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{o.supplier}</span>
                      <span className="block truncate text-sm text-muted">
                        <span dir="ltr">{o.number}</span> · {progress(o)}
                      </span>
                      {o.expectedDate && (
                        <span className={cn('block text-xs', o.overdue ? 'font-medium text-danger' : 'text-muted')}>
                          {o.overdue ? t('overdueOn', { date: d.date(o.expectedDate) }) : t('expectedOn', { date: d.date(o.expectedDate) })}
                        </span>
                      )}
                    </span>
                    <PurchaseOrderStatusBadge status={o.status} />
                    <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
    </div>
  );
}
