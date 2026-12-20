import type { CallDirection, CallTopic } from '@artlift/shared';

/** Görüşme notu (20.12.2026). */
export type CallNote = {
  id: string;
  direction: CallDirection;
  topic: CallTopic;
  note: string;
  callerName: string | null;
  callerPhone: string | null;
  callback: boolean;
  callbackDoneAt: string | null;
  callbackResult: string | null;
  createdAt: string;
  version: number;
  customer: { id: string; name: string } | null;
  building: { id: string; name: string } | null;
  contact: { id: string; name: string; phone: string | null } | null;
  createdByName: string | null;
  callbackDoneByName: string | null;
};
export type CallNoteList = { items: CallNote[]; hasMore: boolean; openCount: number };
export type CallerMatch = {
  kind: 'contact' | 'customer' | 'building';
  id: string;
  name: string;
  contactId: string | null;
  customerId: string | null;
  customerName: string | null;
  buildingId: string | null;
};
export type CallerLookup = { phone: string | null; matches: CallerMatch[]; recent: CallNote[] };

/** Notun kime ait olduğu, tek satır: "Ahmet Yılmaz · Gül Apt. Yönetimi". */
export function callWho(c: CallNote): string {
  const person = c.contact?.name ?? c.callerName;
  const place = c.building?.name ?? c.customer?.name;
  return [person, place].filter(Boolean).join(' · ');
}
