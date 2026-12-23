import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  callNoteDoneSchema,
  callNoteListSchema,
  createCallNoteSchema,
  normalizePhone,
  searchKey,
  searchWords,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { isAssignedScope } from '../field/assigned-scope.js';
import { TasksService } from '../tasks/tasks.service.js';

type CreateInput = z.output<typeof createCallNoteSchema>;
type ListQuery = z.output<typeof callNoteListSchema>;

const userName = { select: { firstName: true, lastName: true } } as const;

const callNoteSelect = {
  id: true,
  direction: true,
  topic: true,
  note: true,
  callerName: true,
  callerPhone: true,
  callback: true,
  callbackDoneAt: true,
  callbackResult: true,
  createdAt: true,
  archivedAt: true,
  version: true,
  customer: { select: { id: true, name: true } },
  building: { select: { id: true, name: true } },
  contact: { select: { id: true, name: true, phone: true } },
  createdBy: userName,
  callbackDoneBy: userName,
} satisfies Prisma.CallNoteSelect;
type Row = Prisma.CallNoteGetPayload<{ select: typeof callNoteSelect }>;

const fullName = (u: { firstName: string; lastName: string } | null) => (u ? `${u.firstName} ${u.lastName}`.trim() : null);
const localPhone = (p: string | null | undefined) => p?.replace(/^\+90/, '0') ?? null;

function view(r: Row) {
  const { createdBy, callbackDoneBy, ...rest } = r;
  return { ...rest, createdByName: fullName(createdBy), callbackDoneByName: fullName(callbackDoneBy) };
}
export type CallNoteView = ReturnType<typeof view>;

/**
 * Görüşme notu (20.12.2026, ofis kullanıcı denemesi "ofis-elif"): arıza dışı telefon görüşmesinin kısa notu,
 * "geri dönülecek" olanlar ofisin yapılacakları. Yalnız firma kullanıcıları (call.read / call.manage); kişi kapsamlı
 * (ASSIGNED) kullanıcı firma geneli notları görmez. Müşteri tarafına hiçbir uçtan dönmez.
 */
