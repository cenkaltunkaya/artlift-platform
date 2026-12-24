import { z } from 'zod';

/**
 * "Sil" düğmesi (20.12.2026, docs/01 §3): iptali/ters kaydı olan kayıtlar listelerden kalkar ama saklanır;
 * Yönetim > Silinenler'den geri getirilir. Taslak teklif tamamen silinir.
 */
export const DELETABLE_TYPES = [
  'quote',
  'work_order',
  'fault',
  'maintenance',
  'part_request',
  'stock_movement',
  'payment',
  'account_entry',
  'advance',
  'expense',
  'inspection_appointment',
  'task',
] as const;
export type DeletableType = (typeof DELETABLE_TYPES)[number];

/** Silme/geri getirme gövdesi: gerekçe isteğe bağlı. Gövdesiz istek de geçerlidir. */
export const deleteRecordSchema = z
  .object({ reason: z.string().trim().max(300, 'errors.too_long').default('') })
  .default({ reason: '' });
export type DeleteRecordInput = z.output<typeof deleteRecordSchema>;

export const deletedRecordsQuerySchema = z.object({
  type: z.enum(DELETABLE_TYPES).optional(),
  /** Önceki sayfanın son satırının imleci (silinme anı + kimlik). */
  cursor: z.string().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type DeletedRecordsQuery = z.output<typeof deletedRecordsQuerySchema>;
