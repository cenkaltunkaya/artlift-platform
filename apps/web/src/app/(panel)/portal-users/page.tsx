'use client';
import { useQuery } from '@tanstack/react-query';
import { Search, UsersRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useDeferredValue, useState } from 'react';
import { CustomerUserList } from '@/components/portal/user-list';
import { ListBar } from '@/components/ui/list-bar';
import { Input } from '@/components/ui/field';
import { ClearSearch } from '@/components/ui/clear-search';
import { Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import type { CustomerUser } from '@/lib/portal';
import { useSearchInUrl } from '@/lib/url-filters';

const TABS = ['PENDING', 'ACTIVE', 'INACTIVE'] as const;

/** Ofis: müşteri portalı kullanıcıları (onay bekleyen yöneticiler, yöneticisi olmayan binaların kayıtları). */
export default function PortalUsersPage() {
  const t = useTranslations('portalUsers');
  // Genel aramadan gelen bağlantı sekmeyi de taşır (?tab=ACTIVE&q=...); yoksa "Onay bekleyen" açılır.
  const initialTab = useSearchParams().get('tab');
  const [tab, setTab] = useState<(typeof TABS)[number]>(TABS.find((k) => k === initialTab) ?? 'PENDING');
  const [q, setQ] = useSearchInUrl();
  const query = useDeferredValue(q.trim());
  const key = ['customer-users', tab, query];
  const list = useQuery({ queryKey: key, queryFn: () => api<CustomerUser[]>(`/customer-users?status=${tab}${query ? `&q=${encodeURIComponent(query)}` : ''}`) });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader icon={<UsersRound />} title={t('title')} description={t('description')} />
      <Card>
        <ListBar className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <div className="flex gap-1 rounded-lg bg-canvas p-1" role="tablist">
            {TABS.map((k) => (
              <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn('h-8 rounded-md px-3 text-sm font-medium', tab === k ? 'bg-surface shadow-sm' : 'text-muted')}>
                {t(`tab.${k}`)}
              </button>
            ))}
          </div>
          <div className="relative min-w-52 flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search')} aria-label={t('search')} className="h-9 ps-9" />
          </div>
        </ListBar>
        {list.data ? (
          <CustomerUserList
            users={list.data}
            canDeactivate
            queryKey={key}
            empty={
              <EmptyState
                icon={<UsersRound />}
                title={query ? t('emptySearch') : t(`empty${tab}`)}
                description={query ? undefined : t('emptyHint')}
                action={query ? <ClearSearch onClear={() => setQ('')} /> : undefined}
              />
            }
          />
        ) : <Skeleton className="m-5 h-32" />}
      </Card>
    </div>
  );
}