@Injectable()
export class CallNotesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly tasks: TasksService,
  ) {}

  list(auth: AuthContext, q: ListQuery) {
    if (isAssignedScope(auth)) throw Errors.forbidden();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const words = searchWords(q.q);
      const openWhere = { archivedAt: null, callback: true, callbackDoneAt: null } satisfies Prisma.CallNoteWhereInput;
      const rows = await tx.callNote.findMany({
        where: {
          archivedAt: null,
          ...(q.status === 'open' ? openWhere : {}),
          ...(q.customerId ? { customerId: q.customerId } : {}),
          ...(q.contactId ? { contactId: q.contactId } : {}),
          ...(q.buildingId ? { buildingId: q.buildingId } : {}),
          ...(q.topic ? { topic: q.topic } : {}),
          ...(q.before ? { createdAt: { lt: new Date(q.before) } } : {}),
          AND: words.map((w) => ({ search: { contains: w } })),
        },
        select: callNoteSelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: q.limit + 1,
      });
      const openCount = await tx.callNote.count({ where: openWhere });
      return { items: rows.slice(0, q.limit).map(view), hasMore: rows.length > q.limit, openCount };
    });
  }

  /** Arayanı telefonundan tanı: rehberdeki kişi, carinin kendi numarası, bina yöneticisi; o numarayla son notlar. */
  lookup(auth: AuthContext, raw: string) {
    if (isAssignedScope(auth)) throw Errors.forbidden();
    const phone = normalizePhone(raw);
    if (!phone) return Promise.resolve({ phone: null, matches: [], recent: [] });
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const [contacts, customers, buildings, recent] = await Promise.all([
        tx.contact.findMany({
          where: { phone, archivedAt: null },
          select: { id: true, name: true, kind: true, customers: { where: { archivedAt: null }, select: { id: true, name: true }, take: 5 } },
          take: 5,
        }),
        tx.customer.findMany({ where: { phone, archivedAt: null }, select: { id: true, name: true }, take: 5 }),
        tx.building.findMany({
          where: { managerPhone: phone, archivedAt: null },
          select: { id: true, name: true, customer: { select: { id: true, name: true } } },
          take: 5,
        }),
        tx.callNote.findMany({
          where: { archivedAt: null, OR: [{ callerPhone: phone }, { contact: { phone } }] },
          select: callNoteSelect,
          orderBy: { createdAt: 'desc' },
          take: 3,
        }),
      ]);
      type Match = {
        kind: 'contact' | 'customer' | 'building';
        id: string;
        name: string;
        contactId: string | null;
        customerId: string | null;
        customerName: string | null;
        buildingId: string | null;
      };
      const matches: Match[] = [];
      for (const c of contacts) {
        const only = c.customers.length === 1 ? c.customers[0]! : null;
        matches.push({ kind: 'contact', id: c.id, name: c.name, contactId: c.id, customerId: only?.id ?? null, customerName: only?.name ?? null, buildingId: null });
      }
      for (const b of buildings) {
        matches.push({ kind: 'building', id: b.id, name: b.name, contactId: null, customerId: b.customer.id, customerName: b.customer.name, buildingId: b.id });
      }
      for (const c of customers) {
        matches.push({ kind: 'customer', id: c.id, name: c.name, contactId: null, customerId: c.id, customerName: c.name, buildingId: null });
      }
      return { phone, matches, recent: recent.map(view) };
    });
  }

  create(auth: AuthContext, input: CreateInput, ip: string) {
    if (isAssignedScope(auth)) throw Errors.forbidden();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const links = await this.resolveLinks(tx, input);
      const created = await tx.callNote.create({
        data: {
          tenantId: auth.tenantId,
          direction: input.direction,
          topic: input.topic,
          note: input.note,
          customerId: links.customerId,
          buildingId: links.buildingId,
          contactId: links.contactId,
          callerName: input.callerName,
          callerPhone: input.callerPhone,
          callback: input.callback,
          search: searchKey(input.note, input.callerName, localPhone(input.callerPhone), ...links.names),
          createdById: auth.userId,
        },
        select: callNoteSelect,
      });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'call.create',
        entityType: 'call_note',
        entityId: created.id,
        after: { topic: created.topic, direction: created.direction, callback: created.callback, customerId: links.customerId, contactId: links.contactId },
        ip,
      });
      return view(created);
    });
  }

  /** "Geri dönüldü": geri dönülecek not kapanır (bir kez). */
  markDone(auth: AuthContext, id: string, input: z.output<typeof callNoteDoneSchema>, ip: string) {
    if (isAssignedScope(auth)) throw Errors.forbidden();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.callNote.findUnique({ where: { id }, select: { id: true, callback: true, callbackDoneAt: true, archivedAt: true } });
      if (!before || before.archivedAt) throw Errors.notFound();
      if (!before.callback || before.callbackDoneAt) throw Errors.conflict('CALL_NOTE_NOT_OPEN');
      const updated = await tx.callNote.update({
        where: { id },
        data: { callbackDoneAt: new Date(), callbackDoneById: auth.userId, callbackResult: input.result, version: { increment: 1 } },
        select: callNoteSelect,
      });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'call.done', entityType: 'call_note', entityId: id, after: { result: input.result }, ip });
      // Ar-Ge tur 11: bu görüşmeye bağlı açık görevler de tamamlanır (tek kavram: geri dönüş).
      await this.tasks.completeForCall(tx, auth, id, input.result, ip);
      return view(updated);
    });
  }

  /** Yanlış yazılan not arşive kalkar (silinmez). */
  archive(auth: AuthContext, id: string, ip: string) {
    if (isAssignedScope(auth)) throw Errors.forbidden();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.callNote.findUnique({ where: { id }, select: { id: true, archivedAt: true } });
      if (!before || before.archivedAt) throw Errors.notFound();
      await tx.callNote.update({ where: { id }, data: { archivedAt: new Date(), version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'call.archive', entityType: 'call_note', entityId: id, ip });
      return { ok: true };
    });
  }

  /**
   * Bağlantıları doğrular ve tamamlar: bina seçildiyse cari binanın carisidir; tek bir cariye yetkili olan kişi
   * seçildiyse cari kendiliğinden o olur.
   */
  private async resolveLinks(tx: Tx, input: CreateInput) {
    const names: string[] = [];
    let customerId = input.customerId;
    let buildingId: string | null = null;
    let contactId: string | null = null;
    if (input.buildingId) {
      const b = await tx.building.findUnique({ where: { id: input.buildingId }, select: { id: true, name: true, customerId: true } });
      if (!b) throw Errors.badRequest('CALL_NOTE_LINK');
      if (customerId && customerId !== b.customerId) throw Errors.badRequest('CALL_NOTE_LINK');
      buildingId = b.id;
      customerId = b.customerId;
      names.push(b.name);
    }
    if (input.contactId) {
      const c = await tx.contact.findUnique({ where: { id: input.contactId }, select: { id: true, name: true, phone: true, customers: { select: { id: true } } } });
      if (!c) throw Errors.badRequest('CALL_NOTE_LINK');
      contactId = c.id;
      names.push(c.name, localPhone(c.phone) ?? '');
      if (!customerId && c.customers.length === 1) customerId = c.customers[0]!.id;
    }
    if (customerId) {
      const cu = await tx.customer.findUnique({ where: { id: customerId }, select: { id: true, name: true } });
      if (!cu) throw Errors.badRequest('CALL_NOTE_LINK');
      names.push(cu.name);
    }
    return { customerId: customerId ?? null, buildingId, contactId, names };
  }
}
