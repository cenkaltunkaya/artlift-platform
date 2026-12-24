'use client';
import { LIST_CAP } from '@artlift/shared';
import { ListCapNote } from '@/components/list-cap-note';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, FileText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { QuoteStatusBadge } from '@/components/quotes/badges';
import { Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useDay, type PortalQuote } from '@/lib/quotes';
import { LoadError } from '@/components/ui/load-error';

type PortalQuoteItem = Omit<PortalQuote, 'lines' | 'terms'>;

/** Bina yöneticisinin teklifleri: cevap bekleyenler üstte. */
export default function PortalQuotesPage() {
  const t = useTranslations('portalQuotes');
  const tt = useTranslations('quotes.type');
  const day = useDay();
  const q = useQuery({ queryKey: ['portal', 'quotes'], queryFn: () => api<PortalQuoteItem[]>('/portal/quotes') });
  const rows = [...(q.data ?? [])].sort((a, b) => Number(b.canDecide) - Number(a.canDecide));
  return (
    <div>
      <PageHeader title={t('title')} description={t('description')} />
      <Card>
        {q.isError && q.data && <LoadError compact error={q.error} retrying={q.isFetching} onRetry={() => q.refetch()} />}
        {q.isLoading ? (
          <div className="flex flex-col gap-3 p-4">
            {Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </div>
        ) : q.isError && !q.data ? (
          <LoadError error={q.error} retrying={q.isFetching} onRetry={() => q.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState icon={<FileText className="size-8" />} title={t('empty')} description={t('emptyText')} />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.id}>
                <Link href={`/portal/quotes/${r.id}`} className="flex items-center gap-3 px-4 py-4 active:bg-canvas sm:px-5">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{r.title || tt(r.type)}</span>
                    <span className="block truncate text-[13px] text-muted">
                      <span className="font-mono">{r.displayNumber}</span> · {r.building?.name ?? r.customer.name}
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-muted">
                      {r.canDecide ? <span className="font-medium text-brand">{t('awaiting', { date: day(r.validUntil) })}</span> : <QuoteStatusBadge status={r.status} portal />}
                    </span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}
        <ListCapNote count={q.data?.length} cap={LIST_CAP.portalQuotes} />
      </Card>
    </div>
  );
}
