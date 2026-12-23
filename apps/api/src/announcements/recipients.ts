import type { AnnouncementTarget } from '@artlift/shared';
import type { Tx } from '../db/prisma.service.js';

/**
 * 22.12.2026: duyuru hedefinden müşteri tarafı alıcılar. Yalnız etkin, şirket rolü olmayan, aktif (arşivsiz) carilere
 * bağlı portal kullanıcıları. Eşleşme kişinin rol ataması (kapsam + rol) üzerinden yapılır:
 * - ALL: tüm atamalar; SELECTED: seçili cari (carinin ya da binalarının ataması), seçili bina (binanın ya da binanın
 *   carisinin ataması), seçili kişi; DISTRICT: binasının ilçesi seçili ilçelerden biri olan atamalar.
 * - Rol süzgeci (boş = hepsi) seçilen kişiler dışındaki eşleşmelere uygulanır (adıyla seçilen kişiye her zaman gider).
 */
export type AnnouncementRecipient = { userId: string; customerId: string; buildingId: string | null; roleKey: string | null; phone: string };

export const normDistrict = (s: string) => s.trim().toLocaleLowerCase('tr');

export async function announcementRecipients(tx: Tx, target: AnnouncementTarget): Promise<AnnouncementRecipient[]> {
  const assignments = await tx.roleAssignment.findMany({
    where: { scopeId: { not: null }, scopeType: { in: ['CUSTOMER', 'BUILDING'] }, role: { side: 'CUSTOMER', archivedAt: null }, user: { status: 'ACTIVE', archivedAt: null } },
    select: { userId: true, scopeType: true, scopeId: true, role: { select: { systemKey: true } }, user: { select: { phone: true } } },
    orderBy: { createdAt: 'asc' },
  });
  if (!assignments.length) return [];
  const staff = new Set(
    (
      await tx.roleAssignment.findMany({
        where: { userId: { in: [...new Set(assignments.map((a) => a.userId))] }, role: { side: 'COMPANY' } },
        select: { userId: true },
      })
    ).map((a) => a.userId),
  );
  const buildings = await tx.building.findMany({
    where: { archivedAt: null, customer: { status: 'ACTIVE', archivedAt: null } },
    select: { id: true, customerId: true, district: true },
  });
  const byId = new Map(buildings.map((b) => [b.id, b]));
  const byCustomer = new Map<string, typeof buildings>();
  for (const b of buildings) byCustomer.set(b.customerId, [...(byCustomer.get(b.customerId) ?? []), b]);
  const customers = new Set((await tx.customer.findMany({ where: { status: 'ACTIVE', archivedAt: null }, select: { id: true } })).map((c) => c.id));

  const pickedCustomers = new Set(target.customerIds);
  const pickedBuildings = new Set(target.buildingIds);
  const pickedUsers = new Set(target.userIds);
  const districts = new Set(target.districts.map(normDistrict));
  const roles = new Set<string>(target.roleKeys);

  const out = new Map<string, AnnouncementRecipient>();
  for (const a of assignments) {
    if (staff.has(a.userId) || out.has(a.userId)) continue;
    const scoped = a.scopeType === 'BUILDING' ? [byId.get(a.scopeId!)].filter((b): b is (typeof buildings)[number] => !!b) : (byCustomer.get(a.scopeId!) ?? []);
    const customerId = a.scopeType === 'CUSTOMER' ? a.scopeId! : scoped[0]?.customerId;
    // Bina ataması arşivli binadaysa düşer; cari ataması binasız caride de geçerlidir.
    if (!customerId || !customers.has(customerId) || (a.scopeType === 'BUILDING' && !scoped.length)) continue;
    const roleOk = !roles.size || roles.has(a.role.systemKey ?? '');
    let match = false;
    if (target.mode === 'ALL') match = roleOk;
    else if (target.mode === 'SELECTED')
      match = pickedUsers.has(a.userId) || (roleOk && (pickedCustomers.has(customerId) || scoped.some((b) => pickedBuildings.has(b.id))));
    else match = roleOk && scoped.some((b) => !!b.district && districts.has(normDistrict(b.district)));
    if (!match) continue;
    out.set(a.userId, {
      userId: a.userId,
      customerId,
      buildingId: a.scopeType === 'BUILDING' ? a.scopeId! : scoped.length === 1 ? scoped[0]!.id : null,
      roleKey: a.role.systemKey,
      phone: a.user.phone,
    });
  }
  return [...out.values()];
}
