'use client';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { BellOff, BellRing, ChevronRight, Plus, Search, ShieldCheck, Smartphone, Users } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useDeferredValue, useState } from 'react';
import { ListBar } from '@/components/ui/list-bar';
import { Button, LinkButton } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { Card, EmptyState, PageHeader, Skeleton, ActionsTh } from '@/components/ui/misc';
import { UserStatusBadge } from '@/components/users/status-badge';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { MobileTabSelect } from '@/components/ui/mobile-filters';
import { formatPhone, fullName, useDate } from '@/lib/format';
import { Avatar } from '@/components/ui/avatar';
import { useCan } from '@/lib/session';
import { userHref } from '@/lib/staff';
import type { PushSummaryRow } from '@/lib/messages';
import type { Page, User } from '@/lib/types';
import { LoadError } from '@/components/ui/load-error';
import { BackLink } from '@/components/registry/back-link';
import { useSearchInUrl } from '@/lib/url-filters';

/** Anlık bildirim açık/kapalı göstergesi (yalnızca personel; portal kullanıcılarında push yok). */
function PushIndicator({ user, push }: { user: User; push: Map<string, PushSummaryRow> | null }) {
  const t = useTranslations('users.push');
  if (!push || !user.roleAssignments.some((r) => r.role.side === 'COMPANY') || user.status !== 'ACTIVE') return null;
  const row = push.get(user.id);
  // Aşama 14: web aboneliği veya uygulama bildirimi açık olan cihaz.
  const on = !!row && (row.subscriptions > 0 || row.app?.pushStatus === 'ON');
  const pending = row?.app?.pendingCount ?? 0;
  return (
    <>
      {on ? (
        <span title={t('on')} className="inline-flex text-success">
          <BellRing className="size-4" aria-hidden />
          <span className="sr-only">{t('on')}</span>
        </span>
      ) : (
        <span title={t('off')} className="inline-flex text-muted/70">
          <BellOff className="size-4" aria-hidden />
          <span className="sr-only">{t('off')}</span>
        </span>
      )}
      {pending > 0 && (
        <span title={t('pending', { count: pending })} className="inline-flex items-center gap-0.5 rounded-md bg-warning-soft px-1 text-xs font-semibold text-warning tabular-nums">
          <Smartphone className="size-3.5" aria-hidden />
          <span aria-hidden>{pending}</span>
          <span className="sr-only">{t('pending', { count: pending })}</span>
        </span>
      )}
    </>
  );
}

const STATUSES = ['ACTIVE', 'PENDING', 'INACTIVE', 'ALL'] as const;

