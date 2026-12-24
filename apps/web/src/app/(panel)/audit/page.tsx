'use client';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ChevronDown, History } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { Suspense, useDeferredValue, useState } from 'react';
import { ExportButton } from '@/components/reports/parts';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { LoadError } from '@/components/ui/load-error';
import { Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useDate } from '@/lib/format';
import type { AuditRow, Page } from '@/lib/types';
import { useAuditActionText } from '@/lib/audit-text';
import { useFiltersInUrl } from '@/lib/url-filters';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const dayParam = (v: string | null) => (v && DAY.test(v) ? v : '');

/** Kayıt içeriğinde yazan belge numarası ya da kod (satırda gösterilir). */
function recordNumber(r: AuditRow): string | null {
  for (const v of [r.after, r.before]) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const n = (v as Record<string, unknown>).number ?? (v as Record<string, unknown>).code;
      if (typeof n === 'string' && n) return n;
    }
  }
  return null;
}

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
    <dl className="grid gap-2 text-[0.8125rem]">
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

function AuditList() {
  const t = useTranslations('audit');
  const tf = useTranslations('audit.filters');
  const actionText = useAuditActionText();
  const d = useDate();
  // Ar-Ge tur 7: kişi, tarih aralığı ve kayıt numarası süzgeçleri; adreste kalır (bağlantı paylaşılınca aynı süzgeç).
  const params = useSearchParams();
  const [userId, setUserId] = useState(() => (UUID.test(params.get('userId') ?? '') ? params.get('userId')! : ''));
  const [from, setFrom] = useState(() => dayParam(params.get('from')));
  const [to, setTo] = useState(() => dayParam(params.get('to')));
  const [numberText, setNumberText] = useState(params.get('number') ?? '');
  const number = useDeferredValue(numberText.trim());
  const filters = new URLSearchParams();
  if (userId) filters.set('userId', userId);
  if (from) filters.set('from', from);
  if (to) filters.set('to', to);
  if (number) filters.set('number', number);
  useFiltersInUrl(filters);
  const qs = filters.toString();
  const badRange = !!from && !!to && from > to;
  const people = useQuery({ queryKey: ['audit', 'people'], queryFn: () => api<{ id: string; name: string; archived: boolean }[]>('/audit-logs/people'), staleTime: 60_000 });
  const list = useInfiniteQuery({
    queryKey: ['audit', qs],
    queryFn: ({ pageParam }) => api<Page<AuditRow>>(`/audit-logs?limit=50${qs ? `&${qs}` : ''}${pageParam ? `&cursor=${pageParam}` : ''}`),
    initialPageParam: '',
    getNextPageParam: (l) => l.nextCursor ?? undefined,
    enabled: !badRange,
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const filtered = !!qs;
  const clear = () => {
    setUserId('');
    setFrom('');
    setTo('');
    setNumberText('');
  };
  return (
    <div>
      <PageHeader icon={<History />} title={t('title')} description={t('description')} actions={<ExportButton reportKey="audit" query={() => qs} disabled={badRange} />} />
      <Card>
        <div className="grid gap-3 border-b border-line p-3 sm:grid-cols-2 lg:grid-cols-[1fr_auto_auto_1fr_auto] lg:items-end">
          <Field label={tf('person')}>
            {(id, desc) => (
              <Select id={id} aria-describedby={desc} value={userId} onChange={(e) => setUserId(e.target.value)}>
                <option value="">{tf('allPeople')}</option>
                {(people.data ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.archived ? tf('archivedPerson', { name: p.name }) : p.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={tf('from')}>
            {(id, desc) => <Input id={id} aria-describedby={desc} type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />}
          </Field>
          <Field label={tf('to')} error={badRange ? 'errors.date_range' : undefined}>
            {(id, desc) => <Input id={id} aria-describedby={desc} type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />}
          </Field>
          <Field label={tf('number')} hint={tf('numberHint')}>
            {(id, desc) => <Input id={id} aria-describedby={desc} value={numberText} onChange={(e) => setNumberText(e.target.value)} placeholder={tf('numberPlaceholder')} autoComplete="off" />}
          </Field>
          {filtered && (
            <Button variant="ghost" onClick={clear}>
              {tf('clear')}
            </Button>
          )}
        </div>
        {list.isError ? (
          <LoadError error={list.error} retrying={list.isRefetching} onRetry={() => list.refetch()} />
        ) : list.isLoading ? (
          <div className="p-4">
            <Skeleton className="h-40" />
          </div>
        ) : !rows.length ? (
          <EmptyState icon={<History className="size-8" />} title={filtered ? tf('empty') : t('empty')} />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.id}>
                <details className="group">
                  <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 hover:bg-canvas/60 [&::-webkit-details-marker]:hidden">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">{actionText(r.action)}</p>
                      <p className="text-[0.8125rem] text-muted">
                        {r.userName ?? t('system')} · {d.dateTime(r.createdAt)}
                        {recordNumber(r) && (
                          <>
                            {' · '}
                            <span className="ltr-nums">{recordNumber(r)}</span>
                          </>
                        )}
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

export default function AuditPage() {
  return (
    <Suspense>
      <AuditList />
    </Suspense>
  );
}
