import { managingCompanyOf } from '../registry/managed-scope.js';
import {
  NOTIFICATION_CATEGORIES,
  type CustomerNotificationType,
  type MessageKind,
  type NotificationCategory,
} from '@artlift/shared';
import type { Tx } from '../db/prisma.service.js';

/**
 * Aşama 14 — uygulama bildirimi yardımcıları (mimari M.5). Bildirim yalnız oturumu açık cihaza gider; web aboneliği
 * ile uygulama cihazı birlikte varsa aynı telefondaki tarayıcıya ikinci kez gitmez.
 */

/** Tarayıcı bilgisinden telefon/bilgisayar ayrımı (migration'daki kuralla aynı). */
export const formFactorOf = (userAgent: string | null | undefined): 'MOBILE' | 'DESKTOP' =>
  /(mobi|android|iphone|ipad|ipod)/i.test(userAgent ?? '') ? 'MOBILE' : 'DESKTOP';

export interface ActiveDevice {
  id: string;
  userId: string;
  pushStatus: string;
  hasToken: boolean;
  criticalAlerts: boolean;
}

/** İptal edilmemiş ve oturumu açık cihazlar (token hiçbir zaman dışarı verilmez). */
export async function activeDevices(tx: Tx, userIds: string[], now = new Date()): Promise<ActiveDevice[]> {
  if (!userIds.length) return [];
  const rows = await tx.mobileDevice.findMany({
    where: { userId: { in: userIds }, revokedAt: null, sessionId: { not: null } },
    select: {
      id: true,
      userId: true,
      sessionId: true,
      pushStatus: true,
      pushToken: true,
      criticalAlerts: true,
    },
  });
  if (!rows.length) return [];
  const live = new Set(
    (
      await tx.session.findMany({
        where: { id: { in: rows.map((r) => r.sessionId!) }, revokedAt: null, expiresAt: { gt: now } },
        select: { id: true, userId: true },
      })
    ).map((s) => `${s.id}:${s.userId}`),
  );
  return rows
    .filter((r) => live.has(`${r.sessionId}:${r.userId}`))
    .map((r) => ({
      id: r.id,
      userId: r.userId,
      pushStatus: r.pushStatus,
      hasToken: !!r.pushToken,
      criticalAlerts: r.criticalAlerts,
    }));
}

/** Uygulama bildirimi alabilen cihaz: izin verilmiş ve token'ı var. */
export const canReceiveApp = (d: ActiveDevice) => d.pushStatus === 'GRANTED' && d.hasToken;

/**
 * Karar 8: anlık bildirim alamayan kişiler — etkin uygulama cihazlarının hepsi UNSUPPORTED (Google servisi olmayan
 * Android) ve etkin web aboneliği yok. Bu kişilere acil arızada mesai içinde de SMS gider.
 */
export async function usersWithoutPush(tx: Tx, userIds: string[]): Promise<string[]> {
  const ids = [...new Set(userIds)];
  if (!ids.length) return [];
  const devices = await activeDevices(tx, ids);
  const subs = new Set(
    (
      await tx.pushSubscription.findMany({
        where: { userId: { in: ids }, revokedAt: null },
        select: { userId: true },
      })
    ).map((s) => s.userId),
  );
  return ids.filter((id) => {
    const mine = devices.filter((d) => d.userId === id);
    return mine.length > 0 && mine.every((d) => d.pushStatus === 'UNSUPPORTED') && !subs.has(id);
  });
}

/** Kişinin bu kategoride uygulama bildirimini kapatmış olanları (kilitli kategoride boş). */
export async function pushOptedOut(
  tx: Tx,
  userIds: string[],
  category: NotificationCategory,
): Promise<Set<string>> {
  if (!userIds.length || NOTIFICATION_CATEGORIES[category].locked) return new Set();
  return new Set(
    (
      await tx.notificationPreference.findMany({
        where: { userId: { in: userIds }, category, channel: 'PUSH', enabled: false },
        select: { userId: true },
      })
    ).map((p) => p.userId),
  );
}

// ---------- Müşteri bildirimleri ----------

/**
 * Müşteri mesajı (SMS/e-posta) → müşteri uygulama bildirimi eşlemesi. Giden kutusuna bu türlerden biri bina/cari için
 * yazıldığında aynı işlemde ilgili portal kullanıcılarına zil + uygulama bildirimi yazılır. `permission`: alıcının
 * müşteri rolünde bulunması gereken portal izni ("bina yöneticisi" = portal.approve).
 */
export const CUSTOMER_APP_EVENTS: Partial<
  Record<MessageKind, { type: CustomerNotificationType; permission: string; reporter?: boolean }>
