'use client';
import { useQuery } from '@tanstack/react-query';
import { MessagesSquare } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { ConversationRow } from '@/components/conversations/conversation-row';
import { Card, CardHeader } from '@/components/ui/misc';
import { api } from '@/lib/api';
import type { StaffConversation } from '@/lib/conversations';
import { useDate } from '@/lib/format';

const SHOWN = 5;

/** Cari kartında müşterinin portal/uygulamadan yazdığı son mesajlar (22.12.2026). "Tümü" süzgeçli gelen kutusunu açar. */
export function CustomerConversationsCard({ customerId, customerName }: { customerId: string; customerName: string }) {
  const t = useTranslations('conversations');
  const d = useDate();
  const q = useQuery({
    queryKey: ['conversations', 'customer', customerId],
    queryFn: () => api<{ items: StaffConversation[]; nextCursor: string | null }>(`/conversations?filter=all&customerId=${customerId}&limit=${SHOWN}`),
  });
  const items = q.data?.items ?? [];
  const open = items.filter((c) => c.status === 'OPEN').length;
  return (
    <Card data-testid="customer-conversations">
      <CardHeader
        icon={<MessagesSquare />}
        title={t('cardTitle')}
        summary={q.data ? (items.length ? (open ? t('cardOpen', { count: open }) : t('cardLast', { when: d.relative(items[0]!.lastMessageAt) })) : t('cardEmpty')) : undefined}
      />
      {q.data && !items.length ? (
        <p className="px-5 py-4 text-sm text-muted">{t('cardEmptyHint')}</p>
      ) : (
        <>
          <ul className="divide-y divide-line">
            {items.map((c) => (
              <ConversationRow key={c.id} c={c} when={d.relative(c.lastMessageAt)} hideCustomer />
            ))}
          </ul>
          {q.data?.nextCursor && (
            <div className="border-t border-line px-5 py-3">
              <Link href={`/customer-messages?filter=all&customerId=${customerId}&customerName=${encodeURIComponent(customerName)}`} className="tap-44 text-sm font-medium text-brand hover:underline">
                {t('cardAll')}
              </Link>
            </div>
          )}
        </>
      )}
    </Card>
  );
}
