import { alreadyDeleted, deleteStamp, deletedInfo, notDeletable, notDeleted, RESTORE_STAMP } from '../common/deletion.js';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import {
  arriveFaultSchema,
  completeFaultSchema,
  FAULT_OVERDUE_NOTIFICATION,
  FAULT_POSTPONED_DUE_NOTIFICATION,
  canPostponeFault,
  istanbulDate,
  postponeDay,
  postponeRange,
  postponeStartMs,
  type PostponeFaultInput,
  type RescueFaultInput,
  type LeaveSiteFaultInput,
  FAULT_CANCELLED_NOTIFICATION,
  FAULT_OFFICE_RESOLVED_NOTIFICATION,
  FAULT_REASSIGNED_NOTIFICATION,
  FAULT_RESCUED_NOTIFICATION,
  faultTargetMinutes,
  faultTargetStatus,
  type FaultTargets,
  createFaultSchema,
  faultListSchema,
  type OfficeResolveFaultInput,
  isWorkingTime,
  localParts,
  OPEN_FAULT_STATUSES,
  searchKey,
  type Checklist,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { nextDocumentNumber } from '../db/document-sequence.js';
import { Errors } from '../common/errors.js';
import type { UploadedFile } from '../common/images.js';
import { toPage } from '../common/pagination.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { StorageService } from '../storage/storage.service.js';
import { StockService } from '../stock/stock.service.js';
import { OnCallService, staffWhere } from '../oncall/oncall.service.js';
import { assertStartAllowed, checkSite, fieldLocation, locationData } from '../field/site-check.js';
import { qrPermissionInfo, useQrPermission } from '../field/qr-permission.service.js';
import { assertManagerInformed, clampCompletedAt, newPublicToken, splitUploads, storeUpload } from '../field/uploads.js';
import { ManagerNotifyService } from '../field/manager-notify.service.js';
import { MessageService } from '../messaging/message.service.js';
import { notifyUsers } from '../messaging/outbox.js';
import { AccountService } from '../account/account.service.js';
import { HttpStatus } from '@nestjs/common';
import { AppError } from '../common/errors.js';
import { isUniqueClientId, occurredAtOr } from '../common/offline.js';
import { PENDING_PART_REQUEST_STATUSES, type FaultSmsInput } from '@artlift/shared';
import { refreshFaultAwaitingParts } from './part-request-sync.js';
import { reachableAlertUsers } from './alert-users.js';
import { notifyTasksOfCancelledRef } from '../tasks/tasks.service.js';
import { approvedFaultParts } from './approved-parts.js';
import { FieldChargeService } from '../account/field-charge.service.js';
import { fieldSelect as partRequestSelect, fieldView as partRequestFieldView } from './part-request-views.js';
import type { Prisma } from '../generated/prisma/client.js';
import { usersWithoutPush } from '../messaging/app-push.js';
import { usersWithPermission } from '../contracts/common.js';
import { SurveyService } from './survey.service.js';
import { elevatorWarranty } from '../registry/warranty.service.js';
import { registerJob, trackJob, tenantScanFailed } from '../common/job-heartbeat.js';

type CreateInput = z.output<typeof createFaultSchema>;
type ArriveInput = z.output<typeof arriveFaultSchema>;
type CompleteInput = z.output<typeof completeFaultSchema>;
type ListQuery = z.output<typeof faultListSchema>;

/** Türkiye günü başı (sabit UTC+3). */
const dayStart = (d: string) => new Date(`${d}T00:00:00+03:00`);

/** Mahsur kalma SMS'i en fazla bu kadar kez gönderilir (ilk + tekrarlar). */
export const MAX_TRAPPED_ALERTS = 6;
/**
 * Denetim 24.12.2026 (backend-saha-01): atanmış ama atanan kişinin henüz tepki vermediği arıza ("Gördüm" / "Yola
 * çıktım" yok, sahaya varılmamış). Mahsur kalmada bu durum "üstlenildi" sayılmaz; tekrar uyarıları sürer.
 */
const UNSEEN_ASSIGNED: Prisma.FaultWhereInput = { status: 'ASSIGNED', seenAt: null, departedAt: null, arrivedAt: null };

const userRef = { select: { id: true, firstName: true, lastName: true, phone: true } } as const;
const closerRef = { select: { id: true, firstName: true, lastName: true } } as const;
const elevatorRef = {
  select: {
    id: true,
    code: true,
    name: true,
    type: true,
    identityNo: true,
    runState: true,
    archivedAt: true,
    // Ar-Ge tur 11: "Garanti kapsamında — ücret yazma" uyarısı
    warrantyStatus: true,
    warrantyUntil: true,
    // 33. tur: atama listesinde "Önerilen" (asansörün arıza/bakım teknisyeni)
    faultTechnicianId: true,
    maintenanceTechnicianId: true,
    building: {
      select: {
        id: true,
        name: true,
        region: true,
        address: true,
        district: true,
        city: true,
        latitude: true,
        longitude: true,
        managerName: true,
        managerPhone: true,
        customer: { select: { id: true, name: true, phone: true } },
      },
    },
  },
} as const;

const listSelect = {
  id: true,
  number: true,
  status: true,
  trapped: true,
  urgent: true,
  description: true,
  reporterName: true,
  reporterPhone: true,
  source: true,
  outOfHours: true,
  assignMethod: true,
  createdAt: true,
  assignedAt: true,
  arrivedAt: true,
  departedAt: true,
  seenAt: true,
  resolvedAt: true,
  runState: true,
  cause: true,
  locationStatus: true,
  startMethod: true,
  signatureFileId: true,
  managerInformed: true,
  alertCount: true,
  rescuedAt: true,
  awaitingParts: true,
  leftSiteAt: true,
  postponedUntil: true,
  postponeReason: true,
  version: true,
  assignee: userRef,
  openedBy: userRef,
  elevator: elevatorRef,
} satisfies Prisma.FaultSelect;
type ListRow = Prisma.FaultGetPayload<{ select: typeof listSelect }>;

const num = (d: Prisma.Decimal | null) => (d === null ? null : Number(d));
function view(f: ListRow, targets: FaultTargets) {
  const b = f.elevator.building;
  return {
    ...f,
    postponedUntil: postponeDay(f.postponedUntil),
    signed: Boolean(f.signatureFileId),
    // Ar-Ge tur 8: sahaya varış hedefi (dk). İstemci kalan/gecikti sayacını açılış anı + bu süreyle, sunucu saatine göre hesaplar.
    targetMinutes: faultTargetMinutes(f, targets),
    elevator: { ...f.elevator, building: { ...b, latitude: num(b.latitude), longitude: num(b.longitude) } },
  };
}

/** Hedef aşıldı taraması: hedefi bundan daha önce dolan (eski) arızalara bildirim gitmez (ilk açılışta yığılma olmasın). */
export const TARGET_ALERT_MAX_LATE_MS = 24 * 60 * 60_000;

/**
 * Ar-Ge tur 8: açık, sahaya varılmamış ve hedef süresi geçmiş arızalar (öncelik başına açılış anı sınırı).
 * Liste süzgeci ("Gecikenler") ve bildirim taraması aynı koşulu kullanır.
 */
export function overdueWhere(targets: FaultTargets, now: Date): Prisma.FaultWhereInput {
  const cutoff = (m: number) => new Date(now.getTime() - m * 60_000);
  // 23.12.2026: ertelenen arızada süre ertelenen günün 09:00'ından (06:00 UTC) sayılır: o gün kesimden önce başlamış olmalı.
  const tier = (m: number): Prisma.FaultWhereInput => ({
    createdAt: { lte: cutoff(m) },
    OR: [{ postponedUntil: null }, { postponedUntil: { lte: new Date(`${new Date(cutoff(m).getTime() - 6 * 3_600_000).toISOString().slice(0, 10)}T00:00:00Z`) } }],
  });
  return {
    status: { in: [...OPEN_FAULT_STATUSES] },
    arrivedAt: null,
    OR: [
      { trapped: true, ...tier(targets.trappedMinutes) },
      { trapped: false, urgent: true, ...tier(targets.urgentMinutes) },
      { trapped: false, urgent: false, ...tier(targets.normalMinutes) },
    ],
  };
}

@Injectable()
export class FaultService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Arıza');
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly storage: StorageService,
    private readonly onCall: OnCallService,
    private readonly notify: ManagerNotifyService,
    private readonly stock: StockService,
    private readonly account: AccountService,
    private readonly messages: MessageService,
    private readonly surveys: SurveyService,
    private readonly fieldCharges: FieldChargeService,
  ) {}

  /** Mahsur kalma tekrar uyarısı her dakika kontrol edilir (testte kapalı; testler elle çağırır). */
  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    registerJob('fault_escalation', 60_000);
    registerJob('fault_targets', 60_000);
    registerJob('fault_postponed', 60_000);
    this.timer = setInterval(() => {
      void trackJob('fault_escalation', () => this.escalate()).catch((e) => this.logger.error(e));
      // Ar-Ge tur 8: hedef süre aşıldı uyarısı (her dakika; arıza başına bir kez).
      void trackJob('fault_targets', () => this.targetAlerts()).catch((e) => this.logger.error(e));
      // 23.12.2026: ertelenen arızanın günü geldi hatırlatması (09:00'dan sonra, erteleme başına bir kez).
      void trackJob('fault_postponed', () => this.postponedDue()).catch((e) => this.logger.error(e));
    }, 60_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // ---------- Okuma ----------

  private searchWhere(q: string): Prisma.FaultWhereInput {
    const words = searchKey(q).split(' ').filter(Boolean);
    return {
      AND: words.map((w) => ({
        OR: [
          { number: { contains: w, mode: 'insensitive' } },
          { elevator: { search: { contains: w } } },
          { elevator: { building: { search: { contains: w } } } },
          { elevator: { building: { customer: { search: { contains: w } } } } },
        ],
      })),
    };
  }

  /** Ofis listesi; son 30 günde aynı asansörde başka arıza varsa "tekrarlayan" sayısı döner. */
  async list(auth: AuthContext, q: ListQuery) {
    const { targets } = await this.settings.faultSettings(auth.tenantId);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const where: Prisma.FaultWhereInput = {
        deletedAt: null,
        ...(q.tab === 'open' ? { status: { in: [...OPEN_FAULT_STATUSES] } } : q.tab === 'resolved' ? { status: 'RESOLVED' } : {}),
        ...(q.status ? { status: q.status } : {}),
        ...(q.assigneeId ? { assigneeId: q.assigneeId } : {}),
        ...(q.elevatorId ? { elevatorId: q.elevatorId } : {}),
        ...(q.trapped ? { trapped: true } : {}),
        ...(q.urgent ? { urgent: true, trapped: false } : {}),
        ...(q.region || q.customerId ? { elevator: { building: { ...(q.region ? { region: q.region } : {}), ...(q.customerId ? { customerId: q.customerId } : {}) } } } : {}),
        ...(q.awaitingParts ? { awaitingParts: true } : {}),
        ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: dayStart(q.from) } : {}), ...(q.to ? { lt: new Date(dayStart(q.to).getTime() + 86_400_000) } : {}) } } : {}),
        ...(q.cause ? { cause: q.cause === 'NONE' ? null : q.cause } : {}),
        ...(q.q ? this.searchWhere(q.q) : {}),
      };
      if (q.overdue) where.AND = [...((where.AND as Prisma.FaultWhereInput[] | undefined) ?? []), overdueWhere(targets, new Date())];
      // "En çok arıza" satırından açılan liste: sayıma girenler (iptal ve kullanıcı hatası hariç) — sayı satırla aynı.
      if (q.counted)
        where.AND = [...((where.AND as Prisma.FaultWhereInput[] | undefined) ?? []), { status: { not: 'CANCELLED' } }, { OR: [{ cause: null }, { cause: { not: 'USER_ERROR' } }] }];
      const rows = await tx.fault.findMany({
        where,
        select: listSelect,
        orderBy: q.tab === 'open' ? [{ trapped: 'desc' }, { urgent: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }] : [{ createdAt: 'desc' }, { id: 'desc' }],
        take: q.limit + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      });
      const page = toPage(rows, q.limit);
      const recent = await this.recentCounts(tx, page.items.map((r) => r.elevator.id));
      const grouped = await tx.fault.groupBy({ by: ['status'], where: { status: { in: [...OPEN_FAULT_STATUSES] } }, _count: { _all: true } });
      const counts = { OPEN: 0, ASSIGNED: 0, IN_PROGRESS: 0, TRAPPED: 0, URGENT: 0, AWAITING_PARTS: 0, ELEVATORS_WAITING_PARTS: 0 } as Record<string, number>;
      for (const g of grouped) counts[g.status] = g._count._all;
      // Üst banttaki özet sayılar (tasarım 27. tur): açık arızalardan mahsur kalma ve parça onayı bekleyenler.
      const open = { status: { in: [...OPEN_FAULT_STATUSES] } };
      [counts.TRAPPED, counts.URGENT, counts.AWAITING_PARTS, counts.ELEVATORS_WAITING_PARTS] = await Promise.all([
        tx.fault.count({ where: { ...open, trapped: true } }),
        tx.fault.count({ where: { ...open, urgent: true, trapped: false } }),
        tx.fault.count({ where: { ...open, awaitingParts: true } }),
        // 18.12 (Cenk): "Yedek parça bekleniyor" ile giderilen asansörler arıza sayfasında da görünsün.
        tx.elevator.count({ where: { runState: 'WAITING_PARTS', archivedAt: null } }),
      ]);
      return { ...page, items: page.items.map((r) => ({ ...view(r, targets), recentCount: Math.max(0, (recent.get(r.elevator.id) ?? 1) - 1) })), counts };
    });
  }

  /** Son 30 günde asansör başına arıza sayısı (tekrar eden arıza tespiti). */
  private async recentCounts(tx: Tx, elevatorIds: string[]) {
    if (!elevatorIds.length) return new Map<string, number>();
    const since = new Date(Date.now() - 30 * 86_400_000);
    const g = await tx.fault.groupBy({ by: ['elevatorId'], where: { elevatorId: { in: [...new Set(elevatorIds)] }, createdAt: { gte: since }, status: { not: 'CANCELLED' } }, _count: { _all: true } });
    return new Map(g.map((x) => [x.elevatorId, x._count._all]));
  }

  /** Teknisyen ekranı: havuz (üstlenilmemiş), bana atananlar, sahada olduğum arıza. */
  async mine(auth: AuthContext) {
    const { targets } = await this.settings.faultSettings(auth.tenantId);
    const v = (f: ListRow) => view(f, targets);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const [pool, mine, active] = [
        await tx.fault.findMany({ where: { status: 'OPEN' }, select: listSelect, orderBy: [{ trapped: 'desc' }, { urgent: 'desc' }, { createdAt: 'asc' }], take: 100 }),
        await tx.fault.findMany({ where: { assigneeId: auth.userId, status: { in: ['ASSIGNED', 'IN_PROGRESS'] } }, select: listSelect, orderBy: [{ trapped: 'desc' }, { urgent: 'desc' }, { createdAt: 'asc' }], take: 100 }),
        await tx.fault.findFirst({ where: { assigneeId: auth.userId, status: 'IN_PROGRESS' }, select: listSelect }),
      ];
      const done = await tx.fault.findMany({
        where: { assigneeId: auth.userId, status: 'RESOLVED', resolvedAt: { gte: new Date(Date.now() - 7 * 86_400_000) } },
        select: listSelect,
        orderBy: { resolvedAt: 'desc' },
        take: 30,
      });
      return { pool: pool.map(v), mine: mine.map(v), done: done.map(v), active: active ? v(active) : null };
    });
  }

  async get(auth: AuthContext, id: string) {
    const { targets } = await this.settings.faultSettings(auth.tenantId);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const f = await tx.fault.findUnique({ where: { id }, include: { assignee: userRef, openedBy: userRef, officeClosedBy: closerRef, elevator: elevatorRef } });
      if (!f) throw Errors.notFound();
      this.assertCanView(auth, f);
      return {
        ...this.detail(f),
        targetMinutes: faultTargetMinutes(f, targets),
        ...(await this.partsInfo(tx, id)),
        ...(await deletedInfo(tx, f)),
        // Ar-Ge tur 11: garanti uyarısı (yalnız uyarır, borç yazmayı engellemez) ve memnuniyet anketi (yalnız ofis).
        warranty: elevatorWarranty(f.elevator),
        survey: auth.permissions.has('fault.read') ? await this.surveys.forFault(tx, id) : null,
        // Ar-Ge tur 6 kalanları: "Yolcular kurtarıldı"yı işaretleyen ve QR'sız varışın ofis izni.
        rescuedBy: f.rescuedById ? await tx.user.findUnique({ where: { id: f.rescuedById }, select: closerRef.select }) : null,
        qrPermission: f.qrPermissionId ? await qrPermissionInfo(tx, f.qrPermissionId) : null,
      };
    });
  }

  /**
   * Ek istekler 1: arızanın parça talepleri (fiyatsız saha görünümü) ve kapatma formunu dolduracak onaylı parçalar.
   * Onaylı parçalar bağlı teklifin malzeme kalemlerinden (ofis kayıtsız parçanın karşılığını seçmiş olabilir) ve
   * talepte kayıtsız kalıp teklife aynı adla giren kalemlerden gelir; işçilik kalemleri girmez. Fiyat yok.
   */
  private async partsInfo(tx: Tx, faultId: string) {
    const rows = await tx.faultPartRequest.findMany({ where: { faultId, deletedAt: null }, select: partRequestSelect, orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }] });
    // 19.12 (Cenk): ofisin arızadan doğrudan açtığı teklifler (parça talebine bağlı olmayanlar) de süreçle görünür.
    // Fiyat yok; onaylı teklifin malzeme kalemleri kapatma formuna hazır gelir (borç arıza kapanınca yazılır).
    const requestQuoteIds = rows.map((r) => r.quoteId).filter((v): v is string => Boolean(v));
    const quotes = await tx.quote.findMany({
      where: { faultId, id: { notIn: requestQuoteIds }, status: { not: 'SUPERSEDED' }, deletedAt: null },
      select: {
        id: true,
        number: true,
        type: true,
        status: true,
        createdAt: true,
        sentAt: true,
        decidedAt: true,
        cancelledAt: true,
        workDoneAt: true,
        lines: { select: { materialId: true, name: true, quantity: true, unit: true }, orderBy: { position: 'asc' } },
      },
      orderBy: { createdAt: 'asc' },
    });
    const approvedParts = await approvedFaultParts(tx, faultId);
    return {
      partRequests: rows.map(partRequestFieldView),
      approvedParts,
      faultQuotes: quotes.map((q) => ({
        id: q.id,
        number: q.number,
        type: q.type,
        status: q.status,
        createdAt: q.createdAt,
        sentAt: q.sentAt,
        decidedAt: q.decidedAt,
        cancelledAt: q.cancelledAt,
        // Malzeme kalemleri (işçilik değil); fiyatsız.
        parts: q.lines.filter((l) => l.materialId).map((l) => ({ name: l.name, quantity: Number(l.quantity.toFixed(3)), unit: l.unit })),
      })),
    };
  }

  /** Portal ve PDF için iç okuma (kapsam denetimi çağırandadır). Ofisin iç notu bu yoldan hiç çıkmaz. */
  async getInternal(tenantId: string, id: string) {
    return this.prisma.tx(tenantId, async (tx) => {
      const f = await tx.fault.findUnique({ where: { id }, include: { assignee: userRef, openedBy: userRef, elevator: elevatorRef } });
      if (!f || f.deletedAt) throw Errors.notFound();
      const { internalNote: _internal, postponeReason: _reason, postponeNotifiedAt: _notified, repeatReports: _reports, ...rest } = this.detail(f);
      return rest;
    });
  }

  /** Yöneticiye SMS ile giden form bağlantısı (müşteri yolu: iç not yok). */
  async getByPublicToken(tenantId: string, token: string) {
    return this.prisma.tx(tenantId, async (tx) => {
      const f = await tx.fault.findUnique({ where: { publicToken: token }, include: { assignee: userRef, openedBy: userRef, elevator: elevatorRef } });
      if (!f || f.status !== 'RESOLVED' || f.deletedAt) throw Errors.notFound();
      const { internalNote: _internal, postponeReason: _reason, postponeNotifiedAt: _notified, repeatReports: _reports, ...rest } = this.detail(f);
      return rest;
    });
  }

  private detail(f: Prisma.FaultGetPayload<{ include: { assignee: typeof userRef; openedBy: typeof userRef; elevator: typeof elevatorRef } }> & { officeClosedBy?: { id: string; firstName: string; lastName: string } | null }) {
    const b = f.elevator.building;
    return {
      ...f,
      postponedUntil: postponeDay(f.postponedUntil),
      latitude: num(f.latitude),
      longitude: num(f.longitude),
      elevator: { ...f.elevator, building: { ...b, latitude: num(b.latitude), longitude: num(b.longitude) } },
    };
  }

  /** Ofis (fault.read) hepsini; teknisyen havuzdakini, kendine atananı ve kendi açtığını görür. */
  private assertCanView(auth: AuthContext, f: { status: string; assigneeId: string | null; openedById: string }) {
    if (auth.permissions.has('fault.read')) return;
    if (f.assigneeId === auth.userId || f.openedById === auth.userId) return;
    if (auth.permissions.has('fault.claim') && f.status === 'OPEN') return;
    throw Errors.notFound();
  }

  // ---------- Açma ve yönlendirme ----------

  /** Üstlenebilecek personel (havuz bildirimleri). */
  private async claimers(tx: Tx, tenantId: string, now = new Date()) {
    // Aşama 12: bugün onaylı izinde olan personel havuz / mahsur kalma bildirimi almaz.
    const away = await this.onCall.onLeaveIds(tenantId, localParts(now).date, tx);
    const rows = await tx.user.findMany({ where: { ...staffWhere, roleAssignments: { some: { role: { permissions: { some: { permission: 'fault.claim' } } } } } }, select: { id: true } });
    return rows.filter((u) => !away.has(u.id));
  }

  /** Nöbetçi (izindeyse yok sayılır; arıza yetkililere düşer). */
  private async onCallUser(tenantId: string, now: Date) {
    const r = await this.onCall.now({ tenantId } as AuthContext, now);
    return r.onLeave ? null : r.user;
  }

  /**
   * Mahsur kalma/nöbetçisiz arızada SMS alacak yetkililer: ayardakiler, yoksa firma yetkilileri.
   * Denetim 24.12.2026: ayardaki pasif/ayrılmış kişiler atlanır; aktif kimse kalmadıysa firma yetkililerine dönülür.
   * Denetim 24.12.2026 (backend-saha-21): bugün onaylı izinde olanlar da atlanır (havuz bildirimleriyle aynı kural);
   * listede ulaşılabilir kimse kalmadıysa uyarı firma yetkililerine gider. Yetkililerin hepsi izindeyse yine de onlara
   * gider (uyarı sahipsiz kalmasın).
   */
  private async alertUserIds(tenantId: string, now = new Date()) {
    const cfg = await this.settings.faultSettings(tenantId);
    return this.prisma.tx(tenantId, (tx) => reachableAlertUsers(tx, cfg.alertUserIds, now));
  }

  private notifyUsers(tx: Tx, tenantId: string, userIds: string[], type: string, data: Record<string, unknown>) {
    return notifyUsers(tx, tenantId, userIds, type, data);
  }

  private async assertStaff(tx: Tx, userId: string) {
    const ok = await tx.user.count({ where: { ...staffWhere, id: userId } });
    if (!ok) throw Errors.badRequest('STAFF_NOT_FOUND');
  }

  /**
   * Arıza açma. Atanan kişi verilmişse ona; mesai dışındaysa o haftanın nöbetçisine; değilse havuza düşer.
   * Mahsur kalmada tüm teknisyenlere bildirim ve nöbetçiye + yetkililere SMS gider.
   */
  async create(auth: AuthContext, input: CreateInput, ip: string, source: 'OFFICE' | 'PORTAL' = 'OFFICE') {
    if (input.assigneeId && !auth.permissions.has('fault.assign')) throw Errors.forbidden();
    // Saha taraması 19.12 (hata 12): atama yetkisi olmayan ama arıza üstlenebilen kişi (teknisyen) açtığı arızada
    // kendine atanır; havuza düşüp kendi arızasını yeniden üstlenmek zorunda kalmaz. Portal bildirimi bu kurala girmez.
    const self = source === 'OFFICE' && !input.assigneeId && !auth.permissions.has('fault.assign') && auth.permissions.has('fault.claim');
    // Çevrimdışı kuyruk (24.12.2026): aynı kimlikle daha önce açılmış arıza varsa yenisi açılmaz, bildirim/SMS gitmez.
    const clientId = input.clientId ?? null;
    if (clientId) {
      const dup = await this.duplicateCreate(auth, clientId);
      if (dup) return dup;
    }
    if (self) input = { ...input, assigneeId: auth.userId };
    // Denetim 24.12.2026 (backend-saha-09): portaldan gelen bildirim, asansörde açık arıza varsa ona eklenir.
    if (source === 'PORTAL') {
      const merged = await this.mergePortalReport(auth, input, ip);
      if (merged) return merged;
    }
    const now = new Date();
    // Telefonda açıldığı an (çekimsizken geç gelebilir): açılış anı odur; yönlendirme (mesai/nöbet) sunucu anına göredir.
    const openedAt = occurredAtOr(input.occurredAt, now);
    const outOfHours = !isWorkingTime(now, await this.settings.workHours(auth.tenantId));
    const onCall = outOfHours && !input.assigneeId ? await this.onCallUser(auth.tenantId, now) : null;
    // Personele SMS yalnızca mesai dışında (proje sahibinin kararı, 09.12.2026); mesai içinde uygulama + anlık bildirim.
    // Denetim 24.12.2026 (backend-saha-02): mesai dışında elle atanan kişiye de SMS gider (mahsurda yetkililerle birlikte
    // listeye girer; diğerlerinde "Size arıza atandı"). Kendine açan teknisyene gitmez.
    const manual = outOfHours && input.assigneeId && !self ? input.assigneeId : null;
    const smsKind = input.trapped
      ? outOfHours
        ? 'FAULT_TRAPPED'
        : null
      : onCall
        ? 'FAULT_ON_CALL'
        : manual
          ? 'FAULT_ASSIGNED'
          : outOfHours && !input.assigneeId
            ? 'FAULT_NO_ON_CALL'
            : null;
    const alertIds = input.trapped ? await this.alertUserIds(auth.tenantId) : [];
    const smsTo = !smsKind
      ? []
      : smsKind === 'FAULT_ON_CALL'
        ? [onCall!.id]
        : smsKind === 'FAULT_ASSIGNED'
          ? [manual!]
          : [...(onCall ? [onCall.id] : []), ...(manual ? [manual] : []), ...(alertIds.length ? alertIds : await this.alertUserIds(auth.tenantId))];

    const created = await this.prisma.tx(auth.tenantId, async (tx) => {
      const e = await tx.elevator.findUnique({ where: { id: input.elevatorId }, select: { id: true, code: true, name: true, archivedAt: true, runState: true, buildingId: true, building: { select: { name: true, address: true, customerId: true } } } });
      if (!e) throw Errors.badRequest('ELEVATOR_NOT_FOUND');
      if (e.archivedAt) throw Errors.conflict('ELEVATOR_ARCHIVED');
      if (input.assigneeId) await this.assertStaff(tx, input.assigneeId);
      const assigneeId = input.assigneeId ?? onCall?.id ?? null;
      const number = await nextDocumentNumber(tx, auth.tenantId, 'FAULT', 'AR', now);
      const f = await tx.fault.create({
        data: {
          tenantId: auth.tenantId,
          number,
          clientId,
          createdAt: openedAt,
          elevatorId: e.id,
          status: assigneeId ? 'ASSIGNED' : 'OPEN',
          trapped: input.trapped,
          // Mahsur zaten en üst öncelik; ikisi birlikte işaretlenmez.
          urgent: !input.trapped && !!input.urgent,
          description: input.description,
          // Müşteri portalından gelen bildirimde iç not olmaz.
          internalNote: source === 'PORTAL' ? '' : input.internalNote,
          reporterName: input.reporterName,
          reporterPhone: input.reporterPhone ?? null,
          source,
          outOfHours,
          openedById: auth.userId,
          assigneeId,
          assignMethod: self ? 'CLAIM' : input.assigneeId ? 'ASSIGN' : onCall ? 'ON_CALL' : null,
          assignedAt: assigneeId ? now : null,
          // Kendi açtığı arızayı teknisyen görmüş sayılır (19.12.2026 "Gördüm").
          seenAt: self ? now : null,
          alertCount: input.trapped ? 1 : 0,
          lastAlertAt: input.trapped ? now : null,
          // İptalde geri dönülecek durum: yalnız bu arıza asansörü "Çalışmıyor" yaptıysa saklanır.
          priorRunState: input.notWorking && e.runState !== 'NOT_WORKING' ? e.runState : null,
        },
      });
      if (input.notWorking) await tx.elevator.update({ where: { id: e.id }, data: { runState: 'NOT_WORKING' } });
      const data = { faultId: f.id, number, building: e.building.name, elevator: e.name, trapped: input.trapped };
      // Kendine açtığı arıza için kişiye bildirim gitmez.
      if (assigneeId && !self) await this.notifyUsers(tx, auth.tenantId, [assigneeId], input.trapped ? 'fault.trapped' : 'fault.assigned', data);
      let notified: string[] = [];
      if (!assigneeId || input.trapped) {
        notified = (await this.claimers(tx, auth.tenantId, now)).map((u) => u.id).filter((id) => id !== assigneeId);
        await this.notifyUsers(tx, auth.tenantId, notified, input.trapped ? 'fault.trapped' : 'fault.new', data);
      }
      // Kullanıcı denemesi (ofis-elif, yetkili-selim): mahsur kalma yalnız teknisyenlerin zilindeydi; SMS alan seçili
      // yetkililer ve arıza dağıtan ofis (fault.assign) zilde görmüyordu. Gereksinim B.0/B.2: mahsurda personele zil +
      // anlık bildirim (acil). Açan kişiye kendi kaydı için bildirim gitmez.
      if (input.trapped) {
        const skip = new Set([...(assigneeId ? [assigneeId] : []), ...notified, auth.userId]);
        const watchers = [...new Set([...alertIds, ...(await usersWithPermission(tx, 'fault.assign'))])].filter((id) => !skip.has(id));
        await this.notifyUsers(tx, auth.tenantId, watchers, 'fault.trapped', data);
      }
      // Aşama 14 (Karar 8): anlık bildirim alamayan kişiye (Google servisi olmayan telefon, web aboneliği yok) mahsur
      // kalmada ve kendisine atanan arızada mesai içinde de SMS.
      if (!outOfHours) {
        const urgentTo = (input.trapped ? [...(assigneeId ? [assigneeId] : []), ...notified] : assigneeId ? [assigneeId] : []).filter((id) => id !== auth.userId);
        const noPush = await usersWithoutPush(tx, urgentTo);
        if (noPush.length) {
          const kind = input.trapped ? 'FAULT_TRAPPED' : 'FAULT_ON_CALL';
          const link = `${await this.notify.origin(auth.tenantId, tx)}/field/faults/${f.id}`;
          await this.notify.toStaff(tx, auth.tenantId, noPush, kind, { building: e.building.name, address: e.building.address ?? '', elevator: e.name, number, link }, { ref: { type: 'fault', id: f.id }, dedupe: `${kind}:${f.id}:nopush` });
        }
      }
      // SMS'ler aynı işlemde giden kutusuna yazılır; işçi gönderir (istek SMS'i beklemez).
      if (smsKind) {
        const link = `${await this.notify.origin(auth.tenantId, tx)}/field/faults/${f.id}`;
        const params = { building: e.building.name, address: e.building.address ?? '', elevator: e.name, number, link };
        await this.notify.toStaff(tx, auth.tenantId, smsTo, smsKind, params, { ref: { type: 'fault', id: f.id }, dedupe: `${smsKind}:${f.id}:1` });
      }
      // Portaldan bildirene "arızanız alındı" e-postası (e-postası varsa, kapatmadıysa, carinin e-posta ayarı açıksa).
      if (source === 'PORTAL')
        await this.messages.enqueue(tx, auth.tenantId, {
          kind: 'FAULT_RECEIVED',
          channels: ['EMAIL'],
          target: { type: 'USER', userId: auth.userId, customerId: e.building.customerId, buildingId: e.buildingId },
          params: { building: e.building.name, elevator: e.name, number },
          ref: { type: 'fault', id: f.id },
          dedupe: `FAULT_RECEIVED:${f.id}`,
        });
      // Kullanıcı denemesi düzeltmeleri (18.12.2026, proje sahibi kararı): ofisin panelden açtığı arızada bina
      // yöneticisine kısa "arızanız alındı" SMS'i. Yalnız bina kartındaki yönetici telefonuna (cariye düşmez). Mahsur
      // arızada gönderilmez: yönetici üstlenmede "ekip yolda" (acil) SMS'ini alır, çift SMS olmasın. Carinin SMS
      // ayarı, firmanın bu mesajı kapatması, sessiz saat ve "uygulamada bildirimi açık olana SMS gönderme" geçerlidir.
      if (source === 'OFFICE' && !input.trapped)
        await this.messages.enqueue(tx, auth.tenantId, {
          kind: 'FAULT_OFFICE_RECEIVED',
          channels: ['SMS'],
          target: { type: 'BUILDING_MANAGER', buildingId: e.buildingId, managerOnly: true },
          params: { building: e.building.name, elevator: e.name, number },
          ref: { type: 'fault', id: f.id },
          dedupe: `FAULT_OFFICE_RECEIVED:${f.id}`,
          createdById: auth.userId,
        });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'fault.create',
        entityType: 'fault',
        entityId: f.id,
        after: {
          number,
          elevator: e.code,
          trapped: input.trapped,
          urgent: !input.trapped && !!input.urgent,
          outOfHours,
          assigneeId,
          assignMethod: f.assignMethod,
          // Çevrimdışı açılıp geç gelen kayıt: telefondaki an ile sunucuya ulaştığı an ayrı görünür.
          ...(openedAt.getTime() !== now.getTime() ? { occurredAt: openedAt, receivedAt: now } : {}),
          ...(clientId ? { clientId } : {}),
        },
        ip,
      });
      return { id: f.id, number, status: f.status, assigneeId, elevator: e };
    }).catch(async (e: unknown) => {
      // Aynı kimlikle eşzamanlı iki istek: tekil dizin ikincisini reddeder; ilk kayıt dönülür (500 değil).
      if (!clientId || !isUniqueClientId(e)) throw e;
      const dup = await this.duplicateCreate(auth, clientId);
      if (!dup) throw e;
      return dup;
    });
    if ('duplicate' in created) return created;

    return { id: created.id, number: created.number, status: created.status, assigneeId: created.assigneeId, outOfHours, duplicate: false };
  }

  /**
   * Denetim 24.12.2026 (backend-saha-09): asansörde açık arıza varken portaldan gelen bildirim yeni arıza açmaz (beş
   * sakin bildirirse beş arıza, beş bildirim, gece beş SMS çıkıyordu). Bildiren kişi ve yazdığı, mevcut arızaya "bir
   * kişi daha bildirdi" notu olarak eklenir; personele yeni bildirim/SMS gitmez. Bildirene "arızanız alındı" e-postası
   * yine gider (kişi başına bir kez). İstisna: yeni bildirim MAHSUR diyorsa ve mevcut arıza mahsur değilse birleştirilmez;
   * olağan akışla yeni (mahsur) arıza açılır, uyarılar eksiksiz çıkar. Dönen null: birleştirilecek arıza yok.
   */
  private async mergePortalReport(auth: AuthContext, input: CreateInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const open = await tx.fault.findFirst({
        where: { elevatorId: input.elevatorId, status: { in: [...OPEN_FAULT_STATUSES] }, deletedAt: null, ...(input.trapped ? { trapped: true } : {}) },
        orderBy: [{ trapped: 'desc' }, { createdAt: 'asc' }],
        select: { id: true },
      });
      if (!open) return null;
      // Satır kilidi: aynı anda gelen iki bildirim birbirinin notunu ezmesin.
      await tx.$queryRaw`SELECT id FROM fault WHERE id = ${open.id}::uuid FOR NO KEY UPDATE`;
      const f = await tx.fault.findUniqueOrThrow({
        where: { id: open.id },
        select: { id: true, number: true, status: true, assigneeId: true, outOfHours: true, repeatReports: true, priorRunState: true, elevator: { select: { name: true, runState: true, buildingId: true, building: { select: { name: true, customerId: true } } } } },
      });
      if (!(OPEN_FAULT_STATUSES as readonly string[]).includes(f.status)) return null;
      const reports = Array.isArray(f.repeatReports) ? (f.repeatReports as Prisma.JsonArray) : [];
      const report = { at: new Date().toISOString(), userId: auth.userId, name: input.reporterName, phone: input.reporterPhone ?? null, description: input.description, trapped: input.trapped };
      // İlk bildiren "çalışıyor" demiş, sonraki "çalışmıyor" diyorsa asansör "Çalışmıyor" olur (iptalde geri dönülecek durum saklanır).
      const stops = input.notWorking && f.elevator.runState !== 'NOT_WORKING';
      await tx.fault.update({
        where: { id: f.id },
        data: { repeatReports: [...reports, report] as Prisma.InputJsonValue, ...(stops && !f.priorRunState ? { priorRunState: f.elevator.runState } : {}), version: { increment: 1 } },
      });
      if (stops) await tx.elevator.update({ where: { id: input.elevatorId }, data: { runState: 'NOT_WORKING' } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'fault.repeat_report', entityType: 'fault', entityId: f.id, after: { number: f.number, reporter: input.reporterName, description: input.description, count: reports.length + 1, ...(stops ? { runState: 'NOT_WORKING' } : {}) }, ip });
      await this.messages.enqueue(tx, auth.tenantId, {
        kind: 'FAULT_RECEIVED',
        channels: ['EMAIL'],
        target: { type: 'USER', userId: auth.userId, customerId: f.elevator.building.customerId, buildingId: f.elevator.buildingId },
        params: { building: f.elevator.building.name, elevator: f.elevator.name, number: f.number },
        ref: { type: 'fault', id: f.id },
        dedupe: `FAULT_RECEIVED:${f.id}:${auth.userId}`,
      });
      return { id: f.id, number: f.number, status: f.status, assigneeId: f.assigneeId, outOfHours: f.outOfHours, duplicate: false, merged: true as const };
    });
  }

  /**
   * Aynı `clientId` ile daha önce açılmış arıza (çevrimdışı tekrar gönderim). Yalnız açan kişiye döner; kimlik başka
   * birinin kaydına aitse 409 (başkasının arızası sızmaz). Durum ve atanan kişi kaydın bugünkü hâlidir.
   */
  private async duplicateCreate(auth: AuthContext, clientId: string) {
    const f = await this.prisma.tx(auth.tenantId, (tx) => tx.fault.findFirst({ where: { clientId }, select: { id: true, number: true, status: true, assigneeId: true, outOfHours: true, openedById: true } }));
    if (!f) return null;
    if (f.openedById !== auth.userId) throw Errors.conflict('DUPLICATE_CLIENT_ID');
    return { id: f.id, number: f.number, status: f.status, assigneeId: f.assigneeId, outOfHours: f.outOfHours, duplicate: true as const };
  }

  /** Havuzdan üstlenme: aynı anda iki kişi basarsa yalnızca biri alır. */
  async claim(auth: AuthContext, id: string, ip: string) {
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const { count } = await tx.fault.updateMany({
        where: { id, status: 'OPEN' },
        data: { status: 'ASSIGNED', assigneeId: auth.userId, assignedAt: new Date(), seenAt: new Date(), assignMethod: 'CLAIM', version: { increment: 1 } },
      });
      if (!count) {
        const f = await tx.fault.findUnique({ where: { id }, select: { id: true } });
        if (!f) throw Errors.notFound();
        throw Errors.conflict('FAULT_ALREADY_TAKEN');
      }
      const f = await tx.fault.findUniqueOrThrow({ where: { id }, select: { number: true, trapped: true } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'fault.claim', entityType: 'fault', entityId: id, after: { number: f.number }, ip });
      // Mahsur kalmada "ekip yolda" (acil) aynı işlemde kuyruğa.
      if (f.trapped) await this.notify.onTheWay(tx, auth.tenantId, id);
      return f;
    });
    return { ok: true };
  }

  /** Ofisten atama veya başka teknisyene devretme (sahaya varılmadan). */
  async assign(auth: AuthContext, id: string, userId: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const f = await tx.fault.findUnique({ where: { id }, include: { elevator: { select: { name: true, building: { select: { name: true, address: true } } } } } });
      if (!f) throw Errors.notFound();
      if (f.status !== 'OPEN' && f.status !== 'ASSIGNED') throw Errors.conflict('FAULT_NOT_ASSIGNABLE');
      await this.assertStaff(tx, userId);
      const now = new Date();
      const onLeave = (await this.onCall.onLeaveIds(auth.tenantId, localParts(now).date, tx)).has(userId);
      await tx.fault.update({
        where: { id },
        data: {
          status: 'ASSIGNED',
          assigneeId: userId,
          assignedAt: now,
          departedAt: null,
          seenAt: null,
          assignMethod: 'ASSIGN',
          // Denetim 24.12.2026 (backend-saha-01): mahsur arızada yeni kişi görene kadar tekrar uyarısı baştan sayılır.
          ...(f.trapped && !f.rescuedAt ? { alertCount: 1, lastAlertAt: now } : {}),
          version: { increment: 1 },
        },
      });
      const data = { number: f.number, building: f.elevator.building.name, elevator: f.elevator.name };
      await this.notifyUsers(tx, auth.tenantId, [userId], f.trapped ? 'fault.trapped' : 'fault.assigned', { faultId: id, ...data, trapped: f.trapped });
      // Denetim 24.12.2026 (backend-saha-07): işi üzerinden alınan teknisyene haber. Arızayı artık açamayacağı için
      // bildirim arıza sayfasına bağlanmaz (faultId yok). Devreden kişinin kendisine gitmez.
      if (f.assigneeId && f.assigneeId !== userId && f.assigneeId !== auth.userId) await this.notifyUsers(tx, auth.tenantId, [f.assigneeId], FAULT_REASSIGNED_NOTIFICATION, data);
      const inHours = isWorkingTime(now, await this.settings.workHours(auth.tenantId));
      const params = async () => ({ ...data, address: f.elevator.building.address ?? '', link: `${await this.notify.origin(auth.tenantId, tx)}/field/faults/${id}` });
      if (!inHours) {
        // Denetim 24.12.2026 (backend-saha-02): mesai dışında atanan kişiye SMS (kendine atayana gitmez).
        if (userId !== auth.userId) {
          const kind = f.trapped ? 'FAULT_TRAPPED' : 'FAULT_ASSIGNED';
          await this.notify.toStaff(tx, auth.tenantId, [userId], kind, await params(), { ref: { type: 'fault', id }, dedupe: `${kind}:${id}:assign:${userId}` });
        }
      } else if ((await usersWithoutPush(tx, [userId])).length) {
        // Aşama 14 (Karar 8): anlık bildirim alamayan kişiye mesai içinde de SMS.
        const kind = f.trapped ? 'FAULT_TRAPPED' : 'FAULT_ON_CALL';
        await this.notify.toStaff(tx, auth.tenantId, [userId], kind, await params(), { ref: { type: 'fault', id }, dedupe: `${kind}:${id}:nopush:${userId}` });
      }
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'fault.assign', entityType: 'fault', entityId: id, before: { assigneeId: f.assigneeId }, after: { assigneeId: userId, onLeave }, ip });
      // İzindeki kişiye atama engellenmez (ofis bilerek yapabilir) ama uyarı döner.
      return { ok: true, warnings: onLeave ? ['ASSIGNEE_ON_LEAVE'] : [] };
    });
  }

  /**
   * "Yola çıktım" (Aşama 12): nöbet çağrısının çalışma süresi buradan başlar. Yalnızca atanan kişi, ASSIGNED
   * durumunda; tekrar basılırsa ilk an korunur (idempotent).
   */
  async depart(auth: AuthContext, id: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const f = await tx.fault.findUnique({ where: { id }, select: { id: true, number: true, status: true, assigneeId: true, departedAt: true, seenAt: true, trapped: true } });
      if (!f || f.assigneeId !== auth.userId) throw Errors.notFound();
      if (f.departedAt) return { ok: true, departedAt: f.departedAt.toISOString() };
      if (f.status !== 'ASSIGNED') throw Errors.conflict('FAULT_NOT_ASSIGNED');
      const departedAt = new Date();
      // "Gördüm"e basmadan yola çıkan teknisyen işi o an görmüş sayılır.
      await tx.fault.update({ where: { id }, data: { departedAt, ...(f.seenAt ? {} : { seenAt: departedAt }) } });
      // Kullanıcı denemesi (ofis-elif): nöbetçiye kendiliğinden atanan veya ofisin atadığı mahsur arızada "üstlenme"
      // (claim) olmadığından "ekip yolda" hiç gitmiyordu. Mahsurda teknisyen yola çıkınca da gider (tekrar önleme
      // anahtarı aynı: üstlenmede gittiyse ikinci kez gitmez). Gereksinim B.2: yalnız mahsurda, acil.
      if (f.trapped) await this.notify.onTheWay(tx, auth.tenantId, id);
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'fault.depart', entityType: 'fault', entityId: id, after: { number: f.number, departedAt }, ip });
      return { ok: true, departedAt: departedAt.toISOString() };
    });
  }

  /**
   * 19.12.2026 (Ar-Ge hızlı kazanımlar): teknisyen "Gördüm". Ofis, mahsur kalmada teknisyenin işi görüp görmediğini
   * buradan bilir. Yalnız atanan kişi, ASSIGNED durumunda; tekrar basılırsa ilk an korunur. Varış akışını etkilemez.
   */
  async seen(auth: AuthContext, id: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const f = await tx.fault.findUnique({ where: { id }, select: { number: true, status: true, assigneeId: true, seenAt: true } });
      if (!f || f.assigneeId !== auth.userId) throw Errors.notFound();
      if (f.seenAt) return { ok: true, seenAt: f.seenAt.toISOString() };
      if (f.status !== 'ASSIGNED') throw Errors.conflict('FAULT_NOT_ASSIGNED');
      const seenAt = new Date();
      // Koşullu yazım: aynı anda iki istekte ilk an korunur.
      await tx.fault.updateMany({ where: { id, seenAt: null }, data: { seenAt } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'fault.seen', entityType: 'fault', entityId: id, after: { number: f.number, seenAt }, ip });
      return { ok: true, seenAt: seenAt.toISOString() };
    });
  }

  /**
   * Tasarım 34. tur: öncelik (Normal / Acil). Mahsur kalma ayrı bir durumdur ve buradan değişmez; mahsur arızada
   * "Acil" anlamsız olduğundan 409 döner. Kapanmış arızada değiştirilemez.
   */
  async setPriority(auth: AuthContext, id: string, urgent: boolean, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const f = await tx.fault.findUnique({ where: { id }, select: { number: true, status: true, trapped: true, urgent: true } });
      if (!f) throw Errors.notFound();
      if (f.status === 'RESOLVED' || f.status === 'CANCELLED') throw Errors.conflict('FAULT_CLOSED');
      if (f.trapped) throw Errors.conflict('FAULT_TRAPPED');
      if (f.urgent === urgent) return { ok: true, urgent };
      await tx.fault.update({ where: { id }, data: { urgent, version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'fault.priority', entityType: 'fault', entityId: id, before: { urgent: f.urgent }, after: { number: f.number, urgent }, ip });
      return { ok: true, urgent };
    });
  }

  /**
   * Ar-Ge tur 6 kalanları (23.12.2026): mahsur arızada "Yolcular kurtarıldı". Atanan teknisyen (kendi arızası) ya da ofis
   * (`fault.assign`) işaretler; an telefonun işlem anıdır ve [açılış, şimdi] aralığına çekilir. Bir kez yazılır (tekrar
   * basış ilk anı döner). Kurtarılınca mahsur tekrar uyarıları ve "üstlenilmedi" SMS'i durur; ofise uygulama bildirimi.
   */
  async rescue(auth: AuthContext, id: string, input: RescueFaultInput, ip: string) {
    const office = auth.permissions.has('fault.assign');
    if (!office && !auth.permissions.has('fault.claim')) throw Errors.forbidden();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const f = await tx.fault.findUnique({ where: { id }, select: { id: true, number: true, status: true, trapped: true, assigneeId: true, createdAt: true, rescuedAt: true, deletedAt: true, elevator: { select: { name: true, building: { select: { name: true } } } } } });
      if (!f || f.deletedAt) throw Errors.notFound();
      // Teknisyen yalnız kendisine atanmış arızada işaretler; başkasınınki ona görünmez (404).
      if (!office && f.assigneeId !== auth.userId) throw Errors.notFound();
      if (f.rescuedAt) return { ok: true, rescuedAt: f.rescuedAt.toISOString() };
      if (!f.trapped) throw Errors.conflict('FAULT_NOT_TRAPPED');
      if (f.status === 'RESOLVED' || f.status === 'CANCELLED') throw Errors.conflict('FAULT_CLOSED');
      const now = new Date();
      const asked = input.at ? new Date(input.at) : now;
      const rescuedAt = new Date(Math.min(now.getTime(), Math.max(f.createdAt.getTime(), asked.getTime())));
      // Koşullu yazım: aynı anda iki basışta ilk an korunur.
      const { count } = await tx.fault.updateMany({ where: { id, rescuedAt: null }, data: { rescuedAt, rescuedById: auth.userId, version: { increment: 1 } } });
      if (!count) {
        const again = await tx.fault.findUnique({ where: { id }, select: { rescuedAt: true } });
        return { ok: true, rescuedAt: again!.rescuedAt!.toISOString() };
      }
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'fault.rescued', entityType: 'fault', entityId: id, after: { number: f.number, rescuedAt, byOffice: office && f.assigneeId !== auth.userId }, ip });
      // Ofise uygulama bildirimi (SMS yok). İşaretleyen kendine bildirim almaz.
      const officeIds = (await usersWithPermission(tx, 'fault.assign')).filter((u) => u !== auth.userId);
      await this.notifyUsers(tx, auth.tenantId, officeIds, FAULT_RESCUED_NOTIFICATION, { faultId: id, number: f.number, building: f.elevator.building.name, elevator: f.elevator.name });
      return { ok: true, rescuedAt: rescuedAt.toISOString() };
    });
  }

  /**
   * 23.12.2026 (Cenk): arızayı bir güne ertele (docs/01 "Arıza erteleme"). Yalnız açık/atanmış, mahsur olmayan arıza;
   * gün yarından en çok 90 gün sonrasına (Türkiye günü). Hedef süre o günün 09:00'ından sayılır; önceki "hedef aşıldı"
   * ve "gün geldi" bildirim işaretleri sıfırlanır. Yeniden erteleme tarihi değiştirir.
   */
  async postpone(auth: AuthContext, id: string, input: PostponeFaultInput, ip: string, now = new Date()) {
    const { min, max } = postponeRange(istanbulDate(now));
    const until = input.until;
    if (until < min || until > max) throw Errors.badRequest('FAULT_POSTPONE_RANGE', { max: String(max) });
    const reason = (input.reason ?? '').trim();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const f = await tx.fault.findUnique({ where: { id }, select: { number: true, status: true, trapped: true, postponedUntil: true, postponeReason: true, deletedAt: true } });
      if (!f || f.deletedAt) throw Errors.notFound();
      if (f.status === 'RESOLVED' || f.status === 'CANCELLED') throw Errors.conflict('FAULT_CLOSED');
      if (f.trapped) throw Errors.badRequest('FAULT_TRAPPED_POSTPONE');
      if (!canPostponeFault(f)) throw Errors.conflict('FAULT_POSTPONE_STARTED');
      const { count } = await tx.fault.updateMany({
        where: { id, status: { in: ['OPEN', 'ASSIGNED'] }, trapped: false },
        data: { postponedUntil: new Date(`${until}T00:00:00Z`), postponeReason: reason, postponeNotifiedAt: null, targetAlertAt: null, version: { increment: 1 } },
      });
      if (!count) throw Errors.conflict('FAULT_POSTPONE_STARTED');
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'fault.postpone',
        entityType: 'fault',
        entityId: id,
        before: { postponedUntil: postponeDay(f.postponedUntil), reason: f.postponeReason || undefined },
        after: { number: f.number, postponedUntil: until, reason: reason || undefined },
        ip,
      });
      return { ok: true, postponedUntil: until };
    });
  }

  /** Ertelemeyi kaldır: hedef süre yine açılış anından sayılır. Ertelenmemiş arızada bir şey değişmez. */
  async unpostpone(auth: AuthContext, id: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const f = await tx.fault.findUnique({ where: { id }, select: { number: true, status: true, postponedUntil: true, deletedAt: true } });
      if (!f || f.deletedAt) throw Errors.notFound();
      if (f.status === 'RESOLVED' || f.status === 'CANCELLED') throw Errors.conflict('FAULT_CLOSED');
      if (!f.postponedUntil) return { ok: true, postponedUntil: null };
      await tx.fault.update({ where: { id }, data: { postponedUntil: null, postponeReason: '', postponeNotifiedAt: null, version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'fault.unpostpone', entityType: 'fault', entityId: id, before: { postponedUntil: postponeDay(f.postponedUntil) }, after: { number: f.number }, ip });
      return { ok: true, postponedUntil: null };
    });
  }

  /**
   * Arızadan müşteriye elle SMS (20.12.2026, ofis kullanıcı denemesi). Alıcı: bina yöneticisi (bina kartı), arızayı
   * bildiren, carinin telefonu ya da elle yazılan numara. Carinin SMS ayarı, aylık sınır ve sessiz saat geçerlidir;
   * `now` (ofis bilerek "hemen gönder" dedi) sessiz saati ve sınırı beklemez. Sonuç olduğu gibi döner (gönderildi /
   * sabah gidecek / neden gönderilmedi), arıza sayfasındaki "Müşteriye giden mesajlar"da da görünür.
   */
  async sendSms(auth: AuthContext, id: string, input: FaultSmsInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const f = await tx.fault.findUnique({
        where: { id },
        select: {
          id: true,
          number: true,
          reporterPhone: true,
          elevator: { select: { buildingId: true, building: { select: { name: true, managerPhone: true, customerId: true, customer: { select: { phone: true } } } } } },
        },
      });
      if (!f) throw Errors.notFound();
      const b = f.elevator.building;
      const phone =
        input.target === 'MANAGER' ? b.managerPhone : input.target === 'REPORTER' ? f.reporterPhone : input.target === 'CUSTOMER' ? b.customer.phone : (input.phone ?? null);
      if (!phone) throw Errors.badRequest('FAULT_SMS_NO_PHONE');
      const [r] = await this.messages.enqueue(tx, auth.tenantId, {
        kind: 'FAULT_MANUAL',
        channels: ['SMS'],
        target: { type: 'PHONE', phone, customerId: b.customerId, buildingId: f.elevator.buildingId },
        params: { building: b.name, number: f.number, body: input.text },
        ref: { type: 'fault', id: f.id },
        urgent: input.now,
        manual: true,
        createdById: auth.userId,
      });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'fault.sms',
        entityType: 'fault',
        entityId: f.id,
        after: { number: f.number, target: input.target, now: input.now, status: r!.status, skipReason: r!.skipReason },
        ip,
      });
      return { id: r!.id, status: r!.status, to: r!.to, skipReason: r!.skipReason, notBefore: r!.notBefore };
    });
  }

  /**
   * Gizlilik turu (19.12.2026): ofisin iç notu. Açıklamadan ayrı tutulur; müşteri tarafına (portal, PDF, SMS) gitmez.
   * Kapanmış arızada da yazılabilir (ör. "yönetici aradı, faturayı sordu"). Eski değer denetim kaydında kalır.
   */
  async setInternalNote(auth: AuthContext, id: string, internalNote: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const f = await tx.fault.findUnique({ where: { id }, select: { number: true, internalNote: true } });
      if (!f) throw Errors.notFound();
      if (f.internalNote === internalNote) return { ok: true, internalNote };
      await tx.fault.update({ where: { id }, data: { internalNote, version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'fault.internal_note', entityType: 'fault', entityId: id, before: { internalNote: f.internalNote }, after: { number: f.number, internalNote }, ip });
      return { ok: true, internalNote };
    });
  }

  /**
   * 18.12.2026 (Cenk): ofisten "Arızayı gider". Saha formu (QR, kontrol listesi, imza) olmadan kapatır; kimin
   * kapattığı kayda ve denetime yazılır. Asansörün durumu seçilen son duruma çekilir: çalışıyor → arıza geçmişe düşer;
   * servis dışı → asansör arızalı görünür; parça bekleniyor → "Parça bekleyen asansörler"de görünür. Stok düşülmez,
   * müşteriye form gönderilmez, parça teklifi cariye işlenmez (bunlar saha formunun işidir).
   */
  async officeResolve(auth: AuthContext, id: string, input: OfficeResolveFaultInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const f = await tx.fault.findUnique({ where: { id }, select: { id: true, number: true, status: true, elevatorId: true, assigneeId: true, elevator: { select: { name: true, building: { select: { name: true } } } } } });
      if (!f) throw Errors.notFound();
      if (f.status === 'RESOLVED' || f.status === 'CANCELLED') throw Errors.conflict('FAULT_CLOSED');
      if (input.technicianId) await this.assertStaff(tx, input.technicianId);
      // Denetim 24.12.2026 (backend-saha-08): açık parça talebi sessizce bırakılmaz. Ofis ya talepleri iptal ederek
      // kapatır ya da vazgeçip arızayı açık bırakır (kapalı arızada talep şeritte ve uyarı taramasında asılı kalıyordu).
      const openParts = await tx.faultPartRequest.count({ where: { faultId: id, deletedAt: null, status: { in: ['AWAITING_PRICE', 'QUOTED', 'APPROVED'] } } });
      if (openParts && input.openPartRequests !== 'CANCEL') throw new AppError(HttpStatus.CONFLICT, 'FAULT_HAS_OPEN_PART_REQUESTS', { meta: { count: openParts } });
      const now = new Date();
      const assigneeId = input.technicianId ?? f.assigneeId;
      await tx.fault.update({
        where: { id },
        data: {
          status: 'RESOLVED',
          resolvedAt: now,
          receivedAt: now,
          runState: input.runState,
          cause: input.cause,
          note: input.note,
          assigneeId,
          ...(assigneeId && assigneeId !== f.assigneeId ? { assignedAt: now, assignMethod: 'ASSIGN' } : {}),
          officeClosedById: auth.userId,
          version: { increment: 1 },
        },
      });
      await tx.elevator.update({ where: { id: f.elevatorId }, data: { runState: input.runState } });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'fault.office_resolve',
        entityType: 'fault',
        entityId: id,
        before: { status: f.status, assigneeId: f.assigneeId },
        after: { number: f.number, runState: input.runState, cause: input.cause, assigneeId, ...(openParts ? { partRequestsCancelled: openParts } : {}) },
        ip,
      });
      if (openParts) await this.cancelPartRequests(tx, auth, id, ip, 'FAULT_OFFICE_RESOLVED');
      // Denetim 24.12.2026 (backend-saha-07): işi üzerinde taşıyan teknisyene haber (boşuna yola çıkmasın). Kapatan
      // kişinin kendisine gitmez. Arıza başka teknisyenin adına kapatıldıysa eski atanan arızayı açamaz: bağlantı yok.
      if (f.assigneeId && f.assigneeId !== auth.userId)
        await this.notifyUsers(tx, auth.tenantId, [f.assigneeId], FAULT_OFFICE_RESOLVED_NOTIFICATION, {
          ...(assigneeId === f.assigneeId ? { faultId: id } : {}),
          number: f.number,
          building: f.elevator.building.name,
          elevator: f.elevator.name,
        });
      return { ok: true, number: f.number };
    });
  }

  /** Kapatmadan iptal (mükerrer kayıt, telefonda çözüldü vb.). */
  async cancel(auth: AuthContext, id: string, reason: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const f = await tx.fault.findUnique({ where: { id } });
      if (!f) throw Errors.notFound();
      if (f.status === 'RESOLVED' || f.status === 'CANCELLED') throw Errors.conflict('FAULT_CLOSED');
      await this.cancelIn(tx, auth, f, reason, ip);
      return { ok: true };
    });
  }

  private async cancelIn(tx: Tx, auth: AuthContext, f: Prisma.FaultGetPayload<object>, reason: string, ip: string) {
    await tx.fault.update({ where: { id: f.id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason, version: { increment: 1 } } });
    await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'fault.cancel', entityType: 'fault', entityId: f.id, after: { number: f.number, reason }, ip });
    // Denetim 24.12.2026 (backend-saha-07): işi üzerinde taşıyan teknisyene haber (iptal edenin kendisine gitmez).
    if (f.assigneeId && f.assigneeId !== auth.userId) {
      const e = await tx.elevator.findUnique({ where: { id: f.elevatorId }, select: { name: true, building: { select: { name: true } } } });
      await this.notifyUsers(tx, auth.tenantId, [f.assigneeId], FAULT_CANCELLED_NOTIFICATION, { faultId: f.id, number: f.number, building: e?.building.name ?? '', elevator: e?.name ?? '' });
    }
    await this.cancelPartRequests(tx, auth, f.id, ip);
    await this.restoreRunStateAfterCancel(tx, auth, f, ip);
    // Denetim 24.12.2026 (backend-saha-18): bu arızaya bağlı açık görevlerin sahiplerine haber (görev açık kalır).
    await notifyTasksOfCancelledRef(tx, auth.tenantId, { type: 'FAULT', id: f.id, number: f.number }, auth.userId);
  }

  /**
   * "Sil" (docs/01 §3): açık arıza önce bugünkü iptal kuralıyla iptal edilir (parça talepleri ve teklifleri iptal,
   * asansör durumu geri döner), sonra gizlenir. Giderilmiş (kapanmış) arıza iptal edilemediği için silinemez.
   */
  async delete(auth: AuthContext, id: string, reason: string, ip: string) {
    return this.prisma.tx(auth.tenantId, (tx) => this.deleteInTx(tx, auth, id, reason, ip));
  }

  /** İşlem içi silme. `closed`: yalnız test verisi temizliği; giderilmiş arıza durumu değişmeden gizlenir. */
  async deleteInTx(tx: Tx, auth: AuthContext, id: string, reason: string, ip: string, opts: { closed?: boolean; chain?: boolean } = {}) {
    await tx.$queryRaw`SELECT id FROM fault WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
    const f = await tx.fault.findUnique({ where: { id } });
    if (!f) throw Errors.notFound();
    if (f.deletedAt) throw alreadyDeleted();
    if (f.status === 'RESOLVED' && !opts.closed) throw notDeletable();
    if (f.status !== 'CANCELLED' && f.status !== 'RESOLVED') await this.cancelIn(tx, auth, f, reason, ip);
    await tx.fault.update({ where: { id }, data: deleteStamp(auth.userId) });
    await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'fault.delete', entityType: 'fault', entityId: id, before: { number: f.number, status: f.status }, after: { reason, ...(opts.chain ? { chain: true } : {}) }, ip });
    return { ok: true };
  }

  /** Geri getir: iptal edilmiş haliyle listelere döner (asansör durumu yeniden değişmez). */
  async restore(auth: AuthContext, id: string, ip: string) {
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const f = await tx.fault.findUnique({ where: { id }, select: { id: true, number: true, deletedAt: true } });
      if (!f) throw Errors.notFound();
      if (!f.deletedAt) throw notDeleted();
      await tx.fault.update({ where: { id }, data: RESTORE_STAMP });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'fault.restore', entityType: 'fault', entityId: id, after: { number: f.number }, ip });
    });
    return this.get(auth, id);
  }

  /**
   * İptal edilen arıza asansörü "Çalışmıyor" yaptıysa önceki durumuna döndürülür (docs/01 §5.2,
   * 19.12.2026). Aynı asansörde başka açık arıza varsa ya da durum arızadan sonra başka bir işlemle
   * (kırmızı etiket "kullanım dışı", başka arızanın "Servis dışı"/"Parça bekleniyor" kapanışı) belirlendiyse dokunulmaz.
   */
  private async restoreRunStateAfterCancel(
    tx: Tx,
    auth: AuthContext,
    f: { id: string; number: string; elevatorId: string; createdAt: Date; priorRunState: Prisma.FaultGetPayload<object>['priorRunState'] },
    ip: string,
  ) {
    if (!f.priorRunState) return;
    const e = await tx.elevator.findUnique({ where: { id: f.elevatorId }, select: { runState: true } });
    if (!e || e.runState !== 'NOT_WORKING') return;
    const [openOther, closedOther, redLabel, outOfService] = await Promise.all([
      tx.fault.count({ where: { elevatorId: f.elevatorId, id: { not: f.id }, status: { in: ['OPEN', 'ASSIGNED', 'IN_PROGRESS'] } } }),
      tx.fault.count({ where: { elevatorId: f.elevatorId, id: { not: f.id }, resolvedAt: { gte: f.createdAt }, runState: { in: ['NOT_WORKING', 'WAITING_PARTS'] } } }),
      tx.inspection.count({ where: { elevatorId: f.elevatorId, status: 'APPROVED', labelColor: 'RED', approvedAt: { gte: f.createdAt } } }),
      tx.auditLog.count({ where: { entityType: 'elevator', entityId: f.elevatorId, action: 'elevator.out_of_service', createdAt: { gte: f.createdAt } } }),
    ]);
    if (openOther || closedOther || redLabel || outOfService) return;
    await tx.elevator.update({ where: { id: f.elevatorId }, data: { runState: f.priorRunState } });
    await this.audit.log(tx, {
      tenantId: auth.tenantId,
      userId: auth.userId,
      action: 'elevator.run_state_restored',
      entityType: 'elevator',
      entityId: f.elevatorId,
      before: { runState: 'NOT_WORKING' },
      after: { runState: f.priorRunState, faultId: f.id, number: f.number },
      ip,
    });
  }

  // ---------- Saha ----------

  /**
   * Sahaya varış (QR + konum; bakımla aynı ayarlar). faultId verilmezse o asansörde bana atanmış
   * ya da havuzdaki arıza alınır; hiç yoksa sahada yeni arıza açılır (telefonla gelen bildirim).
   */
  async arrive(auth: AuthContext, input: ArriveInput, ip: string) {
    const cfg = await this.settings.maintenanceSettings(auth.tenantId);
    const loc = fieldLocation(input.location, input.at);
    assertStartAllowed(auth, cfg, { ...input, location: loc });
    const fcfg = await this.settings.faultSettings(auth.tenantId);
    const now = new Date();
    const outOfHours = !isWorkingTime(now, await this.settings.workHours(auth.tenantId));

    return this.prisma.tx(auth.tenantId, async (tx) => {
      const e = await tx.elevator.findFirst({
        where: { code: { equals: input.code.toUpperCase(), mode: 'insensitive' } },
        select: { id: true, code: true, archivedAt: true, building: { select: { id: true, name: true, latitude: true, longitude: true } } },
      });
      if (!e) throw Errors.badRequest('ELEVATOR_CODE_NOT_FOUND');
      if (e.archivedAt) throw Errors.conflict('ELEVATOR_ARCHIVED');

      let f = input.faultId
        ? await tx.fault.findUnique({ where: { id: input.faultId } })
        : await tx.fault.findFirst({
            where: { elevatorId: e.id, OR: [{ status: 'OPEN' }, { assigneeId: auth.userId, status: { in: ['ASSIGNED', 'IN_PROGRESS'] } }] },
            orderBy: [{ trapped: 'desc' }, { createdAt: 'asc' }],
          });
      if (input.faultId && !f) throw Errors.notFound();
      // Denetim 24.12.2026 (backend-saha-10): satır kilidiyle yeniden okunur. Aynı anda iki teknisyen okutursa ikincisi
      // ilkinin yazdığını görür ("başkası almış"); eskiden sonuncusu kaydın üzerine yazıyor, ikisi de "başladı" sanıyordu.
      if (f) {
        await tx.$queryRaw`SELECT id FROM fault WHERE id = ${f.id}::uuid FOR NO KEY UPDATE`;
        f = await tx.fault.findUniqueOrThrow({ where: { id: f.id } });
        if (f.elevatorId !== e.id) throw Errors.badRequest('FAULT_ELEVATOR_MISMATCH');
        if (f.status === 'RESOLVED' || f.status === 'CANCELLED') throw Errors.conflict('FAULT_CLOSED');
        if (f.assigneeId && f.assigneeId !== auth.userId) throw Errors.conflict('FAULT_ALREADY_TAKEN');
      }
      if (f?.status === 'IN_PROGRESS' && f.assigneeId === auth.userId) return { id: f.id, number: f.number, resumed: true, created: false, locationStatus: f.locationStatus, distanceM: f.distanceM };
      const other = await tx.fault.findFirst({ where: { assigneeId: auth.userId, status: 'IN_PROGRESS', id: { not: f?.id } }, select: { id: true, number: true } });
      if (other) {
        // Saha taraması 19.12 (hata 14): parça onayı bekleyen arıza ustanın "aktif" işi sayılmaz. Yeni arızaya varınca
        // o arıza "Sonra döneceğim" ile aynı şekilde sahadan ayrılmış olur (kendisine atanmış kalır, onaydan sonra döner).
        const waiting = await tx.faultPartRequest.count({ where: { faultId: other.id, status: { in: ['AWAITING_PRICE', 'QUOTED', 'APPROVED'] } } });
        if (!waiting) throw new AppError(HttpStatus.CONFLICT, 'ANOTHER_FAULT_IN_PROGRESS', { meta: { number: other.number, faultId: other.id } });
        const leftSiteAt = new Date();
        await tx.fault.update({ where: { id: other.id }, data: { status: 'ASSIGNED', leftSiteAt, version: { increment: 1 } } });
        await this.audit.log(tx, {
          tenantId: auth.tenantId,
          userId: auth.userId,
          action: 'fault.leave_site',
          entityType: 'fault',
          entityId: other.id,
          after: { number: other.number, leftSiteAt, openPartRequests: waiting, auto: true, forFault: f?.number ?? null },
          ip,
        });
      }

      let created = false;
      if (!f) {
        // Denetim 24.12.2026 (backend-saha-09): asansörde başkasına atanmış açık arıza varken yeni arıza sessizce açılmaz.
        if (!input.confirmNew) {
          const taken = await tx.fault.findFirst({
            where: { elevatorId: e.id, status: { in: ['ASSIGNED', 'IN_PROGRESS'] }, deletedAt: null },
            orderBy: [{ trapped: 'desc' }, { createdAt: 'asc' }],
            select: { number: true, assignee: { select: { firstName: true, lastName: true } } },
          });
          if (taken) throw new AppError(HttpStatus.CONFLICT, 'ELEVATOR_HAS_OPEN_FAULT', { meta: { number: taken.number, assignee: taken.assignee ? `${taken.assignee.firstName} ${taken.assignee.lastName}` : '' } });
        }
        created = true;
        f = await tx.fault.create({
          data: {
            tenantId: auth.tenantId,
            number: await nextDocumentNumber(tx, auth.tenantId, 'FAULT', 'AR', now),
            // Sahada açılan arızanın açılış anı da telefondaki andır (çekimsiz kuyruk).
            createdAt: occurredAtOr(input.at, now),
            elevatorId: e.id,
            status: 'ASSIGNED',
            description: input.description,
            source: 'FIELD',
            outOfHours,
            openedById: auth.userId,
            assigneeId: auth.userId,
            assignMethod: 'FIELD',
            assignedAt: now,
          },
        });
      }
      // Varış anı telefondaki andır (çekimsiz kuyruktan geç gelen varışta süre doğru kalsın): [açılış, şimdi] aralığında.
      const arrivedAt = occurredAtOr(input.at, now, f.createdAt);
      // Sahada yeni açılan arıza bu hatada geri alınır: kimliği istemciye gönderilmez.
      const site = checkSite({ ref: { type: 'fault', id: created ? null : f.id } }, cfg, e.building, loc);
      // Ek istekler 1: "Sonra döneceğim" sonrası yeniden varış — ilk varış anı ve kontrol listesi korunur.
      const returning = f.status === 'ASSIGNED' && Boolean(f.arrivedAt) && Boolean(f.leftSiteAt);
      const permissionId = input.method === 'MANUAL' && cfg.qrRequired && input.qrPermissionId && !auth.permissions.has('maintenance.skip_qr') ? input.qrPermissionId : null;
      if (permissionId) await useQrPermission(tx, auth, permissionId, { kind: 'FAULT', elevatorId: e.id, faultId: created ? null : f.id, refId: f.id });
      await tx.fault.update({
        where: { id: f.id },
        data: {
          status: 'IN_PROGRESS',
          assigneeId: auth.userId,
          assignedAt: f.assignedAt ?? now,
          // Varan teknisyen işi görmüş sayılır ("Gördüm"e basmadıysa varış anı).
          seenAt: f.seenAt ?? now,
          assignMethod: f.assignMethod ?? 'CLAIM',
          arrivedAt: returning ? f.arrivedAt : arrivedAt,
          startMethod: input.method,
          qrSkipReason: input.method === 'MANUAL' ? input.qrSkipReason : '',
          qrPermissionId: permissionId,
          ...locationData(loc),
          distanceM: site.distanceM,
          locationStatus: site.locationStatus,
          ...(returning ? {} : { checklist: fcfg.checklist as Prisma.InputJsonValue }),
          version: { increment: 1 },
        },
      });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'fault.arrive',
        entityType: 'fault',
        entityId: f.id,
        after: {
          number: f.number,
          elevator: e.code,
          created,
          returning,
          method: input.method,
          qrPermissionId: permissionId,
          ...site,
          locationRequired: cfg.locationRequired,
          qrRequired: cfg.qrRequired,
          ...(!returning && arrivedAt.getTime() !== now.getTime() ? { arrivedAt, receivedAt: now } : {}),
        },
        ip,
      });
      if (f.trapped && f.status === 'OPEN') await this.notify.onTheWay(tx, auth.tenantId, f.id);
      return { id: f.id, number: f.number, resumed: false, created, returning, ...site };
    });
  }

  /** Varışı geri al (yanlış asansör): arıza bana atanmış olarak kalır; sahada açılmışsa iptal edilir. */
  async undoArrive(auth: AuthContext, id: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const f = await tx.fault.findUnique({ where: { id } });
      if (!f) throw Errors.notFound();
      if (f.status !== 'IN_PROGRESS' || f.assigneeId !== auth.userId) throw Errors.conflict('FAULT_NOT_IN_PROGRESS');
      // Ek istekler 1: parça talebi açılmış arızada varış geri alınamaz (talep ve teklif bu arızaya bağlı).
      if (await tx.faultPartRequest.count({ where: { faultId: id } })) throw Errors.conflict('FAULT_HAS_PART_REQUEST');
      const cancel = f.source === 'FIELD';
      await tx.fault.update({
        where: { id },
        data: {
          status: cancel ? 'CANCELLED' : 'ASSIGNED',
          ...(cancel ? { cancelledAt: new Date(), cancelReason: 'FIELD_UNDO' } : {}),
          arrivedAt: null,
          startMethod: null,
          qrSkipReason: '',
          qrPermissionId: null,
          latitude: null,
          longitude: null,
          accuracyM: null,
          distanceM: null,
          locationStatus: null,
          version: { increment: 1 },
        },
      });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'fault.undo_arrive', entityType: 'fault', entityId: id, after: { number: f.number, cancelled: cancel }, ip });
      return { ok: true, cancelled: cancel };
    });
  }

  /**
   * Ek istekler 1 — "Sonra döneceğim": parça talebi fiyat/müşteri onayı beklerken (veya onaylanıp parça alınacakken)
   * teknisyen sahadan ayrılır. Arıza kendisine atanmış olarak açık kalır ("Parça onayı bekliyor"); varış bilgisi
   * silinmez. Başka arızayı üstlenebilir; onaydan sonra aynı arızaya QR ile yeniden varış yapar.
   */
  async leaveSite(auth: AuthContext, id: string, ip: string, input: LeaveSiteFaultInput = {}) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const f = await tx.fault.findUnique({ where: { id }, select: { id: true, number: true, status: true, assigneeId: true, arrivedAt: true, leftSiteAt: true } });
      if (!f || f.assigneeId !== auth.userId) throw Errors.notFound();
      // Çevrimdışı tekrar gönderim (24.12.2026): zaten sahadan ayrılmış arızada ikinci basış aynı yanıtı alır; kayıt yazılmaz.
      if (f.status === 'ASSIGNED' && f.arrivedAt && f.leftSiteAt) return { ok: true, status: 'ASSIGNED' as const, leftSiteAt: f.leftSiteAt.toISOString(), duplicate: true };
      if (f.status !== 'IN_PROGRESS') throw Errors.conflict('FAULT_NOT_IN_PROGRESS');
      const open = await tx.faultPartRequest.count({ where: { faultId: id, status: { in: ['AWAITING_PRICE', 'QUOTED', 'APPROVED'] } } });
      if (!open) throw Errors.conflict('NO_OPEN_PART_REQUEST');
      const now = new Date();
      // Telefonda basılan an: [varış, şimdi] aralığında.
      const leftSiteAt = occurredAtOr(input.at, now, f.arrivedAt);
      // Koşullu yazım: aynı anda iki basışta yalnız biri yazar.
      const { count } = await tx.fault.updateMany({ where: { id, status: 'IN_PROGRESS' }, data: { status: 'ASSIGNED', leftSiteAt, version: { increment: 1 } } });
      if (!count) {
        const again = await tx.fault.findUnique({ where: { id }, select: { status: true, leftSiteAt: true } });
        if (again?.status === 'ASSIGNED' && again.leftSiteAt) return { ok: true, status: 'ASSIGNED' as const, leftSiteAt: again.leftSiteAt.toISOString(), duplicate: true };
        throw Errors.conflict('FAULT_NOT_IN_PROGRESS');
      }
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'fault.leave_site', entityType: 'fault', entityId: id, after: { number: f.number, leftSiteAt, openPartRequests: open }, ip });
      return { ok: true, status: 'ASSIGNED' as const, leftSiteAt: leftSiteAt.toISOString(), duplicate: false };
    });
  }

  /** Arıza iptal edilince açık parça talepleri ve bağlı (dönüşmemiş) teklifleri iptal olur. */
  private async cancelPartRequests(tx: Tx, auth: AuthContext, faultId: string, ip: string, reason: 'FAULT_CANCELLED' | 'FAULT_OFFICE_RESOLVED' = 'FAULT_CANCELLED') {
    const open = await tx.faultPartRequest.findMany({ where: { faultId, status: { in: ['AWAITING_PRICE', 'QUOTED', 'APPROVED'] } }, select: { id: true, status: true, quoteId: true } });
    const now = new Date();
    for (const r of open) {
      await tx.faultPartRequest.update({ where: { id: r.id }, data: { status: 'CANCELLED', cancelledAt: now, cancelledById: auth.userId, cancelReason: reason, version: { increment: 1 } } });
      if (r.quoteId)
        await tx.quote.updateMany({ where: { id: r.quoteId, status: { in: ['DRAFT', 'SENT', 'APPROVED', 'EXPIRED'] }, workDoneAt: null }, data: { status: 'CANCELLED', cancelledAt: now, cancelReason: reason, version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'fault_part_request.cancel', entityType: 'fault_part_request', entityId: r.id, before: { status: r.status }, after: { status: 'CANCELLED', reason, quoteId: r.quoteId }, ip });
    }
    if (open.length) await refreshFaultAwaitingParts(tx, faultId);
  }

  /** Kapatma: sorunlu maddeler, asansör durumu, sebep; yönetici bilgilendirilmeli; imza isteğe bağlı. */
  async complete(auth: AuthContext, id: string, input: CompleteInput, files: UploadedFile[], ip: string) {
    const { signature, photos } = splitUploads(files, input.signerName);
    assertManagerInformed(input.managerInformed);
    const r = await this.prisma.tx(
      auth.tenantId,
      async (tx) => {
        // Denetim 24.12.2026 (backend-saha-10): satır kilidi. Aynı formun çift gönderiminde ikinci istek ilkini bekler ve
        // "kapanmış" yanıtını alır (parça stoktan iki kez düşmez, bildirim iki kez gitmez).
        await tx.$queryRaw`SELECT id FROM fault WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
        const f = await tx.fault.findUnique({ where: { id } });
        if (!f || f.assigneeId !== auth.userId) throw Errors.notFound();
        if (f.status === 'RESOLVED') throw Errors.conflict('FAULT_CLOSED');
        if (f.status !== 'IN_PROGRESS') throw Errors.conflict('FAULT_NOT_IN_PROGRESS');
        // Ek istekler 1: onay bekleyen parça talebi varken kapatma ancak "parçasız kapat" onayıyla; müşteri reddettiyse not zorunlu.
        const requests = await tx.faultPartRequest.findMany({ where: { faultId: id }, select: { id: true, status: true } });
        const pending = requests.filter((r) => (PENDING_PART_REQUEST_STATUSES as readonly string[]).includes(r.status));
        if (pending.length && !input.closeWithPendingParts) throw Errors.conflict('PARTS_REQUEST_PENDING');
        const approvedReqs = requests.filter((r) => r.status === 'APPROVED');
        if (requests.some((r) => r.status === 'REJECTED') && !approvedReqs.length && input.note.length < 3)
          throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { note: 'errors.note_required_parts_rejected' } });
        const known = new Set(((f.checklist ?? []) as Checklist).flatMap((g) => g.items.map((i) => i.id)));
        const faultyItems = [...new Set(input.faultyItems.filter((x) => known.has(x)))];
        const now = new Date();
        const resolvedAt = clampCompletedAt(input.completedAt, f.arrivedAt!, now);
        const photoIds: string[] = [];
        for (const [i, p] of photos.entries()) photoIds.push(await storeUpload(tx, this.storage, auth, `faults/${id}`, p, `foto-${i + 1}`));
        const signatureFileId = signature ? await storeUpload(tx, this.storage, auth, `faults/${id}`, signature, 'imza') : null;
        // Listeden seçilen parçalar aynı işlemde stoktan düşer (Aşama 6).
        const parts = await this.stock.recordUsage(tx, auth, { type: 'FAULT', id, number: f.number }, input.parts, ip);
        await tx.fault.update({
          where: { id },
          data: {
            status: 'RESOLVED',
            resolvedAt,
            receivedAt: now,
            faultyItems,
            runState: input.runState,
            cause: input.cause,
            parts,
            note: input.note,
            photoFileIds: photoIds,
            signatureFileId,
            signerName: signature ? input.signerName : '',
            managerInformed: true,
            publicToken: newPublicToken(),
            version: { increment: 1 },
          },
        });
        // Denetim 24.12.2026 (urun-01): teklifsiz kullanılan parça ve sözleşme dışı servis ofisin "faturalanacak" kuyruğuna
        // düşer (kendiliğinden borç yazılmaz). Onaylı teklifin kapsadığı parçalar hariç.
        const covered = await approvedFaultParts(tx, id);
        await this.fieldCharges.queueTx(tx, {
          tenantId: auth.tenantId,
          refType: 'FAULT',
          refId: id,
          refNumber: f.number,
          elevatorId: f.elevatorId,
          technicianId: auth.userId,
          parts,
          covered,
          hasQuote: covered.length > 0 || (await tx.quote.count({ where: { faultId: id, status: 'APPROVED', deletedAt: null } })) > 0,
          at: resolvedAt,
          locale: await this.account.locale(auth.tenantId),
        });
        // Asansörün durumu son kapatılan arızadan gelir.
        await tx.elevator.update({ where: { id: f.elevatorId }, data: { runState: input.runState } });
        // Onaylı parça talepleri "Takıldı" (teklif borcu kapanıştan sonra bir kez yazılır).
        if (approvedReqs.length)
          await tx.faultPartRequest.updateMany({ where: { id: { in: approvedReqs.map((r) => r.id) }, status: 'APPROVED' }, data: { status: 'INSTALLED', installedAt: now, version: { increment: 1 } } });
        await this.audit.log(tx, {
          tenantId: auth.tenantId,
          userId: auth.userId,
          action: 'fault.resolve',
          entityType: 'fault',
          entityId: id,
          after: {
            number: f.number,
            runState: input.runState,
            cause: input.cause,
            faultyItems: faultyItems.length,
            signed: Boolean(signature),
            managerInformed: true,
            partRequestsInstalled: approvedReqs.length,
            closedWithPendingParts: pending.length,
          },
          ip,
        });
        // Yöneticiye imzasızsa SMS, her durumda PDF ekli e-posta: aynı işlemde giden kutusuna (gönderim hatası kaydı bozmaz).
        await this.notify.formCompleted(tx, auth.tenantId, 'fault', id, Boolean(signature));
        // Ar-Ge tur 11: ayar açıksa bina yöneticisine memnuniyet anketi (aynı binaya en çok 30 günde bir).
        await this.surveys.afterFieldClose(tx, auth.tenantId, id);
        return { number: f.number, signed: Boolean(signature) };
      },
      { timeoutMs: 30_000 },
    );
    // Arızaya bağlı onaylı tamirat/yedek parça teklifinin işi yapıldı: teklif toplamı cariye borç (Aşama 10; hata kapatmayı bozmaz).
    await this.account.chargeFaultQuotesSafe(auth.tenantId, id, auth.userId);
    return { id, number: r.number };
  }

  async file(auth: AuthContext, id: string, fileId: string) {
    const f = await this.prisma.tx(auth.tenantId, (tx) => tx.fault.findUnique({ where: { id }, select: { status: true, assigneeId: true, openedById: true, photoFileIds: true, signatureFileId: true } }));
    if (!f) throw Errors.notFound();
    this.assertCanView(auth, f);
    if (!f.photoFileIds.includes(fileId) && f.signatureFileId !== fileId) throw Errors.notFound();
    const s = await this.prisma.tx(auth.tenantId, (tx) => tx.storedFile.findUnique({ where: { id: fileId } }));
    if (!s) throw Errors.notFound();
    return { mime: s.mime, stream: this.storage.read(s.storageKey) };
  }

  // ---------- Mahsur kalma tekrar uyarısı ----------

  /**
   * Üstlenilmemiş mahsur kalmalı arızalar için uyarıyı tekrarlar (ayardaki dakikada bir, en fazla 6 kez). Tekrarlar
   * yalnız uygulama bildirimidir (18.12.2026 Cenk: SMS bir kez yeter): mesai içinde teknisyenlere, mesai dışında
   * nöbetçiye ve yetkililere.
   *
   * Denetim 24.12.2026 (backend-saha-01): nöbetçiye kendiliğinden (ya da ofisçe elle) atanmış ama atanan kişinin henüz
   * "Gördüm" / "Yola çıktım" demediği ve sahaya varmadığı arıza da üstlenilmemiş sayılır. Bu arızada tekrar atanan
   * kişiye, ayrıca mesai dışında nöbetçi + yetkililere, mesai içinde arıza atama yetkisi olanlara gider; mesai dışında
   * açılmış arızada ilk tekrarla birlikte yetkililere BİR KEZ "yanıt vermedi" SMS'i kuyruğa girer.
   * Zamanlayıcı her dakika çağırır; tüm firmalar taranır. Dönen değer: uyarısı tekrarlanan arıza sayısı.
   */
  async escalate(now = new Date()) {
    let sent = 0;
    await this.unclaimedInHours(now);
    const tenants = await this.prisma.client.tenant.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
    for (const t of tenants) try {
      const cfg = await this.settings.faultSettings(t.id);
      const waiting: Prisma.FaultWhereInput = {
        trapped: true,
        rescuedAt: null,
        deletedAt: null,
        alertCount: { lt: MAX_TRAPPED_ALERTS },
        lastAlertAt: { lte: new Date(now.getTime() - cfg.escalationMinutes * 60_000) },
        OR: [{ status: 'OPEN' }, UNSEEN_ASSIGNED],
      };
      const due = await this.prisma.tx(t.id, (tx) =>
        tx.fault.findMany({
          where: waiting,
          select: { id: true, number: true, status: true, assigneeId: true, outOfHours: true, unclaimedSmsAt: true, createdAt: true, assignedAt: true, elevator: { select: { name: true, building: { select: { name: true, address: true } } } } },
        }),
      );
      if (!due.length) continue;
      // 18.12.2026 (Cenk): SMS bir kez yeter. Tekrarlar yalnız uygulama bildirimi: mesai içinde teknisyenlere,
      // mesai dışında nöbetçiye ve seçili yetkililere.
      const inHours = isWorkingTime(now, await this.settings.workHours(t.id));
      const onCall = inHours ? null : await this.onCallUser(t.id, now);
      const alertIds = await this.alertUserIds(t.id);
      const offHours = inHours ? [] : [...new Set([...(onCall ? [onCall.id] : []), ...alertIds])];
      const origin = await this.notify.origin(t.id);
      for (const f of due) {
        const done = await this.prisma.tx(t.id, async (tx) => {
          // Koşullu yazım: tarama ile aynı anda "Gördüm" denmiş, üstlenilmiş ya da kapanmışsa tekrar gitmez.
          const { count } = await tx.fault.updateMany({ where: { AND: [{ id: f.id }, waiting] }, data: { alertCount: { increment: 1 }, lastAlertAt: now } });
          if (!count) return 0;
          const data = { faultId: f.id, number: f.number, building: f.elevator.building.name, elevator: f.elevator.name, trapped: true };
          if (f.status === 'OPEN') {
            const ids = inHours ? (await this.claimers(tx, t.id, now)).map((u) => u.id) : offHours;
            await this.notifyUsers(tx, t.id, ids, 'fault.trapped', data);
            return 1;
          }
          // Atanmış ama yanıt verilmemiş: atanan kişi + onu değiştirebilecek kişiler.
          const watchers = inHours ? await usersWithPermission(tx, 'fault.assign') : offHours;
          await this.notifyUsers(tx, t.id, [...(f.assigneeId ? [f.assigneeId] : []), ...watchers], 'fault.trapped', data);
          if (f.outOfHours && !f.unclaimedSmsAt) {
            const marked = await tx.fault.updateMany({ where: { id: f.id, unclaimedSmsAt: null }, data: { unclaimedSmsAt: now } });
            if (marked.count) {
              const minutes = Math.max(1, Math.floor((now.getTime() - (f.assignedAt ?? f.createdAt).getTime()) / 60_000));
              const recipients = alertIds.filter((id) => id !== f.assigneeId);
              const n = await this.notify.toStaff(
                tx,
                t.id,
                recipients,
                'FAULT_TRAPPED_UNSEEN',
                { building: f.elevator.building.name, elevator: f.elevator.name, number: f.number, minutes: String(minutes), link: `${origin}/field/faults/${f.id}` },
                { ref: { type: 'fault', id: f.id }, dedupe: `FAULT_TRAPPED_UNSEEN:${f.id}` },
              );
              await this.audit.log(tx, { tenantId: t.id, action: 'fault.unseen_sms', entityType: 'fault', entityId: f.id, after: { number: f.number, minutes, assigneeId: f.assigneeId, recipients: n } });
            }
          }
          return 1;
        });
        sent += done;
      }
    } catch (e) {
      tenantScanFailed('faults', t.id, e);
    }
    return sent;
  }

  /**
   * Ar-Ge tur 8: sahaya varış hedefi aşılan açık arıza için atanmış teknisyene ve arıza atama yetkisi (`fault.assign`)
   * olanlara BİR KEZ uygulama içi + anlık bildirim (SMS yok). İdempotent: `target_alert_at` koşullu güncellenir, bildirim
   * aynı işlemde yazılır. Varılmış, kapanmış/iptal, silinmiş arızaya gitmez; hedefi 24 saatten önce dolmuş eski
   * arızalar atlanır (özellik ilk açıldığında yığılma olmasın). Süre mesai dışında da sayılır. Dönen: uyarılan arıza sayısı.
   */
  async targetAlerts(now = new Date()) {
    let sent = 0;
    const tenants = await this.prisma.client.tenant.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
    for (const t of tenants) try {
      const { targets } = await this.settings.faultSettings(t.id);
      const due = await this.prisma.tx(t.id, (tx) =>
        tx.fault.findMany({
          where: { AND: [overdueWhere(targets, now), { targetAlertAt: null, deletedAt: null }] },
          select: { id: true, number: true, status: true, trapped: true, urgent: true, createdAt: true, arrivedAt: true, postponedUntil: true, assigneeId: true, elevator: { select: { name: true, building: { select: { name: true } } } } },
          orderBy: { createdAt: 'asc' },
          take: 200,
        }),
      );
      if (!due.length) continue;
      for (const f of due) {
        const st = faultTargetStatus(f, faultTargetMinutes(f, targets), now);
        if (st?.state !== 'OVERDUE' || now.getTime() - st.dueAt > TARGET_ALERT_MAX_LATE_MS) continue;
        sent += await this.prisma.tx(t.id, async (tx) => {
          const { count } = await tx.fault.updateMany({ where: { id: f.id, targetAlertAt: null, arrivedAt: null, status: { in: [...OPEN_FAULT_STATUSES] } }, data: { targetAlertAt: now } });
          if (!count) return 0;
          const ids = [...(f.assigneeId ? [f.assigneeId] : []), ...(await usersWithPermission(tx, 'fault.assign'))];
          await this.notifyUsers(tx, t.id, ids, FAULT_OVERDUE_NOTIFICATION, {
            faultId: f.id,
            number: f.number,
            building: f.elevator.building.name,
            elevator: f.elevator.name,
            minutes: st.targetMinutes,
            trapped: f.trapped,
          });
          return 1;
        });
      }
    } catch (e) {
      tenantScanFailed('faults', t.id, e);
    }
    return sent;
  }

  /**
   * 23.12.2026: ertelenen günün 09:00'ı (Türkiye) geldiğinde atanmış teknisyene ve arıza atama yetkisi olanlara BİR KEZ
   * uygulama içi + anlık bildirim ("Ertelenen arıza bugün"). SMS yok. İdempotent: `postpone_notified_at` koşullu
   * güncellenir. Sahaya gidilmiş, kapanmış/iptal, silinmiş arızaya gitmez; günü 1 günden eski olanlar atlanır
   * (sunucu kapalı kaldıysa eski hatırlatma yığılmasın). Dönen: hatırlatılan arıza sayısı.
   */
  async postponedDue(now = new Date()) {
    const today = istanbulDate(now);
    // 09:00'dan önce bugünkü ertelemeler beklenir; yalnız dünküler (kaçırılmışsa) gönderilir.
    const latest = now.getTime() >= postponeStartMs(today) ? today : null;
    const earliest = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000);
    let sent = 0;
    const tenants = await this.prisma.client.tenant.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
    for (const t of tenants) try {
      const due = await this.prisma.tx(t.id, (tx) =>
        tx.fault.findMany({
          where: {
            postponeNotifiedAt: null,
            postponedUntil: { gte: earliest, ...(latest ? { lte: new Date(`${latest}T00:00:00Z`) } : { lt: new Date(`${today}T00:00:00Z`) }) },
            status: { in: ['OPEN', 'ASSIGNED'] },
            deletedAt: null,
          },
          select: { id: true, number: true, assigneeId: true, postponedUntil: true, elevator: { select: { name: true, building: { select: { name: true } } } } },
          take: 200,
        }),
      );
      for (const f of due) {
        sent += await this.prisma.tx(t.id, async (tx) => {
          const { count } = await tx.fault.updateMany({ where: { id: f.id, postponeNotifiedAt: null, postponedUntil: f.postponedUntil, status: { in: ['OPEN', 'ASSIGNED'] } }, data: { postponeNotifiedAt: now } });
          if (!count) return 0;
          const ids = [...(f.assigneeId ? [f.assigneeId] : []), ...(await usersWithPermission(tx, 'fault.assign'))];
          await this.notifyUsers(tx, t.id, ids, FAULT_POSTPONED_DUE_NOTIFICATION, {
            faultId: f.id,
            number: f.number,
            building: f.elevator.building.name,
            elevator: f.elevator.name,
            date: postponeDay(f.postponedUntil),
          });
          return 1;
        });
      }
    } catch (e) {
      tenantScanFailed('faults', t.id, e);
    }
    return sent;
  }

  /**
   * Aşama 11 (soru 8): mesai içinde açılan mahsur arıza ayardaki sürede (varsayılan 10 dk) üstlenilmezse seçili
   * yetkililere BİR KEZ acil SMS. İdempotent: arızaya yazılan `unclaimed_sms_at` koşullu güncellenir; aynı işlemde
   * SMS kuyruğa girer. Üstlenilmiş (OPEN olmayan) arızaya gitmez. Dönen: kuyruğa yazılan SMS sayısı.
   */
  async unclaimedInHours(now = new Date()) {
    let sent = 0;
    const tenants = await this.prisma.client.tenant.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
    for (const t of tenants) try {
      const minutes = (await this.messages.settings(t.id)).trappedSmsInHoursMinutes;
      if (!minutes) continue;
      const due = await this.prisma.tx(t.id, (tx) =>
        tx.fault.findMany({
          where: { trapped: true, status: 'OPEN', rescuedAt: null, outOfHours: false, unclaimedSmsAt: null, createdAt: { lte: new Date(now.getTime() - minutes * 60_000) } },
          select: { id: true, number: true, elevator: { select: { name: true, building: { select: { name: true } } } } },
        }),
      );
      if (!due.length) continue;
      const recipients = await this.alertUserIds(t.id);
      const origin = await this.notify.origin(t.id);
      for (const f of due) {
        sent += await this.prisma.tx(t.id, async (tx) => {
          const { count } = await tx.fault.updateMany({ where: { id: f.id, status: 'OPEN', rescuedAt: null, unclaimedSmsAt: null }, data: { unclaimedSmsAt: now } });
          if (!count) return 0;
          const n = await this.notify.toStaff(
            tx,
            t.id,
            recipients,
            'FAULT_TRAPPED_UNCLAIMED',
            { building: f.elevator.building.name, elevator: f.elevator.name, number: f.number, minutes: String(minutes), link: `${origin}/field/faults/${f.id}` },
            { ref: { type: 'fault', id: f.id }, dedupe: `FAULT_TRAPPED_UNCLAIMED:${f.id}` },
          );
          await this.audit.log(tx, { tenantId: t.id, action: 'fault.unclaimed_sms', entityType: 'fault', entityId: f.id, after: { number: f.number, minutes, recipients: n } });
          return n;
        });
      }
    } catch (e) {
      tenantScanFailed('faults', t.id, e);
    }
    return sent;
  }
}
