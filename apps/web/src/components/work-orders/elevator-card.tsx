'use client';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Card, CardHeader } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useDay } from '@/lib/quotes';
import type { Elevator } from '@/lib/types';
import type { WorkOrderPage } from '@/lib/work-orders';
import { WorkOrderStatusBadge, WorkOrderTypeBadge } from './badges';

/** Asansör kartında revizyon/montaj bilgisi ve bağlı iş emirleri (workorder.read). */
export function ElevatorWorkOrdersCard({ elevator }: { elevator: Elevator }) {
  const t = useTranslations('workOrders.elevatorCard');
  const tw = useTranslations('workOrders');
  const day = useDay();
  const q = useQuery({
    queryKey: ['work-orders', 'elevator', elevator.id],
    queryFn: () => api<WorkOrderPage>(`/work-orders?elevatorId=${elevator.id}&view=all&limit=20`),
  });
  return (
    <Card>
      <CardHeader title={t('title')} />
      <dl className="grid gap-3 px-5 py-4 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-muted">{t('driveType')}</dt>
          <dd>{elevator.driveType ? tw(`driveType.${elevator.driveType}`) : '—'}</dd>
        </div>
        <div>
          <dt className="text-muted">{t('warrantyUntil')}</dt>
          <dd>{day(elevator.warrantyUntil)}</dd>
        </div>
        <div>
          <dt className="text-muted">{t('lastRevision')}</dt>
          <dd>
            {elevator.lastRevisionWorkOrderId ? (
              <Link
                href={`/work-orders/${elevator.lastRevisionWorkOrderId}`}
                className="text-brand hover:underline"
              >
                {day(elevator.lastRevisionAt)}
              </Link>
            ) : (
              day(elevator.lastRevisionAt)
            )}
          </dd>
        </div>
      </dl>
      {q.data?.items.length ? (
        <ul className="divide-y divide-line border-t border-line">
          {q.data.items.map((w) => (
            <li key={w.id}>
              <Link
                href={`/work-orders/${w.id}`}
                className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-canvas/60"
              >
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-mono">{w.number}</span>
                    <WorkOrderTypeBadge type={w.type} />
                    <WorkOrderStatusBadge status={w.status} holdReason={w.holdReason} />
                  </span>
                  {w.title && <span className="block truncate text-xs text-muted">{w.title}</span>}
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="border-t border-line px-5 py-3 text-sm text-muted">{q.isLoading ? '…' : t('empty')}</p>
      )}
    </Card>
  );
}
