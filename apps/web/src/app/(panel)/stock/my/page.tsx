'use client';
import { searchKey } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { Package, Search, Truck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Qty } from '@/components/stock/badges';
import { Input } from '@/components/ui/field';
import { Alert, Badge, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useStockFormat, type MyStock } from '@/lib/stock';

/** Teknisyen: kendi aracındaki stok (salt okunur, telefonda tek elle). */
export default function MyStockPage() {
  const t = useTranslations('stock.my');
  const tc = useTranslations('common');
  const [q, setQ] = useState('');
  const f = useStockFormat();
  const my = useQuery({ queryKey: ['stock-my'], queryFn: () => api<MyStock>('/stock/my') });
  const words = searchKey(q).split(' ').filter(Boolean);
  // Araç donanım listesindeki eksikler (ofis hazırlar; teknisyen yalnız görür).
  const missing = (my.data?.items ?? []).filter((i) => (i.missing ?? 0) > 0).length;
  const items = (my.data?.items ?? []).filter((i) => words.every((w) => searchKey(`${i.material.code} ${i.material.name} ${i.material.brand ?? ''}`).includes(w)));

  return (
    <div>
      <PageHeader
        icon={<Truck />}
        title={t('title')}
        description={my.data?.depot ? [my.data.depot.name, my.data.depot.plate].filter(Boolean).join(' · ') : undefined}
      />
      {my.isLoading ? (
        <Skeleton className="h-64" />
      ) : my.error ? (
        <EmptyState title={tc('loadFailed')} />
      ) : !my.data?.depot ? (
        <Card>
          <EmptyState icon={<Truck className="size-8" />} title={t('noDepot')} description={t('noDepotHint')} />
        </Card>
      ) : (
        <div className="flex flex-col gap-4">
        {missing > 0 && <Alert tone="warning">{t('missingAlert', { count: missing })}</Alert>}
        <Card>
          {my.data.items.length > 6 && (
            <div className="border-b border-line p-3">
              <div className="relative">
                <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
                <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search')} aria-label={t('search')} className="h-12 ps-9" type="search" />
              </div>
            </div>
          )}
          {items.length === 0 ? (
            <EmptyState icon={<Package className="size-8" />} title={q ? t('emptySearch') : t('empty')} />
          ) : (
            <ul className="divide-y divide-line">
              {items.map((i) => (
                <li key={i.material.id} className="flex min-h-16 items-center gap-3 px-4 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{i.material.name}</span>
                    <span className="block truncate text-sm text-muted">{[i.material.code, i.material.brand].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className="flex flex-col items-end gap-1">
                    <Qty value={i.quantity} unit={i.material.unit} className="text-lg font-semibold" />
                    {(i.missing ?? 0) > 0 && <Badge tone="warning">{t('missing', { qty: f.qtyUnit(i.missing, i.material.unit) })}</Badge>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        </div>
      )}
    </div>
  );
}
