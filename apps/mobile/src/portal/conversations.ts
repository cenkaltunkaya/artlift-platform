import type { ConversationRecipient } from '@artlift/shared';

/** 22.12.2026: müşteri mesajları (web portal tipleriyle aynı; iç not ve atanan personel müşteri yanıtında yok). */
export type MyConversation = {
  id: string;
  number: string;
  subject: string;
  recipient: ConversationRecipient;
  technician: { name: string } | null;
  building: { id: string; name: string } | null;
  status: 'OPEN' | 'RESOLVED';
  createdAt: string;
  lastMessageAt: string;
  unread: boolean;
  lastMessage: { body: string; side: 'CUSTOMER' | 'STAFF' } | null;
};
export type MyConversationDetail = MyConversation & { messages: { id: string; side: 'CUSTOMER' | 'STAFF'; mine: boolean; author: string; body: string; createdAt: string }[] };
export type ConversationOptions = { buildings: { id: string; name: string; customer: { id: string; name: string }; technicians: { id: string; name: string }[] }[] };
