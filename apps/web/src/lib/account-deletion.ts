import type { AccountDeletionMode, AccountDeletionWarning } from '@artlift/shared';

/** Aşama 14 (mimari M.6): hesap silme ön bilgisi (müşteri: anonimleştirme, personel: talep). */
export type DeletionPreview = { mode: AccountDeletionMode; warnings: AccountDeletionWarning[]; buildingCount: number };

export type DeletionResult =
  | { mode: 'ANONYMIZE'; lastManager: boolean }
  | { mode: 'REQUEST'; requestId: string; alreadyOpen: boolean };

type Person = { id: string; firstName: string; lastName: string; archivedAt?: string | null };

export type DeletionRequestRow = {
  id: string;
  userId: string;
  source: 'APP' | 'WEB';
  status: 'OPEN' | 'DONE' | 'REJECTED';
  handledAt: string | null;
  note: string;
  createdAt: string;
  user: Person | null;
  handledBy: Person | null;
};

/** "Reddedildi" teklifte ve izinde olduğu gibi kırmızı (marka-05; durum renkleri: lib/status-tones.ts). */
export const DELETION_TONE = { OPEN: 'warning', DONE: 'success', REJECTED: 'danger' } as const;
