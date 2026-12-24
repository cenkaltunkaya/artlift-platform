'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Megaphone, MessageCircle, MessagesSquare, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect } from 'react';
import { AnnouncementCard } from '@/components/messages/announcement-card';
import { LinkButton } from '@/components/ui/button';
import { Badge, Card, CardHeader, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { LoadError } from '@/components/ui/load-error';
import { api, post } from '@/lib/api';
import type { MyAnnouncement } from '@/lib/announcements';
import { cn } from '@/lib/cn';
import type { CustomerConversation } from '@/lib/conversations';
import { useDate } from '@/lib/format';
import { useCan } from '@/lib/session';

/**
 * Müşteri: Mesajlar (22.12.2026, Cenk). Duyurular bu sayfada ayrı bölümde, seviyeye göre renkli; okunmamışlarda "Yeni".
 * Karta dokununca okundu olur. Bildirimden `?announcement=<id>` ile gelinirse o duyuru vurgulanır ve okundu olur.
 * Üstte kişinin kendi açtığı konuşmalar ve "Yeni mesaj" (portal.message); `?conversation=<id>` konuşmayı açar.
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
  const conversation = params.get('conversation');
  const router = useRouter();
  const can = useCan();
  const d = useDate();
  const qc = useQueryClient();
  const messaging = can('portal.message');
  const convs = useQuery({ queryKey: ['portal', 'conversations'], queryFn: () => api<{ items: CustomerConversation[]; unread: number }>('/portal/conversations'), enabled: messaging });
  useEffect(() => {
    if (conversation) router.replace(`/portal/messages/${encodeURIComponent(conversation)}`);
  }, [conversation, router]);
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
      <PageHeader
        icon={<MessagesSquare />}
        title={t('title')}
        description={t('description')}
        actions={
          messaging && (
            <LinkButton href="/portal/messages/new" data-testid="portal-new-message">
              <Plus className="size-4" aria-hidden />
              {t('newMessage')}
            </LinkButton>
          )
        }
      />
      {messaging && (
        <Card>
          <CardHeader icon={<MessageCircle />} title={t('conversations')} description={convs.data?.unread ? t('conversationsUnread', { count: convs.data.unread }) : t('conversationsHint')} />
          {convs.isLoading ? (
            <div className="p-4">
              <Skeleton className="h-16" />
            </div>
          ) : convs.isError ? (
            <LoadError error={convs.error} retrying={convs.isFetching} onRetry={() => convs.refetch()} />
          ) : !convs.data?.items.length ? (
            <EmptyState icon={<MessageCircle />} title={t('noConversations')} description={t('noConversationsHint')} action={<LinkButton href="/portal/messages/new">{t('newMessage')}</LinkButton>} />
          ) : (
            <ul className="divide-y divide-line" data-testid="portal-conversations">
              {convs.data.items.map((c) => (
                <li key={c.id}>
                  <Link href={`/portal/messages/${c.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-canvas" data-unread={c.unread ? 'true' : undefined}>
                    <span aria-hidden className={cn('size-2.5 shrink-0 rounded-full', c.unread ? 'bg-danger' : 'bg-transparent')} />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className={cn('truncate', c.unread ? 'font-semibold' : 'font-medium')}>{c.subject}</span>
                        {c.unread && <Badge tone="danger">{t('newReply')}</Badge>}
                        {c.status === 'RESOLVED' && <Badge tone="success">{t('resolved')}</Badge>}
                      </span>
                      {c.lastMessage && <span className="mt-0.5 block truncate text-[0.8125rem] text-muted">{(c.lastMessage.side === 'STAFF' ? `${t('companyPrefix')} ` : `${t('youPrefix')} `) + c.lastMessage.body}</span>}
                      <span className="mt-1 block truncate text-[0.8125rem] text-muted">{[t(`to.${c.recipient}`) + (c.technician ? ` (${c.technician.name})` : ''), c.building?.name, d.relative(c.lastMessageAt)].filter(Boolean).join(' · ')}</span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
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
