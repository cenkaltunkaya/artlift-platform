import { searchKey, searchWords } from '@artlift/shared';
import type { Tx } from '../db/prisma.service.js';
import type { AuthContext } from '../common/request.js';
import { Prisma } from '../generated/prisma/client.js';
import { isAssignedScope } from '../field/assigned-scope.js';
import type { ConversationService } from '../conversations/conversation.service.js';
import type { TasksService } from '../tasks/tasks.service.js';
import { matchIds, titleFirst } from './search-text.js';

/**
 * Genel aramanın 26.12.2026'da eklenen türleri (Cenk: "programda ne varsa arasın, çöp göstermesin"): görev, görüşme
 * notu, müşteri mesajı, çözüm ortağı, sipariş, parça talebi, demirbaş, harcama, avans, duyuru, firma belgesi, çek, depo,
 * denetim randevusu ve arşiv. Her tür kendi liste ucunun izniyle ve veri kapsamıyla aranır; silinmiş kayıt hiç gelmez.
 * Yanıtta tutar, maliyet ve iç not yoktur; yalnız kaydı tanıtan bilgiler.
 */
export type SearchCtx = { tx: Tx; a: AuthContext; q: string; take: number; tasks: TasksService; conversations: ConversationService };

const has = (a: AuthContext, p: string) => a.permissions.has(p);
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const name = (u: { firstName: string; lastName: string }) => `${u.firstName} ${u.lastName}`.trim();
/** Sıralamadan önce okunan satır: ad eşleşmesi öne alınabilsin diye istenenden fazlası. */
const pool = (take: number) => take * 6;
/** "0532 111 22 33" → "5321112233" (kayıtta E.164); telefon değilse null. */
const phoneTail = (q: string) => {
  const digits = q.replace(/\D/g, '');
  return digits.length >= 4 && /^[\d\s()+-]+$/.test(q) ? digits.replace(/^(90|0)/, '') : null;
};

