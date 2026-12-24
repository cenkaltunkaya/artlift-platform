'use client';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCcw, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { toast } from 'sonner';
import { DELETABLE_TYPES, type DeletableType } from '@artlift/shared';
import { Button } from '@/components/ui/button';
import { Field, Select } from '@/components/ui/field';
import { LoadError } from '@/components/ui/load-error';
import { Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { FilterBar } from '@/components/ui/mobile-filters';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName, useDate } from '@/lib/format';
import type { Page } from '@/lib/types';
import { useFiltersInUrl } from '@/lib/url-filters';

type DeletedRow = {
  type: DeletableType;
  id: string;
  number: string;
  title: string;
  deletedAt: string;
  deletedBy: { id: string; firstName: string; lastName: string } | null;
  canRestore: boolean;
};

/** Ayrıntı sayfası ve geri getirme ucu (API yolu) türe göre. Ayrıntı sayfası olmayan türde bağlantı yok. */
const ROUTES: Record<DeletableType, { href: ((id: string) => string) | null; api: (id: string) => string }> = {
  quote: { href: (id) => `/quotes/${id}`, api: (id) => `/quotes/${id}` },
  work_order: { href: (id) => `/work-orders/${id}`, api: (id) => `/work-orders/${id}` },
  fault: { href: (id) => `/faults/${id}`, api: (id) => `/faults/${id}` },
  maintenance: { href: (id) => `/maintenance/${id}`, api: (id) => `/maintenance/${id}` },
  part_request: { href: (id) => `/part-requests/${id}`, api: (id) => `/fault-part-requests/${id}` },
  stock_movement: { href: (id) => `/stock/movements/${id}`, api: (id) => `/stock/movements/${id}` },
  payment: { href: (id) => `/account/payments/${id}`, api: (id) => `/payments/${id}` },
  account_entry: { href: (id) => `/account/entries/${id}`, api: (id) => `/account/entries/${id}` },
  advance: { href: (id) => `/advances/${id}`, api: (id) => `/advances/${id}` },
  expense: { href: (id) => `/expenses/${id}`, api: (id) => `/expenses/${id}` },
  inspection_appointment: { href: (id) => `/inspections/appointments/${id}`, api: (id) => `/inspections/appointments/${id}` },
  task: { href: (id) => `/tasks?task=${id}`, api: (id) => `/tasks/${id}` },
};

const isType = (v: string | null): v is DeletableType => !!v && (DELETABLE_TYPES as readonly string[]).includes(v);

function DeletedList() {
  const t = useTranslations('deleted');
  const d = useDate();
  const errorText = useErrorText();
  const qc = useQueryClient();
  const params = useSearchParams();
  const [type, setType] = useState<DeletableType | ''>(() => (isType(params.get('type')) ? (params.get('type') as DeletableType) : ''));
  const [busy, setBusy] = useState<string | null>(null);
  const filters = new URLSearchParams();
  if (type) filters.set('type', type);
  useFiltersInUrl(filters);
  const qs = filters.toString();
  const list = useInfiniteQuery({
    queryKey: ['deleted-records', qs],
    queryFn: ({ pageParam }) => api<Page<DeletedRow>>(`/deleted-records?limit=50${qs ? `&${qs}` : ''}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`),
    initialPageParam: '',
    getNextPageParam: (l) => l.nextCursor ?? undefined,
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const restore = async (r: DeletedRow) => {
    setBusy(r.id);
    try {
      await post(`${ROUTES[r.type].api(r.id)}/restore`);
      await qc.invalidateQueries();
      toast.success(t('restoredToast'));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  const typeSelect = (
    <Field label={t('type')}>
      {(id, desc) => (
        <Select id={id} aria-describedby={desc} value={type} onChange={(e) => setType(isType(e.target.value) ? e.target.value : '')} data-testid="deleted-type">
          <option value="">{t('allTypes')}</option>
          {DELETABLE_TYPES.map((k) => (
            <option key={k} value={k}>
              {t(`types.${k}`)}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );
  return (
    <div>
      <PageHeader icon={<Trash2 />} title={t('title')} description={t('description')} />
      <Card>
        <FilterBar
          desktop={<div className="grid gap-3 border-b border-line p-3 sm:grid-cols-[minmax(0,18rem)]">{typeSelect}</div>}
          chips={type ? [{ key: 'type', label: t(`types.${type}`), onRemove: () => setType('') }] : []}
          onClear={() => setType('')}
        >
          {typeSelect}
        </FilterBar>
        {list.isError ? (
          <LoadError error={list.error} retrying={list.isRefetching} onRetry={() => list.refetch()} />
        ) : list.isLoading ? (
          <div className="p-4">
            <Skeleton className="h-40" />
          </div>
        ) : !rows.length ? (
          <EmptyState icon={<Trash2 className="size-8" />} title={type ? t('emptyFiltered') : t('empty')} />
        ) : (
          <ul className="divide-y divide-line" data-testid="deleted-list">
            {rows.map((r) => {
              const href = ROUTES[r.type].href?.(r.id);
              return (
                <li key={`${r.type}:${r.id}`} className="flex flex-wrap items-center gap-3 px-4 py-3" data-testid="deleted-row">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">
                      <span className="text-muted">{t(`types.${r.type}`)}</span>
                      {' · '}
                      {href ? (
                        <Link href={href} className="ltr-nums text-brand hover:underline">
                          {r.number}
                        </Link>
                      ) : (
                        <span className="ltr-nums">{r.number}</span>
                      )}
                    </p>
                    {r.title && <p className="truncate text-[0.8125rem] text-ink">{r.title}</p>}
                    <p className="text-[0.8125rem] text-muted">{t('deletedBy', { who: r.deletedBy ? fullName(r.deletedBy) : t('someone'), when: d.dateTime(r.deletedAt) })}</p>
                  </div>
                  {r.canRestore && (
                    <Button size="sm" variant="secondary" loading={busy === r.id} onClick={() => restore(r)}>
                      <RotateCcw className="size-4" aria-hidden />
                      {t('restore')}
                    </Button>
                  )}
                </li>
              );
            })}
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

export default function DeletedPage() {
  return (
    <Suspense>
      <DeletedList />
    </Suspense>
  );
}
