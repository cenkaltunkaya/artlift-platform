import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { istanbulDate, type staffArchiveSchema, type staffDocumentSchema, type staffDocumentUpdateSchema, type staffProfileSchema, type staffWorkHoursSchema } from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { AppError, Errors } from '../common/errors.js';
import { IMAGE_TYPES, matchesImageSignature, type UploadedFile } from '../common/images.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { StorageService } from '../storage/storage.service.js';
import { FILE_MAX_BYTES, storeUpload } from '../field/uploads.js';
import { staffWhere } from '../oncall/oncall.service.js';
import { HttpStatus } from '@nestjs/common';
import { assertSelfOr, assertStaffUser, D, dayOrNull, dayText, days1, leaveBalance, onLeaveUserIds, toDay, todayIso, userRef, ZERO } from './common.js';
import { handOverWork, offboardingChecklist } from './offboarding.js';
import type { Prisma } from '../generated/prisma/client.js';

type ProfileInput = z.output<typeof staffProfileSchema>;
type DocInput = z.output<typeof staffDocumentSchema>;
type DocUpdate = z.output<typeof staffDocumentUpdateSchema>;
export const DOC_FILE_MAX = 3;

type ProfileRow = Prisma.StaffProfileGetPayload<object>;

/**
 * Personel kartı DTO'su. Hassas alanlar (doğum tarihi, acil durum kişisi) yalnızca `staff.sensitive` sahibine ve kişinin
 * kendisine döner; diğerlerinde anahtar hiç yer almaz.
 */
export function profileView(p: ProfileRow | null, sensitive: boolean) {
  if (!p) return null;
  return {
    hireDate: dayText(p.hireDate),
    seniorityStart: dayText(p.seniorityStart),
    jobTitle: p.jobTitle,
    employmentType: p.employmentType,
    extraLeaveDays: days1(p.extraLeaveDays),
    terminatedOn: dayOrNull(p.terminatedOn),
    ...(sensitive ? { birthDate: dayOrNull(p.birthDate), emergencyName: p.emergencyName, emergencyPhone: p.emergencyPhone } : {}),
    version: p.version,
  };
}

