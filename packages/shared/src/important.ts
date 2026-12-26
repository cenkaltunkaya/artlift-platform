import { z } from 'zod';
import type { Permission } from './permissions.js';

/** 26.12.2026 (Cenk): "Önemli" yıldızı konabilen kayıtlar. Yıldız firma genelidir; ana sayfada "Önemli işler"de listelenir. */
export const IMPORTANT_KINDS = ['fault', 'quote', 'part_request', 'work_order', 'contract'] as const;
export type ImportantKind = (typeof IMPORTANT_KINDS)[number];

/** Kaydı görme izni: yıldızı koymak, kaldırmak ve listede görmek için yeterlidir (yıldız kaydı değiştirmez). */
export const IMPORTANT_KIND_PERMISSION: Record<ImportantKind, Permission> = {
  fault: 'fault.read',
  quote: 'quote.read',
  part_request: 'quote.create',
  work_order: 'workorder.read',
  contract: 'contract.read',
};

/** Yıldızın anlamlı olduğu açık durumlar: iş bitince/iptal olunca kayıt listeden kendiliğinden düşer. */
export const IMPORTANT_OPEN_STATUSES = {
  fault: ['OPEN', 'ASSIGNED', 'IN_PROGRESS'],
  quote: ['DRAFT', 'SENT', 'EXPIRED', 'APPROVED'],
  part_request: ['AWAITING_PRICE', 'QUOTED', 'APPROVED'],
  work_order: ['TO_PLAN', 'PLANNED', 'IN_PROGRESS', 'ON_HOLD'],
  contract: ['DRAFT', 'ACTIVE', 'EXPIRED'],
} as const satisfies Record<ImportantKind, readonly string[]>;
export const canBeImportant = (kind: ImportantKind, status: string) => (IMPORTANT_OPEN_STATUSES[kind] as readonly string[]).includes(status);

export const IMPORTANT_MAX = 50;
export const importantMarkSchema = z.object({ kind: z.enum(IMPORTANT_KINDS), recordId: z.uuid() });
