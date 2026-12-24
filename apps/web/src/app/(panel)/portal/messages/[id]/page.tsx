'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useParams } from 'next/navigation';
import { useEffect } from 'react';
import { toast } from 'sonner';
import { ReplyBox, Thread } from '@/components/conversations/thread';
import { BackLink } from '@/components/registry/back-link';
import { Badge, Card, PageHeader, Skeleton } from '@/components/ui/misc';
import { LoadError } from '@/components/ui/load-error';
import { api, post } from '@/lib/api';
import type { CustomerConversationDetail } from '@/lib/conversations';
import { useErrorText } from '@/lib/errors';

/** Müşteri: konuşma (22.12.2026). Firmanın yanıtları ve kendi yanıtı; çözülmüş konuşmaya yazınca yeniden açılır. */
export default function PortalConversationPage() {
  const { id } = useParams<{ id: string }>();
  const t = useTranslations('portalMessages');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const q = useQuery({ queryKey: ['portal', 'conversations', id], queryFn: () => api<CustomerConversationDetail>(`/portal/conversations/${id}`) });
  const c = q.data;
  useEffect(() => {
    if (c) {
      void qc.invalidateQueries({ queryKey: ['portal', 'inbox'] });
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    }
  }, [c?.id, qc]); // eslint-disable-line react-hooks/exhaustive-deps
  const send = async (body: string) => {
    try {
      await post(`/portal/conversations/${id}/messages`, { body });
      void qc.invalidateQueries({ queryKey: ['portal', 'conversations'] });
    } catch (e) {
      toast.error(errorText(e));
      throw e;
    }
  };
  return (
    <div className="flex flex-col gap-4">
      <BackLink href="/portal/messages">{t('title')}</BackLink>
      <PageHeader icon={<MessageCircle />} title={c?.subject ?? t('title')} description={c ? [c.number, t(`to.${c.recipient}`) + (c.technician ? ` (${c.technician.name})` : ''), c.building?.name].filter(Boolean).join(' · ') : undefined} />
      {q.isLoading ? (
        <Skeleton className="h-60" />
      ) : q.isError || !c ? (
        <LoadError error={q.error} retrying={q.isFetching} onRetry={() => q.refetch()} />
      ) : (
        <Card>
          {c.status === 'RESOLVED' && (
            <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3 text-[0.8125rem] text-muted">
              <Badge tone="success">{t('resolved')}</Badge>
              {t('resolvedHint')}
            </div>
          )}
          <Thread messages={c.messages} ownSide="CUSTOMER" />
          <ReplyBox onSend={(b) => send(b)} />
        </Card>
      )}
    </div>
  );
}
