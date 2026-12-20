import type { ContactKind } from '@artlift/shared';

/** Kişi rehberi (20.12.2026). */
export type ContactLink = { type: 'customer' | 'building'; id: string; name: string; role: ContactKind; customerName: string | null };
export type Contact = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  kind: ContactKind;
  organization: string | null;
  note: string | null;
  archivedAt: string | null;
  version: number;
  createdAt: string;
  links: ContactLink[];
};
export type ContactList = { items: Contact[]; hasMore: boolean };
/** Cari ve binada dönen kısa kişi bilgisi. */
export type ContactRef = { id: string; name: string; phone: string | null; email: string | null; archivedAt?: string | null };
