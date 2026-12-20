import type { Tx } from '../db/prisma.service.js';
import { Errors } from './errors.js';

/**
 * "Sil" düğmesi (20.12.2026, docs/01 §3). Silinen kayıt saklanır: `deleted_at` / `deleted_by_id` yazılır, listelerden,
 * aramalardan, sayılardan ve raporlardan kalkar. Ayrıntı ucu kaydı `deletedAt` + `deletedBy` ile döndürür.
 */

/** Listelerde/sayılarda kullanılan süzgeç. */
export const NOT_DELETED = { deletedAt: null } as const;

/** Bugünkü iptal/ters kayıt kuralı izin vermiyorsa silme de verilmez. */
export const notDeletable = () => Errors.conflict('RECORD_NOT_DELETABLE');
export const alreadyDeleted = () => Errors.conflict('RECORD_ALREADY_DELETED');
export const notDeleted = () => Errors.conflict('RECORD_NOT_DELETED');

export const deleteStamp = (userId: string, at = new Date()) => ({ deletedAt: at, deletedById: userId });
export const RESTORE_STAMP = { deletedAt: null, deletedById: null } as const;

export type DeletedInfo = { deletedAt: Date | null; deletedBy: { id: string; firstName: string; lastName: string } | null };

/** Ayrıntı yanıtına eklenen silinme bilgisi (kim, ne zaman). */
export async function deletedInfo(tx: Tx, row: { deletedAt: Date | null; deletedById: string | null }): Promise<DeletedInfo> {
  if (!row.deletedAt) return { deletedAt: null, deletedBy: null };
  const u = row.deletedById ? await tx.user.findUnique({ where: { id: row.deletedById }, select: { id: true, firstName: true, lastName: true } }) : null;
  return { deletedAt: row.deletedAt, deletedBy: u };
}
