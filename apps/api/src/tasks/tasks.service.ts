import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { registerJob, trackJob, tenantScanFailed } from '../common/job-heartbeat.js';
import { z } from 'zod';
import {
  compareOpenTasks,
  completeTaskSchema,
  istanbulDayEnd,
  snoozeTaskSchema,
  TASK_ALERT_MAX_LATE_MS,
  TASK_ALL_DAY_GRACE_MS,
  TASK_ASSIGNED_NOTIFICATION,
  TASK_DUE_NOTIFICATION,
  TASK_REF_CANCELLED_NOTIFICATION,
  TASK_REF_PERMISSION,
  TASK_FILE_MAX,
  TASK_FILE_MAX_BYTES,
  nextTaskDue,
  type TaskRecurrence,
  type CreateTaskInput,
  type TaskListQuery,
  type TaskRefType,
  updateTaskSchema,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { StorageService } from '../storage/storage.service.js';
import { IMAGE_TYPES, matchesImageSignature, type UploadedFile } from '../common/images.js';
import { v7 as uuidv7 } from 'uuid';
import type { Prisma } from '../generated/prisma/client.js';
import { isAssignedScope } from '../field/assigned-scope.js';
import { staffWhere } from '../oncall/oncall.service.js';
import { notifyUsers } from '../messaging/outbox.js';
import { alreadyDeleted, deleteStamp, notDeleted, RESTORE_STAMP } from '../common/deletion.js';

type UpdateInput = z.output<typeof updateTaskSchema>;
type CompleteInput = z.output<typeof completeTaskSchema>;
type SnoozeInput = z.output<typeof snoozeTaskSchema>;

const userName = { select: { id: true, firstName: true, lastName: true } } as const;

const taskSelect = {
  id: true,
  title: true,
  note: true,
  dueAt: true,
  allDay: true,
  priority: true,
  refType: true,
  refId: true,
  status: true,
  createdAt: true,
  completedAt: true,
  completionNote: true,
  cancelledAt: true,
  deletedAt: true,
  parentId: true,
  version: true,
  customer: { select: { id: true, name: true } },
  placeText: true,
  recurrence: true,
  // Ekler (fotoğraf / PDF), kaldırılmamış.
  files: {
    where: { removedAt: null },
    select: { id: true, createdAt: true, createdById: true, file: { select: { name: true, mime: true, size: true } } },
    orderBy: { createdAt: 'asc' as const },
  },
  // Çözüm ortağı (24.12.2026): pencerede Ara düğmesi ve bölüm bölüm kişiler.
  partner: {
    select: {
      id: true,
      name: true,
      phone: true,
      contacts: { where: { archivedAt: null }, select: { id: true, name: true, department: true, phone: true, email: true }, orderBy: { name: 'asc' as const }, take: 10 },
    },
  },
  // Alt görevler (silinmemiş); satırda "2/3", pencerede liste.
  subtasks: {
    where: { deletedAt: null, archivedAt: null },
    select: { id: true, title: true, note: true, status: true, dueAt: true, priority: true, version: true, completedAt: true },
    orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }],
  },
  assignee: userName,
  createdBy: userName,
  completedBy: userName,
} satisfies Prisma.TaskSelect;
type Row = Prisma.TaskGetPayload<{ select: typeof taskSelect }>;

const fullName = (u: { firstName: string; lastName: string } | null) => (u ? `${u.firstName} ${u.lastName}`.trim() : null);

/** Görev okuma/yazma izni: rolünde task.read ya da task.manage olan personel ve firma sahibi. */
const taskUserWhere: Prisma.UserWhereInput = {
  AND: [
    staffWhere,
    { roleAssignments: { some: { role: { archivedAt: null, OR: [{ systemKey: 'owner' }, { permissions: { some: { permission: { in: ['task.read', 'task.manage'] } } } }] } } } },
  ],
};

/**
 * Ar-Ge tur 11 — Görev ve hatırlatma (docs/01 ve docs/02 "Ar-Ge tur 11" → "Görev:"). Yalnız firma kullanıcıları.
 * Kapsamı "kendi işleri" olan kişi (hazır Teknisyen) yalnız kendisine atanmış görevleri görür ve tamamlar; başkasının
 * görevi ona "bulunamadı"dır. Görüşme notuna bağlı (CALL) görev görüşmenin "Geri dönüldü"süyle birlikte kapanır.
 */
/**
 * Denetim 24.12.2026 (backend-saha-18): bağlı kayıt (arıza, teklif) iptal edilince ona bağlı AÇIK görevlerin sahiplerine
 * haber. Görev kapatılmaz (iptal edilen görev geri açılamıyor; kişi yapılacak bir şey kalıp kalmadığına kendisi karar
 * verir). İptali yapan kişinin kendisine gitmez. Aynı işlemde çağrılır. Dönen: haber verilen görev sayısı.
 */
export async function notifyTasksOfCancelledRef(tx: Tx, tenantId: string, ref: { type: 'FAULT' | 'QUOTE'; id: string; number: string }, actorId: string | null) {
  const open = await tx.task.findMany({ where: { refType: ref.type, refId: ref.id, status: 'OPEN', archivedAt: null, deletedAt: null }, select: { id: true, title: true, assigneeId: true }, take: 50 });
  let n = 0;
  for (const t of open) {
    if (t.assigneeId === actorId) continue;
    await notifyUsers(tx, tenantId, [t.assigneeId], TASK_REF_CANCELLED_NOTIFICATION, { taskId: t.id, title: t.title, number: ref.number, refType: ref.type, url: '/tasks?view=mine' });
    n++;
  }
  return n;
}

