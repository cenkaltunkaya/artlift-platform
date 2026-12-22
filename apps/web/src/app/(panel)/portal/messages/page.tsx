'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Megaphone, MessagesSquare } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect } from 'react';
import { AnnouncementCard } from '@/components/messages/announcement-card';
import { Card, CardHeader, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { LoadError } from '@/components/ui/load-error';
import { api, post } from '@/lib/api';
import type { MyAnnouncement } from '@/lib/announcements';

/**
 * Müşteri: Mesajlar (22.12.2026, Cenk). Duyurular bu sayfada ayrı bölümde, seviyeye göre renkli; okunmamışlarda "Yeni".
 * Karta dokununca okundu olur. Bildirimden `?announcement=<id>` ile gelinirse o duyuru vurgulanır ve okundu olur.
 */
export default function PortalMessagesPage() {
  return (
    <Suspense>
      <PortalMessages />
    </Suspense>
  );
}

function PortalMessages() {
  const t = useTranslations('portalMessages');
  const params = useSearchParams();
  const focus = params.get('announcement');
  const qc = useQueryClient();
  const ann = useQuery({ queryKey: ['portal', 'announcements'], queryFn: () => api<{ items: MyAnnouncement[]; unread: number }>('/portal/announcements') });
  const read = async (id: string) => {
    await post(`/portal/announcements/${id}/read`).catch(() => undefined);
    void qc.invalidateQueries({ queryKey: ['portal', 'announcements'] });
    void qc.invalidateQueries({ queryKey: ['portal', 'inbox'] });
    void qc.invalidateQueries({ queryKey: ['notifications'] });
  };
  useEffect(() => {
    const a = ann.data?.items.find((x) => x.id === focus);
    if (a && !a.readAt) void read(a.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, ann.data]);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader icon={<MessagesSquare />} title={t('title')} description={t('description')} />
      <Card>
        <CardHeader icon={<Megaphone />} title={t('announcements')} description={ann.data?.unread ? t('unread', { count: ann.data.unread }) : t('announcementsHint')} />
        <div className="flex flex-col gap-3 p-4" data-testid="portal-announcements">
          {ann.isLoading ? (
            <Skeleton className="h-24" />
          ) : ann.isError ? (
            <LoadError error={ann.error} retrying={ann.isFetching} onRetry={() => ann.refetch()} />
          ) : !ann.data?.items.length ? (
            <EmptyState icon={<Megaphone />} title={t('noAnnouncements')} />
          ) : (
            ann.data.items.map((a) => <AnnouncementCard key={a.id} level={a.level} title={a.title} body={a.body} createdAt={a.createdAt} unread={!a.readAt} highlight={a.id === focus} onOpen={a.readAt ? undefined : () => void read(a.id)} />)
          )}
        </div>
      </Card>
    </div>
  );
}
