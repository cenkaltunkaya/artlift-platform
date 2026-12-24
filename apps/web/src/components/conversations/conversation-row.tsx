'use client';
import { ChevronRight, Lock } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Badge } from '@/components/ui/misc';
import { cn } from '@/lib/cn';
import type { StaffConversation } from '@/lib/conversations';

/** Gelen kutusu satırı (Müşteri mesajları sayfası ve cari kartı). Okunmamışta kırmızı nokta ve kalın konu. */
export function ConversationRow({ c, when, hideCustomer, active }: { c: StaffConversation; when: string; hideCustomer?: boolean; /** Yan listede açık olan kayıt. */ active?: boolean }) {
  const t = useTranslations('conversations');
  return (
    <li>
      <Link href={`/customer-messages/${c.id}`} aria-current={active ? 'true' : undefined} className={cn('flex items-center gap-3 px-4 py-3 hover:bg-canvas', active && 'bg-brand-soft hover:bg-brand-soft')} data-unread={c.unread ? 'true' : undefined}>
        <span aria-hidden className={cn('size-2.5 shrink-0 rounded-full', c.unread ? 'bg-danger' : 'bg-transparent')} />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className={cn('truncate', c.unread ? 'font-semibold' : 'font-medium')}>{c.subject}</span>
            {c.status === 'RESOLVED' ? <Badge tone="success">{t('status.RESOLVED')}</Badge> : c.waiting ? <Badge tone="warning">{t('waiting')}</Badge> : null}
            {c.unread && <span className="sr-only">{t('unreadLabel')}</span>}
          </span>
          <span className="mt-0.5 block truncate text-[0.8125rem] text-muted">
            {c.lastMessage?.internal && <Lock className="me-1 inline size-3" aria-hidden />}
            {c.lastMessage ? `${c.lastMessage.side === 'STAFF' ? `${t('staffPrefix')} ` : ''}${c.lastMessage.body}` : ''}
          </span>
          <span className="mt-1 block truncate text-[0.8125rem] text-muted">
            {[c.number, hideCustomer ? null : c.customer.name, c.building && c.building.name !== c.customer.name ? c.building.name : null, c.createdBy.name, t(`recipient.${c.recipient}`) + (c.technician ? ` (${c.technician.name})` : ''), c.assignee ? t('assignedTo', { name: c.assignee.name }) : t('unassigned'), when]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
      </Link>
    </li>
  );
}
