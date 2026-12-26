import type { Tx } from '../db/prisma.service.js';

/**
 * Yönetim şirketi kapsamı (26.12.2026, ADR-0013). Yönetim şirketi ayrı caridir; yönettiği apartmanlar ona bağlı
 * carilerdir (tek seviye). Portalda **cari ataması** şirketteyse kişi bağlı carilerin tümünü görür; bina ataması
 * yukarı yalnız kendi carisine çıkar, şirkete ve kardeş carilere tırmanmaz. Bağ kaldırılınca erişim o an kesilir
 * (kapsam her istekte buradan çözülür, kopyası tutulmaz).
 */

/** Verilen cariler + (şirket olanların) yönettiği, arşivlenmemiş bağlı cariler. */
export async function withManagedCustomers(tx: Tx, customerIds: string[]): Promise<string[]> {
  if (!customerIds.length) return [];
  const managed = await tx.customer.findMany({
    where: { parentCustomerId: { in: customerIds }, archivedAt: null, parent: { isManagementCompany: true, archivedAt: null } },
    select: { id: true },
  });
  return [...new Set([...customerIds, ...managed.map((c) => c.id)])];
}

/** Carinin bağlı olduğu yönetim şirketi (yoksa null): bildirim alıcılarına şirketin yöneticilerini eklemek için. */
export async function managingCompanyOf(tx: Tx, customerId: string): Promise<string | null> {
  const c = await tx.customer.findUnique({ where: { id: customerId }, select: { parent: { select: { id: true, isManagementCompany: true, archivedAt: true } } } });
  return c?.parent && c.parent.isManagementCompany && !c.parent.archivedAt ? c.parent.id : null;
}

/** Yönetim şirketine yalnız "bina yöneticisi" rolüyle kişi eklenir (sakin/görevli tüm binaları görmesin). */
export const MANAGEMENT_ROLE_KEY = 'building_manager';
