'use client';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ChevronDown, History } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useDate } from '@/lib/format';
import type { AuditRow, Page } from '@/lib/types';
import { useAuditActionText } from '@/lib/audit-text';

/** Önce/sonra farkını alan bazında listeler. */
function Diff({ before, after }: { before: unknown; after: unknown }) {
  const t = useTranslations('audit');
  const b = (before ?? {}) as Record<string, unknown>;
  const a = (after ?? {}) as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter(
    (k) => !['version', 'updatedAt', 'createdAt', 'tenantId', 'id'].includes(k) && JSON.stringify(b[k]) !== JSON.stringify(a[k]),
  );
  if (!keys.length) return <p className="text-sm text-muted">{t('noDiff')}</p>;
  const show = (v: unknown) => (v === undefined || v === null || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));
  return (
    <dl className="grid gap-2 text-[13px]">
      {keys.map((k) => (
        <div key={k} className="grid gap-1 rounded-lg bg-canvas p-2.5 sm:grid-cols-[10rem_1fr_1fr] sm:gap-3">
          <dt className="font-medium">{k}</dt>
          <dd className="break-all text-danger line-through decoration-danger/40">{show(b[k])}</dd>
          <dd className="break-all text-success">{show(a[k])}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function AuditPage() {
  const t = useTranslations('audit');
  const actionText = useAuditActionText();
  const d = useDate();
  const list = useInfiniteQuery({
    queryKey: ['audit'],
    queryFn: ({ pageParam }) => api<Page<AuditRow>>(`/audit-logs?limit=50${pageParam ? `&cursor=${pageParam}` : ''}`),
    initialPageParam: '',
    getNextPageParam: (l) => l.nextCursor ?? undefined,
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div>
      <PageHeader icon={<History />} title={t('title')} description={t('description')} />
      <Card>
        {list.isLoading ? (
          <div className="p-4">
            <Skeleton className="h-40" />
          </div>
        ) : !rows.length ? (
          <EmptyState icon={<History className="size-8" />} title={t('empty')} />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.id}>
                <details className="group">
                  <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 hover:bg-canvas/60 [&::-webkit-details-marker]:hidden">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">{actionText(r.action)}</p>
                      <p className="text-[13px] text-muted">
                        {r.userName ?? t('system')} · {d.dateTime(r.createdAt)}
                        {r.ip && (
                          <>
                            {' · '}
                            <span className="ltr-nums">{r.ip}</span>
                          </>
                        )}
                      </p>
                    </div>
                    <ChevronDown className="size-4 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
                  </summary>
                  <div className="px-4 pb-4">
                    <Diff before={r.before} after={r.after} />
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
        {list.hasNextPage && (
          <div className="border-t border-line p-3 text-center">
            <Button variant="ghost" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
              {t('loadMore')}
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}
