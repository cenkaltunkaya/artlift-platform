'use client';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ChevronRight, Megaphone, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { LevelBadge } from '@/components/messages/announcement-card';
import { Button, LinkButton } from '@/components/ui/button';
import { Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { LoadError } from '@/components/ui/load-error';
import { api } from '@/lib/api';
import type { AnnouncementRow } from '@/lib/announcements';
import { useDate } from '@/lib/format';

/** Duyurular (22.12.2026, Cenk): gönderim geçmişi; kaç kişiye gitti, kaçı okudu. "Yeni duyuru" gönderim sayfasını açar. */
export default function AnnouncementsPage() {
  const t = useTranslations('announcements');
  const tc = useTranslations('common');
  const d = useDate();
  const list = useInfiniteQuery({
    queryKey: ['announcements'],
    initialPageParam: '',
    queryFn: ({ pageParam }) => api<{ items: AnnouncementRow[]; nextCursor: string | null }>(`/announcements?limit=30${pageParam ? `&cursor=${pageParam}` : ''}`),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        icon={<Megaphone />}
        title={t('title')}
        description={t('description')}
        actions={
          <LinkButton href="/announcements/new">
            <Plus className="size-4" aria-hidden />
            {t('new')}
          </LinkButton>
        }
      />
      <Card>
        {list.isLoading ? (
          <div className="flex flex-col gap-3 p-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-16" />
            ))}
          </div>
        ) : list.isError ? (
          <LoadError error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState icon={<Megaphone />} title={t('empty')} description={t('emptyText')} action={<LinkButton href="/announcements/new">{t('new')}</LinkButton>} />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((a) => (
              <li key={a.id}>
                <Link href={`/announcements/${a.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-canvas">
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <LevelBadge level={a.level} />
                      <span className="truncate font-medium">{a.title}</span>
                    </span>
                    <span className="mt-0.5 block truncate text-[0.8125rem] text-muted">{a.body}</span>
                    <span className="mt-1 block text-[0.8125rem] text-muted">
                      {[a.withdrawnAt ? t('withdrawn') : null, t('sentTo', { count: a.recipientCount }), t('readBy', { count: a.readCount }), a.sms ? t('smsSent', { count: a.smsCount }) : null, d.dateTime(a.createdAt), a.createdBy].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}
        {list.hasNextPage && (
          <div className="border-t border-line p-3 text-center">
            <Button variant="ghost" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
              {tc('loadMore')}
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}
