'use client';
import type { ConversationFilter, ConversationRecipient } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useCan, useIsCustomer } from '@/lib/session';

/** 22.12.2026 (Cenk): müşteri mesajları — panel (gelen kutusu) ve portal yanıt tipleri. */
type Ref = { id: string; name: string };
export type StaffConversation = {
  id: string;
  number: string;
  subject: string;
  recipient: ConversationRecipient;
  technician: Ref | null;
  customer: Ref;
  building: Ref | null;
  createdBy: { id: string; name: string; phone: string };
  assignee: Ref | null;
  status: 'OPEN' | 'RESOLVED';
  resolvedAt: string | null;
  createdAt: string;
  lastMessageAt: string;
  unread: boolean;
  waiting: boolean;
  lastMessage: { body: string; side: 'CUSTOMER' | 'STAFF'; internal: boolean } | null;
};
/** `authorPhotoUrl`: yalnız portalda, personel yanıtında (müşteri için imzalı fotoğraf adresi; 23.12.2026). */
export type ThreadMessage = { id: string; side: 'CUSTOMER' | 'STAFF'; internal?: boolean; mine: boolean; author: string; authorPhotoUrl?: string | null; body: string; createdAt: string };
export type StaffConversationDetail = StaffConversation & { createdByRole: { key: string | null; name: string } | null; messages: ThreadMessage[]; readers?: (Ref & { readAt: string })[] };
export type ConversationSummary = Record<ConversationFilter, number> & { unread: number };

export type CustomerConversation = {
  id: string;
  number: string;
  subject: string;
  recipient: ConversationRecipient;
  technician: { name: string; photoUrl?: string | null } | null;
  building: Ref | null;
  status: 'OPEN' | 'RESOLVED';
  createdAt: string;
  lastMessageAt: string;
  unread: boolean;
  lastMessage: { body: string; side: 'CUSTOMER' | 'STAFF' } | null;
};
export type CustomerConversationDetail = CustomerConversation & { messages: ThreadMessage[] };
export type ConversationOptions = { buildings: { id: string; name: string; customer: Ref; technicians: (Ref & { photoUrl?: string | null })[] }[] };

/** Personel: "Müşteri mesajları" menü rozeti (okunmamış müşteri mesajı olan açık konuşmalar). */
export function useConversationSummary(customerId?: string) {
  const can = useCan();
  const isCustomer = useIsCustomer();
  return useQuery({
    queryKey: ['conversations', 'summary', customerId ?? ''],
    queryFn: () => api<ConversationSummary>(`/conversations/summary${customerId ? `?customerId=${customerId}` : ''}`),
    enabled: !isCustomer && can('conversation.reply'),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
}
