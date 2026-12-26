'use client';
import type { QuoteStatus, RedLabelStage, WorkOrderStatus } from '@artlift/shared';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { FilePlus2, Tag } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { RedLabelBadge } from '@/components/inspections/badges';
import { LinkButton } from '@/components/ui/button';
import { LoadError } from '@/components/ui/load-error';
import { Badge, EmptyState, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import type { RedLabel } from '@/lib/inspections';
import { useDay } from '@/lib/quotes';
import { useCan } from '@/lib/session';

type Row = {
  elevator: { id: string; code: string; name: string };
  building: { id: string; name: string };
  customer: { id: string; name: string };
  redLabel: RedLabel;
  stage: RedLabelStage;
  quote: { id: string; displayNumber: string; status: QuoteStatus } | null;
  workOrder: { id: string; number: string; status: WorkOrderStatus; plannedStart: string | null; plannedEnd: string | null } | null;
};
type RedLabels = { items: Row[] };

export const useRedLabels = () => useQuery({ queryKey: ['quotes', 'red-labels'], queryFn: () => api<RedLabels>('/quotes/red-labels') });

/** Teklif verilmemiş ya da teklifi düşmüş asansör: takipsiz kalan iş. */
const NEEDS_QUOTE: RedLabelStage[] = ['NO_QUOTE', 'QUOTE_REJECTED', 'QUOTE_CANCELLED'];
const toneOf = (s: RedLabelStage) => (NEEDS_QUOTE.includes(s) ? 'danger' : s === 'WORK_IN_PROGRESS' || s === 'WORK_DONE' ? 'success' : s === 'WORK_ON_HOLD' ? 'warning' : 'neutral');

/** Teklif takip > Kırmızı etiket (docs/01 "Kırmızı etiket 60 gün takibi"): son tarihi en yakın asansör üstte. */
export function RedLabelList({ list, query }: { list: UseQueryResult<RedLabels>; query: string }) {
  const t = useTranslations('quotes.redLabel');
  const tl = useTranslations('quotes.list');
  const day = useDay();
  const can = useCan();
  if (list.isLoading) return <Skeleton className="m-4 h-24" />;
  if (!list.data) return <LoadError error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />;
  const words = query.toLocaleLowerCase('tr').split(/\s+/).filter(Boolean);
  const rows = list.data.items.filter((r) => {
    const text = [r.customer.name, r.building.name, r.elevator.code, r.elevator.name, r.quote?.displayNumber, r.workOrder?.number].join(' ').toLocaleLowerCase('tr');
    return words.every((w) => text.includes(w));
  });
  if (!rows.length) return <EmptyState icon={<Tag className="size-8" />} title={words.length ? tl('emptySearch') : t('empty')} />;
  return (
    <ul className="divide-y divide-line" aria-label={t('title')}>
      {rows.map((r) => {
        const href = r.workOrder ? `/work-orders/${r.workOrder.id}` : r.quote ? `/quotes/${r.quote.id}` : `/elevators/${r.elevator.id}`;
        const refNo = r.workOrder?.number ?? r.quote?.displayNumber;
        return (
          <li key={r.elevator.id} data-testid="red-label-row" className="flex flex-col gap-3 px-4 py-3 hover:bg-canvas/60 sm:flex-row sm:items-center">
            <Link href={href} className="min-w-0 flex-1">
              <span className="block font-medium">{r.customer.name}</span>
              <span className="block text-note text-muted">{[r.building.name, `${r.elevator.code} ${r.elevator.name}`.trim()].join(' · ')}</span>
              <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <RedLabelBadge redLabel={r.redLabel} />
                <Badge tone={toneOf(r.stage)}>{t(`stage.${r.stage}`)}</Badge>
              </span>
              <span className="mt-1 block text-note text-muted">
                {[
                  r.redLabel.fixDeadline ? t('deadline', { date: day(r.redLabel.fixDeadline) }) : t('noDeadline'),
                  refNo,
                  r.workOrder?.plannedEnd ? t('plannedEnd', { date: day(r.workOrder.plannedEnd) }) : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </Link>
            {NEEDS_QUOTE.includes(r.stage) && can('quote.create') && (
              <LinkButton href={`/quotes/new?type=REVISION&customer=${r.customer.id}&building=${r.building.id}&elevator=${r.elevator.id}`} className="h-11 shrink-0 sm:h-9">
                <FilePlus2 className="size-4" aria-hidden />
                {t('prepare')}
              </LinkButton>
            )}
          </li>
        );
      })}
    </ul>
  );
}
