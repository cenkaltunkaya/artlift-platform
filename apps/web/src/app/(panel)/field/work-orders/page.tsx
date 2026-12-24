'use client';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, HardHat } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { Badge, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { StepProgress, WorkOrderStatusBadge, WorkOrderTypeBadge } from '@/components/work-orders/badges';
import { SyncBanner } from '@/components/work-orders/field';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useDay } from '@/lib/quotes';
import type { WorkOrderPage } from '@/lib/work-orders';

/** Teknisyenin ekibinde olduğu revizyon/montaj işleri (sunucu yalnızca bunları döner; fiyat yok). */
export default function FieldWorkOrdersPage() {
  const t = useTranslations('workOrders.field');
  const day = useDay();
  const [tab, setTab] = useState<'open' | 'all'>('open');
  const q = useQuery({
    queryKey: ['work-orders', 'mine', tab],
    queryFn: () => api<WorkOrderPage>(`/work-orders?view=${tab}&limit=100`),
  });
  const items = q.data?.items ?? [];
  return (
    <div className="flex flex-col gap-4">
      <PageHeader icon={<HardHat />} title={t('listTitle')} description={t('listDescription')} />
      <SyncBanner />
      <Card>
        <div className="border-b border-line p-3">
          <div className="flex gap-1 rounded-lg bg-canvas p-1" role="tablist">
            {(['open', 'all'] as const).map((k) => (
              <button
                key={k}
                role="tab"
                aria-selected={tab === k}
                onClick={() => setTab(k)}
                className={cn(
                  'h-10 flex-1 rounded-md text-sm font-medium',
                  tab === k ? 'bg-surface shadow-sm' : 'text-muted',
                )}
              >
                {t(`tab.${k}`)}
              </button>
            ))}
          </div>
        </div>
        {q.isLoading ? (
          <div className="flex flex-col gap-3 p-4">
            <Skeleton className="h-20" />
            <Skeleton className="h-20" />
          </div>
        ) : items.length === 0 ? (
          <EmptyState icon={<HardHat className="size-8" />} title={t('empty')} description={t('emptyText')} />
        ) : (
          <ul className="divide-y divide-line">
            {items.map((w) => (
              <li key={w.id} className="flex items-center gap-3 px-4 py-3">
                <Link href={`/field/work-orders/${w.id}`} className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <WorkOrderTypeBadge type={w.type} />
                    <WorkOrderStatusBadge status={w.status} holdReason={w.holdReason} />
                    {w.pendingCustomerTasks > 0 && (
                      <Badge tone="warning">{t('customerWaiting', { count: w.pendingCustomerTasks })}</Badge>
                    )}
                  </span>
                  <span className="mt-1 block truncate font-medium">{w.building.name}</span>
                  <span className="block truncate text-[0.8125rem] text-muted">
                    <span className="font-mono">{w.number}</span>
                    {w.title ? ` · ${w.title}` : ''}
                  </span>
                  <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.8125rem] text-muted">
                    {w.plannedStart && (
                      <span
                        className={cn(w.overdue && 'font-medium text-danger')}
                      >{`${day(w.plannedStart)} – ${day(w.plannedEnd)}`}</span>
                    )}
                    <StepProgress done={w.steps.done} total={w.steps.total} className="w-36" />
                  </span>
                </Link>
                <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
