import { alreadyDeleted, deleteStamp, deletedInfo, notDeletable, notDeleted, RESTORE_STAMP } from '../common/deletion.js';
import { HttpStatus, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import {
  createPartRequestSchema,
  isWorkingTime,
  maskPhone,
  OPEN_PART_REQUEST_STATUSES,
  PART_REQUEST_PHOTO_MAX,
  partRequestListSchema,
  sendPartRequestSchema,
  createQuoteSchema,
  type PartRequestStatus,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { AppError, Errors } from '../common/errors.js';
import { IMAGE_TYPES, matchesImageSignature, type UploadedFile } from '../common/images.js';
import { toPage } from '../common/pagination.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { StorageService } from '../storage/storage.service.js';
import { QuoteService, sendSmsPhone } from '../quotes/quote.service.js';
import { FILE_MAX_BYTES, storeUpload } from '../field/uploads.js';
import { notifyUsers } from '../messaging/outbox.js';
import { usersWithPermission } from '../contracts/common.js';
import { staffWhere } from '../oncall/oncall.service.js';
import { vehicleDepotOf } from '../stock/depots.service.js';
import { elevatorWarranty } from '../registry/warranty.service.js';
import { partsUnderWarranty } from '../registry/part-warranty.js';
import { refreshFaultAwaitingParts } from './part-request-sync.js';
import { reachableAlertUsers } from './alert-users.js';
import { fieldSelect, fieldView, qtyNum, userRef } from './part-request-views.js';
import { Prisma } from '../generated/prisma/client.js';
import { registerJob, trackJob, tenantScanFailed } from '../common/job-heartbeat.js';

type CreateInput = z.output<typeof createPartRequestSchema>;
type ListQuery = z.output<typeof partRequestListSchema>;
type SendInput = z.output<typeof sendPartRequestSchema>;
type QuoteLineInput = z.output<typeof createQuoteSchema>['lines'][number];

const requestSelect = {
  ...fieldSelect,
  claimedAt: true,
  escalatedAt: true,
  createdAt: true,
  deletedAt: true,
  deletedById: true,
  claimedBy: userRef,
  cancelledBy: userRef,
  fault: {
    select: {
      id: true,
      number: true,
      status: true,
      trapped: true,
      description: true,
      arrivedAt: true,
      leftSiteAt: true,
      assigneeId: true,
      assignee: userRef,
      elevator: {
        select: {
          id: true,
          code: true,
          name: true,
          runState: true,
          warrantyStatus: true,
          warrantyUntil: true,
          building: {
            select: {
              id: true,
              name: true,
              region: true,
              managerName: true,
              managerPhone: true,
              customer: { select: { id: true, name: true, phone: true, status: true, smsEnabled: true } },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.FaultPartRequestSelect;
type RequestRow = Prisma.FaultPartRequestGetPayload<{ select: typeof requestSelect }>;

const minutesSince = (d: Date, now = new Date()) =>
  Math.max(0, Math.floor((now.getTime() - d.getTime()) / 60_000));

/** Ofis liste satırı (şerit ve talep listesi). Teklif toplamı satış tutarıdır; maliyet yok. */
function officeListView(
  r: RequestRow & {
    quote?: {
      id: string;
      number: string;
      revision: number;
      status: string;
      grandTotal: Prisma.Decimal;
    } | null;
  },
  now: Date,
) {
  const e = r.fault.elevator;
  return {
    id: r.id,
    status: r.status,
    late: r.late,
    requestedAt: r.requestedAt,
    minutesWaiting: minutesSince(r.requestedAt, now),
    fault: { id: r.fault.id, number: r.fault.number, trapped: r.fault.trapped, status: r.fault.status },
    elevator: { id: e.id, code: e.code, name: e.name },
    building: { id: e.building.id, name: e.building.name },
    customer: { id: e.building.customer.id, name: e.building.customer.name },
    requestedBy: r.requestedBy,
    claimedBy: r.claimedBy,
    claimedAt: r.claimedAt,
    lineCount: r.lines.length,
    unregisteredCount: r.lines.filter((l) => !l.materialId).length,
    quote: r.quote
      ? {
          id: r.quote.id,
          number: r.quote.number,
          revision: r.quote.revision,
          status: r.quote.status,
          grandTotal: r.quote.grandTotal.toFixed(2),
        }
      : null,
  };
}

const quoteRef = {
  select: { id: true, number: true, revision: true, status: true, grandTotal: true },
} as const;

@Injectable()
export class PartRequestService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('ParçaTalebi');
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly storage: StorageService,
    private readonly quotes: QuoteService,
  ) {}

  /** 15 dk tekrar uyarısı ve "müşteri cevap vermedi" taraması dakikada bir (testte kapalı; testler elle çağırır). */
  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    registerJob('part_requests', 60_000);
    this.timer = setInterval(() => void trackJob('part_requests', () => this.scan()).catch((e) => this.logger.error(e)), 60_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private load(tx: Tx, id: string) {
    return tx.faultPartRequest.findUnique({ where: { id }, select: requestSelect });
  }

  // ---------- Teknisyen ----------

  /**
   * "Onaya gönder": yalnızca kendisine atanmış ve sahada (varış yapılmış) arızada; başkasının arızası 404. Aynı
   * `clientId` tekrar gelirse ikinci talep oluşmaz (çevrimdışı kuyruk). Kapanıştan sonra ulaşan talep reddedilmez,
   * "geç gelen" olarak işaretlenir. Teklif gönderme yetkisi olanlara acil bildirim aynı işlemde yazılır.
   */
  async create(auth: AuthContext, faultId: string, input: CreateInput, files: UploadedFile[], ip: string) {
    const photos = files.filter((f) => f.fieldname === 'photos');
    if (photos.length > PART_REQUEST_PHOTO_MAX)
      throw Errors.badRequest('TOO_MANY_PHOTOS', { max: PART_REQUEST_PHOTO_MAX });
    for (const f of photos) {
      if (!IMAGE_TYPES[f.mimetype] || !matchesImageSignature(f.buffer, f.mimetype))
        throw Errors.badRequest('INVALID_FILE_TYPE');
      if (f.size > FILE_MAX_BYTES) throw Errors.badRequest('FILE_TOO_LARGE');
    }
    const existing = await this.prisma.tx(auth.tenantId, (tx) =>
      tx.faultPartRequest.findFirst({ where: { clientRequestId: input.clientId }, select: requestSelect }),
    );
    if (existing) return this.duplicate(auth, existing);
    try {
      return await this.prisma.tx(
        auth.tenantId,
        async (tx) => {
          const f = await tx.fault.findUnique({
            where: { id: faultId },
            select: {
              id: true,
              number: true,
              status: true,
              assigneeId: true,
              arrivedAt: true,
              elevator: { select: { name: true, building: { select: { name: true } } } },
            },
          });
          if (!f || f.assigneeId !== auth.userId) throw Errors.notFound();
          if (f.status === 'CANCELLED') throw Errors.conflict('FAULT_CLOSED');
          // Sahada olmalı; "sonra döneceğim" sonrası veya kapanıştan sonra ulaşan (çevrimdışı) talep de kabul edilir.
          if (!f.arrivedAt) throw Errors.conflict('FAULT_NOT_IN_PROGRESS');
          const late = f.status === 'RESOLVED';
          const now = new Date();
          const requestedAt = input.requestedAt
            ? new Date(
                Math.min(
                  now.getTime(),
                  Math.max(new Date(input.requestedAt).getTime(), f.arrivedAt.getTime()),
                ),
              )
            : now;
          const ids = [
            ...new Set(input.lines.map((l) => l.materialId).filter((x): x is string => Boolean(x))),
          ];
          const known = new Map(
            (
              await tx.material.findMany({
                where: { id: { in: ids }, archivedAt: null },
                select: { id: true, unit: true },
              })
            ).map((m) => [m.id, m]),
          );
          // Fotoğraflar önce yazılır: talebin teknisyen alanları (fotoğraflar dahil) sonradan değiştirilemez.
          const photoIds: string[] = [];
          for (const [i, p] of photos.entries())
            photoIds.push(
              await storeUpload(tx, this.storage, auth, `faults/${faultId}/parts`, p, `parca-${i + 1}`),
            );
          const r = await tx.faultPartRequest.create({
            data: {
              tenantId: auth.tenantId,
              faultId,
              requestedById: auth.userId,
              requestedAt,
              receivedAt: now,
              clientRequestId: input.clientId,
              note: input.note,
              photoFileIds: photoIds,
              late,
            },
          });
          await tx.faultPartRequestLine.createMany({
            data: input.lines.map((l, i) => {
              const m = l.materialId ? known.get(l.materialId) : undefined;
              return {
                tenantId: auth.tenantId,
                requestId: r.id,
                position: i + 1,
                materialId: m?.id ?? null,
                name: l.name,
                quantity: new Prisma.Decimal(l.quantity),
                unit: m?.unit ?? l.unit ?? null,
              };
            }),
          });
          await refreshFaultAwaitingParts(tx, faultId);
          const office = await usersWithPermission(tx, 'quote.send');
          await notifyUsers(
            tx,
            auth.tenantId,
            office.filter((id) => id !== auth.userId),
            'fault.parts_requested',
            {
              partRequestId: r.id,
              faultId,
              number: f.number,
              building: f.elevator.building.name,
              elevator: f.elevator.name,
              late,
            },
          );
          await this.audit.log(tx, {
            tenantId: auth.tenantId,
            userId: auth.userId,
            action: 'fault_part_request.create',
            entityType: 'fault_part_request',
            entityId: r.id,
            after: {
              fault: f.number,
              lines: input.lines.map((l) => ({
                materialId: known.has(l.materialId ?? '') ? l.materialId : null,
                name: l.name,
                quantity: l.quantity,
              })),
              photos: photoIds.length,
              late,
              requestedAt,
            },
            ip,
          });
          return { ...fieldView((await this.load(tx, r.id))!), duplicate: false };
        },
        { timeoutMs: 30_000 },
      );
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
      const again = await this.prisma.tx(auth.tenantId, (tx) =>
        tx.faultPartRequest.findFirst({ where: { clientRequestId: input.clientId }, select: requestSelect }),
      );
      if (!again) throw e;
      return this.duplicate(auth, again);
    }
  }

  private duplicate(auth: AuthContext, r: RequestRow) {
    if (r.requestedById !== auth.userId) throw Errors.conflict('DUPLICATE_CLIENT_ID');
    return { ...fieldView(r), duplicate: true };
  }

  /** Arızanın talepleri (fiyatsız): ofis, arızanın teknisyeni veya açan kişi. */
  async forFault(auth: AuthContext, faultId: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const f = await tx.fault.findUnique({
        where: { id: faultId },
        select: { assigneeId: true, openedById: true },
      });
      if (!f) throw Errors.notFound();
      if (!auth.permissions.has('fault.read') && f.assigneeId !== auth.userId && f.openedById !== auth.userId)
        throw Errors.notFound();
      const rows = await tx.faultPartRequest.findMany({
        where: { faultId, deletedAt: null },
        select: requestSelect,
        orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
      });
      return rows.map(fieldView);
    });
  }

  /** "Yanlış parça seçtim": yalnızca talebi açan teknisyen ve ofis henüz fiyatlamadıysa (teklif gönderilmeden). */
  async withdraw(auth: AuthContext, id: string, reason: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const r = await this.load(tx, id);
      if (!r || r.requestedById !== auth.userId) throw Errors.notFound();
      // Çevrimdışı tekrar gönderim (24.12.2026): kendi geri çektiği talebi yeniden geri çeken aynı yanıtı alır; kayıt yazılmaz.
      if (r.status === 'WITHDRAWN') return { ...fieldView(r), duplicate: true };
      if (r.status !== 'AWAITING_PRICE') throw Errors.conflict('PART_REQUEST_ALREADY_PRICED');
      const { count } = await tx.faultPartRequest.updateMany({
        where: { id, status: 'AWAITING_PRICE' },
        data: {
          status: 'WITHDRAWN',
          cancelledAt: new Date(),
          cancelledById: auth.userId,
          cancelReason: reason,
          version: { increment: 1 },
        },
      });
      if (!count) {
        // Aynı anda iki geri çekme: ilki yazdıysa ikincisi aynı kaydı döner.
        const again = await this.load(tx, id);
        if (again?.status === 'WITHDRAWN') return { ...fieldView(again), duplicate: true };
        throw Errors.conflict('PART_REQUEST_ALREADY_PRICED');
      }
      // Ofisin açtığı taslak teklif de iptal olur (talep geri çekildi).
      if (r.quoteId) {
        const q = await tx.quote.updateMany({
          where: { id: r.quoteId, status: 'DRAFT' },
          data: {
            status: 'CANCELLED',
            cancelledAt: new Date(),
            cancelReason: 'PART_REQUEST_WITHDRAWN',
            version: { increment: 1 },
          },
        });
        if (q.count)
          await this.audit.log(tx, {
            tenantId: auth.tenantId,
            userId: auth.userId,
            action: 'quote.cancel',
            entityType: 'quote',
            entityId: r.quoteId,
            before: { status: 'DRAFT' },
            after: { status: 'CANCELLED', reason: 'PART_REQUEST_WITHDRAWN', partRequestId: id },
            ip,
          });
      }
      await refreshFaultAwaitingParts(tx, r.faultId);
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'fault_part_request.withdraw',
        entityType: 'fault_part_request',
        entityId: id,
        before: { status: r.status },
        after: { status: 'WITHDRAWN', reason, quoteId: r.quoteId },
        ip,
      });
      return { ...fieldView((await this.load(tx, id))!), duplicate: false };
    });
  }

  // ---------- Ofis ----------

  /** Talep listesi (quote.create). Sayılar: fiyat bekleyen, müşteri bekleyen, onaylanan. */
  list(auth: AuthContext, q: ListQuery) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const where: Prisma.FaultPartRequestWhereInput = {
        deletedAt: null,
        fault: { deletedAt: null },
        ...(q.status
          ? { status: q.status }
          : q.view === 'open'
            ? { status: { in: [...OPEN_PART_REQUEST_STATUSES] } }
            : q.view === 'awaiting_price'
              ? { status: 'AWAITING_PRICE' }
              : {}),
        ...(q.faultId ? { faultId: q.faultId } : {}),
      };
      const rows = await tx.faultPartRequest.findMany({
        where,
        select: { ...requestSelect, quote: quoteRef },
        orderBy:
          q.view === 'all'
            ? [{ requestedAt: 'desc' }, { id: 'desc' }]
            : [{ requestedAt: 'asc' }, { id: 'asc' }],
        take: q.limit + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      });
      const page = toPage(rows, q.limit);
      const g = await tx.faultPartRequest.groupBy({
        by: ['status'],
        where: { status: { in: [...OPEN_PART_REQUEST_STATUSES] } },
        _count: { _all: true },
      });
      const counts: Record<string, number> = { AWAITING_PRICE: 0, QUOTED: 0, APPROVED: 0 };
      for (const x of g) counts[x.status] = x._count._all;
      const now = new Date();
      return { ...page, items: page.items.map((r) => officeListView(r, now)), counts };
    });
  }

  /** Ana sayfa kırmızı şeridi: fiyat bekleyen talepler (fiyatlanana kadar kalkmaz). */
  strip(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.faultPartRequest.findMany({
        where: { status: 'AWAITING_PRICE' },
        select: { ...requestSelect, quote: quoteRef },
        orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
        take: 20,
      });
      const now = new Date();
      return {
        count: await tx.faultPartRequest.count({ where: { status: 'AWAITING_PRICE' } }),
        items: rows.map((r) => officeListView(r, now)),
      };
    });
  }

  /**
   * Depo görevlisinin "Hazırlanacak parçalar" listesi (stock.move; urun-15): onaylanmış, henüz takılmamış talepler.
   * Fiyatsız DTO: teklif, tutar, cari bilgisi yok; yalnız ne, kaç adet, kime (teknisyen) ve hangi asansör için.
   */
  toPrepare(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.faultPartRequest.findMany({
        where: { status: 'APPROVED', deletedAt: null, fault: { deletedAt: null } },
        select: {
          id: true,
          decidedAt: true,
          requestedBy: userRef,
          lines: { select: { id: true, materialId: true, name: true, quantity: true, unit: true, material: { select: { code: true } } }, orderBy: { position: 'asc' } },
          fault: { select: { number: true, elevator: { select: { code: true, name: true, building: { select: { name: true } } } } } },
        },
        orderBy: [{ decidedAt: 'asc' }, { id: 'asc' }],
        take: 100,
      });
      return {
        items: rows.map((r) => ({
          id: r.id,
          approvedAt: r.decidedAt,
          faultNumber: r.fault.number,
          elevator: { code: r.fault.elevator.code, name: r.fault.elevator.name },
          buildingName: r.fault.elevator.building.name,
          technician: r.requestedBy,
          lines: r.lines.map((l) => ({ id: l.id, materialId: l.materialId, code: l.material?.code ?? null, name: l.name, quantity: qtyNum(l.quantity), unit: l.unit })),
        })),
      };
    });
  }

  /**
   * Talep ekranı (tek ekran): solda talep (parçalar + teknisyenin aracındaki adet, not, fotoğraflar, asansör/arıza,
   * asansörün son arızaları); sağda teklif — teklif yoksa öneri (satış fiyatı ve KDV malzeme kartından); SMS bilgisi.
   */
  async get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const r = await this.load(tx, id);
      if (!r) throw Errors.notFound();
      return this.detail(tx, auth, r);
    });
  }

  private async detail(tx: Tx, auth: AuthContext, r: RequestRow) {
    const tech = r.fault.assigneeId ?? r.requestedById;
    const depot = await vehicleDepotOf(tx, tech);
    const materialIds = r.lines.map((l) => l.materialId).filter((x): x is string => Boolean(x));
    const balances =
      depot && materialIds.length
        ? await tx.stockBalance.findMany({
            where: { depotId: depot.id, materialId: { in: materialIds } },
            select: { materialId: true, quantity: true },
          })
        : [];
    const inVehicle = new Map(balances.map((b) => [b.materialId, qtyNum(b.quantity)]));
    const materials = new Map(
      (
        await tx.material.findMany({
          where: { id: { in: materialIds } },
          select: {
            id: true,
            code: true,
            name: true,
            unit: true,
            salePrice: true,
            vatRate: true,
            archivedAt: true,
          },
        })
      ).map((m) => [m.id, m]),
    );
    const settings = await this.settings.quoteSettings(auth.tenantId);
    const e = r.fault.elevator;
    const recentFaults = await tx.fault.findMany({
      where: { elevatorId: e.id, status: { not: 'CANCELLED' }, id: { not: r.faultId } },
      select: {
        id: true,
        number: true,
        status: true,
        trapped: true,
        cause: true,
        createdAt: true,
        resolvedAt: true,
        description: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 5,
    });
    const quote = r.quoteId ? await this.quotes.getInTx(tx, auth, r.quoteId) : null;
    const warranty = elevatorWarranty(e);
    const partWarranties = await partsUnderWarranty(tx, e.id, { materialIds: r.lines.flatMap((l) => (l.materialId ? [l.materialId] : [])), excludeRefId: r.faultId });
    const phone = sendSmsPhone({
      customer: e.building.customer,
      building: { managerPhone: e.building.managerPhone },
    });
    const lines = r.lines.map((l) => {
      const m = l.materialId ? materials.get(l.materialId) : undefined;
      return {
        ...fieldView(r).lines.find((x) => x.id === l.id)!,
        material: m ? { id: m.id, code: m.code, name: m.name, archived: Boolean(m.archivedAt) } : null,
        unregistered: !m,
        vehicleQuantity: depot && l.materialId ? (inVehicle.get(l.materialId) ?? 0) : null,
      };
    });
    return {
      ...fieldView(r),
      ...(await deletedInfo(tx, r)),
      claimedBy: r.claimedBy,
      claimedAt: r.claimedAt,
      escalatedAt: r.escalatedAt,
      cancelledBy: r.cancelledBy,
      minutesWaiting: minutesSince(r.requestedAt),
      lines,
      vehicleDepot: depot,
      fault: {
        id: r.fault.id,
        number: r.fault.number,
        status: r.fault.status,
        trapped: r.fault.trapped,
        description: r.fault.description,
        arrivedAt: r.fault.arrivedAt,
        leftSiteAt: r.fault.leftSiteAt,
        assignee: r.fault.assignee,
      },
      elevator: { id: e.id, code: e.code, name: e.name, runState: e.runState, warranty },
      building: {
        id: e.building.id,
        name: e.building.name,
        region: e.building.region,
        managerName: e.building.managerName,
      },
      customer: { id: e.building.customer.id, name: e.building.customer.name },
      recentFaults,
      /** Teklif yokken öneri: kalemler talepten, satış fiyatı ve KDV malzeme kartından; kayıtsız parça fiyatsız. */
      proposal: quote
        ? null
        : r.lines.map((l) => {
            const m = l.materialId ? materials.get(l.materialId) : undefined;
            const live = m && !m.archivedAt;
            return {
              materialId: live ? m.id : null,
              name: live ? m.name : l.name,
              quantity: qtyNum(l.quantity),
              unit: live ? m.unit : (l.unit ?? 'PIECE'),
              unitPrice: live ? (m.salePrice?.toFixed(2) ?? null) : null,
              vatRate: live && m.vatRate ? m.vatRate.toString() : String(settings.defaultVatRate),
              unregistered: !live,
            };
          }),
      quote,
      /** "SMS şu numaraya gidecek: 0532 *** ** 12"; numara yoksa "SMS gidemeyecek — müşteriyi telefonla arayın". */
      sms: { sms: Boolean(phone), phone: phone ? maskPhone(phone) : null },
      /** urun-19: istenen parçalardan bu asansörde garantisi sürenler (tedarikçiden ücretsiz istenebilir; müşteriye ikinci kez ücret çıkmasın). */
      partWarranties,
      warnings: [
        ...(partWarranties.length ? ['PART_IN_WARRANTY'] : []),
        // Ar-Ge tur 11: garantideki asansör — "Garanti kapsamında, ücret yazma" (yalnız uyarı; teklif/borç engellenmez).
        ...(warranty.active ? ['IN_WARRANTY'] : []),
        ...(phone ? [] : ['NO_SMS_PHONE']),
        ...(r.late ? ['LATE_REQUEST'] : []),
        ...(lines.some((l) => l.vehicleQuantity !== null && l.vehicleQuantity < l.quantity)
          ? ['NOT_IN_VEHICLE']
          : []),
      ],
    };
  }

  /** "Ben bakıyorum": adı diğer ofis ekranlarında görünür. Başkası bakıyorsa `force` ile devralınır. */
  async claim(auth: AuthContext, id: string, force: boolean, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const r = await this.load(tx, id);
      if (!r) throw Errors.notFound();
      if (r.status !== 'AWAITING_PRICE') throw Errors.conflict('PART_REQUEST_NOT_AWAITING_PRICE');
      if (r.claimedBy?.id === auth.userId)
        return { ok: true, claimedBy: r.claimedBy, claimedAt: r.claimedAt };
      const { count } = await tx.faultPartRequest.updateMany({
        where: { id, status: 'AWAITING_PRICE', ...(force ? {} : { claimedById: null }) },
        data: { claimedById: auth.userId, claimedAt: new Date(), version: { increment: 1 } },
      });
      if (!count) throw Errors.conflict('PART_REQUEST_CLAIMED');
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'fault_part_request.claim',
        entityType: 'fault_part_request',
        entityId: id,
        before: { claimedById: r.claimedBy?.id ?? null },
        after: { claimedById: auth.userId, force },
        ip,
      });
      const after = (await this.load(tx, id))!;
      return { ok: true, claimedBy: after.claimedBy, claimedAt: after.claimedAt };
    });
  }

  /** Talepten taslak teklif (tip: Yedek parça). Talep başına tek teklif: varsa onu döner. */
  async createQuote(auth: AuthContext, id: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const r = await this.load(tx, id);
      if (!r) throw Errors.notFound();
      const quoteId = await this.ensureQuote(tx, auth, r, undefined, ip);
      return this.quotes.getInTx(tx, auth, quoteId);
    });
  }

  private async ensureQuote(
    tx: Tx,
    auth: AuthContext,
    r: RequestRow,
    lines: QuoteLineInput[] | undefined,
    ip: string,
  ): Promise<string> {
    if (r.quoteId) return r.quoteId;
    if (r.status !== 'AWAITING_PRICE') throw Errors.conflict('PART_REQUEST_NOT_AWAITING_PRICE');
    const e = r.fault.elevator;
    const live = new Set(
      (
        await tx.material.findMany({
          where: {
            id: { in: r.lines.map((l) => l.materialId).filter((x): x is string => Boolean(x)) },
            archivedAt: null,
          },
          select: { id: true },
        })
      ).map((m) => m.id),
    );
    const defaults: QuoteLineInput[] = r.lines.map((l) =>
      l.materialId && live.has(l.materialId)
        ? { materialId: l.materialId, description: null, quantity: l.quantity.toFixed(3) }
        : {
            materialId: null,
            name: l.name,
            description: null,
            quantity: l.quantity.toFixed(3),
            unit: (l.unit ?? 'PIECE') as QuoteLineInput['unit'],
            unitPrice: '0.00',
          },
    );
    const q = await this.quotes.createInTx(
      tx,
      auth,
      {
        type: 'PARTS',
        customerId: e.building.customer.id,
        buildingId: e.building.id,
        elevatorIds: [e.id],
        title: `${r.fault.number} – acil parça`,
        note: '',
        lines: lines ?? defaults,
        en81Items: [],
        customerTasks: [],
      },
      ip,
      { faultId: r.faultId },
    );
    // Talep başına tek teklif (benzersiz quote_id): aynı anda iki ofis isteği gelirse ikincisi burada durur.
    const { count } = await tx.faultPartRequest.updateMany({
      where: { id: r.id, quoteId: null, status: 'AWAITING_PRICE' },
      data: {
        quoteId: q.id,
        ...(r.claimedBy ? {} : { claimedById: auth.userId, claimedAt: new Date() }),
        version: { increment: 1 },
      },
    });
    if (!count) throw Errors.conflict('PART_REQUEST_HAS_QUOTE');
    await tx.quote.update({ where: { id: q.id }, data: { urgent: true } });
    await this.audit.log(tx, {
      tenantId: auth.tenantId,
      userId: auth.userId,
      action: 'fault_part_request.quote',
      entityType: 'fault_part_request',
      entityId: r.id,
      after: { quoteId: q.id, number: q.number },
      ip,
    });
    return q.id;
  }

  /**
   * Tek düğme "Teklifi gönder": teklif yoksa açılır, kalemler verildiyse taslak güncellenir, sonra gönderilir (SMS +
   * e-posta, sessiz saate tabi). Yönetici telefonu yoksa teklif yine gönderilmiş sayılır, `NO_SMS_PHONE` uyarısı döner.
   */
  async send(auth: AuthContext, id: string, input: SendInput, ip: string) {
    const r = await this.prisma.tx(
      auth.tenantId,
      async (tx) => {
        const r = await this.load(tx, id);
        if (!r) throw Errors.notFound();
        if (r.status !== 'AWAITING_PRICE') throw Errors.conflict('PART_REQUEST_NOT_AWAITING_PRICE');
        const created = !r.quoteId;
        const quoteId = await this.ensureQuote(tx, auth, r, input.lines, ip);
        if (!created && input.lines) {
          const q = await tx.quote.findUniqueOrThrow({
            where: { id: quoteId },
            select: { version: true, status: true },
          });
          if (q.status !== 'DRAFT') throw Errors.conflict('QUOTE_NOT_DRAFT');
          await this.quotes.updateInTx(
            tx,
            auth,
            quoteId,
            { lines: input.lines, version: q.version } as Parameters<QuoteService['updateInTx']>[3],
            ip,
          );
        }
        const unpriced = await tx.quoteLine.count({
          where: { quoteId, materialId: null, elevatorId: null, unitPrice: { lte: 0 } },
        });
        if (unpriced) throw new AppError(HttpStatus.CONFLICT, 'PART_REQUEST_UNPRICED_LINE');
        const sent = await this.quotes.sendInTx(tx, auth, quoteId, input.validityDays, ip);
        return { quoteId, smsPhone: sent.smsPhone };
      },
      { timeoutMs: 30_000 },
    );
    const detail = await this.get(auth, id);
    return {
      ...detail,
      sms: { sms: Boolean(r.smsPhone), phone: r.smsPhone },
      warnings: r.smsPhone
        ? detail.warnings.filter((w) => w !== 'NO_SMS_PHONE')
        : [...new Set(['NO_SMS_PHONE', ...detail.warnings])],
    };
  }

  /** Ofis iptali (gerekçeli): bağlı teklif de iptal olur (dönüştürülmemişse). */
  async cancel(auth: AuthContext, id: string, reason: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const r = await this.load(tx, id);
      if (!r) throw Errors.notFound();
      if (!(['AWAITING_PRICE', 'QUOTED', 'APPROVED'] as PartRequestStatus[]).includes(r.status))
        throw Errors.conflict('PART_REQUEST_CLOSED');
      await this.cancelIn(tx, auth, r, reason, ip);
      return this.detail(tx, auth, (await this.load(tx, id))!);
    });
  }

  private async cancelIn(tx: Tx, auth: AuthContext, r: RequestRow, reason: string, ip: string) {
    const now = new Date();
    await tx.faultPartRequest.update({
      where: { id: r.id },
      data: {
        status: 'CANCELLED',
        cancelledAt: now,
        cancelledById: auth.userId,
        cancelReason: reason,
        version: { increment: 1 },
      },
    });
    if (r.quoteId) {
      const q = await tx.quote.findUnique({
        where: { id: r.quoteId },
        select: { status: true, workDoneAt: true },
      });
      if (q && ['DRAFT', 'SENT', 'APPROVED', 'EXPIRED', 'REJECTED'].includes(q.status) && !q.workDoneAt) {
        await tx.quote.update({
          where: { id: r.quoteId },
          data: { status: 'CANCELLED', cancelledAt: now, cancelReason: reason, version: { increment: 1 } },
        });
        await this.audit.log(tx, {
          tenantId: auth.tenantId,
          userId: auth.userId,
          action: 'quote.cancel',
          entityType: 'quote',
          entityId: r.quoteId,
          before: { status: q.status },
          after: { status: 'CANCELLED', reason, partRequestId: r.id },
          ip,
        });
      }
    }
    await refreshFaultAwaitingParts(tx, r.faultId);
    await this.audit.log(tx, {
      tenantId: auth.tenantId,
      userId: auth.userId,
      action: 'fault_part_request.cancel',
      entityType: 'fault_part_request',
      entityId: r.id,
      before: { status: r.status },
      after: { status: 'CANCELLED', reason },
      ip,
    });
  }

  /**
   * "Sil" (docs/01 §3): açık talep önce bugünkü iptal kuralıyla iptal edilir (bağlı teklif de iptal), sonra gizlenir.
   * Reddedilmiş/geri çekilmiş/iptal talep yalnız gizlenir. Takılmış (INSTALLED) parça talebi iptal edilemediği için silinemez.
   */
  async delete(auth: AuthContext, id: string, reason: string, ip: string) {
    await this.prisma.tx(auth.tenantId, (tx) => this.deleteInTx(tx, auth, id, reason, ip));
    return { ok: true };
  }

  /**
   * Silmenin işlem içi hali. Bağlı teklif iptal edilmiş haldeyse (talep iptaliyle ya da önceden) aynı anda gizlenir
   * (22.12.2026): aynı silinme anı yazılır, geri getirme ikisini birlikte döndürür. `closed`: yalnız test verisi
   * temizliği; takılmış (INSTALLED) talep durumu değişmeden gizlenir.
   */
  async deleteInTx(tx: Tx, auth: AuthContext, id: string, reason: string, ip: string, opts: { closed?: boolean; chain?: boolean } = {}) {
    await tx.$queryRaw`SELECT id FROM fault_part_request WHERE id = ${id}::uuid FOR UPDATE`;
    const r = await this.load(tx, id);
    if (!r) throw Errors.notFound();
    if (r.deletedAt) throw alreadyDeleted();
    if (r.status === 'INSTALLED' && !opts.closed) throw notDeletable();
    if ((['AWAITING_PRICE', 'QUOTED', 'APPROVED'] as PartRequestStatus[]).includes(r.status)) await this.cancelIn(tx, auth, r, reason, ip);
    const stamp = deleteStamp(auth.userId);
    await tx.faultPartRequest.update({ where: { id }, data: stamp });
    let quoteHidden: string | null = null;
    if (r.quoteId) {
      const q = await tx.quote.findUnique({ where: { id: r.quoteId }, select: { number: true, status: true, deletedAt: true } });
      if (q && !q.deletedAt && q.status === 'CANCELLED') {
        await tx.quote.updateMany({ where: { number: q.number, deletedAt: null }, data: stamp });
        quoteHidden = q.number;
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'quote.delete', entityType: 'quote', entityId: r.quoteId, before: { number: q.number, status: q.status }, after: { reason, partRequestId: id }, ip });
      }
    }
    await this.audit.log(tx, {
      tenantId: auth.tenantId,
      userId: auth.userId,
      action: 'fault_part_request.delete',
      entityType: 'fault_part_request',
      entityId: id,
      before: { status: r.status, fault: r.fault.number },
      after: { reason, quote: quoteHidden, ...(opts.chain ? { chain: true } : {}) },
      ip,
    });
    return { ok: true };
  }

  /** Geri getir: talep ve onunla birlikte (aynı anda) gizlenen teklif birlikte döner. */
  async restore(auth: AuthContext, id: string, ip: string) {
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const r = await this.load(tx, id);
      if (!r) throw Errors.notFound();
      if (!r.deletedAt) throw notDeleted();
      await tx.faultPartRequest.update({ where: { id }, data: RESTORE_STAMP });
      let quote: string | null = null;
      if (r.quoteId) {
        const q = await tx.quote.findUnique({ where: { id: r.quoteId }, select: { number: true, deletedAt: true } });
        if (q?.deletedAt && q.deletedAt.getTime() === r.deletedAt.getTime()) {
          await tx.quote.updateMany({ where: { number: q.number, deletedAt: q.deletedAt }, data: RESTORE_STAMP });
          quote = q.number;
          await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'quote.restore', entityType: 'quote', entityId: r.quoteId, after: { number: q.number, partRequestId: id }, ip });
        }
      }
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'fault_part_request.restore', entityType: 'fault_part_request', entityId: id, after: { fault: r.fault.number, quote }, ip });
    });
    return this.get(auth, id);
  }

  /** Talep fotoğrafı: ofis (quote.create) veya arızayı görebilen teknisyen/açan. */
  async photo(auth: AuthContext, id: string, fileId: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const r = await tx.faultPartRequest.findUnique({
        where: { id },
        select: { photoFileIds: true, fault: { select: { assigneeId: true, openedById: true } } },
      });
      if (!r) throw Errors.notFound();
      const can =
        auth.permissions.has('quote.create') ||
        auth.permissions.has('fault.read') ||
        r.fault.assigneeId === auth.userId ||
        r.fault.openedById === auth.userId;
      if (!can || !r.photoFileIds.includes(fileId)) throw Errors.notFound();
      const s = await tx.storedFile.findUnique({ where: { id: fileId } });
      if (!s) throw Errors.notFound();
      return { mime: s.mime, stream: this.storage.read(s.storageKey) };
    });
  }

  // ---------- Tarama ----------

  /**
   * (1) Fiyat bekleyen talep ayardaki sürede (varsayılan 15 dk) fiyatlanmazsa arıza ayarlarındaki yetkililere BİR KEZ
   * acil uyarı. (2) Müşteriye gönderilen parça teklifine ayardaki sürede (varsayılan 2 saat) cevap gelmezse, mesai
   * içindeyse teklifi gönderene ve teklif gönderme yetkililerine BİR KEZ "müşteri cevap vermedi — telefonla arayın".
   * İdempotent: koşullu güncelleme + aynı işlemde bildirim. Testte zamanlayıcı kapalı; elle çağrılır.
   */
  async scan(now = new Date()) {
    const result = { escalated: 0, silent: 0 };
    const tenants = await this.prisma.client.tenant.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true },
    });
    for (const t of tenants) try {
      const cfg = await this.settings.faultSettings(t.id);
      const working = isWorkingTime(now, await this.settings.workHours(t.id));
      await this.prisma.tx(t.id, async (tx) => {
        const due = await tx.faultPartRequest.findMany({
          where: {
            status: 'AWAITING_PRICE',
            escalatedAt: null,
            receivedAt: { lte: new Date(now.getTime() - cfg.partsEscalationMinutes * 60_000) },
          },
          select: {
            id: true,
            fault: {
              select: {
                id: true,
                number: true,
                elevator: { select: { name: true, building: { select: { name: true } } } },
              },
            },
          },
        });
        if (due.length) {
          const recipients = await reachableAlertUsers(tx, cfg.alertUserIds, now);
          for (const r of due) {
            const { count } = await tx.faultPartRequest.updateMany({
              where: { id: r.id, status: 'AWAITING_PRICE', escalatedAt: null },
              data: { escalatedAt: now },
            });
            if (!count) continue;
            await notifyUsers(tx, t.id, recipients, 'fault.parts_request_escalated', {
              partRequestId: r.id,
              faultId: r.fault.id,
              number: r.fault.number,
              building: r.fault.elevator.building.name,
              elevator: r.fault.elevator.name,
              minutes: cfg.partsEscalationMinutes,
            });
            await this.audit.log(tx, {
              tenantId: t.id,
              action: 'fault_part_request.escalate',
              entityType: 'fault_part_request',
              entityId: r.id,
              after: { minutes: cfg.partsEscalationMinutes, recipients: recipients.length },
            });
            result.escalated++;
          }
        }
        if (!working) return;
        const silent = await tx.faultPartRequest.findMany({
          where: {
            status: 'QUOTED',
            silentAlertAt: null,
            quotedAt: { lte: new Date(now.getTime() - cfg.partsCustomerSilentMinutes * 60_000) },
          },
          select: {
            id: true,
            quote: { select: { id: true, sentById: true } },
            fault: {
              select: {
                id: true,
                number: true,
                elevator: { select: { name: true, building: { select: { name: true } } } },
              },
            },
          },
        });
        if (!silent.length) return;
        const office = await usersWithPermission(tx, 'quote.send');
        for (const r of silent) {
          const { count } = await tx.faultPartRequest.updateMany({
            where: { id: r.id, status: 'QUOTED', silentAlertAt: null },
            data: { silentAlertAt: now },
          });
          if (!count) continue;
          await notifyUsers(
            tx,
            t.id,
            [...(r.quote?.sentById ? [r.quote.sentById] : []), ...office],
            'fault.parts_customer_silent',
            {
              partRequestId: r.id,
              faultId: r.fault.id,
              number: r.fault.number,
              building: r.fault.elevator.building.name,
              elevator: r.fault.elevator.name,
              hours: Math.round((cfg.partsCustomerSilentMinutes / 60) * 10) / 10,
            },
          );
          await this.audit.log(tx, {
            tenantId: t.id,
            action: 'fault_part_request.customer_silent',
            entityType: 'fault_part_request',
            entityId: r.id,
            after: { minutes: cfg.partsCustomerSilentMinutes },
          });
          result.silent++;
        }
      });
    } catch (e) {
      tenantScanFailed('part_requests', t.id, e);
    }
    return result;
  }
}
