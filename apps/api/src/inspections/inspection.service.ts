import { alreadyDeleted, deleteStamp, deletedInfo, notDeletable, notDeleted, RESTORE_STAMP } from '../common/deletion.js';
import { HttpStatus, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';
import {
  ACTIVE_APPOINTMENT_STATUSES,
  addDays,
  addDefectsSchema,
  appointmentListSchema,
  approveInspectionSchema,
  cancelAppointmentSchema,
  correctInspectionSchema,
  createAppointmentSchema,
  createInspectionSchema,
  defaultFixDeadline,
  fixDaysFor,
  defaultLabelValidUntil,
  defectQuoteSchema,
  FOLLOW_UP_COLORS,
  INSPECTION_FILE_MAX,
  INSPECTION_FILE_MAX_BYTES,
  INSPECTION_PREFIX,
  INSPECTION_SEQUENCE,
  inspectionListSchema,
  istanbulDate,
  labelOverviewSchema,
  labelStatus,
  LABEL_DUE,
  LABEL_DUE_SOON_DAYS,
  LABEL_STATUSES,
  type LabelDue,
  maskPhone,
  postponeAppointmentSchema,
  recordInspectionSchema,
  searchKey,
  updateAppointmentSchema,
  updateDefectSchema,
  updateInspectionSchema,
  type InspectionSettings,
  type LabelColor,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { nextDocumentNumber } from '../db/document-sequence.js';
import { AppError, Errors } from '../common/errors.js';
import { IMAGE_TYPES, matchesImageSignature, type UploadedFile } from '../common/images.js';
import { toPage } from '../common/pagination.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { StorageService } from '../storage/storage.service.js';
import { QuoteService } from '../quotes/quote.service.js';
import { PortalService } from '../portal/portal.service.js';
import { ManagerNotifyService } from '../field/manager-notify.service.js';
import { staffWhere } from '../oncall/oncall.service.js';
import { dayOrNull, dayText, notifyUsers, toDay, today, usersWithPermission } from '../contracts/common.js';
import { Prisma } from '../generated/prisma/client.js';
import { runBaseline } from './baseline.js';
import {
  appointmentSelect,
  appointmentView,
  defectSelect,
  defectView,
  detailSelect,
  labelStatusWhere,
  LIVE_QUOTE_STATUSES,
  listSelect,
  listView,
  overviewSelect,
  overviewView,
  PORTAL_QUOTE_STATUSES,
  type DetailRow,
  type UserRef,
} from './views.js';
import { inStaffReminderWindow } from '../common/reminder-window.js';
import { registerJob, trackJob, tenantScanFailed } from '../common/job-heartbeat.js';

type CreateInput = z.output<typeof createInspectionSchema>;
type RecordInput = z.output<typeof recordInspectionSchema>;
type UpdateInput = z.output<typeof updateInspectionSchema>;
type CorrectInput = z.output<typeof correctInspectionSchema>;
type ListQuery = z.output<typeof inspectionListSchema>;
type OverviewQuery = z.output<typeof labelOverviewSchema>;
type AppointmentInput = z.output<typeof createAppointmentSchema>;
type AppointmentList = z.output<typeof appointmentListSchema>;

const has = (auth: AuthContext, p: string) => auth.permissions.has(p);
const ACTIVE = [...ACTIVE_APPOINTMENT_STATUSES];
/** Rapor ve etiket dosyaları: fotoğraf veya PDF. */
const FILE_TYPES: Record<string, string> = { ...IMAGE_TYPES, 'application/pdf': 'pdf' };
const isFollowUpColor = (c: string) => FOLLOW_UP_COLORS.includes(c as LabelColor);
const isUniqueViolation = (e: unknown, field: string) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' && JSON.stringify(e.meta ?? {}).includes(field);
const validationError = (field: string, key: string) => new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { [field]: key } });

/** Dosya denetimi: tür (fotoğraf/PDF, ilk baytlarla) ve boyut. */
export function assertInspectionFiles(files: UploadedFile[], max = INSPECTION_FILE_MAX, imagesOnly = false) {
  if (files.length > max) throw Errors.badRequest('TOO_MANY_PHOTOS', { max });
  for (const f of files) {
    const pdf = f.mimetype === 'application/pdf' && f.buffer.subarray(0, 5).toString() === '%PDF-';
    const image = Boolean(IMAGE_TYPES[f.mimetype]) && matchesImageSignature(f.buffer, f.mimetype);
    if (!(image || (pdf && !imagesOnly))) throw Errors.badRequest('INVALID_FILE_TYPE');
    if (f.size > INSPECTION_FILE_MAX_BYTES) throw Errors.badRequest('FILE_TOO_LARGE');
  }
}

/**
 * Erişim: inspection.manage ofis (tüm asansörler, kayıt/onay/düzeltme); inspection.read okuma; inspection.record sahadan
 * kayıt. "record" olup "manage" olmayan kullanıcı (teknisyen) yalnızca bakım teknisyeni olduğu veya randevuya atandığı
 * asansörleri görür (kapsam dışı kayıt 404).
 */
export type ScanResult = { digests: number; labelItems: number; sms: number; weekly: number; fixSoon: number; fixOverdue: number; appointmentReminders: number; noResult: number };

interface Access {
  manage: boolean;
  record: boolean;
  scoped: boolean;
}

/** Ortak kayıt girdisi (ofis, saha, iş emri). */
interface RecordCore {
  mode: 'OFFICE' | 'TECHNICIAN' | 'WORK_ORDER';
  elevatorId: string;
  kind: 'ANNUAL' | 'FOLLOW_UP';
  followsInspectionId?: string | null;
  inspectedOn: string;
  labelColor: LabelColor;
  validUntil?: string | null;
  fixDeadline?: string | null;
  bodyName: string;
  inspectorName: string;
  reportNo: string;
  note: string;
  accompaniedById?: string | null;
  clientId?: string | null;
  workOrderId?: string | null;
  approved: boolean;
}

