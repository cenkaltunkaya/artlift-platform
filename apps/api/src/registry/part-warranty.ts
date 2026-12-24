import { istanbulDate } from '@artlift/shared';
import type { Tx } from '../db/prisma.service.js';

/**
 * Denetim 24.12.2026 (urun-19): asansöre takılmış, garantisi süren parçalar. Yeni tablo yok: arıza ve bakım formlarında
 * kullanılan parçaların stok hareketlerinden hesaplanır (kullanım günü + malzeme kartındaki garanti yılı). Geri alınmış
 * ve silinmiş hareketler sayılmaz. Malzeme başına en son kullanım döner. Fiyat/maliyet yok.
 */
export interface PartWarranty {
  materialId: string;
  code: string;
  name: string;
  usedOn: string;
  warrantyUntil: string;
  refType: 'FAULT' | 'MAINTENANCE';
  refId: string;
}

export async function partsUnderWarranty(tx: Tx, elevatorId: string, opts: { materialIds?: string[]; excludeRefId?: string; now?: Date } = {}): Promise<PartWarranty[]> {
  if (opts.materialIds && !opts.materialIds.length) return [];
  const today = istanbulDate(opts.now ?? new Date());
  const rows = await tx.$queryRaw<{ material_id: string; code: string; name: string; used_on: string; warranty_until: string; ref_type: 'FAULT' | 'MAINTENANCE'; ref_id: string }[]>`
    SELECT DISTINCT ON (l.material_id)
           l.material_id, m.code, m.name, mv.ref_type, mv.ref_id,
           to_char(mv.created_at AT TIME ZONE 'Europe/Istanbul', 'YYYY-MM-DD') AS used_on,
           to_char((mv.created_at AT TIME ZONE 'Europe/Istanbul')::date + make_interval(years => m.warranty_years), 'YYYY-MM-DD') AS warranty_until
    FROM stock_movement_line l
    JOIN stock_movement mv ON mv.id = l.movement_id
    JOIN material m ON m.id = l.material_id
    WHERE m.warranty_years IS NOT NULL AND m.warranty_years > 0
      AND l.quantity < 0
      AND mv.deleted_at IS NULL AND mv.reversed_by_id IS NULL AND mv.reversal_of_id IS NULL
      AND (
        (mv.ref_type = 'FAULT' AND mv.ref_id IN (SELECT id FROM fault WHERE elevator_id = ${elevatorId}::uuid))
        OR (mv.ref_type = 'MAINTENANCE' AND mv.ref_id IN (SELECT id FROM maintenance WHERE elevator_id = ${elevatorId}::uuid))
      )
      AND (${opts.materialIds ?? null}::uuid[] IS NULL OR l.material_id = ANY(${opts.materialIds ?? null}::uuid[]))
      AND (${opts.excludeRefId ?? null}::uuid IS NULL OR mv.ref_id <> ${opts.excludeRefId ?? null}::uuid)
    ORDER BY l.material_id, mv.created_at DESC`;
  return rows
    .filter((r) => r.warranty_until >= today)
    .map((r) => ({ materialId: r.material_id, code: r.code, name: r.name, usedOn: r.used_on, warrantyUntil: r.warranty_until, refType: r.ref_type, refId: r.ref_id }))
    .sort((a, b) => a.warrantyUntil.localeCompare(b.warrantyUntil));
}