> = {
  FAULT_ON_THE_WAY: { type: 'portal.fault_on_the_way', permission: 'portal.approve', reporter: true },
  FAULT_FORM: { type: 'portal.fault_closed', permission: 'portal.approve', reporter: true },
  // Ofisin açtığı arızada yöneticiye "arızanız alındı" (SMS'in uygulama karşılığı; Karar 6 anahtarı bununla çalışır).
  FAULT_OFFICE_RECEIVED: { type: 'portal.fault_received', permission: 'portal.approve' },
  MAINTENANCE_FORM: { type: 'portal.maintenance_done', permission: 'portal.approve' },
  // İmzasız formun SMS'i ile e-postası aynı olayın iki kanalı: uygulama bildirimi tek yazılır (kayıt başına tekrar önleme).
  MAINTENANCE_UNSIGNED: { type: 'portal.maintenance_done', permission: 'portal.approve' },
  FAULT_UNSIGNED: { type: 'portal.fault_closed', permission: 'portal.approve', reporter: true },
  QUOTE_SENT: { type: 'portal.quote_sent', permission: 'portal.quote' },
  QUOTE_RENEWAL_SENT: { type: 'portal.quote_sent', permission: 'portal.quote' },
  WORK_ORDER_CUSTOMER_WAIT: { type: 'portal.work_order_customer_wait', permission: 'portal.workorder' },
  WORK_ORDER_DELIVERED: { type: 'portal.work_order_delivered', permission: 'portal.workorder' },
  WORK_ORDER_DELIVERED_UNSIGNED: { type: 'portal.work_order_delivered', permission: 'portal.workorder' },
  INSPECTION_LABEL_DUE: { type: 'portal.label_due', permission: 'portal.inspection' },
  INSPECTION_APPOINTMENT: { type: 'portal.inspection_appointment', permission: 'portal.inspection' },
  // Makbuz bildirimi ödeme yapan yöneticiye (portal.pay); ekstreyi gören sakin/görevliye her tahsilatta bildirim gitmez.
  PAYMENT_RECEIPT: { type: 'portal.payment_receipt', permission: 'portal.pay' },
};

/** Bu türün SMS'i, uygulama bildirimi açık kişiye "Karar 6" anahtarıyla atlanabilir mi (eşdeğer bildirim yazılıyor mu). */
export const smsReplaceableByApp = (kind: MessageKind) => !!CUSTOMER_APP_EVENTS[kind];

/**
 * Bina/cari kapsamındaki aktif portal kullanıcıları (müşteri rolü bu izni içeren). Bina verilirse binaya veya binanın
 * carisine atanmış olanlar; yalnız cari verilirse cariye veya carinin binalarına atanmış olanlar.
 */
export async function customerRecipients(
  tx: Tx,
  scope: { buildingId?: string | null; customerId?: string | null },
  permission: string,
): Promise<{ id: string; phone: string }[]> {
  let customerId = scope.customerId ?? null;
  const buildingIds: string[] = [];
  if (scope.buildingId) {
    const b = await tx.building.findUnique({ where: { id: scope.buildingId }, select: { customerId: true } });
    if (!b) return [];
    customerId = b.customerId;
    buildingIds.push(scope.buildingId);
  } else if (customerId) {
    buildingIds.push(
      ...(await tx.building.findMany({ where: { customerId, archivedAt: null }, select: { id: true } })).map(
        (b) => b.id,
      ),
    );
  } else return [];
  // Yönetim şirketi (ADR-0013): binayı yöneten şirketin kullanıcıları da alıcıdır.
  const company = customerId ? await managingCompanyOf(tx, customerId) : null;
  const or = [
    ...(customerId ? [{ scopeType: 'CUSTOMER' as const, scopeId: customerId }] : []),
    ...(company ? [{ scopeType: 'CUSTOMER' as const, scopeId: company }] : []),
    ...(buildingIds.length ? [{ scopeType: 'BUILDING' as const, scopeId: { in: buildingIds } }] : []),
  ];
  return tx.user.findMany({
    where: {
      status: 'ACTIVE',
      archivedAt: null,
      roleAssignments: {
        some: { role: { side: 'CUSTOMER', archivedAt: null, permissions: { some: { permission } } }, OR: or },
      },
    },
    select: { id: true, phone: true },
  });
}

/** Kişi müşteri tarafı mı (şirket rolü yok, müşteri rolü var). */
export async function customerSideUserIds(tx: Tx, userIds: string[]): Promise<string[]> {
  if (!userIds.length) return [];
  const rows = await tx.user.findMany({
    where: {
      id: { in: userIds },
      status: 'ACTIVE',
      archivedAt: null,
      roleAssignments: {
        some: { role: { side: 'CUSTOMER', archivedAt: null } },
        none: { role: { side: 'COMPANY' } },
      },
    },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}
