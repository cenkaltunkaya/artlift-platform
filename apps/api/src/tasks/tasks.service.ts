import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import {
  completeTaskSchema,
  istanbulDayEnd,
  TASK_ALERT_MAX_LATE_MS,
  TASK_DUE_NOTIFICATION,
  TASK_REF_PERMISSION,
  type CreateTaskInput,
  type TaskListQuery,
  type TaskRefType,
  updateTaskSchema,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { isAssignedScope } from '../field/assigned-scope.js';
import { staffWhere } from '../oncall/oncall.service.js';
import { notifyUsers } from '../messaging/outbox.js';

type UpdateInput = z.output<typeof updateTaskSchema>;
type CompleteInput = z.output<typeof completeTaskSchema>;

const userName = { select: { id: true, firstName: true, lastName: true } } as const;

const taskSelect = {
  id: true,
  title: true,
  note: true,
  dueAt: true,
  refType: true,
  refId: true,
  status: true,
  createdAt: true,
  completedAt: true,
  completionNote: true,
  cancelledAt: true,
  version: true,
  customer: { select: { id: true, name: true } },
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
@Injectable()
export class TasksService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Görev');
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Son zaman bildirimi her dakika taranır (testte kapalı; testler elle çağırır). */
  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    this.timer = setInterval(() => void this.dueAlerts().catch((e) => this.logger.error(e)), 60_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // ---------- Okuma ----------

  /** Kişinin görebildiği görevler: kapsamlı kişide yalnız kendisine atananlar. */
  private scopeWhere(auth: AuthContext): Prisma.TaskWhereInput {
    return isAssignedScope(auth) ? { archivedAt: null, assigneeId: auth.userId } : { archivedAt: null };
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
      const base: Prisma.TaskWhereInput = {
        AND: [
          this.scopeWhere(auth),
          view,
          q.refType ? { refType: q.refType, refId: q.refId } : {},
          q.customerId ? { customerId: q.customerId } : {},
        ],
      };
      const statusWhere: Prisma.TaskWhereInput =
        q.status === 'open' ? { status: 'OPEN' } : q.status === 'done' ? { status: 'DONE' } : q.status === 'cancelled' ? { status: 'CANCELLED' } : {};
      const dueEnd = istanbulDayEnd(now);
      const dueWhere: Prisma.TaskWhereInput =
        q.due === 'overdue' ? { status: 'OPEN', dueAt: { lte: now } } : q.due === 'today' ? { status: 'OPEN', dueAt: { lt: dueEnd } } : {};
      const orderBy: Prisma.TaskOrderByWithRelationInput[] =
        q.status === 'open' ? [{ dueAt: 'asc' }, { id: 'asc' }] : q.status === 'done' ? [{ completedAt: 'desc' }, { id: 'desc' }] : [{ dueAt: 'desc' }, { id: 'desc' }];
      const [rows, open, overdue, today] = await Promise.all([
        tx.task.findMany({ where: { AND: [base, statusWhere, dueWhere] }, select: taskSelect, orderBy, take: q.limit + 1 }),
        tx.task.count({ where: { AND: [base, { status: 'OPEN' }] } }),
        tx.task.count({ where: { AND: [base, { status: 'OPEN', dueAt: { lte: now } }] } }),
        tx.task.count({ where: { AND: [base, { status: 'OPEN', dueAt: { gt: now, lt: dueEnd } }] } }),
      ]);
      const page = rows.slice(0, q.limit);
      const labels = await this.refLabels(tx, page);
      return { items: page.map((r) => this.view(r, labels, now)), hasMore: rows.length > q.limit, counts: { open, overdue, today } };
    });
  }

  get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const row = await tx.task.findFirst({ where: { AND: [{ id }, this.scopeWhere(auth)] }, select: taskSelect });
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
      await this.assertAssignee(tx, input.assigneeId);
      const customerId = input.ref ? await this.resolveRef(tx, input.ref.type, input.ref.id) : null;
      const created = await tx.task.create({
        data: {
          tenantId: auth.tenantId,
          title: input.title,
          note: input.note,
          assigneeId: input.assigneeId,
          dueAt: new Date(input.dueAt),
          refType: input.ref?.type ?? null,
          refId: input.ref?.id ?? null,
          customerId,
          createdById: auth.userId,
        },
        select: taskSelect,
      });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'task.create',
        entityType: 'task',
        entityId: created.id,
        after: { title: created.title, assigneeId: input.assigneeId, dueAt: created.dueAt.toISOString(), refType: created.refType, refId: created.refId },
        ip,
      });
      return this.view(created, await this.refLabels(tx, [created]));
    });
  }

  update(auth: AuthContext, id: string, input: UpdateInput, ip: string) {
    if (isAssignedScope(auth)) throw Errors.forbidden();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.task.findFirst({ where: { id, archivedAt: null }, select: { id: true, status: true, version: true, title: true, note: true, assigneeId: true, dueAt: true } });
      if (!before) throw Errors.notFound();
      if (before.status !== 'OPEN') throw Errors.conflict('TASK_NOT_OPEN');
      if (before.version !== input.version) throw Errors.versionConflict();
      if (input.assigneeId && input.assigneeId !== before.assigneeId) await this.assertAssignee(tx, input.assigneeId);
      const dueAt = input.dueAt ? new Date(input.dueAt) : undefined;
      const dueChanged = !!dueAt && dueAt.getTime() !== before.dueAt.getTime();
      const { count } = await tx.task.updateMany({
        where: { id, version: input.version, status: 'OPEN' },
        data: {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.note !== undefined ? { note: input.note } : {}),
          ...(input.assigneeId ? { assigneeId: input.assigneeId } : {}),
          // Son zaman değişince yeni zamanda yeniden bir kez bildirilir.
          ...(dueChanged ? { dueAt, notifiedAt: null } : {}),
          version: { increment: 1 },
        },
      });
      if (!count) throw Errors.versionConflict();
      const after = await tx.task.findUniqueOrThrow({ where: { id }, select: taskSelect });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'task.update',
        entityType: 'task',
        entityId: id,
        before: { title: before.title, assigneeId: before.assigneeId, dueAt: before.dueAt.toISOString() },
        after: { title: after.title, assigneeId: after.assignee.id, dueAt: after.dueAt.toISOString() },
        ip,
      });
      return this.view(after, await this.refLabels(tx, [after]));
    });
  }

  /** Tamamla: task.manage (kapsamsız) ya da göreve atanan kişi. Görüşmeye bağlıysa görüşme de "Geri dönüldü" olur. */
  complete(auth: AuthContext, id: string, input: CompleteInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.task.findFirst({ where: { AND: [{ id }, this.scopeWhere(auth)] }, select: { id: true, status: true, assigneeId: true, refType: true, refId: true } });
      if (!before) throw Errors.notFound();
      const manager = auth.permissions.has('task.manage') && !isAssignedScope(auth);
      if (!manager && before.assigneeId !== auth.userId) throw Errors.forbidden();
      if (before.status !== 'OPEN') throw Errors.conflict('TASK_NOT_OPEN');
      const now = new Date();
      const { count } = await tx.task.updateMany({
        where: { id, status: 'OPEN' },
        data: { status: 'DONE', completedAt: now, completedById: auth.userId, completionNote: input.note, version: { increment: 1 } },
      });
      if (!count) throw Errors.conflict('TASK_NOT_OPEN');
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'task.complete', entityType: 'task', entityId: id, after: { note: input.note }, ip });
      if (before.refType === 'CALL' && before.refId) {
        const closed = await tx.callNote.updateMany({
          where: { id: before.refId, callback: true, callbackDoneAt: null, archivedAt: null },
          data: { callbackDoneAt: now, callbackDoneById: auth.userId, callbackResult: input.note, version: { increment: 1 } },
        });
        if (closed.count)
          await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'call.done', entityType: 'call_note', entityId: before.refId, after: { result: input.note, via: 'task', taskId: id }, ip });
      }
      const after = await tx.task.findUniqueOrThrow({ where: { id }, select: taskSelect });
      return this.view(after, await this.refLabels(tx, [after]));
    });
  }

  cancel(auth: AuthContext, id: string, ip: string) {
    if (isAssignedScope(auth)) throw Errors.forbidden();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.task.findFirst({ where: { id, archivedAt: null }, select: { id: true, status: true } });
      if (!before) throw Errors.notFound();
      if (before.status !== 'OPEN') throw Errors.conflict('TASK_NOT_OPEN');
      await tx.task.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: auth.userId, version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'task.cancel', entityType: 'task', entityId: id, ip });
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
    for (const t of tenants) {
      const due = await this.prisma.tx(t.id, (tx) =>
        tx.task.findMany({
          where: { status: 'OPEN', archivedAt: null, notifiedAt: null, dueAt: { lte: now, gt: since } },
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
    const { assignee, createdBy, completedBy, refType, refId, ...rest } = r;
    return {
      ...rest,
      ref: refType && refId ? { type: refType as TaskRefType, id: refId, label: labels.get(`${refType}:${refId}`) ?? null } : null,
      assignee: { id: assignee.id, name: fullName(assignee) },
      createdByName: fullName(createdBy),
      completedByName: fullName(completedBy),
      overdue: r.status === 'OPEN' && r.dueAt.getTime() <= now.getTime(),
    };
  }
}
