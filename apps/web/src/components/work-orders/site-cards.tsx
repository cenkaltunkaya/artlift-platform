'use client';
import { useQuery } from '@tanstack/react-query';
import { CalendarRange, ChevronRight, HardHat, Hourglass } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { LinkButton } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useDay } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import type { WorkOrderListItem, WorkOrderPage } from '@/lib/work-orders';
import { DaysLeftBadge, WorkOrderPriorityBadge, WorkOrderStatusBadge, WorkOrderTypeBadge } from './badges';

/**
 * Ana sayfa "Bitişi yaklaşan şantiyeler" (24.12.2026, docs/01 "Aktif şantiyeler"): planlanan bitişine 10 günden az kalan ya
 * da geçmiş açık işler; en çok 5 satır, "Tümünü göster" Aktif şantiyeler'i bu süzgeçle açar. Boşsa kart hiç görünmez.
 */
export function EndingSitesCard() {
  const t = useTranslations('workOrders.endingCard');
  const tt = useTranslations('workOrders.type');
  const q = useQuery({
    queryKey: ['work-orders', 'section', 'ending', 'home'],
    queryFn: () => api<WorkOrderPage>('/work-orders?section=ending&limit=5'),
    staleTime: 60_000,
  });
  const items = q.data?.items ?? [];
  if (!items.length) return null;
  const total = q.data?.total ?? items.length;
  return (
    <Card className="mb-6 min-w-0" data-testid="ending-sites">
      <CardHeader
        icon={<Hourglass />}
        title={t('title')}
        actions={
          <Link href="/work-orders?tab=ending" className="text-sm font-medium text-brand hover:underline">
            {t('seeAll', { count: total })}
          </Link>
        }
      />
      <ul className="divide-y divide-line">
        {items.map((w) => (
          <li key={w.id}>
            <Link href={`/work-orders/${w.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-canvas">
              <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-warning-soft text-warning [&>svg]:size-[18px]">
                <HardHat />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">
                  {tt(w.type)} · {w.customer.name}
                </span>
                <span className="mt-1 flex min-w-0 items-center gap-1.5">
                  <WorkOrderPriorityBadge priority={w.priority} />
                  <DaysLeftBadge days={w.daysLeft} />
                  <span className="min-w-0 truncate text-xs text-muted">
                    {w.building.name}
                    {w.title ? ` · ${w.title}` : ''}
                  </span>
                </span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function SiteRow({ w, canPlan }: { w: WorkOrderListItem; canPlan: boolean }) {
  const t = useTranslations('workOrders.customerSites');
  const tl = useTranslations('workOrders.list');
  const day = useDay();
  return (
    <li className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center">
      <Link href={`/work-orders/${w.id}`} className="min-w-0 flex-1 text-sm">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-mono font-medium">{w.number}</span>
          <WorkOrderTypeBadge type={w.type} />
          <WorkOrderPriorityBadge priority={w.priority} />
          <WorkOrderStatusBadge status={w.status} holdReason={w.holdReason} />
        </span>
        <span className="mt-0.5 block truncate text-[13px] text-muted">
          {[w.title || null, w.building.name, w.plannedStart ? tl('planned', { start: day(w.plannedStart), end: day(w.plannedEnd) }) : tl('notPlanned')].filter(Boolean).join(' · ')}
        </span>
      </Link>
      {canPlan && w.status === 'TO_PLAN' && (
        <LinkButton href={`/work-orders/${w.id}?open=plan`} size="sm" className="h-11 shrink-0 sm:h-9">
          <CalendarRange className="size-4" aria-hidden />
          {t('plan')}
        </LinkButton>
      )}
    </li>
  );
}

/** Cari kartı: "Aktif şantiyeler" (açık iş emirleri) veya "Tamamlanan şantiyeler" (tamamlanan + teslim edilen). */
export function CustomerSitesCard({ customerId, done = false }: { customerId: string; done?: boolean }) {
  const t = useTranslations('workOrders.customerSites');
  const can = useCan();
  const q = useQuery({
    queryKey: ['work-orders', 'customer', customerId, done],
    queryFn: () => api<WorkOrderPage>(`/work-orders?customerId=${customerId}&view=${done ? 'done' : 'active'}&limit=50`),
  });
  const items = q.data?.items ?? [];
  return (
    <Card data-testid={done ? 'customer-done-sites' : 'customer-active-sites'}>
      <CardHeader
        icon={<HardHat />}
        title={t(done ? 'doneTitle' : 'activeTitle')}
        summary={q.data ? t('count', { count: items.length }) : undefined}
      />
      {items.length ? (
        <ul className="divide-y divide-line">
          {items.map((w) => (
            <SiteRow key={w.id} w={w} canPlan={can('workorder.manage')} />
          ))}
        </ul>
      ) : (
        <p className="px-5 py-4 text-sm text-muted">{q.isLoading ? '…' : t(done ? 'doneEmpty' : 'activeEmpty')}</p>
      )}
    </Card>
  );
}
