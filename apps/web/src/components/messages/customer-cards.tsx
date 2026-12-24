'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, MailWarning, MessagesSquare } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { ChannelIcon, MessageStatusBadge } from '@/components/messages/badges';
import { Button, LinkButton } from '@/components/ui/button';
import { Alert, Card, CardHeader } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';
import { recipientText, type EmailStatus, type MessageRow } from '@/lib/messages';
import { useCan } from '@/lib/session';
import type { Page } from '@/lib/types';

/**
 * Cari kartı: e-posta adresi hatalı / abonelikten çıktı / şikâyet uyarısı ve "engeli kaldır".
 * Engelli adrese otomatik e-posta gitmez; adres düzeltildiyse veya müşteri yeniden istediyse kaldırılır.
 */
export function EmailStatusAlert({ customerId }: { customerId: string }) {
  const t = useTranslations('messages.emailStatus');
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const d = useDate();
  const [busy, setBusy] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['customer', customerId, 'email-status'], queryFn: () => api<EmailStatus>(`/customers/${customerId}/email-status`) });
  if (!q.data?.issues.length) return null;
  const lift = async (id: string) => {
    setBusy(id);
    try {
      await post(`/email-suppressions/${id}/lift`);
      toast.success(t('lifted'));
      void q.refetch();
      void qc.invalidateQueries({ queryKey: ['messages'] });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Alert tone="warning">
      <div className="flex flex-col gap-2">
        <p className="flex items-center gap-2 font-semibold">
          <MailWarning className="size-4 shrink-0" aria-hidden />
          {t('title')}
        </p>
        <ul className="flex flex-col gap-2">
          {q.data.issues.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <span className="min-w-0 flex-1">
                <span dir="ltr" className="font-medium break-all">
                  {i.email}
                </span>
                {' — '}
                {t(`reason.${i.reason}`)} ({d.date(i.at)}){i.source.type === 'building' ? ` · ${t('buildingManager')}` : ''}
              </span>
              {can('customer.update') && (
                <Button size="sm" variant="secondary" loading={busy === i.id} onClick={() => void lift(i.id)}>
                  {t('lift')}
                </Button>
              )}
            </li>
          ))}
        </ul>
        <p className="text-[0.8125rem]">{t('hint')}</p>
      </div>
    </Alert>
  );
}

/** Cari kartı: bu cariye giden son mesajlar (SMS/e-posta) — gönderildi mi, ulaştı mı, atlandı mı. */
export function CustomerMessagesCard({ customerId, customerName }: { customerId: string; customerName: string }) {
  const t = useTranslations('messages');
  const can = useCan();
  const d = useDate();
  const q = useQuery({ queryKey: ['messages', 'customer', customerId], queryFn: () => api<Page<MessageRow>>(`/messages?customerId=${customerId}&limit=5`), enabled: can('message.read') });
  if (!can('message.read') || !q.data) return null;
  return (
    <Card>
      <CardHeader
        icon={<MessagesSquare />}
        title={t('customerCard.title')}
        actions={
          q.data.items.length > 0 && (
            <LinkButton size="sm" variant="ghost" href={`/messages?customerId=${customerId}&customerName=${encodeURIComponent(customerName)}`}>
              {t('customerCard.all')}
            </LinkButton>
          )
        }
      />
      {q.data.items.length === 0 ? (
        <p className="px-5 py-4 text-sm text-muted">{t('customerCard.empty')}</p>
      ) : (
        <ul className="divide-y divide-line">
          {q.data.items.map((m) => (
            <li key={m.id}>
              <Link href={`/messages/${m.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-canvas/60">
                <ChannelIcon channel={m.channel} className="shrink-0 text-muted" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{t(`kind.${m.kind}`)}</span>
                  <span className="block truncate text-[0.8125rem] text-muted">
                    {d.dateTime(m.createdAt)} · <span dir="ltr">{recipientText(m)}</span>
                  </span>
                </span>
                <MessageStatusBadge m={m} />
                <ChevronRight className="size-4 text-muted rtl:rotate-180" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
