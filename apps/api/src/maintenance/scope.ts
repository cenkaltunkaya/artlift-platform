import type { Prisma } from '../generated/prisma/client.js';

/** Teknisyenin bu ayki bakımları: asansör kartındaki teknisyen (devredilmediyse), devralan veya yapan kişi. */
export const mineOr = (userId: string): Prisma.MaintenanceWhereInput[] => [
  { reassignedAt: null, elevator: { maintenanceTechnicianId: userId } },
  { reassignedAt: { not: null }, assignedTechnicianId: userId },
  { performedById: userId },
];

export const periodDate = (p: string) => new Date(`${p}-01T00:00:00Z`);