async function tasks({ tx, a, q, take, tasks }: SearchCtx) {
  if (!has(a, 'task.read')) return [];
  const ids = await matchIds(
    tx,
    q,
    Prisma.sql`task t LEFT JOIN customer c ON c.id = t.customer_id LEFT JOIN supplier s ON s.id = t.partner_id`,
    Prisma.sql`concat_ws(' ', t.title, t.note, t.place_text, c.name, s.name)`,
  );
  const rows = await tx.task.findMany({
    where: { AND: [tasks.scopeWhere(a), { id: { in: ids } }] },
    select: { id: true, title: true, status: true, dueAt: true, placeText: true, customer: { select: { name: true } }, assignee: { select: { firstName: true, lastName: true } } },
    orderBy: [{ status: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
    take: pool(take),
  });
  // Açık görevler önce (OPEN > DONE > CANCELLED: alfabetik ters sıra).
  return titleFirst(rows, q, (r) => r.title, take).map((r) => ({ id: r.id, title: r.title, status: r.status, dueAt: r.dueAt, place: r.customer?.name ?? r.placeText, assignee: name(r.assignee) }));
}

/** Görüşme konusu da aranır: "şikâyet" yazınca konusu şikâyet olan görüşmeler gelir. */
const TOPIC_WORDS: Record<string, string> = { sikayet: 'COMPLAINT', complaint: 'COMPLAINT' };
async function calls({ tx, a, q, take }: SearchCtx) {
  if (!has(a, 'call.read') || isAssignedScope(a)) return [];
  const topicOf = (w: string) => Object.entries(TOPIC_WORDS).find(([k]) => w.startsWith(k) || (w.length >= 5 && k.startsWith(w)))?.[1];
  const rows = await tx.callNote.findMany({
    where: {
      archivedAt: null,
      AND: searchWords(q).map((w) => ({ OR: [{ search: { contains: w } }, ...(topicOf(w) ? [{ topic: topicOf(w)! }] : [])] })),
    },
    select: { id: true, topic: true, note: true, callerName: true, createdAt: true, customerId: true, customer: { select: { name: true } }, building: { select: { name: true } }, contact: { select: { name: true } } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take,
  });
  return rows.map((r) => ({ id: r.id, topic: r.topic, note: r.note.slice(0, 120), who: r.contact?.name ?? r.callerName, place: r.building?.name ?? r.customer?.name ?? null, createdAt: r.createdAt }));
}

async function conversations({ tx, a, q, take, conversations }: SearchCtx) {
  if (!has(a, 'conversation.reply')) return [];
  const ids = await matchIds(
    tx,
    q,
    Prisma.sql`conversation t JOIN customer c ON c.id = t.customer_id LEFT JOIN building b ON b.id = t.building_id JOIN app_user u ON u.id = t.created_by_id
      LEFT JOIN LATERAL (SELECT string_agg(m.body, ' ') AS body FROM conversation_message m WHERE m.conversation_id = t.id) m ON TRUE`,
    Prisma.sql`concat_ws(' ', t.number, t.subject, c.name, b.name, u.first_name, u.last_name, m.body)`,
  );
  const rows = await tx.conversation.findMany({
    where: { AND: [{ archivedAt: null, id: { in: ids } }, await conversations.staffScope(tx, a)] },
    select: { id: true, number: true, subject: true, status: true, customer: { select: { name: true } }, building: { select: { name: true } } },
    orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
    take: pool(take),
  });
  return titleFirst(rows, q, (r) => `${r.number} ${r.subject}`, take).map((r) => ({ id: r.id, number: r.number, subject: r.subject, status: r.status, place: r.building?.name ?? r.customer.name }));
}

async function partners({ tx, a, q, take }: SearchCtx) {
  if (!has(a, 'stock.read')) return [];
  const tail = phoneTail(q);
  const select = { id: true, name: true, kind: true, phone: true } as const;
  // Telefon serbest biçimde saklanır ("0532 640 10 20"): yalnız rakamlar karşılaştırılır.
  const ids = await matchIds(
    tx,
    tail ?? q,
    Prisma.sql`supplier t LEFT JOIN LATERAL (SELECT string_agg(k.name, ' ') AS names, string_agg(k.phone, ' ') AS phones FROM supplier_contact k WHERE k.supplier_id = t.id AND k.archived_at IS NULL) k ON TRUE`,
    tail ? Prisma.sql`regexp_replace(concat_ws('x', t.phone, k.phones), '[^0-9x]', '', 'g')` : Prisma.sql`concat_ws(' ', t.name, t.contact_name, k.names)`,
  );
  const rows = await tx.supplier.findMany({ where: { archivedAt: null, id: { in: ids } }, select, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: pool(take) });
  return titleFirst(rows, q, (r) => r.name, take);
}

async function purchaseOrders({ tx, a, q, take }: SearchCtx) {
  if (!has(a, 'stock.read')) return [];
  const ids = await matchIds(tx, q, Prisma.sql`purchase_order t`, Prisma.sql`concat_ws(' ', t.number, t.supplier, t.note)`);
  const rows = await tx.purchaseOrder.findMany({ where: { id: { in: ids } }, select: { id: true, number: true, supplier: true, createdAt: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take });
  return rows;
}

async function partRequests({ tx, a, q, take }: SearchCtx) {
  if (!has(a, 'quote.create')) return [];
  const ids = await matchIds(
    tx,
    q,
    Prisma.sql`fault_part_request t JOIN fault f ON f.id = t.fault_id JOIN elevator e ON e.id = f.elevator_id JOIN building b ON b.id = e.building_id
      LEFT JOIN LATERAL (SELECT string_agg(l.name, ' ') AS names FROM fault_part_request_line l WHERE l.request_id = t.id) l ON TRUE`,
    Prisma.sql`concat_ws(' ', f.number, b.name, e.name, l.names, t.note)`,
  );
  const rows = await tx.faultPartRequest.findMany({
    where: { deletedAt: null, id: { in: ids } },
    select: {
      id: true,
      status: true,
      fault: { select: { number: true, elevator: { select: { name: true, building: { select: { name: true } } } } } },
      lines: { select: { name: true }, orderBy: { position: 'asc' }, take: 3 },
    },
    orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
    take,
  });
  return rows.map((r) => ({ id: r.id, status: r.status, fault: r.fault.number, building: r.fault.elevator.building.name, elevator: r.fault.elevator.name, parts: r.lines.map((l) => l.name).join(', ') }));
}

async function assets({ tx, a, q, take }: SearchCtx) {
  if (!has(a, 'asset.read')) return [];
  const ids = await matchIds(tx, q, Prisma.sql`asset t`, Prisma.sql`concat_ws(' ', t.name, t.code, t.serial, t.plate, replace(t.plate, ' ', ''))`);
  return tx.asset.findMany({ where: { archivedAt: null, id: { in: ids } }, select: { id: true, code: true, name: true, plate: true }, orderBy: [{ code: 'asc' }, { id: 'asc' }], take });
}

/** Harcama ve avans: onaylayan hepsini, diğer personel yalnız kendisininkini görür (liste uçlarıyla aynı). */
async function expenses({ tx, a, q, take }: SearchCtx) {
  const all = has(a, 'expense.approve');
  if (!all && !has(a, 'expense.submit')) return [];
  const ids = await matchIds(tx, q, Prisma.sql`expense t`, Prisma.sql`concat_ws(' ', t.number, t.note)`);
  const rows = await tx.expense.findMany({
    where: { deletedAt: null, id: { in: ids }, ...(all ? {} : { userId: a.userId }) },
    select: { id: true, number: true, note: true, spentOn: true, userId: true },
    orderBy: [{ spentOn: 'desc' }, { id: 'desc' }],
    take,
  });
  const who = await userNames(tx, rows.map((r) => r.userId));
  return rows.map((r) => ({ id: r.id, number: r.number, note: r.note.slice(0, 120), spentOn: day(r.spentOn), user: who.get(r.userId) ?? '' }));
}

async function advances({ tx, a, q, take }: SearchCtx) {
  const all = has(a, 'advance.manage');
  if (!all && !has(a, 'advance.request')) return [];
  const ids = await matchIds(tx, q, Prisma.sql`advance t`, Prisma.sql`concat_ws(' ', t.number, t.reason)`);
  const rows = await tx.advance.findMany({
    where: { deletedAt: null, id: { in: ids }, ...(all ? {} : { userId: a.userId }) },
    select: { id: true, number: true, reason: true, userId: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take,
  });
  const who = await userNames(tx, rows.map((r) => r.userId));
  return rows.map((r) => ({ id: r.id, number: r.number, reason: r.reason.slice(0, 120), user: who.get(r.userId) ?? '' }));
}

async function userNames(tx: Tx, ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const rows = await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true } });
  return new Map(rows.map((u) => [u.id, name(u)]));
}

async function announcements({ tx, a, q, take }: SearchCtx) {
  if (!has(a, 'announcement.manage')) return [];
  const ids = await matchIds(tx, q, Prisma.sql`announcement t`, Prisma.sql`concat_ws(' ', t.title, t.body)`);
  const rows = await tx.announcement.findMany({ where: { archivedAt: null, id: { in: ids } }, select: { id: true, title: true, createdAt: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: pool(take) });
  return titleFirst(rows, q, (r) => r.title, take);
}

async function documents({ tx, a, q, take }: SearchCtx) {
  if (!has(a, 'settings.read')) return [];
  const ids = await matchIds(tx, q, Prisma.sql`company_document t`, Prisma.sql`concat_ws(' ', t.name, t.doc_no, t.note)`);
  const rows = await tx.companyDocument.findMany({ where: { deletedAt: null, id: { in: ids } }, select: { id: true, name: true, docNo: true, validUntil: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }], take });
  return rows.map((r) => ({ ...r, validUntil: day(r.validUntil) }));
}

async function cheques({ tx, a, q, take }: SearchCtx) {
  if (!has(a, 'payment.read')) return [];
  const ids = await matchIds(tx, q, Prisma.sql`cheque t`, Prisma.sql`concat_ws(' ', t.cheque_no, t.bank, t.drawer)`);
  const rows = await tx.cheque.findMany({
    where: { id: { in: ids }, payment: { deletedAt: null } },
    select: { id: true, chequeNo: true, bank: true, dueOn: true, payment: { select: { id: true, customer: { select: { name: true } } } } },
    orderBy: [{ dueOn: 'desc' }, { id: 'desc' }],
    take,
  });
  return rows.map((r) => ({ id: r.id, paymentId: r.payment.id, chequeNo: r.chequeNo, bank: r.bank, dueOn: day(r.dueOn), customer: r.payment.customer.name }));
}

async function depots({ tx, a, q, take }: SearchCtx) {
  if (!has(a, 'stock.read')) return [];
  const ids = await matchIds(tx, q, Prisma.sql`depot t`, Prisma.sql`concat_ws(' ', t.name, t.plate, replace(t.plate, ' ', ''))`);
  return tx.depot.findMany({ where: { archivedAt: null, id: { in: ids } }, select: { id: true, name: true, plate: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }], take });
}

/** Denetim randevusu: yalnız bekleyen (planlı) randevular; sonuçlanan zaten denetim kaydıdır. */
async function appointments({ tx, a, q, take }: SearchCtx) {
  if (!has(a, 'inspection.manage')) return [];
  const ids = await matchIds(
    tx,
    q,
    Prisma.sql`inspection_appointment t JOIN elevator e ON e.id = t.elevator_id JOIN building b ON b.id = e.building_id`,
    Prisma.sql`concat_ws(' ', b.name, e.name, e.code, t.body_name, t.note)`,
  );
  const rows = await tx.inspectionAppointment.findMany({
    where: { deletedAt: null, status: 'PLANNED', id: { in: ids } },
    select: { id: true, plannedOn: true, timeWindow: true, bodyName: true, elevator: { select: { name: true, building: { select: { name: true } } } } },
    orderBy: [{ plannedOn: 'asc' }, { id: 'asc' }],
    take,
  });
  return rows.map((r) => ({ id: r.id, plannedOn: day(r.plannedOn), timeWindow: r.timeWindow, bodyName: r.bodyName, building: r.elevator.building.name, elevator: r.elevator.name }));
}

/**
 * Arşivdekiler ayrı ve en altta: arşivlenmiş cari, bina, asansör, malzeme, çözüm ortağı, rehber kişisi ve ayrılan
 * personel. Kapsamı "kendi işleri" olan kişide (teknisyen) arşiv aranmaz.
 */
async function archived({ tx, a, q, take }: SearchCtx) {
  if (isAssignedScope(a) || !searchKey(q)) return [];
  const where = { archivedAt: { not: null }, AND: searchWords(q).map((w) => ({ search: { contains: w } })) };
  const page = { orderBy: [{ archivedAt: 'desc' as const }, { id: 'desc' as const }], take };
  const out: { kind: 'customers' | 'buildings' | 'elevators' | 'materials' | 'partners' | 'contacts' | 'staff'; id: string; title: string; meta: string | null }[] = [];
  if (has(a, 'customer.read')) out.push(...(await tx.customer.findMany({ where, select: { id: true, name: true, code: true }, ...page })).map((r) => ({ kind: 'customers' as const, id: r.id, title: r.name, meta: r.code })));
  if (has(a, 'building.read')) out.push(...(await tx.building.findMany({ where, select: { id: true, name: true, customer: { select: { name: true } } }, ...page })).map((r) => ({ kind: 'buildings' as const, id: r.id, title: r.name, meta: r.customer.name })));
  if (has(a, 'elevator.read')) out.push(...(await tx.elevator.findMany({ where, select: { id: true, name: true, code: true, building: { select: { name: true } } }, ...page })).map((r) => ({ kind: 'elevators' as const, id: r.id, title: `${r.building.name} – ${r.name}`, meta: r.code })));
  if (has(a, 'stock.read')) {
    out.push(...(await tx.material.findMany({ where, select: { id: true, name: true, code: true }, ...page })).map((r) => ({ kind: 'materials' as const, id: r.id, title: r.name, meta: r.code })));
    const ids = await matchIds(tx, q, Prisma.sql`supplier t WHERE t.archived_at IS NOT NULL`, Prisma.sql`t.name`);
    out.push(...(await tx.supplier.findMany({ where: { id: { in: ids } }, select: { id: true, name: true }, ...page })).map((r) => ({ kind: 'partners' as const, id: r.id, title: r.name, meta: null })));
  }
  if (has(a, 'contact.read')) out.push(...(await tx.contact.findMany({ where, select: { id: true, name: true }, ...page })).map((r) => ({ kind: 'contacts' as const, id: r.id, title: r.name, meta: null })));
  if (has(a, 'staff.read')) {
    const ids = await matchIds(tx, q, Prisma.sql`app_user t WHERE t.archived_at IS NOT NULL`, Prisma.sql`concat_ws(' ', t.first_name, t.last_name)`);
    const rows = await tx.user.findMany({ where: { id: { in: ids }, roleAssignments: { some: { role: { side: 'COMPANY' } } } }, select: { id: true, firstName: true, lastName: true }, ...page });
    out.push(...rows.map((r) => ({ kind: 'staff' as const, id: r.id, title: name(r), meta: null })));
  }
  return titleFirst(out, q, (r) => r.title, take);
}

export const RECORD_SEARCHES = { tasks, calls, conversations, partners, purchaseOrders, partRequests, assets, expenses, advances, announcements, documents, cheques, depots, appointments, archived };