function docView(d: Prisma.StaffDocumentGetPayload<object>, today: string) {
  const valid = dayOrNull(d.validUntil);
  const daysLeft = valid ? Math.round((Date.parse(`${valid}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000) : null;
  return {
    id: d.id,
    userId: d.userId,
    type: d.type,
    title: d.title,
    docNo: d.docNo,
    issuedOn: dayOrNull(d.issuedOn),
    validUntil: valid,
    daysLeft,
    /** Süresi geçmiş belge personel kartında kırmızı görünür */
    expired: daysLeft !== null && daysLeft < 0,
    fileIds: d.fileIds,
    archivedAt: d.archivedAt,
    version: d.version,
  };
}

/** Personel kartı, ayrılış kontrol listesi, personel belgeleri ve "onay bekleyenler" (Aşama 12). */
@Injectable()
export class StaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
  ) {}

  private sensitive(auth: AuthContext, userId: string) {
    return auth.permissions.has('staff.sensitive') || auth.userId === userId;
  }

  /** Personel listesi (staff.read): kart özeti, bugün izinli mi, süresi geçmiş belge sayısı. */
  async list(auth: AuthContext, q: { archived?: boolean }) {
    const today = todayIso();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const users = await tx.user.findMany({
        where: q.archived ? { archivedAt: { not: null }, roleAssignments: { some: { role: { side: 'COMPANY' } } } } : staffWhere,
        select: { id: true, firstName: true, lastName: true, phone: true, status: true, archivedAt: true, photoFileId: true, lastLoginAt: true, totpEnabled: true },
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      });
      const ids = users.map((u) => u.id);
      const profiles = new Map((await tx.staffProfile.findMany({ where: { userId: { in: ids } } })).map((p) => [p.userId, p]));
      const onLeave = await onLeaveUserIds(tx, today);
      const expired = await tx.staffDocument.groupBy({ by: ['userId'], where: { userId: { in: ids }, archivedAt: null, validUntil: { lt: toDay(today) } }, _count: { _all: true } });
      const exp = new Map(expired.map((e) => [e.userId, e._count._all]));
      // 24.12.2026 denetim (ekran-masaustu-para-10): bilgisayardaki tablo için rol, kalan izin, bekleyen talep ve zimmet
      // sayısı. Her sütun kendi iznine bağlıdır; izni olmayana alan hiç gönderilmez.
      const can = (...p: string[]) => auth.isOwner || p.some((x) => auth.permissions.has(x));
      const roleRows = await tx.roleAssignment.findMany({ where: { userId: { in: ids }, role: { side: 'COMPANY' } }, select: { userId: true, role: { select: { name: true } } } });
      const roles = new Map<string, string[]>();
      for (const r of roleRows) roles.set(r.userId, [...new Set([...(roles.get(r.userId) ?? []), r.role.name])]);
      const seeLeave = can('leave.read', 'leave.approve', 'staff.manage');
      const balances = seeLeave ? new Map((await tx.leaveLedger.groupBy({ by: ['userId'], where: { userId: { in: ids } }, _sum: { days: true } })).map((b) => [b.userId, b._sum.days])) : null;
      const pending = new Map<string, number>();
      const addPending = (rows: { userId: string; _count: { _all: number } }[]) => rows.forEach((r) => pending.set(r.userId, (pending.get(r.userId) ?? 0) + r._count._all));
      const seeLeaveReq = can('leave.read', 'leave.approve');
      const seeAdvance = can('advance.manage');
      const seeExpense = can('expense.approve');
      if (seeLeaveReq) {
        const g = await tx.leaveRequest.groupBy({ by: ['userId'], where: { userId: { in: ids }, status: 'REQUESTED' }, _count: { _all: true } });
        addPending(g);
      }
      if (seeAdvance) {
        const g = await tx.advance.groupBy({ by: ['userId'], where: { userId: { in: ids }, status: 'REQUESTED', deletedAt: null }, _count: { _all: true } });
        addPending(g);
      }
      if (seeExpense) {
        const g = await tx.expense.groupBy({ by: ['userId'], where: { userId: { in: ids }, status: 'SUBMITTED', deletedAt: null }, _count: { _all: true } });
        addPending(g);
      }
      const seePending = seeLeaveReq || seeAdvance || seeExpense;
      const assets = can('asset.read')
        ? new Map((await tx.assetAssignment.groupBy({ by: ['userId'], where: { userId: { in: ids }, returnedAt: null }, _count: { _all: true } })).map((a) => [a.userId, a._count._all]))
        : null;
      // urun-30: giriş bilgisi yalnız hesap yönetimi izni (user.read) olana gider; personel izni tek başına yetmez.
      const seeAccount = can('user.read');
      return users.map(({ lastLoginAt, totpEnabled, ...u }) => ({
        ...u,
        ...(seeAccount ? { account: { lastLoginAt, totpEnabled } } : {}),
        profile: profileView(profiles.get(u.id) ?? null, auth.permissions.has('staff.sensitive')),
        onLeaveToday: onLeave.has(u.id),
        expiredDocuments: exp.get(u.id) ?? 0,
        roles: roles.get(u.id) ?? [],
        ...(balances ? { leaveBalance: days1(balances.get(u.id) ?? ZERO) } : {}),
        ...(seePending ? { pendingRequests: pending.get(u.id) ?? 0 } : {}),
        ...(assets ? { openAssets: assets.get(u.id) ?? 0 } : {}),
      }));
    });
  }

  /** Personel kartı (staff.read veya kişinin kendisi). */
  async get(auth: AuthContext, userId: string) {
    assertSelfOr(auth, userId, 'staff.read');
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const u = await tx.user.findFirst({
        where: { id: userId, roleAssignments: { some: { role: { side: 'COMPANY' } } } },
        select: { id: true, firstName: true, lastName: true, phone: true, email: true, status: true, archivedAt: true, photoFileId: true, workStart: true, workEnd: true },
      });
      if (!u) throw Errors.notFound();
      const p = await tx.staffProfile.findUnique({ where: { tenantId_userId: { tenantId: auth.tenantId, userId } } });
      const today = todayIso();
      const docs = await tx.staffDocument.findMany({ where: { userId, archivedAt: null }, orderBy: [{ validUntil: 'asc' }] });
      return {
        user: u,
        profile: profileView(p, this.sensitive(auth, userId)),
        leaveBalance: days1(await leaveBalance(tx, userId)),
        onLeaveToday: (await onLeaveUserIds(tx, today)).has(userId),
        expiredDocuments: docs.map((d) => docView(d, today)).filter((d) => d.expired).length,
      };
    });
  }

  /**
   * Kişiye özel mesai saati (staff.manage; 24.12.2026, Cenk). İkisi boş = firmanın mesai saatleri. Ana sayfadaki
   * "Günü başlat / bitir" hatırlatması, mesai bildirimleri ve puantajdaki fazla mesai bu saate göre hesaplanır.
   */
  async setWorkHours(auth: AuthContext, userId: string, input: z.output<typeof staffWorkHoursSchema>, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      await assertStaffUser(tx, userId);
      const before = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { workStart: true, workEnd: true } });
      const after = await tx.user.update({ where: { id: userId }, data: { workStart: input.start, workEnd: input.end }, select: { workStart: true, workEnd: true } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'staff.work_hours', entityType: 'user', entityId: userId, before, after, ip });
      return after;
    });
  }

  /** Personel kartını oluşturur/günceller (staff.manage). Hassas alanlar yalnızca staff.sensitive ile yazılır. */
  async upsertProfile(auth: AuthContext, userId: string, input: ProfileInput, ip: string) {
    const touchesSensitive = input.birthDate !== undefined || input.emergencyName !== undefined || input.emergencyPhone !== undefined;
    if (touchesSensitive && !auth.permissions.has('staff.sensitive')) throw Errors.forbidden();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      await assertStaffUser(tx, userId, { allowArchived: true });
      const before = await tx.staffProfile.findUnique({ where: { tenantId_userId: { tenantId: auth.tenantId, userId } } });
      if (before && input.version !== undefined && before.version !== input.version) throw Errors.versionConflict();
      const data = {
        hireDate: toDay(input.hireDate),
        seniorityStart: toDay(input.seniorityStart ?? input.hireDate),
        jobTitle: input.jobTitle,
        employmentType: input.employmentType,
        extraLeaveDays: D(input.extraLeaveDays),
        ...(input.birthDate !== undefined ? { birthDate: input.birthDate ? toDay(input.birthDate) : null } : {}),
        ...(input.emergencyName !== undefined ? { emergencyName: input.emergencyName || null } : {}),
        ...(input.emergencyPhone !== undefined ? { emergencyPhone: input.emergencyPhone || null } : {}),
      };
      const after = before
        ? await tx.staffProfile.update({ where: { id: before.id }, data: { ...data, version: { increment: 1 } } })
        : await tx.staffProfile.create({ data: { tenantId: auth.tenantId, userId, ...data } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: before ? 'staff.update' : 'staff.create', entityType: 'staff_profile', entityId: after.id, before: profileView(before, true), after: profileView(after, true), ip });
      return profileView(after, auth.permissions.has('staff.sensitive'));
    });
  }

  /** Ayrılış kontrol listesi (staff.manage). */
  offboarding(auth: AuthContext, userId: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      await assertStaffUser(tx, userId, { allowArchived: true });
      // Devralabilecek kişiler: aktif şirket personeli (ayrılan hariç). Yalnız ad; ekran "devralacak kişi" seçtirir.
      const successors = await tx.user.findMany({ where: { ...staffWhere, id: { not: userId } }, select: { id: true, firstName: true, lastName: true }, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }] });
      return { items: await offboardingChecklist(tx, userId), successors };
    });
  }

  /**
   * Personeli arşive alır (giriş yapamaz, oturumları kapanır, geçmiş kayıtları kalır). Gerekçe zorunludur; kontrol
   * listesi (iade edilmemiş zimmet, avans borcu...) gerekçeyle birlikte işlem geçmişine yazılır.
   */
  async archive(auth: AuthContext, userId: string, input: z.output<typeof staffArchiveSchema>, ip: string) {
    if (userId === auth.userId) throw Errors.badRequest('CANNOT_ARCHIVE_SELF');
    if (input.reason.length < 3) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { reason: 'errors.reason_required' } });
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const u = await tx.user.findFirst({ where: { id: userId, roleAssignments: { some: { role: { side: 'COMPANY' } } } }, select: { id: true, archivedAt: true, roleAssignments: { select: { role: { select: { systemKey: true } } } } } });
      if (!u) throw Errors.notFound();
      if (u.archivedAt) throw Errors.conflict('ALREADY_ARCHIVED');
      if (u.roleAssignments.some((a) => a.role.systemKey === 'owner') && !auth.isOwner) throw Errors.forbidden();
      const items = await offboardingChecklist(tx, userId);
      const terminatedOn = input.terminatedOn ?? istanbulDate();
      await tx.user.update({ where: { id: userId }, data: { status: 'INACTIVE', archivedAt: new Date(), version: { increment: 1 } } });
      await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date(), revokeReason: 'USER_ARCHIVED' } });
      await tx.staffProfile.updateMany({ where: { userId }, data: { terminatedOn: toDay(terminatedOn), version: { increment: 1 } } });
      const owners = await tx.user.count({ where: { status: 'ACTIVE', archivedAt: null, roleAssignments: { some: { role: { systemKey: 'owner' } } } } });
      if (owners < 1) throw Errors.conflict('LAST_OWNER');
      // Denetim 24.12.2026: açık arıza / iş emri / asansör sorumluluğu / nöbet devralana geçer ya da boşalır.
      const handover = await handOverWork(tx, this.audit, { tenantId: auth.tenantId, actorId: auth.userId, ip }, userId, input.successorId ?? null);
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'staff.archive', entityType: 'user', entityId: userId, after: { reason: input.reason, terminatedOn, checklist: items, handover }, ip });
      return { ok: true, checklist: items, handover };
    });
  }

  // ---------- Personel belgeleri ----------

  async documents(auth: AuthContext, userId: string) {
    assertSelfOr(auth, userId, 'staff.read', 'staff.manage');
    const today = todayIso();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.staffDocument.findMany({ where: { userId }, orderBy: [{ archivedAt: { sort: 'desc', nulls: 'first' } }, { validUntil: 'asc' }] });
      return rows.map((d) => docView(d, today));
    });
  }

  private checkFiles(files: UploadedFile[]) {
    if (files.length > DOC_FILE_MAX) throw Errors.badRequest('TOO_MANY_PHOTOS', { max: DOC_FILE_MAX });
    for (const f of files) {
      if (!IMAGE_TYPES[f.mimetype] || !matchesImageSignature(f.buffer, f.mimetype)) throw Errors.badRequest('INVALID_FILE_TYPE');
      if (f.size > FILE_MAX_BYTES) throw Errors.badRequest('FILE_TOO_LARGE');
    }
  }

  /** Belge ekler (staff.manage): tür, no, veriliş/bitiş, fotoğraf. Sağlık muayenesinde yalnızca tarih tutulur. */
  async addDocument(auth: AuthContext, userId: string, input: DocInput, files: UploadedFile[], ip: string) {
    this.checkFiles(files);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      await assertStaffUser(tx, userId, { allowArchived: true });
      const ids: string[] = [];
      for (const [i, f] of files.entries()) ids.push(await storeUpload(tx, this.storage, auth, `staff/${userId}/documents`, f, `belge-${i + 1}`));
      const d = await tx.staffDocument.create({
        data: {
          tenantId: auth.tenantId,
          userId,
          type: input.type,
          title: input.title,
          docNo: input.type === 'HEALTH_CHECK' ? '' : input.docNo,
          issuedOn: input.issuedOn ? toDay(input.issuedOn) : null,
          validUntil: input.validUntil ? toDay(input.validUntil) : null,
          fileIds: input.type === 'HEALTH_CHECK' ? [] : ids,
          createdById: auth.userId,
        },
      });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'staff.document_create', entityType: 'staff_document', entityId: d.id, after: { userId, type: d.type, validUntil: dayOrNull(d.validUntil) }, ip });
      return docView(d, todayIso());
    });
  }

  async updateDocument(auth: AuthContext, id: string, input: DocUpdate, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.staffDocument.findUnique({ where: { id } });
      if (!before) throw Errors.notFound();
      if (before.version !== input.version) throw Errors.versionConflict();
      const after = await tx.staffDocument.update({
        where: { id },
        data: {
          ...(input.type !== undefined ? { type: input.type } : {}),
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.docNo !== undefined ? { docNo: input.docNo } : {}),
          ...(input.issuedOn !== undefined ? { issuedOn: input.issuedOn ? toDay(input.issuedOn) : null } : {}),
          ...(input.validUntil !== undefined ? { validUntil: input.validUntil ? toDay(input.validUntil) : null } : {}),
          ...(input.archived !== undefined ? { archivedAt: input.archived ? (before.archivedAt ?? new Date()) : null } : {}),
          version: { increment: 1 },
        },
      });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'staff.document_update', entityType: 'staff_document', entityId: id, before: docView(before, todayIso()), after: docView(after, todayIso()), ip });
      return docView(after, todayIso());
    });
  }

  async documentFile(auth: AuthContext, id: string, fileId: string) {
    const f = await this.prisma.tx(auth.tenantId, async (tx) => {
      const d = await tx.staffDocument.findUnique({ where: { id }, select: { userId: true, fileIds: true } });
      if (!d) throw Errors.notFound();
      assertSelfOr(auth, d.userId, 'staff.read', 'staff.manage');
      if (!d.fileIds.includes(fileId)) throw Errors.notFound();
      return tx.storedFile.findUnique({ where: { id: fileId } });
    });
    if (!f) throw Errors.notFound();
    return { mime: f.mime, stream: this.storage.read(f.storageKey) };
  }

  // ---------- Onay bekleyenler ----------

  /** Ofisin "Onay bekleyenler" listesi: kişinin yetkisine göre izin, avans, harcama ve tahmini çıkışlar. */
  async approvals(auth: AuthContext) {
    const has = (p: string) => auth.permissions.has(p);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const names = async (ids: string[]) =>
        new Map((await tx.user.findMany({ where: { id: { in: [...new Set(ids)] } }, ...userRef })).map((u) => [u.id, u]));
      // İç kontrol: kişi kendi talebine karar veremez; kendi bekleyen talepleri onay kutusunda görünmez (başka yetkiliye düşer).
      const notMine = { userId: { not: auth.userId } };
      const leaves = has('leave.approve') ? await tx.leaveRequest.findMany({ where: { status: 'REQUESTED', ...notMine }, orderBy: { startDate: 'asc' }, take: 200 }) : [];
      const advances = has('advance.manage')
        ? await tx.advance.findMany({ where: { OR: [{ status: 'REQUESTED', ...notMine }, { status: 'APPROVED' }] }, orderBy: { createdAt: 'asc' }, take: 200 })
        : [];
      const expenses = has('expense.approve') ? await tx.expense.findMany({ where: { status: 'SUBMITTED', ...notMine }, orderBy: { createdAt: 'asc' }, take: 200 }) : [];
      const estimated = has('attendance.manage')
        ? await tx.attendanceEvent.findMany({ where: { estimated: true, approvedAt: null, source: 'AUTO', ...notMine }, orderBy: { workDate: 'asc' }, take: 200 })
        : [];
      const superseded = new Set(
        estimated.length ? (await tx.attendanceEvent.findMany({ where: { supersedesId: { in: estimated.map((e) => e.id) } }, select: { supersedesId: true } })).map((e) => e.supersedesId) : [],
      );
      // 24.12.2026 denetim (ekran-masaustu-para-13): onay satırında "bu tarihlerde nöbetçi" ve "aynı günlerde izinli olanlar".
      // İzin ayrıntısındaki değerlendirmeyle aynı kural (nöbet haftası izinle kesişiyorsa; diğerleri onaylı + bekleyen).
      const leaveWarn = new Map<string, { onCall: boolean; others: string[] }>();
      if (leaves.length) {
        const minStart = leaves.reduce((m, l) => (l.startDate < m ? l.startDate : m), leaves[0]!.startDate);
        const maxEnd = leaves.reduce((m, l) => (l.endDate > m ? l.endDate : m), leaves[0]!.endDate);
        const weeks = await tx.onCallWeek.findMany({
          where: { userId: { in: leaves.map((l) => l.userId) }, weekStart: { gte: new Date(minStart.getTime() - 6 * 86_400_000), lte: maxEnd } },
          select: { userId: true, weekStart: true },
        });
        const overlapping = await tx.leaveRequest.findMany({
          where: { status: { in: ['APPROVED', 'REQUESTED'] }, startDate: { lte: maxEnd }, endDate: { gte: minStart } },
          select: { id: true, userId: true, startDate: true, endDate: true },
        });
        const otherNames = await names(overlapping.map((o) => o.userId));
        for (const l of leaves) {
          const onCall = weeks.some((w) => w.userId === l.userId && w.weekStart <= l.endDate && w.weekStart.getTime() + 6 * 86_400_000 >= l.startDate.getTime());
          const ids = [...new Set(overlapping.filter((o) => o.userId !== l.userId && o.startDate <= l.endDate && o.endDate >= l.startDate).map((o) => o.userId))];
          leaveWarn.set(l.id, { onCall, others: ids.map((id) => otherNames.get(id)).filter((x) => !!x).map((x) => `${x!.firstName} ${x!.lastName}`.trim()) });
        }
      }
      const u = await names([...leaves, ...advances, ...expenses, ...estimated].map((r) => r.userId));
      return {
        leaves: leaves.map((l) => ({ id: l.id, number: l.number, user: u.get(l.userId) ?? null, type: l.type, startDate: dayText(l.startDate), endDate: dayText(l.endDate), days: days1(l.days), onCall: leaveWarn.get(l.id)?.onCall ?? false, othersOnLeave: leaveWarn.get(l.id)?.others ?? [] })),
        advances: advances.map((a) => ({ id: a.id, number: a.number, user: u.get(a.userId) ?? null, amount: a.amount.toFixed(2), status: a.status, installments: a.installments })),
        expenses: expenses.map((e) => ({ id: e.id, number: e.number, user: u.get(e.userId) ?? null, amount: e.amount.toFixed(2), category: e.category, paymentSource: e.paymentSource, spentOn: dayText(e.spentOn) })),
        estimatedCheckOuts: estimated.filter((e) => !superseded.has(e.id)).map((e) => ({ id: e.id, user: u.get(e.userId) ?? null, workDate: dayText(e.workDate), at: e.at })),
      };
    });
  }

  /** Kişinin profil satırı (izin ve performans hesapları için). */
  static profileOf(tx: Tx, tenantId: string, userId: string) {
    return tx.staffProfile.findUnique({ where: { tenantId_userId: { tenantId, userId } } });
  }
}
