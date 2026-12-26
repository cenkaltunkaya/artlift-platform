import { alreadyDeleted, deleteStamp, deletedInfo, notDeletable, notDeleted, RESTORE_STAMP } from '../common/deletion.js';
import { HttpStatus, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';
import {
  addDays,
  addendumSchema,
  daysBetween,
  addStepSchema,
  completeWorkOrderSchema,
  arrivalSchema,
  createFromQuoteSchema,
  createWorkOrderSchema,
  addMonths,
  customerTaskMarkSchema,
  deliverSchema,
  dispatchSchema,
  extraQuoteSchema,
  extraWorkSchema,
  formatElevatorCode,
  holdSchema,
  inspectionAnswersSchema,
  inspectionItemsFor,
  istanbulDate,
  markStepSchema,
  notifiedBodySchema,
  planWorkOrderSchema,
  searchKey,
  STEP_PHOTO_MAX,
  WORK_ORDER_PREFIX,
  WORK_ORDER_SEQUENCE,
  workOrderListSchema,
  workOrderUsageSchema,
  postponeRange,
  postponeWorkOrderSchema,
  WORK_ORDER_ENDING_DAYS,
  type DriveType,
  type WorkOrderSection,
  type WorkOrderType,
  WORK_ORDER_CANCELLED_NOTIFICATION,
  WORK_ORDER_REMOVED_NOTIFICATION,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { nextDocumentNumber, reserveSequence } from '../db/document-sequence.js';
import { AppError, Errors } from '../common/errors.js';
import { IMAGE_TYPES, matchesImageSignature, type UploadedFile } from '../common/images.js';
import { toPage } from '../common/pagination.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { StorageService } from '../storage/storage.service.js';
import { StockService } from '../stock/stock.service.js';
import { QuoteService } from '../quotes/quote.service.js';
import { PortalService } from '../portal/portal.service.js';
import { ManagerNotifyService } from '../field/manager-notify.service.js';
import { AccountService } from '../account/account.service.js';
import { assertStartAllowed, checkSite, fieldLocation, locationData } from '../field/site-check.js';
import { assertManagerInformed, FILE_MAX_BYTES, newPublicToken, storeUpload } from '../field/uploads.js';
import { staffWhere } from '../oncall/oncall.service.js';
import { ELEVATOR_SEQUENCE } from '../registry/elevators.service.js';
import { elevatorSearch } from '../registry/views.js';
import { defaultDepot } from '../stock/depots.service.js';
import { postMovement, type LedgerLine } from '../stock/ledger.js';
import { dayOrNull, dayText, moneyText, notifyUsers, toDay, today, usersWithPermission } from '../contracts/common.js';
import { Prisma } from '../generated/prisma/client.js';
import { upsertQuoted } from './extra-quote.js';
import { InspectionService } from '../inspections/inspection.service.js';
import {
  detailSelect,
  entrySelect,
  inspectionView,
  isOverdue,
  listSelect,
  listView,
  materialView,
  OPEN_STATUSES,
  stepCounts,
  type DetailRow,
  type InspectionAnswer,
} from './views.js';
import { inStaffReminderWindow } from '../common/reminder-window.js';
import { registerJob, trackJob, tenantScanFailed } from '../common/job-heartbeat.js';
import { redElevators, redLabelSummary } from '../inspections/red-label.js';

/** Kırmızı etiket süresi yalnız süren revizyonda izlenir (docs/01 "Kırmızı etiket 60 gün takibi"). */
const tracksRedLabel = (w: { type: string; status: string }) => w.type === 'REVISION' && !['COMPLETED', 'DELIVERED', 'CANCELLED'].includes(w.status);

type ListQuery = z.output<typeof workOrderListSchema>;
type FromQuoteInput = z.output<typeof createFromQuoteSchema>;
type CreateInput = z.output<typeof createWorkOrderSchema>;
type PlanInput = z.output<typeof planWorkOrderSchema>;
type StepInput = z.output<typeof markStepSchema>;
type CompleteInput = z.output<typeof completeWorkOrderSchema>;
type ArrivalInput = z.output<typeof arrivalSchema>;
type HoldInput = z.output<typeof holdSchema>;
type UsageInput = z.output<typeof workOrderUsageSchema>;
type DispatchInput = z.output<typeof dispatchSchema>;
type DeliverInput = z.output<typeof deliverSchema>;

const has = (auth: AuthContext, p: string) => auth.permissions.has(p);
const dec = (v: string | number) => new Prisma.Decimal(String(v));
/** Bir kaydın sahada yapılan işlemleri (adım, varış, malzeme...) kapanmış iş emrinde yapılamaz. */
const FIELD_OPEN = ['TO_PLAN', 'PLANNED', 'IN_PROGRESS', 'ON_HOLD'];

/** Telefonun bildirdiği an: gelecekte olamaz, iş emrinin açılışından önce olamaz. */
const clampAt = (claimed: string | undefined, floor: Date, now = new Date()) =>
  claimed ? new Date(Math.min(now.getTime(), Math.max(new Date(claimed).getTime(), floor.getTime()))) : now;

const isUniqueClientId = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' && JSON.stringify(e.meta ?? {}).includes('client_id');
/** Aynı iş emrine eşzamanlı iki "muayene başlat": tekil `work_order_id` ikincisini reddeder. */
const isUniqueInspection = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' && JSON.stringify(e.meta ?? {}).includes('work_order_id');

/** Fotoğraflar: en fazla 5, tür ve boyut denetimi. */
function assertPhotos(files: UploadedFile[], max = STEP_PHOTO_MAX) {
  if (files.length > max) throw Errors.badRequest('TOO_MANY_PHOTOS', { max });
  for (const f of files) {
    if (!IMAGE_TYPES[f.mimetype] || !matchesImageSignature(f.buffer, f.mimetype)) throw Errors.badRequest('INVALID_FILE_TYPE');
    if (f.size > FILE_MAX_BYTES) throw Errors.badRequest('FILE_TOO_LARGE');
  }
}

/**
 * Aktif şantiyeler bölümleri (docs/01 "Aktif şantiyeler"): bitişi yaklaşanlar (bitişine 10 günden az kalan ya da geçmiş açık
 * işler), başlamış (başlangıç günü gelmiş; tamamlanıp teslim bekleyen dahil), planlanacak ve ileri tarihli işler.
 */
export function sectionWhere(section: WorkOrderSection, day: string): Prisma.WorkOrderWhereInput {
  const endingLimit = toDay(addDays(day, WORK_ORDER_ENDING_DAYS));
  // Bir iş genel bakışta tek bölümde görünür: bitişi yaklaşan açık iş diğer bölümlerde tekrar edilmez.
  const notEnding: Prisma.WorkOrderWhereInput = { OR: [{ status: 'COMPLETED' }, { plannedEnd: null }, { plannedEnd: { gte: endingLimit } }] };
  switch (section) {
    case 'ending':
      return { status: { in: [...OPEN_STATUSES] }, plannedEnd: { lt: endingLimit } };
    case 'started':
      return { status: { in: ['PLANNED', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED'] }, plannedStart: { lte: toDay(day) }, ...notEnding };
    case 'to_plan':
      return { status: 'TO_PLAN', ...notEnding };
    case 'upcoming':
      return { status: { in: ['PLANNED', 'ON_HOLD'] }, plannedStart: { gt: toDay(day) }, ...notEnding };
  }
}

function sectionOrder(section: WorkOrderSection | undefined): Prisma.WorkOrderOrderByWithRelationInput[] {
  const tail: Prisma.WorkOrderOrderByWithRelationInput[] = [{ createdAt: 'asc' }, { id: 'asc' }];
  if (section === 'ending') return [{ plannedEnd: 'asc' }, { priority: 'asc' }, ...tail];
  if (section) return [{ priority: 'asc' }, { plannedStart: { sort: 'asc', nulls: 'last' } }, ...tail];
  return [{ plannedStart: { sort: 'asc', nulls: 'last' } }, ...tail];
}

/** Teklif onayıyla kendiliğinden açıldı (kim onayladı; `backfill`: eski onaylı tekliften bir kerelik). */
type AutoOpen = { auto: 'OFFICE' | 'PORTAL'; approverId: string; backfill?: true };

interface Access {
  /** Ofis okuma (workorder.read/manage) */
  office: boolean;
  manage: boolean;
  member: boolean;
  responsible: boolean;
  /** Sahada işlem: ofis yönetimi veya ekipteki teknisyen */
  field: boolean;
  /** Tamamlama ve teslim: workorder.deliver veya sorumlu teknisyen */
  deliver: boolean;
  viewCost: boolean;
  /** Depodan malzeme sevki/iadesi: workorder.manage ya da ofis okuması + workorder.dispatch (depo görevlisi) */
  dispatch: boolean;
}

@Injectable()
export class WorkOrderService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('İş emri');
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly storage: StorageService,
    private readonly stock: StockService,
    private readonly quotes: QuoteService,
    private readonly portal: PortalService,
    private readonly notify: ManagerNotifyService,
    private readonly inspections: InspectionService,
    private readonly account: AccountService,
  ) {
    // 24.12.2026: onaylanan revizyon/montaj teklifinden kendiliğinden "Planlanacak" şantiye.
    this.quotes.onApproved((tx, ctx, quoteId) => this.autoOpenOnApproval(tx, ctx, quoteId));
  }

  /** Hatırlatma ve uyarı taraması saatte bir (tekrar çalıştırmak güvenli; testte kapalı, elle çağrılır). */
  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    registerJob('work_orders', 60 * 60_000, 30_000);
    // 24.12.2026: eski onaylı revizyon/montaj teklifleri bir kerelik iş emrine (firma başına işaretli; tekrar güvenli).
    setTimeout(() => void this.backfillApprovedQuotes().catch((e) => this.logger.error(e)), 15_000).unref();
    const run = () => void trackJob('work_orders', () => this.scheduledScan()).catch((e) => this.logger.error(e));
    setTimeout(run, 30_000).unref();
    this.timer = setInterval(run, 60 * 60_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** İşlem; veritabanı tetikleyicisinin "teslim edildi" reddi 409'a çevrilir. */
  private async run<T>(tenantId: string, fn: (tx: Tx) => Promise<T>, timeoutMs = 30_000): Promise<T> {
    try {
      return await this.prisma.tx(tenantId, fn, { timeoutMs });
    } catch (e) {
      if (e instanceof Error && !(e instanceof AppError) && e.message.includes('WORK_ORDER_DELIVERED')) throw Errors.conflict('WORK_ORDER_DELIVERED');
      throw e;
    }
  }

  // ---------- Erişim ----------

  private assertAnyAccess(auth: AuthContext) {
    if (!has(auth, 'workorder.read') && !has(auth, 'workorder.manage') && !has(auth, 'workorder.perform')) throw Errors.forbidden();
  }

  /** İş emri + erişim. Ekipte olmayan teknisyen kaydın varlığını bile öğrenmez (404). */
  private async loadWithAccess(tx: Tx, auth: AuthContext, id: string): Promise<{ w: DetailRow; access: Access }> {
    this.assertAnyAccess(auth);
    const w = await tx.workOrder.findUnique({ where: { id }, select: detailSelect });
    if (!w) throw Errors.notFound();
    const office = has(auth, 'workorder.read') || has(auth, 'workorder.manage');
    const member = w.members.some((m) => m.userId === auth.userId);
    const perform = has(auth, 'workorder.perform');
    if (!office && !(perform && member)) throw Errors.notFound();
    const responsible = w.responsibleId === auth.userId;
    return {
      w,
      access: {
        office,
        manage: has(auth, 'workorder.manage'),
        member,
        responsible,
        field: has(auth, 'workorder.manage') || (perform && member),
        deliver: has(auth, 'workorder.deliver') || (perform && responsible),
        viewCost: has(auth, 'workorder.view_cost'),
        dispatch: has(auth, 'workorder.manage') || (office && has(auth, 'workorder.dispatch')),
      },
    };
  }

  private assertStatus(w: { status: string }, allowed: string[]) {
    if (allowed.includes(w.status)) return;
    if (w.status === 'DELIVERED') throw Errors.conflict('WORK_ORDER_DELIVERED');
    if (w.status === 'CANCELLED') throw Errors.conflict('WORK_ORDER_CANCELLED');
    if (w.status === 'COMPLETED') throw Errors.conflict('WORK_ORDER_COMPLETED');
    throw Errors.conflict('WORK_ORDER_INVALID_STATUS');
  }

  /** Çevrimdışı kuyruktan tekrar gelen kayıt: aynı istemci kimliği bu iş emrinde varsa yeniden yazılmaz. */
  private async seen(tx: Tx, workOrderId: string, clientId: string | undefined) {
    if (!clientId) return null;
    const e = await tx.workOrderEntry.findFirst({ where: { clientId }, select: { id: true, workOrderId: true } });
    if (e && e.workOrderId !== workOrderId) throw Errors.conflict('DUPLICATE_CLIENT_ID');
    return e;
  }

  // ---------- Okuma ----------

  async list(auth: AuthContext, q: ListQuery) {
    this.assertAnyAccess(auth);
    const office = has(auth, 'workorder.read') || has(auth, 'workorder.manage');
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const day = today();
      const where: Prisma.WorkOrderWhereInput = { deletedAt: null };
      if (q.status) where.status = q.status;
      else if (q.view === 'open') where.status = { in: [...OPEN_STATUSES, 'COMPLETED'] };
      else if (q.view === 'active') where.status = { in: [...OPEN_STATUSES] };
      else if (q.view === 'done') where.status = { in: ['COMPLETED', 'DELIVERED'] };
      // Aktif şantiyeler bölümleri (24.12.2026). Bölüm durum süzgecinin üstüne yazar.
      if (q.section) Object.assign(where, sectionWhere(q.section, day));
      if (q.priority) where.priority = q.priority;
      if (q.type) where.type = q.type;
      if (q.responsibleId) where.responsibleId = q.responsibleId;
      if (q.holdReason) Object.assign(where, { status: 'ON_HOLD', holdReason: q.holdReason });
      if (q.overdue) Object.assign(where, { status: { in: [...OPEN_STATUSES] }, plannedEnd: { lt: toDay(day) } });
      if (q.customerId) where.customerId = q.customerId;
      if (q.buildingId) where.buildingId = q.buildingId;
      if (q.elevatorId) where.elevatorIds = { has: q.elevatorId };
      // Teknisyen yalnızca ekibinde olduğu iş emirlerini görür.
      if (!office) where.members = { some: { userId: auth.userId, removedAt: null } };
      if (q.q) {
        const words = searchKey(q.q).split(' ').filter(Boolean);
        where.AND = words.map((w) => ({
          OR: [{ number: { contains: w, mode: 'insensitive' } }, { title: { contains: w, mode: 'insensitive' } }, { customer: { search: { contains: w } } }, { building: { search: { contains: w } } }],
        }));
      }
      const rows = await tx.workOrder.findMany({
        where,
        select: listSelect,
        orderBy: sectionOrder(q.section),
        take: q.limit + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      });
      const page = toPage(rows, q.limit);
      const elevators = await this.elevatorMap(tx, page.items.flatMap((r) => r.elevatorIds));
      const red = await redElevators(tx, page.items.filter(tracksRedLabel).flatMap((r) => r.elevatorIds));
      const withCost = has(auth, 'workorder.view_cost');
      const counts: Record<string, number> = {};
      if (office) {
        // Sekme sayıları seçili iş türüne uyar: "Montaj" seçiliyken yalnız montajlar sayılır (canlı deneme 26.12.2026).
        const scope: Prisma.WorkOrderWhereInput = { deletedAt: null, ...(q.type ? { type: q.type } : {}) };
        const g = await tx.workOrder.groupBy({ by: ['status'], where: scope, _count: { _all: true } });
        for (const r of g) counts[r.status] = r._count._all;
        counts.OVERDUE = await tx.workOrder.count({ where: { ...scope, status: { in: [...OPEN_STATUSES] }, plannedEnd: { lt: toDay(day) } } });
      }
      // Bölüm görünümünde toplam (ana sayfa kartı ve "Tümünü göster" için; kapsam süzgeci dahil).
      const total = q.section ? await tx.workOrder.count({ where }) : undefined;
      const missing = await this.materialMissingIds(tx, page.items.filter((r) => OPEN_STATUSES.includes(r.status as (typeof OPEN_STATUSES)[number])).map((r) => r.id));
      return { ...page, items: page.items.map((r) => ({ ...listView(r, withCost, day, elevators, missing.has(r.id)), redLabel: tracksRedLabel(r) ? redLabelSummary(r.elevatorIds, red, day) : null })), counts, ...(total === undefined ? {} : { total }) };
    });
  }

  /**
   * Listedeki açık iş emirlerinden malzemesi eksik olanlar; tek sorgu. Hesap views.materialView ile aynı:
   * eksik = max(0, teklifteki − işte olan − araçtan kullanılan) − max(0, merkez depodaki) > 0.
   */
  private async materialMissingIds(tx: Tx, ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const depot = await defaultDepot(tx);
    const rows = await tx.$queryRaw<{ work_order_id: string }[]>`
      SELECT DISTINCT wm.work_order_id
      FROM work_order_material wm
      LEFT JOIN stock_balance b ON b.material_id = wm.material_id AND b.depot_id = ${depot?.id ?? null}::uuid
      WHERE wm.work_order_id = ANY(${ids}::uuid[])
        AND greatest(wm.quoted_qty - (wm.dispatched_qty - wm.returned_qty) - wm.vehicle_used_qty, 0) - greatest(coalesce(b.quantity, 0), 0) > 0`;
    return new Set(rows.map((r) => r.work_order_id));
  }

  private async elevatorMap(tx: Tx, ids: string[]) {
    if (!ids.length) return new Map<string, { id: string; code: string; name: string }>();
    const rows = await tx.elevator.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, code: true, name: true } });
    return new Map(rows.map((r) => [r.id, r]));
  }

  get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const { w, access } = await this.loadWithAccess(tx, auth, id);
      return this.detail(tx, w, access);
    });
  }

  private async centralBalances(tx: Tx, materialIds: string[]) {
    const depot = await defaultDepot(tx);
    if (!depot || !materialIds.length) return new Map<string, Prisma.Decimal>();
    const rows = await tx.stockBalance.findMany({ where: { depotId: depot.id, materialId: { in: materialIds } }, select: { materialId: true, quantity: true } });
    return new Map(rows.map((r) => [r.materialId, r.quantity]));
  }

  private async materialsOf(tx: Tx, w: Pick<DetailRow, 'status' | 'materials'>, withCost: boolean) {
    const central = await this.centralBalances(tx, w.materials.map((m) => m.materialId));
    const open = OPEN_STATUSES.includes(w.status as (typeof OPEN_STATUSES)[number]);
    return w.materials.map((m) => materialView(m, central.get(m.materialId) ?? new Prisma.Decimal(0), open, withCost));
  }

  /** Ofis ve ekip ayrıntısı. Maliyet yalnızca workorder.view_cost ile; iç notlar yalnızca personel yanıtındadır. */
  private async detail(tx: Tx, w: DetailRow, access: Access) {
    const day = today();
    const elevators = await tx.elevator.findMany({
      where: { id: { in: w.elevatorIds } },
      select: { id: true, code: true, name: true, type: true, driveType: true, lifecycle: true, warrantyUntil: true, lastRevisionAt: true, archivedAt: true },
    });
    const entries = await tx.workOrderEntry.findMany({ where: { workOrderId: w.id }, select: entrySelect, orderBy: { createdAt: 'desc' }, take: 300 });
    const materials = await this.materialsOf(tx, w, access.viewCost);
    const userIds = [w.completedById, w.deliveredById, w.ackById, w.inspection?.overrideById].filter((x): x is string => Boolean(x));
    const users = new Map(
      (await tx.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true } })).map((u) => [u.id, u]),
    );
    const byId = (id: string | null | undefined) => (id ? (users.get(id) ?? null) : null);
    const inspection = inspectionView(w);
    const base = {
      id: w.id,
      number: w.number,
      type: w.type,
      status: w.status,
      priority: w.priority,
      holdReason: w.holdReason,
      holdNote: w.holdNote,
      heldAt: w.heldAt,
      title: w.title,
      reason: w.reason,
      customer: { id: w.customer.id, name: w.customer.name, status: w.customer.status },
      building: {
        id: w.building.id,
        name: w.building.name,
        address: w.building.address,
        district: w.building.district,
        city: w.building.city,
        latitude: w.building.latitude === null ? null : Number(w.building.latitude),
        longitude: w.building.longitude === null ? null : Number(w.building.longitude),
        managerName: w.building.managerName,
        managerPhone: w.building.managerPhone,
      },
      elevators: elevators.map((e) => ({ ...e, warrantyUntil: dayOrNull(e.warrantyUntil), lastRevisionAt: dayOrNull(e.lastRevisionAt) })),
      redLabel: tracksRedLabel(w) ? redLabelSummary(w.elevatorIds, await redElevators(tx, w.elevatorIds), day) : null,
      createdElevatorId: w.createdElevatorId,
      quote: w.quote ? { id: w.quote.id, number: w.quote.number, revision: w.quote.revision } : null,
      extraQuotes: w.extraQuotes.map((q) => ({ id: q.id, number: q.number, revision: q.revision, status: q.status, type: q.type })),
      maintenanceQuoteId: w.maintenanceQuoteId,
      responsible: w.responsible,
      members: w.members.map((m) => ({ id: m.id, role: m.role, user: m.user })),
      plannedStart: dayOrNull(w.plannedStart),
      plannedEnd: dayOrNull(w.plannedEnd),
      overdue: isOverdue(w, day),
      startedAt: w.startedAt,
      completedAt: w.completedAt,
      completedBy: byId(w.completedById),
      stepCounts: stepCounts(w.steps),
      steps: w.steps,
      customerTasks: w.customerTasks.map(({ doneById, ...t }) => ({ ...t, doneBy: byId(doneById) })),
      materials,
      materialMissing: materials.some((m) => m.missing > 0),
      inspection: inspection ? { ...inspection, override: inspection.override ? { ...inspection.override, by: byId(inspection.override.byId) } : null } : null,
      inspectionRequired: w.type === 'INSTALLATION',
      delivery: w.deliveredAt
        ? {
            deliveredAt: w.deliveredAt,
            deliveredBy: byId(w.deliveredById),
            receiverName: w.receiverName,
            signed: Boolean(w.signatureFileId),
            signatureFileId: w.signatureFileId,
            signatureMissingReason: w.signatureMissingReason,
            managerInformed: w.managerInformed,
            managerSmsAt: w.managerSmsAt,
            note: w.deliveryNote,
            warrantyUntil: dayOrNull(w.warrantyUntil),
            ack: w.ackAt ? { at: w.ackAt, by: byId(w.ackById) } : null,
          }
        : null,
      billingStatus: w.billingStatus,
      cancelledAt: w.cancelledAt,
      cancelReason: w.cancelReason,
      ...(await deletedInfo(tx, w)),
      entries: entries.map((e) => ({ ...e, data: entryData(e.kind, e.data) })),
      permissions: { field: access.field, manage: access.manage, deliver: access.deliver, responsible: access.responsible, dispatch: access.dispatch },
      createdBy: w.createdBy,
      createdAt: w.createdAt,
      updatedAt: w.updatedAt,
      version: w.version,
    };
    if (!access.viewCost) return base;
    const materialCost = materials.reduce((s, m) => ('cost' in m && m.cost ? s.plus(m.cost) : s), new Prisma.Decimal(0));
    const extra = w.extraQuotes.filter((q) => q.status === 'CONVERTED' || q.status === 'APPROVED').reduce((s, q) => s.plus(q.netTotal), new Prisma.Decimal(0));
    // Aşama 12: iş emrine bağlanan onaylı harcamalar (malzeme alımı vb.) ve işçilik günü (varış kaydı olan her personel
    // için o gün 1 adam-gün; saat ücreti girilmez).
    const expenses = await tx.expense.aggregate({ where: { refType: 'WORK_ORDER', refId: w.id, status: 'APPROVED', deletedAt: null }, _sum: { amount: true } });
    const labor = await tx.$queryRaw<{ n: number }[]>`
      SELECT count(DISTINCT (created_by_id, (occurred_at AT TIME ZONE 'Europe/Istanbul')::date))::int AS n
      FROM work_order_entry WHERE work_order_id = ${w.id}::uuid AND kind = 'ARRIVAL'`;
    return {
      ...base,
      costs: {
        expenseTotal: (expenses._sum.amount ?? new Prisma.Decimal(0)).toFixed(2),
        laborDays: labor[0]?.n ?? 0,
        quoteNetTotal: w.quote ? moneyText(w.quote.netTotal) : null,
        quoteCostTotal: w.quote ? moneyText(w.quote.costTotal) : null,
        extraQuotesNetTotal: extra.toFixed(2),
        materialCost: materialCost.toFixed(2),
        outOfQuoteMaterialCost: materials
          .filter((m) => m.outOfQuote)
          .reduce((s, m) => ('cost' in m && m.cost ? s.plus(m.cost) : s), new Prisma.Decimal(0))
          .toFixed(2),
      },
    };
  }

  private async reload(tx: Tx, auth: AuthContext, id: string) {
    const { w, access } = await this.loadWithAccess(tx, auth, id);
    return this.detail(tx, w, access);
  }

  // ---------- Açma ----------

  /**
   * Onaylı revizyon/montaj teklifinden iş emri (bir kez). Teklif "İşe dönüştü" olur. Aday carinin teklifinde önce
   * "Müşteriye dönüştür" istenir. Montajda asansör "Montajda" açılır (QR kodu o anda verilir).
   */
  createFromQuote(auth: AuthContext, quoteId: string, input: FromQuoteInput, ip: string) {
    return this.run(auth.tenantId, async (tx) => {
      const id = await this.openFromQuoteInTx(tx, auth, quoteId, input, ip);
      return this.reload(tx, auth, id);
    });
  }

  /**
   * Teklif onayında kendiliğinden şantiye (24.12.2026, docs/01 "Aktif şantiyeler"): onaylanan revizyon/montaj teklifi aynı
   * işlemde "Planlanacak" iş emri açar. Açılamıyorsa (aday cari, binasız teklif, revizyonda aktif asansör yok…) onay
   * etkilenmez: değişiklikler kayıt noktasına geri alınır ve teklif "İş emri bekliyor" listesinde kalır. Portal onayında
   * açan olarak teklifi hazırlayan personel yazılır. Dönen: açılan iş emrinin kimliği ya da null.
   */
  async autoOpenOnApproval(
    tx: Tx,
    ctx: { tenantId: string; userId: string; ip?: string; source: 'OFFICE' | 'PORTAL'; backfill?: boolean },
    quoteId: string,
  ): Promise<string | null> {
    const q = await tx.quote.findUnique({
      where: { id: quoteId },
      select: { type: true, status: true, workOrderId: true, buildingId: true, createdById: true, customer: { select: { status: true } } },
    });
    if (!q || q.status !== 'APPROVED' || q.workOrderId || (q.type !== 'REVISION' && q.type !== 'INSTALLATION')) return null;
    // Bilinen engeller: sessizce bugünkü listeye bırakılır.
    if (q.customer.status === 'PROSPECT' || !q.buildingId) return null;
    const creatorId = ctx.source === 'PORTAL' ? q.createdById : ctx.userId;
    const auth = { tenantId: ctx.tenantId, userId: creatorId } as AuthContext;
    await tx.$executeRawUnsafe('SAVEPOINT work_order_auto_open');
    try {
      const id = await this.openFromQuoteInTx(tx, auth, quoteId, {}, ctx.ip ?? '', { auto: ctx.source, approverId: ctx.userId, ...(ctx.backfill ? { backfill: true as const } : {}) });
      await tx.$executeRawUnsafe('RELEASE SAVEPOINT work_order_auto_open');
      return id;
    } catch (e) {
      await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT work_order_auto_open');
      if (!(e instanceof AppError)) this.logger.error(e);
      return null;
    }
  }

  /**
   * Eski onaylı teklifler (24.12.2026 Cenk onayı, docs/01 "Aktif şantiyeler"): kendiliğinden açılma kuralından önce
   * onaylanmış, iş emri açılmamış revizyon/montaj teklifleri bir kerelik aynı kuralla (`autoOpenOnApproval`) "Planlanacak"
   * iş emrine çevrilir. Belge numarası, adımlar ve montaj asansörü uygulama kodunda üretildiği için SQL migration yerine
   * açılışta çalışan görev. Firma başına ayrı işlem + danışma kilidi (aynı anda iki örnek çalışırsa biri atlar); bitince
   * `workorder.backfill_approved` işlem kaydı firmanın işaretidir, sonraki açılışlarda o firma atlanır. Açılamayan teklif
   * (aday cari, binasız…) "İş emri bekliyor"da kalır. Dönen: firma başına açılan/atlanan sayılar.
   */
  async backfillApprovedQuotes(): Promise<{ tenantId: string; opened: number; skipped: number }[]> {
    const tenants = await this.prisma.client.tenant.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
    const out: { tenantId: string; opened: number; skipped: number }[] = [];
    for (const t of tenants) try {
      const r = await this.run(
        t.id,
        async (tx) => {
          const [lock] = await tx.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext('workorder_backfill'), hashtext(${t.id})) AS ok`;
          if (!lock?.ok) return null;
          const done = await tx.auditLog.findFirst({ where: { action: 'workorder.backfill_approved', entityType: 'tenant', entityId: t.id }, select: { id: true } });
          if (done) return null;
          const quotes = await tx.quote.findMany({
            where: { status: 'APPROVED', type: { in: ['REVISION', 'INSTALLATION'] }, workOrderId: null, deletedAt: null, customer: { archivedAt: null } },
            select: { id: true, decidedById: true, createdById: true, decisionSource: true },
            orderBy: [{ decidedAt: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }],
          });
          const opened: string[] = [];
          for (const q of quotes) {
            const id = await this.autoOpenOnApproval(
              tx,
              { tenantId: t.id, userId: q.decidedById ?? q.createdById, source: q.decisionSource === 'PORTAL' ? 'PORTAL' : 'OFFICE', backfill: true },
              q.id,
            );
            if (id) opened.push(id);
          }
          await this.audit.log(tx, {
            tenantId: t.id,
            userId: null,
            action: 'workorder.backfill_approved',
            entityType: 'tenant',
            entityId: t.id,
            after: { opened: opened.length, skipped: quotes.length - opened.length, workOrderIds: opened },
          });
          return { tenantId: t.id, opened: opened.length, skipped: quotes.length - opened.length };
        },
        300_000,
      );
      if (r) {
        out.push(r);
        if (r.opened || r.skipped) this.logger.log(`Eski onaylı teklifler: ${r.opened} iş emri açıldı, ${r.skipped} teklif bekliyor (firma ${r.tenantId})`);
      }
    } catch (e) {
      tenantScanFailed('work_orders', t.id, e);
    }
    return out;
  }

  private async openFromQuoteInTx(tx: Tx, auth: AuthContext, quoteId: string, input: FromQuoteInput, ip: string, auto?: AutoOpen) {
    const q = await tx.quote.findUnique({
      where: { id: quoteId },
      select: {
        id: true,
        number: true,
        type: true,
        status: true,
        title: true,
        customerId: true,
        buildingId: true,
        elevatorIds: true,
        workOrderId: true,
        customer: { select: { status: true } },
        lines: { select: { materialId: true, quantity: true, unitCost: true } },
        en81Items: { select: { id: true, elevatorId: true, title: true, color: true }, orderBy: { position: 'asc' } },
        customerTasks: { select: { title: true }, orderBy: { position: 'asc' } },
      },
    });
    if (!q) throw Errors.notFound();
    if (q.workOrderId) throw Errors.conflict('QUOTE_IS_EXTRA');
    if (q.type !== 'REVISION' && q.type !== 'INSTALLATION') throw Errors.conflict('QUOTE_NOT_WORK_ORDER_TYPE');
    if (q.status === 'CONVERTED') throw Errors.conflict('QUOTE_ALREADY_CONVERTED');
    if (q.status !== 'APPROVED') throw Errors.conflict('QUOTE_NOT_APPROVED');
    if (q.customer.status === 'PROSPECT') throw Errors.conflict('CUSTOMER_IS_PROSPECT');
    // Önce teklifi kilitle: aynı anda iki istekten yalnızca biri geçer.
    const { count } = await tx.quote.updateMany({ where: { id: quoteId, status: 'APPROVED' }, data: { status: 'CONVERTED', convertedAt: new Date(), version: { increment: 1 } } });
    if (!count) throw Errors.conflict('QUOTE_ALREADY_CONVERTED');
    const buildingId = q.buildingId ?? input.buildingId;
    if (!buildingId) throw Errors.badRequest('WORK_ORDER_BUILDING_REQUIRED');
    const id = await this.insert(
      tx,
      auth,
      {
        type: q.type,
        customerId: q.customerId,
        buildingId,
        elevatorIds: q.elevatorIds,
        title: q.title,
        reason: '',
        quote: q,
        elevatorName: input.elevatorName ?? (q.title || undefined),
        driveType: input.driveType ?? null,
        auto,
      },
      ip,
    );
    await this.audit.log(tx, {
      tenantId: auth.tenantId,
      userId: auth.userId,
      action: 'quote.convert',
      entityType: 'quote',
      entityId: quoteId,
      after: { workOrderId: id, ...(auto ? { auto: auto.auto } : {}) },
      ip,
    });
    return id;
  }

  /** Teklifsiz iş emri: workorder.manage + gerekçe (ör. garanti kapsamı). */
  create(auth: AuthContext, input: CreateInput, ip: string) {
    return this.run(auth.tenantId, async (tx) => {
      const c = await tx.customer.findUnique({ where: { id: input.customerId }, select: { status: true, archivedAt: true } });
      if (!c || c.archivedAt) throw Errors.badRequest('CUSTOMER_NOT_FOUND');
      if (c.status === 'PROSPECT') throw Errors.conflict('CUSTOMER_IS_PROSPECT');
      const id = await this.insert(tx, auth, { ...input, quote: null, driveType: input.driveType ?? null }, ip);
      return this.reload(tx, auth, id);
    });
  }

  private async insert(
    tx: Tx,
    auth: AuthContext,
    d: {
      type: WorkOrderType;
      customerId: string;
      buildingId: string;
      elevatorIds: string[];
      title: string;
      reason: string;
      quote: {
        id: string;
        number: string;
        lines: { materialId: string | null; quantity: Prisma.Decimal; unitCost: Prisma.Decimal | null }[];
        en81Items: { id: string; elevatorId: string | null; title: string; color: string }[];
        customerTasks: { title: string }[];
      } | null;
      elevatorName?: string;
      driveType: DriveType | null;
      /** Teklif onayıyla kendiliğinden açıldı (kim onayladı) */
      auto?: AutoOpen;
    },
    ip: string,
  ) {
    const b = await tx.building.findUnique({ where: { id: d.buildingId }, select: { id: true, customerId: true, archivedAt: true } });
    if (!b || b.archivedAt || b.customerId !== d.customerId) throw Errors.badRequest('BUILDING_NOT_FOUND');
    const cfg = await this.settings.workOrderSettings(auth.tenantId);
    let elevatorIds = [...new Set(d.elevatorIds)];
    if (elevatorIds.length) {
      const n = await tx.elevator.count({ where: { id: { in: elevatorIds }, archivedAt: null, buildingId: d.buildingId } });
      if (n !== elevatorIds.length) throw Errors.badRequest('ELEVATOR_NOT_FOUND');
    }
    const id = uuidv7();
    let createdElevatorId: string | null = null;
    if (d.type === 'REVISION' && !elevatorIds.length) {
      // Asansör seçilmemiş revizyon teklifi: binanın aktif asansörleri.
      elevatorIds = (await tx.elevator.findMany({ where: { buildingId: d.buildingId, archivedAt: null, lifecycle: 'ACTIVE' }, select: { id: true } })).map((e) => e.id);
      if (!elevatorIds.length) throw Errors.badRequest('WORK_ORDER_ELEVATOR_REQUIRED');
    }
    if (d.type === 'INSTALLATION') {
      if (elevatorIds.length) {
        // Teklifte kaba bilgilerle açılmış asansör(ler) montaja alınır.
        await tx.elevator.updateMany({ where: { id: { in: elevatorIds } }, data: { lifecycle: 'INSTALLING', version: { increment: 1 } } });
        if (d.driveType) await tx.elevator.updateMany({ where: { id: { in: elevatorIds }, driveType: null }, data: { driveType: d.driveType } });
      } else {
        const code = formatElevatorCode(await reserveSequence(tx, auth.tenantId, ELEVATOR_SEQUENCE));
        const name = (d.elevatorName ?? '').slice(0, 200) || 'Yeni asansör';
        const e = await tx.elevator.create({
          data: { tenantId: auth.tenantId, buildingId: d.buildingId, code, name, lifecycle: 'INSTALLING', driveType: d.driveType, search: elevatorSearch({ name, code }) },
          select: { id: true, code: true },
        });
        createdElevatorId = e.id;
        elevatorIds = [e.id];
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'elevator.create', entityType: 'elevator', entityId: e.id, after: { code, name, lifecycle: 'INSTALLING', workOrderId: id }, ip });
      }
    }
    const number = await nextDocumentNumber(tx, auth.tenantId, WORK_ORDER_SEQUENCE[d.type], WORK_ORDER_PREFIX[d.type]);
    await tx.workOrder.create({
      data: {
        id,
        tenantId: auth.tenantId,
        number,
        type: d.type,
        customerId: d.customerId,
        buildingId: d.buildingId,
        elevatorIds,
        quoteId: d.quote?.id ?? null,
        title: d.title,
        reason: d.reason,
        createdElevatorId,
        createdById: auth.userId,
      },
    });
    // Adımlar: tipin şablonu + teklifte işaretlenen EN 81-20 maddeleri.
    const codes = await this.elevatorMap(tx, elevatorIds);
    const template = cfg.stepTemplates[d.type];
    const steps = [
      ...template.map((t) => ({ title: t.title, required: t.required, source: 'TEMPLATE', templateId: t.id, en81ItemId: null as string | null, elevatorId: null as string | null, color: null as string | null })),
      ...(d.quote?.en81Items ?? []).map((i) => ({
        title: i.elevatorId && elevatorIds.length > 1 ? `${codes.get(i.elevatorId)?.code ?? ''}: ${i.title}` : i.title,
        required: true,
        source: 'EN81',
        templateId: null,
        en81ItemId: i.id,
        elevatorId: i.elevatorId,
        color: i.color,
      })),
    ];
    if (steps.length) await tx.workOrderStep.createMany({ data: steps.map((s, i) => ({ id: uuidv7(), tenantId: auth.tenantId, workOrderId: id, position: i + 1, ...s })) });
    const tasks = d.quote?.customerTasks ?? [];
    if (tasks.length) await tx.workOrderCustomerTask.createMany({ data: tasks.map((t, i) => ({ id: uuidv7(), tenantId: auth.tenantId, workOrderId: id, position: i + 1, title: t.title })) });
    for (const l of d.quote?.lines ?? []) if (l.materialId) await upsertQuoted(tx, auth.tenantId, id, l.materialId, l.quantity, l.unitCost);
    await this.audit.log(tx, {
      tenantId: auth.tenantId,
      userId: auth.userId,
      action: 'workorder.create',
      entityType: 'work_order',
      entityId: id,
      after: {
        number,
        type: d.type,
        quoteId: d.quote?.id ?? null,
        reason: d.reason || undefined,
        buildingId: d.buildingId,
        elevatorIds,
        createdElevatorId,
        steps: steps.length,
        customerTasks: tasks.length,
        ...(d.auto ? { autoOnApproval: d.auto.auto, approvedById: d.auto.approverId, ...(d.auto.backfill ? { backfill: true } : {}) } : {}),
      },
      ip,
    });
    return id;
  }

  // ---------- Planlama ----------

  /** Ekip (sorumlu + yardımcılar) ve planlanan tarihler. İlk planlamada "Planlandı" olur; yeni ekip üyelerine bildirim. */
  plan(auth: AuthContext, id: string, input: PlanInput, ip: string) {
    return this.run(auth.tenantId, async (tx) => {
      const { w } = await this.loadWithAccess(tx, auth, id);
      if (w.version !== input.version) throw Errors.versionConflict();
      this.assertStatus(w, [...OPEN_STATUSES]);
      const helperIds = [...new Set(input.helperIds)].filter((u) => u !== input.responsibleId);
      const wanted = new Map<string, string>([[input.responsibleId, 'RESPONSIBLE'], ...helperIds.map((u) => [u, 'HELPER'] as [string, string])]);
      const staff = await tx.user.count({ where: { ...staffWhere, id: { in: [...wanted.keys()] } } });
      if (staff !== wanted.size) throw Errors.badRequest('STAFF_NOT_FOUND');
      const current = w.members;
      const now = new Date();
      const remove = current.filter((m) => wanted.get(m.userId) !== m.role);
      if (remove.length) await tx.workOrderMember.updateMany({ where: { id: { in: remove.map((m) => m.id) } }, data: { removedAt: now } });
      const keep = new Set(current.filter((m) => wanted.get(m.userId) === m.role).map((m) => m.userId));
      const add = [...wanted].filter(([u]) => !keep.has(u));
      if (add.length) await tx.workOrderMember.createMany({ data: add.map(([userId, role]) => ({ id: uuidv7(), tenantId: auth.tenantId, workOrderId: id, userId, role, addedAt: now })) });
      const startChanged = dayOrNull(w.plannedStart) !== input.plannedStart;
      const endChanged = dayOrNull(w.plannedEnd) !== (input.plannedEnd ?? null);
      const status = w.status === 'TO_PLAN' ? 'PLANNED' : w.status;
      const priority = input.priority ?? w.priority;
      await tx.workOrder.update({
        where: { id },
        data: {
          priority,
          responsibleId: input.responsibleId,
          plannedStart: toDay(input.plannedStart),
          plannedEnd: input.plannedEnd ? toDay(input.plannedEnd) : null,
          status,
          ...(startChanged ? { startReminderFor: null } : {}),
          ...(endChanged ? { overdueWarnedFor: null } : {}),
          version: { increment: 1 },
        },
      });
      // 19.12.2026: ekipten biri planlanan günlerde onaylı izindeyse uyarı (engellemez; işlem geçmişine de yazılır).
      const leaveConflicts = await this.leaveConflicts(tx, [...wanted.keys()], input.plannedStart, input.plannedEnd ?? input.plannedStart);
      const newcomers = add.map(([u]) => u).filter((u) => !current.some((m) => m.userId === u));
      await notifyUsers(tx, auth.tenantId, newcomers, 'workorder.assigned', { workOrderId: id, number: w.number, building: w.building.name, plannedStart: input.plannedStart });
      // Denetim 24.12.2026 (backend-saha-07): ekipten çıkarılan kişiye haber (rolü değişen çıkarılmış sayılmaz; işlemi
      // yapanın kendisine gitmez). İş emrini artık açamayabileceği için bildirim kayda bağlanmaz.
      const removed = current.map((m) => m.userId).filter((u) => !wanted.has(u) && u !== auth.userId);
      await notifyUsers(tx, auth.tenantId, removed, WORK_ORDER_REMOVED_NOTIFICATION, { number: w.number, building: w.building.name });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'workorder.plan',
        entityType: 'work_order',
        entityId: id,
        before: { status: w.status, priority: w.priority, responsibleId: w.responsibleId, members: current.map((m) => [m.userId, m.role]), plannedStart: dayOrNull(w.plannedStart), plannedEnd: dayOrNull(w.plannedEnd) },
        after: { status, priority, responsibleId: input.responsibleId, helperIds, plannedStart: input.plannedStart, plannedEnd: input.plannedEnd ?? null, ...(leaveConflicts.length ? { leaveConflicts } : {}) },
        ip,
      });
      if (status === 'PLANNED') await this.checkMaterialMissing(tx, auth.tenantId, id);
      return { ...(await this.reload(tx, auth, id)), leaveConflicts };
    });
  }

  /**
   * Şantiyeyi ertele (24.12.2026): seçilen gün yeni başlangıç olur; bitiş aynı gün sayısı kadar kayar (süre korunur).
   * Yalnız planlanmış ve başlamamış iş (PLANNED ya da hiç başlamamış ON_HOLD); gün yarından en çok 90 gün sonrasına.
   * Ekibe bildirim gider, başlangıç hatırlatması yeni güne göre yeniden çalışır; işlem geçmişine yazılır.
   */
  postpone(auth: AuthContext, id: string, input: z.output<typeof postponeWorkOrderSchema>, ip: string) {
    return this.run(auth.tenantId, async (tx) => {
      const { w } = await this.loadWithAccess(tx, auth, id);
      if (w.version !== input.version) throw Errors.versionConflict();
      this.assertStatus(w, ['PLANNED', 'ON_HOLD']);
      if (w.startedAt || !w.plannedStart) throw Errors.conflict('WORK_ORDER_POSTPONE_STARTED');
      const day = today();
      const range = postponeRange(day);
      if (input.start < range.min || input.start > range.max) throw Errors.badRequest('WORK_ORDER_POSTPONE_RANGE');
      const oldStart = dayOrNull(w.plannedStart)!;
      const oldEnd = dayOrNull(w.plannedEnd);
      if (input.start <= oldStart) throw Errors.badRequest('WORK_ORDER_POSTPONE_NOT_LATER');
      const shift = daysBetween(oldStart, input.start);
      const newEnd = oldEnd ? addDays(oldEnd, shift) : null;
      await tx.workOrder.update({
        where: { id },
        data: { plannedStart: toDay(input.start), plannedEnd: newEnd ? toDay(newEnd) : null, startReminderFor: null, overdueWarnedFor: null, version: { increment: 1 } },
      });
      const team = w.members.map((m) => m.userId).filter((u) => u !== auth.userId);
      await notifyUsers(tx, auth.tenantId, team, 'workorder.rescheduled', { workOrderId: id, number: w.number, building: w.building.name, plannedStart: input.start });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'workorder.postpone',
        entityType: 'work_order',
        entityId: id,
        before: { plannedStart: oldStart, plannedEnd: oldEnd },
        after: { plannedStart: input.start, plannedEnd: newEnd, days: shift, ...(input.reason ? { reason: input.reason } : {}) },
        ip,
      });
      return this.reload(tx, auth, id);
    });
  }

  /** Verilen kişilerden [from, to] günleriyle çakışan onaylı izni olanlar (kişi başına ilk izin). */
  private async leaveConflicts(tx: Tx, userIds: string[], from: string, to: string) {
    const rows = await tx.leaveRequest.findMany({
      where: { status: 'APPROVED', userId: { in: userIds }, startDate: { lte: toDay(to) }, endDate: { gte: toDay(from) } },
      select: { userId: true, startDate: true, endDate: true },
      orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
    });
    const out = new Map<string, { userId: string; startDate: string; endDate: string }>();
    for (const r of rows) if (!out.has(r.userId)) out.set(r.userId, { userId: r.userId, startDate: dayText(r.startDate), endDate: dayText(r.endDate) });
    return [...out.values()];
  }

  /**
   * "Malzeme eksik": iş emri planlanmış ve merkez depoda teklifteki kadar malzeme yoksa ofise bir kez bildirim.
   * Planlamada ve taramada çağrılır; ihtiyaç değişince (ek teklif) yeniden değerlendirilir.
   */
  private async checkMaterialMissing(tx: Tx, tenantId: string, id: string) {
    const w = await tx.workOrder.findUniqueOrThrow({ where: { id }, select: { id: true, number: true, status: true, materialWarnedAt: true, materials: detailSelect.materials, building: { select: { name: true } } } });
    if (w.materialWarnedAt || !['PLANNED', 'IN_PROGRESS', 'ON_HOLD'].includes(w.status)) return false;
    const rows = await this.materialsOf(tx, w, false);
    const missing = rows.filter((m) => m.missing > 0);
    if (!missing.length) return false;
    await tx.workOrder.update({ where: { id }, data: { materialWarnedAt: new Date() } });
    const office = await usersWithPermission(tx, 'workorder.manage');
    await notifyUsers(tx, tenantId, office, 'workorder.material_missing', {
      workOrderId: id,
      number: w.number,
      building: w.building.name,
      material: missing.map((m) => m.material.name).join(', '),
      count: missing.length,
      items: missing.map((m) => ({ materialId: m.material.id, name: m.material.name, missing: m.missing })),
    });
    return true;
  }

  // ---------- Saha: adım, varış, not, ek iş ----------

  /** Adım işaretleme (Yapıldı / Gerek yok (gerekçe) / Yapılacak) + en fazla 5 fotoğraf. İlk işaret işi "Devam ediyor" yapar. */
  async markStep(auth: AuthContext, id: string, stepId: string, input: StepInput, photos: UploadedFile[], ip: string) {
    assertPhotos(photos);
    try {
      return await this.run(auth.tenantId, async (tx) => {
        const { w, access } = await this.loadWithAccess(tx, auth, id);
        const dup = await this.seen(tx, id, input.clientId);
        if (dup) return { ok: true, duplicate: true, entryId: dup.id, step: w.steps.find((s) => s.id === stepId) ?? null };
        if (!access.field) throw Errors.forbidden();
        this.assertStatus(w, FIELD_OPEN);
        const step = w.steps.find((s) => s.id === stepId);
        if (!step) throw Errors.notFound();
        if (step.photoFileIds.length + photos.length > STEP_PHOTO_MAX) throw Errors.badRequest('TOO_MANY_PHOTOS', { max: STEP_PHOTO_MAX });
        const at = clampAt(input.occurredAt, w.createdAt);
        const photoIds: string[] = [];
        for (const [i, p] of photos.entries()) photoIds.push(await storeUpload(tx, this.storage, auth, `work-orders/${id}`, p, `adim-${step.position}-${i + 1}`));
        const entry = await tx.workOrderEntry.create({
          data: { tenantId: auth.tenantId, workOrderId: id, clientId: input.clientId, kind: 'STEP', stepId, text: input.note, data: { status: input.status, reason: input.reason }, photoFileIds: photoIds, occurredAt: at, createdById: auth.userId },
        });
        const finished = input.status !== 'TODO';
        await tx.workOrderStep.update({
          where: { id: stepId },
          data: {
            status: input.status,
            reason: input.status === 'NOT_NEEDED' ? input.reason : '',
            ...(input.note ? { note: input.note } : {}),
            doneById: finished ? auth.userId : null,
            doneAt: finished ? at : null,
            photoFileIds: [...step.photoFileIds, ...photoIds],
            updatedAt: new Date(),
          },
        });
        let status = w.status;
        if (finished && (w.status === 'PLANNED' || w.status === 'TO_PLAN')) {
          status = 'IN_PROGRESS';
          await tx.workOrder.update({ where: { id }, data: { status, startedAt: w.startedAt ?? at, version: { increment: 1 } } });
          await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'workorder.start', entityType: 'work_order', entityId: id, before: { status: w.status }, after: { status }, ip });
        }
        await this.audit.log(tx, {
          tenantId: auth.tenantId,
          userId: auth.userId,
          action: 'workorder.step',
          entityType: 'work_order',
          entityId: id,
          before: { stepId, status: step.status },
          after: { stepId, title: step.title, status: input.status, reason: input.reason || undefined, photos: photoIds.length, entryId: entry.id },
          ip,
        });
        const updated = await tx.workOrderStep.findUniqueOrThrow({ where: { id: stepId }, select: detailSelect.steps.select });
        return { ok: true, duplicate: false, entryId: entry.id, workOrderStatus: status, step: updated };
      });
    } catch (e) {
      if (isUniqueClientId(e)) return { ok: true, duplicate: true, entryId: null, step: null };
      throw e;
    }
  }

  /** Ofis sonradan adım ekler (teslimden önce). */
  async addStep(auth: AuthContext, id: string, input: z.output<typeof addStepSchema>, ip: string) {
    try {
      return await this.run(auth.tenantId, async (tx) => {
        const { w } = await this.loadWithAccess(tx, auth, id);
        // Çevrimdışı tekrar gönderim (24.12.2026): aynı kimlikle eklenmiş adım varsa ikincisi eklenmez (durum denetiminden önce).
        if (input.clientId) {
          const dup = await tx.workOrderStep.findFirst({ where: { clientId: input.clientId }, select: { workOrderId: true } });
          if (dup && dup.workOrderId !== id) throw Errors.conflict('DUPLICATE_CLIENT_ID');
          if (dup) return this.reload(tx, auth, id);
        }
        this.assertStatus(w, FIELD_OPEN);
        const position = (w.steps.at(-1)?.position ?? 0) + 1;
        const s = await tx.workOrderStep.create({ data: { tenantId: auth.tenantId, workOrderId: id, position, title: input.title, required: input.required, source: 'EXTRA', clientId: input.clientId ?? null } });
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'workorder.step_add', entityType: 'work_order', entityId: id, after: { stepId: s.id, title: input.title, required: input.required }, ip });
        return this.reload(tx, auth, id);
      });
    } catch (e) {
      if (isUniqueClientId(e)) return this.sameOrderOrConflict(auth, id, 'step', input.clientId!);
      throw e;
    }
  }

  /** Tekil kimlik yarışı (eşzamanlı iki istek): kimlik bu iş emrindeki kayda aitse iş emri döner; değilse 409. */
  private async sameOrderOrConflict(auth: AuthContext, id: string, kind: 'step' | 'customerTask', clientId: string) {
    const owner = await this.prisma.tx(auth.tenantId, (tx) =>
      kind === 'step'
        ? tx.workOrderStep.findFirst({ where: { clientId }, select: { workOrderId: true } })
        : tx.workOrderCustomerTask.findFirst({ where: { clientId }, select: { workOrderId: true } }),
    );
    if (owner?.workOrderId !== id) throw Errors.conflict('DUPLICATE_CLIENT_ID');
    return this.get(auth, id);
  }

  /**
   * Sahaya varış: QR (veya bakım ayarlarındaki kurallarla kodla) + konum. Montajda QR etiketi henüz yoksa
   * yalnızca konum (LOCATION) yeterlidir. Binanın konumu yoksa "Konum zorunlu" açıkken önce konum kaydı istenir (checkSite).
   */
  async arrive(auth: AuthContext, id: string, input: ArrivalInput, ip: string) {
    const cfg = await this.settings.maintenanceSettings(auth.tenantId);
    try {
      return await this.run(auth.tenantId, async (tx) => {
        const { w, access } = await this.loadWithAccess(tx, auth, id);
        const dup = await this.seen(tx, id, input.clientId);
        if (dup) return { ok: true, duplicate: true, entryId: dup.id };
        if (!access.field) throw Errors.forbidden();
        this.assertStatus(w, FIELD_OPEN);
        const elevators = await tx.elevator.findMany({ where: { id: { in: w.elevatorIds } }, select: { id: true, code: true, lifecycle: true } });
        let elevatorId: string | null = null;
        const loc = fieldLocation(input.location, input.occurredAt);
        if (input.method === 'LOCATION') {
          if (w.type !== 'INSTALLATION' || !elevators.some((e) => e.lifecycle === 'INSTALLING')) throw Errors.badRequest('QR_REQUIRED');
          if (!loc) throw Errors.badRequest('LOCATION_REQUIRED');
        } else {
          assertStartAllowed(auth, cfg, { method: input.method, qrSkipReason: input.qrSkipReason, location: loc });
          const e = elevators.find((x) => x.code.toUpperCase() === input.code.toUpperCase());
          if (!e) throw Errors.badRequest('WORK_ORDER_ELEVATOR_MISMATCH');
          elevatorId = e.id;
        }
        const building = await tx.building.findUniqueOrThrow({ where: { id: w.building.id }, select: { id: true, name: true, latitude: true, longitude: true } });
        const entryId = uuidv7();
        const site = checkSite({ ref: { type: 'workOrder', id } }, cfg, building, loc);
        await tx.workOrderEntry.create({
          data: {
            id: entryId,
            tenantId: auth.tenantId,
            workOrderId: id,
            clientId: input.clientId,
            kind: 'ARRIVAL',
            data: { method: input.method, code: input.code || null, elevatorId, qrSkipReason: input.method === 'MANUAL' ? input.qrSkipReason : '' },
            ...locationData(loc),
            distanceM: site.distanceM,
            locationStatus: site.locationStatus,
            occurredAt: clampAt(input.occurredAt, w.createdAt),
            createdById: auth.userId,
          },
        });
        await this.audit.log(tx, {
          tenantId: auth.tenantId,
          userId: auth.userId,
          action: 'workorder.arrive',
          entityType: 'work_order',
          entityId: id,
          after: { number: w.number, method: input.method, elevatorId, ...site, locationRequired: cfg.locationRequired, qrRequired: cfg.qrRequired },
          ip,
        });
        return { ok: true, duplicate: false, entryId, ...site };
      });
    } catch (e) {
      if (isUniqueClientId(e)) return { ok: true, duplicate: true, entryId: null };
      throw e;
    }
  }

  /** İç not (ekip ve ofis; portala girmez). Teslimden sonra yalnızca gerekçeli ek kayıt. */
  async note(auth: AuthContext, id: string, input: { clientId?: string; text: string }, ip: string) {
    try {
      return await this.run(auth.tenantId, async (tx) => {
        const { w, access } = await this.loadWithAccess(tx, auth, id);
        const dup = await this.seen(tx, id, input.clientId);
        if (dup) return { ok: true, duplicate: true, entryId: dup.id };
        if (!access.field && !access.office) throw Errors.forbidden();
        if (w.status === 'DELIVERED') throw Errors.conflict('WORK_ORDER_DELIVERED');
        const e = await tx.workOrderEntry.create({ data: { tenantId: auth.tenantId, workOrderId: id, clientId: input.clientId ?? null, kind: 'NOTE', text: input.text, createdById: auth.userId } });
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'workorder.note', entityType: 'work_order', entityId: id, after: { entryId: e.id }, ip });
        return { ok: true, duplicate: false, entryId: e.id };
      });
    } catch (e) {
      if (isUniqueClientId(e)) return { ok: true, duplicate: true, entryId: null };
      throw e;
    }
  }

  /** Teslimden sonra düzeltme: gerekçeli ek kayıt (kayıtların kendisi değişmez). */
  addendum(auth: AuthContext, id: string, input: z.output<typeof addendumSchema>, ip: string) {
    return this.run(auth.tenantId, async (tx) => {
      const { w, access } = await this.loadWithAccess(tx, auth, id);
      if (!access.manage && !access.deliver) throw Errors.forbidden();
      if (w.status !== 'DELIVERED') throw Errors.conflict('WORK_ORDER_NOT_DELIVERED');
      const e = await tx.workOrderEntry.create({ data: { tenantId: auth.tenantId, workOrderId: id, kind: 'ADDENDUM', text: input.text, createdById: auth.userId } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'workorder.addendum', entityType: 'work_order', entityId: id, after: { entryId: e.id, text: input.text }, ip });
      return this.reload(tx, auth, id);
    });
  }

  /** "Ek iş gerekiyor": not + fotoğraf; ofise bildirim. Ofis bu iş emrine bağlı ek teklif hazırlar. */
  async extraWork(auth: AuthContext, id: string, input: z.output<typeof extraWorkSchema>, photos: UploadedFile[], ip: string) {
    assertPhotos(photos);
    try {
      return await this.run(auth.tenantId, async (tx) => {
        const { w, access } = await this.loadWithAccess(tx, auth, id);
        const dup = await this.seen(tx, id, input.clientId);
        if (dup) return { ok: true, duplicate: true, entryId: dup.id };
        if (!access.field) throw Errors.forbidden();
        this.assertStatus(w, [...FIELD_OPEN, 'COMPLETED']);
        const photoIds: string[] = [];
        for (const [i, p] of photos.entries()) photoIds.push(await storeUpload(tx, this.storage, auth, `work-orders/${id}`, p, `ek-is-${i + 1}`));
        const e = await tx.workOrderEntry.create({
          data: { tenantId: auth.tenantId, workOrderId: id, clientId: input.clientId, kind: 'EXTRA_WORK', text: input.text, photoFileIds: photoIds, occurredAt: clampAt(input.occurredAt, w.createdAt), createdById: auth.userId },
        });
        const office = await usersWithPermission(tx, 'workorder.manage');
        await notifyUsers(tx, auth.tenantId, office, 'workorder.extra_work', { workOrderId: id, number: w.number, building: w.building.name, entryId: e.id, text: input.text.slice(0, 200) });
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'workorder.extra_work', entityType: 'work_order', entityId: id, after: { entryId: e.id, photos: photoIds.length }, ip });
        return { ok: true, duplicate: false, entryId: e.id };
      });
    } catch (e) {
      if (isUniqueClientId(e)) return { ok: true, duplicate: true, entryId: null };
      throw e;
    }
  }

  /** Ofis: iş emrine bağlı ek teklif taslağı (tamirat tipinde; aynı teklif motoru). Onaylanana kadar kalemleri işe eklenmez. */
  extraQuote(auth: AuthContext, id: string, input: z.output<typeof extraQuoteSchema>, ip: string) {
    return this.run(auth.tenantId, async (tx) => {
      const { w } = await this.loadWithAccess(tx, auth, id);
      this.assertStatus(w, [...FIELD_OPEN, 'COMPLETED']);
      let note = '';
      if (input.entryId) {
        const e = await tx.workOrderEntry.findFirst({ where: { id: input.entryId, workOrderId: id, kind: 'EXTRA_WORK' }, select: { id: true } });
        if (!e) throw Errors.badRequest('WORK_ORDER_ENTRY_NOT_FOUND');
        note = '';
      }
      const q = await this.quotes.createInTx(
        tx,
        auth,
        {
          type: 'REPAIR',
          customerId: w.customer.id,
          buildingId: w.building.id,
          elevatorIds: w.elevatorIds,
          title: input.title ?? `${w.number} ek iş`,
          note,
          lines: [],
          en81Items: [],
          customerTasks: [],
        },
        ip,
        { workOrderId: id },
      );
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'workorder.extra_quote', entityType: 'work_order', entityId: id, after: { quoteId: q.id, number: q.number, entryId: input.entryId }, ip });
      return { quoteId: q.id, number: q.number };
    });
  }

  // ---------- Beklemede ----------

  /**
   * Beklemeye alma (sebep zorunlu). "Müşteri bekleniyor"da bekleyen müşteri işleri varsa ve carinin SMS ayarı açıksa
   * bina yöneticisine bekleyen işleri listeleyen SMS gider (işlem kaydedildikten sonra).
   */
  async hold(auth: AuthContext, id: string, input: HoldInput, ip: string) {
    const r = await this.run(auth.tenantId, async (tx) => {
      const { w, access } = await this.loadWithAccess(tx, auth, id);
      if (!access.manage && !(access.field && access.responsible)) throw Errors.forbidden();
      this.assertStatus(w, [...OPEN_STATUSES]);
      await tx.workOrder.update({ where: { id }, data: { status: 'ON_HOLD', holdReason: input.reason, holdNote: input.note, heldAt: new Date(), version: { increment: 1 } } });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'workorder.hold',
        entityType: 'work_order',
        entityId: id,
        before: { status: w.status, holdReason: w.holdReason },
        after: { status: 'ON_HOLD', holdReason: input.reason, note: input.note },
        ip,
      });
      const pending = w.customerTasks.filter((t) => t.status === 'PENDING').map((t) => t.title);
      // "Müşteri bekleniyor": bina yöneticisine bekleyen işler (SMS + e-posta), aynı işlemde giden kutusuna.
      let smsSent = false;
      if (input.reason === 'CUSTOMER' && pending.length) {
        const link = `${await this.notify.origin(auth.tenantId, tx)}/portal/work-orders/${id}`;
        const sent = await this.notify.toBuildingManager(tx, auth.tenantId, w.building.id, 'WORK_ORDER_CUSTOMER_WAIT', { number: w.number, tasks: pending.join(', '), link }, { ref: { type: 'work_order', id }, createdById: auth.userId });
        smsSent = Boolean(sent.sms);
        if (sent.sms || sent.email)
          await this.audit.log(tx, { tenantId: auth.tenantId, action: 'workorder.customer_wait_sms', entityType: 'work_order', entityId: id, after: { phone: sent.sms, email: sent.email, tasks: pending.length } });
      }
      return { smsSent, detail: await this.reload(tx, auth, id) };
    });
    return { ...r.detail, smsSent: r.smsSent };
  }

  resume(auth: AuthContext, id: string, ip: string) {
    return this.run(auth.tenantId, async (tx) => {
      const { w, access } = await this.loadWithAccess(tx, auth, id);
      if (!access.manage && !(access.field && access.responsible)) throw Errors.forbidden();
      if (w.status !== 'ON_HOLD') throw Errors.conflict('WORK_ORDER_NOT_ON_HOLD');
      const status = w.startedAt ? 'IN_PROGRESS' : w.plannedStart ? 'PLANNED' : 'TO_PLAN';
      await tx.workOrder.update({ where: { id }, data: { status, holdReason: null, holdNote: '', heldAt: null, version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'workorder.resume', entityType: 'work_order', entityId: id, before: { status: 'ON_HOLD', holdReason: w.holdReason }, after: { status }, ip });
      return this.reload(tx, auth, id);
    });
  }

  // ---------- Müşteriye ait işler ----------

  async markCustomerTask(auth: AuthContext, id: string, taskId: string, input: z.output<typeof customerTaskMarkSchema>, ip: string) {
    try {
      return await this.run(auth.tenantId, async (tx) => {
        const { w, access } = await this.loadWithAccess(tx, auth, id);
        const dup = await this.seen(tx, id, input.clientId);
        if (dup) return this.reload(tx, auth, id);
        if (!access.field) throw Errors.forbidden();
        this.assertStatus(w, [...FIELD_OPEN, 'COMPLETED']);
        const t = w.customerTasks.find((x) => x.id === taskId);
        if (!t) throw Errors.notFound();
        const done = input.status === 'DONE';
        await tx.workOrderCustomerTask.update({ where: { id: taskId }, data: { status: input.status, doneAt: done ? new Date() : null, doneById: done ? auth.userId : null } });
        await tx.workOrderEntry.create({ data: { tenantId: auth.tenantId, workOrderId: id, clientId: input.clientId ?? null, kind: 'CUSTOMER_TASK', text: t.title, data: { taskId, status: input.status }, createdById: auth.userId } });
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'workorder.customer_task', entityType: 'work_order', entityId: id, before: { taskId, status: t.status }, after: { taskId, status: input.status }, ip });
        return this.reload(tx, auth, id);
      });
    } catch (e) {
      if (isUniqueClientId(e)) return this.get(auth, id);
      throw e;
    }
  }

  async addCustomerTask(auth: AuthContext, id: string, title: string, ip: string, clientId?: string) {
    try {
      return await this.run(auth.tenantId, async (tx) => {
        const { w } = await this.loadWithAccess(tx, auth, id);
        // Çevrimdışı tekrar gönderim (24.12.2026): aynı kimlikle eklenmiş müşteri işi varsa ikincisi eklenmez.
        if (clientId) {
          const dup = await tx.workOrderCustomerTask.findFirst({ where: { clientId }, select: { workOrderId: true } });
          if (dup && dup.workOrderId !== id) throw Errors.conflict('DUPLICATE_CLIENT_ID');
          if (dup) return this.reload(tx, auth, id);
        }
        this.assertStatus(w, [...FIELD_OPEN, 'COMPLETED']);
        const position = (w.customerTasks.at(-1)?.position ?? 0) + 1;
        await tx.workOrderCustomerTask.create({ data: { tenantId: auth.tenantId, workOrderId: id, position, title, clientId: clientId ?? null } });
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'workorder.customer_task_add', entityType: 'work_order', entityId: id, after: { title }, ip });
        return this.reload(tx, auth, id);
      });
    } catch (e) {
      if (isUniqueClientId(e)) return this.sameOrderOrConflict(auth, id, 'customerTask', clientId!);
      throw e;
    }
  }

  // ---------- Malzeme ----------

  private async centralDepot(tx: Tx, depotId: string | undefined) {
    if (!depotId) {
      const d = await defaultDepot(tx);
      if (!d) throw Errors.badRequest('DEPOT_NOT_FOUND');
      return d;
    }
    const d = await tx.depot.findUnique({ where: { id: depotId }, select: { id: true, name: true, type: true, archivedAt: true } });
    if (!d || d.type !== 'CENTRAL') throw Errors.badRequest('DEPOT_NOT_FOUND');
    if (d.archivedAt) throw Errors.badRequest('DEPOT_ARCHIVED');
    return d;
  }

  private async materialInfo(tx: Tx, ids: string[], activeOnly: boolean) {
    const rows = await tx.material.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, name: true, unit: true, purchasePrice: true, archivedAt: true } });
    const missing = ids.find((x) => !rows.some((r) => r.id === x));
    if (missing) throw Errors.badRequest('MATERIAL_NOT_FOUND', { materialId: missing });
    const archived = activeOnly ? rows.find((r) => r.archivedAt) : undefined;
    if (archived) throw Errors.badRequest('MATERIAL_ARCHIVED', { materialId: archived.id, code: archived.code, name: archived.name });
    return new Map(rows.map((r) => [r.id, r]));
  }

  /**
   * Merkez depodan iş emrine sevk (kısmi olabilir): her sevk ayrı kayıt ve ayrı ÇIKIŞ hareketidir
   * (ref_type WORK_ORDER_DISPATCH, ref_id = kayıt). Eksi stok kapalıyken bakiye yetmezse INSUFFICIENT_STOCK.
   */
  async dispatch(auth: AuthContext, id: string, input: DispatchInput, ip: string) {
    const { allowNegative } = await this.settings.stockSettings(auth.tenantId);
    return this.run(auth.tenantId, async (tx) => {
      // Denetim 24.12.2026 (backend-saha-10): aynı anda iki sevk aynı kalemi oku-topla-yaz ile ezmesin.
      await tx.$queryRaw`SELECT id FROM work_order WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
      const { w, access } = await this.loadWithAccess(tx, auth, id);
      if (!access.dispatch) throw Errors.forbidden();
      if (await this.seen(tx, id, input.clientId)) return this.reload(tx, auth, id);
      this.assertStatus(w, FIELD_OPEN);
      const depot = await this.centralDepot(tx, input.depotId);
      const materials = await this.materialInfo(tx, input.lines.map((l) => l.materialId), true);
      const entryId = uuidv7();
      const lines: LedgerLine[] = input.lines.map((l) => ({ materialId: l.materialId, depotId: depot.id, quantity: dec(l.quantity).negated() }));
      const { movement } = await postMovement(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        type: 'OUT',
        sourceDepotId: depot.id,
        reason: `${w.number} sevk${input.note ? ` – ${input.note}` : ''}`,
        refType: 'WORK_ORDER_DISPATCH',
        refId: entryId,
        lines,
        enforceNonNegative: !allowNegative,
        materialNames: materials,
      });
      await tx.workOrderEntry.create({
        data: {
          id: entryId,
          tenantId: auth.tenantId,
          workOrderId: id,
          clientId: input.clientId ?? null,
          kind: 'DISPATCH',
          text: input.note,
          data: { movementId: movement.id, movementNumber: movement.number, depotId: depot.id, depot: depot.name, lines: input.lines.map((l) => ({ materialId: l.materialId, code: materials.get(l.materialId)!.code, name: materials.get(l.materialId)!.name, quantity: l.quantity })) },
          createdById: auth.userId,
        },
      });
      for (const l of input.lines) {
        const row = w.materials.find((m) => m.materialId === l.materialId);
        if (row) await tx.workOrderMaterial.update({ where: { id: row.id }, data: { dispatchedQty: { increment: dec(l.quantity) }, updatedAt: new Date() } });
        else
          await tx.workOrderMaterial.create({
            data: { tenantId: auth.tenantId, workOrderId: id, materialId: l.materialId, dispatchedQty: dec(l.quantity), outOfQuote: true, unitCost: materials.get(l.materialId)!.purchasePrice },
          });
      }
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'workorder.dispatch',
        entityType: 'work_order',
        entityId: id,
        after: { entryId, movementId: movement.id, movementNumber: movement.number, depotId: depot.id, lines: input.lines },
        ip,
      });
      return this.reload(tx, auth, id);
    });
  }

  /** İş emrinden merkez depoya iade (GİRİŞ hareketi, ref_type WORK_ORDER_RETURN). İşte olandan fazlası iade edilemez. */
  async returnMaterials(auth: AuthContext, id: string, input: DispatchInput, ip: string) {
    return this.run(auth.tenantId, async (tx) => {
      // Denetim 24.12.2026 (backend-saha-10): aynı anda iki iade "işte olandan fazlası" denetimini birlikte aşmasın.
      await tx.$queryRaw`SELECT id FROM work_order WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
      const { w, access } = await this.loadWithAccess(tx, auth, id);
      if (!access.dispatch) throw Errors.forbidden();
      if (await this.seen(tx, id, input.clientId)) return this.reload(tx, auth, id);
      this.assertStatus(w, [...FIELD_OPEN, 'COMPLETED', 'CANCELLED']);
      const depot = await this.centralDepot(tx, input.depotId);
      const materials = await this.materialInfo(tx, input.lines.map((l) => l.materialId), false);
      for (const l of input.lines) {
        const row = w.materials.find((m) => m.materialId === l.materialId);
        const onSite = row ? row.dispatchedQty.minus(row.returnedQty) : new Prisma.Decimal(0);
        if (dec(l.quantity).greaterThan(onSite))
          throw new AppError(HttpStatus.CONFLICT, 'WORK_ORDER_RETURN_EXCEEDS', { meta: { materialId: l.materialId, name: materials.get(l.materialId)!.name, available: Number(onSite.toFixed(3)) } });
      }
      const entryId = uuidv7();
      const { movement } = await postMovement(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        type: 'IN',
        targetDepotId: depot.id,
        reason: `${w.number} iade${input.note ? ` – ${input.note}` : ''}`,
        refType: 'WORK_ORDER_RETURN',
        refId: entryId,
        lines: input.lines.map((l) => ({ materialId: l.materialId, depotId: depot.id, quantity: dec(l.quantity) })),
        enforceNonNegative: false,
      });
      await tx.workOrderEntry.create({
        data: {
          id: entryId,
          tenantId: auth.tenantId,
          workOrderId: id,
          clientId: input.clientId ?? null,
          kind: 'RETURN',
          text: input.note,
          data: { movementId: movement.id, movementNumber: movement.number, depotId: depot.id, depot: depot.name, lines: input.lines.map((l) => ({ materialId: l.materialId, code: materials.get(l.materialId)!.code, name: materials.get(l.materialId)!.name, quantity: l.quantity })) },
          createdById: auth.userId,
        },
      });
      for (const l of input.lines) {
        const row = w.materials.find((m) => m.materialId === l.materialId)!;
        await tx.workOrderMaterial.update({ where: { id: row.id }, data: { returnedQty: { increment: dec(l.quantity) }, updatedAt: new Date() } });
      }
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'workorder.return',
        entityType: 'work_order',
        entityId: id,
        after: { entryId, movementId: movement.id, movementNumber: movement.number, depotId: depot.id, lines: input.lines },
        ip,
      });
      return this.reload(tx, auth, id);
    });
  }

  /**
   * Sahada araçtan sarf malzeme kullanımı: Aşama 6 kuralıyla (KULLANIM hareketi, ref_type WORK_ORDER_USAGE) araç
   * deposundan düşer; stok yüzünden asla reddedilmez, eksiye düşerse ofise uyarı gider. Teklifte olmayan malzeme
   * "teklif dışı" işaretlenir (maliyete yazılır, cariye kendiliğinden borç yazılmaz).
   */
  async usage(auth: AuthContext, id: string, input: UsageInput, ip: string) {
    try {
      return await this.run(auth.tenantId, async (tx) => {
        const { w, access } = await this.loadWithAccess(tx, auth, id);
        const dup = await this.seen(tx, id, input.clientId);
        if (dup) return { ok: true, duplicate: true, entryId: dup.id, parts: [] };
        if (!access.field) throw Errors.forbidden();
        this.assertStatus(w, FIELD_OPEN);
        const entryId = uuidv7();
        const parts = await this.stock.recordUsage(tx, auth, { type: 'WORK_ORDER_USAGE', id: entryId, number: w.number }, input.parts, ip);
        const ids = [...new Set(parts.map((p) => p.materialId).filter((x): x is string => Boolean(x)))];
        const info = ids.length ? await this.materialInfo(tx, ids, false) : new Map();
        const flagged = parts.map((p) => ({ ...p, outOfQuote: !p.materialId || !w.materials.some((m) => m.materialId === p.materialId && m.quotedQty.greaterThan(0)) }));
        await tx.workOrderEntry.create({
          data: {
            id: entryId,
            tenantId: auth.tenantId,
            workOrderId: id,
            clientId: input.clientId,
            kind: 'USAGE',
            data: { parts: flagged },
            occurredAt: clampAt(input.occurredAt, w.createdAt),
            createdById: auth.userId,
          },
        });
        for (const p of parts) {
          if (!p.materialId) continue;
          const row = await tx.workOrderMaterial.findUnique({ where: { workOrderId_materialId: { workOrderId: id, materialId: p.materialId } } });
          if (row) await tx.workOrderMaterial.update({ where: { id: row.id }, data: { vehicleUsedQty: row.vehicleUsedQty.plus(dec(p.quantity)), updatedAt: new Date() } });
          else
            await tx.workOrderMaterial.create({
              data: { tenantId: auth.tenantId, workOrderId: id, materialId: p.materialId, vehicleUsedQty: dec(p.quantity), outOfQuote: true, unitCost: info.get(p.materialId)?.purchasePrice ?? null },
            });
        }
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'workorder.usage', entityType: 'work_order', entityId: id, after: { entryId, parts: flagged }, ip });
        return { ok: true, duplicate: false, entryId, parts: flagged };
      });
    } catch (e) {
      if (isUniqueClientId(e)) return { ok: true, duplicate: true, entryId: null, parts: [] };
      throw e;
    }
  }

  // ---------- Son muayene ----------

  /**
   * Son muayene formunu açar: ortak maddeler + asansörün tahrik tipine özel maddeler. Asansör kartında tahrik tipi
   * boşsa önce seçilmesi istenir (gönderilen tip karta yazılır).
   */
  async startInspection(auth: AuthContext, id: string, input: { elevatorId?: string; driveType?: DriveType }, ip: string) {
    try {
      return await this.startInspectionOnce(auth, id, input, ip);
    } catch (e) {
      // Aynı anda iki başlatma: form bir kez açılır, ikincisi açık formlu iş emrini alır (500 değil).
      if (isUniqueInspection(e)) return this.get(auth, id);
      throw e;
    }
  }

  private startInspectionOnce(auth: AuthContext, id: string, input: { elevatorId?: string; driveType?: DriveType }, ip: string) {
    return this.run(auth.tenantId, async (tx) => {
      const { w, access } = await this.loadWithAccess(tx, auth, id);
      if (!access.field) throw Errors.forbidden();
      this.assertStatus(w, FIELD_OPEN);
      if (w.inspection) return this.reload(tx, auth, id);
      const elevatorId = input.elevatorId ?? (w.elevatorIds.length === 1 ? w.elevatorIds[0] : undefined);
      if (!elevatorId) throw Errors.badRequest('WORK_ORDER_ELEVATOR_REQUIRED');
      if (!w.elevatorIds.includes(elevatorId)) throw Errors.badRequest('ELEVATOR_NOT_FOUND');
      const e = await tx.elevator.findUniqueOrThrow({ where: { id: elevatorId }, select: { id: true, code: true, driveType: true } });
      const driveType = e.driveType ?? input.driveType;
      if (!driveType) throw Errors.badRequest('DRIVE_TYPE_REQUIRED');
      if (!e.driveType) {
        await tx.elevator.update({ where: { id: e.id }, data: { driveType, version: { increment: 1 } } });
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'elevator.drive_type', entityType: 'elevator', entityId: e.id, after: { driveType, workOrderId: id }, ip });
      }
      const cfg = await this.settings.workOrderSettings(auth.tenantId);
      const items = inspectionItemsFor(cfg.inspectionTemplates, driveType);
      await tx.workOrderInspection.create({ data: { tenantId: auth.tenantId, workOrderId: id, elevatorId, driveType, items: items as Prisma.InputJsonValue, startedById: auth.userId } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'workorder.inspection_start', entityType: 'work_order', entityId: id, after: { elevatorId, driveType, items: items.length }, ip });
      return this.reload(tx, auth, id);
    });
  }

  /** Madde cevapları (Uygun / Uygun değil / Yok; ölçümlü maddede değer). Yalnızca gönderilen maddeler değişir. */
  answerInspection(auth: AuthContext, id: string, input: z.output<typeof inspectionAnswersSchema>, ip: string) {
    return this.run(auth.tenantId, async (tx) => {
      const { w, access } = await this.loadWithAccess(tx, auth, id);
      if (await this.seen(tx, id, input.clientId)) return this.reload(tx, auth, id);
      if (!access.field) throw Errors.forbidden();
      this.assertStatus(w, FIELD_OPEN);
      if (!w.inspection) throw Errors.conflict('INSPECTION_NOT_STARTED');
      const items = new Map(((w.inspection.items ?? []) as { id: string; unit: string | null }[]).map((i) => [i.id, i]));
      const answers = { ...((w.inspection.answers ?? {}) as Record<string, InspectionAnswer>) };
      const changed: Record<string, string> = {};
      const at = new Date().toISOString();
      for (const [k, v] of Object.entries(input.answers)) {
        const it = items.get(k);
        if (!it) continue;
        answers[k] = { result: v.result, value: it.unit ? v.value : '', by: auth.userId, at };
        changed[k] = v.result;
      }
      await tx.workOrderInspection.update({ where: { id: w.inspection.id }, data: { answers: answers as Prisma.InputJsonValue, updatedAt: new Date() } });
      if (input.clientId) await tx.workOrderEntry.create({ data: { tenantId: auth.tenantId, workOrderId: id, clientId: input.clientId, kind: 'INSPECTION', data: { answers: changed }, createdById: auth.userId } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'workorder.inspection_answer', entityType: 'work_order', entityId: id, after: { answers: changed }, ip });
      return this.reload(tx, auth, id);
    });
  }

  /** "Uygun değil" madde varken tamamlamaya ofis gerekçeli onayı (işlem geçmişine yazılır). */
  overrideInspection(auth: AuthContext, id: string, reason: string, ip: string) {
    return this.run(auth.tenantId, async (tx) => {
      const { w } = await this.loadWithAccess(tx, auth, id);
      this.assertStatus(w, FIELD_OPEN);
      if (!w.inspection) throw Errors.conflict('INSPECTION_NOT_STARTED');
      await tx.workOrderInspection.update({ where: { id: w.inspection.id }, data: { overrideReason: reason, overrideById: auth.userId, overrideAt: new Date(), updatedAt: new Date() } });
      const v = inspectionView(w)!;
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'workorder.inspection_override',
        entityType: 'work_order',
        entityId: id,
        after: { reason, notOk: v.items.filter((i) => i.result === 'NOT_OK').map((i) => i.id) },
        ip,
      });
      return this.reload(tx, auth, id);
    });
  }

  /**
   * Onaylanmış kuruluş muayenesi: tarih, kuruluş, sonuç (etiket rengi), isteğe bağlı belge fotoğrafı. Aşama 9'dan beri
   * tek kaynak denetim kaydıdır (inspection, work_order_id tekil): ilk girişte kayıt açılır, tekrar girişte aynı kayıt
   * güncellenir; asansör kartındaki etiket onaylı kayıttan gelir.
   */
  async notifiedBody(auth: AuthContext, id: string, input: z.output<typeof notifiedBodySchema>, file: UploadedFile | undefined, ip: string) {
    if (file) assertPhotos([file], 1);
    return this.run(auth.tenantId, async (tx) => {
      const { w, access } = await this.loadWithAccess(tx, auth, id);
      if (!access.field && !has(auth, 'workorder.deliver')) throw Errors.forbidden();
      this.assertStatus(w, [...FIELD_OPEN, 'COMPLETED']);
      if (!w.inspection) throw Errors.conflict('INSPECTION_NOT_STARTED');
      const r = await this.inspections.fromWorkOrder(
        tx,
        auth,
        { id, number: w.number },
        { elevatorId: w.inspection.elevatorId, date: input.date, bodyName: input.bodyName, result: input.result, note: input.note },
        file,
        ip,
      );
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'workorder.notified_body', entityType: 'work_order', entityId: id, after: { ...input, inspectionId: r.id, number: r.number }, ip });
      return this.reload(tx, auth, id);
    });
  }

  // ---------- Tamamlama ve teslim ----------

  /** Tamamlandı: tüm zorunlu adımlar yapıldı/gerek yok; montajda son muayene formu bitti ("Uygun değil" yok veya ofis onayı). */
  complete(auth: AuthContext, id: string, ip: string, input: CompleteInput = {}) {
    return this.run(auth.tenantId, async (tx) => {
      let { w, access } = await this.loadWithAccess(tx, auth, id);
      if (!access.deliver && !(input.markRemainingDone && access.manage)) throw Errors.forbidden();
      // 19.12.2026: ofis "kalan adımları yapıldı say" ile tek seferde kapatır (yalnız iş emri yönetimi).
      if (input.markRemainingDone) {
        if (!access.manage) throw Errors.forbidden();
        this.assertStatus(w, ['PLANNED', 'IN_PROGRESS']);
        const todo = w.steps.filter((s) => s.required && s.status === 'TODO');
        const now = new Date();
        if (w.status === 'PLANNED') {
          await tx.workOrder.update({ where: { id }, data: { status: 'IN_PROGRESS', startedAt: w.startedAt ?? now, version: { increment: 1 } } });
          await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'workorder.start', entityType: 'work_order', entityId: id, before: { status: w.status }, after: { status: 'IN_PROGRESS', office: true }, ip });
        }
        if (todo.length) {
          await tx.workOrderStep.updateMany({ where: { id: { in: todo.map((s) => s.id) }, status: 'TODO' }, data: { status: 'DONE', reason: '', doneById: auth.userId, doneAt: now, updatedAt: now } });
          await this.audit.log(tx, {
            tenantId: auth.tenantId,
            userId: auth.userId,
            action: 'workorder.steps_office_done',
            entityType: 'work_order',
            entityId: id,
            after: { count: todo.length, steps: todo.map((s) => ({ stepId: s.id, title: s.title })) },
            ip,
          });
        }
        ({ w, access } = await this.loadWithAccess(tx, auth, id));
      }
      this.assertStatus(w, ['IN_PROGRESS']);
      const pending = w.steps.filter((s) => s.required && s.status === 'TODO');
      if (pending.length) throw new AppError(HttpStatus.CONFLICT, 'WORK_ORDER_STEPS_PENDING', { meta: { count: pending.length, steps: pending.map((s) => s.title) } });
      if (w.type === 'INSTALLATION' && !w.inspection) throw Errors.conflict('WORK_ORDER_INSPECTION_REQUIRED');
      const v = inspectionView(w);
      if (v) {
        if (v.summary.unanswered) throw new AppError(HttpStatus.CONFLICT, 'WORK_ORDER_INSPECTION_INCOMPLETE', { meta: { count: v.summary.unanswered } });
        if (v.summary.notOk && !v.override)
          throw new AppError(HttpStatus.CONFLICT, 'WORK_ORDER_INSPECTION_NOT_OK', { meta: { count: v.summary.notOk, items: v.items.filter((i) => i.result === 'NOT_OK').map((i) => i.title) } });
      }
      await tx.workOrder.update({ where: { id }, data: { status: 'COMPLETED', completedAt: new Date(), completedById: auth.userId, holdReason: null, version: { increment: 1 } } });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'workorder.complete',
        entityType: 'work_order',
        entityId: id,
        before: { status: w.status },
        after: { status: 'COMPLETED', inspection: v ? { notOk: v.summary.notOk, override: Boolean(v.override) } : null, ...(input.markRemainingDone ? { markRemainingDone: true } : {}) },
        ip,
      });
      return this.reload(tx, auth, id);
    });
  }

  /**
   * Teslim: teslim alan kişi, imza (zorunlu değil; yoksa gerekçe), yönetici bilgilendirildi (zorunlu), garanti.
   * Montajda asansör aktif olur, garanti bitişi yazılır ve ofise fiyatı boş bakım teklifi taslağı hazırlanır;
   * revizyonda asansöre son revizyon tarihi yazılır. Cariye borç Aşama 10'da ("borç yazılacak" işareti).
   * Bina yöneticisine (carinin SMS ayarı açıksa) SMS: imzasızsa tutanak bağlantısı ve portalda "Teslim aldım".
   */
  async deliver(auth: AuthContext, id: string, input: DeliverInput, signature: UploadedFile | undefined, ip: string) {
    assertManagerInformed(input.managerInformed);
    if (signature) assertPhotos([signature], 1);
    if (!signature && input.signatureMissingReason.length < 3)
      throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { signatureMissingReason: 'errors.reason_required' } });
    const cfg = await this.settings.workOrderSettings(auth.tenantId);
    const clientId = input.clientId;
    const r = await this.run(auth.tenantId, async (tx) => {
      const { w, access } = await this.loadWithAccess(tx, auth, id);
      if (!access.deliver) throw Errors.forbidden();
      this.assertStatus(w, ['COMPLETED']);
      const now = new Date();
      const deliveredAt = clampAt(input.deliveredAt, w.completedAt ?? w.createdAt, now);
      const day = istanbulDate(deliveredAt);
      const months = input.warrantyMonths ?? cfg.warrantyMonths;
      const warrantyUntil = addMonths(day, months);
      const signatureFileId = signature ? await storeUpload(tx, this.storage, auth, `work-orders/${id}`, signature, 'teslim-imza') : null;
      let maintenanceQuoteId: string | null = null;
      const installing = await tx.elevator.findMany({ where: { id: { in: w.elevatorIds }, lifecycle: 'INSTALLING' }, select: { id: true, code: true, installYear: true } });
      if (w.type === 'INSTALLATION') {
        for (const e of installing) {
          await tx.elevator.update({
            where: { id: e.id },
            data: { lifecycle: 'ACTIVE', warrantyUntil: toDay(warrantyUntil), warrantyStatus: 'IN_WARRANTY', handoverDate: toDay(day), installYear: e.installYear ?? Number(day.slice(0, 4)), version: { increment: 1 } },
          });
          await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'elevator.activate', entityType: 'elevator', entityId: e.id, after: { lifecycle: 'ACTIVE', warrantyUntil, handoverDate: day, workOrderId: id }, ip });
        }
        const elevatorIds = installing.length ? installing.map((e) => e.id) : w.elevatorIds;
        const q = await this.quotes.createInTx(
          tx,
          auth,
          {
            type: 'MAINTENANCE',
            customerId: w.customer.id,
            buildingId: w.building.id,
            elevatorIds: [],
            title: `${w.number} bakım sözleşmesi`,
            note: '',
            lines: elevatorIds.map((elevatorId) => ({ elevatorId, description: null, quantity: '1.000', unit: 'MONTH' as const, unitPrice: '0.00' })),
            en81Items: [],
            customerTasks: [],
          },
          ip,
        );
        maintenanceQuoteId = q.id;
      } else {
        await tx.elevator.updateMany({ where: { id: { in: w.elevatorIds } }, data: { lastRevisionAt: toDay(day), lastRevisionWorkOrderId: id, version: { increment: 1 } } });
      }
      // Aşama 9: kusurdan açılan teklifin iş emri teslim edilince bağlı kusurlar "Giderildi"; ofise takip denetimi önerisi.
      if (w.quote) {
        const fixed = await tx.inspectionDefect.updateMany({ where: { quoteId: w.quote.id, status: { in: ['OPEN', 'QUOTED'] } }, data: { status: 'FIXED', fixedAt: deliveredAt, updatedAt: new Date() } });
        if (fixed.count) {
          await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'inspection.defects_fixed', entityType: 'work_order', entityId: id, after: { quoteId: w.quote.id, count: fixed.count }, ip });
          await notifyUsers(tx, auth.tenantId, await usersWithPermission(tx, 'inspection.manage'), 'inspection.follow_up_suggested', {
            workOrderId: id,
            number: w.number,
            building: w.building.name,
            elevatorIds: w.elevatorIds,
            defects: fixed.count,
          });
        }
      }
      const publicToken = newPublicToken();
      await tx.workOrder.update({
        where: { id },
        data: {
          status: 'DELIVERED',
          deliveredAt,
          deliveredById: auth.userId,
          receiverName: input.receiverName,
          signatureFileId,
          signatureMissingReason: signature ? '' : input.signatureMissingReason,
          managerInformed: true,
          deliveryNote: input.note,
          publicToken,
          warrantyUntil: toDay(warrantyUntil),
          maintenanceQuoteId,
          billingStatus: 'PENDING',
          holdReason: null,
          version: { increment: 1 },
        },
      });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'workorder.deliver',
        entityType: 'work_order',
        entityId: id,
        before: { status: w.status },
        after: { status: 'DELIVERED', receiverName: input.receiverName, signed: Boolean(signature), managerInformed: true, warrantyUntil, maintenanceQuoteId, ...(clientId ? { clientId } : {}) },
        ip,
      });
      // Yöneticiye SMS + tutanak PDF'i ekli e-posta: aynı işlemde giden kutusuna (hata teslimi bozmaz). Tutar/iç bilgi yok.
      const origin = await this.notify.origin(auth.tenantId, tx);
      const params = { number: w.number, link: `${origin}/portal/work-orders/${id}`, pdf: `${origin}/f/${publicToken}` };
      const kind = signature ? 'WORK_ORDER_DELIVERED' : 'WORK_ORDER_DELIVERED_UNSIGNED';
      const sent = await this.notify.toBuildingManager(tx, auth.tenantId, w.building.id, kind, signature ? { ...params, link: params.pdf } : params, {
        date: deliveredAt,
        ref: { type: 'work_order', id },
        dedupe: `${kind}:${id}`,
        attachments: [{ type: 'WORK_ORDER', id }],
      });
      if (sent.sms) {
        await tx.workOrder.update({ where: { id }, data: { managerSmsAt: new Date() } });
        await this.audit.log(tx, { tenantId: auth.tenantId, action: 'workorder.manager_sms', entityType: 'work_order', entityId: id, after: { phone: sent.sms, signed: Boolean(signature) } });
      }
      return { phone: sent.sms, detail: await this.reload(tx, auth, id) };
    }).catch(async (e: unknown) => {
      // Çevrimdışı tekrar gönderim (24.12.2026): bu teslim daha önce aynı kimlikle işlendiyse 409 yerine teslim edilmiş
      // iş emri döner. Sıralı tekrar durum denetiminden, eşzamanlı tekrar veritabanı tetikleyicisinden buraya düşer.
      if (!clientId || !(e instanceof AppError) || e.code !== 'WORK_ORDER_DELIVERED') throw e;
      const dup = await this.deliveredBefore(auth, id, clientId);
      if (!dup) throw e;
      return dup;
    });
    if ('duplicate' in r) return r.response;
    const phone = r.phone;
    // Teslimde kalan tutar (teklif + onaylı ek teklif − kısmi borçlar) cariye "faturalanacak" borç (Aşama 10).
    const charged = await this.account.chargeWorkOrderSafe(auth.tenantId, id, auth.userId);
    return { ...r.detail, ...(charged ? { billingStatus: 'DONE' } : {}), smsSent: Boolean(phone), duplicate: false };
  }

  /** Bu iş emri aynı `clientId` ile daha önce teslim edildiyse teslim yanıtı (SMS, borç, denetim kaydı yeniden yazılmaz). */
  private async deliveredBefore(auth: AuthContext, id: string, clientId: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const { w, access } = await this.loadWithAccess(tx, auth, id);
      if (!access.deliver) throw Errors.forbidden();
      if (w.status !== 'DELIVERED') return null;
      const first = await tx.auditLog.count({ where: { action: 'workorder.deliver', entityType: 'work_order', entityId: id, after: { path: ['clientId'], equals: clientId } } });
      if (!first) return null;
      const sms = await tx.workOrder.findUnique({ where: { id }, select: { managerSmsAt: true } });
      return { duplicate: true as const, response: { ...(await this.reload(tx, auth, id)), smsSent: Boolean(sms?.managerSmsAt), duplicate: true } };
    });
  }

  /** İptal (gerekçeli). Montajda bu iş emriyle açılan asansör arşivlenir; montaja alınan mevcut asansör aktif olur. */
  cancel(auth: AuthContext, id: string, reason: string, ip: string) {
    return this.run(auth.tenantId, async (tx) => {
      const { w } = await this.loadWithAccess(tx, auth, id);
      this.assertStatus(w, [...OPEN_STATUSES, 'COMPLETED']);
      await this.cancelIn(tx, auth, w, reason, ip);
      return this.reload(tx, auth, id);
    });
  }

  private async cancelIn(tx: Tx, auth: AuthContext, w: DetailRow, reason: string, ip: string) {
    const now = new Date();
    if (w.type === 'INSTALLATION') {
      if (w.createdElevatorId) await tx.elevator.updateMany({ where: { id: w.createdElevatorId, lifecycle: 'INSTALLING' }, data: { archivedAt: now, version: { increment: 1 } } });
      await tx.elevator.updateMany({ where: { id: { in: w.elevatorIds.filter((e) => e !== w.createdElevatorId) }, lifecycle: 'INSTALLING' }, data: { lifecycle: 'ACTIVE', version: { increment: 1 } } });
    }
    await tx.workOrder.update({ where: { id: w.id }, data: { status: 'CANCELLED', cancelledAt: now, cancelReason: reason, version: { increment: 1 } } });
    await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'workorder.cancel', entityType: 'work_order', entityId: w.id, before: { status: w.status }, after: { status: 'CANCELLED', reason }, ip });
    // Denetim 24.12.2026 (backend-saha-07): ekibe "iptal edildi" bildirimi (iptal edenin kendisine gitmez).
    const team = w.members.map((m) => m.userId).filter((u) => u !== auth.userId);
    await notifyUsers(tx, auth.tenantId, team, WORK_ORDER_CANCELLED_NOTIFICATION, { workOrderId: w.id, number: w.number, building: w.building.name });
  }

  /**
   * "Sil" (docs/01 §3): açık/tamamlanmış iş emri önce bugünkü iptal kuralıyla iptal edilir (montaj asansörü arşiv/aktif),
   * sonra gizlenir. Teslim edilmiş iş emri iptal edilemediği için silinemez.
   */
  delete(auth: AuthContext, id: string, reason: string, ip: string) {
    return this.run(auth.tenantId, (tx) => this.deleteInTx(tx, auth, id, reason, ip));
  }

  /**
   * Silmenin işlem içi hali. `closed`: yalnız test verisi temizliği (docs/01 B.5 "Toplu temizlik"): teslim edilmiş
   * iş emri iptal edilmeden (tutanak değişmeden) yalnız gizlenir; parası ve stoğu akışın önceki adımlarında geri alınır.
   */
  async deleteInTx(tx: Tx, auth: AuthContext, id: string, reason: string, ip: string, opts: { closed?: boolean; chain?: boolean } = {}) {
    await tx.$queryRaw`SELECT id FROM work_order WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
    const { w, access } = await this.loadWithAccess(tx, auth, id);
    if (!access.manage) throw Errors.forbidden();
    if (w.deletedAt) throw alreadyDeleted();
    if (w.status === 'DELIVERED' && !opts.closed) throw notDeletable();
    if (w.status !== 'CANCELLED' && w.status !== 'DELIVERED') await this.cancelIn(tx, auth, w, reason, ip);
    await tx.workOrder.update({ where: { id }, data: deleteStamp(auth.userId) });
    await this.audit.log(tx, {
      tenantId: auth.tenantId,
      userId: auth.userId,
      action: 'workorder.delete',
      entityType: 'work_order',
      entityId: id,
      before: { number: w.number, status: w.status },
      after: { reason, ...(opts.chain ? { chain: true } : {}), ...(opts.closed && w.status === 'DELIVERED' ? { hiddenClosed: true } : {}) },
      ip,
    });
    return { ok: true };
  }

  restore(auth: AuthContext, id: string, ip: string) {
    return this.run(auth.tenantId, async (tx) => {
      const { w } = await this.loadWithAccess(tx, auth, id);
      if (!w.deletedAt) throw notDeleted();
      await tx.workOrder.update({ where: { id }, data: RESTORE_STAMP });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'workorder.restore', entityType: 'work_order', entityId: id, after: { number: w.number }, ip });
      return this.reload(tx, auth, id);
    });
  }

  /** İş emrine ait dosya (adım/ek iş fotoğrafı, muayene belgesi, teslim imzası). */
  async file(auth: AuthContext, id: string, fileId: string) {
    const ok = await this.prisma.tx(auth.tenantId, async (tx) => {
      const { w } = await this.loadWithAccess(tx, auth, id);
      if (w.signatureFileId === fileId || w.notifiedBodyInspection?.files.some((f) => f.fileId === fileId) || w.steps.some((s) => s.photoFileIds.includes(fileId))) return true;
      return (await tx.workOrderEntry.count({ where: { workOrderId: id, photoFileIds: { has: fileId } } })) > 0;
    });
    if (!ok) throw Errors.notFound();
    const s = await this.prisma.tx(auth.tenantId, (tx) => tx.storedFile.findUnique({ where: { id: fileId } }));
    if (!s) throw Errors.notFound();
    return { mime: s.mime, stream: this.storage.read(s.storageKey) };
  }

  // ---------- Portal (bina yöneticisi) ----------

  private async portalWhere(tx: Tx, auth: AuthContext): Promise<Prisma.WorkOrderWhereInput> {
    const { managerBuildingIds } = await this.portal.scope(tx, auth.userId);
    return { buildingId: { in: managerBuildingIds }, status: { not: 'CANCELLED' }, deletedAt: null };
  }

  /**
   * Portal görünümü: durum, planlanan tarihler, tamamlanan adım sayısı, müşteriden beklenen işler, teslim bilgisi.
   * Fiyat, maliyet, malzeme, ekip içi notlar ve adım ayrıntısı yoktur (ayrı DTO).
   */
  private portalView(w: DetailRow, elevators: Map<string, { id: string; code: string; name: string }>, ackBy: { firstName: string; lastName: string } | null) {
    const counts = stepCounts(w.steps);
    return {
      id: w.id,
      number: w.number,
      type: w.type,
      status: w.status,
      holdReason: w.holdReason,
      title: w.title,
      building: { id: w.building.id, name: w.building.name },
      elevators: w.elevatorIds.map((e) => elevators.get(e)).filter((e) => e !== undefined),
      plannedStart: dayOrNull(w.plannedStart),
      plannedEnd: dayOrNull(w.plannedEnd),
      startedAt: w.startedAt,
      completedAt: w.completedAt,
      steps: { done: counts.done, total: counts.total },
      customerTasks: w.customerTasks.map((t) => ({ id: t.id, title: t.title, status: t.status })),
      pendingCustomerTasks: w.customerTasks.filter((t) => t.status === 'PENDING').map((t) => ({ id: t.id, title: t.title })),
      delivery: w.deliveredAt
        ? {
            deliveredAt: w.deliveredAt,
            receiverName: w.receiverName,
            signed: Boolean(w.signatureFileId),
            warrantyUntil: dayOrNull(w.warrantyUntil),
            acknowledgedAt: w.ackAt,
            acknowledgedBy: ackBy,
          }
        : null,
      canAcknowledge: w.status === 'DELIVERED' && !w.ackAt,
      hasDeliveryPdf: w.status === 'DELIVERED',
    };
  }

  private async portalLoad(tx: Tx, auth: AuthContext, id: string) {
    const w = await tx.workOrder.findFirst({ where: { id, ...(await this.portalWhere(tx, auth)) }, select: detailSelect });
    if (!w) throw Errors.notFound();
    return w;
  }

  portalList(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.workOrder.findMany({ where: await this.portalWhere(tx, auth), select: detailSelect, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 200 });
      const elevators = await this.elevatorMap(tx, rows.flatMap((r) => r.elevatorIds));
      const ackers = await this.userNames(tx, rows.map((r) => r.ackById));
      return rows.map((w) => this.portalView(w, elevators, w.ackById ? (ackers.get(w.ackById) ?? null) : null));
    });
  }

  portalGet(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const w = await this.portalLoad(tx, auth, id);
      const ackers = await this.userNames(tx, [w.ackById]);
      return this.portalView(w, await this.elevatorMap(tx, w.elevatorIds), w.ackById ? (ackers.get(w.ackById) ?? null) : null);
    });
  }

  private async userNames(tx: Tx, ids: (string | null)[]) {
    const list = ids.filter((x): x is string => Boolean(x));
    if (!list.length) return new Map<string, { firstName: string; lastName: string }>();
    return new Map((await tx.user.findMany({ where: { id: { in: list } }, select: { id: true, firstName: true, lastName: true } })).map((u) => [u.id, { firstName: u.firstName, lastName: u.lastName }]));
  }

  /** Portal kapsam denetimi (teslim tutanağı PDF'i için). */
  async assertPortalDelivered(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const w = await this.portalLoad(tx, auth, id);
      if (w.status !== 'DELIVERED') throw Errors.conflict('WORK_ORDER_NOT_DELIVERED');
    });
  }

  /** Bina yöneticisinin "Teslim aldım" onayı (kim, ne zaman, cihaz kaydedilir; ikinci kez yazılmaz). */
  portalAck(auth: AuthContext, id: string, meta: { ip: string; userAgent: string }) {
    return this.run(auth.tenantId, async (tx) => {
      const w = await this.portalLoad(tx, auth, id);
      if (w.status !== 'DELIVERED') throw Errors.conflict('WORK_ORDER_NOT_DELIVERED');
      if (!w.ackAt) {
        await tx.workOrder.update({ where: { id }, data: { ackAt: new Date(), ackById: auth.userId } });
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'workorder.ack', entityType: 'work_order', entityId: id, after: { userAgent: meta.userAgent }, ip: meta.ip });
      }
      const fresh = await this.portalLoad(tx, auth, id);
      const ackers = await this.userNames(tx, [fresh.ackById]);
      return this.portalView(fresh, await this.elevatorMap(tx, fresh.elevatorIds), fresh.ackById ? (ackers.get(fresh.ackById) ?? null) : null);
    });
  }

  // ---------- Tarama ----------

  /**
   * Saatlik tarama (tüm firmalar; tekrar çalıştırmak güvenli): planlanan başlangıçtan 1 gün önce ekibe hatırlatma;
   * planlanan bitişi geçen iş için ofise uyarı; onaylı revizyon/montaj teklifi 3 gün iş emrine dönüşmediyse ofise
   * hatırlatma; planlanmış işte malzeme eksikse ofise bir kez "malzeme eksik".
   */
  /**
   * Zamanlayıcının çağırdığı tarama. Denetim 24.12.2026 (backend-saha-11): hatırlatmalar acil değildir; gece yarısı
   * telefona düşmesin diye yalnız 08:30–21:00 (Türkiye saati) arasında çalışır. Pencere dışında null döner; işaretler
   * yazılmadığı için hatırlatma sabahki ilk taramada gider.
   */
  async scheduledScan(now = new Date()) {
    if (!inStaffReminderWindow(now)) return null;
    return this.scan(now);
  }

  async scan(now = new Date()) {
    const result = { startReminders: 0, overdue: 0, quoteReminders: 0, materialMissing: 0 };
    const day = istanbulDate(now);
    const tomorrow = addDays(day, 1);
    const tenants = await this.prisma.client.tenant.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
    for (const t of tenants) try {
      await this.prisma.tx(
        t.id,
        async (tx) => {
          const starting = await tx.workOrder.findMany({
            where: { status: { in: ['PLANNED', 'ON_HOLD', 'TO_PLAN'] }, plannedStart: toDay(tomorrow), OR: [{ startReminderFor: null }, { startReminderFor: { not: toDay(tomorrow) } }] },
            select: { id: true, number: true, building: { select: { name: true } }, members: { where: { removedAt: null }, select: { userId: true } } },
          });
          for (const w of starting) {
            await tx.workOrder.update({ where: { id: w.id }, data: { startReminderFor: toDay(tomorrow) } });
            await notifyUsers(tx, t.id, w.members.map((m) => m.userId), 'workorder.start_reminder', { workOrderId: w.id, number: w.number, building: w.building.name, plannedStart: tomorrow });
            result.startReminders++;
          }
          const office = await usersWithPermission(tx, 'workorder.manage');
          const late = await tx.workOrder.findMany({
            where: { status: { in: [...OPEN_STATUSES] }, plannedEnd: { lt: toDay(day) }, overdueWarnedFor: null },
            select: { id: true, number: true, plannedEnd: true, building: { select: { name: true } } },
          });
          for (const w of late) {
            await tx.workOrder.update({ where: { id: w.id }, data: { overdueWarnedFor: w.plannedEnd } });
            await notifyUsers(tx, t.id, office, 'workorder.overdue', { workOrderId: w.id, number: w.number, building: w.building.name, plannedEnd: dayText(w.plannedEnd!) });
            result.overdue++;
          }
          const quotes = await tx.quote.findMany({
            where: { status: 'APPROVED', type: { in: ['REVISION', 'INSTALLATION'] }, workOrderId: null, workOrderReminderAt: null, decidedAt: { lte: new Date(now.getTime() - 3 * 86_400_000) } },
            select: { id: true, number: true, revision: true, customer: { select: { name: true } } },
          });
          for (const q of quotes) {
            await tx.quote.update({ where: { id: q.id }, data: { workOrderReminderAt: now } });
            await notifyUsers(tx, t.id, office, 'workorder.quote_pending', { quoteId: q.id, number: q.revision ? `${q.number} / Rev.${q.revision}` : q.number, customer: q.customer.name, days: 3 });
            result.quoteReminders++;
          }
          const planned = await tx.workOrder.findMany({ where: { status: { in: ['PLANNED', 'IN_PROGRESS', 'ON_HOLD'] }, materialWarnedAt: null, materials: { some: {} } }, select: { id: true } });
          for (const w of planned) if (await this.checkMaterialMissing(tx, t.id, w.id)) result.materialMissing++;
        },
        { timeoutMs: 60_000 },
      );
    } catch (e) {
      tenantScanFailed('work_orders', t.id, e);
    }
    return result;
  }

  // ---------- PDF verisi ----------

  /** Teslim tutanağı verisi: fiyat, maliyet, malzeme ve iç not yoktur (kapsam denetimi çağırandadır). */
  async deliveryData(tenantId: string, where: { id: string } | { publicToken: string }) {
    return this.prisma.tx(tenantId, async (tx) => {
      const w = await tx.workOrder.findUnique({ where: 'id' in where ? { id: where.id } : { publicToken: where.publicToken }, select: detailSelect });
      if (!w || w.status !== 'DELIVERED') throw Errors.notFound();
      const elevators = await tx.elevator.findMany({ where: { id: { in: w.elevatorIds } }, select: { code: true, name: true, identityNo: true, driveType: true } });
      const signature = w.signatureFileId ? await tx.storedFile.findUnique({ where: { id: w.signatureFileId }, select: { storageKey: true, mime: true } }) : null;
      const deliveredBy = w.deliveredById ? await tx.user.findUnique({ where: { id: w.deliveredById }, select: { firstName: true, lastName: true } }) : null;
      return { w, elevators, signature, deliveredBy };
    });
  }
}

/** Kayıt verisinin istemciye dönen hali (maliyet içermez). */
function entryData(kind: string, data: Prisma.JsonValue) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  return data as Record<string, unknown>;
}