@Injectable()
export class TasksService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Görev');
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
  ) {}

  /** Son zaman bildirimi her dakika taranır (testte kapalı; testler elle çağırır). */
  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    registerJob('task_due', 60_000);
    this.timer = setInterval(() => void trackJob('task_due', () => this.dueAlerts()).catch((e) => this.logger.error(e)), 60_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // ---------- Okuma ----------

  /** Kişinin görebildiği görevler: kapsamlı kişide yalnız kendisine atananlar. Silinen görev listelerde yok. */
  /** Genel arama da aynı kuralı kullanır (search/search-records.ts). */
  scopeWhere(auth: AuthContext, withDeleted = false): Prisma.TaskWhereInput {
    const base: Prisma.TaskWhereInput = withDeleted ? { archivedAt: null } : { archivedAt: null, deletedAt: null };
    return isAssignedScope(auth) ? { ...base, assigneeId: auth.userId } : base;
  }

  /** Görev yöneticisi: task.manage ve kapsamsız (kapsamlı kişide task.manage olsa da yalnız kendi görevleri). */
  private isManager(auth: AuthContext) {
    return auth.permissions.has('task.manage') && !isAssignedScope(auth);
  }

  private assertRefRead(auth: AuthContext, type: TaskRefType) {
    if (!auth.permissions.has(TASK_REF_PERMISSION[type])) throw Errors.forbidden();
  }

  list(auth: AuthContext, q: TaskListQuery, now = new Date()) {
    if (q.refType && q.refId === undefined) throw Errors.badRequest('TASK_REF');
    if (q.refType) this.assertRefRead(auth, q.refType);
    if (q.customerId) this.assertRefRead(auth, 'CUSTOMER');
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const view: Prisma.TaskWhereInput =
        q.view === 'mine' ? { assigneeId: auth.userId } : q.view === 'created' ? { createdById: auth.userId } : {};
      // Ana listelerde yalnız üst görevler; alt görevler üst görevin içinde görünür.
      const base: Prisma.TaskWhereInput = {
        AND: [
          this.scopeWhere(auth),
          { parentId: null },
          view,
          q.refType ? { refType: q.refType, refId: q.refId } : {},
          q.customerId ? { customerId: q.customerId } : {},
        ],
      };
      // Tamamlananlar arşivinde eski iptal edilen görevler de durur (24.12.2026: İptal süzgeci kalktı).
      const statusWhere: Prisma.TaskWhereInput =
        q.status === 'open' ? { status: 'OPEN' } : q.status === 'done' ? { status: { in: ['DONE', 'CANCELLED'] } } : q.status === 'cancelled' ? { status: 'CANCELLED' } : {};
      const searchWhere: Prisma.TaskWhereInput = q.q
        ? {
            OR: [
              { title: { contains: q.q, mode: 'insensitive' } },
              { note: { contains: q.q, mode: 'insensitive' } },
              { placeText: { contains: q.q, mode: 'insensitive' } },
              { customer: { name: { contains: q.q, mode: 'insensitive' } } },
              { partner: { name: { contains: q.q, mode: 'insensitive' } } },
            ],
          }
        : {};
      const dueEnd = istanbulDayEnd(now);
      // Saatsiz görev gün bitince gecikir.
      const overdueWhere: Prisma.TaskWhereInput = {
        status: 'OPEN',
        OR: [
          { allDay: false, dueAt: { lte: now } },
          { allDay: true, dueAt: { lte: new Date(now.getTime() - TASK_ALL_DAY_GRACE_MS) } },
        ],
      };
      const dueWhere: Prisma.TaskWhereInput =
        q.due === 'overdue' ? overdueWhere : q.due === 'today' ? { status: 'OPEN', dueAt: { lt: dueEnd } } : {};
      // Açıkta en yakın son zaman önce, tarihsizler en sonda; aynı son zamanda öncelik sırası sayfada (byDueThenPriority).
      const orderBy: Prisma.TaskOrderByWithRelationInput[] =
        q.status === 'open'
          ? [{ dueAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }, { id: 'asc' }]
          : q.status === 'done'
            ? [{ completedAt: { sort: 'desc', nulls: 'last' } }, { cancelledAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }]
            : [{ dueAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }];
      const [rows, open, overdue, today] = await Promise.all([
        tx.task.findMany({ where: { AND: [base, statusWhere, dueWhere, searchWhere] }, select: taskSelect, orderBy, take: q.limit + 1 }),
        tx.task.count({ where: { AND: [base, { status: 'OPEN' }] } }),
        tx.task.count({ where: { AND: [base, overdueWhere] } }),
        tx.task.count({ where: { AND: [base, { status: 'OPEN', dueAt: { lt: dueEnd } }, { NOT: overdueWhere }] } }),
      ]);
      const page = rows.slice(0, q.limit);
      if (q.status === 'open') page.sort((a, b) => compareOpenTasks(a, b, now));
      const labels = await this.refLabels(tx, page);
      return { items: page.map((r) => this.view(r, labels, now)), hasMore: rows.length > q.limit, counts: { open, overdue, today } };
    });
  }

  get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      // Silinen görev Silinenler'den açılabilsin diye ayrıntıda görünür (silindi işaretiyle).
      const row = await tx.task.findFirst({ where: { AND: [{ id }, this.scopeWhere(auth, true)] }, select: taskSelect });
      if (!row) throw Errors.notFound();
      return this.view(row, await this.refLabels(tx, [row]));
    });
  }

  /** Görev verilebilecek personel (görevleri görebilen aktif personel). */
  assignees(auth: AuthContext) {
    if (isAssignedScope(auth)) throw Errors.forbidden();
    return this.prisma.tx(auth.tenantId, (tx) =>
      tx.user.findMany({ where: taskUserWhere, select: { id: true, firstName: true, lastName: true }, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }] }),
    );
  }

  // ---------- Yazma ----------

  create(auth: AuthContext, input: CreateTaskInput, ip: string) {
    if (isAssignedScope(auth)) throw Errors.forbidden();
    if (input.ref) this.assertRefRead(auth, input.ref.type);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      // Alt görev üst görevin kişisini ve carisini taşır; bağlı kayıt verilmez.
      const parent = input.parentId ? await this.loadParent(tx, input.parentId) : null;
      if (parent && input.ref) throw Errors.badRequest('TASK_SUBTASK_REF');
      const assigneeId = parent ? parent.assigneeId : input.assigneeId;
      if (!parent) await this.assertAssignee(tx, assigneeId);
      // Cari: alt görevde üstten, bağlı kayıtta kayıttan; yoksa "Nerede / kimin için" kutusunda seçilen cari.
      const customerId = parent
        ? parent.customerId
        : input.ref
          ? await this.resolveRef(tx, input.ref.type, input.ref.id)
          : input.customerId
            ? await this.assertCustomer(tx, auth, input.customerId)
            : null;
      if (input.partnerId) await this.assertPartner(tx, input.partnerId);
      // Tekrar yalnız tarihli üst görevde.
      if (input.recurrence && (!input.dueAt || parent)) throw Errors.badRequest('TASK_RECURRENCE');
      const created = await tx.task.create({
        data: {
          tenantId: auth.tenantId,
          title: input.title,
          note: input.note,
          parentId: parent?.id ?? null,
          assigneeId,
          dueAt: input.dueAt ? new Date(input.dueAt) : null,
          priority: input.priority,
          allDay: !!input.dueAt && input.allDay,
          refType: input.ref?.type ?? null,
          refId: input.ref?.id ?? null,
          customerId,
          placeText: customerId ? null : input.placeText,
          partnerId: input.partnerId,
          recurrence: input.recurrence,
          createdById: auth.userId,
        },
        select: taskSelect,
      });
      // Denetim 24.12.2026 (backend-saha-18): görev verilen kişiye haber (kendine açtığı görev ve alt görev hariç).
      if (!parent && assigneeId !== auth.userId) await notifyUsers(tx, auth.tenantId, [assigneeId], TASK_ASSIGNED_NOTIFICATION, { taskId: created.id, title: created.title, url: '/tasks?view=mine' });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'task.create',
        entityType: 'task',
        entityId: created.id,
        after: { title: created.title, assigneeId, parentId: created.parentId, dueAt: created.dueAt?.toISOString() ?? null, priority: created.priority, refType: created.refType, refId: created.refId },
        ip,
      });
      return this.view(created, await this.refLabels(tx, [created]));
    });
  }

  update(auth: AuthContext, id: string, input: UpdateInput, ip: string) {
    if (isAssignedScope(auth)) throw Errors.forbidden();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.task.findFirst({
        where: { id, archivedAt: null, deletedAt: null },
        select: { id: true, status: true, version: true, title: true, note: true, assigneeId: true, dueAt: true, priority: true, parentId: true, refType: true, customerId: true, placeText: true, partnerId: true, recurrence: true, _count: { select: { subtasks: { where: { deletedAt: null } } } } },
      });
      if (!before) throw Errors.notFound();
      if (before.status !== 'OPEN') throw Errors.conflict('TASK_NOT_OPEN');
      if (before.version !== input.version) throw Errors.versionConflict();
      // Taşıma (sürükle-bırak): alt görevi olan görev ya da bağlı kaydı olan görev başka görevin altına girmez.
      let parentChange: { parentId: string | null; assigneeId?: string; customerId?: string | null } | null = null;
      if (input.parentId !== undefined && input.parentId !== before.parentId) {
        if (input.parentId === null) parentChange = { parentId: null };
        else {
          if (input.parentId === id) throw Errors.badRequest('TASK_PARENT');
          if (before._count.subtasks > 0) throw Errors.conflict('TASK_HAS_SUBTASKS');
          if (before.refType) throw Errors.badRequest('TASK_SUBTASK_REF');
          const parent = await this.loadParent(tx, input.parentId);
          parentChange = { parentId: parent.id, assigneeId: parent.assigneeId, customerId: parent.customerId };
        }
      }
      const parentId = parentChange ? parentChange.parentId : before.parentId;
      // Alt görevin kişisi üst görevden gelir; elle değiştirilemez.
      if (parentId && input.assigneeId && input.assigneeId !== (parentChange?.assigneeId ?? before.assigneeId)) throw Errors.badRequest('TASK_SUBTASK_ASSIGNEE');
      if (!parentId && input.assigneeId && input.assigneeId !== before.assigneeId) await this.assertAssignee(tx, input.assigneeId);
      const assigneeId = parentChange?.assigneeId ?? (parentId ? undefined : input.assigneeId);
      // "Nerede / kimin için": bağlı kayıtlı görevde ve alt görevde cari kayıttan/üstten gelir, elle değişmez.
      if (input.customerId !== undefined && input.customerId !== before.customerId && (before.refType || parentId)) throw Errors.badRequest('TASK_PLACE_LOCKED');
      const customerId = input.customerId === undefined || input.customerId === before.customerId ? undefined : input.customerId ? await this.assertCustomer(tx, auth, input.customerId) : null;
      if (input.partnerId && input.partnerId !== before.partnerId) await this.assertPartner(tx, input.partnerId);
      const dueAt = input.dueAt === undefined ? undefined : input.dueAt === null ? null : new Date(input.dueAt);
      const finalDue = dueAt === undefined ? before.dueAt : dueAt;
      // Tekrar seçmek için tarih gerekir; tarihi kaldırılan ya da alt göreve taşınan görevde tekrar kalkar.
      if (input.recurrence && (!finalDue || parentId)) throw Errors.badRequest('TASK_RECURRENCE');
      const recurrence = input.recurrence !== undefined ? input.recurrence : (!finalDue || parentId) && before.recurrence ? null : undefined;
      const dueChanged = dueAt !== undefined && (dueAt?.getTime() ?? null) !== (before.dueAt?.getTime() ?? null);
      const { count } = await tx.task.updateMany({
        where: { id, version: input.version, status: 'OPEN' },
        data: {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.note !== undefined ? { note: input.note } : {}),
          ...(assigneeId ? { assigneeId } : {}),
          ...(parentChange ? { parentId: parentChange.parentId, ...(parentChange.customerId !== undefined ? { customerId: parentChange.customerId } : {}) } : {}),
          ...(input.priority ? { priority: input.priority } : {}),
          ...(customerId !== undefined && !parentChange ? { customerId } : {}),
          ...(customerId ? { placeText: null } : input.placeText !== undefined ? { placeText: input.placeText } : {}),
          ...(input.partnerId !== undefined ? { partnerId: input.partnerId } : {}),
          ...(recurrence !== undefined ? { recurrence } : {}),
          ...(input.allDay !== undefined ? { allDay: input.allDay } : {}),
          ...(dueAt === null ? { allDay: false } : {}),
          // Son zaman değişince yeni zamanda yeniden bir kez bildirilir.
          ...(dueChanged ? { dueAt, notifiedAt: null } : {}),
          version: { increment: 1 },
        },
      });
      if (!count) throw Errors.versionConflict();
      // Üst görevin kişisi değişince alt görevleri de ona geçer.
      if (assigneeId && assigneeId !== before.assigneeId && !parentId) await tx.task.updateMany({ where: { parentId: id }, data: { assigneeId, version: { increment: 1 } } });
      const after = await tx.task.findUniqueOrThrow({ where: { id }, select: taskSelect });
      // Denetim 24.12.2026 (backend-saha-18): görev başka birine geçince yeni kişiye haber (son zaman bildirimi eski
      // kişiye gitmiş olsa da yeni kişi habersiz kalmasın). Devreden kişi kendine veriyorsa gitmez.
      if (after.assignee.id !== before.assigneeId && after.assignee.id !== auth.userId)
        await notifyUsers(tx, auth.tenantId, [after.assignee.id], TASK_ASSIGNED_NOTIFICATION, { taskId: id, title: after.title, url: '/tasks?view=mine' });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'task.update',
        entityType: 'task',
        entityId: id,
        before: { title: before.title, assigneeId: before.assigneeId, dueAt: before.dueAt?.toISOString() ?? null, priority: before.priority, parentId: before.parentId, customerId: before.customerId, placeText: before.placeText, partnerId: before.partnerId },
        after: { title: after.title, assigneeId: after.assignee.id, dueAt: after.dueAt?.toISOString() ?? null, priority: after.priority, parentId: after.parentId, customerId: after.customer?.id ?? null, placeText: after.placeText, partnerId: after.partner?.id ?? null },
        ip,
      });
      return this.view(after, await this.refLabels(tx, [after]));
    });
  }

  /** Tamamla: task.manage (kapsamsız) ya da göreve atanan kişi. Görüşmeye bağlıysa görüşme de "Geri dönüldü" olur. */
  complete(auth: AuthContext, id: string, input: CompleteInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.task.findFirst({
        where: { AND: [{ id }, this.scopeWhere(auth)] },
        select: {
          id: true, status: true, assigneeId: true, refType: true, refId: true, recurrence: true, dueAt: true, allDay: true, parentId: true,
          title: true, note: true, priority: true, customerId: true, placeText: true, partnerId: true, createdById: true,
        },
      });
      if (!before) throw Errors.notFound();
      if (!this.isManager(auth) && before.assigneeId !== auth.userId) throw Errors.forbidden();
      if (before.status !== 'OPEN') throw Errors.conflict('TASK_NOT_OPEN');
      const now = new Date();
      const { count } = await tx.task.updateMany({
        where: { id, status: 'OPEN' },
        data: { status: 'DONE', completedAt: now, completedById: auth.userId, completionNote: input.note, version: { increment: 1 } },
      });
      if (!count) throw Errors.conflict('TASK_NOT_OPEN');
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'task.complete', entityType: 'task', entityId: id, after: { note: input.note }, ip });
      // Üst görev tamamlanınca açık alt görevleri de tamamlanır (Todoist gibi).
      const openSubs = await tx.task.findMany({ where: { parentId: id, status: 'OPEN', deletedAt: null }, select: { id: true } });
      if (openSubs.length) {
        await tx.task.updateMany({ where: { id: { in: openSubs.map((o) => o.id) } }, data: { status: 'DONE', completedAt: now, completedById: auth.userId, version: { increment: 1 } } });
        for (const o of openSubs) await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'task.complete', entityType: 'task', entityId: o.id, after: { via: 'parent', parentId: id }, ip });
      }
      if (before.refType === 'CALL' && before.refId) {
        const closed = await tx.callNote.updateMany({
          where: { id: before.refId, callback: true, callbackDoneAt: null, archivedAt: null },
          data: { callbackDoneAt: now, callbackDoneById: auth.userId, callbackResult: input.note, version: { increment: 1 } },
        });
        if (closed.count)
          await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'call.done', entityType: 'call_note', entityId: before.refId, after: { result: input.note, via: 'task', taskId: id }, ip });
      }
      // Tekrarlayan görev: aynı bilgilerle sonraki görev açılır (alt görevleri açık olarak kopyalanır).
      let next: { id: string; dueAt: Date } | null = null;
      if (before.recurrence && before.dueAt && !before.parentId) {
        const dueAt = nextTaskDue(before.dueAt, before.recurrence as TaskRecurrence, now);
        const created = await tx.task.create({
          data: {
            tenantId: auth.tenantId,
            title: before.title,
            note: before.note,
            assigneeId: before.assigneeId,
            dueAt,
            allDay: before.allDay,
            priority: before.priority,
            refType: before.refType,
            refId: before.refId,
            customerId: before.customerId,
            placeText: before.placeText,
            partnerId: before.partnerId,
            recurrence: before.recurrence,
            recurredFromId: id,
            createdById: before.createdById,
          },
          select: { id: true, dueAt: true },
        });
        const subs = await tx.task.findMany({ where: { parentId: id, deletedAt: null }, select: { title: true, note: true, priority: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
        for (const sub of subs)
          await tx.task.create({ data: { tenantId: auth.tenantId, title: sub.title, note: sub.note, priority: sub.priority, parentId: created.id, assigneeId: before.assigneeId, customerId: before.customerId, createdById: before.createdById } });
        next = { id: created.id, dueAt: created.dueAt! };
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'task.recur', entityType: 'task', entityId: created.id, after: { from: id, dueAt: dueAt.toISOString(), recurrence: before.recurrence }, ip });
      }
      const after = await tx.task.findUniqueOrThrow({ where: { id }, select: taskSelect });
      return { ...this.view(after, await this.refLabels(tx, [after])), next };
    });
  }

  cancel(auth: AuthContext, id: string, ip: string) {
    if (isAssignedScope(auth)) throw Errors.forbidden();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.task.findFirst({ where: { id, archivedAt: null, deletedAt: null }, select: { id: true, status: true } });
      if (!before) throw Errors.notFound();
      if (before.status !== 'OPEN') throw Errors.conflict('TASK_NOT_OPEN');
      await tx.task.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: auth.userId, version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'task.cancel', entityType: 'task', entityId: id, ip });
      const after = await tx.task.findUniqueOrThrow({ where: { id }, select: taskSelect });
      return this.view(after, await this.refLabels(tx, [after]));
    });
  }

  /**
   * Geri aç (24.12.2026): tamamlanan görev yeniden açık olur (çentiğe tekrar basma ya da "Geri al"). Tamamlayan bilgisi
   * ve sonuç notu temizlenir, işlem geçmişinde kalır. Görüşme notu "Geri dönüldü" olarak kalır. İptal edilen görev açılmaz.
   */
  reopen(auth: AuthContext, id: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.task.findFirst({ where: { AND: [{ id }, this.scopeWhere(auth)] }, select: { id: true, status: true, assigneeId: true, completionNote: true } });
      if (!before) throw Errors.notFound();
      if (!this.isManager(auth) && before.assigneeId !== auth.userId) throw Errors.forbidden();
      if (before.status !== 'DONE') throw Errors.conflict('TASK_NOT_DONE');
      const { count } = await tx.task.updateMany({
        where: { id, status: 'DONE' },
        data: { status: 'OPEN', completedAt: null, completedById: null, completionNote: null, version: { increment: 1 } },
      });
      if (!count) throw Errors.conflict('TASK_NOT_DONE');
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'task.reopen', entityType: 'task', entityId: id, before: { note: before.completionNote }, ip });
      // Tekrarın açtığı sonraki görev hiç değişmediyse kaldırılır ("Geri al" iki görev bırakmasın).
      const spawned = await tx.task.findFirst({ where: { recurredFromId: id, status: 'OPEN', deletedAt: null, version: 1 }, select: { id: true } });
      if (spawned) {
        const stamp = { deletedAt: new Date(), deletedById: auth.userId };
        await tx.task.updateMany({ where: { OR: [{ id: spawned.id }, { parentId: spawned.id }], deletedAt: null }, data: { ...stamp, version: { increment: 1 } } });
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'task.delete', entityType: 'task', entityId: spawned.id, after: { via: 'reopen', from: id }, ip });
      }
      const after = await tx.task.findUniqueOrThrow({ where: { id }, select: taskSelect });
      return this.view(after, await this.refLabels(tx, [after]));
    });
  }

  /** Ertele (24.12.2026): yeni son zaman; atanan kişi de erteleyebilir. Yeni zamanda yeniden bir kez bildirilir. */
  snooze(auth: AuthContext, id: string, input: SnoozeInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.task.findFirst({ where: { AND: [{ id }, this.scopeWhere(auth)] }, select: { id: true, status: true, assigneeId: true, dueAt: true } });
      if (!before) throw Errors.notFound();
      if (!this.isManager(auth) && before.assigneeId !== auth.userId) throw Errors.forbidden();
      if (before.status !== 'OPEN') throw Errors.conflict('TASK_NOT_OPEN');
      const dueAt = new Date(input.dueAt);
      await tx.task.update({ where: { id }, data: { dueAt, allDay: input.allDay, notifiedAt: null, version: { increment: 1 } } });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'task.snooze',
        entityType: 'task',
        entityId: id,
        before: { dueAt: before.dueAt?.toISOString() ?? null },
        after: { dueAt: dueAt.toISOString() },
        ip,
      });
      const after = await tx.task.findUniqueOrThrow({ where: { id }, select: taskSelect });
      return this.view(after, await this.refLabels(tx, [after]));
    });
  }

  /**
   * "Sil" (docs/01 §3, 24.12.2026): her durumdaki görev listelerden kalkar, saklanır; Yönetim > Silinenler'den geri
   * getirilir. Yalnız görev yöneticisi. Silinen göreve bildirim gitmez.
   */
  delete(auth: AuthContext, id: string, reason: string, ip: string) {
    if (!this.isManager(auth)) throw Errors.forbidden();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.task.findFirst({ where: { id, archivedAt: null }, select: { id: true, title: true, status: true, deletedAt: true } });
      if (!before) throw Errors.notFound();
      if (before.deletedAt) throw alreadyDeleted();
      // Alt görevleri de aynı anla gizlenir; geri getirmede birlikte gelir.
      const stamp = deleteStamp(auth.userId);
      await tx.task.update({ where: { id }, data: { ...stamp, version: { increment: 1 } } });
      await tx.task.updateMany({ where: { parentId: id, deletedAt: null }, data: { ...stamp, version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'task.delete', entityType: 'task', entityId: id, before: { title: before.title, status: before.status }, after: { reason }, ip });
      return { ok: true };
    });
  }

  restore(auth: AuthContext, id: string, ip: string) {
    if (!this.isManager(auth)) throw Errors.forbidden();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.task.findFirst({ where: { id, archivedAt: null }, select: { id: true, title: true, deletedAt: true } });
      if (!before) throw Errors.notFound();
      if (!before.deletedAt) throw notDeleted();
      await tx.task.update({ where: { id }, data: { ...RESTORE_STAMP, version: { increment: 1 } } });
      await tx.task.updateMany({ where: { parentId: id, deletedAt: before.deletedAt }, data: { ...RESTORE_STAMP, version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'task.restore', entityType: 'task', entityId: id, after: { title: before.title }, ip });
      const after = await tx.task.findUniqueOrThrow({ where: { id }, select: taskSelect });
      return this.view(after, await this.refLabels(tx, [after]));
    });
  }

  // ---------- Bildirim ----------

  /**
   * Son zamanı gelen açık göreve atanan kişiye BİR KEZ zil + anlık bildirim (SMS yok). İdempotent: `notified_at` koşullu
   * güncellenir, bildirim aynı işlemde yazılır. Son zamanı 24 saatten önce geçmiş görev atlanır. Dönen: bildirilen görev sayısı.
   */
  async dueAlerts(now = new Date()) {
    let sent = 0;
    const tenants = await this.prisma.client.tenant.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
    const since = new Date(now.getTime() - TASK_ALERT_MAX_LATE_MS);
    for (const t of tenants) try {
      const due = await this.prisma.tx(t.id, (tx) =>
        tx.task.findMany({
          where: { status: 'OPEN', archivedAt: null, deletedAt: null, notifiedAt: null, dueAt: { lte: now, gt: since } },
          select: { id: true, title: true, assigneeId: true, dueAt: true },
          orderBy: { dueAt: 'asc' },
          take: 500,
        }),
      );
      for (const task of due) {
        sent += await this.prisma.tx(t.id, async (tx) => {
          const { count } = await tx.task.updateMany({
            where: { id: task.id, status: 'OPEN', notifiedAt: null, dueAt: task.dueAt },
            data: { notifiedAt: now },
          });
          if (!count) return 0;
          await notifyUsers(tx, t.id, [task.assigneeId], TASK_DUE_NOTIFICATION, { taskId: task.id, title: task.title, url: '/tasks?view=mine' }, { now });
          return 1;
        });
      }
    } catch (e) {
      tenantScanFailed('task_due', t.id, e);
    }
    return sent;
  }

  /** Görüşme "Geri dönüldü" olunca ona bağlı açık görevler de tamamlanır (CallNotesService aynı işlemde çağırır). */
  async completeForCall(tx: Tx, auth: AuthContext, callNoteId: string, note: string | null, ip: string) {
    const open = await tx.task.findMany({ where: { refType: 'CALL', refId: callNoteId, status: 'OPEN', archivedAt: null }, select: { id: true } });
    if (!open.length) return;
    await tx.task.updateMany({
      where: { id: { in: open.map((o) => o.id) }, status: 'OPEN' },
      data: { status: 'DONE', completedAt: new Date(), completedById: auth.userId, completionNote: note, version: { increment: 1 } },
    });
    for (const o of open)
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'task.complete', entityType: 'task', entityId: o.id, after: { note, via: 'call' }, ip });
  }

  // ---------- Yardımcılar ----------

  /** Alt görev açılacak / taşınacak üst görev: açık, silinmemiş ve kendisi alt görev olmayan (tek kademe). */
  // ---------- Ekler (24.12.2026): fotoğraf veya PDF ----------

  /** Ek ekleme: görevi görebilen ve görev yöneticisi, atanan ya da açan kişi. */
  addFiles(auth: AuthContext, id: string, files: UploadedFile[], ip: string) {
    if (!files.length) throw Errors.badRequest('FILE_REQUIRED');
    for (const f of files) {
      const pdf = f.mimetype === 'application/pdf' && f.buffer.subarray(0, 5).toString() === '%PDF-';
      const image = Boolean(IMAGE_TYPES[f.mimetype]) && matchesImageSignature(f.buffer, f.mimetype);
      if (!image && !pdf) throw Errors.badRequest('INVALID_FILE_TYPE');
      if (f.size > TASK_FILE_MAX_BYTES) throw Errors.badRequest('FILE_TOO_LARGE');
    }
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const t = await tx.task.findFirst({ where: { AND: [{ id }, this.scopeWhere(auth)] }, select: { id: true, assigneeId: true, createdById: true } });
      if (!t) throw Errors.notFound();
      if (!this.isManager(auth) && t.assigneeId !== auth.userId && t.createdById !== auth.userId) throw Errors.forbidden();
      const existing = await tx.taskFile.count({ where: { taskId: id, removedAt: null } });
      if (existing + files.length > TASK_FILE_MAX) throw Errors.badRequest('TOO_MANY_PHOTOS', { max: TASK_FILE_MAX });
      const ids: string[] = [];
      for (const f of files) {
        const fileId = uuidv7();
        const ext = f.mimetype === 'application/pdf' ? 'pdf' : IMAGE_TYPES[f.mimetype];
        const key = `${auth.tenantId}/tasks/${id}/${fileId}.${ext}`;
        await this.storage.put(key, f.buffer);
        await tx.storedFile.create({ data: { id: fileId, tenantId: auth.tenantId, storageKey: key, name: (f.originalname || 'ek').slice(0, 200), mime: f.mimetype, size: f.size, uploadedBy: auth.userId } });
        await tx.taskFile.create({ data: { tenantId: auth.tenantId, taskId: id, fileId, createdById: auth.userId } });
        ids.push(fileId);
      }
      await tx.task.update({ where: { id }, data: { version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'task.files', entityType: 'task', entityId: id, after: { fileIds: ids }, ip });
      const after = await tx.task.findUniqueOrThrow({ where: { id }, select: taskSelect });
      return this.view(after, await this.refLabels(tx, [after]));
    });
  }

  /** Ek dosyası: görevi görebilen herkes. */
  async file(auth: AuthContext, id: string, taskFileId: string) {
    const f = await this.prisma.tx(auth.tenantId, async (tx) => {
      const t = await tx.task.findFirst({ where: { AND: [{ id }, this.scopeWhere(auth, true)] }, select: { id: true } });
      if (!t) throw Errors.notFound();
      return tx.taskFile.findFirst({ where: { id: taskFileId, taskId: id, removedAt: null }, select: { file: { select: { mime: true, name: true, storageKey: true } } } });
    });
    if (!f) throw Errors.notFound();
    return { mime: f.file.mime, name: f.file.name, stream: this.storage.read(f.file.storageKey) };
  }

  /** Eki kaldır: görev yöneticisi ya da eki ekleyen. Dosya silinmez, işaretlenir. */
  removeFile(auth: AuthContext, id: string, taskFileId: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const t = await tx.task.findFirst({ where: { AND: [{ id }, this.scopeWhere(auth)] }, select: { id: true } });
      if (!t) throw Errors.notFound();
      const f = await tx.taskFile.findFirst({ where: { id: taskFileId, taskId: id, removedAt: null }, select: { id: true, createdById: true, fileId: true } });
      if (!f) throw Errors.notFound();
      if (!this.isManager(auth) && f.createdById !== auth.userId) throw Errors.forbidden();
      await tx.taskFile.update({ where: { id: f.id }, data: { removedAt: new Date(), removedById: auth.userId } });
      await tx.task.update({ where: { id }, data: { version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'task.file_remove', entityType: 'task', entityId: id, before: { fileId: f.fileId }, ip });
      const after = await tx.task.findUniqueOrThrow({ where: { id }, select: taskSelect });
      return this.view(after, await this.refLabels(tx, [after]));
    });
  }

  /** "Nerede / kimin için" carisi: cari okuma izni ve kayıt gerekir. */
  private async assertCustomer(tx: Tx, auth: AuthContext, id: string) {
    this.assertRefRead(auth, 'CUSTOMER');
    const c = await tx.customer.findFirst({ where: { id }, select: { id: true } });
    if (!c) throw Errors.badRequest('TASK_CUSTOMER');
    return c.id;
  }

  /** Çözüm ortağı: arşivde olmayan tedarikçi kartı. */
  private async assertPartner(tx: Tx, id: string) {
    const p = await tx.supplier.findFirst({ where: { id, archivedAt: null }, select: { id: true } });
    if (!p) throw Errors.badRequest('TASK_PARTNER');
  }

  private async loadParent(tx: Tx, id: string) {
    const p = await tx.task.findFirst({ where: { id, archivedAt: null, deletedAt: null }, select: { id: true, status: true, parentId: true, assigneeId: true, customerId: true } });
    if (!p) throw Errors.badRequest('TASK_PARENT');
    if (p.parentId) throw Errors.badRequest('TASK_PARENT_IS_SUBTASK');
    if (p.status !== 'OPEN') throw Errors.conflict('TASK_NOT_OPEN');
    return p;
  }

  private async assertAssignee(tx: Tx, userId: string) {
    const ok = await tx.user.count({ where: { AND: [{ id: userId }, taskUserWhere] } });
    if (!ok) throw Errors.badRequest('TASK_ASSIGNEE');
  }

  /** Bağlı kaydın firmada var olduğunu doğrular ve carisini döner. RLS başka firmanın kaydını zaten göstermez. */
  private async resolveRef(tx: Tx, type: TaskRefType, id: string): Promise<string | null> {
    const fail = () => Errors.badRequest('TASK_REF');
    switch (type) {
      case 'CUSTOMER': {
        const c = await tx.customer.findFirst({ where: { id, archivedAt: null }, select: { id: true } });
        if (!c) throw fail();
        return c.id;
      }
      case 'QUOTE': {
        const q = await tx.quote.findFirst({ where: { id, deletedAt: null }, select: { customerId: true } });
        if (!q) throw fail();
        return q.customerId;
      }
      case 'FAULT': {
        const f = await tx.fault.findFirst({ where: { id, deletedAt: null }, select: { elevator: { select: { building: { select: { customerId: true } } } } } });
        if (!f) throw fail();
        return f.elevator.building.customerId;
      }
      case 'CONTRACT': {
        const c = await tx.contract.findFirst({ where: { id }, select: { customerId: true } });
        if (!c) throw fail();
        return c.customerId;
      }
      case 'MAINTENANCE': {
        const m = await tx.maintenance.findFirst({ where: { id, deletedAt: null }, select: { elevator: { select: { building: { select: { customerId: true } } } } } });
        if (!m) throw fail();
        return m.elevator.building.customerId;
      }
      case 'CALL': {
        const n = await tx.callNote.findFirst({ where: { id, archivedAt: null }, select: { customerId: true } });
        if (!n) throw fail();
        return n.customerId;
      }
    }
  }

  /** Satırlardaki bağlı kayıtların kısa adı (müşteri adı, belge numarası, görüşmedeki kişi) toplu sorguyla. */
  private async refLabels(tx: Tx, rows: Pick<Row, 'refType' | 'refId'>[]) {
    const ids = (type: TaskRefType) => [...new Set(rows.filter((r) => r.refType === type && r.refId).map((r) => r.refId!))];
    const out = new Map<string, string>();
    const put = (type: TaskRefType, id: string, label: string | null | undefined) => label && out.set(`${type}:${id}`, label);
    const [customers, quotes, faults, contracts, maintenances, calls] = await Promise.all([
      ids('CUSTOMER').length ? tx.customer.findMany({ where: { id: { in: ids('CUSTOMER') } }, select: { id: true, name: true } }) : [],
      ids('QUOTE').length ? tx.quote.findMany({ where: { id: { in: ids('QUOTE') } }, select: { id: true, number: true } }) : [],
      ids('FAULT').length ? tx.fault.findMany({ where: { id: { in: ids('FAULT') } }, select: { id: true, number: true } }) : [],
      ids('CONTRACT').length ? tx.contract.findMany({ where: { id: { in: ids('CONTRACT') } }, select: { id: true, number: true } }) : [],
      ids('MAINTENANCE').length
        ? tx.maintenance.findMany({ where: { id: { in: ids('MAINTENANCE') } }, select: { id: true, number: true, elevator: { select: { name: true, building: { select: { name: true } } } } } })
        : [],
      ids('CALL').length
        ? tx.callNote.findMany({ where: { id: { in: ids('CALL') } }, select: { id: true, callerName: true, contact: { select: { name: true } }, customer: { select: { name: true } } } })
        : [],
    ]);
    for (const c of customers) put('CUSTOMER', c.id, c.name);
    for (const q of quotes) put('QUOTE', q.id, q.number);
    for (const f of faults) put('FAULT', f.id, f.number);
    for (const c of contracts) put('CONTRACT', c.id, c.number);
    for (const m of maintenances) put('MAINTENANCE', m.id, m.number ?? `${m.elevator.building.name} ${m.elevator.name}`);
    for (const n of calls) put('CALL', n.id, n.contact?.name ?? n.callerName ?? n.customer?.name ?? null);
    return out;
  }

  private view(r: Row, labels: Map<string, string>, now = new Date()) {
    const { assignee, createdBy, completedBy, refType, refId, subtasks, files, ...rest } = r;
    return {
      ...rest,
      files: files.map((f) => ({ id: f.id, name: f.file.name, mime: f.file.mime, size: f.file.size, createdAt: f.createdAt, createdById: f.createdById })),
      subtasks,
      subtaskCount: { done: subtasks.filter((x) => x.status === 'DONE').length, total: subtasks.length },
      ref: refType && refId ? { type: refType as TaskRefType, id: refId, label: labels.get(`${refType}:${refId}`) ?? null } : null,
      assignee: { id: assignee.id, name: fullName(assignee) },
      createdByName: fullName(createdBy),
      completedByName: fullName(completedBy),
      overdue: r.status === 'OPEN' && !!r.dueAt && (r.allDay ? r.dueAt.getTime() + TASK_ALL_DAY_GRACE_MS : r.dueAt.getTime()) <= now.getTime(),
    };
  }
}