@Injectable()
export class InspectionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Denetim');
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly storage: StorageService,
    private readonly quotes: QuoteService,
    private readonly portal: PortalService,
    private readonly notify: ManagerNotifyService,
  ) {}

  /**
   * Tarama saatte bir; etiket taraması Türkiye saatiyle 08:30–21:00 arasında çalışır (tekrar çalıştırmak güvenli: tekil
   * hatırlatma günlüğü). Testte kapalıdır, `scan()` elle çağrılır.
   */
  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    registerJob('inspections', 60 * 60_000, 40_000);
    const run = () => {
      void trackJob('inspections', async () => {
        // Denetim 24.12.2026 (backend-saha-11): 08:30–21:00 (eskiden 08:00'den gece yarısına kadar).
        if (inStaffReminderWindow(new Date())) await this.scan();
      }).catch((e) => this.logger.error(e));
    };
    setTimeout(run, 40_000).unref();
    this.timer = setInterval(run, 60 * 60_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** İşlem; onaylı kaydı düzeltmesiz değiştirme girişimi (tetikleyici) 409'a çevrilir. */
  private async run<T>(tenantId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.tx(tenantId, fn, { timeoutMs: 30_000 });
    } catch (e) {
      if (e instanceof Error && !(e instanceof AppError) && e.message.includes('INSPECTION_LOCKED')) throw Errors.conflict('INSPECTION_APPROVED_USE_CORRECTION');
      throw e;
    }
  }

  // ---------- Erişim ve kapsam ----------

  private access(auth: AuthContext): Access {
    const manage = has(auth, 'inspection.manage');
    const record = has(auth, 'inspection.record');
    if (!manage && !record && !has(auth, 'inspection.read')) throw Errors.forbidden();
    return { manage, record, scoped: !manage && record };
  }

  /** Teknisyen kapsamı: bakım teknisyeni olduğu asansörler ∪ atandığı randevular (okuma). */
  private async scopeIds(tx: Tx, userId: string, activeAppointmentsOnly = false): Promise<string[]> {
    const own = await tx.elevator.findMany({ where: { maintenanceTechnicianId: userId }, select: { id: true } });
    const appts = await tx.inspectionAppointment.findMany({
      where: { technicianId: userId, ...(activeAppointmentsOnly ? { status: { in: ACTIVE } } : {}) },
      select: { elevatorId: true },
    });
    return [...new Set([...own.map((e) => e.id), ...appts.map((a) => a.elevatorId)])];
  }

  private async cfg(tenantId: string) {
    const s = await this.settings.inspectionSettings(tenantId);
    return { s, dueSoonDays: Math.max(...s.reminderDays), warnDays: s.followUpWarnDays };
  }

  private async userMap(tx: Tx, ids: (string | null | undefined)[]) {
    const list = [...new Set(ids.filter((x): x is string => Boolean(x)))];
    if (!list.length) return new Map<string, UserRef>();
    return new Map((await tx.user.findMany({ where: { id: { in: list } }, select: { id: true, firstName: true, lastName: true } })).map((u) => [u.id, u]));
  }

  /** Kayıt + erişim; kapsam dışı (veya arşivde) kayıt 404. */
  private async load(tx: Tx, auth: AuthContext, id: string): Promise<{ r: DetailRow; access: Access }> {
    const access = this.access(auth);
    const r = await tx.inspection.findUnique({ where: { id }, select: detailSelect });
    if (!r) throw Errors.notFound();
    if (access.scoped && !(await this.scopeIds(tx, auth.userId)).includes(r.elevator.id)) throw Errors.notFound();
    return { r, access };
  }

  private assertManage(access: Access) {
    if (!access.manage) throw Errors.forbidden();
  }

  // ---------- Okuma ----------

  list(auth: AuthContext, q: ListQuery) {
    const access = this.access(auth);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const { dueSoonDays, warnDays } = await this.cfg(auth.tenantId);
      const day = today();
      const elevator: Prisma.ElevatorWhereInput = {};
      const where: Prisma.InspectionWhereInput = { archivedAt: null };
      if (access.scoped) where.elevatorId = { in: await this.scopeIds(tx, auth.userId) };
      if (q.elevatorId) where.AND = [{ elevatorId: q.elevatorId }];
      if (q.status) where.status = q.status;
      if (q.kind) where.kind = q.kind;
      if (q.color) where.labelColor = q.color;
      if (q.buildingId) elevator.buildingId = q.buildingId;
      if (q.customerId) elevator.building = { customerId: q.customerId };
      if (q.labelStatus) Object.assign(elevator, labelStatusWhere(q.labelStatus, day, dueSoonDays));
      if (Object.keys(elevator).length) where.elevator = elevator;
      if (q.openDefects === 'true') where.defects = { some: { status: 'OPEN' } };
      if (q.openDefects === 'false') where.defects = { none: { status: 'OPEN' } };
      if (q.fixDeadline) {
        Object.assign(where, {
          status: 'APPROVED',
          labelColor: { in: FOLLOW_UP_COLORS },
          followUps: { none: { status: 'APPROVED', archivedAt: null } },
          fixDeadline: q.fixDeadline === 'overdue' ? { lt: toDay(day) } : { gte: toDay(day), lte: toDay(addDays(day, warnDays)) },
        });
      }
      if (q.q) {
        const words = searchKey(q.q).split(' ').filter(Boolean);
        where.OR = undefined;
        where.AND = [
          ...((where.AND as Prisma.InspectionWhereInput[]) ?? []),
          ...words.map((w) => ({
            OR: [
              { number: { contains: w, mode: 'insensitive' as const } },
              { elevator: { search: { contains: w } } },
              { elevator: { building: { search: { contains: w } } } },
              { elevator: { building: { customer: { search: { contains: w } } } } },
            ],
          })),
        ];
      }
      const rows = await tx.inspection.findMany({
        where,
        select: listSelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: q.limit + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      });
      const page = toPage(rows, q.limit);
      const users = await this.userMap(tx, page.items.map((r) => r.createdById));
      const pending = await tx.inspection.count({ where: { archivedAt: null, status: 'PENDING_APPROVAL', ...(access.scoped ? { elevatorId: where.elevatorId } : {}) } });
      return { ...page, items: page.items.map((r) => listView(r, day, { dueSoonDays, warnDays }, users)), counts: { pendingApproval: pending } };
    });
  }

  /** Etiket genel görünümü: aktif (montajda/arşivde olmayan, aday cariye ait olmayan) asansör başına bir satır. */
  overview(auth: AuthContext, q: OverviewQuery) {
    const access = this.access(auth);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const { dueSoonDays, warnDays } = await this.cfg(auth.tenantId);
      const day = today();
      const base: Prisma.ElevatorWhereInput = { archivedAt: null, lifecycle: 'ACTIVE', building: { archivedAt: null, customer: { status: 'ACTIVE' } } };
      const and: Prisma.ElevatorWhereInput[] = [];
      if (access.scoped) and.push({ id: { in: await this.scopeIds(tx, auth.userId) } });
      if (q.customerId) and.push({ building: { customerId: q.customerId } });
      if (q.buildingId) and.push({ buildingId: q.buildingId });
      if (q.technicianId) and.push({ maintenanceTechnicianId: q.technicianId });
      if (q.color) and.push({ labelColor: q.color });
      if (q.pendingApproval) and.push({ inspections: { some: { status: 'PENDING_APPROVAL', archivedAt: null } } });
      if (q.noAppointment) and.push({ inspectionAppointments: { none: { status: { in: ACTIVE } } } });
      if (q.followUp) and.push({ id: { in: await this.awaitingFollowUpIds(tx) } });
      if (q.q) for (const w of searchKey(q.q).split(' ').filter(Boolean)) and.push({ OR: [{ search: { contains: w } }, { building: { search: { contains: w } } }, { building: { customer: { search: { contains: w } } } }] });
      const due = (k: LabelDue): Prisma.ElevatorWhereInput => {
        const month = day.slice(0, 7);
        const nextMonth = addDays(`${month}-28`, 4).slice(0, 7);
        return {
          labelValidUntil: {
            overdue: { lt: toDay(day) },
            soon: { gte: toDay(day), lte: toDay(addDays(day, LABEL_DUE_SOON_DAYS)) },
            month: { gte: toDay(`${month}-01`), lt: toDay(`${nextMonth}-01`) },
          }[k],
        };
      };
      const dueCounts: Record<string, number> = {};
      if (q.due) for (const k of LABEL_DUE) dueCounts[k] = await tx.elevator.count({ where: { ...base, AND: [...and, due(k)] } });
      if (q.due) and.push(due(q.due));
      const filtered: Prisma.ElevatorWhereInput = { ...base, AND: and };
      const where: Prisma.ElevatorWhereInput = q.status ? { ...base, AND: [...and, labelStatusWhere(q.status, day, dueSoonDays)] } : filtered;
      const rows = await tx.elevator.findMany({
        where,
        select: overviewSelect,
        // Önce kırmızı, sonra sarı (kusur son tarihine göre), sonra etiket bitişine göre (mevzuat turu, 19.12.2026).
        orderBy: q.due ? [{ labelValidUntil: 'asc' }, { id: 'asc' }] : [{ labelRank: 'asc' }, { labelFixDeadline: { sort: 'asc', nulls: 'last' } }, { labelValidUntil: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
        take: q.limit + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      });
      const page = toPage(rows, q.limit);
      const users = await this.userMap(tx, page.items.flatMap((r) => r.inspectionAppointments.map((a) => a.technicianId)));
      const counts: Record<string, number> = {};
      for (const s of LABEL_STATUSES) counts[s] = await tx.elevator.count({ where: { ...base, AND: [...and, labelStatusWhere(s, day, dueSoonDays)] } });
      return { ...page, items: page.items.map((r) => overviewView(r, day, { dueSoonDays, warnDays }, users)), counts, ...(q.due ? { dueCounts } : {}) };
    });
  }

  /** "Takip denetimi bekliyor": son onaylı kaydı sarı/kırmızı ve kusur giderme son tarihi olan asansörler. */
  private async awaitingFollowUpIds(tx: Tx): Promise<string[]> {
    const rows = await this.latestApproved(tx);
    return rows.filter((r) => r.fix_deadline && isFollowUpColor(r.label_color)).map((r) => r.elevator_id);
  }

  private latestApproved(tx: Tx) {
    return tx.$queryRaw<{ id: string; elevator_id: string; number: string; label_color: string; fix_deadline: Date | null }[]>`
      SELECT DISTINCT ON (i.elevator_id) i.id, i.elevator_id, i.number, i.label_color::text AS label_color, i.fix_deadline
      FROM inspection i
      WHERE i.status = 'APPROVED' AND i.archived_at IS NULL
      ORDER BY i.elevator_id, i.inspected_on DESC NULLS LAST, i.created_at DESC, i.id DESC`;
  }

  get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const { r, access } = await this.load(tx, auth, id);
      return this.detail(tx, auth, r, access);
    });
  }

  /** Ofis/teknisyen ayrıntısı (iç not, eşlik eden teknisyen, gerekçeler ve işlem geçmişi dahil). */
  private async detail(tx: Tx, auth: AuthContext, r: DetailRow, access: Access) {
    const { dueSoonDays, warnDays } = await this.cfg(auth.tenantId);
    const day = today();
    const users = await this.userMap(tx, [r.createdById, r.accompaniedById, r.approvedById]);
    const stored = new Map(
      (await tx.storedFile.findMany({ where: { id: { in: r.files.map((f) => f.fileId) } }, select: { id: true, name: true, mime: true, size: true } })).map((f) => [f.id, f]),
    );
    const history = access.manage
      ? await tx.auditLog.findMany({
          where: { entityType: 'inspection', entityId: r.id },
          orderBy: { createdAt: 'asc' },
          select: { id: true, action: true, userId: true, before: true, after: true, createdAt: true },
        })
      : [];
    const historyUsers = await this.userMap(tx, history.map((h) => h.userId));
    const appointment = await tx.inspectionAppointment.findFirst({ where: { inspectionId: r.id }, select: { id: true, plannedOn: true, status: true } });
    return {
      ...listView(r, day, { dueSoonDays, warnDays }, users),
      inspectorName: r.inspectorName,
      reportNo: r.reportNo,
      note: r.note,
      accompaniedBy: r.accompaniedById ? (users.get(r.accompaniedById) ?? null) : null,
      approvedBy: r.approvedById ? (users.get(r.approvedById) ?? null) : null,
      approvedAt: r.approvedAt,
      correction: r.correctionCount ? { count: r.correctionCount, lastReason: r.lastCorrectionReason, at: r.correctedAt } : null,
      workOrder: r.workOrder,
      followsInspection: r.followsInspection
        ? { ...r.followsInspection, inspectedOn: dayOrNull(r.followsInspection.inspectedOn), fixDeadline: dayOrNull(r.followsInspection.fixDeadline) }
        : null,
      followUps: r.followUps.map((f) => ({ ...f, inspectedOn: dayOrNull(f.inspectedOn) })),
      files: r.files
        .filter((f) => !f.defectId)
        .map((f) => ({ id: f.fileId, name: stored.get(f.fileId)?.name ?? '', mime: stored.get(f.fileId)?.mime ?? '', size: stored.get(f.fileId)?.size ?? 0 })),
      defects: r.defects.map(defectView),
      appointment: appointment ? { id: appointment.id, plannedOn: dayOrNull(appointment.plannedOn), status: appointment.status } : null,
      elevatorRunState: r.elevator.runState,
      /** Kırmızı etiket onaylı ve asansör "Çalışmıyor" değilse ofise "kullanım dışı işaretle?" sorulur. */
      askOutOfService: access.manage && r.status === 'APPROVED' && r.labelColor === 'RED' && r.elevator.runState !== 'NOT_WORKING',
      history: history.map((h) => ({ id: h.id, action: h.action, at: h.createdAt, by: h.userId ? (historyUsers.get(h.userId) ?? null) : null, before: h.before, after: h.after })),
      version: r.version,
      can: {
        approve: access.manage && r.status === 'PENDING_APPROVAL',
        edit: access.manage && r.status === 'PENDING_APPROVAL',
        correct: access.manage && r.status === 'APPROVED',
        defects: access.manage,
        quote: access.manage && has(auth, 'quote.create'),
      },
    };
  }

  private async reload(tx: Tx, auth: AuthContext, id: string) {
    const { r, access } = await this.load(tx, auth, id);
    return this.detail(tx, auth, r, access);
  }

  // ---------- Kayıt ----------

  /** Dosyayı depoya ve stored_file'a yazar. */
  private async storeFile(tx: Tx, auth: AuthContext, inspectionId: string, f: UploadedFile, name: string) {
    const fileId = uuidv7();
    const key = `${auth.tenantId}/inspections/${inspectionId}/${fileId}.${FILE_TYPES[f.mimetype]}`;
    await this.storage.put(key, f.buffer);
    await tx.storedFile.create({
      data: { id: fileId, tenantId: auth.tenantId, storageKey: key, name: (f.originalname || name).slice(0, 200), mime: f.mimetype, size: f.size, uploadedBy: auth.userId },
    });
    return fileId;
  }

  private async attachFiles(tx: Tx, auth: AuthContext, inspectionId: string, files: UploadedFile[]) {
    const existing = await tx.inspectionFile.count({ where: { inspectionId, defectId: null } });
    if (existing + files.length > INSPECTION_FILE_MAX) throw Errors.badRequest('TOO_MANY_PHOTOS', { max: INSPECTION_FILE_MAX });
    const ids: string[] = [];
    for (const f of files) {
      const fileId = await this.storeFile(tx, auth, inspectionId, f, 'denetim');
      await tx.inspectionFile.create({ data: { tenantId: auth.tenantId, inspectionId, fileId, createdById: auth.userId } });
      ids.push(fileId);
    }
    return ids;
  }

  /** Takip denetiminin bağlanacağı önceki kayıt: verilen veya asansörün son onaylı sarı/kırmızı kaydı. */
  private async followTarget(tx: Tx, elevatorId: string, id: string | null | undefined) {
    if (id) {
      const p = await tx.inspection.findUnique({ where: { id }, select: { id: true, elevatorId: true, status: true, labelColor: true, archivedAt: true } });
      if (!p || p.elevatorId !== elevatorId || p.archivedAt || p.status !== 'APPROVED' || !isFollowUpColor(p.labelColor)) throw Errors.badRequest('FOLLOW_UP_TARGET_INVALID');
      return p.id;
    }
    const p = await tx.inspection.findFirst({
      where: { elevatorId, status: 'APPROVED', archivedAt: null, labelColor: { in: FOLLOW_UP_COLORS } },
      orderBy: [{ inspectedOn: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
      select: { id: true },
    });
    if (!p) throw Errors.badRequest('FOLLOW_UP_TARGET_INVALID');
    return p.id;
  }

  /** Tarih ve renk kuralları; geçerlilik ve son tarih varsayılanları. */
  private dates(input: { inspectedOn: string; labelColor: LabelColor; validUntil?: string | null; fixDeadline?: string | null }, s: InspectionSettings, approved: boolean) {
    if (input.inspectedOn > today()) throw validationError('inspectedOn', 'errors.date_in_future');
    const validUntil = input.labelColor === 'NONE' ? null : (input.validUntil ?? defaultLabelValidUntil(input.inspectedOn));
    if (validUntil && validUntil < input.inspectedOn) throw validationError('validUntil', 'errors.invalid_date');
    let fixDeadline: string | null = null;
    if (isFollowUpColor(input.labelColor)) fixDeadline = input.fixDeadline ?? (approved ? defaultFixDeadline(input.inspectedOn, fixDaysFor(input.labelColor, s)!) : null);
    if (fixDeadline && fixDeadline < input.inspectedOn) throw validationError('fixDeadline', 'errors.invalid_date');
    return { validUntil, fixDeadline };
  }

  /**
   * Ortak kayıt (aynı işlem içinde): numara sunucuda, ofis/iş emri (yetkiliyse) kaydı onaylı, teknisyen kaydı onay
   * bekler. Asansörün o tarihte veya önceki açık randevusu "Yapıldı" olur. Onaylı kayıt asansör kartındaki etiketi
   * (tetikleyiciyle) günceller.
   */
  async createCore(tx: Tx, auth: AuthContext, input: RecordCore, files: UploadedFile[], ip: string) {
    const { s } = await this.cfg(auth.tenantId);
    const e = await tx.elevator.findUnique({ where: { id: input.elevatorId }, select: { id: true, code: true, name: true, archivedAt: true, building: { select: { name: true } } } });
    if (!e || e.archivedAt) throw Errors.badRequest('ELEVATOR_NOT_FOUND');
    const { validUntil, fixDeadline } = this.dates(input, s, input.approved);
    const followsInspectionId = input.kind === 'FOLLOW_UP' ? await this.followTarget(tx, e.id, input.followsInspectionId) : null;
    if (input.accompaniedById && !(await tx.user.count({ where: { ...staffWhere, id: input.accompaniedById } }))) throw Errors.badRequest('TECHNICIAN_NOT_FOUND');
    const id = uuidv7();
    const number = await nextDocumentNumber(tx, auth.tenantId, INSPECTION_SEQUENCE, INSPECTION_PREFIX);
    const now = new Date();
    await tx.inspection.create({
      data: {
        id,
        tenantId: auth.tenantId,
        elevatorId: e.id,
        number,
        kind: input.kind,
        followsInspectionId,
        inspectedOn: toDay(input.inspectedOn),
        bodyName: input.bodyName,
        inspectorName: input.inspectorName,
        reportNo: input.reportNo,
        labelColor: input.labelColor,
        validUntil: validUntil ? toDay(validUntil) : null,
        fixDeadline: fixDeadline ? toDay(fixDeadline) : null,
        status: input.approved ? 'APPROVED' : 'PENDING_APPROVAL',
        source: input.mode,
        workOrderId: input.workOrderId ?? null,
        accompaniedById: input.accompaniedById ?? null,
        createdById: auth.userId,
        approvedById: input.approved ? auth.userId : null,
        approvedAt: input.approved ? now : null,
        clientId: input.clientId ?? null,
        note: input.note,
      },
    });
    const fileIds = await this.attachFiles(tx, auth, id, files);
    const done = await tx.inspectionAppointment.updateMany({
      where: { elevatorId: e.id, status: { in: ACTIVE }, plannedOn: { lte: toDay(input.inspectedOn) } },
      data: { status: 'DONE', inspectionId: id, updatedAt: now, version: { increment: 1 } },
    });
    await this.audit.log(tx, {
      tenantId: auth.tenantId,
      userId: auth.userId,
      action: 'inspection.create',
      entityType: 'inspection',
      entityId: id,
      after: { number, elevatorId: e.id, kind: input.kind, source: input.mode, status: input.approved ? 'APPROVED' : 'PENDING_APPROVAL', inspectedOn: input.inspectedOn, labelColor: input.labelColor, validUntil, fixDeadline, bodyName: input.bodyName, files: fileIds.length, appointmentDone: done.count, workOrderId: input.workOrderId ?? null },
      ip,
    });
    const office = await usersWithPermission(tx, 'inspection.manage');
    const params = { inspectionId: id, number, elevatorId: e.id, elevator: `${e.name} (${e.code})`, building: e.building.name, color: input.labelColor };
    if (!input.approved) await notifyUsers(tx, auth.tenantId, office.filter((u) => u !== auth.userId), 'inspection.pending_approval', params);
    else if (isFollowUpColor(input.labelColor)) await notifyUsers(tx, auth.tenantId, office.filter((u) => u !== auth.userId), 'inspection.bad_label', { ...params, fixDeadline });
    return { id, number };
  }

  /** Ofis kaydı: doğrudan onaylı. */
  async create(auth: AuthContext, input: CreateInput, files: UploadedFile[], ip: string) {
    assertInspectionFiles(files);
    return this.run(auth.tenantId, async (tx) => {
      this.assertManage(this.access(auth));
      const r = await this.createCore(tx, auth, { ...input, mode: 'OFFICE', approved: true }, files, ip);
      return this.reload(tx, auth, r.id);
    });
  }

  /**
   * Teknisyenin sahadan kaydı: renk + tarih + en az bir dosya; yalnızca bakım teknisyeni olduğu veya açık randevuya
   * atandığı asansör (değilse 404). Onay bekler; aynı istemci kimliğiyle tekrar gelirse ikinci kez yazılmaz.
   */
  async record(auth: AuthContext, input: RecordInput, files: UploadedFile[], ip: string) {
    assertInspectionFiles(files);
    const access = this.access(auth);
    if (!access.record && !access.manage) throw Errors.forbidden();
    const existing = await this.prisma.tx(auth.tenantId, (tx) => tx.inspection.findFirst({ where: { clientId: input.clientId }, select: { id: true, createdById: true } }));
    if (existing) return this.duplicate(auth, existing);
    if (!files.length) throw validationError('files', 'errors.photo_required');
    try {
      return await this.run(auth.tenantId, async (tx) => {
        if (access.scoped && !(await this.scopeIds(tx, auth.userId, true)).includes(input.elevatorId)) throw Errors.notFound();
        const r = await this.createCore(
          tx,
          auth,
          { ...input, mode: 'TECHNICIAN', approved: false, accompaniedById: auth.userId, fixDeadline: null },
          files,
          ip,
        );
        return { ...(await this.reload(tx, auth, r.id)), duplicate: false };
      });
    } catch (e) {
      if (!isUniqueViolation(e, 'client_id')) throw e;
      const again = await this.prisma.tx(auth.tenantId, (tx) => tx.inspection.findFirst({ where: { clientId: input.clientId }, select: { id: true, createdById: true } }));
      if (!again) throw e;
      return this.duplicate(auth, again);
    }
  }

  private async duplicate(auth: AuthContext, existing: { id: string; createdById: string | null }) {
    if (existing.createdById !== auth.userId) throw Errors.conflict('DUPLICATE_CLIENT_ID');
    return { ...(await this.get(auth, existing.id)), duplicate: true };
  }

  /** Onay bekleyen kaydı tamamlama (kuruluş, kusur öncesi bilgiler). Onaylı kayıt düzeltmeyle değişir. */
  update(auth: AuthContext, id: string, input: UpdateInput, ip: string) {
    return this.run(auth.tenantId, async (tx) => {
      const { r, access } = await this.load(tx, auth, id);
      this.assertManage(access);
      if (r.status === 'APPROVED') throw Errors.conflict('INSPECTION_APPROVED_USE_CORRECTION');
      if (r.version !== input.version) throw Errors.versionConflict();
      const data = await this.changes(tx, auth, r, input, false);
      await tx.inspection.update({ where: { id }, data: { ...data.update, version: { increment: 1 }, updatedAt: new Date() } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'inspection.update', entityType: 'inspection', entityId: id, before: data.before, after: data.after, ip });
      return this.reload(tx, auth, id);
    });
  }

  /** Gönderilen alanlardan değişiklik kümesi (eski/yeni değerleriyle). */
  private async changes(tx: Tx, auth: AuthContext, r: DetailRow, input: Partial<UpdateInput>, approved: boolean) {
    const { s } = await this.cfg(auth.tenantId);
    const inspectedOn = input.inspectedOn ?? dayOrNull(r.inspectedOn);
    // Başlangıç kaydında (asansör kartından gelen etiket) denetim tarihi boş olabilir; yine de geçerlilik tarihi
    // düzeltmeyle girilebilmeli (24.12.2026 denetim, ekran-masaustu-saha-01). Diğer kayıtlarda tarih zorunludur.
    const undated = !inspectedOn && r.kind === 'BASELINE';
    if (!inspectedOn && !undated) throw validationError('inspectedOn', 'errors.required');
    const labelColor = input.labelColor ?? r.labelColor;
    const curValid = dayOrNull(r.validUntil);
    const validInput = input.validUntil !== undefined ? input.validUntil : input.inspectedOn && input.inspectedOn !== dayOrNull(r.inspectedOn) ? null : curValid;
    // Renk değişince (ör. sarı → kırmızı) son tarih elle verilmediyse yeni rengin süresiyle yeniden hesaplanır.
    const fixInput =
      input.fixDeadline !== undefined
        ? input.fixDeadline
        : (input.labelColor && input.labelColor !== r.labelColor) || (input.inspectedOn && input.inspectedOn !== dayOrNull(r.inspectedOn))
          ? null
          : dayOrNull(r.fixDeadline);
    const { validUntil, fixDeadline } = inspectedOn
      ? this.dates({ inspectedOn, labelColor, validUntil: validInput, fixDeadline: fixInput }, s, approved)
      : { validUntil: labelColor === 'NONE' ? null : (validInput ?? null), fixDeadline: isFollowUpColor(labelColor) ? (fixInput ?? null) : null };
    if (input.accompaniedById && !(await tx.user.count({ where: { ...staffWhere, id: input.accompaniedById } }))) throw Errors.badRequest('TECHNICIAN_NOT_FOUND');
    const cur = {
      inspectedOn: dayOrNull(r.inspectedOn),
      labelColor: r.labelColor as string,
      validUntil: curValid,
      fixDeadline: dayOrNull(r.fixDeadline),
      bodyName: r.bodyName,
      inspectorName: r.inspectorName,
      reportNo: r.reportNo,
      note: r.note,
      accompaniedById: r.accompaniedById,
    };
    const next = {
      inspectedOn,
      labelColor: labelColor as string,
      validUntil,
      fixDeadline,
      bodyName: input.bodyName ?? r.bodyName,
      inspectorName: input.inspectorName ?? r.inspectorName,
      reportNo: input.reportNo ?? r.reportNo,
      note: input.note ?? r.note,
      accompaniedById: input.accompaniedById !== undefined ? input.accompaniedById : r.accompaniedById,
    };
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    for (const k of Object.keys(next) as (keyof typeof next)[]) {
      if (cur[k] !== next[k]) {
        before[k] = cur[k];
        after[k] = next[k];
      }
    }
    return {
      before,
      after,
      update: {
        inspectedOn: inspectedOn ? toDay(inspectedOn) : null,
        labelColor: labelColor as LabelColor,
        validUntil: validUntil ? toDay(validUntil) : null,
        fixDeadline: fixDeadline ? toDay(fixDeadline) : null,
        bodyName: next.bodyName,
        inspectorName: next.inspectorName,
        reportNo: next.reportNo,
        note: next.note,
        accompaniedById: next.accompaniedById,
      } satisfies Prisma.InspectionUncheckedUpdateInput,
    };
  }

  /** Onay: sarı/kırmızıda kusur giderme son tarihi yazılır (varsayılan denetim + ayardaki gün). */
  approve(auth: AuthContext, id: string, input: z.output<typeof approveInspectionSchema>, ip: string) {
    return this.run(auth.tenantId, async (tx) => {
      const { r, access } = await this.load(tx, auth, id);
      this.assertManage(access);
      if (r.status === 'APPROVED') throw Errors.conflict('INSPECTION_ALREADY_APPROVED');
      if (input.version !== undefined && r.version !== input.version) throw Errors.versionConflict();
      const data = await this.changes(tx, auth, r, { fixDeadline: input.fixDeadline }, true);
      const { count } = await tx.inspection.updateMany({
        where: { id, status: 'PENDING_APPROVAL', version: r.version },
        data: { fixDeadline: data.update.fixDeadline, status: 'APPROVED', approvedById: auth.userId, approvedAt: new Date(), version: { increment: 1 }, updatedAt: new Date() },
      });
      if (!count) throw Errors.versionConflict();
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'inspection.approve',
        entityType: 'inspection',
        entityId: id,
        before: { status: r.status },
        after: { status: 'APPROVED', fixDeadline: data.after.fixDeadline ?? dayOrNull(r.fixDeadline) },
        ip,
      });
      if (isFollowUpColor(r.labelColor)) {
        const office = await usersWithPermission(tx, 'inspection.manage');
        await notifyUsers(tx, auth.tenantId, office.filter((u) => u !== auth.userId), 'inspection.bad_label', {
          inspectionId: id,
          number: r.number,
          elevatorId: r.elevator.id,
          elevator: `${r.elevator.name} (${r.elevator.code})`,
          building: r.elevator.building.name,
          color: r.labelColor,
          fixDeadline: data.after.fixDeadline ?? dayOrNull(r.fixDeadline),
        });
      }
      return this.reload(tx, auth, id);
    });
  }

  /**
   * Onaylı kayıtta gerekçeli düzeltme: kayıt silinmez, sürüm artar; eski ve yeni değer işlem geçmişine yazılır.
   * Asansör kartındaki etiket (son onaylı kayıtsa) yeniden hesaplanır.
   */
  correct(auth: AuthContext, id: string, input: CorrectInput, ip: string) {
    return this.run(auth.tenantId, async (tx) => {
      const { r, access } = await this.load(tx, auth, id);
      this.assertManage(access);
      if (r.status !== 'APPROVED') throw Errors.conflict('INSPECTION_NOT_APPROVED');
      if (r.version !== input.version) throw Errors.versionConflict();
      const { reason, version: _v, ...fields } = input;
      const data = await this.changes(tx, auth, r, fields, true);
      if (!Object.keys(data.after).length) throw Errors.badRequest('INSPECTION_NO_CHANGE');
      await this.applyCorrection(tx, id, data.update, reason);
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'inspection.correct', entityType: 'inspection', entityId: id, before: data.before, after: { ...data.after, reason }, ip });
      return this.reload(tx, auth, id);
    });
  }

  private async applyCorrection(tx: Tx, id: string, update: Prisma.InspectionUncheckedUpdateInput, reason: string) {
    await tx.$executeRaw`SELECT set_config('app.inspection_correction', 'on', true)`;
    await tx.inspection.update({
      where: { id },
      data: { ...update, correctionCount: { increment: 1 }, lastCorrectionReason: reason, correctedAt: new Date(), version: { increment: 1 }, updatedAt: new Date() },
    });
    await tx.$executeRaw`SELECT set_config('app.inspection_correction', '', true)`;
  }

  /** Kırmızı etiket onaylandıktan sonra ofisin "kullanım dışı işaretle" onayı: asansör "Çalışmıyor" olur. */
  outOfService(auth: AuthContext, id: string, ip: string) {
    return this.run(auth.tenantId, async (tx) => {
      const { r, access } = await this.load(tx, auth, id);
      this.assertManage(access);
      if (r.status !== 'APPROVED' || r.labelColor !== 'RED') throw Errors.conflict('INSPECTION_NOT_RED');
      if (r.elevator.runState !== 'NOT_WORKING') {
        await tx.elevator.update({ where: { id: r.elevator.id }, data: { runState: 'NOT_WORKING', version: { increment: 1 } } });
        await this.audit.log(tx, {
          tenantId: auth.tenantId,
          userId: auth.userId,
          action: 'elevator.out_of_service',
          entityType: 'elevator',
          entityId: r.elevator.id,
          before: { runState: r.elevator.runState },
          after: { runState: 'NOT_WORKING', inspectionId: id, number: r.number },
          ip,
        });
      }
      return this.reload(tx, auth, id);
    });
  }

  /** Sonradan dosya ekleme: ofis veya onay bekleyen kendi kaydında teknisyen (toplam en fazla 5). */
  async addFiles(auth: AuthContext, id: string, files: UploadedFile[], ip: string) {
    assertInspectionFiles(files);
    if (!files.length) throw validationError('files', 'errors.photo_required');
    return this.run(auth.tenantId, async (tx) => {
      const { r, access } = await this.load(tx, auth, id);
      if (!access.manage && !(access.record && r.status === 'PENDING_APPROVAL' && r.createdById === auth.userId)) throw Errors.forbidden();
      const ids = await this.attachFiles(tx, auth, id, files);
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'inspection.files', entityType: 'inspection', entityId: id, after: { fileIds: ids }, ip });
      return this.reload(tx, auth, id);
    });
  }

  /** Kayda ait dosya (rapor/etiket/kusur fotoğrafı). */
  async file(auth: AuthContext, id: string, fileId: string) {
    const ok = await this.prisma.tx(auth.tenantId, async (tx) => {
      await this.load(tx, auth, id);
      return (await tx.inspectionFile.count({ where: { inspectionId: id, fileId } })) > 0;
    });
    if (!ok) throw Errors.notFound();
    return this.readFile(auth.tenantId, fileId);
  }

  private async readFile(tenantId: string, fileId: string) {
    const s = await this.prisma.tx(tenantId, (tx) => tx.storedFile.findUnique({ where: { id: fileId } }));
    if (!s) throw Errors.notFound();
    return { mime: s.mime, name: s.name, stream: this.storage.read(s.storageKey) };
  }

  // ---------- Kusurlar ----------

  addDefects(auth: AuthContext, id: string, input: z.output<typeof addDefectsSchema>, ip: string) {
    return this.run(auth.tenantId, async (tx) => {
      const { r, access } = await this.load(tx, auth, id);
      this.assertManage(access);
      const cfg = await this.settings.workOrderSettings(auth.tenantId);
      const en81 = new Map(cfg.en81Items.map((i) => [i.id, i]));
      const tasks = new Map(cfg.customerTaskTemplates.map((t) => [t.id, t]));
      let position = r.defects.reduce((m, d) => Math.max(m, d.position), 0);
      const rows = input.defects.map((d) => {
        const item = d.en81ItemId ? en81.get(d.en81ItemId) : undefined;
        if (d.en81ItemId && !item) throw Errors.badRequest('EN81_ITEM_NOT_FOUND', { itemId: d.en81ItemId });
        const task = d.customerTaskId ? tasks.get(d.customerTaskId) : undefined;
        if (d.customerTaskId && !task) throw Errors.badRequest('CUSTOMER_TASK_NOT_FOUND', { templateId: d.customerTaskId });
        return {
          id: uuidv7(),
          tenantId: auth.tenantId,
          inspectionId: id,
          position: ++position,
          en81ItemId: item?.id ?? null,
          customerTaskId: task?.id ?? null,
          groupTitle: d.group ?? item?.group ?? '',
          title: d.title || item?.title || task?.title || '',
          description: d.description ?? item?.description ?? '',
          color: d.color ?? item?.color ?? 'YELLOW',
          responsibility: d.responsibility ?? (task ? ('CUSTOMER' as const) : ('OURS' as const)),
          note: d.note,
        };
      });
      await tx.inspectionDefect.createMany({ data: rows });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'inspection.defects_add',
        entityType: 'inspection',
        entityId: id,
        after: { defects: rows.map((d) => ({ id: d.id, title: d.title, color: d.color, responsibility: d.responsibility })) },
        ip,
      });
      return this.reload(tx, auth, id);
    });
  }

  updateDefect(auth: AuthContext, id: string, defectId: string, input: z.output<typeof updateDefectSchema>, ip: string) {
    return this.run(auth.tenantId, async (tx) => {
      const { r, access } = await this.load(tx, auth, id);
      this.assertManage(access);
      const d = r.defects.find((x) => x.id === defectId);
      if (!d) throw Errors.notFound();
      const data: Prisma.InspectionDefectUncheckedUpdateInput = { updatedAt: new Date() };
      if (input.title !== undefined) data.title = input.title;
      if (input.group !== undefined) data.groupTitle = input.group;
      if (input.color !== undefined) data.color = input.color;
      if (input.responsibility !== undefined) data.responsibility = input.responsibility;
      if (input.note !== undefined) data.note = input.note;
      if (input.status !== undefined && input.status !== d.status) {
        data.status = input.status;
        data.fixedAt = input.status === 'FIXED' ? new Date() : null;
        data.declineReason = input.status === 'DECLINED' ? (input.declineReason ?? '') : '';
      } else if (input.declineReason !== undefined && d.status === 'DECLINED') {
        if (input.declineReason.length < 3) throw validationError('declineReason', 'errors.reason_required');
        data.declineReason = input.declineReason;
      }
      await tx.inspectionDefect.update({ where: { id: defectId }, data });
      const before = Object.fromEntries(Object.keys(input).map((k) => [k, k === 'group' ? d.groupTitle : (d as unknown as Record<string, unknown>)[k]]));
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'inspection.defect_update', entityType: 'inspection', entityId: id, before: { defectId, ...before }, after: { defectId, ...input }, ip });
      return this.reload(tx, auth, id);
    });
  }

  /** Kusur fotoğrafı (tek; yenisi eskisinin yerine geçer, eski dosya kayıtta kalır). */
  async defectPhoto(auth: AuthContext, id: string, defectId: string, photo: UploadedFile | undefined, ip: string) {
    if (!photo) throw validationError('photo', 'errors.photo_required');
    assertInspectionFiles([photo], 1, true);
    return this.run(auth.tenantId, async (tx) => {
      const { r, access } = await this.load(tx, auth, id);
      this.assertManage(access);
      if (!r.defects.some((x) => x.id === defectId)) throw Errors.notFound();
      const fileId = await this.storeFile(tx, auth, id, photo, 'kusur');
      await tx.inspectionFile.create({ data: { tenantId: auth.tenantId, inspectionId: id, defectId, fileId, createdById: auth.userId } });
      await tx.inspectionDefect.update({ where: { id: defectId }, data: { photoFileId: fileId, updatedAt: new Date() } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'inspection.defect_photo', entityType: 'inspection', entityId: id, after: { defectId, fileId }, ip });
      return this.reload(tx, auth, id);
    });
  }

  /**
   * "Revizyon teklifi hazırla": seçilen kusurlardan taslak revizyon teklifi (cari, bina, asansör; bizim işimiz olan
   * kusurlar EN 81-20 maddesi olarak renkleriyle, müşteriye ait olanlar müşteriye ait iş olarak; fiyat boş). Teklif
   * gönderilmez; bizim kusurlarımız teklife bağlanır ve teklif gönderilince "Teklif verildi" olur.
   * Kusurun açık bir teklifi varsa `force` olmadan 409 (uyarı).
   */
  revisionQuote(auth: AuthContext, id: string, input: z.output<typeof defectQuoteSchema>, ip: string) {
    return this.run(auth.tenantId, async (tx) => {
      const { r, access } = await this.load(tx, auth, id);
      this.assertManage(access);
      if (!has(auth, 'quote.create')) throw Errors.forbidden();
      const ids = [...new Set(input.defectIds)];
      const selected = r.defects.filter((d) => ids.includes(d.id));
      if (selected.length !== ids.length) throw Errors.badRequest('DEFECT_NOT_FOUND');
      if (selected.some((d) => d.status === 'FIXED' || d.status === 'DECLINED')) throw Errors.conflict('DEFECT_NOT_OPEN');
      const ours = selected.filter((d) => d.responsibility === 'OURS');
      if (!ours.length) throw Errors.badRequest('DEFECT_QUOTE_NO_ITEMS');
      const live = selected.filter((d) => d.quote && LIVE_QUOTE_STATUSES.includes(d.quote.status));
      if (live.length && !input.force)
        throw new AppError(HttpStatus.CONFLICT, 'DEFECT_ALREADY_QUOTED', { meta: { quotes: [...new Set(live.map((d) => defectView(d).quote!.number))] } });
      const e = await tx.elevator.findUniqueOrThrow({ where: { id: r.elevator.id }, select: { id: true, buildingId: true, building: { select: { customerId: true } } } });
      const cfg = await this.settings.workOrderSettings(auth.tenantId);
      const en81 = new Set(cfg.en81Items.map((i) => i.id));
      const tasks = new Set(cfg.customerTaskTemplates.map((t) => t.id));
      const q = await this.quotes.createInTx(
        tx,
        auth,
        {
          type: 'REVISION',
          customerId: e.building.customerId,
          buildingId: e.buildingId,
          elevatorIds: [e.id],
          title: `${r.number} denetim kusurları`,
          note: '',
          lines: [],
          en81Items: ours.map((d) => ({
            itemId: d.en81ItemId && en81.has(d.en81ItemId) ? d.en81ItemId : null,
            elevatorId: e.id,
            group: d.groupTitle,
            title: d.title,
            description: d.description,
            color: d.color as 'BLUE' | 'YELLOW' | 'RED',
            note: d.note,
            linePosition: null,
          })),
          customerTasks: selected
            .filter((d) => d.responsibility === 'CUSTOMER')
            .map((d) => ({ templateId: d.customerTaskId && tasks.has(d.customerTaskId) ? d.customerTaskId : null, title: d.title })),
        },
        ip,
      );
      await tx.inspectionDefect.updateMany({ where: { id: { in: ours.map((d) => d.id) } }, data: { quoteId: q.id, status: 'OPEN', updatedAt: new Date() } });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'inspection.defect_quote',
        entityType: 'inspection',
        entityId: id,
        after: { quoteId: q.id, number: q.number, defectIds: ours.map((d) => d.id), customerTasks: selected.length - ours.length, force: input.force },
        ip,
      });
      return { quoteId: q.id, number: q.number };
    });
  }

  // ---------- Randevular ----------

  private async appointmentLoad(tx: Tx, auth: AuthContext, id: string) {
    const access = this.access(auth);
    const a = await tx.inspectionAppointment.findUnique({ where: { id }, select: appointmentSelect });
    if (!a) throw Errors.notFound();
    if (access.scoped && a.technicianId !== auth.userId && !(await this.scopeIds(tx, auth.userId)).includes(a.elevator.id)) throw Errors.notFound();
    return { a, access };
  }

  private async appointmentReload(tx: Tx, id: string) {
    const a = await tx.inspectionAppointment.findUniqueOrThrow({ where: { id }, select: appointmentSelect });
    return appointmentView(a, await this.userMap(tx, [a.technicianId]));
  }

  listAppointments(auth: AuthContext, q: AppointmentList) {
    const access = this.access(auth);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const where: Prisma.InspectionAppointmentWhereInput = { deletedAt: null };
      if (q.status === 'active') where.status = { in: ACTIVE };
      else if (q.status) where.status = q.status;
      if (q.elevatorId) where.elevatorId = q.elevatorId;
      if (q.technicianId) where.technicianId = q.technicianId;
      if (q.from || q.to) where.plannedOn = { ...(q.from ? { gte: toDay(q.from) } : {}), ...(q.to ? { lte: toDay(q.to) } : {}) };
      if (access.scoped) where.OR = [{ technicianId: auth.userId }, { elevatorId: { in: await this.scopeIds(tx, auth.userId) } }];
      const rows = await tx.inspectionAppointment.findMany({ where, select: appointmentSelect, orderBy: [{ plannedOn: 'asc' }, { id: 'asc' }], take: q.limit });
      const users = await this.userMap(tx, rows.map((r) => r.technicianId));
      return rows.map((r) => appointmentView(r, users));
    });
  }

  private async assertTechnician(tx: Tx, id: string | null | undefined) {
    if (id && !(await tx.user.count({ where: { ...staffWhere, id } }))) throw Errors.badRequest('TECHNICIAN_NOT_FOUND');
  }

  /** Randevu bilgisi SMS'i + e-postası (carinin ayarı açık ve ofis seçtiyse); randevuyu yazan işlemle aynı işlemde kuyruğa. */
  private async appointmentSms(tx: Tx, auth: AuthContext, id: string) {
    const a = await tx.inspectionAppointment.findUniqueOrThrow({ where: { id }, select: { plannedOn: true, timeWindow: true, bodyName: true, version: true, elevator: { select: { name: true, buildingId: true } } } });
    const sent = await this.notify.toBuildingManager(
      tx,
      auth.tenantId,
      a.elevator.buildingId,
      'INSPECTION_APPOINTMENT',
      { elevator: a.elevator.name, window: a.timeWindow, body: a.bodyName },
      { date: new Date(`${dayText(a.plannedOn)}T12:00:00Z`), ref: { type: 'inspection_appointment', id }, dedupe: `INSPECTION_APPOINTMENT:${id}:${a.version}`, createdById: auth.userId },
    );
    if (sent.sms) {
      await tx.inspectionAppointment.update({ where: { id }, data: { managerSmsAt: new Date() } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'inspection.appointment_sms', entityType: 'inspection_appointment', entityId: id, after: { phone: sent.sms, email: sent.email } });
    }
    return Boolean(sent.sms);
  }

  /** Randevu SMS'i gidecek mi, hangi (gizlenmiş) numaraya (ofis gönderirken seçer). */
  smsPreview(auth: AuthContext, elevatorId: string) {
    this.assertManage(this.access(auth));
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const e = await tx.elevator.findUnique({ where: { id: elevatorId }, select: { building: { select: { managerPhone: true, customer: { select: { phone: true, smsEnabled: true, status: true } } } } } });
      if (!e) throw Errors.notFound();
      const c = e.building.customer;
      const phone = c.smsEnabled && c.status === 'ACTIVE' ? (e.building.managerPhone ?? c.phone ?? null) : null;
      return { sms: Boolean(phone), phone: phone ? maskPhone(phone) : null };
    });
  }

  async createAppointment(auth: AuthContext, input: AppointmentInput, ip: string) {
    this.assertManage(this.access(auth));
    if (input.plannedOn < today()) throw validationError('plannedOn', 'errors.date_in_past');
    let id: string;
    let created: { id: string; smsSent: boolean };
    try {
      created = await this.run(auth.tenantId, async (tx) => {
        const e = await tx.elevator.findUnique({ where: { id: input.elevatorId }, select: { id: true, code: true, name: true, archivedAt: true, building: { select: { name: true } } } });
        if (!e || e.archivedAt) throw Errors.badRequest('ELEVATOR_NOT_FOUND');
        await this.assertTechnician(tx, input.technicianId);
        if (await tx.inspectionAppointment.count({ where: { elevatorId: e.id, status: { in: ACTIVE } } })) throw Errors.conflict('APPOINTMENT_EXISTS');
        const a = await tx.inspectionAppointment.create({
          data: {
            tenantId: auth.tenantId,
            elevatorId: e.id,
            plannedOn: toDay(input.plannedOn),
            timeWindow: input.timeWindow,
            bodyName: input.bodyName,
            technicianId: input.technicianId ?? null,
            note: input.note,
            createdById: auth.userId,
          },
        });
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'inspection.appointment_create', entityType: 'inspection_appointment', entityId: a.id, after: { ...input }, ip });
        if (input.technicianId && input.technicianId !== auth.userId)
          await notifyUsers(tx, auth.tenantId, [input.technicianId], 'inspection.appointment_assigned', {
            appointmentId: a.id,
            elevatorId: e.id,
            elevator: `${e.name} (${e.code})`,
            building: e.building.name,
            plannedOn: input.plannedOn,
            timeWindow: input.timeWindow,
          });
        const smsSent = input.notifyManager ? await this.appointmentSms(tx, auth, a.id) : false;
        return { id: a.id, smsSent };
      });
    } catch (e) {
      if (isUniqueViolation(e, 'elevator_id') || (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw Errors.conflict('APPOINTMENT_EXISTS');
      throw e;
    }
    const smsSent = created.smsSent;
    id = created.id;
    return { ...(await this.prisma.tx(auth.tenantId, (tx) => this.appointmentReload(tx, id))), smsSent };
  }

  updateAppointment(auth: AuthContext, id: string, input: z.output<typeof updateAppointmentSchema>, ip: string) {
    return this.run(auth.tenantId, async (tx) => {
      const { a, access } = await this.appointmentLoad(tx, auth, id);
      this.assertManage(access);
      if (!ACTIVE.includes(a.status as (typeof ACTIVE)[number])) throw Errors.conflict('APPOINTMENT_CLOSED');
      if (a.version !== input.version) throw Errors.versionConflict();
      await this.assertTechnician(tx, input.technicianId);
      const { version: _v, ...data } = input;
      await tx.inspectionAppointment.update({ where: { id }, data: { ...data, version: { increment: 1 }, updatedAt: new Date() } });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'inspection.appointment_update',
        entityType: 'inspection_appointment',
        entityId: id,
        before: { timeWindow: a.timeWindow, bodyName: a.bodyName, technicianId: a.technicianId, note: a.note },
        after: data,
        ip,
      });
      if (input.technicianId && input.technicianId !== a.technicianId && input.technicianId !== auth.userId)
        await notifyUsers(tx, auth.tenantId, [input.technicianId], 'inspection.appointment_assigned', {
          appointmentId: id,
          elevatorId: a.elevator.id,
          elevator: `${a.elevator.name} (${a.elevator.code})`,
          building: a.elevator.building.name,
          plannedOn: dayOrNull(a.plannedOn),
          timeWindow: input.timeWindow ?? a.timeWindow,
        });
      return this.appointmentReload(tx, id);
    });
  }

  /** Erteleme: yeni tarih; eski tarih kayıtta ve işlem geçmişinde kalır. */
  async postponeAppointment(auth: AuthContext, id: string, input: z.output<typeof postponeAppointmentSchema>, ip: string) {
    if (input.plannedOn < today()) throw validationError('plannedOn', 'errors.date_in_past');
    const smsSent = await this.run(auth.tenantId, async (tx) => {
      const { a, access } = await this.appointmentLoad(tx, auth, id);
      this.assertManage(access);
      if (!ACTIVE.includes(a.status as (typeof ACTIVE)[number])) throw Errors.conflict('APPOINTMENT_CLOSED');
      if (a.version !== input.version) throw Errors.versionConflict();
      await tx.inspectionAppointment.update({
        where: { id },
        data: {
          status: 'POSTPONED',
          postponedFrom: a.plannedOn,
          plannedOn: toDay(input.plannedOn),
          ...(input.timeWindow !== undefined ? { timeWindow: input.timeWindow } : {}),
          version: { increment: 1 },
          updatedAt: new Date(),
        },
      });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'inspection.appointment_postpone',
        entityType: 'inspection_appointment',
        entityId: id,
        before: { plannedOn: dayOrNull(a.plannedOn), status: a.status },
        after: { plannedOn: input.plannedOn, status: 'POSTPONED', reason: input.reason },
        ip,
      });
      return input.notifyManager ? this.appointmentSms(tx, auth, id) : false;
    });
    return { ...(await this.prisma.tx(auth.tenantId, (tx) => this.appointmentReload(tx, id))), smsSent };
  }

  cancelAppointment(auth: AuthContext, id: string, input: z.output<typeof cancelAppointmentSchema>, ip: string) {
    return this.run(auth.tenantId, async (tx) => {
      const { a, access } = await this.appointmentLoad(tx, auth, id);
      this.assertManage(access);
      if (!ACTIVE.includes(a.status as (typeof ACTIVE)[number])) throw Errors.conflict('APPOINTMENT_CLOSED');
      if (input.version !== undefined && a.version !== input.version) throw Errors.versionConflict();
      await tx.inspectionAppointment.update({ where: { id }, data: { status: 'CANCELLED', cancelReason: input.reason, version: { increment: 1 }, updatedAt: new Date() } });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'inspection.appointment_cancel',
        entityType: 'inspection_appointment',
        entityId: id,
        before: { status: a.status },
        after: { status: 'CANCELLED', reason: input.reason },
        ip,
      });
      return this.appointmentReload(tx, id);
    });
  }

  getAppointment(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const { a } = await this.appointmentLoad(tx, auth, id);
      return { ...appointmentView(a, await this.userMap(tx, [a.technicianId])), ...(await deletedInfo(tx, a)) };
    });
  }

  /**
   * "Sil" (docs/01 §3): planlı/ertelenmiş randevu önce bugünkü iptal kuralıyla iptal edilir, sonra gizlenir; iptal
   * randevu yalnız gizlenir. Yapılmış (DONE) randevu iptal edilemediği için silinemez.
   */
  deleteAppointment(auth: AuthContext, id: string, reason: string, ip: string) {
    return this.run(auth.tenantId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM inspection_appointment WHERE id = ${id}::uuid FOR UPDATE`;
      const { a, access } = await this.appointmentLoad(tx, auth, id);
      this.assertManage(access);
      if (a.deletedAt) throw alreadyDeleted();
      if (a.status === 'DONE') throw notDeletable();
      if (ACTIVE.includes(a.status as (typeof ACTIVE)[number])) {
        await tx.inspectionAppointment.update({ where: { id }, data: { status: 'CANCELLED', cancelReason: reason, version: { increment: 1 }, updatedAt: new Date() } });
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'inspection.appointment_cancel', entityType: 'inspection_appointment', entityId: id, before: { status: a.status }, after: { status: 'CANCELLED', reason }, ip });
      }
      await tx.inspectionAppointment.update({ where: { id }, data: { ...deleteStamp(auth.userId), version: { increment: 1 }, updatedAt: new Date() } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'inspection.appointment_delete', entityType: 'inspection_appointment', entityId: id, before: { status: a.status, elevator: a.elevator.code, plannedOn: dayOrNull(a.plannedOn) }, after: { reason }, ip });
      return { ok: true };
    });
  }

  async restoreAppointment(auth: AuthContext, id: string, ip: string) {
    await this.run(auth.tenantId, async (tx) => {
      const { a, access } = await this.appointmentLoad(tx, auth, id);
      this.assertManage(access);
      if (!a.deletedAt) throw notDeleted();
      await tx.inspectionAppointment.update({ where: { id }, data: { ...RESTORE_STAMP, version: { increment: 1 }, updatedAt: new Date() } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'inspection.appointment_restore', entityType: 'inspection_appointment', entityId: id, after: { elevator: a.elevator.code, plannedOn: dayOrNull(a.plannedOn) }, ip });
    });
    return this.getAppointment(auth, id);
  }

  // ---------- Aşama 8 bağlantısı ----------

  /**
   * İş emrindeki onaylanmış kuruluş muayenesi → denetim kaydı (tek kaynak; iş emrine work_order_id ile bağlı, tekil).
   * İlk girişte kayıt açılır (inspection.manage yetkisi varsa onaylı, yoksa onay bekler); tekrar girişte aynı kayıt
   * güncellenir (onaylıysa düzeltme olarak, yalnızca inspection.manage ile).
   */
  async fromWorkOrder(
    tx: Tx,
    auth: AuthContext,
    w: { id: string; number: string },
    input: { elevatorId: string; date: string; bodyName: string; result: LabelColor; note: string },
    file: UploadedFile | undefined,
    ip: string,
  ) {
    const existing = await tx.inspection.findUnique({ where: { workOrderId: w.id }, select: detailSelect });
    const manage = has(auth, 'inspection.manage');
    if (!existing) {
      return this.createCore(
        tx,
        auth,
        {
          mode: 'WORK_ORDER',
          elevatorId: input.elevatorId,
          kind: 'ANNUAL',
          inspectedOn: input.date,
          labelColor: input.result,
          bodyName: input.bodyName,
          inspectorName: '',
          reportNo: '',
          note: input.note,
          workOrderId: w.id,
          approved: manage,
        },
        file ? [file] : [],
        ip,
      );
    }
    const fields = { inspectedOn: input.date, labelColor: input.result, bodyName: input.bodyName, note: input.note };
    if (existing.status === 'APPROVED') {
      if (!manage) throw Errors.conflict('INSPECTION_APPROVED_USE_CORRECTION');
      const data = await this.changes(tx, auth, existing, fields, true);
      if (Object.keys(data.after).length) {
        const reason = `${w.number} kuruluş muayenesi güncellendi`;
        await this.applyCorrection(tx, existing.id, data.update, reason);
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'inspection.correct', entityType: 'inspection', entityId: existing.id, before: data.before, after: { ...data.after, reason }, ip });
      }
    } else {
      const data = await this.changes(tx, auth, existing, fields, false);
      await tx.inspection.update({ where: { id: existing.id }, data: { ...data.update, version: { increment: 1 }, updatedAt: new Date() } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'inspection.update', entityType: 'inspection', entityId: existing.id, before: data.before, after: data.after, ip });
    }
    if (file) await this.attachFiles(tx, auth, existing.id, [file]);
    return { id: existing.id, number: existing.number };
  }

  /**
   * Başlangıç aktarımı (geçerli firma): kartında etiket bilgisi olup hiç denetim kaydı olmayan asansörlere onaylı
   * "Başlangıç kaydı". Migration ile aynı veritabanı işlevi; tekrar çalıştırmak mükerrer kayıt açmaz.
   */
  async baseline(tenantId: string, elevatorId: string | null = null) {
    return this.prisma.tx(tenantId, (tx) => runBaseline(tx, elevatorId));
  }

  // ---------- Portal (bina yöneticisi) ----------

  private async portalElevatorIds(tx: Tx, auth: AuthContext) {
    const { managerBuildingIds } = await this.portal.scope(tx, auth.userId);
    const rows = await tx.elevator.findMany({ where: { buildingId: { in: managerBuildingIds }, archivedAt: null }, select: { id: true } });
    return rows.map((r) => r.id);
  }

  /** Portal DTO: onay bekleyen kayıt, iç not, eşlik eden teknisyen, "müşteri yaptırmıyor" gerekçesi ve kusur notu yoktur. */
  private portalView(r: DetailRow, day: string, dueSoonDays: number, stored: Map<string, { name: string; mime: string }>) {
    return {
      id: r.id,
      number: r.number,
      kind: r.kind,
      inspectedOn: dayOrNull(r.inspectedOn),
      bodyName: r.bodyName,
      reportNo: r.reportNo,
      labelColor: r.labelColor,
      validUntil: dayOrNull(r.validUntil),
      fixDeadline: dayOrNull(r.fixDeadline),
      elevator: { ...elevatorRefViewPortal(r, day, dueSoonDays) },
      files: r.files.filter((f) => !f.defectId).map((f) => ({ id: f.fileId, name: stored.get(f.fileId)?.name ?? '', mime: stored.get(f.fileId)?.mime ?? '' })),
      defects: r.defects.map((d) => ({
        id: d.id,
        group: d.groupTitle,
        title: d.title,
        color: d.color,
        responsibility: d.responsibility,
        status: d.status,
        photoFileId: d.photoFileId,
        quote: d.quote && PORTAL_QUOTE_STATUSES.includes(d.quote.status) ? { id: d.quote.id, number: d.quote.revision ? `${d.quote.number} / Rev.${d.quote.revision}` : d.quote.number, status: d.quote.status } : null,
      })),
    };
  }

  portalList(auth: AuthContext, elevatorId: string | undefined) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const ids = await this.portalElevatorIds(tx, auth);
      if (elevatorId && !ids.includes(elevatorId)) throw Errors.notFound();
      const rows = await tx.inspection.findMany({
        where: { elevatorId: elevatorId ? elevatorId : { in: ids }, status: 'APPROVED', archivedAt: null },
        select: detailSelect,
        orderBy: [{ inspectedOn: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
        take: 200,
      });
      const { dueSoonDays } = await this.cfg(auth.tenantId);
      const stored = await this.storedMap(tx, rows.flatMap((r) => r.files.map((f) => f.fileId)));
      return rows.map((r) => this.portalView(r, today(), dueSoonDays, stored));
    });
  }

  private async portalLoad(tx: Tx, auth: AuthContext, id: string) {
    const ids = await this.portalElevatorIds(tx, auth);
    const r = await tx.inspection.findFirst({ where: { id, elevatorId: { in: ids }, status: 'APPROVED', archivedAt: null }, select: detailSelect });
    if (!r) throw Errors.notFound();
    return r;
  }

  portalGet(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const r = await this.portalLoad(tx, auth, id);
      const { dueSoonDays } = await this.cfg(auth.tenantId);
      return this.portalView(r, today(), dueSoonDays, await this.storedMap(tx, r.files.map((f) => f.fileId)));
    });
  }

  async portalFile(auth: AuthContext, id: string, fileId: string) {
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const r = await this.portalLoad(tx, auth, id);
      if (!r.files.some((f) => f.fileId === fileId)) throw Errors.notFound();
    });
    return this.readFile(auth.tenantId, fileId);
  }

  private async storedMap(tx: Tx, ids: string[]) {
    if (!ids.length) return new Map<string, { name: string; mime: string }>();
    return new Map((await tx.storedFile.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, mime: true } })).map((f) => [f.id, f]));
  }

  // ---------- Tarama ----------

  /**
   * Tarama (tüm firmalar; Türkiye gününe göre; tekrar çalıştırmak güvenli — inspection_reminder tekil anahtarı):
   * - Etiket bitişine eşik (60/30/7) kala ve bitiş günü ofise; aynı gün birden çok asansör tek toplu bildirimde.
   * - Müşteri SMS eşiğinde (30) bina yöneticisine SMS (carinin SMS ayarı açık, randevu yoksa).
   * - Pazartesi: süresi geçmiş ve randevusuz asansörler için ofise haftalık özet.
   * - Kusur giderme son tarihine 15 gün kala ve geçince ofise uyarı.
   * - Randevudan bir gün önce teknisyene hatırlatma; randevu + 1 gün geçip kayıt girilmediyse ofise "sonuç girilmedi".
   * Montajdaki ve arşivdeki asansörler (ve aday carilerinkiler) taramaya girmez.
   */
  async scan(now = new Date()) {
    const result: ScanResult = { digests: 0, labelItems: 0, sms: 0, weekly: 0, fixSoon: 0, fixOverdue: 0, appointmentReminders: 0, noResult: 0 };
    const day = istanbulDate(now);
    const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
    const tenants = await this.prisma.client.tenant.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
    for (const t of tenants) try {
      const s = await this.settings.inspectionSettings(t.id);
      const sms = await this.prisma.tx(t.id, (tx) => this.scanTenant(tx, t.id, s, day, weekday, result), { timeoutMs: 60_000 });
      for (const m of sms) {
        // Hatırlatma günlüğü taramada yazıldı (bir kez); mesaj ayrı işlemde kuyruğa, tekrar önleme anahtarıyla.
        await this.prisma.tx(t.id, async (tx) => {
          const sent = await this.notify.toBuildingManager(tx, t.id, m.buildingId, 'INSPECTION_LABEL_DUE', { elevator: m.elevator }, {
            date: new Date(`${m.validUntil}T12:00:00Z`),
            ref: { type: 'elevator', id: m.elevatorId },
            dedupe: `INSPECTION_LABEL_DUE:${m.elevatorId}:${m.validUntil}`,
          });
          if (sent.sms || sent.email) {
            if (sent.sms) result.sms++;
            await this.audit.log(tx, { tenantId: t.id, action: 'inspection.label_sms', entityType: 'elevator', entityId: m.elevatorId, after: { phone: sent.sms, email: sent.email, validUntil: m.validUntil } });
          }
        });
      }
    } catch (e) {
      tenantScanFailed('inspections', t.id, e);
    }
    return result;
  }

  /** Hatırlatmayı günlüğe yazar; daha önce yazılmışsa false (gönderilmez). */
  private async remember(tx: Tx, tenantId: string, elevatorId: string | null, refDate: string, kind: string) {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO inspection_reminder (id, tenant_id, elevator_id, ref_date, kind)
      VALUES (${uuidv7()}::uuid, ${tenantId}::uuid, ${elevatorId}::uuid, ${refDate}::date, ${kind})
      ON CONFLICT DO NOTHING RETURNING id`;
    return rows.length > 0;
  }

  private async scanTenant(tx: Tx, tenantId: string, s: InspectionSettings, day: string, weekday: number, result: ScanResult) {
    const smsOut: { elevatorId: string; buildingId: string; elevator: string; validUntil: string }[] = [];
    const tracked: Prisma.ElevatorWhereInput = { archivedAt: null, lifecycle: 'ACTIVE', building: { archivedAt: null, customer: { status: 'ACTIVE', archivedAt: null } } };
    const office = await usersWithPermission(tx, 'inspection.manage');
    const elevators = await tx.elevator.findMany({
      where: { ...tracked, labelColor: { not: 'NONE' }, labelValidUntil: { not: null } },
      select: {
        id: true,
        code: true,
        name: true,
        labelColor: true,
        labelValidUntil: true,
        buildingId: true,
        building: { select: { name: true, managerPhone: true, managerEmail: true, customer: { select: { smsEnabled: true, phone: true, emailEnabled: true, email: true } } } },
        inspectionAppointments: { where: { status: { in: ACTIVE } }, select: { id: true, plannedOn: true }, take: 1 },
      },
    });
    const thresholds = [...s.reminderDays].sort((a, b) => b - a);
    const sent = await tx.inspectionReminder.findMany({ where: { elevatorId: { in: elevators.map((e) => e.id) } }, select: { elevatorId: true, refDate: true, kind: true } });
    const sentKey = new Set(sent.map((r) => `${r.elevatorId}|${dayText(r.refDate)}|${r.kind}`));
    type Item = { elevatorId: string; code: string; name: string; building: string; validUntil: string; days: number; kind: string; hasAppointment: boolean; kinds: string[] };
    const items: Item[] = [];
    for (const e of elevators) {
      const validUntil = dayText(e.labelValidUntil!);
      const { daysLeft } = labelStatus(e.labelColor, validUntil, day);
      const days = daysLeft!;
      const hasAppointment = e.inspectionAppointments.length > 0;
      // Eşikler: geçilmiş ama gönderilmemiş her eşik işaretlenir; bildirimde en yakını (en küçüğü) görünür.
      const kinds = [...thresholds.filter((d) => days <= d).map((d) => `D${d}`), ...(days <= 0 ? ['D0'] : [])].filter((k) => !sentKey.has(`${e.id}|${validUntil}|${k}`));
      if (kinds.length) items.push({ elevatorId: e.id, code: e.code, name: e.name, building: e.building.name, validUntil, days, kind: kinds[kinds.length - 1]!, hasAppointment, kinds });
      // Müşteri SMS'i (eşik içinde, süresi geçmemiş, randevusuz, carinin SMS ayarı açık ve telefon var).
      if (s.customerSmsDays > 0 && days >= 0 && days <= s.customerSmsDays && !hasAppointment && ((e.building.customer.smsEnabled && (e.building.managerPhone ?? e.building.customer.phone)) || (e.building.customer.emailEnabled && (e.building.managerEmail ?? e.building.customer.email)))) {
        if (await this.remember(tx, tenantId, e.id, validUntil, 'SMS_D30')) smsOut.push({ elevatorId: e.id, buildingId: e.buildingId, elevator: e.name, validUntil });
      }
    }
    // Ofise toplu bildirim: günde bir kez; bugünkü özet gitmişse yeni eşikler yarına kalır (günlüğe yazılmaz).
    if (items.length && (await this.remember(tx, tenantId, null, day, 'DIGEST'))) {
      for (const it of items) for (const k of it.kinds) await this.remember(tx, tenantId, it.elevatorId, it.validUntil, k);
      items.sort((a, b) => a.days - b.days);
      await notifyUsers(tx, tenantId, office, 'inspection.label_due', {
        count: items.length,
        expired: items.filter((i) => i.days < 0).length,
        items: items.slice(0, 50).map(({ kinds: _k, ...i }) => i),
      });
      result.digests++;
      result.labelItems += items.length;
    }
    // Haftalık özet (pazartesi): süresi geçmiş ve randevusuz.
    if (weekday === 1) {
      const expired = elevators.filter((e) => dayText(e.labelValidUntil!) < day && !e.inspectionAppointments.length);
      if (expired.length && (await this.remember(tx, tenantId, null, day, 'WEEKLY'))) {
        await notifyUsers(tx, tenantId, office, 'inspection.weekly_expired', {
          count: expired.length,
          items: expired.slice(0, 50).map((e) => ({ elevatorId: e.id, code: e.code, name: e.name, building: e.building.name, validUntil: dayText(e.labelValidUntil!) })),
        });
        result.weekly++;
      }
    }
    // Kusur giderme son tarihi (son onaylı kayıt sarı/kırmızı).
    const trackedIds = new Set((await tx.elevator.findMany({ where: tracked, select: { id: true } })).map((e) => e.id));
    const latest = (await this.latestApproved(tx)).filter((r) => trackedIds.has(r.elevator_id) && r.fix_deadline && isFollowUpColor(r.label_color));
    if (latest.length) {
      const info = new Map(
        (await tx.elevator.findMany({ where: { id: { in: latest.map((r) => r.elevator_id) } }, select: { id: true, code: true, name: true, building: { select: { name: true } } } })).map((e) => [e.id, e]),
      );
      for (const r of latest) {
        const deadline = dayText(r.fix_deadline!);
        const e = info.get(r.elevator_id)!;
        const params = { inspectionId: r.id, number: r.number, elevatorId: e.id, elevator: `${e.name} (${e.code})`, building: e.building.name, fixDeadline: deadline };
        if (deadline < day) {
          if (await this.remember(tx, tenantId, r.elevator_id, deadline, 'FIX_OVERDUE')) {
            await notifyUsers(tx, tenantId, office, 'inspection.fix_overdue', params);
            result.fixOverdue++;
          }
        } else if (deadline <= addDays(day, s.followUpWarnDays)) {
          if (await this.remember(tx, tenantId, r.elevator_id, deadline, 'FIX_D15')) {
            await notifyUsers(tx, tenantId, office, 'inspection.fix_due', { ...params, days: labelStatus('RED', deadline, day).daysLeft });
            result.fixSoon++;
          }
        }
      }
    }
    // Randevular.
    const appts = await tx.inspectionAppointment.findMany({
      where: { status: { in: ACTIVE }, elevator: tracked },
      select: { id: true, plannedOn: true, timeWindow: true, technicianId: true, elevator: { select: { id: true, code: true, name: true, building: { select: { name: true } } } } },
    });
    const tomorrow = addDays(day, 1);
    for (const a of appts) {
      const planned = dayText(a.plannedOn);
      const params = { appointmentId: a.id, elevatorId: a.elevator.id, elevator: `${a.elevator.name} (${a.elevator.code})`, building: a.elevator.building.name, plannedOn: planned, timeWindow: a.timeWindow };
      if (planned === tomorrow && a.technicianId && (await this.remember(tx, tenantId, a.elevator.id, planned, 'APPT_D1'))) {
        await notifyUsers(tx, tenantId, [a.technicianId], 'inspection.appointment_reminder', params);
        result.appointmentReminders++;
      }
      if (addDays(planned, 1) < day && (await this.remember(tx, tenantId, a.elevator.id, planned, 'NO_RESULT'))) {
        await notifyUsers(tx, tenantId, office, 'inspection.no_result', params);
        result.noResult++;
      }
    }
    return smsOut;
  }
}

function elevatorRefViewPortal(r: DetailRow, day: string, dueSoonDays: number) {
  const s = labelStatus(r.elevator.labelColor, dayOrNull(r.elevator.labelValidUntil), day, dueSoonDays);
  return { id: r.elevator.id, code: r.elevator.code, name: r.elevator.name, labelColor: r.elevator.labelColor, labelValidUntil: dayOrNull(r.elevator.labelValidUntil), labelStatus: s.status };
}

