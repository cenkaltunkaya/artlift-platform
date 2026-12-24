import { HttpStatus, Injectable } from '@nestjs/common';
import { randomBytes, randomInt } from 'node:crypto';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';
import {
  createInviteSchema,
  INVITE_ALPHABET,
  istanbulDate,
  labelStatus,
  localParts,
  KVKK_VERSION,
  OPEN_FAULT_STATUSES,
  portalAddSchema,
  portalFaultSchema,
  registerSchema,
  searchKey,
  type CustomerRoleKey,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { AppError, Errors } from '../common/errors.js';
import type { AuthContext, TenantContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { hashPassword } from '../auth/password.js';
import { FaultService } from '../faults/fault.service.js';
import { ManagerNotifyService } from '../field/manager-notify.service.js';
import { enqueue, notifyUsers } from '../messaging/outbox.js';
import { randomDigits, safeEqualHex, sha256 } from '../common/crypto.js';
import { SettingsService } from '../settings/settings.service.js';
import { StaffPhotoUrls } from '../users/user-photo.service.js';
import type { Prisma } from '../generated/prisma/client.js';

type RegisterInput = z.output<typeof registerSchema>;
type InviteInput = z.output<typeof createInviteSchema>;
type PortalFaultInput = z.output<typeof portalFaultSchema>;
type PortalAddInput = z.output<typeof portalAddSchema>;
export type PortalAddSource = 'manual' | 'quote' | 'convert';
/** Onaylanınca carinin yetkilisini portala kendiliğinden ekleyen teklif türleri (20.12.2026). */
export const PORTAL_AUTO_TYPES = ['MAINTENANCE', 'REVISION', 'INSTALLATION'] as const;
type Ctx = { tenantId: string; userId: string; ip: string };
/** guvenlik-03: portaldan kişi başına saatte en çok bu kadar (mahsur olmayan) yeni arıza kaydı. */
const PORTAL_FAULTS_PER_HOUR = 5;
/** guvenlik-02: kayıt doğrulama kodu — 10 dk geçerli, 5 yanlış denemede yanar; numara başına 15 dk'da 3, günde 5 SMS. */
const REGISTER_CODE_TTL_MIN = 10;
const REGISTER_CODE_MAX_ATTEMPTS = 5;
const REGISTER_CODE_PER_WINDOW = 3;
const REGISTER_CODE_WINDOW_MIN = 15;
const REGISTER_CODE_PER_DAY = 5;
const registerCodeHash = (phone: string, code: string) => sha256(`portal-register:${phone}:${code}`);
/** Açık arızaya eklenen müşteri notlarıyla açıklamanın en fazla uzunluğu. */
const PORTAL_FAULT_NOTE_MAX = 3000;
/** Portal asansör sayfasında gösterilen geçmiş kayıt üst sınırı (pratikte "tümü"). */
const PORTAL_HISTORY_MAX = 600;

/** Müşteri tarafı kişinin portal kapsamı. */
export type PortalScope = { buildingIds: string[]; managerBuildingIds: string[]; staffBuildingIds: string[] };

const customerAssignment = { role: { side: 'CUSTOMER' as const, archivedAt: null } };

/**
 * Portalda asansörün iş durumu (Aşama 8): montajdaki asansör "Montajda"; revizyon iş emri "Devam ediyor" iken
 * "Revizyonda". Tüm müşteri rolleri görür (görevli/sakin iş emrinin kendisini görmez).
 */
export type ElevatorWorkStatus = 'INSTALLING' | 'REVISION' | null;
export async function revisionElevatorIds(tx: Tx, elevatorIds: string[]): Promise<Set<string>> {
  if (!elevatorIds.length) return new Set();
  const rows = await tx.workOrder.findMany({ where: { type: 'REVISION', status: 'IN_PROGRESS', elevatorIds: { hasSome: elevatorIds } }, select: { elevatorIds: true } });
  return new Set(rows.flatMap((r) => r.elevatorIds));
}
function workStatusOf(e: { id: string; lifecycle: string }, revising: Set<string>): ElevatorWorkStatus {
  if (e.lifecycle === 'INSTALLING') return 'INSTALLING';
  return revising.has(e.id) ? 'REVISION' : null;
}

function inviteCode() {
  return Array.from({ length: 8 }, () => INVITE_ALPHABET[randomInt(INVITE_ALPHABET.length)]).join('');
}

@Injectable()
export class PortalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly faults: FaultService,
    private readonly notify: ManagerNotifyService,
    private readonly settings: SettingsService,
    private readonly photos: StaffPhotoUrls,
  ) {}

  /** Etiket durumu (tüm müşteri rolleri): Geçerli / Yaklaşıyor / Süresi geçti / Yok — Türkiye gününe göre. */
  async labelStatusFn(tenantId: string) {
    const s = await this.settings.inspectionSettings(tenantId);
    const due = Math.max(...s.reminderDays);
    const day = istanbulDate();
    return (color: string, validUntil: Date | null) => labelStatus(color, validUntil ? validUntil.toISOString().slice(0, 10) : null, day, due).status;
  }

  // ---------- Kapsam ----------

  /** Kişinin bağlı olduğu binalar: bina atamaları + cari atamalarındaki tüm (arşivlenmemiş) binalar. */
  async scope(tx: Tx, userId: string): Promise<PortalScope> {
    const assignments = await tx.roleAssignment.findMany({ where: { userId, ...customerAssignment }, select: { scopeType: true, scopeId: true, role: { select: { systemKey: true } } } });
    const resolve = async (list: typeof assignments) => {
      const direct = list.filter((a) => a.scopeType === 'BUILDING' && a.scopeId).map((a) => a.scopeId!);
      const customers = list.filter((a) => a.scopeType === 'CUSTOMER' && a.scopeId).map((a) => a.scopeId!);
      const viaCustomer = customers.length
        ? (await tx.building.findMany({ where: { customerId: { in: customers }, archivedAt: null }, select: { id: true } })).map((b) => b.id)
        : [];
      return [...new Set([...direct, ...viaCustomer])];
    };
    return {
      buildingIds: await resolve(assignments),
      managerBuildingIds: await resolve(assignments.filter((a) => a.role.systemKey === 'building_manager')),
      staffBuildingIds: await resolve(assignments.filter((a) => a.role.systemKey === 'building_staff')),
    };
  }

  private async assertElevatorInScope(tx: Tx, auth: AuthContext, elevatorId: string) {
    const { buildingIds } = await this.scope(tx, auth.userId);
    const e = await tx.elevator.findUnique({ where: { id: elevatorId }, select: { id: true, buildingId: true, archivedAt: true } });
    // Kapsam dışı kaydın varlığı bile sızmaz: 404.
    if (!e || e.archivedAt || !buildingIds.includes(e.buildingId)) throw Errors.notFound();
    return e;
  }

  // ---------- Kayıt ----------

  /**
   * Kayıt sayfası için kodun neye ait olduğu (davetteki rol, bina/cari adı).
   * Denetim guvenlik-20: asansör kodları sıralıdır (AL-00001…); oturumsuz sorguda bina adı DÖNMEZ (kodları sırayla
   * deneyen biri müşteri listesini çıkaramasın). Bina adı kayıt gönderildikten sonra yanıtta gelir. Davet kodları
   * rastgele ve elden verildiği için adı göstermeye devam eder.
   */
  async resolveCode(tenant: TenantContext, code: string) {
    const phoneCode = await this.phoneCodeRequired(tenant.id);
    return this.prisma.tx(tenant.id, async (tx) => {
      const r = await this.findCode(tx, code);
      if (!r) throw Errors.notFound();
      return r.kind === 'invite'
        ? { kind: 'invite' as const, roleKey: r.roleKey, scopeType: r.scopeType, name: r.name, phoneCode }
        : { kind: 'elevator' as const, roleKey: null, scopeType: 'BUILDING' as const, name: '', phoneCode };
    });
  }

  /** guvenlik-02: firma ayarı (varsayılan kapalı) — kayıtta telefona doğrulama kodu istenir mi? */
  private async phoneCodeRequired(tenantId: string) {
    const t = await this.prisma.client.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } });
    return (t?.settings as { portalRegisterPhoneCode?: boolean } | null)?.portalRegisterPhoneCode === true;
  }

  /**
   * guvenlik-02: kayıt formundaki numaraya doğrulama kodu gönderir (yalnız ayar açıksa ve kod geçerliyse).
   * Numara zaten kayıtlıysa ya da sınır dolduysa SMS gitmez ama cevap aynıdır (numara kayıtlı mı belli olmasın).
   */
  async requestRegisterCode(tenant: TenantContext, input: { code: string; phone: string }) {
    if (!(await this.phoneCodeRequired(tenant.id))) return { required: false as const };
    await this.prisma.tx(tenant.id, async (tx) => {
      if (!(await this.findCode(tx, input.code))) throw Errors.badRequest('INVALID_INVITE_CODE');
      if (await tx.user.count({ where: { phone: input.phone } })) return;
      const since = (min: number) => ({ gt: new Date(Date.now() - min * 60_000) });
      const where = { phone: input.phone, purpose: 'PORTAL_REGISTER' as const };
      if ((await tx.verificationCode.count({ where: { ...where, createdAt: since(REGISTER_CODE_WINDOW_MIN) } })) >= REGISTER_CODE_PER_WINDOW) return;
      if ((await tx.verificationCode.count({ where: { ...where, createdAt: since(24 * 60) } })) >= REGISTER_CODE_PER_DAY) return;
      const code = randomDigits(6);
      const expiresAt = new Date(Date.now() + REGISTER_CODE_TTL_MIN * 60_000);
      await tx.verificationCode.create({ data: { tenantId: tenant.id, phone: input.phone, purpose: 'PORTAL_REGISTER', codeHash: registerCodeHash(input.phone, code), expiresAt } });
      await enqueue(tx, tenant.id, { kind: 'PORTAL_REGISTER_CODE', channels: ['SMS'], target: { type: 'PHONE', phone: input.phone }, params: { code }, urgent: true, expiresAt });
    });
    return { required: true as const, minutes: REGISTER_CODE_TTL_MIN };
  }

  /** Kod doğruysa kullanılmış sayar; yanlışsa deneme sayacını (ayrı işlemde, kalıcı) artırır. */
  private async consumeRegisterCode(tenantId: string, phone: string, smsCode: string | undefined) {
    if (!smsCode) throw Errors.badRequest('PHONE_CODE_REQUIRED');
    const ok = await this.prisma.tx(tenantId, async (tx) => {
      const vc = await tx.verificationCode.findFirst({ where: { phone, purpose: 'PORTAL_REGISTER', usedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } });
      if (!vc || vc.attempts >= REGISTER_CODE_MAX_ATTEMPTS) return false;
      if (!safeEqualHex(registerCodeHash(phone, smsCode), vc.codeHash)) {
        await tx.verificationCode.update({ where: { id: vc.id }, data: { attempts: { increment: 1 } } });
        return false;
      }
      const { count } = await tx.verificationCode.updateMany({ where: { id: vc.id, usedAt: null }, data: { usedAt: new Date() } });
      return count === 1;
    });
    if (!ok) throw Errors.badRequest('INVALID_PHONE_CODE');
  }

  private async findCode(tx: Tx, raw: string) {
    const code = raw.trim().toUpperCase();
    const invite = await tx.inviteCode.findFirst({ where: { code: { equals: code, mode: 'insensitive' }, archivedAt: null } });
    if (invite) {
      if (invite.validUntil && invite.validUntil < new Date()) return null;
      if (invite.maxUses !== null && invite.usedCount >= invite.maxUses) return null;
      const role = await tx.role.findUnique({ where: { id: invite.roleId }, select: { systemKey: true } });
      const name =
        invite.scopeType === 'CUSTOMER'
          ? (await tx.customer.findUnique({ where: { id: invite.scopeId! }, select: { name: true } }))?.name
          : (await tx.building.findUnique({ where: { id: invite.scopeId! }, select: { name: true } }))?.name;
      return { kind: 'invite' as const, id: invite.id, roleId: invite.roleId, roleKey: role?.systemKey as CustomerRoleKey, scopeType: invite.scopeType as 'BUILDING' | 'CUSTOMER', scopeId: invite.scopeId!, name: name ?? '' };
    }
    // Aday carinin ve montajdaki (Aşama 8) asansörle portal kaydı yapılamaz.
    const e = await tx.elevator.findFirst({
      where: { code: { equals: code, mode: 'insensitive' }, archivedAt: null, lifecycle: 'ACTIVE', building: { customer: { status: 'ACTIVE' } } },
      select: { building: { select: { id: true, name: true } } },
    });
    if (e) return { kind: 'elevator' as const, scopeId: e.building.id, name: e.building.name };
    return null;
  }

  /**
   * Kayıt: kişi "onay bekliyor" olarak oluşur ve onaylanana kadar giriş yapamaz.
   * Yönetici kaydını ofis, görevli/sakin kaydını binanın yöneticisi (yoksa ofis) onaylar.
   */
  async register(tenant: TenantContext, input: RegisterInput, ip: string) {
    const passwordHash = await hashPassword(input.password);
    // guvenlik-02: ayar açıksa numaranın sahibi olduğunu SMS koduyla kanıtlamadan başvuru oluşmaz.
    const phoneVerified = await this.phoneCodeRequired(tenant.id);
    if (phoneVerified) {
      const valid = await this.prisma.tx(tenant.id, async (tx) => !!(await this.findCode(tx, input.code)));
      if (!valid) throw Errors.badRequest('INVALID_INVITE_CODE');
      await this.consumeRegisterCode(tenant.id, input.phone, input.smsCode);
    }
    return this.prisma.tx(tenant.id, async (tx) => {
      const r = await this.findCode(tx, input.code);
      if (!r) throw Errors.badRequest('INVALID_INVITE_CODE');
      let roleId: string;
      let roleKey: CustomerRoleKey;
      if (r.kind === 'invite') {
        roleId = r.roleId;
        roleKey = r.roleKey;
      } else {
        if (!input.roleKey) throw Errors.badRequest('ROLE_REQUIRED');
        roleKey = input.roleKey;
        const role = await tx.role.findFirst({ where: { systemKey: roleKey, archivedAt: null }, select: { id: true } });
        if (!role) throw Errors.badRequest('ROLE_NOT_FOUND');
        roleId = role.id;
      }
      const scopeType = r.kind === 'invite' ? r.scopeType : 'BUILDING';
      if (await tx.user.count({ where: { phone: input.phone } })) throw Errors.conflict('PHONE_TAKEN');
      const user = await tx.user.create({
        data: {
          tenantId: tenant.id,
          firstName: input.firstName,
          lastName: input.lastName,
          phone: input.phone,
          email: input.email,
          passwordHash,
          status: 'PENDING',
          kvkkConsentAt: new Date(),
          kvkkConsentVersion: KVKK_VERSION,
          roleAssignments: { create: { tenantId: tenant.id, roleId, scopeType, scopeId: r.scopeId } },
        },
      });
      if (r.kind === 'invite') await tx.inviteCode.update({ where: { id: r.id }, data: { usedCount: { increment: 1 } } });
      const approvers = await this.approverIds(tx, roleKey, scopeType, r.scopeId);
      // Aşama 14: bina yöneticisinin uygulamasına da gider; kilit ekranı metni (notifications.push.portal_pending) adsızdır.
      await notifyUsers(tx, tenant.id, approvers, 'portal.pending', { userId: user.id, name: `${user.firstName} ${user.lastName}`, place: r.name, roleKey });
      await this.audit.log(tx, {
        tenantId: tenant.id,
        userId: user.id,
        action: 'portal.register',
        entityType: 'user',
        entityId: user.id,
        after: { roleKey, scopeType, scopeId: r.scopeId, via: r.kind, phoneVerified },
        ip,
      });
      return { status: 'PENDING' as const, place: r.name };
    });
  }

  /** Kaydı kim onaylar: yönetici → ofis; görevli/sakin → binanın (veya carinin) yöneticisi, yoksa ofis. */
  private async approverIds(tx: Tx, roleKey: CustomerRoleKey, scopeType: string, scopeId: string) {
    if (roleKey !== 'building_manager' && scopeType === 'BUILDING') {
      const b = await tx.building.findUnique({ where: { id: scopeId }, select: { customerId: true } });
      const managers = await tx.user.findMany({
        where: {
          status: 'ACTIVE',
          archivedAt: null,
          roleAssignments: {
            some: {
              role: { systemKey: 'building_manager' },
              OR: [{ scopeType: 'BUILDING', scopeId }, ...(b ? [{ scopeType: 'CUSTOMER' as const, scopeId: b.customerId }] : [])],
            },
          },
        },
        select: { id: true },
      });
      if (managers.length) return managers.map((m) => m.id);
    }
    const office = await tx.user.findMany({
      where: {
        status: 'ACTIVE',
        archivedAt: null,
        roleAssignments: { some: { role: { OR: [{ systemKey: 'owner' }, { permissions: { some: { permission: 'portal.manage' } } }] } } },
      },
      select: { id: true },
    });
    return office.map((o) => o.id);
  }

  // ---------- Onay ----------

  private pendingSelect = {
    id: true,
    firstName: true,
    lastName: true,
    phone: true,
    email: true,
    status: true,
    createdAt: true,
    archivedAt: true,
    roleAssignments: {
      where: customerAssignment,
      select: { scopeType: true, scopeId: true, role: { select: { id: true, name: true, systemKey: true } } },
    },
  } satisfies Prisma.UserSelect;

  /** Kişinin atamalarına bina/cari adı ekler. */
  private async withPlaces(tx: Tx, users: Prisma.UserGetPayload<{ select: PortalService['pendingSelect'] }>[]) {
    const bIds = users.flatMap((u) => u.roleAssignments.filter((a) => a.scopeType === 'BUILDING').map((a) => a.scopeId!));
    const cIds = users.flatMap((u) => u.roleAssignments.filter((a) => a.scopeType === 'CUSTOMER').map((a) => a.scopeId!));
    const bs = new Map((await tx.building.findMany({ where: { id: { in: bIds } }, select: { id: true, name: true, customer: { select: { name: true } } } })).map((b) => [b.id, b]));
    const cs = new Map((await tx.customer.findMany({ where: { id: { in: cIds } }, select: { id: true, name: true } })).map((c) => [c.id, c]));
    return users.map((u) => ({
      ...u,
      roleAssignments: u.roleAssignments.map((a) => ({
        ...a,
        place: a.scopeType === 'BUILDING' ? (bs.get(a.scopeId!)?.name ?? '') : (cs.get(a.scopeId!)?.name ?? ''),
        customerName: a.scopeType === 'BUILDING' ? (bs.get(a.scopeId!)?.customer.name ?? '') : (cs.get(a.scopeId!)?.name ?? ''),
      })),
    }));
  }

  /** Bina yöneticisinin onaylayabileceği bekleyen kayıtlar (kendi binalarındaki görevli/sakin). */
  async myApprovals(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const { managerBuildingIds } = await this.scope(tx, auth.userId);
      const users = await tx.user.findMany({
        where: {
          status: 'PENDING',
          archivedAt: null,
          roleAssignments: { some: { ...customerAssignment, scopeType: 'BUILDING', scopeId: { in: managerBuildingIds }, role: { side: 'CUSTOMER', systemKey: { not: 'building_manager' } } } },
        },
        select: this.pendingSelect,
        orderBy: { createdAt: 'asc' },
      });
      return this.withPlaces(tx, users);
    });
  }

  /** Ofis: müşteri tarafı kişiler (bekleyen / aktif / pasif). */
  async customerUsers(auth: AuthContext, q: { status?: 'PENDING' | 'ACTIVE' | 'INACTIVE'; q?: string; customerId?: string; buildingId?: string }) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const scopeFilter: Prisma.RoleAssignmentWhereInput[] = [];
      if (q.buildingId) {
        const b = await tx.building.findUnique({ where: { id: q.buildingId }, select: { customerId: true } });
        scopeFilter.push({ scopeType: 'BUILDING', scopeId: q.buildingId });
        if (b) scopeFilter.push({ scopeType: 'CUSTOMER', scopeId: b.customerId });
      }
      if (q.customerId) {
        const bIds = (await tx.building.findMany({ where: { customerId: q.customerId }, select: { id: true } })).map((b) => b.id);
        scopeFilter.push({ scopeType: 'CUSTOMER', scopeId: q.customerId }, { scopeType: 'BUILDING', scopeId: { in: bIds } });
      }
      const words = q.q ? searchKey(q.q).split(' ').filter(Boolean) : [];
      const users = await tx.user.findMany({
        where: {
          ...(q.status === 'INACTIVE' ? { OR: [{ status: 'INACTIVE' }, { archivedAt: { not: null } }] } : q.status ? { status: q.status, archivedAt: null } : {}),
          roleAssignments: { some: { ...customerAssignment, ...(scopeFilter.length ? { OR: scopeFilter } : {}) } },
          AND: words.map((w) => ({ OR: [{ firstName: { contains: w, mode: 'insensitive' as const } }, { lastName: { contains: w, mode: 'insensitive' as const } }, { phone: { contains: w.replace(/\D/g, '') || w } }] })),
        },
        select: this.pendingSelect,
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
        take: 200,
      });
      return this.withPlaces(tx, users);
    });
  }

  /** Onay veya ret: ofis (portal.manage) herkesi; bina yöneticisi kendi binasının görevli/sakinini. */
  async decide(auth: AuthContext, userId: string, approve: boolean, reason: string, ip: string) {
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const u = await tx.user.findUnique({ where: { id: userId }, select: { ...this.pendingSelect, phone: true } });
      if (!u || !u.roleAssignments.length) throw Errors.notFound();
      if (!auth.permissions.has('portal.manage')) {
        if (!auth.permissions.has('portal.approve')) throw Errors.forbidden();
        const { managerBuildingIds } = await this.scope(tx, auth.userId);
        const ok = u.roleAssignments.every((a) => a.role.systemKey !== 'building_manager' && a.scopeType === 'BUILDING' && managerBuildingIds.includes(a.scopeId!));
        if (!ok) throw Errors.notFound();
      }
      if (u.status !== 'PENDING' || u.archivedAt) throw Errors.conflict('NOT_PENDING');
      await tx.user.update({
        where: { id: userId },
        data: approve ? { status: 'ACTIVE' } : { status: 'INACTIVE', archivedAt: new Date() },
      });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: approve ? 'portal.approve' : 'portal.reject',
        entityType: 'user',
        entityId: userId,
        after: { reason: reason || undefined },
        ip,
      });
      // Onayda giriş bağlantılı SMS; retde "kaydınız onaylanmadı" SMS'i (gerekçe yazılmaz). Aynı işlemde giden kutusuna.
      const ref = { type: 'user', id: userId };
      if (approve) await notifyUsers(tx, auth.tenantId, [userId], 'portal.registration_approved', { url: '/portal' });
      if (approve) await this.notify.toPhone(tx, auth.tenantId, u.phone, 'PORTAL_APPROVED', { link: `${await this.notify.origin(auth.tenantId, tx)}/login` }, { ref, dedupe: `PORTAL_APPROVED:${userId}`, createdById: auth.userId });
      else await this.notify.toPhone(tx, auth.tenantId, u.phone, 'PORTAL_REJECTED', {}, { ref, dedupe: `PORTAL_REJECTED:${userId}`, createdById: auth.userId });
      return { phone: u.phone };
    });
    return { ok: true };
  }

  /** Ofis: aktif müşteri kullanıcısını pasife alır (taşındı, görevi bitti vb.). */
  async deactivate(auth: AuthContext, userId: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const u = await tx.user.findFirst({ where: { id: userId, roleAssignments: { some: customerAssignment } }, select: { id: true, roleAssignments: { select: { role: { select: { side: true } } } } } });
      if (!u) throw Errors.notFound();
      // Güvenlik incelemesi (22.12.2026): personel rolü de olan kişi (ör. yetkili, kendi apartmanının yöneticisi)
      // portal ekranından pasife alınamaz; personel işten ayrılışı Personel sayfasındaki kendi akışıyla yapılır.
      if (u.roleAssignments.some((a) => a.role.side === 'COMPANY')) throw Errors.forbidden();
      await tx.user.update({ where: { id: userId }, data: { status: 'INACTIVE', archivedAt: new Date() } });
      await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date(), revokeReason: 'USER_ARCHIVED' } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'portal.deactivate', entityType: 'user', entityId: userId, ip });
      return { ok: true };
    });
  }

  // ---------- Davet kodları ----------

  async invites(auth: AuthContext, scopeType: string, scopeId: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.inviteCode.findMany({ where: { scopeType: scopeType as 'BUILDING' | 'CUSTOMER', scopeId, archivedAt: null }, orderBy: { createdAt: 'desc' } });
      const roles = new Map((await tx.role.findMany({ where: { id: { in: rows.map((r) => r.roleId) } }, select: { id: true, systemKey: true } })).map((r) => [r.id, r.systemKey]));
      return rows.map((r) => ({ ...r, roleKey: roles.get(r.roleId) ?? null, expired: (!!r.validUntil && r.validUntil < new Date()) || (r.maxUses !== null && r.usedCount >= r.maxUses) }));
    });
  }

  async createInvite(auth: AuthContext, input: InviteInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const target =
        input.scopeType === 'BUILDING'
          ? (await tx.building.findFirst({ where: { id: input.scopeId, archivedAt: null }, select: { customer: { select: { status: true } } } }))?.customer
          : await tx.customer.findFirst({ where: { id: input.scopeId, archivedAt: null }, select: { status: true } });
      if (!target) throw Errors.badRequest('SCOPE_NOT_FOUND');
      // Aday cari portala giremez (davet kodu verilmez).
      if (target.status === 'PROSPECT') throw Errors.conflict('CUSTOMER_IS_PROSPECT');
      const role = await tx.role.findFirst({ where: { systemKey: input.roleKey, archivedAt: null }, select: { id: true } });
      if (!role) throw Errors.badRequest('ROLE_NOT_FOUND');
      let code = inviteCode();
      while (await tx.inviteCode.count({ where: { code } })) code = inviteCode();
      const r = await tx.inviteCode.create({
        data: {
          tenantId: auth.tenantId,
          code,
          roleId: role.id,
          scopeType: input.scopeType,
          scopeId: input.scopeId,
          validUntil: new Date(Date.now() + input.validDays * 86_400_000),
          maxUses: input.maxUses ?? null,
        },
      });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'portal.invite_create', entityType: 'invite_code', entityId: r.id, after: { code, ...input }, ip });
      return { ...r, roleKey: input.roleKey, expired: false };
    });
  }

  async archiveInvite(auth: AuthContext, id: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const r = await tx.inviteCode.findUnique({ where: { id } });
      if (!r) throw Errors.notFound();
      await tx.inviteCode.update({ where: { id }, data: { archivedAt: new Date() } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'portal.invite_archive', entityType: 'invite_code', entityId: id, after: { code: r.code }, ip });
      return { ok: true };
    });
  }

  // ---------- Rehberden portala ekleme (20.12.2026) ----------

  /** Rehber kişisinin telefonuyla eşleşen müşteri kullanıcısı ve yerleri (kişi kartında "Portalda" satırı). */
  async contactPortalStatus(tx: Tx, phone: string | null) {
    if (!phone) return null;
    const u = await tx.user.findFirst({ where: { phone }, select: { ...this.pendingSelect, roleAssignments: { select: { scopeType: true, scopeId: true, role: { select: { id: true, name: true, systemKey: true, side: true, archivedAt: true } } } } } });
    if (!u) return null;
    const staff = u.roleAssignments.some((a) => a.role.side !== 'CUSTOMER');
    const customerSide = u.roleAssignments.filter((a) => a.role.side === 'CUSTOMER' && !a.role.archivedAt);
    const [withPlace] = await this.withPlaces(tx, [{ ...u, roleAssignments: customerSide }]);
    return {
      userId: u.id,
      staff,
      status: u.archivedAt ? ('INACTIVE' as const) : u.status,
      places: withPlace!.roleAssignments.map((a) => ({ scopeType: a.scopeType, scopeId: a.scopeId, roleKey: a.role.systemKey, place: a.place, customerName: a.customerName })),
    };
  }

  /**
   * Rehber kişisini portala ekler (ofis elle ya da onaylı tekliften). Onay beklemez; kişiye şifre belirleme bağlantılı SMS gider.
   * Aynı telefonlu müşteri hesabı varsa yeni hesap açılmaz, yer eklenir. Personel telefonu eklenmez.
   */
  async addContact(tx: Tx, ctx: Ctx, contactId: string, input: PortalAddInput, source: PortalAddSource) {
    const contact = await tx.contact.findUnique({ where: { id: contactId }, select: { id: true, name: true, phone: true, email: true, archivedAt: true } });
    if (!contact || contact.archivedAt) throw Errors.notFound();
    if (!contact.phone) throw Errors.badRequest('CONTACT_NO_PHONE');
    const target =
      input.scopeType === 'BUILDING'
        ? (await tx.building.findFirst({ where: { id: input.scopeId, archivedAt: null }, select: { customer: { select: { status: true } } } }))?.customer
        : await tx.customer.findFirst({ where: { id: input.scopeId, archivedAt: null }, select: { status: true } });
    if (!target) throw Errors.badRequest('SCOPE_NOT_FOUND');
    if (target.status === 'PROSPECT') throw Errors.conflict('CUSTOMER_IS_PROSPECT');
    const role = await tx.role.findFirst({ where: { systemKey: input.roleKey, archivedAt: null }, select: { id: true } });
    if (!role) throw Errors.badRequest('ROLE_NOT_FOUND');

    const existing = await tx.user.findFirst({
      where: { phone: contact.phone },
      select: { id: true, status: true, archivedAt: true, roleAssignments: { select: { roleId: true, scopeType: true, scopeId: true, role: { select: { side: true } } } } },
    });
    let userId: string;
    let mode: 'created' | 'added' | 'reactivated' | 'approved';
    if (existing) {
      if (existing.roleAssignments.some((a) => a.role.side !== 'CUSTOMER')) throw Errors.conflict('PHONE_TAKEN_STAFF');
      const active = existing.status === 'ACTIVE' && !existing.archivedAt;
      const same = existing.roleAssignments.some((a) => a.roleId === role.id && a.scopeType === input.scopeType && a.scopeId === input.scopeId);
      if (same && active) throw Errors.conflict('ALREADY_IN_PORTAL');
      userId = existing.id;
      mode = active ? 'added' : existing.status === 'PENDING' && !existing.archivedAt ? 'approved' : 'reactivated';
      if (!active) await tx.user.update({ where: { id: userId }, data: { status: 'ACTIVE', archivedAt: null, version: { increment: 1 } } });
      if (!same) await tx.roleAssignment.create({ data: { tenantId: ctx.tenantId, userId, roleId: role.id, scopeType: input.scopeType, scopeId: input.scopeId } });
    } else {
      const parts = contact.name.trim().split(/\s+/);
      const lastName = parts.length > 1 ? parts.pop()! : '';
      const emailFree = contact.email ? !(await tx.user.count({ where: { email: contact.email } })) : false;
      // Kullanılamaz rastgele şifre: kişi SMS'teki bağlantıdan "Şifremi unuttum" ile kendi şifresini belirler.
      const u = await tx.user.create({
        data: {
          tenantId: ctx.tenantId,
          firstName: parts.join(' '),
          lastName,
          phone: contact.phone,
          email: emailFree ? contact.email : null,
          passwordHash: await hashPassword(randomBytes(24).toString('base64url')),
          status: 'ACTIVE',
          roleAssignments: { create: { tenantId: ctx.tenantId, roleId: role.id, scopeType: input.scopeType, scopeId: input.scopeId } },
        },
        select: { id: true },
      });
      userId = u.id;
      mode = 'created';
    }
    await this.audit.log(tx, {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      action: 'portal.add',
      entityType: 'user',
      entityId: userId,
      after: { contactId, name: contact.name, roleKey: input.roleKey, scopeType: input.scopeType, scopeId: input.scopeId, source, mode },
      ip: ctx.ip,
    });
    if (mode !== 'added') {
      const link = `${await this.notify.origin(ctx.tenantId, tx)}/forgot-password?phone=${encodeURIComponent(contact.phone)}`;
      await this.notify.toPhone(tx, ctx.tenantId, contact.phone, 'PORTAL_ADDED', { link }, { ref: { type: 'user', id: userId }, dedupe: `PORTAL_ADDED:${userId}`, createdById: ctx.userId });
    }
    return { userId, mode };
  }

  /**
   * Onaylı bakım/revizyon/montaj teklifinden (veya bu türden onaylı teklifi olan adayın müşteriye dönüşmesinden) sonra:
   * carinin portalda hiç kullanıcısı yoksa binanın yöneticisini, yoksa carinin yetkilisini ekler. Uygun değilse sessizce çıkar.
   */
  async autoAdd(tx: Tx, ctx: Ctx, customerId: string, buildingId: string | null, source: Exclude<PortalAddSource, 'manual'>) {
    const c = await tx.customer.findUnique({ where: { id: customerId }, select: { status: true, archivedAt: true, contact: { select: { id: true, phone: true, archivedAt: true } } } });
    if (!c || c.archivedAt || c.status !== 'ACTIVE') return null;
    const bIds = (await tx.building.findMany({ where: { customerId }, select: { id: true } })).map((b) => b.id);
    const already = await tx.user.count({
      where: {
        status: { in: ['ACTIVE', 'PENDING'] },
        archivedAt: null,
        roleAssignments: { some: { ...customerAssignment, OR: [{ scopeType: 'CUSTOMER', scopeId: customerId }, { scopeType: 'BUILDING', scopeId: { in: bIds } }] } },
      },
    });
    if (already) return null;
    const b = buildingId ? await tx.building.findFirst({ where: { id: buildingId, customerId, archivedAt: null }, select: { managerContact: { select: { id: true, phone: true, archivedAt: true } } } }) : null;
    const pick =
      b?.managerContact?.phone && !b.managerContact.archivedAt
        ? { contactId: b.managerContact.id, phone: b.managerContact.phone, scopeType: 'BUILDING' as const, scopeId: buildingId! }
        : c.contact?.phone && !c.contact.archivedAt
          ? { contactId: c.contact.id, phone: c.contact.phone, scopeType: 'CUSTOMER' as const, scopeId: customerId }
          : null;
    if (!pick) return null;
    const owner = await tx.user.findFirst({ where: { phone: pick.phone }, select: { roleAssignments: { select: { role: { select: { side: true } } } } } });
    if (owner?.roleAssignments.some((a) => a.role.side !== 'CUSTOMER')) return null;
    return this.addContact(tx, ctx, pick.contactId, { scopeType: pick.scopeType, scopeId: pick.scopeId, roleKey: 'building_manager' }, source);
  }

  // ---------- Portal ekranları ----------

  /** Ana sayfa: bağlı binalar ve asansörleri (durum, etiket, son bakım, açık arıza). */
  async home(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const { buildingIds, managerBuildingIds, staffBuildingIds } = await this.scope(tx, auth.userId);
      // Ek istekler 1: "Parça onayı bekleniyor" yalnızca yönetici ve görevliye (fiyatsız); sakin yalnızca "Arızalı" görür.
      const seesParts = new Set([...managerBuildingIds, ...staffBuildingIds]);
      const buildings = await tx.building.findMany({
        where: { id: { in: buildingIds }, archivedAt: null },
        orderBy: { name: 'asc' },
        select: {
          id: true,
          name: true,
          address: true,
          district: true,
          city: true,
          customer: { select: { name: true } },
          elevators: {
            where: { archivedAt: null },
            orderBy: { name: 'asc' },
            select: {
              id: true,
              code: true,
              name: true,
              type: true,
              runState: true,
              lifecycle: true,
              labelColor: true,
              labelValidUntil: true,
              maintenances: { where: { status: 'COMPLETED' }, orderBy: { completedAt: 'desc' }, take: 1, select: { completedAt: true } },
              faults: { where: { status: { in: [...OPEN_FAULT_STATUSES] } }, orderBy: { createdAt: 'desc' }, select: { id: true, number: true, status: true, trapped: true, description: true, createdAt: true, departedAt: true, arrivedAt: true, awaitingParts: true, openedById: true } },
            },
          },
        },
      });
      const pendingApprovals = managerBuildingIds.length
        ? await tx.user.count({
            where: {
              status: 'PENDING',
              archivedAt: null,
              roleAssignments: { some: { scopeType: 'BUILDING', scopeId: { in: managerBuildingIds }, role: { side: 'CUSTOMER', systemKey: { not: 'building_manager' } } } },
            },
          })
        : 0;
      const revising = await revisionElevatorIds(tx, buildings.flatMap((b) => b.elevators.map((e) => e.id)));
      const status = await this.labelStatusFn(auth.tenantId);
      return {
        pendingApprovals,
        buildings: buildings.map((b) => ({
          ...b,
          elevators: b.elevators.map(({ maintenances, faults, labelValidUntil, ...e }) => ({
            ...e,
            workStatus: workStatusOf(e, revising),
            labelValidUntil: labelValidUntil ? labelValidUntil.toISOString().slice(0, 10) : null,
            labelStatus: status(e.labelColor, labelValidUntil),
            lastMaintenanceAt: maintenances[0]?.completedAt ?? null,
            // Sakin görünürlüğü (19.12.2026): tüm müşteri rolleri açıklamayı görür (iç not ayrı alandadır, hiç seçilmez);
            // bildirenin adı/telefonu hiçbir portal yanıtında yoktur. `mine`: kişinin kendi bildirimi.
            openFaults: faults.map(({ awaitingParts, openedById, ...f }) => {
              const row = { ...f, mine: openedById === auth.userId };
              return seesParts.has(b.id) ? { ...row, awaitingParts } : row;
            }),
            ...(seesParts.has(b.id) ? { awaitingParts: faults.some((f) => f.awaitingParts) } : {}),
          })),
        })),
      };
    });
  }

  /** Asansör sayfası: bakım ve arıza geçmişi (iç bilgiler ve ücret yok). */
  async elevator(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const scoped = await this.assertElevatorInScope(tx, auth, id);
      const e = await tx.elevator.findUniqueOrThrow({
        where: { id },
        select: {
          id: true,
          code: true,
          name: true,
          type: true,
          runState: true,
          lifecycle: true,
          labelColor: true,
          labelValidUntil: true,
          identityNo: true,
          building: { select: { id: true, name: true, address: true, district: true, city: true, customer: { select: { name: true } } } },
          maintenances: {
            where: { status: 'COMPLETED' },
            orderBy: { completedAt: 'desc' },
            // guvenlik-21 (Cenk 24.12.2026): portala giren kişi çalışmaya başlanan günden beri TÜM formlarını görür
            // (eskiden son 24 bakım / 30 arıza). Sınır yalnız güvenlik amaçlıdır (ayda bir bakımla 50 yıl).
            take: PORTAL_HISTORY_MAX,
            select: { id: true, number: true, period: true, completedAt: true, faultCount: true, signatureFileId: true, performedBy: { select: { id: true, firstName: true, lastName: true, photoFileId: true } } },
          },
          faults: {
            where: { status: { not: 'CANCELLED' }, deletedAt: null },
            orderBy: { createdAt: 'desc' },
            take: PORTAL_HISTORY_MAX,
            select: {
              id: true,
              number: true,
              status: true,
              trapped: true,
              description: true,
              createdAt: true,
              assignedAt: true,
              departedAt: true,
              arrivedAt: true,
              resolvedAt: true,
              // Ar-Ge tur 6 kalanları: "Yolcular kurtarıldı" zaman çizelgesi satırı (işaretleyen kişi gitmez).
              rescuedAt: true,
              runState: true,
              awaitingParts: true,
              openedById: true,
              assignee: { select: { id: true, firstName: true, lastName: true, photoFileId: true } },
            },
          },
        },
      });
      // Aşama 9: bina yöneticisi ek olarak sıradaki denetim randevusunu görür (görevli/sakin yalnızca etiket rengi, bitiş, durum).
      const sc = await this.scope(tx, auth.userId);
      const manager = sc.managerBuildingIds.includes(scoped.buildingId);
      // Ek istekler 1: "Parça onayı bekleniyor" yönetici ve görevliye; sakin yalnızca "Arızalı" görür (fiyat hiçbirinde yok).
      const seesParts = manager || sc.staffBuildingIds.includes(scoped.buildingId);
      // Sakin görünürlüğü (19.12.2026 Cenk; 18.12 "sakin yalnız kendi açıklamasını görür" kuralının yerine): tüm müşteri
      // rolleri binadaki tüm arızaların açıklamasını görür. Ofisin iç notu ayrı alandır ve seçilmez; bildirenin adı/telefonu
      // hiç dönmez. Tasarım 30. tur: müşteri arızanın hangi adımda olduğunu görür. Teknisyenin yalnız adı ve soyadının baş harfi gider.
      // 23.12.2026 (Cenk): teknisyenin fotoğrafı da görünür; adres yalnız bu kişi için imzalıdır (docs/01 "Profil fotoğrafı").
      const faults = e.faults.map(({ awaitingParts, openedById, assignee, ...f }) => {
        const row = {
          ...f,
          mine: openedById === auth.userId,
          technician: assignee ? `${assignee.firstName} ${assignee.lastName.slice(0, 1)}.` : null,
          technicianPhotoUrl: this.photos.for(auth, assignee),
        };
        return seesParts ? { ...row, awaitingParts } : row;
      });
      const appointment = manager
        ? await tx.inspectionAppointment.findFirst({ where: { elevatorId: id, status: { in: ['PLANNED', 'POSTPONED'] }, deletedAt: null }, select: { plannedOn: true, timeWindow: true } })
        : null;
      const status = await this.labelStatusFn(auth.tenantId);
      return {
        ...e,
        workStatus: workStatusOf(e, await revisionElevatorIds(tx, [e.id])),
        labelValidUntil: e.labelValidUntil ? e.labelValidUntil.toISOString().slice(0, 10) : null,
        labelStatus: status(e.labelColor, e.labelValidUntil),
        ...(manager
          ? { inspectionAppointment: appointment ? { plannedOn: appointment.plannedOn.toISOString().slice(0, 10), timeWindow: appointment.timeWindow } : null }
          : {}),
        // Bakımı yapan: arızadaki gibi "Emre K." ve (varsa) fotoğrafı (23.12.2026).
        maintenances: e.maintenances.map(({ signatureFileId, period, performedBy, ...m }) => ({
          ...m,
          period: period.toISOString().slice(0, 7),
          signed: !!signatureFileId,
          technician: performedBy ? `${performedBy.firstName} ${performedBy.lastName.slice(0, 1)}.` : null,
          technicianPhotoUrl: this.photos.for(auth, performedBy),
        })),
        faults,
        ...(seesParts ? { awaitingParts: e.faults.some((f) => f.awaitingParts && f.status !== 'RESOLVED') } : {}),
      };
    });
  }

  /** QR okutan müşteri kullanıcısı: kod kendi binasındaki asansöre aitse kimliği döner. */
  async byCode(auth: AuthContext, code: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const e = await tx.elevator.findFirst({ where: { code: { equals: code.trim().toUpperCase(), mode: 'insensitive' }, archivedAt: null }, select: { id: true } });
      if (!e) throw Errors.notFound();
      await this.assertElevatorInScope(tx, auth, e.id);
      return { id: e.id };
    });
  }

  /**
   * PDF için kapsam denetimi: bakım/arıza kişinin binasındaki asansöre mi ait?
   * Sakin görünürlüğü (19.12.2026 Cenk, docs/01 "Sakin görünürlüğü"): sakin binasındaki tüm bakım ve arıza formlarını açar;
   * sakine giden formda teknisyen ve imzalayanın adı ekrandaki gibi kısaltılır (`shortNames`, "Emre K.").
   * Yönetici ve görevli hepsini tam haliyle açar. Formda bildirenin adı/telefonu ve iç not yoktur.
   * Kapsam dışı kayıt 404 (varlığı sızmaz).
   */
  async assertRecordInScope(auth: AuthContext, kind: 'maintenance' | 'fault', id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rec =
        kind === 'maintenance'
          ? await tx.maintenance.findUnique({ where: { id }, select: { elevatorId: true, status: true, deletedAt: true } })
          : await tx.fault.findUnique({ where: { id }, select: { elevatorId: true, status: true, deletedAt: true } });
      // "Sil" (docs/01 §3): müşteri portalı silinen kaydı hiç görmez.
      if (!rec || rec.deletedAt) throw Errors.notFound();
      const e = await this.assertElevatorInScope(tx, auth, rec.elevatorId);
      const sc = await this.scope(tx, auth.userId);
      const fullNames = sc.managerBuildingIds.includes(e.buildingId) || sc.staffBuildingIds.includes(e.buildingId);
      return { shortNames: !fullNames };
    });
  }

  /** Portaldan arıza bildirimi: normal akışa (havuz / nöbetçi) düşer; bildiren kişi bilgileri kayda yazılır. */
  async reportFault(auth: AuthContext, input: PortalFaultInput, ip: string) {
    const me = await this.prisma.tx(auth.tenantId, async (tx) => {
      await this.assertElevatorInScope(tx, auth, input.elevatorId);
      return tx.user.findUniqueOrThrow({ where: { id: auth.userId }, select: { firstName: true, lastName: true, phone: true } });
    });
    // guvenlik-03 (24.12.2026 denetimi): aynı asansörde açık arıza varken yeni kayıt açılmaz (her biri ekibe ayrı
    // bildirim gidiyordu); yazılan not mevcut kayda eklenir. Mahsur kalma bildirimi HER ZAMAN yeni ve acil kayıt açar.
    if (!input.trapped) {
      const merged = await this.prisma.tx(auth.tenantId, async (tx) => {
        const open = await tx.fault.findFirst({
          where: { elevatorId: input.elevatorId, status: { in: [...OPEN_FAULT_STATUSES] }, deletedAt: null },
          orderBy: { createdAt: 'desc' },
          select: { id: true, number: true, description: true, priorRunState: true, elevator: { select: { runState: true } } },
        });
        if (open) {
          // "Asansör çalışmıyor" cevabı kaybolmaz: asansör yine "Çalışmıyor" olur (yeni kayıt açılsaydı olacağı gibi).
          if (input.working !== true && open.elevator.runState !== 'NOT_WORKING') {
            await tx.elevator.update({ where: { id: input.elevatorId }, data: { runState: 'NOT_WORKING' } });
            if (!open.priorRunState) await tx.fault.update({ where: { id: open.id }, data: { priorRunState: open.elevator.runState } });
          }
          const stamp = localParts(new Date());
          const hhmm = `${String(Math.floor(stamp.minutes / 60)).padStart(2, '0')}:${String(stamp.minutes % 60).padStart(2, '0')}`;
          const line = `[${stamp.date.split('-').reverse().join('.')} ${hhmm} ${me.firstName} ${me.lastName}] ${input.description}`;
          // Aynı not art arda eklenmez; açıklama sınırsız büyümez.
          if (!open.description.includes(`] ${input.description}`) && open.description.length < PORTAL_FAULT_NOTE_MAX) {
            await tx.fault.update({ where: { id: open.id }, data: { description: `${open.description}\n${line}`.trim().slice(0, PORTAL_FAULT_NOTE_MAX), version: { increment: 1 } } });
          }
          await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'fault.portal_repeat', entityType: 'fault', entityId: open.id, after: { number: open.number, note: input.description }, ip });
          return { id: open.id, number: open.number, existing: true as const };
        }
        // Kişi başına saatlik üst sınır (mahsur hariç): farklı asansörlere peş peşe kayıt yağdırılamaz.
        const recent = await tx.fault.count({ where: { openedById: auth.userId, source: 'PORTAL', trapped: false, createdAt: { gte: new Date(Date.now() - 3_600_000) } } });
        if (recent >= PORTAL_FAULTS_PER_HOUR) throw new AppError(HttpStatus.TOO_MANY_REQUESTS, 'PORTAL_FAULT_LIMIT');
        return null;
      });
      if (merged) return merged;
    }
    const r = await this.faults.create(
      auth,
      {
        elevatorId: input.elevatorId,
        description: input.description,
        internalNote: '',
        trapped: input.trapped,
        urgent: false,
        reporterName: `${me.firstName} ${me.lastName}`,
        reporterPhone: me.phone,
        // Mahsur kalmada her zaman çalışmıyor; değilse bildirenin cevabına göre (Evet → durum değişmez).
        notWorking: input.trapped || input.working !== true,
        assigneeId: null,
      },
      ip,
      'PORTAL',
    );
    return { id: r.id, number: r.number, existing: false as const };
  }
}
