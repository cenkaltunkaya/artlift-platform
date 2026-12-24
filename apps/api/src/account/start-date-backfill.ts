import type { Tx } from '../db/prisma.service.js';

/**
 * "Cari başlangıç tarihi" geri çekilir ya da silinirse (denetim backend-para-07) saatlik taramanın kendiliğinden borç
 * yazacağı eski işler: tamamlanmış, ücreti belli, borcu yazılmamış bakımlar ve teslim edilmiş, borcu bekleyen iş emirleri.
 * Yalnız ayarın etkilediği kayıtlar sayılır: kendi açılış tarihi olan cariler genel tarihe bakmaz; eski tarihten sonraki
 * işler zaten kapsamdaydı. Tarama sorgusuyla (AccountService.scan) aynı koşullar.
 */
export async function startDateBackfill(tx: Tx, oldStart: string, newStart: string | null) {
  const [m] = await tx.$queryRaw<{ count: number; total: string }[]>`
    SELECT count(*)::int AS count, COALESCE(sum(m.price), 0)::numeric(18,2)::text AS total
    FROM maintenance m
    JOIN elevator e ON e.id = m.elevator_id
    JOIN building b ON b.id = e.building_id
    JOIN customer c ON c.id = b.customer_id
    WHERE m.status = 'COMPLETED' AND m.price IS NOT NULL AND e.lifecycle = 'ACTIVE' AND c.status = 'ACTIVE'
      AND c.opening_date IS NULL
      AND (m.completed_at AT TIME ZONE 'Europe/Istanbul')::date < ${oldStart}::date
      AND (m.completed_at AT TIME ZONE 'Europe/Istanbul')::date >= COALESCE(${newStart}::date, '-infinity'::date)
      AND NOT EXISTS (SELECT 1 FROM account_entry x WHERE x.ref_type = 'MAINTENANCE' AND x.ref_id = m.id)
      AND m.red_label_decision IS DISTINCT FROM 'WAIVE'`;
  const [w] = await tx.$queryRaw<{ count: number }[]>`
    SELECT count(*)::int AS count
    FROM work_order w
    JOIN customer c ON c.id = w.customer_id
    WHERE w.status = 'DELIVERED' AND w.billing_status IN ('PENDING', 'PARTIAL') AND w.quote_id IS NOT NULL AND c.status = 'ACTIVE'
      AND c.opening_date IS NULL AND w.delivered_at IS NOT NULL
      AND (w.delivered_at AT TIME ZONE 'Europe/Istanbul')::date < ${oldStart}::date
      AND (w.delivered_at AT TIME ZONE 'Europe/Istanbul')::date >= COALESCE(${newStart}::date, '-infinity'::date)
      AND NOT EXISTS (SELECT 1 FROM account_entry x WHERE x.ref_type = 'WORK_ORDER' AND x.ref_id = w.id)`;
  return { maintenances: m?.count ?? 0, maintenanceTotal: m?.total ?? '0.00', workOrders: w?.count ?? 0 };
}
