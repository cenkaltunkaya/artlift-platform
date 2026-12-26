import { MANAGEMENT_ROLE_KEY, withManagedCustomers } from '../registry/managed-scope.js';
import { HttpStatus, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';
import {
  addDays,
  quoteDisplayNumber,
  QUOTE_ARCHIVE_EXPIRED_DAYS,
  createQuoteSchema,
  increaseByPercent,
  istanbulDate,
  LIST_CAP,
  maskPhone,
  redLabelStage,
  monthlyPriceOf,
  quoteDecisionSchema,
  quoteListSchema,
  QUOTE_TRACKING_TAB_STATUSES,
  QUOTE_TRACKING_TABS,
  type quoteTrackingSchema,
  type quoteScheduleFaultSchema,
  type quoteDeliverSchema,
  type quoteOrderedSchema,
  type quoteStatsSchema,
  type QuoteSource,
  searchKey,
  updateQuoteSchema,
  type QuoteType,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { elevatorWarranty } from '../registry/warranty.service.js';
import { nextDocumentNumber } from '../db/document-sequence.js';
import { AppError, Errors } from '../common/errors.js';
import { IMAGE_TYPES, matchesImageSignature, type UploadedFile } from '../common/images.js';
import { toPage } from '../common/pagination.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { StorageService } from '../storage/storage.service.js';
import { ManagerNotifyService } from '../field/manager-notify.service.js';
import { MessageService } from '../messaging/message.service.js';
import { PORTAL_AUTO_TYPES, PortalService } from '../portal/portal.service.js';
import { ContractService } from '../contracts/contract.service.js';
import { dayOrNull, dayText, notifyUsers, toDay, today, usersWithPermission } from '../contracts/common.js';
import { Prisma } from '../generated/prisma/client.js';
import { alreadyDeleted, deleteStamp, deletedInfo, notDeletable, notDeleted, RESTORE_STAMP } from '../common/deletion.js';
import { listSelect, listView, officeView, portalView, quoteSelect, totalsOf, trackingElevatorIds, trackingSelect, trackingView, type QuoteRow } from './quote-views.js';
import { redElevators, redLabelSummary } from '../inspections/red-label.js';
import { applyApprovedExtraQuote } from '../work-orders/extra-quote.js';
import { onQuoteEvent } from '../faults/part-request-sync.js';
import { notifyTasksOfCancelledRef } from '../tasks/tasks.service.js';
import { formatMoney } from './quote.pdf.js';
import { FaultService } from '../faults/fault.service.js';
import { AccountService } from '../account/account.service.js';
import { postMovement, type LedgerLine } from '../stock/ledger.js';
import { registerJob, trackJob, tenantScanFailed } from '../common/job-heartbeat.js';

/** Garanti uyarısı verilen teklif türleri (bakım ve montaj teklifi ücretlidir; uyarı gerekmez). */
const WARRANTY_WARN_QUOTE_TYPES: string[] = ['REPAIR', 'PARTS', 'REVISION'];

/** Kırmızı etiket takibinde en çok satır (en acil olanlar önce gelir). */
const RED_LABEL_LIMIT = 500;

type CreateInput = z.output<typeof createQuoteSchema>;
type UpdateInput = z.output<typeof updateQuoteSchema>;
type LineInput = CreateInput['lines'][number];
type En81Input = CreateInput['en81Items'][number];

/** Var olan kalem kimliği → yeni sıra; aynı istekte silinmişse 'REMOVED'; bilinmiyorsa null. */
type LineRef = (lineId: string) => number | 'REMOVED' | null;
const NO_LINE_REF: LineRef = () => null;
function lineRefOf(before: { id: string; position: number }[], input: { id?: string }[] | undefined): LineRef {
  const current = new Map(before.map((l) => [l.id, l.position]));
  if (!input) return (id) => current.get(id) ?? null;
  const next = new Map<string, number>();
  input.forEach((l, i) => {
    if (l.id && current.has(l.id)) next.set(l.id, i + 1);
  });
  return (id) => next.get(id) ?? (current.has(id) ? 'REMOVED' : null);
}
type TaskInput = CreateInput['customerTasks'][number];
/** EN 81-20 maddeleri ve müşteriye ait işler yalnızca bu tiplerde (Aşama 8). */
const WORK_ITEM_TYPES: QuoteType[] = ['REVISION', 'INSTALLATION'];
type ListQuery = z.output<typeof quoteListSchema>;

/**
 * Teklifin kaynağı (Aşama 13 dönüşüm raporu): arıza, denetim kusuru, sözleşme yenileme; hiçbiri değilse elle.
 * Öncelik: arıza > kusur > yenileme.
 */
export function quoteSourceWhere(source: QuoteSource): Prisma.QuoteWhereInput {
  switch (source) {
    case 'fault':
      return { faultId: { not: null } };
    case 'defect':
      return { faultId: null, inspectionDefects: { some: {} } };
    case 'renewal':
      return { faultId: null, inspectionDefects: { none: {} }, renewalPeriodStart: { not: null } };
    case 'manual':
      return { faultId: null, inspectionDefects: { none: {} }, renewalPeriodStart: null };
  }
}
type DecisionInput = z.output<typeof quoteDecisionSchema>;

export const QUOTE_SEQUENCE = 'QUOTE';
export const QUOTE_PREFIX = 'TKL';
/** Portalda görünen durumlar (taslak, iptal ve eski revizyon görünmez). */
const PORTAL_STATUSES = ['SENT', 'APPROVED', 'REJECTED', 'EXPIRED', 'CONVERTED'] as const;
const DECISION_FILE_MAX = 10 * 1024 * 1024;

export const canViewCost = (auth: AuthContext) => auth.permissions.has('quote.view_cost');

/**
 * Onaylanmış ama işe dönüşmemiş teklif (Ar-Ge 19.12.2026). İş emrine bağlı ek teklifler hariç (onayda iş emrine
 * kendiliğinden eklenir). Tamirat/parça teklifi bağlı bir arıza kaydı varsa işe verilmiş sayılır.
 */
export const NOT_STARTED_WHERE: Prisma.QuoteWhereInput = {
  status: 'APPROVED',
  workOrderId: null,
  OR: [{ type: { in: ['MAINTENANCE', 'REVISION', 'INSTALLATION'] } }, { type: { in: ['REPAIR', 'PARTS'] }, faultId: null }],
};
/** Teklif gönderilince SMS gidecek numara: carinin SMS ayarı açık ve müşteri (aday değil) ise bina yöneticisi, yoksa cari telefonu. */
export const sendSmsPhone = (q: { customer: { smsEnabled: boolean; status: string; phone: string | null }; building: { managerPhone: string | null } | null }) =>
  q.customer.smsEnabled && q.customer.status === 'ACTIVE' ? (q.building?.managerPhone ?? q.customer.phone ?? null) : null;
const dec = (v: string | null | undefined) => (v === null || v === undefined ? null : new Prisma.Decimal(v));

interface CreateOptions {
  faultId?: string | null;
  /** Aşama 8: iş emrine bağlı ek teklif */
  workOrderId?: string | null;
  contractId?: string | null;
  renewalPeriodStart?: string | null;
  /** Programın kendisi açtı: işlem geçmişinde kişi yazılmaz. */
  system?: boolean;
}

/** Onay kancası: teklif "Onaylandı" olduğunda aynı işlemde çalışır (ör. iş emri kendiliğinden açılır; döngüsel bağımlılık olmasın diye kayıtla). */
export type QuoteApprovalHook = (tx: Tx, ctx: { tenantId: string; userId: string; ip?: string; source: 'OFFICE' | 'PORTAL' }, quoteId: string) => Promise<unknown>;

/** "İşi teknisyene ver" kilidinin ömrü: sunucu arada kapanırsa teklif bu süre sonunda yeniden denenebilir. */
const SCHEDULE_LOCK_MS = 2 * 60_000;

/**
 * 19.12.2026 Cenk: iptal ve reddedilenler ile geçerliliği 30 günden uzun süre önce dolmuş teklifler "Arşiv"de toplanır;
 * liste varsayılanında gizlidir. Süresi yeni dolanlar görünür kalır (geç gelen onay işlenebilir).
 */
const archivedQuotes = (day: string): Prisma.QuoteWhereInput[] => [
  { status: { in: ['CANCELLED', 'REJECTED'] } },
  { status: 'EXPIRED', validUntil: { lt: toDay(addDays(day, -QUOTE_ARCHIVE_EXPIRED_DAYS)) } },
];

@Injectable()
export class QuoteService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Teklif');
  private timer: NodeJS.Timeout | null = null;
  private readonly approvalHooks: QuoteApprovalHook[] = [];

  /** 24.12.2026: onaylanan revizyon/montaj teklifinden kendiliğinden şantiye (WorkOrderService kaydeder). */
  onApproved(hook: QuoteApprovalHook) {
    this.approvalHooks.push(hook);
  }

  private async approved(tx: Tx, ctx: Parameters<QuoteApprovalHook>[1], quoteId: string) {
    for (const h of this.approvalHooks) await h(tx, ctx, quoteId);
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly storage: StorageService,
    private readonly notify: ManagerNotifyService,
    private readonly messages: MessageService,
    private readonly portal: PortalService,
    private readonly contracts: ContractService,
    private readonly faults: FaultService,
    private readonly account: AccountService,
  ) {}

  /** Süre dolumu ve cevapsız teklif hatırlatması: saatte bir taranır (tekrar çalıştırmak güvenli; testte kapalı). */
  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    registerJob('quotes', 60 * 60_000, 20_000);
    const run = () => void trackJob('quotes', () => this.dailyScan()).catch((e) => this.logger.error(e));
    setTimeout(run, 20_000).unref();
    this.timer = setInterval(run, 60 * 60_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // ---------- Okuma ----------

  private async load(tx: Tx, id: string): Promise<QuoteRow> {
    const q = await tx.quote.findUnique({ where: { id }, select: quoteSelect });
    if (!q) throw Errors.notFound();
    return q;
  }

  list(auth: AuthContext, q: ListQuery) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const day = today();
      const where: Prisma.QuoteWhereInput = { deletedAt: null };
      if (q.status) where.status = q.status;
      else if (!q.superseded) where.status = { not: 'SUPERSEDED' };
      const archived = archivedQuotes(day);
      if (q.view === 'archive') where.OR = archived;
      else if (q.hideArchived && !q.status) where.NOT = archived;
      if (q.type) where.type = q.type;
      if (q.customerId) where.customerId = q.customerId;
      if (q.buildingId) where.buildingId = q.buildingId;
      if (q.elevatorId) where.elevatorIds = { has: q.elevatorId };
      if (q.view === 'awaiting') where.status = 'SENT';
      if (q.view === 'open') Object.assign(where, { status: { in: ['DRAFT', 'SENT', 'EXPIRED'] }, NOT: archived });
      if (q.view === 'approved') where.status = { in: ['APPROVED', 'CONVERTED'] };
      if (q.view === 'expiring') Object.assign(where, { status: 'SENT', validUntil: { gte: toDay(day), lte: toDay(addDays(day, q.days)) } });
      // İş emri bekleyen: onaylı revizyon/montaj teklifi (iş emrine bağlı ek teklifler hariç; onlar onayda kendiliğinden eklenir).
      if (q.view === 'work_order_pending') Object.assign(where, { status: 'APPROVED', type: { in: ['REVISION', 'INSTALLATION'] }, workOrderId: null });
      if (q.view === 'approved_work') Object.assign(where, { status: 'APPROVED', type: { in: ['REPAIR', 'PARTS'] } });
      // Aktif şantiyeler "Tamirat / Parça" sekmesi (24.12.2026): arızaya bağlı olmayan, işe dönüşmemiş onaylı tamirat/parça.
      if (q.view === 'unplanned_work') Object.assign(where, { status: 'APPROVED', type: q.type && ['REPAIR', 'PARTS'].includes(q.type) ? q.type : { in: ['REPAIR', 'PARTS'] }, faultId: null, workOrderId: null });
      if (q.view === 'not_started') Object.assign(where, NOT_STARTED_WHERE);
      if (q.q) {
        const words = searchKey(q.q).split(' ').filter(Boolean);
        where.AND = words.map((w) => ({
          OR: [
            { number: { contains: w, mode: 'insensitive' } },
            { title: { contains: w, mode: 'insensitive' } },
            { customer: { search: { contains: w } } },
            { building: { search: { contains: w } } },
          ],
        }));
      }
      const orderBy: Prisma.QuoteOrderByWithRelationInput[] =
        q.view === 'awaiting' ? [{ sentAt: 'asc' }, { id: 'asc' }] : q.view === 'open' ? [{ validUntil: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }, { id: 'desc' }] : q.view === 'expiring' ? [{ validUntil: 'asc' }, { id: 'asc' }] : [{ createdAt: 'desc' }, { id: 'desc' }];
      const rows = await tx.quote.findMany({ where, select: listSelect, orderBy, take: q.limit + 1, ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}) });
      const page = toPage(rows, q.limit);
      const withCost = canViewCost(auth);
      return { ...page, items: page.items.map((r) => listView(r, withCost, day)) };
    });
  }

  /**
   * Teklif takip (24.12.2026, docs/01 "Teklif takip"): bütün türler tek tabloda, durum sekmesiyle. Arama yazılınca
   * sekme yok sayılır (onaylananlar dahil, eski revizyonlar hariç). Satırlar maliyetsiz ayrı görünümdür.
   */
  tracking(auth: AuthContext, q: z.output<typeof quoteTrackingSchema>) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const day = today();
      const base: Prisma.QuoteWhereInput = { deletedAt: null, ...(q.type ? { type: q.type } : {}) };
      const where: Prisma.QuoteWhereInput = { ...base };
      if (q.q) {
        where.status = { not: 'SUPERSEDED' };
        const words = searchKey(q.q).split(' ').filter(Boolean);
        where.AND = words.map((w) => ({
          OR: [
            { number: { contains: w, mode: 'insensitive' } },
            { title: { contains: w, mode: 'insensitive' } },
            { customer: { search: { contains: w } } },
            { building: { search: { contains: w } } },
          ],
        }));
      } else where.status = { in: QUOTE_TRACKING_TAB_STATUSES[q.tab] };
      const dir = q.sort.endsWith('_asc') ? 'asc' : 'desc';
      const orderBy: Prisma.QuoteOrderByWithRelationInput[] = q.sort.startsWith('total') ? [{ grandTotal: dir }, { id: dir }] : [{ createdAt: dir }, { id: dir }];
      const rows = await tx.quote.findMany({ where, select: trackingSelect, orderBy, take: q.limit + 1, ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}) });
      const page = toPage(rows, q.limit);
      const ids = [...new Set(page.items.flatMap(trackingElevatorIds))];
      const elevators = ids.length ? await tx.elevator.findMany({ where: { id: { in: ids } }, select: { id: true, stopCount: true, capacityKg: true } }) : [];
      const byId = new Map(elevators.map((e) => [e.id, e]));
      const red = await redElevators(tx, page.items.filter((r) => r.type === 'REVISION').flatMap(trackingElevatorIds));
      const grouped = await tx.quote.groupBy({ by: ['status'], where: { ...base, status: { in: QUOTE_TRACKING_TABS.flatMap((t) => QUOTE_TRACKING_TAB_STATUSES[t]) } }, _count: { _all: true } });
      const n = new Map(grouped.map((g) => [g.status as string, g._count._all]));
      const counts = Object.fromEntries(QUOTE_TRACKING_TABS.map((t) => [t, QUOTE_TRACKING_TAB_STATUSES[t].reduce((a, st) => a + (n.get(st) ?? 0), 0)])) as Record<(typeof QUOTE_TRACKING_TABS)[number], number>;
      return { items: page.items.map((r) => trackingView(r, byId, day, r.type === 'REVISION' ? redLabelSummary(trackingElevatorIds(r), red, day) : null)), nextCursor: page.nextCursor, counts };
    });
  }

  /**
   * Kırmızı etiket takibi (26.12.2026, docs/01 "Kırmızı etiket 60 gün takibi"): kırmızı etiketli asansörler, son tarihi
   * en yakın olan üstte; her birinin revizyon teklifi ve iş emri. Açık kayıt her zaman, sonuçlanmış kayıt yalnız
   * etiketten sonra açıldıysa sayılır. Tutar/maliyet yoktur; iş emri yalnız görme izni olana gider.
   */
  redLabels(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const day = today();
      const rows = await tx.elevator.findMany({
        where: { labelColor: 'RED', archivedAt: null, lifecycle: 'ACTIVE', building: { archivedAt: null, customer: { status: 'ACTIVE' } } },
        select: { id: true, code: true, name: true, labelDate: true, labelFixDeadline: true, building: { select: { id: true, name: true, customer: { select: { id: true, name: true } } } } },
        orderBy: [{ labelFixDeadline: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
        take: RED_LABEL_LIMIT,
      });
      const ids = rows.map((r) => r.id);
      const red = new Map(rows.map((r) => [r.id, r]));
      const quotes = ids.length
        ? await tx.quote.findMany({
            where: { type: 'REVISION', deletedAt: null, status: { not: 'SUPERSEDED' }, OR: [{ elevatorIds: { hasSome: ids } }, { lines: { some: { elevatorId: { in: ids } } } }] },
            select: { id: true, number: true, revision: true, status: true, createdAt: true, elevatorIds: true, lines: { select: { elevatorId: true } } },
            orderBy: { createdAt: 'desc' },
          })
        : [];
      const seesWork = auth.permissions.has('workorder.read') || auth.permissions.has('workorder.manage');
      const works =
        ids.length && seesWork
          ? await tx.workOrder.findMany({
              where: { type: 'REVISION', deletedAt: null, status: { not: 'CANCELLED' }, elevatorIds: { hasSome: ids } },
              select: { id: true, number: true, status: true, plannedStart: true, plannedEnd: true, createdAt: true, elevatorIds: true },
              orderBy: { createdAt: 'desc' },
            })
          : [];
      const items = rows.map((e) => {
        const since = dayOrNull(e.labelDate);
        const fresh = (r: { createdAt: Date }) => since === null || istanbulDate(r.createdAt) >= since;
        const own = quotes.filter((q) => trackingElevatorIds(q).includes(e.id) && (['DRAFT', 'SENT', 'EXPIRED', 'APPROVED'].includes(q.status) || fresh(q)));
        // Yeni bir teklif açıkken eskisinin reddi/iptali gösterilmez.
        const quote = own.find((q) => q.status !== 'REJECTED' && q.status !== 'CANCELLED') ?? own[0] ?? null;
        const work = works.find((w) => w.elevatorIds.includes(e.id) && (!['COMPLETED', 'DELIVERED'].includes(w.status) || fresh(w))) ?? null;
        return {
          elevator: { id: e.id, code: e.code, name: e.name },
          building: { id: e.building.id, name: e.building.name },
          customer: e.building.customer,
          labelDate: since,
          redLabel: redLabelSummary([e.id], red, day)!,
          stage: redLabelStage(quote?.status ?? null, work?.status ?? null),
          quote: quote ? { id: quote.id, displayNumber: quoteDisplayNumber(quote.number, quote.revision), status: quote.status } : null,
          workOrder: work ? { id: work.id, number: work.number, status: work.status, plannedStart: dayOrNull(work.plannedStart), plannedEnd: dayOrNull(work.plannedEnd) } : null,
        };
      });
      return { items };
    });
  }

  /**
   * "Elle gönderildi olarak işaretle" (Teklif takip): teklif müşteriye başka yoldan verildi. Gönderimle aynı kurallar
   * ve aynı durum değişikliği; müşteriye SMS / e-posta / portal bildirimi GİTMEZ. İşlem geçmişine `quote.mark_sent`.
   */
  markSent(auth: AuthContext, id: string, validityDays: number | undefined, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      await this.sendInTx(tx, auth, id, validityDays, ip, { notify: false });
      return this.detail(tx, auth, await this.load(tx, id));
    });
  }

  /**
   * Rapor özeti: duruma ve tipe göre sayılar, kabul oranı (eski revizyonlar hariç). Aşama 13: isteğe bağlı dönem
   * (gönderim günü, Türkiye), tip, hazırlayan ve kaynak süzgeci; verilmezse tüm zamanlar (eski davranış).
   */
  stats(auth: AuthContext, q: z.output<typeof quoteStatsSchema> = {}) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const where: Prisma.QuoteWhereInput = {
        status: { not: 'SUPERSEDED' },
        deletedAt: null,
        ...(q.type ? { type: q.type } : {}),
        ...(q.createdById ? { createdById: q.createdById } : {}),
        ...(q.source ? quoteSourceWhere(q.source) : {}),
        ...(q.from || q.to
          ? { sentAt: { ...(q.from ? { gte: new Date(`${q.from}T00:00:00+03:00`) } : {}), ...(q.to ? { lt: new Date(new Date(`${q.to}T00:00:00+03:00`).getTime() + 86_400_000) } : {}) } }
          : {}),
      };
      const [g, archived] = await Promise.all([
        tx.quote.groupBy({ by: ['status', 'type'], where, _count: { _all: true } }),
        tx.quote.count({ where: { AND: [where, { OR: archivedQuotes(today()) }] } }),
      ]);
      const byStatus: Record<string, number> = {};
      const byType: Record<string, number> = {};
      for (const r of g) {
        byStatus[r.status] = (byStatus[r.status] ?? 0) + r._count._all;
        byType[r.type] = (byType[r.type] ?? 0) + r._count._all;
      }
      const approved = (byStatus.APPROVED ?? 0) + (byStatus.CONVERTED ?? 0);
      const decided = approved + (byStatus.REJECTED ?? 0);
      return { byStatus, byType, approved, decided, archived, acceptanceRate: decided ? Math.round((approved / decided) * 1000) / 10 : null };
    });
  }

  /**
   * Ar-Ge 19.12.2026: işe dönüşmemiş onaylı teklifler (ana sayfa ve Onaylar). Bakım: sözleşme açılmamış; revizyon/montaj:
   * iş emri açılmamış; tamirat/parça: arıza kaydı açılmamış (iş kimseye verilmemiş). En eski onay önce.
   */
  notStarted(auth: AuthContext, limit = 5) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const day = today();
      const [count, rows] = await Promise.all([
        tx.quote.count({ where: NOT_STARTED_WHERE }),
        tx.quote.findMany({ where: NOT_STARTED_WHERE, select: listSelect, orderBy: [{ decidedAt: 'asc' }, { id: 'asc' }], take: limit }),
      ]);
      const withCost = canViewCost(auth);
      return { count, items: rows.map((r) => listView(r, withCost, day)) };
    });
  }

  get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => this.detail(tx, auth, await this.load(tx, id)));
  }

  /** Aynı işlem içinde ofis ayrıntısı (acil parça talebi ekranı). */
  async getInTx(tx: Tx, auth: AuthContext, id: string) {
    return this.detail(tx, auth, await this.load(tx, id));
  }

  private async detail(tx: Tx, auth: AuthContext, q: QuoteRow) {
    const revisions = await tx.quote.findMany({ where: { number: q.number }, select: { id: true, revision: true, status: true, createdAt: true }, orderBy: { revision: 'asc' } });
    const rows = q.elevatorIds.length
      ? await tx.elevator.findMany({ where: { id: { in: q.elevatorIds } }, select: { id: true, code: true, name: true, warrantyStatus: true, warrantyUntil: true, building: { select: { id: true, name: true } } } })
      : [];
    // Ar-Ge tur 11: garantideki asansör (tamir/parça/revizyon teklifinde "Garanti kapsamında — ücret yazma" uyarısı; engellemez).
    const elevators = rows.map(({ warrantyStatus, warrantyUntil, ...e }) => ({ ...e, warranty: elevatorWarranty({ warrantyStatus, warrantyUntil }) }));
    const warrantyWarning = WARRANTY_WARN_QUOTE_TYPES.includes(q.type) && elevators.some((e) => e.warranty.active);
    const lineIds = q.type === 'REVISION' ? (await tx.quoteLine.findMany({ where: { quoteId: q.id, elevatorId: { not: null } }, select: { elevatorId: true } })).map((l) => l.elevatorId!) : [];
    const redIds = q.type === 'REVISION' ? [...q.elevatorIds, ...lineIds] : [];
    const redLabel = redLabelSummary(redIds, await redElevators(tx, redIds), today());
    return { ...officeView(q, canViewCost(auth), today()), elevators, redLabel, warrantyWarning, revisions, ...(await deletedInfo(tx, q)) };
  }

  /** PDF ve portal için maliyetsiz görünüm (kapsam denetimi çağırandadır). */
  async customerView(tenantId: string, id: string) {
    return this.prisma.tx(tenantId, async (tx) => {
      const q = await this.load(tx, id);
      const elevators = q.elevatorIds.length
        ? await tx.elevator.findMany({ where: { id: { in: q.elevatorIds } }, select: { id: true, code: true, name: true, identityNo: true, building: { select: { name: true } } } })
        : [];
      return { quote: portalView(q, today()), customer: q.customer, building: q.building, elevators, createdAt: q.createdAt };
    });
  }

  // ---------- Taslak ----------

  /** Cari/bina/asansör tutarlılığı: bina ve asansörler carinin olmalı (bina seçildiyse o binanın). */
  private async assertParties(tx: Tx, customerId: string, buildingId: string | null | undefined, elevatorIds: string[]) {
    const c = await tx.customer.findUnique({ where: { id: customerId }, select: { id: true, archivedAt: true, addVat: true, status: true, defaultWithholdingTenths: true } });
    if (!c || c.archivedAt) throw Errors.badRequest('CUSTOMER_NOT_FOUND');
    if (buildingId) {
      const b = await tx.building.findUnique({ where: { id: buildingId }, select: { customerId: true, archivedAt: true } });
      if (!b || b.archivedAt || b.customerId !== customerId) throw Errors.badRequest('BUILDING_NOT_FOUND');
    }
    const ids = [...new Set(elevatorIds)];
    if (ids.length) {
      const n = await tx.elevator.count({ where: { id: { in: ids }, archivedAt: null, building: { customerId, ...(buildingId ? { id: buildingId } : {}) } } });
      if (n !== ids.length) throw Errors.badRequest('ELEVATOR_NOT_FOUND');
    }
    return c;
  }

  /**
   * Kalemleri kayda hazırlar. Malzeme kalemi kartın o anki ad/birim/satış fiyatı/KDV'si ve alış fiyatı (maliyet)
   * ile doldurulur; gönderilen değer önceliklidir. Maliyet yetkisi olmayanın gönderdiği maliyet yok sayılır,
   * düzenlenen kalemin kayıtlı maliyeti korunur.
   */
  private async resolveLines(tx: Tx, auth: AuthContext, input: LineInput[], existing: Map<string, { materialId: string | null; unitCost: Prisma.Decimal | null; laborCost: Prisma.Decimal | null }>) {
    const settings = await this.settings.quoteSettings(auth.tenantId);
    const materialIds = [...new Set(input.map((l) => l.materialId).filter((v): v is string => Boolean(v)))];
    const materials = new Map(
      (await tx.material.findMany({ where: { id: { in: materialIds }, archivedAt: null }, select: { id: true, name: true, unit: true, salePrice: true, vatRate: true, purchasePrice: true } })).map((m) => [m.id, m]),
    );
    if (materials.size !== materialIds.length) throw Errors.badRequest('MATERIAL_NOT_FOUND');
    const elevatorIds = [...new Set(input.map((l) => l.elevatorId).filter((v): v is string => Boolean(v)))];
    const elevators = new Map((await tx.elevator.findMany({ where: { id: { in: elevatorIds } }, select: { id: true, code: true, name: true } })).map((e) => [e.id, e]));
    const withCost = canViewCost(auth);
    return input.map((l, i) => {
      const m = l.materialId ? materials.get(l.materialId)! : null;
      const e = l.elevatorId ? elevators.get(l.elevatorId) : null;
      const prev = l.id ? existing.get(l.id) : undefined;
      const unitCost =
        withCost && l.unitCost !== undefined ? dec(l.unitCost) : prev && prev.materialId === (l.materialId ?? null) ? prev.unitCost : (m?.purchasePrice ?? null);
      const laborCost = withCost && l.laborCost !== undefined ? dec(l.laborCost) : (prev?.laborCost ?? null);
      return {
        id: uuidv7(),
        tenantId: auth.tenantId,
        position: i + 1,
        materialId: m?.id ?? null,
        elevatorId: l.elevatorId ?? null,
        name: l.name || m?.name || (e ? `${e.name} (${e.code})` : ''),
        description: l.description ?? null,
        quantity: new Prisma.Decimal(l.quantity),
        unit: l.unit ?? m?.unit ?? (e ? 'MONTH' : 'PIECE'),
        unitPrice: l.unitPrice !== undefined ? new Prisma.Decimal(l.unitPrice) : (m?.salePrice ?? new Prisma.Decimal(0)),
        discountType: l.discountType && l.discountValue ? l.discountType : null,
        discountValue: l.discountType && l.discountValue ? new Prisma.Decimal(l.discountValue) : null,
        vatRate: l.vatRate !== undefined ? new Prisma.Decimal(l.vatRate) : (m?.vatRate ?? new Prisma.Decimal(settings.defaultVatRate)),
        unitCost,
        laborCost,
      };
    });
  }

  /** Toplamların anlık görüntüsünü günceller (liste/rapor için). */
  private async refreshTotals(tx: Tx, id: string) {
    const q = await this.load(tx, id);
    const t = totalsOf(q);
    await tx.quote.update({
      where: { id },
      data: { netTotal: dec(t.net)!, vatTotal: dec(t.vat)!, withholdingTotal: dec(t.withholding)!, grandTotal: dec(t.grandTotal)!, costTotal: dec(t.cost) },
    });
    return { ...q, netTotal: dec(t.net)!, grandTotal: dec(t.grandTotal)! };
  }

  private lineElevators(type: QuoteType, lines: LineInput[]) {
    return type === 'MAINTENANCE' || lines.some((l) => l.elevatorId) ? lines.map((l) => l.elevatorId).filter((v): v is string => Boolean(v)) : [];
  }

  /** Taslak teklif (aynı işlem içinde; arızadan ve yenilemeden de çağrılır). */
  async createInTx(tx: Tx, auth: AuthContext, input: CreateInput, ip: string, opts: CreateOptions = {}) {
    const elevatorIds = [...new Set([...input.elevatorIds, ...this.lineElevators(input.type, input.lines)])];
    const customer = await this.assertParties(tx, input.customerId, input.buildingId, elevatorIds);
    const settings = await this.settings.quoteSettings(auth.tenantId);
    const number = await nextDocumentNumber(tx, auth.tenantId, QUOTE_SEQUENCE, QUOTE_PREFIX);
    const q = await tx.quote.create({
      data: {
        tenantId: auth.tenantId,
        number,
        type: input.type,
        customerId: input.customerId,
        buildingId: input.buildingId ?? null,
        elevatorIds,
        faultId: opts.faultId ?? null,
        contractId: opts.contractId ?? null,
        renewalPeriodStart: opts.renewalPeriodStart ? toDay(opts.renewalPeriodStart) : null,
        workOrderId: opts.workOrderId ?? null,
        title: input.title,
        note: input.note,
        terms: input.terms ?? settings.terms[input.type],
        addVat: customer.addVat,
        // Verilmezse carinin varsayılan tevkifatı (arızadan, yenilemeden, denetimden, iş emrinden açılan teklifler dahil).
        withholdingTenths: input.withholdingTenths ?? customer.defaultWithholdingTenths,
        discountType: input.discountType && input.discountValue ? input.discountType : null,
        discountValue: input.discountType && input.discountValue ? dec(input.discountValue) : null,
        validityDays: input.validityDays ?? settings.validityDays,
        createdById: auth.userId,
      },
    });
    const lines = await this.resolveLines(tx, auth, input.lines, new Map());
    if (lines.length) await tx.quoteLine.createMany({ data: lines.map((l) => ({ ...l, quoteId: q.id })) });
    await this.writeWorkItems(tx, auth, q.id, input.type, elevatorIds, lines.length, input.en81Items, input.customerTasks);
    const after = await this.refreshTotals(tx, q.id);
    await this.audit.log(tx, {
      tenantId: auth.tenantId,
      userId: opts.system ? null : auth.userId,
      action: 'quote.create',
      entityType: 'quote',
      entityId: q.id,
      after: { number, type: input.type, customerId: input.customerId, buildingId: input.buildingId, faultId: opts.faultId, contractId: opts.contractId, lines: lines.length, netTotal: after.netTotal.toFixed(2) },
      ip,
    });
    return q;
  }

  /**
   * EN 81-20 maddeleri ve müşteriye ait işler (Aşama 8): verilen listeyle değiştirilir (yalnızca taslak; tetikleyici de
   * denetler). Firma listesindeki madde/şablon kimliğiyle gelenler ayardan doldurulur; renk teklifte değiştirilebilir.
   * `undefined` liste dokunulmaz. Teklif tipi bunları desteklemiyorsa ve liste doluysa hata.
   */
  private async writeWorkItems(
    tx: Tx,
    auth: AuthContext,
    quoteId: string,
    type: QuoteType,
    elevatorIds: string[],
    lineCount: number,
    en81: En81Input[] | undefined,
    tasks: TaskInput[] | undefined,
    lineRef: LineRef = NO_LINE_REF,
  ) {
    if ((en81?.length || tasks?.length) && !WORK_ITEM_TYPES.includes(type)) throw Errors.badRequest('QUOTE_TYPE_NO_WORK_ITEMS');
    if (en81 === undefined && tasks === undefined) return;
    const cfg = await this.settings.workOrderSettings(auth.tenantId);
    if (en81 !== undefined) {
      const catalog = new Map(cfg.en81Items.map((i) => [i.id, i]));
      // Kullanıcı denemesi (yetkili-derya F16): kimlikle bağlı madde, aynı istekte silinen kaleme bağlıysa teklif
      // kapsamından düşer; iş emrine "yapılacak adım" olarak geçmez.
      const kept = en81.flatMap((i) => {
        if (!i.lineId) return [{ ...i, linePosition: i.linePosition ?? null }];
        const r = lineRef(i.lineId);
        if (r === 'REMOVED') return [];
        if (r === null) throw Errors.badRequest('QUOTE_LINE_NOT_FOUND', { lineId: i.lineId });
        return [{ ...i, linePosition: r }];
      });
      const rows = kept.map((i, idx) => {
        const base = i.itemId ? catalog.get(i.itemId) : undefined;
        if (i.itemId && !base) throw Errors.badRequest('EN81_ITEM_NOT_FOUND', { itemId: i.itemId });
        if (i.elevatorId && !elevatorIds.includes(i.elevatorId)) throw Errors.badRequest('ELEVATOR_NOT_FOUND');
        if (i.linePosition && i.linePosition > lineCount) throw Errors.badRequest('QUOTE_LINE_NOT_FOUND', { linePosition: i.linePosition });
        return {
          id: uuidv7(),
          tenantId: auth.tenantId,
          quoteId,
          position: idx + 1,
          itemId: base?.id ?? null,
          elevatorId: i.elevatorId ?? null,
          groupTitle: i.group ?? base?.group ?? '',
          title: i.title || base?.title || '',
          description: i.description ?? base?.description ?? '',
          color: i.color ?? base?.color ?? 'YELLOW',
          note: i.note,
          linePosition: i.linePosition ?? null,
        };
      });
      await tx.quoteEn81Item.deleteMany({ where: { quoteId } });
      if (rows.length) await tx.quoteEn81Item.createMany({ data: rows });
    }
    if (tasks !== undefined) {
      const templates = new Map(cfg.customerTaskTemplates.map((t) => [t.id, t]));
      const rows = tasks.map((t, idx) => {
        const base = t.templateId ? templates.get(t.templateId) : undefined;
        if (t.templateId && !base) throw Errors.badRequest('CUSTOMER_TASK_NOT_FOUND', { templateId: t.templateId });
        return { id: uuidv7(), tenantId: auth.tenantId, quoteId, position: idx + 1, templateId: base?.id ?? null, title: t.title || base!.title };
      });
      await tx.quoteCustomerTask.deleteMany({ where: { quoteId } });
      if (rows.length) await tx.quoteCustomerTask.createMany({ data: rows });
    }
  }

  create(auth: AuthContext, input: CreateInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const q = await this.createInTx(tx, auth, input, ip);
      return this.detail(tx, auth, await this.load(tx, q.id));
    });
  }

  /** Arıza kaydından parça teklifi: asansör, bina, cari ve arızada kullanılan parçalar dolu taslak. */
  fromFault(auth: AuthContext, faultId: string, type: 'PARTS' | 'REPAIR', ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const f = await tx.fault.findUnique({
        where: { id: faultId },
        select: { id: true, number: true, description: true, parts: true, elevator: { select: { id: true, archivedAt: true, buildingId: true, building: { select: { customerId: true } } } } },
      });
      if (!f) throw Errors.notFound();
      // Ek istekler 1 (çifte borç önlemi): açık acil parça talebi olan arızada teklif talep ekranından açılır (talep başına tek teklif).
      if (await tx.faultPartRequest.count({ where: { faultId, status: { in: ['AWAITING_PRICE', 'QUOTED', 'APPROVED'] } } })) throw Errors.conflict('FAULT_HAS_PART_REQUEST');
      // Aynı arızanın hazırlanmakta olan teklifi varsa yenisi açılmaz, o açılır (düğmeye tekrar basınca çift taslak oluşmasın).
      const draft = await tx.quote.findFirst({ where: { faultId, type, status: 'DRAFT' }, orderBy: { createdAt: 'desc' }, select: { id: true } });
      if (draft) return this.detail(tx, auth, await this.load(tx, draft.id));
      const parts = (Array.isArray(f.parts) ? f.parts : []) as { materialId?: string | null; name?: string; quantity?: number; unit?: string | null }[];
      const materialIds = parts.map((p) => p.materialId).filter((v): v is string => Boolean(v));
      const live = new Set((await tx.material.findMany({ where: { id: { in: materialIds }, archivedAt: null }, select: { id: true } })).map((m) => m.id));
      const lines: LineInput[] = parts
        .filter((p) => p.name && Number(p.quantity) > 0)
        .map((p) => ({
          materialId: p.materialId && live.has(p.materialId) ? p.materialId : null,
          name: p.name,
          description: null,
          quantity: Number(p.quantity).toFixed(3),
          unit: (p.unit ?? undefined) as LineInput['unit'],
        }));
      const q = await this.createInTx(
        tx,
        auth,
        {
          type,
          customerId: f.elevator.building.customerId,
          buildingId: f.elevator.buildingId,
          elevatorIds: f.elevator.archivedAt ? [] : [f.elevator.id],
          title: `${f.number}${f.description ? ` – ${f.description.slice(0, 120)}` : ''}`,
          note: '',
          lines,
          en81Items: [],
          customerTasks: [],
        },
        ip,
        { faultId: f.id },
      );
      return this.detail(tx, auth, await this.load(tx, q.id));
    });
  }

  /** Yalnızca taslak düzenlenir. `lines` gönderilirse kalemler bu listeyle değiştirilir. */
  update(auth: AuthContext, id: string, input: UpdateInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      await this.updateInTx(tx, auth, id, input, ip);
      return this.detail(tx, auth, await this.load(tx, id));
    });
  }

  /** Taslak düzenleme (aynı işlem içinde; acil parça talebinin tek düğmeli gönderiminden de çağrılır). */
  async updateInTx(tx: Tx, auth: AuthContext, id: string, input: UpdateInput, ip: string) {
    const before = await this.load(tx, id);
    if (before.version !== input.version) throw Errors.versionConflict();
    if (before.status !== 'DRAFT') throw Errors.conflict('QUOTE_NOT_DRAFT');
    const type = input.type ?? before.type;
    const customerId = input.customerId ?? before.customerId;
    const buildingId = input.buildingId !== undefined ? input.buildingId : before.buildingId;
    const lineEls = input.lines ? this.lineElevators(type, input.lines) : before.lines.map((l) => l.elevatorId).filter((v): v is string => Boolean(v));
    const elevatorIds = [...new Set([...(input.elevatorIds ?? before.elevatorIds), ...lineEls])];
    const customer = await this.assertParties(tx, customerId, buildingId, elevatorIds);
    const discountType = input.discountType !== undefined ? input.discountType : before.discountType;
    const discountValue = input.discountValue !== undefined ? input.discountValue : before.discountValue?.toFixed(2);
    await tx.quote.update({
      where: { id },
      data: {
        type,
        customerId,
        buildingId: buildingId ?? null,
        elevatorIds,
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.note !== undefined ? { note: input.note } : {}),
        ...(input.terms !== undefined ? { terms: input.terms } : {}),
        ...(input.validityDays !== undefined ? { validityDays: input.validityDays } : {}),
        ...(input.withholdingTenths !== undefined ? { withholdingTenths: input.withholdingTenths } : {}),
        ...(customerId !== before.customerId ? { addVat: customer.addVat } : {}),
        discountType: discountType && discountValue ? discountType : null,
        discountValue: discountType && discountValue ? dec(discountValue) : null,
        version: { increment: 1 },
      },
    });
    if (input.lines) {
      const existing = new Map(before.lines.map((l) => [l.id, { materialId: l.materialId, unitCost: l.unitCost, laborCost: l.laborCost }]));
      const lines = await this.resolveLines(tx, auth, input.lines, existing);
      await tx.quoteLine.deleteMany({ where: { quoteId: id } });
      if (lines.length) await tx.quoteLine.createMany({ data: lines.map((l) => ({ ...l, quoteId: id })) });
    }
    const lineCount = input.lines ? input.lines.length : before.lines.length;
    if (!WORK_ITEM_TYPES.includes(type) && input.en81Items === undefined && input.customerTasks === undefined && (before.en81Items.length || before.customerTasks.length))
      throw Errors.badRequest('QUOTE_TYPE_NO_WORK_ITEMS');
    const lineRef = lineRefOf(before.lines, input.lines);
    let droppedEn81 = 0;
    if (input.lines && input.en81Items === undefined && before.en81Items.some((i) => i.linePosition)) droppedEn81 = await this.remapEn81(tx, before, lineRef, lineCount, Boolean(input.lines.some((l) => l.id)));
    else if (input.en81Items) droppedEn81 = input.en81Items.filter((i) => i.lineId && lineRef(i.lineId) === 'REMOVED').length;
    await this.writeWorkItems(tx, auth, id, type, elevatorIds, lineCount, input.en81Items, input.customerTasks, lineRef);
    const after = await this.refreshTotals(tx, id);
    await this.audit.log(tx, {
      tenantId: auth.tenantId,
      userId: auth.userId,
      action: 'quote.update',
      entityType: 'quote',
      entityId: id,
      before: { customerId: before.customerId, type: before.type, lines: before.lines.length, netTotal: before.netTotal.toFixed(2) },
      after: { customerId, type, lines: input.lines?.length ?? before.lines.length, netTotal: after.netTotal.toFixed(2), ...(droppedEn81 ? { droppedEn81 } : {}) },
      ip,
    });
  }

  /**
   * Kalemler değişip maddeler gönderilmediğinde kayıtlı maddelerin kalem bağlantısı yeni sıraya taşınır; silinen kaleme
   * bağlı madde kapsamdan düşer (kalemler kimliksiz gönderildiyse eşleme yapılamaz: geçersiz kalan bağlantı boşalır).
   */
  private async remapEn81(tx: Tx, before: QuoteRow, lineRef: LineRef, lineCount: number, tracked: boolean) {
    const idAt = new Map(before.lines.map((l) => [l.position, l.id]));
    let dropped = 0;
    let position = 0;
    for (const i of before.en81Items) {
      let next: number | null = i.linePosition;
      if (i.linePosition) {
        const r = tracked ? lineRef(idAt.get(i.linePosition) ?? '') : i.linePosition <= lineCount ? i.linePosition : null;
        if (r === 'REMOVED') {
          await tx.quoteEn81Item.delete({ where: { id: i.id } });
          dropped++;
          continue;
        }
        next = r;
      }
      position++;
      if (next !== i.linePosition || position !== i.position) await tx.quoteEn81Item.update({ where: { id: i.id }, data: { linePosition: next, position } });
    }
    return dropped;
  }

  // ---------- Gönderim ve karar ----------

  /** Taslak → Gönderildi. Geçerlilik bugünden başlar. Bina yöneticisine (carinin SMS ayarı açıksa) portal bağlantılı SMS. */
  async send(auth: AuthContext, id: string, validityDays: number | undefined, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      await this.sendInTx(tx, auth, id, validityDays, ip);
      return this.detail(tx, auth, await this.load(tx, id));
    });
  }

  /** Gönderim (aynı işlem içinde). Dönen: SMS gidecek (gizlenmiş) numara; yoksa null. */
  async sendInTx(tx: Tx, auth: AuthContext, id: string, validityDays: number | undefined, ip: string, opts: { notify?: boolean } = {}) {
    const notify = opts.notify !== false;
    const q = await this.load(tx, id);
    if (q.status !== 'DRAFT') throw Errors.conflict('QUOTE_NOT_DRAFT');
    if (!q.lines.length) throw Errors.conflict('QUOTE_EMPTY');
    // Ar-Ge 19.12.2026: aday müşterinin henüz asansör kaydı olmayabilir; kalemler elle yazılır (durak, asansör bilgisi),
    // onaylanınca ofis asansör kayıtlarını açıp sözleşmeye dönüştürürken kalemleri eşleştirir.
    if (q.type === 'MAINTENANCE' && !q.lines.some((l) => l.elevatorId) && q.customer.status !== 'PROSPECT') throw Errors.conflict('QUOTE_MAINTENANCE_NEEDS_ELEVATOR');
    const days = validityDays ?? q.validityDays;
    const validUntil = addDays(today(), days);
    const { count } = await tx.quote.updateMany({
      where: { id, status: 'DRAFT', version: q.version },
      data: { status: 'SENT', sentAt: new Date(), sentById: auth.userId, validityDays: days, validUntil: toDay(validUntil), reminderSentAt: null, version: { increment: 1 } },
    });
    if (!count) throw Errors.versionConflict();
    // Aşama 9: kusurdan açılan teklif gönderilince bağlı açık kusurlar "Teklif verildi".
    await tx.inspectionDefect.updateMany({ where: { quoteId: id, status: 'OPEN' }, data: { status: 'QUOTED', updatedAt: new Date() } });
    await this.audit.log(tx, {
      tenantId: auth.tenantId,
      userId: auth.userId,
      action: notify ? 'quote.send' : 'quote.mark_sent',
      entityType: 'quote',
      entityId: id,
      ...(notify ? {} : { before: { status: 'DRAFT' } }),
      after: { number: q.number, revision: q.revision, validUntil, grandTotal: q.grandTotal.toFixed(2), ...(notify ? {} : { status: 'SENT', manual: true }) },
      ip,
    });
    if (!notify) {
      // Elle işaret: müşteriye hiçbir mesaj yazılmaz; parça talebi yine "Müşteri onayı bekliyor" olur.
      await onQuoteEvent(tx, this.audit, { tenantId: auth.tenantId, userId: auth.userId, ip }, id, { type: 'SENT' });
      return { smsPhone: null };
    }
    // Bina yöneticisine (carinin SMS ayarı açıksa; aday cariye gitmez) portal bağlantılı SMS + PDF ekli e-posta.
    // Aynı işlemde giden kutusuna; tutar ve iç bilgi metne girmez (PDF müşteri belgesidir).
    const link = `${await this.notify.origin(auth.tenantId, tx)}/portal/quotes/${id}`;
    // Ar-Ge tur 8 (zam bildirimi): sözleşme yenileme teklifinde metin yeni aylık ücreti ve geçerlilik tarihini söyler.
    const renewal = q.contractId && q.renewalPeriodStart ? await this.renewalNoticeParams(auth.tenantId, q) : null;
    const kind = renewal ? 'QUOTE_RENEWAL_SENT' : 'QUOTE_SENT';
    const params = { building: q.building?.name ?? q.customer.name, number: q.number, link, ...renewal };
    const msgOpts = { ref: { type: 'quote', id }, dedupe: `${kind}:${id}`, createdById: auth.userId };
    await this.messages.enqueue(tx, auth.tenantId, {
        kind,
        channels: ['SMS', 'EMAIL'],
        target: q.buildingId ? { type: 'BUILDING_MANAGER', buildingId: q.buildingId } : { type: 'CUSTOMER', customerId: q.customerId },
        params,
        attachments: [{ type: 'QUOTE', id }],
        ...msgOpts,
      });
    // Ek istekler 1: acil parça talebinden açılan teklif gönderildi → talep "Müşteri onayı bekliyor".
    await onQuoteEvent(tx, this.audit, { tenantId: auth.tenantId, userId: auth.userId, ip }, id, { type: 'SENT' });
    const phone = sendSmsPhone(q);
    return { smsPhone: phone ? maskPhone(phone) : null };
  }

  /**
   * Zam bildirimi değişkenleri: aylık ücret = birimi "ay" olan kalemlerin indirimler sonrası tutarının miktara bölümü
   * (müşterinin teklifte gördüğü satış fiyatı; iç maliyet değil), tarih = yeni dönemin ilk günü.
   */
  private async renewalNoticeParams(tenantId: string, q: QuoteRow) {
    const locale = (await this.settings.get(tenantId)).defaultLocale;
    const totals = totalsOf(q);
    let monthly = new Prisma.Decimal(0);
    q.lines.forEach((l, i) => {
      const lt = totals.lines[i];
      if (l.unit !== 'MONTH' || !lt || l.quantity.isZero()) return;
      monthly = monthly.plus(new Prisma.Decimal(lt.amount).minus(lt.generalDiscount).div(l.quantity));
    });
    const day = dayText(q.renewalPeriodStart!);
    const [y, m, d] = day.split('-');
    return { amount: formatMoney(monthly.toFixed(2), locale === 'tr' ? 'tr' : 'en', q.currency), date: locale === 'tr' ? `${d}.${m}.${y}` : `${d}/${m}/${y}` };
  }

  /** Gönder onayı için: gönderimde SMS gidecek mi, hangi (gizlenmiş) numaraya. */
  sendPreview(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const phone = sendSmsPhone(await this.load(tx, id));
      return { sms: !!phone, phone: phone ? maskPhone(phone) : null };
    });
  }

  /** Süresi dolan veya dolmak üzere olan teklifin süresini uzatır (yeniden gönderim). */
  extend(auth: AuthContext, id: string, validityDays: number, ip: string, version?: number) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const q = await this.load(tx, id);
      if (q.status !== 'SENT' && q.status !== 'EXPIRED') throw Errors.conflict('QUOTE_NOT_SENT');
      if (version !== undefined && version !== q.version) throw Errors.versionConflict();
      const validUntil = addDays(today(), validityDays);
      // Koşullu yazım (backend-para-21): okuma ile yazma arasında teklif değiştiyse (ör. müşteri aynı anda onayladı)
      // uzatma onu ezmez; "Onaylandı" teklif yeniden "Gönderildi"ye dönmez.
      const { count } = await tx.quote.updateMany({
        where: { id, version: q.version, status: { in: ['SENT', 'EXPIRED'] } },
        data: { status: 'SENT', validUntil: toDay(validUntil), validityDays, reminderSentAt: null, version: { increment: 1 } },
      });
      if (!count) throw Errors.versionConflict();
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'quote.extend',
        entityType: 'quote',
        entityId: id,
        before: { status: q.status, validUntil: q.validUntil ? dayText(q.validUntil) : null },
        after: { status: 'SENT', validUntil },
        ip,
      });
      return this.detail(tx, auth, await this.load(tx, id));
    });
  }

  /** Yeni revizyon: aynı numara, revizyon +1, taslak; eski sürüm "yerine yenisi geldi" olur ve görünür kalır. */
  revise(auth: AuthContext, id: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const q = await this.load(tx, id);
      if (!['SENT', 'REJECTED', 'EXPIRED'].includes(q.status)) throw Errors.conflict('QUOTE_NOT_REVISABLE');
      const { count } = await tx.quote.updateMany({ where: { id, status: q.status }, data: { status: 'SUPERSEDED', version: { increment: 1 } } });
      if (!count) throw Errors.versionConflict();
      const max = await tx.quote.aggregate({ where: { number: q.number }, _max: { revision: true } });
      const rev = await tx.quote.create({
        data: {
          tenantId: auth.tenantId,
          number: q.number,
          revision: (max._max.revision ?? q.revision) + 1,
          type: q.type,
          customerId: q.customerId,
          buildingId: q.buildingId,
          elevatorIds: q.elevatorIds,
          faultId: q.faultId,
          contractId: q.contractId,
          renewalPeriodStart: q.renewalPeriodStart,
          workOrderId: q.workOrderId,
          title: q.title,
          note: q.note,
          terms: q.terms,
          currency: q.currency,
          addVat: q.addVat,
          withholdingTenths: q.withholdingTenths,
          discountType: q.discountType,
          discountValue: q.discountValue,
          validityDays: q.validityDays,
          createdById: auth.userId,
        },
      });
      if (q.lines.length) {
        await tx.quoteLine.createMany({
          data: q.lines.map((l) => ({
            id: uuidv7(),
            tenantId: auth.tenantId,
            quoteId: rev.id,
            position: l.position,
            materialId: l.materialId,
            elevatorId: l.elevatorId,
            name: l.name,
            description: l.description,
            quantity: l.quantity,
            unit: l.unit,
            unitPrice: l.unitPrice,
            discountType: l.discountType,
            discountValue: l.discountValue,
            vatRate: l.vatRate,
            unitCost: l.unitCost,
            laborCost: l.laborCost,
            currency: l.currency,
          })),
        });
      }
      if (q.en81Items.length)
        await tx.quoteEn81Item.createMany({
          data: q.en81Items.map((i) => ({
            id: uuidv7(),
            tenantId: auth.tenantId,
            quoteId: rev.id,
            position: i.position,
            itemId: i.itemId,
            elevatorId: i.elevator?.id ?? null,
            groupTitle: i.groupTitle,
            title: i.title,
            description: i.description,
            color: i.color,
            note: i.note,
            linePosition: i.linePosition,
          })),
        });
      if (q.customerTasks.length)
        await tx.quoteCustomerTask.createMany({
          data: q.customerTasks.map((t) => ({ id: uuidv7(), tenantId: auth.tenantId, quoteId: rev.id, position: t.position, templateId: t.templateId, title: t.title })),
        });
      await this.refreshTotals(tx, rev.id);
      // Aşama 9: kusurlar yeni revizyona bağlanır (gönderilince "Teklif verildi" olur).
      await tx.inspectionDefect.updateMany({ where: { quoteId: id }, data: { quoteId: rev.id, updatedAt: new Date() } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'quote.supersede', entityType: 'quote', entityId: id, before: { status: q.status }, after: { status: 'SUPERSEDED', by: rev.id }, ip });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'quote.revise', entityType: 'quote', entityId: rev.id, after: { number: q.number, revision: rev.revision, from: id }, ip });
      await onQuoteEvent(tx, this.audit, { tenantId: auth.tenantId, userId: auth.userId, ip }, id, { type: 'REVISED', newQuoteId: rev.id });
      return this.detail(tx, auth, await this.load(tx, rev.id));
    });
  }

  /**
   * Ar-Ge tur 7 "Teklifi kopyala": herhangi bir tekliften yeni TASLAK (yeni numara, revizyon 0). Kalemler (fiyat ve iç
   * maliyet dahil, olduğu gibi), tür, cari/bina/asansörler, konu, not, şartlar, indirim ve tevkifat kopyalanır; geçerlilik
   * süresi firma varsayılanıdır, tarih bugündür. Durum, gönderim, karar/imza belgesi, sipariş/teslim, arıza, sözleşme,
   * yenileme ve iş emri bağlantıları kopyalanmaz. Arşivlenmiş asansör/bina/malzeme bağlantısı düşer (kalem adı kalır).
   * Kaynak teklif değişmez.
   */
  copy(auth: AuthContext, id: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const q = await this.load(tx, id);
      const customer = await tx.customer.findUnique({ where: { id: q.customerId }, select: { archivedAt: true, addVat: true } });
      if (!customer || customer.archivedAt) throw Errors.badRequest('CUSTOMER_NOT_FOUND');
      const building = q.buildingId ? await tx.building.findUnique({ where: { id: q.buildingId }, select: { customerId: true, archivedAt: true } }) : null;
      const buildingId = building && !building.archivedAt && building.customerId === q.customerId ? q.buildingId : null;
      const wantedElevators = [...new Set([...q.elevatorIds, ...q.lines.map((l) => l.elevatorId).filter((v): v is string => Boolean(v))])];
      const liveElevators = new Set(
        wantedElevators.length
          ? (
              await tx.elevator.findMany({
                where: { id: { in: wantedElevators }, archivedAt: null, building: { customerId: q.customerId, ...(buildingId ? { id: buildingId } : {}) } },
                select: { id: true },
              })
            ).map((e) => e.id)
          : [],
      );
      const materialIds = [...new Set(q.lines.map((l) => l.materialId).filter((v): v is string => Boolean(v)))];
      const liveMaterials = new Set(materialIds.length ? (await tx.material.findMany({ where: { id: { in: materialIds }, archivedAt: null }, select: { id: true } })).map((m) => m.id) : []);
      const settings = await this.settings.quoteSettings(auth.tenantId);
      const number = await nextDocumentNumber(tx, auth.tenantId, QUOTE_SEQUENCE, QUOTE_PREFIX);
      const copy = await tx.quote.create({
        data: {
          tenantId: auth.tenantId,
          number,
          type: q.type,
          customerId: q.customerId,
          buildingId,
          elevatorIds: q.elevatorIds.filter((e) => liveElevators.has(e)),
          title: q.title,
          note: q.note,
          terms: q.terms,
          currency: q.currency,
          addVat: customer.addVat,
          withholdingTenths: q.withholdingTenths,
          discountType: q.discountType,
          discountValue: q.discountValue,
          validityDays: settings.validityDays,
          createdById: auth.userId,
        },
      });
      if (q.lines.length)
        await tx.quoteLine.createMany({
          data: q.lines.map((l) => ({
            id: uuidv7(),
            tenantId: auth.tenantId,
            quoteId: copy.id,
            position: l.position,
            materialId: l.materialId && liveMaterials.has(l.materialId) ? l.materialId : null,
            elevatorId: l.elevatorId && liveElevators.has(l.elevatorId) ? l.elevatorId : null,
            name: l.name,
            description: l.description,
            quantity: l.quantity,
            unit: l.unit,
            unitPrice: l.unitPrice,
            discountType: l.discountType,
            discountValue: l.discountValue,
            vatRate: l.vatRate,
            unitCost: l.unitCost,
            laborCost: l.laborCost,
            currency: l.currency,
          })),
        });
      if (q.en81Items.length)
        await tx.quoteEn81Item.createMany({
          data: q.en81Items.map((i) => ({
            id: uuidv7(),
            tenantId: auth.tenantId,
            quoteId: copy.id,
            position: i.position,
            itemId: i.itemId,
            elevatorId: i.elevator && liveElevators.has(i.elevator.id) ? i.elevator.id : null,
            groupTitle: i.groupTitle,
            title: i.title,
            description: i.description,
            color: i.color,
            note: i.note,
            linePosition: i.linePosition,
          })),
        });
      if (q.customerTasks.length)
        await tx.quoteCustomerTask.createMany({
          data: q.customerTasks.map((t) => ({ id: uuidv7(), tenantId: auth.tenantId, quoteId: copy.id, position: t.position, templateId: t.templateId, title: t.title })),
        });
      const after = await this.refreshTotals(tx, copy.id);
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'quote.copy',
        entityType: 'quote',
        entityId: copy.id,
        after: { number, type: q.type, customerId: q.customerId, from: id, fromNumber: quoteDisplayNumber(q.number, q.revision), lines: q.lines.length, netTotal: after.netTotal.toFixed(2) },
        ip,
      });
      return this.detail(tx, auth, await this.load(tx, copy.id));
    });
  }

  /**
   * Ofis "müşteri onayladı/reddetti" işaretler: kanal (telefon, yazılı, e-posta, yüz yüze), not ve
   * isteğe bağlı imzalı belge (fotoğraf veya PDF). Gönderilmiş veya süresi dolmuş teklifte.
   */
  async recordDecision(auth: AuthContext, id: string, input: DecisionInput, file: UploadedFile | undefined, ip: string) {
    if (file) assertDecisionFile(file);
    // İşlem hata verirse yazılan belge diskten silinir (backend-para-21).
    return this.storage.withCleanup((put) => this.prisma.tx(auth.tenantId, async (tx) => {
      const q = await this.load(tx, id);
      if (q.status !== 'SENT' && q.status !== 'EXPIRED') throw Errors.conflict('QUOTE_NOT_SENT');
      let fileId: string | null = null;
      if (file) {
        fileId = uuidv7();
        const ext = file.mimetype === 'application/pdf' ? 'pdf' : IMAGE_TYPES[file.mimetype]!;
        const key = `${auth.tenantId}/quotes/${id}/${fileId}.${ext}`;
        await put(key, file.buffer);
        await tx.storedFile.create({ data: { id: fileId, tenantId: auth.tenantId, storageKey: key, name: file.originalname.slice(0, 200) || `belge.${ext}`, mime: file.mimetype, size: file.size, uploadedBy: auth.userId } });
      }
      const { count } = await tx.quote.updateMany({
        where: { id, status: q.status },
        data: {
          status: input.decision,
          decisionSource: 'OFFICE',
          decisionChannel: input.channel,
          decidedById: auth.userId,
          decidedAt: new Date(),
          decisionNote: input.note,
          decisionUserAgent: '',
          decisionIp: ip,
          decisionFileId: fileId,
          decisionByName: input.byName,
          decisionByRole: input.byRole ?? null,
          decisionPhone: input.phone ?? null,
          version: { increment: 1 },
        },
      });
      if (!count) throw Errors.versionConflict();
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: input.decision === 'APPROVED' ? 'quote.approve' : 'quote.reject',
        entityType: 'quote',
        entityId: id,
        before: { status: q.status },
        after: { status: input.decision, source: 'OFFICE', channel: input.channel, note: input.note, fileId, byName: input.byName, byRole: input.byRole ?? null, phone: input.phone ?? null },
        ip,
      });
      if (input.decision === 'APPROVED' && q.workOrderId) await applyApprovedExtraQuote(tx, this.audit, { tenantId: auth.tenantId, userId: auth.userId, ip }, id);
      // 20.12.2026 Cenk: onaylanan bakım/revizyon/montaj teklifinde carinin portalda kimsesi yoksa yetkilisi kendiliğinden eklenir.
      if (input.decision === 'APPROVED' && (PORTAL_AUTO_TYPES as readonly string[]).includes(q.type)) await this.portal.autoAdd(tx, { tenantId: auth.tenantId, userId: auth.userId, ip }, q.customerId, q.buildingId, 'quote');
      // Ek istekler 1: yöneticiye bilgi e-postası (e-postası varsa; SMS yok — maliyet kuralı). Portalda da görünür.
      const link = `${await this.notify.origin(auth.tenantId, tx)}/portal/quotes/${id}`;
      await this.messages.enqueue(tx, auth.tenantId, {
        kind: input.decision === 'APPROVED' ? 'QUOTE_OFFICE_APPROVED' : 'QUOTE_OFFICE_REJECTED',
        channels: ['EMAIL'],
        target: q.buildingId ? { type: 'BUILDING_MANAGER', buildingId: q.buildingId } : { type: 'CUSTOMER', customerId: q.customerId },
        params: { building: q.building?.name ?? q.customer.name, number: quoteNumber(q), person: input.byName, link },
        date: new Date(),
        ref: { type: 'quote', id },
        dedupe: `QUOTE_OFFICE_DECISION:${id}`,
        createdById: auth.userId,
      });
      await onQuoteEvent(tx, this.audit, { tenantId: auth.tenantId, userId: auth.userId, ip }, id, { type: input.decision });
      if (input.decision === 'APPROVED' && !q.workOrderId) await this.approved(tx, { tenantId: auth.tenantId, userId: auth.userId, ip, source: 'OFFICE' }, id);
      return this.detail(tx, auth, await this.load(tx, id));
    }));
  }

  cancel(auth: AuthContext, id: string, reason: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const q = await this.load(tx, id);
      if (['CONVERTED', 'CANCELLED', 'SUPERSEDED'].includes(q.status)) throw Errors.conflict('QUOTE_CLOSED');
      await this.cancelIn(tx, auth, q, reason, ip);
      return this.detail(tx, auth, await this.load(tx, id));
    });
  }

  private async cancelIn(tx: Tx, auth: AuthContext, q: QuoteRow, reason: string, ip: string) {
    await tx.quote.update({ where: { id: q.id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason, version: { increment: 1 } } });
    await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'quote.cancel', entityType: 'quote', entityId: q.id, before: { status: q.status }, after: { status: 'CANCELLED', reason }, ip });
    await onQuoteEvent(tx, this.audit, { tenantId: auth.tenantId, userId: auth.userId, ip }, q.id, { type: 'CANCELLED', reason });
    // Denetim 24.12.2026 (backend-saha-18): bu teklife bağlı açık görevlerin sahiplerine haber (görev açık kalır).
    await notifyTasksOfCancelledRef(tx, auth.tenantId, { type: 'QUOTE', id: q.id, number: q.number }, auth.userId);
  }

  /**
   * "Sil" (docs/01 §3). Hiç gönderilmemiş, hiçbir işe/talebe bağlı olmayan taslak tamamen silinir. Diğerleri önce
   * bugünkü iptal kuralıyla iptal edilir, sonra teklifin tüm revizyonları gizlenir. Dönüşmüş ve eski revizyon silinmez.
   */
  delete(auth: AuthContext, id: string, reason: string, ip: string) {
    return this.prisma.tx(auth.tenantId, (tx) => this.deleteInTx(tx, auth, id, reason, ip));
  }

  /**
   * Silmenin işlem içi hali. `chain`: "Zincirle iptal et" akışı (docs/01 "Bağlı kayıtlar") bağlı iş emri/sözleşme/borç
   * halkalarını önce geri aldığı için işe dönüşmüş (CONVERTED) teklif de iptal edilip gizlenebilir.
   */
  async deleteInTx(tx: Tx, auth: AuthContext, id: string, reason: string, ip: string, opts: { chain?: boolean } = {}) {
    {
      await tx.$queryRaw`SELECT id FROM quote WHERE id = ${id}::uuid FOR UPDATE`;
      const q = await this.load(tx, id);
      if (q.deletedAt) throw alreadyDeleted();
      if (q.status === 'SUPERSEDED' || (q.status === 'CONVERTED' && !opts.chain)) throw notDeletable();
      if (q.status === 'DRAFT' && (await this.isBareDraft(tx, q))) {
        await tx.quoteLine.deleteMany({ where: { quoteId: id } });
        await tx.quoteEn81Item.deleteMany({ where: { quoteId: id } });
        await tx.quoteCustomerTask.deleteMany({ where: { quoteId: id } });
        await tx.quote.delete({ where: { id } });
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'quote.delete', entityType: 'quote', entityId: id, before: { number: q.number, status: q.status }, after: { hard: true, reason }, ip });
        return { ok: true, hard: true };
      }
      if (q.status !== 'CANCELLED') await this.cancelIn(tx, auth, q, reason, ip);
      await tx.quote.updateMany({ where: { number: q.number, deletedAt: null }, data: deleteStamp(auth.userId) });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'quote.delete', entityType: 'quote', entityId: id, before: { number: q.number, status: q.status }, after: { reason, ...(opts.chain ? { chain: true } : {}) }, ip });
      return { ok: true, hard: false };
    }
  }

  /** Taslak hiç gönderilmemiş ve hiçbir arıza/iş emri/parça talebi/sözleşme/denetim kusuruna bağlı değil. */
  private async isBareDraft(tx: Tx, q: QuoteRow) {
    if (q.revision > 0 || q.sentAt || q.partRequest || q.sourceOf || q.workOrderId || q.contractId || q.faultId) return false;
    const [defects, woMaint] = await Promise.all([
      tx.inspectionDefect.count({ where: { quoteId: q.id } }),
      tx.workOrder.count({ where: { maintenanceQuoteId: q.id } }),
    ]);
    return defects === 0 && woMaint === 0;
  }

  /** Geri getir: tüm revizyonlar listelere döner (iptal edilmiş haliyle). */
  restore(auth: AuthContext, id: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const q = await this.load(tx, id);
      if (!q.deletedAt) throw notDeleted();
      await tx.quote.updateMany({ where: { number: q.number, deletedAt: { not: null } }, data: RESTORE_STAMP });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'quote.restore', entityType: 'quote', entityId: id, after: { number: q.number }, ip });
      return this.detail(tx, auth, await this.load(tx, id));
    });
  }

  /**
   * Onaylı teklifi işe dönüştürür (bir kez). Bakım → aktif sözleşme (yenileme teklifiyse mevcut sözleşmeye
   * yeni dönem fiyatları). Revizyon/montaj iş emri Aşama 8'de; tamirat/parça dönüştürülmez (onaylı iş listesinde görünür).
   */
  convert(auth: AuthContext, id: string, startDate: string | undefined, ip: string, lineElevators: { lineId: string; elevatorId: string }[] = []) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const q = await this.load(tx, id);
      if (q.status === 'CONVERTED') throw Errors.conflict('QUOTE_ALREADY_CONVERTED');
      if (q.status !== 'APPROVED') throw Errors.conflict('QUOTE_NOT_APPROVED');
      if (q.type === 'REVISION' || q.type === 'INSTALLATION') throw Errors.conflict('QUOTE_USE_WORK_ORDER');
      if (q.type !== 'MAINTENANCE') throw Errors.conflict('QUOTE_NOT_CONVERTIBLE');
      if (!auth.permissions.has('contract.manage')) throw Errors.forbidden();
      // Önce müşteriye dönüştürme istenir (asansör eşleştirmesinden önce; aday carinin asansör kaydı olmayabilir).
      if (q.customer.status === 'PROSPECT') throw Errors.conflict('CUSTOMER_IS_PROSPECT');
      const t = totalsOf(q);
      // Asansörsüz (aday müşteriye elle yazılmış) kalemler, sonradan açılan asansör kayıtlarıyla eşleştirilir.
      const mapped = new Map<string, string>();
      for (const m of lineElevators) {
        const line = q.lines.find((l) => l.id === m.lineId);
        if (!line) throw Errors.badRequest('QUOTE_LINE_NOT_FOUND');
        if (line.elevatorId) throw Errors.conflict('QUOTE_LINE_HAS_ELEVATOR');
        mapped.set(m.lineId, m.elevatorId);
      }
      if (mapped.size) {
        const ids = [...new Set(mapped.values())];
        const n = await tx.elevator.count({ where: { id: { in: ids }, archivedAt: null, building: { customerId: q.customerId, ...(q.buildingId ? { id: q.buildingId } : {}) } } });
        if (n !== ids.length) throw Errors.badRequest('ELEVATOR_NOT_FOUND');
      }
      const elevators = q.lines
        .map((l, i) => ({ l, net: t.lines[i]!.net, elevatorId: l.elevatorId ?? mapped.get(l.id) ?? null }))
        .filter((x) => x.elevatorId)
        .map((x) => ({ elevatorId: x.elevatorId!, monthlyPrice: monthlyPriceOf(x.net, x.l.quantity.toString()) }));
      if (!elevators.length) throw Errors.conflict('QUOTE_MAINTENANCE_NEEDS_ELEVATOR');
      if (new Set(elevators.map((e) => e.elevatorId)).size !== elevators.length) throw Errors.conflict('QUOTE_DUPLICATE_ELEVATOR');
      // Önce durumu kilitle: aynı anda iki dönüştürme isteğinden yalnızca biri geçer.
      const { count } = await tx.quote.updateMany({ where: { id, status: 'APPROVED' }, data: { status: 'CONVERTED', convertedAt: new Date(), version: { increment: 1 } } });
      if (!count) throw Errors.conflict('QUOTE_ALREADY_CONVERTED');
      let contractId: string;
      let renewal = false;
      if (q.contractId && q.renewalPeriodStart) {
        renewal = true;
        contractId = q.contractId;
        await this.contracts.applyRenewal(tx, auth, q.contractId, q.id, dayText(q.renewalPeriodStart), elevators);
      } else {
        const c = await this.contracts.createFromQuote(tx, auth, q, elevators, startDate ?? today());
        contractId = c.id;
        await tx.quote.update({ where: { id }, data: { contractId } });
      }
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'quote.convert',
        entityType: 'quote',
        entityId: id,
        after: { contractId, renewal, elevators, ...(mapped.size ? { lineElevators: [...mapped].map(([lineId, elevatorId]) => ({ lineId, elevatorId })) } : {}) },
        ip,
      });
      const contract = await tx.contract.findUniqueOrThrow({ where: { id: contractId }, select: { id: true, number: true, status: true } });
      return { quote: await this.detail(tx, auth, await this.load(tx, id)), contract, renewal };
    });
  }

  /**
   * Ar-Ge 19.12.2026: onaylı tamirat/yedek parça teklifinin işi sahipsiz kalıyordu. Yeni kavram yerine mevcut arıza
   * akışı kullanılır: teklife bağlı arıza kaydı açılır, seçilen teknisyene verilir (boşsa havuza / mesai dışında
   * nöbetçiye düşer). Teknisyen işi "Arızalarım"da görür; arıza kapanınca teklif "iş yapıldı" olur ve cariye borç
   * yazılır (mevcut kural). Arıza açıklamasında fiyat yoktur (teknisyen fiyat görmez).
   */
  async scheduleFault(auth: AuthContext, id: string, input: z.output<typeof quoteScheduleFaultSchema>, ip: string) {
    const plan = await this.prisma.tx(auth.tenantId, async (tx) => {
      const q = await this.load(tx, id);
      if (q.type !== 'REPAIR' && q.type !== 'PARTS') throw Errors.conflict('QUOTE_NOT_REPAIR');
      if (q.status !== 'APPROVED') throw Errors.conflict('QUOTE_NOT_APPROVED');
      if (q.workOrderId) throw Errors.conflict('QUOTE_IS_EXTRA_WORK');
      if (q.faultId) throw Errors.conflict('QUOTE_HAS_FAULT');
      if (q.customer.status !== 'ACTIVE') throw Errors.conflict('CUSTOMER_IS_PROSPECT');
      const elevatorId = input.elevatorId ?? (q.elevatorIds.length === 1 ? q.elevatorIds[0]! : null);
      if (!elevatorId) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { elevatorId: 'errors.required' } });
      const ok = await tx.elevator.count({ where: { id: elevatorId, archivedAt: null, building: { customerId: q.customerId, ...(q.buildingId ? { id: q.buildingId } : {}) } } });
      if (!ok) throw Errors.badRequest('ELEVATOR_NOT_FOUND');
      const items = q.lines.map((l) => `${l.name} × ${Number(l.quantity.toFixed(3)).toLocaleString('tr-TR')}`).join(', ');
      const description = [`${quoteNumber(q)}${q.title ? ` – ${q.title}` : ''}`, items, input.note].filter(Boolean).join('\n').slice(0, 1000);
      // Kısa süreli kilit (backend-para-21): arıza ayrı işlemde açıldığından teklif önce "işleniyor" işaretlenir. Aynı anda
      // gelen ikinci istek burada reddedilir ve arıza AÇMAZ (eskiden ikinci arıza açılıp teklife bağlanamadan sahipsiz kalıyordu).
      const { count } = await tx.quote.updateMany({
        where: { id, faultId: null, status: 'APPROVED', OR: [{ scheduleLockAt: null }, { scheduleLockAt: { lt: new Date(Date.now() - SCHEDULE_LOCK_MS) } }] },
        data: { scheduleLockAt: new Date() },
      });
      if (!count) throw Errors.conflict('QUOTE_HAS_FAULT');
      return { elevatorId, description: description.length >= 3 ? description : quoteNumber(q), number: quoteNumber(q) };
    });
    // Arıza açma kendi işlemindedir (atama, bildirim, SMS kuralları arıza modülünde). Ardından teklif bağlanır.
    let f: Awaited<ReturnType<FaultService['create']>>;
    try {
      f = await this.faults.create(auth, { elevatorId: plan.elevatorId, description: plan.description, internalNote: '', reporterName: '', reporterPhone: null, trapped: false, urgent: false, notWorking: false, assigneeId: input.assigneeId ?? null }, ip);
    } catch (e) {
      // Arıza açılamadı: kilit bırakılır, teklif yeniden denenebilir.
      await this.prisma.tx(auth.tenantId, (tx) => tx.quote.updateMany({ where: { id, faultId: null }, data: { scheduleLockAt: null } }));
      throw e;
    }
    return this.prisma.tx(auth.tenantId, async (tx) => {
      // Kilit bizde: arıza açıldıysa teklif durumu arada değişmiş olsa da bağlanır (arıza sahipsiz kalmasın).
      const { count } = await tx.quote.updateMany({ where: { id, faultId: null }, data: { faultId: f.id, scheduleLockAt: null, version: { increment: 1 } } });
      if (!count) throw Errors.conflict('QUOTE_HAS_FAULT');
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'quote.schedule_fault', entityType: 'quote', entityId: id, after: { faultId: f.id, faultNumber: f.number, elevatorId: plan.elevatorId, assigneeId: f.assigneeId }, ip });
      return { quote: await this.detail(tx, auth, await this.load(tx, id)), fault: { id: f.id, number: f.number, status: f.status, assigneeId: f.assigneeId } };
    });
  }

  /**
   * Yedek parça satışı (Cenk 19.12.2026): onaylı PARTS teklifi müşteriye teslim edildi. Tek işlemde malzemeli
   * kalemler seçilen depodan çıkış hareketiyle düşer (eksi stok ayarı kapalıysa yetmeyen stok reddedilir) ve teklif
   * toplamı cariye borç yazılır (hesap modülünün kuralları: teklifteki KDV/tevkifat, kuruş iki hane, vade).
   * Arızaya bağlı teklifte iş arıza akışıyla yürür (parça teknisyenin aracından düşer); burada teslim edilmez.
   */
  async deliver(auth: AuthContext, id: string, input: z.output<typeof quoteDeliverSchema>, ip: string) {
    const { allowNegative } = await this.settings.stockSettings(auth.tenantId);
    const locale = await this.account.locale(auth.tenantId);
    return this.account.run(auth.tenantId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM quote WHERE id = ${id}::uuid FOR UPDATE`;
      const q = await this.load(tx, id);
      if (q.type !== 'PARTS') throw Errors.conflict('QUOTE_NOT_PARTS');
      if (q.status !== 'APPROVED') throw Errors.conflict('QUOTE_NOT_APPROVED');
      if (q.workOrderId) throw Errors.conflict('QUOTE_IS_EXTRA_WORK');
      if (q.faultId) throw Errors.conflict('QUOTE_HAS_FAULT');
      if (q.customer.status !== 'ACTIVE') throw Errors.conflict('CUSTOMER_IS_PROSPECT');
      if (q.version !== input.version) throw Errors.versionConflict();
      const stocked = input.source === 'DEPOT' ? q.lines.filter((l) => l.materialId) : [];
      const depot = stocked.length ? await tx.depot.findUnique({ where: { id: input.depotId! }, select: { id: true, name: true, archivedAt: true } }) : null;
      if (stocked.length && !depot) throw Errors.badRequest('DEPOT_NOT_FOUND');
      if (depot?.archivedAt) throw Errors.conflict('DEPOT_ARCHIVED');
      const ids = [...new Set(stocked.map((l) => l.materialId!))];
      const materials = new Map((await tx.material.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, name: true } })).map((m) => [m.id, m]));
      const number = quoteNumber(q);
      let movement: { id: string; number: string } | null = null;
      // Borç ters kaydedilip teklif yeniden teslim ediliyorsa (denetim backend-para-08) önceki depo çıkışı tanınır:
      // çıkış duruyorsa stok ikinci kez düşmez, yalnız borç yeniden yazılır; çıkış da geri alınmışsa yenisi yazılır.
      const previous = await tx.stockMovement.findFirst({ where: { refType: 'QUOTE', refId: q.id, reversedById: null }, select: { id: true, number: true } });
      if (previous) movement = previous;
      if (depot && stocked.length && !previous) {
        const lines: LedgerLine[] = stocked.map((l) => ({ materialId: l.materialId!, depotId: depot.id, quantity: l.quantity.negated() }));
        const r = await postMovement(tx, {
          tenantId: auth.tenantId,
          userId: auth.userId,
          type: 'OUT',
          sourceDepotId: depot.id,
          reason: `${number} – ${q.customer.name}`.slice(0, 300),
          refType: 'QUOTE',
          refId: q.id,
          lines,
          enforceNonNegative: !allowNegative,
          materialNames: materials,
        });
        movement = { id: r.movement.id, number: r.movement.number };
        await this.audit.log(tx, {
          tenantId: auth.tenantId,
          userId: auth.userId,
          action: 'stock.out',
          entityType: 'stock_movement',
          entityId: r.movement.id,
          after: { number: r.movement.number, type: 'OUT', sourceDepotId: depot.id, ref: { type: 'QUOTE', id: q.id, number }, lines: stocked.map((l) => ({ materialId: l.materialId, quantity: l.quantity.toString() })) },
          ip,
        });
      }
      const entry = await this.account.chargeQuoteTx(tx, { tenantId: auth.tenantId, userId: auth.userId, locale, ip }, q.id, { reason: '', entryDate: input.entryDate });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'quote.deliver', entityType: 'quote', entityId: q.id, after: { source: input.source, depotId: depot?.id ?? null, movement: movement?.number ?? null, entry: entry?.number ?? null, ...(previous ? { movementReused: true } : {}) }, ip });
      return { quote: await this.detail(tx, auth, await this.load(tx, id)), movement, movementReused: Boolean(previous), entry: entry ? { id: entry.id, number: entry.number } : null };
    });
  }

  /** Onaylı yedek parça teklifinde "Sipariş verildi" işareti (Cenk 19.12.2026); teslime kadar geri alınabilir. */
  async markOrdered(auth: AuthContext, id: string, input: z.output<typeof quoteOrderedSchema>, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const q = await this.load(tx, id);
      if (q.type !== 'PARTS') throw Errors.conflict('QUOTE_NOT_PARTS');
      if (q.status !== 'APPROVED') throw Errors.conflict('QUOTE_NOT_APPROVED');
      if (q.version !== input.version) throw Errors.versionConflict();
      const orderedAt = input.ordered ? (q.orderedAt ?? new Date()) : null;
      await tx.quote.update({ where: { id }, data: { orderedAt, version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'quote.ordered', entityType: 'quote', entityId: id, before: { orderedAt: q.orderedAt }, after: { orderedAt }, ip });
      return this.detail(tx, auth, await this.load(tx, id));
    });
  }

  /**
   * Yenileme teklifi: seçilen sözleşmelerin her biri için mevcut asansörler ve dönem sonundaki ücretler
   * artış yüzdesiyle bakım teklifi taslağı olur. Açık yenileme teklifi olan sözleşme atlanır.
   */
  renewalQuotes(auth: AuthContext, contractIds: string[], increasePercent: string, ip: string) {
    return this.prisma.tx(
      auth.tenantId,
      async (tx) => {
        const created: { contractId: string; contractNumber: string; quoteId: string; number: string; periodStart: string }[] = [];
        const skipped: { contractId: string; reason: string; quoteId?: string }[] = [];
        for (const contractId of [...new Set(contractIds)]) {
          const r = await this.renewalDraft(tx, auth, contractId, increasePercent, ip);
          if ('reason' in r) skipped.push(r);
          else created.push(r);
        }
        return { created, skipped };
      },
      { timeoutMs: 60_000 },
    );
  }

  /** Tek sözleşmenin yenileme teklifi taslağı; açılamıyorsa nedeni. */
  private async renewalDraft(
    tx: Tx,
    auth: AuthContext,
    contractId: string,
    increasePercent: string,
    ip: string,
    opts: { system?: boolean; expectedStart?: string } = {},
  ): Promise<{ contractId: string; contractNumber: string; quoteId: string; number: string; periodStart: string } | { contractId: string; reason: string; quoteId?: string }> {
    const basis = await this.contracts.renewalBasis(tx, contractId);
    if (!basis) return { contractId, reason: 'NOT_FOUND' };
    const c = basis.contract;
    if (c.status !== 'ACTIVE' && c.status !== 'EXPIRED') return { contractId, reason: 'CONTRACT_NOT_RENEWABLE' };
    if (opts.expectedStart && basis.periodStart !== opts.expectedStart) return { contractId, reason: 'PERIOD_PASSED' };
    const open = await tx.quote.findFirst({ where: { contractId, renewalPeriodStart: { not: null }, status: { in: ['DRAFT', 'SENT', 'APPROVED'] } }, select: { id: true } });
    if (open) return { contractId, reason: 'OPEN_RENEWAL_QUOTE', quoteId: open.id };
    if (!basis.elevators.length) return { contractId, reason: 'CONTRACT_NO_ELEVATORS' };
    const q = await this.createInTx(
      tx,
      auth,
      {
        type: 'MAINTENANCE',
        customerId: c.customer.id,
        buildingId: undefined,
        elevatorIds: [],
        title: `${c.number} yenileme`,
        note: '',
        lines: basis.elevators.map((e) => ({
          elevatorId: e.elevator.id,
          description: null,
          quantity: '1.000',
          unit: 'MONTH',
          unitPrice: increaseByPercent(e.price.monthlyPrice.toFixed(2), increasePercent),
        })),
        en81Items: [],
        customerTasks: [],
      },
      ip,
      { contractId, renewalPeriodStart: basis.periodStart, system: opts.system },
    );
    await this.carryOverCosts(tx, q.id, c.id, c.quoteId);
    return { contractId, contractNumber: c.number, quoteId: q.id, number: q.number, periodStart: basis.periodStart };
  }

  /**
   * Denetim 24.12.2026 (urun-02): "Zam bekliyor" sözleşmeler için ayardaki oranla yenileme teklifi TASLAĞI. Müşteriye
   * hiçbir şey gitmez (ofis inceleyip kendisi gönderir), sözleşme ücreti ve borç yazımı değişmez. Oran girilmemişse
   * kapalıdır. Sözleşmenin her dönemi için bir kez denenir (ofis taslağı sildiyse yeniden açılmaz). Dönen: açılan sayı.
   */
  async autoRenewalDrafts(tenantId: string, now = new Date()): Promise<number> {
    const percent = (await this.settings.contractSettings(tenantId)).autoRenewalPercent;
    if (!percent) return 0;
    const pending = await this.prisma.tx(tenantId, (tx) => this.contracts.priceReviewIds(tx));
    let created = 0;
    for (const p of pending)
      created += await this.prisma.tx(tenantId, async (tx) => {
        const periods = await tx.auditLog.findMany({ where: { entityType: 'contract', entityId: p.id, action: 'contract.renewal_draft' }, select: { after: true } });
        if (periods.some((a) => (a.after as { periodStart?: string } | null)?.periodStart === p.renewedFrom)) return 0;
        // Teklif bir personele yazılmak zorunda: firmanın ilk etkin yetkilisi (işlem geçmişinde "program" görünür).
        const owner = await tx.user.findFirst({ where: { status: 'ACTIVE', archivedAt: null, roleAssignments: { some: { role: { systemKey: 'owner', archivedAt: null } } } }, orderBy: { createdAt: 'asc' }, select: { id: true } });
        if (!owner) return 0;
        const auth: AuthContext = { userId: owner.id, tenantId, sessionId: '', permissions: new Set(), isOwner: false, mustChangePassword: false, twoFactorSetupRequired: false };
        const r = await this.renewalDraft(tx, auth, p.id, percent, '', { system: true, expectedStart: p.renewedFrom });
        const ok = !('reason' in r);
        // Açık teklif varsa ofis zaten çalışıyor; kaydedilir, yeniden denenmez.
        await this.audit.log(tx, { tenantId, userId: null, action: 'contract.renewal_draft', entityType: 'contract', entityId: p.id, after: { periodStart: p.renewedFrom, percent, ...(ok ? { quoteId: r.quoteId, quoteNumber: r.number } : { skipped: r.reason }) } });
        if (!ok) return 0;
        await notifyUsers(tx, tenantId, await usersWithPermission(tx, 'contract.manage'), 'contract.renewal_draft', { quoteId: r.quoteId, number: r.contractNumber, percent: String(Number(percent)) }, { now });
        return 1;
      });
    return created;
  }

  /**
   * Yenileme teklifinin asansör kalemlerine, sözleşmeyi doğuran (veya en son uygulanan yenileme) teklifindeki
   * iç maliyet taşınır; kâr önizlemesi boş kalmasın. Birim maliyet ve işçilik maliyeti birim (ay) başınadır, olduğu gibi taşınır.
   */
  private async carryOverCosts(tx: Tx, quoteId: string, contractId: string, originQuoteId: string | null) {
    const lines = await tx.quoteLine.findMany({ where: { quoteId, elevatorId: { not: null } }, select: { id: true, elevatorId: true } });
    if (!lines.length) return;
    const sources = await tx.quoteLine.findMany({
      where: {
        elevatorId: { in: lines.map((l) => l.elevatorId!) },
        OR: [{ unitCost: { not: null } }, { laborCost: { not: null } }],
        quote: { id: { not: quoteId }, status: { in: ['APPROVED', 'CONVERTED'] }, OR: [...(originQuoteId ? [{ id: originQuoteId }] : []), { contractId }] },
      },
      select: { elevatorId: true, unitCost: true, laborCost: true },
      orderBy: [{ quote: { createdAt: 'desc' } }, { position: 'asc' }],
    });
    let changed = false;
    for (const l of lines) {
      const src = sources.find((x) => x.elevatorId === l.elevatorId);
      if (!src) continue;
      await tx.quoteLine.update({ where: { id: l.id }, data: { unitCost: src.unitCost, laborCost: src.laborCost } });
      changed = true;
    }
    if (changed) await this.refreshTotals(tx, quoteId);
  }

  async decisionFile(auth: AuthContext, id: string) {
    const q = await this.prisma.tx(auth.tenantId, (tx) => tx.quote.findUnique({ where: { id }, select: { decisionFileId: true } }));
    if (!q?.decisionFileId) throw Errors.notFound();
    const f = await this.prisma.tx(auth.tenantId, (tx) => tx.storedFile.findUnique({ where: { id: q.decisionFileId! } }));
    if (!f) throw Errors.notFound();
    return { mime: f.mime, stream: this.storage.read(f.storageKey) };
  }

  // ---------- Portal ----------

  /** Kişinin görebileceği teklifler: kapsamındaki binalar; cari düzeyi yöneticisi binasız (cari geneli) teklifleri de. */
  private async portalWhere(tx: Tx, auth: AuthContext): Promise<Prisma.QuoteWhereInput> {
    const { buildingIds } = await this.portal.scope(tx, auth.userId);
    const own = await tx.roleAssignment.findMany({ where: { userId: auth.userId, scopeType: 'CUSTOMER', role: { side: 'CUSTOMER', archivedAt: null } }, select: { scopeId: true, role: { select: { systemKey: true } } } });
    // Yönetim şirketi (ADR-0013): şirket yöneticisi, yönettiği binaların binasız (cari geneli) tekliflerini de görür.
    const customerIds = [...new Set([...own.map((a) => a.scopeId!), ...(await withManagedCustomers(tx, own.filter((a) => a.role.systemKey === MANAGEMENT_ROLE_KEY).map((a) => a.scopeId!)))])];
    return {
      status: { in: [...PORTAL_STATUSES] },
      deletedAt: null,
      OR: [{ buildingId: { in: buildingIds } }, { buildingId: null, customerId: { in: customerIds } }],
    };
  }

  portalList(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const day = today();
      const rows = await tx.quote.findMany({ where: await this.portalWhere(tx, auth), select: quoteSelect, orderBy: [{ sentAt: 'desc' }, { id: 'desc' }], take: LIST_CAP.portalQuotes });
      return rows.map((q) => {
        const { lines: _l, terms: _t, en81Items: _e, customerTasks: _c, ...rest } = portalView(q, day);
        return rest;
      });
    });
  }

  /** Kapsam dışı kayıt 404 (varlığı bile sızmaz). */
  async portalGet(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const q = await tx.quote.findFirst({ where: { id, ...(await this.portalWhere(tx, auth)) }, select: quoteSelect });
      if (!q) throw Errors.notFound();
      return portalView(q, today());
    });
  }

  /** Bina yöneticisinin portaldan onay/reddi: yalnızca gönderilmiş ve süresi geçmemiş teklif; kim, ne zaman, hangi cihaz kaydedilir. */
  async portalDecide(auth: AuthContext, id: string, approve: boolean, reason: string, meta: { ip: string; userAgent: string }) {
    const r = await this.prisma.tx(auth.tenantId, async (tx) => {
      const q = await tx.quote.findFirst({ where: { id, ...(await this.portalWhere(tx, auth)) }, select: quoteSelect });
      if (!q) throw Errors.notFound();
      if (q.status !== 'SENT') throw Errors.conflict('QUOTE_NOT_SENT');
      if (!q.validUntil || dayText(q.validUntil) < today()) throw Errors.conflict('QUOTE_EXPIRED');
      const status = approve ? 'APPROVED' : 'REJECTED';
      const { count } = await tx.quote.updateMany({
        where: { id, status: 'SENT' },
        data: {
          status,
          decisionSource: 'PORTAL',
          decisionChannel: null,
          decidedById: auth.userId,
          decidedAt: new Date(),
          decisionNote: approve ? '' : reason,
          decisionUserAgent: meta.userAgent,
          decisionIp: meta.ip,
          version: { increment: 1 },
        },
      });
      if (!count) throw Errors.conflict('QUOTE_NOT_SENT');
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: approve ? 'quote.approve' : 'quote.reject',
        entityType: 'quote',
        entityId: id,
        before: { status: 'SENT' },
        after: { status, source: 'PORTAL', reason: approve ? undefined : reason, userAgent: meta.userAgent },
        ip: meta.ip,
      });
      if (approve && q.workOrderId) await applyApprovedExtraQuote(tx, this.audit, { tenantId: auth.tenantId, userId: auth.userId, ip: meta.ip }, id);
      // Ek istekler 1: talep onaylandı/reddedildi → teknisyene bildirim, ofis şeridi ve arıza rozeti kalkar (aynı işlemde).
      await onQuoteEvent(tx, this.audit, { tenantId: auth.tenantId, userId: auth.userId, ip: meta.ip }, id, { type: approve ? 'APPROVED' : 'REJECTED' });
      if (approve && !q.workOrderId) await this.approved(tx, { tenantId: auth.tenantId, userId: auth.userId, ip: meta.ip, source: 'PORTAL' }, id);
      const office = await usersWithPermission(tx, 'quote.send');
      await notifyUsers(tx, auth.tenantId, [q.createdBy.id, ...office], 'quote.decided', {
        quoteId: id,
        number: quoteNumber(q),
        customer: q.customer.name,
        decision: status,
      });
      return portalView(await tx.quote.findUniqueOrThrow({ where: { id }, select: quoteSelect }), today());
    });
    return r;
  }

  // ---------- Günlük tarama ----------

  /**
   * Geçerlilik tarihi geçen gönderilmiş teklifler "süresi doldu" olur; gönderimden ayardaki gün kadar sonra
   * cevapsız teklif için hazırlayana ve gönderme yetkililerine bir kez hatırlatma gider.
   */
  async dailyScan(now = new Date()) {
    const result = { expired: 0, reminded: 0, renewalDrafts: 0 };
    const day = istanbulDate(now);
    const tenants = await this.prisma.client.tenant.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
    for (const t of tenants) try {
      const cfg = await this.settings.quoteSettings(t.id);
      await this.prisma.tx(t.id, async (tx) => {
        const expired = await tx.quote.findMany({ where: { status: 'SENT', validUntil: { lt: toDay(day) } }, select: { id: true, number: true, revision: true, validUntil: true } });
        for (const q of expired) {
          const { count } = await tx.quote.updateMany({ where: { id: q.id, status: 'SENT' }, data: { status: 'EXPIRED', version: { increment: 1 } } });
          if (!count) continue;
          await this.audit.log(tx, { tenantId: t.id, action: 'quote.expire', entityType: 'quote', entityId: q.id, after: { number: q.number, revision: q.revision, validUntil: dayText(q.validUntil!) } });
          result.expired++;
        }
        const due = await tx.quote.findMany({
          where: { status: 'SENT', reminderSentAt: null, sentAt: { lte: new Date(now.getTime() - cfg.reminderDays * 86_400_000) } },
          select: { id: true, number: true, revision: true, sentAt: true, createdById: true, customer: { select: { name: true } } },
        });
        if (!due.length) return;
        const office = await usersWithPermission(tx, 'quote.send');
        for (const q of due) {
          await tx.quote.update({ where: { id: q.id }, data: { reminderSentAt: now } });
          await notifyUsers(tx, t.id, [q.createdById, ...office], 'quote.reminder', { quoteId: q.id, number: quoteNumber(q), customer: q.customer.name, days: cfg.reminderDays });
          result.reminded++;
        }
      });
      result.renewalDrafts += await this.autoRenewalDrafts(t.id, now);
    } catch (e) {
      tenantScanFailed('quotes', t.id, e);
    }
    return result;
  }
}

const quoteNumber = (q: { number: string; revision: number }) => (q.revision ? `${q.number} / Rev.${q.revision}` : q.number);

/** İmzalı onay belgesi: fotoğraf (PNG/JPEG/WEBP) veya PDF, en fazla 10 MB; içerik imzası denetlenir. */
function assertDecisionFile(f: UploadedFile) {
  const isPdf = f.mimetype === 'application/pdf' && f.buffer.subarray(0, 5).toString() === '%PDF-';
  const isImage = Boolean(IMAGE_TYPES[f.mimetype]) && matchesImageSignature(f.buffer, f.mimetype);
  if (!isPdf && !isImage) throw Errors.badRequest('INVALID_FILE_TYPE');
  if (f.size > DECISION_FILE_MAX) throw new AppError(HttpStatus.BAD_REQUEST, 'FILE_TOO_LARGE');
}
