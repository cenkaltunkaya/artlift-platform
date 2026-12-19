import { istanbulDate } from '@artlift/shared';
import type { Tx } from '../db/prisma.service.js';
import { HttpStatus } from '@nestjs/common';
import { AppError, Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { staffWhere } from '../oncall/oncall.service.js';
import { Prisma } from '../generated/prisma/client.js';

/** @db.Date ↔ "2027-03-01" */
export const toDay = (iso: string) => new Date(`${iso}T00:00:00Z`);
export const dayText = (d: Date) => d.toISOString().slice(0, 10);
export const dayOrNull = (d: Date | null | undefined) => (d ? dayText(d) : null);
export const monthDate = (month: string) => toDay(`${month}-01`);
export const D = (v: string | number | Prisma.Decimal) => new Prisma.Decimal(v.toString());
export const ZERO = new Prisma.Decimal(0);
export const money = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : d.toFixed(2));
export const days1 = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : d.toFixed(1));
export const todayIso = (now = new Date()) => istanbulDate(now);
export const userRef = { select: { id: true, firstName: true, lastName: true } } as const;
export const fullName = (u: { firstName: string; lastName: string } | null | undefined) => (u ? `${u.firstName} ${u.lastName}` : '');

/** Belge sıraları (sunucuda üretilir, değiştirilemez). */
export const STAFF_SEQ = {
  leave: ['LEAVE_REQUEST', 'IZN'],
  advance: ['ADVANCE', 'AVN'],
  expense: ['EXPENSE', 'MSR'],
  assignment: ['ASSET_ASSIGNMENT', 'ZMT'],
} as const;

/**
 * Şirket tarafı kullanıcı mı? Müşteri tarafı roller yalnızca portal.* izinlerine sahiptir; personel uçlarının
 * "kendi verim" yollarına (Zimmetlerim, Belgelerim, Hesabım) erişemez (403).
 */
export function assertCompanyUser(auth: AuthContext) {
  if (auth.customer) throw Errors.forbidden();
  if (![...auth.permissions].some((p) => !p.startsWith('portal.'))) throw Errors.forbidden();
}

/**
 * İç kontrol (gizlilik turu, 19.12.2026): kişi kendi izin / avans / harcama talebini ve kendi mesai kaydını onaylayamaz,
 * reddedemez, düzeltemez; başka bir yetkili karar verir. Firma sahibi (Yetkili) dahil herkese uygulanır (docs/01 Aşama 12
 * B.3: "onaydan sonra yalnızca onaylayan" ile tutarlı dört göz ilkesi).
 */
export function assertNotOwnRequest(auth: AuthContext, ownerUserId: string) {
  if (ownerUserId === auth.userId) throw new AppError(HttpStatus.FORBIDDEN, 'SELF_APPROVAL_FORBIDDEN');
}

/** Kişinin kendi kaydı mı, yoksa yetkisi var mı? Değilse 404 (kaydın varlığı sızmaz). */
export function assertSelfOr(auth: AuthContext, userId: string, ...perms: string[]) {
  if (userId === auth.userId) return;
  if (perms.some((p) => auth.permissions.has(p))) return;
  throw Errors.notFound();
}

/** Firmanın aktif şirket personeli mi? */
export async function assertStaffUser(tx: Tx, userId: string, opts: { allowArchived?: boolean } = {}) {
  const ok = await tx.user.count({
    where: opts.allowArchived ? { id: userId, roleAssignments: { some: { role: { side: 'COMPANY' } } } } : { ...staffWhere, id: userId },
  });
  if (!ok) throw Errors.badRequest('STAFF_NOT_FOUND');
}

/**
 * Belirli günde (Türkiye saati) onaylı izinde olan personel. Tatildeki kişiye iş bildirimi gitmez (havuz, mahsur kalma,
 * nöbet); ofis arıza atarken "izinde" görür.
 */
export async function onLeaveUserIds(tx: Tx, date: string): Promise<Set<string>> {
  const rows = await tx.leaveRequest.findMany({
    where: { status: 'APPROVED', startDate: { lte: toDay(date) }, endDate: { gte: toDay(date) } },
    select: { userId: true },
  });
  return new Set(rows.map((r) => r.userId));
}

/** Para birimi biçimi (bildirim metinleri için). */
export const amountText = (d: Prisma.Decimal | string) => (typeof d === 'string' ? d : d.toFixed(2));

/** Yıllık izin bakiyesi (hareketlerin toplamı). */
export async function leaveBalance(tx: Tx, userId: string): Promise<Prisma.Decimal> {
  const s = await tx.leaveLedger.aggregate({ where: { userId }, _sum: { days: true } });
  return s._sum.days ?? ZERO;
}

/** Personel hesabı bakiyesi: + personel firmaya borçlu, − firma personele borçlu. */
export async function staffBalance(tx: Tx, userId: string): Promise<Prisma.Decimal> {
  const s = await tx.staffLedger.aggregate({ where: { userId }, _sum: { amount: true } });
  return s._sum.amount ?? ZERO;
}

/** Personel kasası (tahsilat parası) bakiyesi; kasası yoksa null. */
export async function staffCash(tx: Tx, userId: string): Promise<{ id: string; balance: Prisma.Decimal } | null> {
  const a = await tx.cashAccount.findFirst({ where: { type: 'STAFF', userId, archivedAt: null }, select: { id: true } });
  if (!a) return null;
  const s = await tx.cashMovement.aggregate({ where: { cashAccountId: a.id }, _sum: { amount: true } });
  return { id: a.id, balance: s._sum.amount ?? ZERO };
}

/** Tarama günlüğü (staff_reminder): aynı tür + kayıt + gün için ilk çağrıda true, sonrakilerde false. */
export async function remember(tx: Tx, tenantId: string, kind: string, refId: string | null, refDate: string) {
  const n = await tx.$executeRaw`
    INSERT INTO staff_reminder (id, tenant_id, kind, ref_id, ref_date)
    VALUES (gen_random_uuid(), ${tenantId}::uuid, ${kind}, ${refId}::uuid, ${refDate}::date)
    ON CONFLICT (tenant_id, kind, ref_id, ref_date) DO NOTHING`;
  return n > 0;
}
