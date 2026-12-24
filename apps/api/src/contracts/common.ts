import { istanbulDate } from '@artlift/shared';
import type { Tx } from '../db/prisma.service.js';
import { staffWhere } from '../oncall/oncall.service.js';
import { Prisma } from '../generated/prisma/client.js';

/** @db.Date ↔ "2026-12-30" */
export const toDay = (iso: string) => new Date(`${iso}T00:00:00Z`);
export const dayText = (d: Date) => d.toISOString().slice(0, 10);
export const dayOrNull = (d: Date | null | undefined) => (d ? dayText(d) : null);
/** Para metin olarak döner ("1250.50"). */
export const moneyText = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : d.toFixed(2));
export const today = () => istanbulDate(new Date());

export const userRef = { select: { id: true, firstName: true, lastName: true } } as const;

/** İzni (rolü üzerinden) olan aktif personel + firma yetkilileri (bildirim alıcıları). */
/** `explicitOnly`: firma sahibi (yetkili) rolü tüm izinleri kendiliğinden saydığı halde sayılmaz; yalnız izni rolünde açıkça olanlar. */
export async function usersWithPermission(tx: Tx, permission: string, opts: { explicitOnly?: boolean } = {}): Promise<string[]> {
  const rows = await tx.user.findMany({
    where: {
      AND: [
        staffWhere,
        { roleAssignments: { some: { role: { archivedAt: null, OR: [...(opts.explicitOnly ? [] : [{ systemKey: 'owner' }]), { permissions: { some: { permission } } }] } } } },
      ],
    },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/** Zil bildirimi + anlık bildirim (Aşama 11: push mesajı aynı işlemde kuyruğa yazılır). */
export { notifyUsers } from '../messaging/outbox.js';

/**
 * Asansörün belirli bir günde (Türkiye saatine göre) geçerli aylık bakım ücreti.
 * Sözleşme o gün kapsıyorsa (başlangıç ≤ gün ≤ bitiş, fesih günü dahil, çıkarılma gününden önce)
 * o güne kadar geçerli olan son fiyat; ilk fiyatın tarihi başlangıçtan sonraysa ilk fiyat.
 * Sözleşme yoksa null (çağıran geçiş dönemi için Liftdesk değerine düşer).
 */
export async function contractPriceOn(tx: Tx, elevatorId: string, day: string): Promise<{ price: Prisma.Decimal; currency: string; contractId: string } | null> {
  const rows = await tx.$queryRaw<{ monthly_price: string; currency: string; contract_id: string }[]>`
    SELECT p.monthly_price::text AS monthly_price, p.currency, c.id AS contract_id
    FROM contract_price p
    JOIN contract_elevator ce ON ce.id = p.contract_elevator_id
    JOIN contract c ON c.id = ce.contract_id
    WHERE ce.elevator_id = ${elevatorId}::uuid
      AND c.status IN ('ACTIVE', 'EXPIRED', 'TERMINATED')
      AND c.start_date <= ${day}::date AND c.end_date >= ${day}::date
      AND (c.terminated_on IS NULL OR c.terminated_on >= ${day}::date)
      AND (ce.removed_on IS NULL OR ce.removed_on > ${day}::date)
    ORDER BY c.start_date DESC,
             CASE WHEN p.valid_from <= ${day}::date THEN 0 ELSE 1 END,
             CASE WHEN p.valid_from <= ${day}::date THEN p.valid_from END DESC NULLS LAST,
             p.valid_from ASC
    LIMIT 1`;
  const r = rows[0];
  return r ? { price: new Prisma.Decimal(r.monthly_price), currency: r.currency, contractId: r.contract_id } : null;
}

/**
 * Asansör o güne kadar başlamış (taslak/iptal olmayan) bir sözleşmede yer aldı mı (denetim backend-para-06). Yer aldıysa
 * ve o gün hiçbir sözleşme kapsamıyorsa (süresi doldu, feshedildi, asansör çıkarıldı) Liftdesk'ten aktarılan eski ücrete
 * dönülmez; bakımın ücreti boş kalır ve ofisin "ücreti eksik bakımlar" listesine düşer.
 */
export async function hadContractBy(tx: Tx, elevatorId: string, day: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ one: number }[]>`
    SELECT 1 AS one
    FROM contract_elevator ce
    JOIN contract c ON c.id = ce.contract_id
    WHERE ce.elevator_id = ${elevatorId}::uuid
      AND c.status IN ('ACTIVE', 'EXPIRED', 'TERMINATED')
      AND c.start_date <= ${day}::date
    LIMIT 1`;
  return rows.length > 0;
}

/** Sözleşme satırının bir gündeki fiyatı (yüklenmiş fiyat listesinden). */
export function priceAt<T extends { validFrom: Date; monthlyPrice: Prisma.Decimal }>(prices: T[], day: string): T | null {
  const sorted = [...prices].sort((a, b) => a.validFrom.getTime() - b.validFrom.getTime());
  let found: T | null = null;
  for (const p of sorted) if (dayText(p.validFrom) <= day) found = p;
  return found ?? sorted[0] ?? null;
}
