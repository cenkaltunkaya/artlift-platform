'use client';
import { useQuery } from '@tanstack/react-query';
import { CalendarOff, ChevronRight, FileWarning, IdCard, Search, Users } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { Input } from '@/components/ui/field';
import { Badge, Card, EmptyState, PageHeader, Skeleton, StatTile, StatTileRow } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { fullName } from '@/lib/format';
import { Avatar } from '@/components/ui/avatar';
import type { StaffListRow } from '@/lib/staff';
import { StaffTabs } from '@/components/section-tabs';

/** Personel kartları listesi: bugün izinde olanlar ve süresi geçmiş belgesi olanlar bir bakışta. */
export default function StaffListPage() {
  const t = useTranslations('hr.staff');
  const [archived, setArchived] = useState(false);
  const [q, setQ] = useState('');
  const list = useQuery({
    queryKey: ['staff', 'list', archived],
    queryFn: () => api<StaffListRow[]>(`/staff?archived=${archived}`),
  });
  const rows = (list.data ?? []).filter(
    (r) => !q.trim() || fullName(r).toLocaleLowerCase('tr').includes(q.trim().toLocaleLowerCase('tr')),
  );
  const onLeave = list.data?.filter((r) => r.onLeaveToday).length ?? 0;
  const expired = list.data?.filter((r) => r.expiredDocuments > 0).length ?? 0;
  return (
    <div className="flex flex-col gap-6">
      <StaffTabs />
      <PageHeader icon={<IdCard />} title={t('title')} description={t('description')} />
      <StatTileRow className="sm:grid-cols-3">
        <StatTile icon={<Users />} label={t('count')} value={list.data?.length ?? '–'} />
        <StatTile icon={<CalendarOff />} label={t('onLeaveToday')} value={onLeave} tone="warning" />
        <StatTile
          icon={<FileWarning />}
          label={t('expiredDocs')}
          value={expired}
          tone="danger"
          alert={expired > 0}
        />
      </StatTileRow>
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <div className="relative min-w-48 flex-1">
            <Search
              className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted"
              aria-hidden
            />
            <Input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t('search')}
              aria-label={t('search')}
              className="h-9 ps-9"
            />
          </div>
          <div role="tablist" className="flex gap-1 rounded-lg bg-canvas p-1">
            {[false, true].map((a) => (
              <button
                key={String(a)}
                role="tab"
                aria-selected={archived === a}
                onClick={() => setArchived(a)}
                className={`h-8 rounded-md px-3 text-sm font-medium ${archived === a ? 'bg-surface shadow-sm' : 'text-muted'}`}
              >
                {a ? t('archived') : t('active')}
              </button>
            ))}
          </div>
        </div>
        {list.isLoading ? (
          <Skeleton className="m-4 h-40" />
        ) : !rows.length ? (
          <EmptyState icon={<Users />} title={t('empty')} />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.id}>
                <Link href={`/staff/${r.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-canvas">
                  <Avatar user={r} size="md" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{fullName(r)}</span>
                    <span className="block truncate text-[13px] text-muted">
                      {r.profile?.jobTitle || (r.profile ? '' : t('noProfile'))}
                    </span>
                  </span>
                  <span className="flex flex-wrap justify-end gap-1">
                    {r.onLeaveToday && <Badge tone="warning">{t('onLeaveBadge')}</Badge>}
                    {r.expiredDocuments > 0 && (
                      <Badge tone="danger">{t('expiredBadge', { count: r.expiredDocuments })}</Badge>
                    )}
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
