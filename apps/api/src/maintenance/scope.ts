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
