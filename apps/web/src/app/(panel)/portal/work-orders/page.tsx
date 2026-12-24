'use client';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, HardHat } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Badge, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { StepProgress, WorkOrderStatusBadge, WorkOrderTypeBadge } from '@/components/work-orders/badges';
import { api } from '@/lib/api';
import { useDay } from '@/lib/quotes';
import type { PortalWorkOrder } from '@/lib/work-orders';

/** Bina yöneticisi: binalarındaki revizyon/montaj işleri (fiyat, malzeme ve iç not yok). */
export default function PortalWorkOrdersPage() {
  const t = useTranslations('workOrders.portal');
  const day = useDay();
  const q = useQuery({
    queryKey: ['portal', 'work-orders'],
    queryFn: () => api<PortalWorkOrder[]>('/portal/work-orders'),
  });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader icon={<HardHat />} title={t('title')} description={t('description')} />
      <Card>
        {q.isLoading ? (
          <Skeleton className="m-4 h-24" />
        ) : !q.data?.length ? (
          <EmptyState icon={<HardHat className="size-8" />} title={t('empty')} />
        ) : (
          <ul className="divide-y divide-line">
            {q.data.map((w) => (
              <li key={w.id}>
                <Link
                  href={`/portal/work-orders/${w.id}`}
                  className="flex items-center gap-3 px-4 py-3 hover:bg-canvas/60 active:bg-canvas"
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <WorkOrderTypeBadge type={w.type} />
                      <WorkOrderStatusBadge status={w.status} holdReason={w.holdReason} />
                      {w.status !== 'DELIVERED' && w.pendingCustomerTasks.length > 0 && (
                        <Badge tone="warning">
                          {t('tasksWaiting', { count: w.pendingCustomerTasks.length })}
                        </Badge>
                      )}
                      {w.canAcknowledge && <Badge tone="brand">{t('ackWaiting')}</Badge>}
                    </span>
                    <span className="mt-1 block truncate font-medium">{w.title || w.building.name}</span>
                    <span className="block truncate text-[0.8125rem] text-muted">
                      <span className="font-mono">{w.number}</span> · {w.building.name}
                      {w.plannedStart ? ` · ${day(w.plannedStart)} – ${day(w.plannedEnd)}` : ''}
                    </span>
                    <StepProgress done={w.steps.done} total={w.steps.total} className="mt-1.5 max-w-60" />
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
