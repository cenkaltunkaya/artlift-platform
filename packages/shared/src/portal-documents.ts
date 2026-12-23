import { z } from 'zod';
import { istanbulDate } from './quote.js';

/**
 * Ar-Ge tur 11 — portal "Belgelerim" (docs/01 "Ar-Ge tur 11", "Belgelerim:" maddeleri).
 * Yeni yetki ve tablo yoktur; her belge türü bugün onu veren ekranın kuralıyla gelir.
 */

/** Sekmeler (web) ve ZIP klasörleri bu sırayla. */
export const PORTAL_DOCUMENT_KINDS = ['contracts', 'inspections', 'maintenance', 'faults', 'receipts', 'scorecards'] as const;
export type PortalDocumentKind = (typeof PORTAL_DOCUMENT_KINDS)[number];

/** Yıl seçicide bu yıl ve önceki yıllar (web). */
export const PORTAL_DOCUMENT_YEARS = 5;
/** Bir ZIP dosyasına en çok bu kadar belge girer; fazlası `ARCHIVE_TOO_LARGE`. */
export const PORTAL_ARCHIVE_MAX = 300;

export const portalDocumentsQuerySchema = z.object({
  year: z.coerce
    .number()
    .int('errors.invalid_year')
    .min(2000, 'errors.invalid_year')
    .refine((y) => y <= Number(istanbulDate().slice(0, 4)), 'errors.invalid_year')
    .optional(),
});

/** Yılın Türkiye günü olarak başı ve sonu (ikisi dahil; bu yılda bugün biter). */
export function portalYearRange(year: number, today: string): { from: string; to: string } {
  const end = `${year}-12-31`;
  return { from: `${year}-01-01`, to: end > today ? today : end };
}
