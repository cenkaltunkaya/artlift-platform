import type { ContactKind } from '@artlift/shared';

/** Kişi rehberi (20.12.2026). */
export type ContactLink = { type: 'customer' | 'building'; id: string; name: string; role: ContactKind; customerName: string | null; prospect?: boolean };
/** Kişinin telefonuyla eşleşen portal hesabı (yalnız portal yöneticisine döner). */
export type ContactPortal = {
  userId: string;
  staff: boolean;
  status: 'ACTIVE' | 'PENDING' | 'INACTIVE';
  places: { scopeType: 'CUSTOMER' | 'BUILDING'; scopeId: string; roleKey: string | null; place: string; customerName: string }[];
};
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
  portal?: ContactPortal | null;
};
export type ContactList = { items: Contact[]; hasMore: boolean };
/** Cari ve binada dönen kısa kişi bilgisi. */
export type ContactRef = { id: string; name: string; phone: string | null; email: string | null; archivedAt?: string | null };
