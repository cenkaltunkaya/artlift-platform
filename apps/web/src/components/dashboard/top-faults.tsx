'use client';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, ChevronRight, Siren } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { QueryPending } from '@/components/ui/load-error';
import { Badge, Card, CardHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { faultListHref, type FaultTop } from '@/lib/fault-stats';
import { useDay } from '@/lib/quotes';

/**
 * Ek istekler 1 — B.2 ana sayfa kartı "En çok arıza yapan asansörler": son 3 ayın ilk 5'i. İptaller ve kullanıcı
 * hatası sayılmaz (kullanıcı hatası "Tümünü göster" sayfasında ayrı sütundadır). Satır o asansörün o dönemdeki arıza
 * listesini açar; sayı listedekiyle aynıdır. Arıza görme yetkisi gerekir (teknisyende yok).
 */
export function TopFaultsCard() {
  const t = useTranslations('faultStats.card');
  const day = useDay();
  const q = useQuery({
    queryKey: ['fault-stats', 'top'],
    queryFn: () => api<FaultTop>('/faults/stats/top?period=3m'),
    staleTime: 60_000,
  });
  const data = q.data;
  return (
    <Card className="min-w-0" data-testid="top-faults">
      <CardHeader
        icon={<BarChart3 />}
        title={t('title')}
        description={
          data ? t('period', { from: day(data.period.from), to: day(data.period.to) }) : t('periodShort')
        }
      />
      {!data ? (
        <QueryPending queries={[q]}>
          <Skeleton className="m-5 h-40" />
        </QueryPending>
      ) : data.items.length === 0 ? (
        <p className="px-5 py-6 text-sm text-muted">{t('empty')}</p>
      ) : (
        <ol className="divide-y divide-line">
          {data.items.map((r) => (
            <li key={r.elevator.id}>
              <Link
                href={faultListHref(r.elevator.id, data.period)}
                className="flex min-h-14 items-center gap-3 px-5 py-2.5 hover:bg-canvas"
              >
                <span
                  aria-hidden
                  className="flex size-7 shrink-0 items-center justify-center rounded-full bg-canvas text-xs font-semibold text-muted ring-1 ring-line"
                >
                  {r.rank}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {r.building.name} – {r.elevator.name}
                  </span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-xs text-muted">{r.elevator.code}</span>
                    {r.trapped > 0 && (
                      <Badge tone="danger" className="h-5 px-1.5">
                        <Siren className="size-3" aria-hidden />
                        {t('trapped', { count: r.trapped })}
                      </Badge>
                    )}
                    {r.open > 0 && (
                      <Badge tone="warning" className="h-5 px-1.5">
                        {t('open')}
                      </Badge>
                    )}
                  </span>
                </span>
                <span className="text-end">
                  <span className="block text-lg leading-tight font-semibold tabular-nums">{r.total}</span>
                  <span className="block text-[11px] text-muted">{t('faults')}</span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
              </Link>
            </li>
          ))}
        </ol>
      )}
      <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-3">
        <span className="text-xs text-muted">{t('rule')}</span>
        <Link
          href="/faults/stats"
          className="inline-flex shrink-0 items-center gap-1 tap-44 text-sm font-medium text-brand hover:underline"
        >
          {t('showAll')}
          <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
        </Link>
      </div>
    </Card>
  );
}
