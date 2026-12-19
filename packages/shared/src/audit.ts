import { z } from 'zod';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.invalid_date').refine((v) => !Number.isNaN(Date.parse(v)), 'errors.invalid_date');

/**
 * İşlem geçmişi süzgeçleri (Ar-Ge tur 7): kişi, tarih aralığı (Türkiye günü, bitiş dahil) ve kayıt numarası.
 * Liste ucu ve Excel dışa aktarımı aynı şemayı kullanır.
 */
export const auditListSchema = z
  .object({
    entityType: z.string().max(40).optional(),
    entityId: z.string().max(60).optional(),
    userId: z.uuid().optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    /** Belge numarası (ARZ-2026-0001, SZL-…) ya da asansör/malzeme/cari kodu; büyük/küçük harf farkı gözetilmez. */
    number: z.string().trim().max(40).optional(),
    cursor: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { message: 'errors.date_range', path: ['to'] });
export type AuditListQuery = z.output<typeof auditListSchema>;
