import { HttpStatus, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { registerJob, trackJob, tenantScanFailed } from '../common/job-heartbeat.js';
import { v7 as uuidv7 } from 'uuid';
import { isHolidayDate, localParts, maskPhone, type ConversationListQuery, type CreateConversationInput, type WorkHours } from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { nextDocumentNumber } from '../db/document-sequence.js';
import { AppError, Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { shortPersonName } from '../common/person-name.js';
import { AuditService } from '../audit/audit.service.js';
import { notifyUsers } from '../messaging/outbox.js';
import { staffWhere } from '../oncall/oncall.service.js';
import { usersWithPermission } from '../contracts/common.js';
import { PortalService } from '../portal/portal.service.js';
import { StaffPhotoUrls } from '../users/user-photo.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { SettingsService } from '../settings/settings.service.js';
import { inStaffReminderWindow } from '../common/reminder-window.js';

const fullName = (u: { firstName: string; lastName: string }) => `${u.firstName} ${u.lastName}`.trim();
const userName = { select: { id: true, firstName: true, lastName: true, photoFileId: true } } as const;
const preview = (s: string) => (s.length > 140 ? `${s.slice(0, 139)}…` : s);
const after = (a: Date | null, b: Date | null) => !!a && (!b || a > b);

type ConvRow = Prisma.ConversationGetPayload<{
  include: {
    customer: { select: { id: true; name: true } };
    building: { select: { id: true; name: true } };
    createdBy: { select: { id: true; firstName: true; lastName: true; phone: true } };
    assignee: typeof userName;
    technician: typeof userName;
  };
}>;
const convInclude = {
  customer: { select: { id: true, name: true } },
  building: { select: { id: true, name: true } },
  createdBy: { select: { id: true, firstName: true, lastName: true, phone: true } },
  assignee: userName,
  technician: userName,
} as const;

/**
 * Denetim 24.12.2026 (backend-saha-17): müşteri mesajının "bir iş günü cevapsız" sayılacağı an. Mesajdan 24 saat
 * sonrası; o gün firma kapalıysa (hafta sonu, tatil) aynı saatle izleyen ilk iş gününe kayar (cuma 15:00 → pazartesi 15:00).
 */
export function unansweredDueAt(messageAt: Date, cfg: WorkHours): Date {
  let due = new Date(messageAt.getTime() + 86_400_000);
  for (let i = 0; i < 14; i++) {
    const { date, weekday } = localParts(due);
    if (cfg.days[weekday]?.open && !isHolidayDate(date, cfg)) break;
    due = new Date(due.getTime() + 86_400_000);
  }
  return due;
}

/** Bina/asansör kartında bakım veya arıza teknisyeni olan etkin personel ("binasına bakan ustalar"). */
export async function buildingTechnicians(tx: Tx, buildingIds: string[]) {
  if (!buildingIds.length) return new Map<string, { id: string; firstName: string; lastName: string; photoFileId: string | null }[]>();
  const els = await tx.elevator.findMany({
    where: { buildingId: { in: buildingIds }, archivedAt: null },
    select: { buildingId: true, maintenanceTechnician: { select: { id: true, firstName: true, lastName: true, photoFileId: true, status: true, archivedAt: true } }, faultTechnician: { select: { id: true, firstName: true, lastName: true, photoFileId: true, status: true, archivedAt: true } } },
  });
  const out = new Map<string, { id: string; firstName: string; lastName: string; photoFileId: string | null }[]>();
  for (const e of els) {
    for (const u of [e.maintenanceTechnician, e.faultTechnician]) {
      if (!u || u.status !== 'ACTIVE' || u.archivedAt) continue;
      const list = out.get(e.buildingId) ?? [];
      if (!list.some((x) => x.id === u.id)) list.push({ id: u.id, firstName: u.firstName, lastName: u.lastName, photoFileId: u.photoFileId });
      out.set(e.buildingId, list);
    }
  }
  return out;
}

/**
 * 22.12.2026 (Cenk): müşteri mesajları. Müşteri tarafı kişi konu açar (alıcı: Yönetim / İdari işler / Teknik-usta),
 * personel gelen kutusundan yanıtlar. Gizlilik:
 * - Müşteri yalnız **kendi açtığı** konuşmaları görür (bina yöneticisi binasındaki sakinlerin konuşmalarını görmez;
 *   en sıkı kural, karar sorusu docs/01'de). İç notlar ve atanan personel müşteriye hiç dönmez; personel adı kısaltılır.
 * - `conversation.read` olan (yetkili, ofis) hepsini görür; yalnız `conversation.reply` olan (teknisyen) kendisine
 *   yazılanı, kendisine atananı ve bakım/arıza teknisyeni olduğu binalardaki "Teknik" konuşmaları görür. Kapsam dışı 404.
 */
@Injectable()
export class ConversationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Müşteri mesajı');
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly portal: PortalService,
    private readonly photos: StaffPhotoUrls,
    private readonly settings: SettingsService,
  ) {}

  /** Cevapsız mesaj hatırlatması saatte bir, yalnız 08:30–21:00 arasında (testte kapalı; testler elle çağırır). */
  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    registerJob('conversations', 60 * 60_000, 80_000);
    const run = () =>
      void trackJob('conversations', async () => {
        if (inStaffReminderWindow(new Date())) await this.unansweredReminders();
      }).catch((e) => this.logger.error(e));
    setTimeout(run, 80_000).unref();
    this.timer = setInterval(run, 60 * 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * Denetim 24.12.2026 (backend-saha-17): müşterinin son mesajı bir iş günü cevapsız kaldıysa (konuşma açık, personel
   * yanıtı yok) ilgili kişilere ve firma yetkililerine BİR KEZ uygulama bildirimi. Müşteri yeniden yazarsa süre baştan
   * sayılır. SMS yok. İdempotent: `unanswered_reminded_at` koşullu güncellenir. Dönen: hatırlatılan konuşma sayısı.
   */
  async unansweredReminders(now = new Date()) {
    let sent = 0;
    const tenants = await this.prisma.client.tenant.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
    for (const t of tenants) try {
      const cfg = await this.settings.workHours(t.id);
      const rows = await this.prisma.tx(t.id, (tx) =>
        tx.conversation.findMany({
          where: { status: 'OPEN', archivedAt: null, lastCustomerMessageAt: { lte: new Date(now.getTime() - 86_400_000) } },
          select: { id: true, number: true, recipient: true, technicianId: true, assigneeId: true, lastCustomerMessageAt: true, lastStaffMessageAt: true, unansweredRemindedAt: true, building: { select: { name: true } }, customer: { select: { name: true } } },
          take: 500,
        }),
      );
      for (const c of rows) {
        const asked = c.lastCustomerMessageAt!;
        if (!after(asked, c.lastStaffMessageAt) || after(c.unansweredRemindedAt, asked)) continue;
        if (unansweredDueAt(asked, cfg) > now) continue;
        sent += await this.prisma.tx(t.id, async (tx) => {
          // Koşullu yazım: aynı anda yanıt geldiyse ya da başka tarama işaretlediyse gitmez.
          const { count } = await tx.conversation.updateMany({
            where: { id: c.id, status: 'OPEN', lastCustomerMessageAt: asked, lastStaffMessageAt: c.lastStaffMessageAt, unansweredRemindedAt: c.unansweredRemindedAt },
            data: { unansweredRemindedAt: now },
          });
          if (!count) return 0;
          const owners = (await tx.user.findMany({ where: { ...staffWhere, roleAssignments: { some: { role: { systemKey: 'owner', archivedAt: null } } } }, select: { id: true } })).map((u) => u.id);
          const days = Math.max(1, Math.floor((now.getTime() - asked.getTime()) / 86_400_000));
          await notifyUsers(tx, t.id, [...(await this.staffRecipients(tx, c)), ...owners], 'conversation.unanswered', { conversationId: c.id, number: c.number, building: c.building?.name ?? c.customer.name, days });
          return 1;
        });
      }
    } catch (e) {
      tenantScanFailed('conversations', t.id, e);
    }
    return sent;
  }

  // ---------- Kapsam ----------

  private async staffScope(tx: Tx, auth: AuthContext): Promise<Prisma.ConversationWhereInput> {
    if (auth.permissions.has('conversation.read')) return {};
    const own = await tx.elevator.findMany({ where: { archivedAt: null, OR: [{ maintenanceTechnicianId: auth.userId }, { faultTechnicianId: auth.userId }] }, select: { buildingId: true } });
    return { OR: [{ technicianId: auth.userId }, { assigneeId: auth.userId }, { recipient: 'TECHNICIAN', buildingId: { in: [...new Set(own.map((e) => e.buildingId))] } }] };
  }

  private async staffConversation(tx: Tx, auth: AuthContext, id: string) {
    const c = await tx.conversation.findFirst({ where: { AND: [{ id, archivedAt: null }, await this.staffScope(tx, auth)] }, include: convInclude });
    if (!c) throw Errors.notFound();
    return c;
  }

  private async customerConversation(tx: Tx, auth: AuthContext, id: string) {
    const c = await tx.conversation.findFirst({ where: { id, createdById: auth.userId, archivedAt: null }, include: convInclude });
    if (!c) throw Errors.notFound();
    return c;
  }

  /** Bildirim alıcıları (personel): atanan varsa o; yoksa alıcı grubu (usta / yetkililer / ofis). */
  private async staffRecipients(tx: Tx, c: { recipient: string; technicianId: string | null; assigneeId: string | null }) {
    if (c.assigneeId) return [c.assigneeId];
    if (c.recipient === 'TECHNICIAN' && c.technicianId) return [c.technicianId];
    const owners = (await tx.user.findMany({ where: { ...staffWhere, roleAssignments: { some: { role: { systemKey: 'owner', archivedAt: null } } } }, select: { id: true } })).map((u) => u.id);
    if (c.recipient === 'MANAGEMENT') return owners;
    const office = await usersWithPermission(tx, 'conversation.read', { explicitOnly: true });
    return office.length ? office : owners;
  }

  // ---------- Müşteri tarafı ----------

  /** Yeni mesaj penceresi: kişinin binaları ve her binaya bakan ustalar (kısaltılmış adla). */
  options(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const scope = await this.portal.scope(tx, auth.userId);
      const buildings = await tx.building.findMany({ where: { id: { in: scope.buildingIds }, archivedAt: null }, select: { id: true, name: true, customer: { select: { id: true, name: true } } }, orderBy: { name: 'asc' } });
      const techs = await buildingTechnicians(tx, buildings.map((b) => b.id));
      return {
        buildings: buildings.map((b) => ({ id: b.id, name: b.name, customer: b.customer, technicians: (techs.get(b.id) ?? []).map((u) => ({ id: u.id, name: shortPersonName(fullName(u)), photoUrl: this.photos.for(auth, u) })) })),
      };
    });
  }

  /** Müşteri görünümü. Personelin fotoğraf adresi yalnız bu kişi için imzalıdır (23.12.2026, docs/01 "Profil fotoğrafı"). */
  private customerView(auth: AuthContext, c: ConvRow, last?: { body: string; side: string } | null) {
    return {
      id: c.id,
      number: c.number,
      subject: c.subject,
      recipient: c.recipient,
      technician: c.technician ? { name: shortPersonName(fullName(c.technician)), photoUrl: this.photos.for(auth, c.technician) } : null,
      building: c.building,
      status: c.status,
      createdAt: c.createdAt,
      lastMessageAt: c.lastMessageAt,
      unread: after(c.lastStaffMessageAt, c.customerReadAt),
      lastMessage: last ? { body: preview(last.body), side: last.side } : null,
    };
  }

  mine(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.conversation.findMany({ where: { createdById: auth.userId, archivedAt: null }, include: convInclude, orderBy: { lastMessageAt: 'desc' }, take: 100 });
      const lasts = await this.lastMessages(tx, rows.map((r) => r.id), false);
      return { items: rows.map((r) => this.customerView(auth, r, lasts.get(r.id))), unread: rows.filter((r) => after(r.lastStaffMessageAt, r.customerReadAt)).length };
    });
  }

  async customerUnread(tx: Tx, userId: string) {
    const rows = await tx.conversation.findMany({ where: { createdById: userId, archivedAt: null, lastStaffMessageAt: { not: null } }, select: { lastStaffMessageAt: true, customerReadAt: true } });
    return rows.filter((r) => after(r.lastStaffMessageAt, r.customerReadAt)).length;
  }

  private async lastMessages(tx: Tx, ids: string[], withInternal: boolean) {
    if (!ids.length) return new Map<string, { body: string; side: string; internal: boolean }>();
    const msgs = await tx.conversationMessage.findMany({ where: { conversationId: { in: ids }, ...(withInternal ? {} : { internal: false }) }, orderBy: { createdAt: 'desc' }, select: { conversationId: true, body: true, side: true, internal: true } });
    const out = new Map<string, { body: string; side: string; internal: boolean }>();
    for (const m of msgs) if (!out.has(m.conversationId)) out.set(m.conversationId, m);
    return out;
  }

  async create(auth: AuthContext, input: CreateConversationInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const scope = await this.portal.scope(tx, auth.userId);
      let buildingId = input.buildingId ?? (scope.buildingIds.length === 1 ? scope.buildingIds[0]! : null);
      let customerId: string | null = null;
      if (buildingId) {
        if (!scope.buildingIds.includes(buildingId)) throw Errors.notFound();
        const b = await tx.building.findUnique({ where: { id: buildingId }, select: { customerId: true, archivedAt: true } });
        if (!b || b.archivedAt) throw Errors.notFound();
        customerId = b.customerId;
      } else {
        if (scope.buildingIds.length > 1) throw Errors.badRequest('CONVERSATION_BUILDING_REQUIRED');
        const a = await tx.roleAssignment.findFirst({ where: { userId: auth.userId, scopeType: 'CUSTOMER', role: { side: 'CUSTOMER', archivedAt: null } }, select: { scopeId: true } });
        customerId = a?.scopeId ?? null;
        buildingId = null;
      }
      if (!customerId) throw Errors.forbidden();
      let technicianId: string | null = null;
      if (input.recipient === 'TECHNICIAN') {
        const techs = buildingId ? ((await buildingTechnicians(tx, [buildingId])).get(buildingId) ?? []) : [];
        if (!techs.some((t) => t.id === input.technicianId)) throw new AppError(HttpStatus.BAD_REQUEST, 'CONVERSATION_TECHNICIAN_INVALID');
        technicianId = input.technicianId!;
      }
      const now = new Date();
      const id = uuidv7();
      const number = await nextDocumentNumber(tx, auth.tenantId, 'CONVERSATION', 'MS', now);
      const c = await tx.conversation.create({
        data: { id, tenantId: auth.tenantId, number, subject: input.subject, recipient: input.recipient, technicianId, customerId, buildingId, createdById: auth.userId, lastMessageAt: now, lastCustomerMessageAt: now, customerReadAt: now },
        include: convInclude,
      });
      await tx.conversationMessage.create({ data: { tenantId: auth.tenantId, conversationId: id, authorId: auth.userId, side: 'CUSTOMER', body: input.body, createdAt: now } });
      await notifyUsers(tx, auth.tenantId, await this.staffRecipients(tx, c), 'conversation.new', { conversationId: id, number, building: c.building?.name ?? c.customer.name });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'conversation.create', entityType: 'conversation', entityId: id, after: { number, subject: input.subject, recipient: input.recipient, technicianId, buildingId, customerId }, ip });
      return this.customerView(auth, c, { body: input.body, side: 'CUSTOMER' });
    });
  }

  /** Konuşma ve müşteriye görünen mesajlar (iç not yok). Açınca okundu sayılır (gözüyle bakarken yazılmaz). */
  thread(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const c = await this.customerConversation(tx, auth, id);
      const msgs = await tx.conversationMessage.findMany({ where: { conversationId: id, internal: false }, orderBy: { createdAt: 'asc' }, include: { author: userName } });
      if (!auth.viewAs && after(c.lastStaffMessageAt, c.customerReadAt)) await tx.conversation.update({ where: { id }, data: { customerReadAt: new Date() } });
      return {
        ...this.customerView(auth, c),
        unread: false,
        messages: msgs.map((m) => ({
          id: m.id,
          side: m.side,
          mine: m.authorId === auth.userId,
          author: m.side === 'STAFF' ? shortPersonName(fullName(m.author)) : fullName(m.author),
          // Yalnız personel yanıtında fotoğraf adresi (müşteri tarafı başka kişinin fotoğrafı bu yoldan verilmez).
          authorPhotoUrl: m.side === 'STAFF' ? this.photos.for(auth, m.author) : null,
          body: m.body,
          createdAt: m.createdAt,
        })),
      };
    });
  }

  /** Müşterinin yanıtı; çözülmüş konuşma yeniden açılır. */
  async customerReply(auth: AuthContext, id: string, body: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const c = await this.customerConversation(tx, auth, id);
      const now = new Date();
      await tx.conversationMessage.create({ data: { tenantId: auth.tenantId, conversationId: id, authorId: auth.userId, side: 'CUSTOMER', body, createdAt: now } });
      const reopened = c.status === 'RESOLVED';
      await tx.conversation.update({ where: { id }, data: { lastMessageAt: now, lastCustomerMessageAt: now, customerReadAt: now, ...(reopened ? { status: 'OPEN', resolvedAt: null, resolvedById: null } : {}), version: { increment: 1 } } });
      await notifyUsers(tx, auth.tenantId, await this.staffRecipients(tx, c), 'conversation.reply', { conversationId: id, number: c.number, building: c.building?.name ?? c.customer.name });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'conversation.customer_reply', entityType: 'conversation', entityId: id, after: { number: c.number, reopened }, ip });
      return { id, status: 'OPEN' };
    });
  }

  // ---------- Personel tarafı ----------

  /** backend-saha-17: bu kişinin konuşmaları en son açtığı anlar. */
  private async readTimes(tx: Tx, userId: string, ids: string[]) {
    if (!ids.length) return new Map<string, Date>();
    return new Map((await tx.conversationRead.findMany({ where: { userId, conversationId: { in: ids } }, select: { conversationId: true, readAt: true } })).map((r) => [r.conversationId, r.readAt]));
  }

  private async markRead(tx: Tx, auth: AuthContext, conversationId: string, readAt: Date) {
    await tx.conversationRead.upsert({
      where: { tenantId_conversationId_userId: { tenantId: auth.tenantId, conversationId, userId: auth.userId } },
      create: { tenantId: auth.tenantId, conversationId, userId: auth.userId, readAt },
      update: { readAt },
    });
  }

  /**
   * Bu kişi için okunmamış mı: müşterinin son mesajından sonra ne kişi konuşmayı açtı ne de bir personel yanıtladı.
   * Başkasının yalnız okuması kişiyi "okudu" yapmaz; yanıtlanmış mesaj ise kimseye okunmamış görünmez. Kişi bazlı kayıt
   * başlamadan önce okunup yanıtlanmamış mesaj herkese bir kez daha okunmamış görünür (kimin okuduğu bilinmiyordu).
   */
  private unreadFor(c: { lastCustomerMessageAt: Date | null; lastStaffMessageAt: Date | null }, readAt: Date | undefined) {
    return after(c.lastCustomerMessageAt, c.lastStaffMessageAt) && after(c.lastCustomerMessageAt, readAt ?? null);
  }

  private staffView(c: ConvRow, readAt: Date | undefined, last?: { body: string; side: string; internal: boolean } | null) {
    return {
      id: c.id,
      number: c.number,
      subject: c.subject,
      recipient: c.recipient,
      technician: c.technician ? { id: c.technician.id, name: fullName(c.technician) } : null,
      customer: c.customer,
      building: c.building,
      createdBy: { id: c.createdBy.id, name: fullName(c.createdBy), phone: maskPhone(c.createdBy.phone) },
      assignee: c.assignee ? { id: c.assignee.id, name: fullName(c.assignee) } : null,
      status: c.status,
      resolvedAt: c.resolvedAt,
      createdAt: c.createdAt,
      lastMessageAt: c.lastMessageAt,
      unread: this.unreadFor(c, readAt),
      waiting: after(c.lastCustomerMessageAt, c.lastStaffMessageAt) && c.status === 'OPEN',
      lastMessage: last ? { body: preview(last.body), side: last.side, internal: last.internal } : null,
    };
  }

  private filterWhere(auth: AuthContext, f: ConversationListQuery['filter']): Prisma.ConversationWhereInput {
    switch (f) {
      case 'unassigned':
        return { status: 'OPEN', assigneeId: null };
      case 'mine':
        return { status: 'OPEN', OR: [{ assigneeId: auth.userId }, { assigneeId: null, technicianId: auth.userId }] };
      case 'open':
        return { status: 'OPEN' };
      case 'resolved':
        return { status: 'RESOLVED' };
      default:
        return {};
    }
  }

  list(auth: AuthContext, q: ConversationListQuery) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const scope = await this.staffScope(tx, auth);
      const term = q.q?.trim();
      const where: Prisma.ConversationWhereInput = {
        AND: [
          { archivedAt: null },
          scope,
          this.filterWhere(auth, q.filter),
          ...(q.customerId ? [{ customerId: q.customerId }] : []),
          ...(term
            ? [{ OR: [{ subject: { contains: term, mode: 'insensitive' as const } }, { number: { contains: term, mode: 'insensitive' as const } }, { customer: { name: { contains: term, mode: 'insensitive' as const } } }, { building: { name: { contains: term, mode: 'insensitive' as const } } }] }]
            : []),
        ],
      };
      const rows = await tx.conversation.findMany({ where, include: convInclude, orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }], take: q.limit + 1, ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}) });
      const page = rows.slice(0, q.limit);
      const lasts = await this.lastMessages(tx, page.map((r) => r.id), true);
      const reads = await this.readTimes(tx, auth.userId, page.map((r) => r.id));
      return { items: page.map((r) => this.staffView(r, reads.get(r.id), lasts.get(r.id))), nextCursor: rows.length > q.limit ? page.at(-1)!.id : null };
    });
  }

  /** Sekme sayıları ve menü rozeti (okunmamış müşteri mesajı olan açık konuşmalar). */
  summary(auth: AuthContext, customerId?: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const scope = await this.staffScope(tx, auth);
      const rows = await tx.conversation.findMany({
        where: { AND: [{ archivedAt: null }, scope, ...(customerId ? [{ customerId }] : [])] },
        select: { id: true, status: true, assigneeId: true, technicianId: true, lastCustomerMessageAt: true, lastStaffMessageAt: true, reads: { where: { userId: auth.userId }, select: { readAt: true } } },
      });
      const open = rows.filter((r) => r.status === 'OPEN');
      return {
        unassigned: open.filter((r) => !r.assigneeId).length,
        mine: open.filter((r) => r.assigneeId === auth.userId || (!r.assigneeId && r.technicianId === auth.userId)).length,
        open: open.length,
        resolved: rows.length - open.length,
        all: rows.length,
        unread: open.filter((r) => this.unreadFor(r, r.reads[0]?.readAt)).length,
      };
    });
  }

  get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const c = await this.staffConversation(tx, auth, id);
      const msgs = await tx.conversationMessage.findMany({ where: { conversationId: id }, orderBy: { createdAt: 'asc' }, include: { author: userName } });
      const role = await tx.roleAssignment.findFirst({ where: { userId: c.createdById, role: { side: 'CUSTOMER' } }, select: { role: { select: { systemKey: true, name: true } } } });
      if (!auth.viewAs) {
        const now = new Date();
        const mine = (await this.readTimes(tx, auth.userId, [id])).get(id);
        if (after(c.lastMessageAt, mine ?? null)) await this.markRead(tx, auth, id, now);
        if (after(c.lastCustomerMessageAt, c.staffReadAt)) await tx.conversation.update({ where: { id }, data: { staffReadAt: now } });
      }
      const readers = await tx.conversationRead.findMany({ where: { conversationId: id }, orderBy: { readAt: 'desc' }, include: { user: userName } });
      return {
        ...this.staffView(c, undefined),
        unread: false,
        /** Müşterinin son mesajını açmış personel (yalnız panelde; müşteriye dönmez). */
        readers: readers.filter((r) => !after(c.lastCustomerMessageAt, r.readAt)).map((r) => ({ id: r.userId, name: fullName(r.user), readAt: r.readAt })),
        createdByRole: role ? { key: role.role.systemKey, name: role.role.name } : null,
        messages: msgs.map((m) => ({ id: m.id, side: m.side, internal: m.internal, mine: m.authorId === auth.userId, author: fullName(m.author), body: m.body, createdAt: m.createdAt })),
      };
    });
  }

  /** Personel yanıtı veya iç not. Yanıt müşteriye bildirim gönderir; iç not göndermez ve müşteriye hiç görünmez. */
  async reply(auth: AuthContext, id: string, body: string, internal: boolean, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const c = await this.staffConversation(tx, auth, id);
      const now = new Date();
      await tx.conversationMessage.create({ data: { tenantId: auth.tenantId, conversationId: id, authorId: auth.userId, side: 'STAFF', internal, body, createdAt: now } });
      await tx.conversation.update({
        where: { id },
        data: { lastMessageAt: now, staffReadAt: now, ...(internal ? {} : { lastStaffMessageAt: now }), ...(!c.assigneeId && !internal ? { assigneeId: auth.userId } : {}), version: { increment: 1 } },
      });
      await this.markRead(tx, auth, id, now);
      if (!internal) await notifyUsers(tx, auth.tenantId, [c.createdById], 'portal.message_reply', { url: `/portal/messages?conversation=${id}`, conversationId: id, number: c.number });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: internal ? 'conversation.note' : 'conversation.reply', entityType: 'conversation', entityId: id, after: { number: c.number }, ip });
      return { id };
    });
  }

  async setStatus(auth: AuthContext, id: string, resolved: boolean, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const c = await this.staffConversation(tx, auth, id);
      if ((c.status === 'RESOLVED') === resolved) return { id, status: c.status };
      const status = resolved ? 'RESOLVED' : 'OPEN';
      await tx.conversation.update({ where: { id }, data: { status, resolvedAt: resolved ? new Date() : null, resolvedById: resolved ? auth.userId : null, version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: resolved ? 'conversation.resolve' : 'conversation.reopen', entityType: 'conversation', entityId: id, before: { status: c.status }, after: { status, number: c.number }, ip });
      return { id, status };
    });
  }

  /** Atanabilecek personel: konuşmaları görebilen veya yanıtlayabilen etkin personel. */
  assignees(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const ids = [...new Set([...(await usersWithPermission(tx, 'conversation.reply')), ...(await usersWithPermission(tx, 'conversation.read'))])];
      const users = await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true }, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }] });
      return users.map((u) => ({ id: u.id, name: fullName(u) }));
    });
  }

  async assign(auth: AuthContext, id: string, assigneeId: string | null, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const c = await this.staffConversation(tx, auth, id);
      if (assigneeId) {
        const ok = [...(await usersWithPermission(tx, 'conversation.reply')), ...(await usersWithPermission(tx, 'conversation.read'))].includes(assigneeId);
        if (!ok) throw new AppError(HttpStatus.BAD_REQUEST, 'CONVERSATION_ASSIGNEE_INVALID');
      }
      await tx.conversation.update({ where: { id }, data: { assigneeId, version: { increment: 1 } } });
      if (assigneeId && assigneeId !== auth.userId) await notifyUsers(tx, auth.tenantId, [assigneeId], 'conversation.assigned', { conversationId: id, number: c.number, building: c.building?.name ?? c.customer.name });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'conversation.assign', entityType: 'conversation', entityId: id, before: { assigneeId: c.assigneeId }, after: { assigneeId, number: c.number }, ip });
      return { id, assigneeId };
    });
  }
}
