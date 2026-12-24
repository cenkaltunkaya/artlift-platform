import type { Prisma } from '../generated/prisma/client.js';

/** Teknisyenin bu ayki bakımları: asansör kartındaki teknisyen (devredilmediyse), devralan veya yapan kişi. */
export const mineOr = (userId: string): Prisma.MaintenanceWhereInput[] => [
  { reassignedAt: null, elevator: { maintenanceTechnicianId: userId } },
  { reassignedAt: { not: null }, assignedTechnicianId: userId },
  { performedById: userId },
];

export const periodDate = (p: string) => new Date(`${p}-01T00:00:00Z`);

/** Bir sonraki ay: '2026-12' → '2027-01'. */
export function shiftPeriod(p: string, n: number) {
  const [y, m] = p.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}

/** Ayın son günü: '2026-12' → '2026-12-31'. */
export function periodEnd(p: string) {
  const [y, m] = p.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/**
 * Sahadaki "benim bakımlarım" dönem kuralı (web "Bakımlarım" ile aynı; denetim backend-saha-04): içinde bulunulan ayın
 * bakımları + önceki aylardan kalan yapılmamış bakımlar (arşivlenmemiş, hizmetteki asansörde). `mineOr` ile birlikte
 * `AND: [{ OR: mineOr(..) }, { OR: fieldPeriodOr(..) }]` biçiminde kullanılır.
 */
export const fieldPeriodOr = (period: string): Prisma.MaintenanceWhereInput[] => [
  { period: periodDate(period) },
  { period: { lt: periodDate(period) }, status: { not: 'COMPLETED' }, elevator: { archivedAt: null, lifecycle: 'ACTIVE' } },
];

/**
 * Bakımın ücret günü (denetim backend-saha-05): geç yapılan bakım kendi ayının bakımıdır; ücret ait olduğu ayın son
 * gününde geçerli fiyattan alınır. Kendi ayında yapılan bakımda ücret günü yapıldığı gündür.
 */
export const maintenancePriceDay = (period: string, completedDay: string) => (period < completedDay.slice(0, 7) ? periodEnd(period) : completedDay);
