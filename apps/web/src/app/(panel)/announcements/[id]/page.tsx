'use client';
import { useQuery } from '@tanstack/react-query';
import { CheckCheck, Megaphone } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { AnnouncementCard } from '@/components/messages/announcement-card';
import { BackLink } from '@/components/registry/back-link';
import { Badge, Card, CardHeader, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { LoadError } from '@/components/ui/load-error';
import { api } from '@/lib/api';
import type { AnnouncementDetail } from '@/lib/announcements';
import { useDate } from '@/lib/format';

type Filter = 'all' | 'read' | 'unread';

/** Duyuru ayrıntısı: metin, hedef, kanallar ve alıcılar (okudu / okumadı). */
export default function AnnouncementDetailPage() {
  const { id } = useParams<{ id: string }>();
  const t = useTranslations('announcements');
  const tr = useTranslations('announcements.roles');
  const d = useDate();
  const [filter, setFilter] = useState<Filter>('all');
  const q = useQuery({ queryKey: ['announcements', id], queryFn: () => api<AnnouncementDetail>(`/announcements/${id}`) });
  const a = q.data;
  const shown = (a?.recipients ?? []).filter((r) => (filter === 'all' ? true : filter === 'read' ? !!r.readAt : !r.readAt));
  return (
    <div className="flex flex-col gap-4">
      <BackLink href="/announcements">{t('title')}</BackLink>
      <PageHeader
        icon={<Megaphone />}
        title={a?.title ?? t('title')}
        stats={
          a
            ? [
                { key: 'sent', label: t('stat.sent'), value: a.recipientCount, active: filter === 'all', onClick: () => setFilter('all') },
                { key: 'read', label: t('stat.read'), value: a.readCount, tone: 'success' as const, active: filter === 'read', onClick: () => setFilter('read') },
                { key: 'unread', label: t('stat.unread'), value: a.recipientCount - a.readCount, tone: 'warning' as const, active: filter === 'unread', onClick: () => setFilter('unread') },
                ...(a.sms ? [{ key: 'sms', label: t('stat.sms'), value: a.smsCount }] : []),
              ]
            : undefined
        }
      />
      {q.isLoading ? (
        <Skeleton className="h-40" />
      ) : q.isError || !a ? (
        <LoadError error={q.error} retrying={q.isFetching} onRetry={() => q.refetch()} />
      ) : (
        <>
          <AnnouncementCard level={a.level} title={a.title} body={a.body} createdAt={a.createdAt} footer={<p className="mt-2 text-[13px] text-muted">{t('sentBy', { name: a.createdBy })}</p>} />
          <Card>
            <CardHeader icon={<CheckCheck />} title={t('recipients')} description={t('readSummary', { read: a.readCount, total: a.recipientCount })} />
            {shown.length === 0 ? (
              <EmptyState title={t('noRecipients')} />
            ) : (
              <ul className="divide-y divide-line">
                {shown.map((r) => (
                  <li key={r.userId} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{r.name}</span>
                      <span className="block truncate text-[13px] text-muted">{[r.roleKey ? tr(r.roleKey as 'resident') : null, r.building?.name ?? r.customer?.name, r.phone].filter(Boolean).join(' · ')}</span>
                    </span>
                    {r.readAt ? <Badge tone="success">{t('readAt', { at: d.dateTime(r.readAt) })}</Badge> : <Badge>{t('notRead')}</Badge>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