export default function UsersPage() {
  const t = useTranslations('users');
  const tn = useTranslations('nav');
  const can = useCan();
  const d = useDate();
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('ACTIVE');
  const [q, setQ] = useSearchInUrl();
  const query = useDeferredValue(q.trim());

  const list = useInfiniteQuery({
    queryKey: ['users', status, query],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ status, limit: '25' });
      if (query) p.set('q', query);
      if (pageParam) p.set('cursor', pageParam);
      return api<Page<User>>(`/users?${p}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const pushQ = useQuery({ queryKey: ['push-subscriptions', 'summary'], queryFn: () => api<PushSummaryRow[]>('/push-subscriptions/summary'), staleTime: 60_000 });
  const push = pushQ.data ? new Map(pushQ.data.map((r) => [r.userId, r])) : null;

  return (
    <div>
      {/* urun-30: günlük liste Personel sayfasıdır; burası bütün giriş hesapları (portal ve onay bekleyenler dahil). */}
      {can('staff.read') && <BackLink href="/staff">{tn('users')}</BackLink>}
      <PageHeader
        icon={<Users />}
        title={t('allTitle')}
        description={t('allDescription')}
        actions={
          <>
            <LinkButton href="/users/phones" variant="secondary">
              <Smartphone className="size-4" aria-hidden />
              {t('phones.button')}
            </LinkButton>
            {can('user.create') && (
              <LinkButton href="/users/new">
                <Plus className="size-4" aria-hidden />
                {t('new')}
              </LinkButton>
            )}
          </>
        }
      />

      <Card>
        <ListBar className="flex items-center gap-2 border-b border-line p-3 lg:justify-between lg:gap-3">
          <MobileTabSelect label={t('filterStatus')} value={status} onChange={setStatus} tabs={STATUSES.map((s) => ({ key: s, label: t(`filter.${s}`) }))} />
          <div role="tablist" aria-label={t('filterStatus')} className="flex gap-1 overflow-x-auto rounded-lg bg-canvas p-1 max-lg:hidden">
            {STATUSES.map((s) => (
              <button
                key={s}
                role="tab"
                aria-selected={status === s}
                onClick={() => setStatus(s)}
                className={cn(
                  'h-8 shrink-0 rounded-md px-3 text-sm font-medium',
                  status === s ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink',
                )}
              >
                {t(`filter.${s}`)}
              </button>
            ))}
          </div>
          <div className="relative min-w-0 flex-1 lg:w-72 lg:flex-none">
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search')} aria-label={t('search')} className="ps-9" type="search" />
          </div>
        </ListBar>

        {list.isError && list.data && <LoadError compact error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />}
        {list.isLoading ? (
          <div className="flex flex-col gap-3 p-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : list.isError && !list.data ? (
          <LoadError error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState icon={<Users className="size-8" />} title={query ? t('emptySearch') : t('empty')} />
        ) : (
          <>
            {/* Masaüstü: tablo */}
            <table className="hidden w-full text-sm md:table">
              <thead>
                <tr className="border-b border-line text-start text-xs text-muted">
                  <th className="px-4 py-2.5 text-start font-medium">{t('col.name')}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{t('col.phone')}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{t('col.roles')}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{t('col.lastLogin')}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{t('col.status')}</th>
                  <ActionsTh className="w-8" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((u) => (
                  <tr key={u.id} className="group relative hover:bg-canvas/60">
                    <td className="px-4 py-3">
                      <Link href={userHref(u, can('staff.read'))} className="flex items-center gap-3 font-medium after:absolute after:inset-0">
                        <Avatar user={u} />
                        <span className="flex items-center gap-1.5">
                          {fullName(u)}
                          {u.totpEnabled && <ShieldCheck className="size-3.5 text-success" aria-label={t('twoFactorOn')} />}
                          <PushIndicator user={u} push={push} />
                        </span>
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-muted">
                      <span className="ltr-nums">{formatPhone(u.phone)}</span>
                    </td>
                    <td className="px-4 py-3 text-muted">{u.roleAssignments.map((r) => r.role.name).join(', ')}</td>
                    <td className="px-4 py-3 text-muted">{u.lastLoginAt ? d.dateTime(u.lastLoginAt) : t('neverLoggedIn')}</td>
                    <td className="px-4 py-3">
                      <UserStatusBadge status={u.status} />
                    </td>
                    <td className="pe-3 text-muted">
                      <ChevronRight className="size-4" aria-hidden />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {/* Mobil: kartlar */}
            <ul className="divide-y divide-line md:hidden">
              {rows.map((u) => (
                <li key={u.id}>
                  <Link href={userHref(u, can('staff.read'))} className="flex items-center gap-3 px-4 py-3 active:bg-canvas">
                    <Avatar user={u} size="lg" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 font-medium">
                        <span className="truncate">{fullName(u)}</span>
                        <PushIndicator user={u} push={push} />
                      </span>
                      <span className="block truncate text-sm text-muted">{u.roleAssignments.map((r) => r.role.name).join(', ')}</span>
                      <span className="ltr-nums block text-sm text-muted">{formatPhone(u.phone)}</span>
                    </span>
                    <UserStatusBadge status={u.status} />
                  </Link>
                </li>
              ))}
            </ul>
            {list.hasNextPage && (
              <div className="border-t border-line p-3 text-center">
                <Button variant="ghost" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
                  {t('loadMore')}
                </Button>
              </div>
            )}
          </>
        )}
      </Card>
    </div>
  );
}
