import { createHash } from 'node:crypto';
import { HttpStatus, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';
import {
  addContractElevatorSchema,
  addDays,
  contractBulkPriceSchema,
  contractListSchema,
  contractPriceChangeSchema,
  createContractSchema,
  daysBetween,
  defaultContractEnd,
  increaseByPercent,
  istanbulDate,
  searchKey,
  terminateContractSchema,
  uncoveredElevatorsSchema,
  updateContractSchema,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { nextDocumentNumber } from '../db/document-sequence.js';
import { AppError, Errors } from '../common/errors.js';
import { toPage } from '../common/pagination.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { dayOrNull, dayText, moneyText, notifyUsers, priceAt, toDay, today, usersWithPermission } from './common.js';
import { registerJob, trackJob, tenantScanFailed } from '../common/job-heartbeat.js';
import { maintenancePriceDay } from '../maintenance/scope.js';

type ListQuery = z.output<typeof contractListSchema>;
type CreateInput = z.output<typeof createContractSchema>;
type UpdateInput = z.output<typeof updateContractSchema>;

export const CONTRACT_SEQUENCE = 'CONTRACT';
export const CONTRACT_PREFIX = 'SZL';

/** identityNo: asansör kimlik (tescil) no; sözleşme PDF'inde yönetmelik gereği basılır (Ar-Ge tur 8). */
const elevatorRef = { select: { id: true, code: true, name: true, identityNo: true, archivedAt: true, building: { select: { id: true, name: true } } } } as const;

const contractSelect = {
  id: true,
  number: true,
  status: true,
  source: true,
  startDate: true,
  endDate: true,
  autoRenew: true,
  paymentNote: true,
  terms: true,
  quoteId: true,
  activatedAt: true,
  terminatedOn: true,
  terminationReason: true,
  version: true,
  createdAt: true,
  customer: { select: { id: true, name: true, code: true, status: true } },
  autoRenewedFrom: true,
  elevators: {
    select: {
      id: true,
      active: true,
      removedOn: true,
      createdAt: true,
      elevator: elevatorRef,
      prices: { select: { id: true, validFrom: true, monthlyPrice: true, currency: true, reason: true, quoteId: true, createdAt: true }, orderBy: { validFrom: 'asc' } },
    },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.ContractSelect;
type ContractRow = Prisma.ContractGetPayload<{ select: typeof contractSelect }>;

/** Sözleşme görünümü: tarihler "2026-12-30", tutarlar metin; asansör satırında güncel fiyat ve fiyat geçmişi. */
function contractView(c: ContractRow, day = today()) {
  let total = new Prisma.Decimal(0);
  const elevators = c.elevators.map((ce) => {
    const current = priceAt(ce.prices, day);
    if (current && !ce.removedOn) total = total.plus(current.monthlyPrice);
    return {
      id: ce.id,
      elevator: ce.elevator,
      active: ce.active,
      removedOn: dayOrNull(ce.removedOn),
      currentPrice: moneyText(current?.monthlyPrice),
      currency: current?.currency ?? 'TRY',
      prices: ce.prices.map((p) => ({ id: p.id, validFrom: dayText(p.validFrom), monthlyPrice: moneyText(p.monthlyPrice)!, currency: p.currency, reason: p.reason, quoteId: p.quoteId, createdAt: p.createdAt })),
    };
  });
  const endDate = dayText(c.endDate);
  return {
    id: c.id,
    number: c.number,
    status: c.status,
    source: c.source,
    customer: c.customer,
    startDate: dayText(c.startDate),
    endDate,
    autoRenew: c.autoRenew,
    paymentNote: c.paymentNote,
    terms: c.terms,
    quoteId: c.quoteId,
    activatedAt: c.activatedAt,
    terminatedOn: dayOrNull(c.terminatedOn),
    terminationReason: c.terminationReason,
    daysToEnd: c.status === 'ACTIVE' ? daysBetween(day, endDate) : null,
    // Denetim 24.12.2026 (urun-02): kendiliğinden uzadı ve bu dönem için fiyat belirlenmedi → "Zam bekliyor".
    priceReviewPending: priceReviewPending(c),
    elevatorCount: elevators.filter((e) => !e.removedOn).length,
    monthlyTotal: total.toFixed(2),
    version: c.version,
    createdAt: c.createdAt,
    elevators,
  };
}

/** Kendiliğinden uzamış aktif sözleşme, uzadığı dönemin başından beri hiçbir asansörüne fiyat satırı eklenmemiş. */
function priceReviewPending(c: Pick<ContractRow, 'status' | 'autoRenewedFrom' | 'elevators'>) {
  const from = c.autoRenewedFrom;
  if (c.status !== 'ACTIVE' || !from) return false;
  return !c.elevators.some((ce) => ce.prices.some((p) => p.validFrom >= from));
}

function listItem(c: ContractRow) {
  const { elevators: _e, terms: _t, paymentNote: _p, ...rest } = contractView(c);
  return rest;
}

export interface LiftdeskReportRow {
  elevatorId: string;
  code: string;
  name: string;
  building: string;
  customer: string;
  contractNumber?: string;
  reason?: string;
}

@Injectable()
export class ContractService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Sözleşme');
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  /** Kendiliğinden uzama, süre dolumu ve yenileme uyarısı: saatte bir taranır (tekrar çalıştırmak güvenli; testte kapalı). */
  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    registerJob('contracts', 60 * 60_000, 30_000);
    const run = () => void trackJob('contracts', () => this.dailyScan()).catch((e) => this.logger.error(e));
    setTimeout(run, 30_000).unref();
    this.timer = setInterval(run, 60 * 60_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // ---------- Okuma ----------

  list(auth: AuthContext, q: ListQuery) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const where: Prisma.ContractWhereInput = {
        ...(q.status ? { status: q.status } : {}),
        ...(q.customerId ? { customerId: q.customerId } : {}),
        ...(q.source ? { source: q.source } : {}),
        ...(q.elevatorId ? { elevators: { some: { elevatorId: q.elevatorId } } } : {}),
      };
      if (q.expiringWithin !== undefined) {
        const d = today();
        Object.assign(where, { status: 'ACTIVE', endDate: { gte: toDay(d), lte: toDay(addDays(d, q.expiringWithin)) } });
      }
      if (q.q) {
        const words = searchKey(q.q).split(' ').filter(Boolean);
        where.AND = words.map((w) => ({ OR: [{ number: { contains: w, mode: 'insensitive' } }, { customer: { search: { contains: w } } }] }));
      }
      const rows = await tx.contract.findMany({
        where,
        select: contractSelect,
        orderBy: q.expiringWithin !== undefined ? [{ endDate: 'asc' }, { id: 'asc' }] : [{ createdAt: 'desc' }, { id: 'desc' }],
        take: q.limit + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      });
      const page = toPage(rows, q.limit);
      const grouped = await tx.contract.groupBy({ by: ['status'], _count: { _all: true } });
      const counts = { DRAFT: 0, ACTIVE: 0, EXPIRED: 0, TERMINATED: 0 } as Record<string, number>;
      for (const g of grouped) counts[g.status] = g._count._all;
      return { ...page, items: page.items.map(listItem), counts };
    });
  }

  /** Sözleşmesiz (veya sözleşmesi bitmiş) aktif asansörler; son sözleşmesi varsa bilgisiyle. */
  uncovered(auth: AuthContext, q: z.output<typeof uncoveredElevatorsSchema>) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const words = q.q ? searchKey(q.q).split(' ').filter(Boolean) : [];
      const rows = await tx.elevator.findMany({
        where: {
          archivedAt: null,
          lifecycle: 'ACTIVE',
          building: { archivedAt: null, customer: { status: 'ACTIVE', archivedAt: null, ...(q.customerId ? { id: q.customerId } : {}) } },
          contractElevators: { none: { active: true } },
          AND: words.map((w) => ({ OR: [{ search: { contains: w } }, { building: { search: { contains: w } } }, { building: { customer: { search: { contains: w } } } }] })),
        },
        select: {
          id: true,
          code: true,
          name: true,
          building: { select: { id: true, name: true, customer: { select: { id: true, name: true } } } },
          contractElevators: { orderBy: { contract: { endDate: 'desc' } }, take: 1, select: { contract: { select: { id: true, number: true, status: true, endDate: true } } } },
        },
        orderBy: [{ building: { customer: { name: 'asc' } } }, { building: { name: 'asc' } }, { name: 'asc' }],
        take: q.limit,
      });
      return rows.map(({ contractElevators, ...e }) => {
        const last = contractElevators[0]?.contract;
        return { ...e, lastContract: last ? { ...last, endDate: dayText(last.endDate) } : null };
      });
    });
  }

  get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const c = await tx.contract.findUnique({ where: { id }, select: contractSelect });
      if (!c) throw Errors.notFound();
      const quotes = await tx.quote.findMany({
        where: { contractId: id, deletedAt: null },
        select: { id: true, number: true, revision: true, status: true, type: true, renewalPeriodStart: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
      });
      return { ...contractView(c), quotes: quotes.map((q) => ({ ...q, renewalPeriodStart: dayOrNull(q.renewalPeriodStart) })) };
    });
  }

  /** Denetim 24.12.2026 (urun-02): "Zam bekliyor" sözleşmeler (kendiliğinden eski fiyatla uzamış; Onaylar kutusu). */
  priceReview(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const ids = await this.priceReviewIds(tx);
      const rows = ids.length ? await tx.contract.findMany({ where: { id: { in: ids.map((r) => r.id) } }, select: contractSelect, orderBy: [{ autoRenewedFrom: 'asc' }, { id: 'asc' }] }) : [];
      return { count: rows.length, items: rows.map((c) => ({ ...listItem(c), renewedFrom: dayOrNull(c.autoRenewedFrom) })) };
    });
  }

  /** "Zam bekliyor" sözleşmelerin kimliği ve uzadıkları dönemin başı. */
  async priceReviewIds(tx: Tx): Promise<{ id: string; renewedFrom: string }[]> {
    return tx.$queryRaw<{ id: string; renewedFrom: string }[]>`
      SELECT c.id, c.auto_renewed_from::text AS "renewedFrom" FROM contract c
      WHERE c.status = 'ACTIVE' AND c.auto_renewed_from IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM contract_elevator ce JOIN contract_price p ON p.contract_elevator_id = ce.id
          WHERE ce.contract_id = c.id AND p.valid_from >= c.auto_renewed_from)
      ORDER BY c.auto_renewed_from, c.id
      LIMIT 500`;
  }

  /** "Bu dönem zam yok": işaret kalkar (sözleşme aynı fiyatla sürer); işlem geçmişine yazılır. */
  async dismissPriceReview(auth: AuthContext, id: string, note: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const c = await this.load(tx, id);
      if (!priceReviewPending(c)) throw Errors.conflict('CONTRACT_NO_PRICE_REVIEW');
      await tx.contract.update({ where: { id }, data: { autoRenewedFrom: null, version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'contract.price_review_dismiss', entityType: 'contract', entityId: id, before: { autoRenewedFrom: dayOrNull(c.autoRenewedFrom) }, after: { number: c.number, note }, ip });
      return { id, priceReviewPending: false };
    });
  }

  private async load(tx: Tx, id: string) {
    const c = await tx.contract.findUnique({ where: { id }, select: contractSelect });
    if (!c) throw Errors.notFound();
    return c;
  }

  // ---------- Yardımcılar ----------

  /** Asansörlerin başka bir aktif sözleşmesi olmamalı (tek aktif sözleşme kuralı); açık hata ile döner. */
  async assertNoOtherActive(tx: Tx, elevatorIds: string[], exceptContractId?: string) {
    if (!elevatorIds.length) return;
    const rows = await tx.contractElevator.findMany({
      where: { elevatorId: { in: elevatorIds }, active: true, ...(exceptContractId ? { contractId: { not: exceptContractId } } : {}) },
      select: { elevator: { select: { id: true, code: true, name: true } }, contract: { select: { id: true, number: true } } },
    });
    if (rows.length) throw activeConflict(rows.map((r) => ({ ...r.elevator, contractId: r.contract.id, contractNumber: r.contract.number })));
  }

  /** Asansörler carinin aktif binalarına ait olmalı. */
  private async assertCustomerElevators(tx: Tx, customerId: string, elevatorIds: string[]) {
    if (!elevatorIds.length) return new Map<string, { id: string; code: string }>();
    const rows = await tx.elevator.findMany({ where: { id: { in: elevatorIds }, archivedAt: null, building: { customerId } }, select: { id: true, code: true, lifecycle: true } });
    if (rows.length !== new Set(elevatorIds).size) throw Errors.badRequest('ELEVATOR_NOT_FOUND');
    // Montajdaki asansör sözleşmeye girmez (teslimden sonra aktif olur).
    if (rows.some((r) => r.lifecycle === 'INSTALLING')) throw Errors.conflict('ELEVATOR_INSTALLING');
    return new Map(rows.map((r) => [r.id, r]));
  }

  private async assertActiveCustomer(tx: Tx, customerId: string) {
    const c = await tx.customer.findUnique({ where: { id: customerId }, select: { status: true, archivedAt: true } });
    if (!c || c.archivedAt) throw Errors.badRequest('CUSTOMER_NOT_FOUND');
    if (c.status === 'PROSPECT') throw Errors.conflict('CUSTOMER_IS_PROSPECT');
  }

  /** Sözleşme + asansör satırları + ilk fiyatlar (teklif dönüşümü, elle oluşturma, Liftdesk). */
  async insertContract(
    tx: Tx,
    auth: { tenantId: string; userId: string | null },
    data: {
      customerId: string;
      status: 'DRAFT' | 'ACTIVE';
      source: 'QUOTE' | 'LIFTDESK' | 'MANUAL';
      startDate: string;
      endDate: string;
      autoRenew: boolean;
      paymentNote?: string;
      terms?: string;
      quoteId?: string | null;
      elevators: { elevatorId: string; monthlyPrice: string | null }[];
      priceReason: string;
    },
  ) {
    const number = await nextDocumentNumber(tx, auth.tenantId, CONTRACT_SEQUENCE, CONTRACT_PREFIX);
    const active = data.status === 'ACTIVE';
    if (active) await this.assertNoOtherActive(tx, data.elevators.map((e) => e.elevatorId));
    const contract = await tx.contract.create({
      data: {
        tenantId: auth.tenantId,
        number,
        customerId: data.customerId,
        status: data.status,
        source: data.source,
        startDate: toDay(data.startDate),
        endDate: toDay(data.endDate),
        autoRenew: data.autoRenew,
        paymentNote: data.paymentNote ?? '',
        terms: data.terms ?? '',
        quoteId: data.quoteId ?? null,
        activatedAt: active ? new Date() : null,
        createdById: auth.userId,
      },
    });
    const rows = data.elevators.map((e) => ({ id: uuidv7(), tenantId: auth.tenantId, contractId: contract.id, elevatorId: e.elevatorId, active }));
    await catchActive(tx.contractElevator.createMany({ data: rows }));
    const prices = data.elevators
      .map((e, i) => ({ e, ce: rows[i]! }))
      .filter((x) => x.e.monthlyPrice !== null)
      .map((x) => ({
        id: uuidv7(),
        tenantId: auth.tenantId,
        contractElevatorId: x.ce.id,
        validFrom: toDay(data.startDate),
        monthlyPrice: new Prisma.Decimal(x.e.monthlyPrice!),
        reason: data.priceReason,
        quoteId: data.quoteId ?? null,
        createdById: auth.userId,
      }));
    if (prices.length) await tx.contractPrice.createMany({ data: prices });
    return contract;
  }

  // ---------- Elle sözleşme ----------

  create(auth: AuthContext, input: CreateInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      await this.assertActiveCustomer(tx, input.customerId);
      await this.assertCustomerElevators(tx, input.customerId, input.elevators.map((e) => e.elevatorId));
      const settings = await this.settings.contractSettings(auth.tenantId);
      const c = await this.insertContract(tx, auth, {
        customerId: input.customerId,
        status: 'DRAFT',
        source: 'MANUAL',
        startDate: input.startDate,
        endDate: input.endDate ?? defaultContractEnd(input.startDate),
        autoRenew: input.autoRenew,
        paymentNote: input.paymentNote,
        terms: input.terms || settings.defaultTerms,
        elevators: input.elevators,
        priceReason: 'INITIAL',
      });
      const view = contractView(await this.load(tx, c.id));
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'contract.create', entityType: 'contract', entityId: c.id, after: view, ip });
      return view;
    });
  }

  /** Yalnızca taslak sözleşmenin başlık bilgileri düzenlenir (fiyat değişikliği ayrı, geçmişli). */
  update(auth: AuthContext, id: string, input: UpdateInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await this.load(tx, id);
      if (before.version !== input.version) throw Errors.versionConflict();
      if (before.status !== 'DRAFT') throw Errors.conflict('CONTRACT_NOT_DRAFT');
      const start = input.startDate ?? dayText(before.startDate);
      const end = input.endDate ?? (input.startDate ? defaultContractEnd(input.startDate) : dayText(before.endDate));
      if (end < start) throw Errors.badRequest('END_BEFORE_START');
      await tx.contract.update({
        where: { id },
        data: {
          startDate: toDay(start),
          endDate: toDay(end),
          ...(input.autoRenew !== undefined ? { autoRenew: input.autoRenew } : {}),
          ...(input.paymentNote !== undefined ? { paymentNote: input.paymentNote } : {}),
          ...(input.terms !== undefined ? { terms: input.terms } : {}),
          version: { increment: 1 },
        },
      });
      const after = contractView(await this.load(tx, id));
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'contract.update', entityType: 'contract', entityId: id, before: listItem(before), after: listItem(await this.load(tx, id)), ip });
      return after;
    });
  }

  activate(auth: AuthContext, id: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const c = await this.load(tx, id);
      if (c.status !== 'DRAFT') throw Errors.conflict('CONTRACT_NOT_DRAFT');
      await this.assertActiveCustomer(tx, c.customer.id);
      const current = c.elevators.filter((e) => !e.removedOn);
      if (!current.length) throw Errors.conflict('CONTRACT_NO_ELEVATORS');
      await this.assertNoOtherActive(tx, current.map((e) => e.elevator.id), id);
      await tx.contract.update({ where: { id }, data: { status: 'ACTIVE', activatedAt: new Date(), version: { increment: 1 } } });
      await catchActive(tx.contractElevator.updateMany({ where: { contractId: id, removedOn: null }, data: { active: true } }));
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'contract.activate', entityType: 'contract', entityId: id, after: { number: c.number }, ip });
      return contractView(await this.load(tx, id));
    });
  }

  /** Sözleşmeye asansör ekler (taslak veya aktif); daha önce çıkarılmışsa yeniden ekler. */
  addElevator(auth: AuthContext, id: string, input: z.output<typeof addContractElevatorSchema>, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const c = await this.load(tx, id);
      if (c.status !== 'DRAFT' && c.status !== 'ACTIVE') throw Errors.conflict('CONTRACT_CLOSED');
      await this.assertCustomerElevators(tx, c.customer.id, [input.elevatorId]);
      const existing = c.elevators.find((e) => e.elevator.id === input.elevatorId);
      if (existing && !existing.removedOn) throw Errors.conflict('CONTRACT_ELEVATOR_EXISTS');
      const active = c.status === 'ACTIVE';
      if (active) await this.assertNoOtherActive(tx, [input.elevatorId], id);
      const validFrom = input.validFrom ?? (active ? today() : dayText(c.startDate));
      let ceId: string;
      if (existing) {
        ceId = existing.id;
        await catchActive(tx.contractElevator.update({ where: { id: ceId }, data: { removedOn: null, active } }));
      } else {
        ceId = uuidv7();
        await catchActive(tx.contractElevator.create({ data: { id: ceId, tenantId: auth.tenantId, contractId: id, elevatorId: input.elevatorId, active } }));
      }
      await this.insertPrices(tx, auth, [{ contractElevatorId: ceId, monthlyPrice: input.monthlyPrice }], validFrom, existing ? 'CHANGE' : 'INITIAL');
      await tx.contract.update({ where: { id }, data: { version: { increment: 1 } } });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'contract.add_elevator',
        entityType: 'contract',
        entityId: id,
        after: { elevatorId: input.elevatorId, monthlyPrice: input.monthlyPrice, validFrom },
        ip,
      });
      return contractView(await this.load(tx, id));
    });
  }

  removeElevator(auth: AuthContext, id: string, ceId: string, date: string | undefined, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const c = await this.load(tx, id);
      const ce = c.elevators.find((e) => e.id === ceId);
      if (!ce) throw Errors.notFound();
      if (ce.removedOn) throw Errors.conflict('CONTRACT_ELEVATOR_REMOVED');
      const removedOn = date ?? today();
      await tx.contractElevator.update({ where: { id: ceId }, data: { removedOn: toDay(removedOn), active: false } });
      await tx.contract.update({ where: { id }, data: { version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'contract.remove_elevator', entityType: 'contract', entityId: id, after: { elevatorId: ce.elevator.id, removedOn }, ip });
      return contractView(await this.load(tx, id));
    });
  }

  private async insertPrices(tx: Tx, auth: { tenantId: string; userId: string | null }, prices: { contractElevatorId: string; monthlyPrice: string }[], validFrom: string, reason: string, quoteId: string | null = null) {
    try {
      await tx.contractPrice.createMany({
        data: prices.map((p) => ({
          id: uuidv7(),
          tenantId: auth.tenantId,
          contractElevatorId: p.contractElevatorId,
          validFrom: toDay(validFrom),
          monthlyPrice: new Prisma.Decimal(p.monthlyPrice),
          reason,
          quoteId,
          createdById: auth.userId,
        })),
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw Errors.conflict('CONTRACT_PRICE_DATE_EXISTS');
      throw e;
    }
  }

  /** Ücret değişikliği: eski fiyat korunur, "şu tarihten itibaren" yeni satır eklenir. */
  changePrices(auth: AuthContext, id: string, input: z.output<typeof contractPriceChangeSchema>, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const c = await this.load(tx, id);
      if (c.status !== 'DRAFT' && c.status !== 'ACTIVE') throw Errors.conflict('CONTRACT_CLOSED');
      const own = new Set(c.elevators.map((e) => e.id));
      if (input.prices.some((p) => !own.has(p.contractElevatorId))) throw Errors.badRequest('CONTRACT_ELEVATOR_NOT_FOUND');
      if (new Set(input.prices.map((p) => p.contractElevatorId)).size !== input.prices.length) throw Errors.badRequest('CONTRACT_ELEVATOR_NOT_FOUND');
      await this.insertPrices(tx, auth, input.prices, input.validFrom, 'CHANGE');
      await tx.contract.update({ where: { id }, data: { version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'contract.price_change', entityType: 'contract', entityId: id, after: input, ip });
      return contractView(await this.load(tx, id));
    });
  }

  /**
   * Toplu ücret güncelle (denetim 24.12.2026, backend-para-04): seçilen sözleşmelere yüzde + geçerlilik tarihi.
   * `apply=false` yalnız önizlemedir (hiçbir şey yazılmaz). Yeni ücret = geçerlilik tarihinde yürürlükteki ücret × (1 + %).
   * Tek sözleşmedeki "Ücret değişikliği" ile aynı satırı yazar (eski fiyat korunur). Uygun olmayan sözleşme atlanır
   * (nedeniyle döner); geçerlilik tarihinden sonra eski fiyattan yazılmış bakımlar liste olarak döner (yeniden fiyatlanmaz).
   */
  bulkPrice(auth: AuthContext, input: z.output<typeof contractBulkPriceSchema>, apply: boolean, ip: string) {
    return this.prisma.tx(
      auth.tenantId,
      async (tx) => {
        const ids = [...new Set(input.contractIds)];
        const rows = await tx.contract.findMany({ where: { id: { in: ids } }, select: contractSelect, orderBy: [{ number: 'asc' }] });
        const found = new Set(rows.map((r) => r.id));
        const skipped: { contractId: string; number: string | null; customer: string | null; reason: string }[] = ids.filter((id) => !found.has(id)).map((id) => ({ contractId: id, number: null, customer: null, reason: 'NOT_FOUND' }));
        const contracts: {
          contractId: string;
          number: string;
          customer: { id: string; name: string };
          monthlyBefore: string;
          monthlyAfter: string;
          elevators: { contractElevatorId: string; elevatorId: string; name: string; building: string; oldPrice: string; newPrice: string }[];
        }[] = [];
        let before = new Prisma.Decimal(0);
        let after = new Prisma.Decimal(0);
        for (const c of rows) {
          const skip = (reason: string) => skipped.push({ contractId: c.id, number: c.number, customer: c.customer.name, reason });
          if (c.status !== 'DRAFT' && c.status !== 'ACTIVE') {
            skip('CONTRACT_CLOSED');
            continue;
          }
          if (!c.autoRenew && input.validFrom > dayText(c.endDate)) {
            skip('AFTER_END');
            continue;
          }
          const live = c.elevators.filter((ce) => !ce.removedOn && ce.prices.length > 0);
          if (!live.length) {
            skip('NO_PRICE');
            continue;
          }
          if (live.some((ce) => ce.prices.some((p) => dayText(p.validFrom) === input.validFrom))) {
            skip('CONTRACT_PRICE_DATE_EXISTS');
            continue;
          }
          let cb = new Prisma.Decimal(0);
          let ca = new Prisma.Decimal(0);
          const elevators = live.map((ce) => {
            const old = priceAt(ce.prices, input.validFrom)!.monthlyPrice;
            const next = increaseByPercent(old.toFixed(2), input.increasePercent);
            cb = cb.plus(old);
            ca = ca.plus(next);
            return { contractElevatorId: ce.id, elevatorId: ce.elevator.id, name: ce.elevator.name, building: ce.elevator.building.name, oldPrice: old.toFixed(2), newPrice: new Prisma.Decimal(next).toFixed(2) };
          });
          before = before.plus(cb);
          after = after.plus(ca);
          contracts.push({ contractId: c.id, number: c.number, customer: { id: c.customer.id, name: c.customer.name }, monthlyBefore: cb.toFixed(2), monthlyAfter: ca.toFixed(2), elevators });
        }

        // Geçerlilik tarihinden sonra eski fiyattan yazılmış bakımlar (ücret günü kuralı bakım tamamlamayla aynı).
        const newPriceOf = new Map(contracts.flatMap((c) => c.elevators.map((e) => [e.elevatorId, { price: e.newPrice, number: c.number, customer: c.customer.name }] as const)));
        const done = newPriceOf.size
          ? await tx.maintenance.findMany({
              where: { elevatorId: { in: [...newPriceOf.keys()] }, status: 'COMPLETED', price: { not: null }, completedAt: { gte: new Date(toDay(input.validFrom).getTime() - 86_400_000) } },
              select: { id: true, number: true, period: true, completedAt: true, price: true, elevatorId: true, elevator: { select: { name: true, building: { select: { name: true } } } } },
              orderBy: [{ completedAt: 'asc' }],
              take: 2000,
            })
          : [];
        const oldPriceMaintenances = done
          .map((m) => {
            const completedDay = istanbulDate(m.completedAt!);
            const target = newPriceOf.get(m.elevatorId)!;
            return { m, completedDay, target, priceDay: maintenancePriceDay(dayText(m.period).slice(0, 7), completedDay) };
          })
          .filter((x) => x.priceDay >= input.validFrom && !x.m.price!.eq(x.target.price))
          .map((x) => ({
            maintenanceId: x.m.id,
            number: x.m.number,
            contractNumber: x.target.number,
            customer: x.target.customer,
            elevator: x.m.elevator.name,
            building: x.m.elevator.building.name,
            completedOn: x.completedDay,
            chargedPrice: x.m.price!.toFixed(2),
            newPrice: x.target.price,
            difference: new Prisma.Decimal(x.target.price).minus(x.m.price!).toFixed(2),
          }));

        if (apply) {
          for (const c of contracts) {
            await this.insertPrices(tx, auth, c.elevators.map((e) => ({ contractElevatorId: e.contractElevatorId, monthlyPrice: e.newPrice })), input.validFrom, 'CHANGE');
            await tx.contract.update({ where: { id: c.contractId }, data: { version: { increment: 1 } } });
            await this.audit.log(tx, {
              tenantId: auth.tenantId,
              userId: auth.userId,
              action: 'contract.price_change',
              entityType: 'contract',
              entityId: c.contractId,
              before: { monthlyTotal: c.monthlyBefore },
              after: { bulk: true, validFrom: input.validFrom, increasePercent: input.increasePercent, monthlyTotal: c.monthlyAfter, prices: c.elevators.map((e) => ({ contractElevatorId: e.contractElevatorId, monthlyPrice: e.newPrice })) },
              ip,
            });
          }
        }
        return { applied: apply, validFrom: input.validFrom, increasePercent: input.increasePercent, contracts, skipped, totals: { before: before.toFixed(2), after: after.toFixed(2) }, oldPriceMaintenances };
      },
      { timeoutMs: 60_000 },
    );
  }

  /** Fesih (tarih = kapsamın son günü). Asansörler arşivlenmez; arşive alma önerisi için kimlikleri döner. */
  terminate(auth: AuthContext, id: string, input: z.output<typeof terminateContractSchema>, ip: string) {
    return this.prisma.tx(auth.tenantId, (tx) => this.terminateInTx(tx, auth, id, input, ip));
  }

  async terminateInTx(tx: Tx, auth: AuthContext, id: string, input: z.output<typeof terminateContractSchema>, ip: string) {
    {
      const c = await this.load(tx, id);
      if (c.status !== 'ACTIVE' && c.status !== 'EXPIRED') throw Errors.conflict('CONTRACT_NOT_ACTIVE');
      if (input.date < dayText(c.startDate)) throw Errors.badRequest('END_BEFORE_START');
      await tx.contract.update({ where: { id }, data: { status: 'TERMINATED', terminatedOn: toDay(input.date), terminationReason: input.reason, version: { increment: 1 } } });
      await tx.contractElevator.updateMany({ where: { contractId: id }, data: { active: false } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'contract.terminate', entityType: 'contract', entityId: id, before: { status: c.status }, after: { status: 'TERMINATED', ...input }, ip });
      const view = contractView(await this.load(tx, id));
      const suggestArchiveElevatorIds = c.elevators.filter((e) => !e.removedOn && !e.elevator.archivedAt).map((e) => e.elevator.id);
      return { ...view, suggestArchiveElevatorIds };
    }
  }

  // ---------- Teklif dönüşümleri (QuoteService çağırır; aynı işlem içinde) ----------

  /** Onaylı bakım teklifinden aktif sözleşme. */
  async createFromQuote(tx: Tx, auth: AuthContext, q: { id: string; customerId: string }, elevators: { elevatorId: string; monthlyPrice: string }[], startDate: string) {
    await this.assertActiveCustomer(tx, q.customerId);
    const settings = await this.settings.contractSettings(auth.tenantId);
    const contract = await this.insertContract(tx, auth, {
      customerId: q.customerId,
      status: 'ACTIVE',
      source: 'QUOTE',
      startDate,
      endDate: defaultContractEnd(startDate),
      autoRenew: true,
      terms: settings.defaultTerms,
      quoteId: q.id,
      elevators,
      priceReason: 'INITIAL',
    });
    return contract;
  }

  /**
   * Onaylı yenileme teklifi: yeni fiyatlar yeni dönem başından geçerli fiyat satırı olarak eklenir,
   * bitiş yeni dönemin sonuna uzar; süresi dolmuş sözleşme yeniden aktifleşir. Yeni sözleşme açılmaz.
   */
  async applyRenewal(tx: Tx, auth: AuthContext, contractId: string, quoteId: string, periodStart: string, elevators: { elevatorId: string; monthlyPrice: string }[]) {
    const c = await this.load(tx, contractId);
    if (c.status === 'TERMINATED' || c.status === 'DRAFT') throw Errors.conflict('CONTRACT_NOT_RENEWABLE');
    const byElevator = new Map(c.elevators.map((e) => [e.elevator.id, e]));
    await this.assertNoOtherActive(tx, elevators.map((e) => e.elevatorId), contractId);
    const prices: { contractElevatorId: string; monthlyPrice: string }[] = [];
    for (const e of elevators) {
      const ce = byElevator.get(e.elevatorId);
      if (!ce) {
        const id = uuidv7();
        await tx.contractElevator.create({ data: { id, tenantId: auth.tenantId, contractId, elevatorId: e.elevatorId, active: false } });
        prices.push({ contractElevatorId: id, monthlyPrice: e.monthlyPrice });
        continue;
      }
      if (ce.removedOn) await tx.contractElevator.update({ where: { id: ce.id }, data: { removedOn: null } });
      prices.push({ contractElevatorId: ce.id, monthlyPrice: e.monthlyPrice });
    }
    await this.insertPrices(tx, auth, prices, periodStart, 'RENEWAL', quoteId);
    const newEnd = defaultContractEnd(periodStart);
    const end = newEnd > dayText(c.endDate) ? newEnd : dayText(c.endDate);
    await tx.contract.update({ where: { id: contractId }, data: { status: 'ACTIVE', endDate: toDay(end), autoRenewedFrom: null, version: { increment: 1 } } });
    await catchActive(tx.contractElevator.updateMany({ where: { contractId, removedOn: null }, data: { active: true } }));
    await this.audit.log(tx, {
      tenantId: auth.tenantId,
      userId: auth.userId,
      action: 'contract.renew',
      entityType: 'contract',
      entityId: contractId,
      before: { status: c.status, endDate: dayText(c.endDate) },
      after: { status: 'ACTIVE', endDate: end, periodStart, quoteId, prices: elevators },
    });
    return { endDate: end };
  }

  /**
   * Yenileme teklifi için: sözleşmenin dönem sonundaki fiyatları ve yeni fiyatın geçerli olacağı dönem başı
   * (kural: `renewalPeriodStart`; docs/01 "Yenileme").
   */
  async renewalBasis(tx: Tx, contractId: string, day = today()) {
    const c = await tx.contract.findUnique({ where: { id: contractId }, select: { ...contractSelect, autoRenewedFrom: true } });
    if (!c) return null;
    const end = dayText(c.endDate);
    const live = c.elevators.filter((e) => !e.removedOn && !e.elevator.archivedAt);
    return {
      contract: c,
      periodStart: renewalPeriodStart({
        status: c.status,
        endDate: end,
        autoRenewedFrom: dayOrNull(c.autoRenewedFrom),
        priceDates: live.flatMap((e) => e.prices.map((p) => dayText(p.validFrom))),
        day,
      }),
      elevators: live
        .map((e) => ({ elevator: e.elevator, price: priceAt(e.prices, end) }))
        .filter((e): e is { elevator: typeof e.elevator; price: NonNullable<typeof e.price> } => e.price !== null),
    };
  }

  // ---------- Liftdesk'ten sözleşme üretimi ----------

  /**
   * Aktarımda saklanan tarih ve ücretlerden açılacak sözleşmelerin planı (kayıt yapmaz). Aynı carinin aynı
   * başlangıç/bitiş tarihli asansörleri tek sözleşmede toplanır. Liftdesk sözleşmesi olan (veya başka aktif
   * sözleşmesi olan) asansör atlanır; bu yüzden tekrar çalıştırmak mükerrer açmaz.
   */
  private async liftdeskPlan(tx: Tx) {
    const elevators = await tx.elevator.findMany({
      where: { archivedAt: null, lifecycle: 'ACTIVE', building: { archivedAt: null, customer: { archivedAt: null, status: 'ACTIVE' } } },
      select: {
        id: true,
        code: true,
        name: true,
        importData: true,
        building: { select: { name: true, customer: { select: { id: true, name: true } } } },
        contractElevators: { select: { active: true, contract: { select: { source: true, number: true } } } },
      },
      orderBy: [{ building: { customer: { name: 'asc' } } }, { code: 'asc' }],
    });
    const skipped = { alreadyGenerated: 0, hasActiveContract: [] as LiftdeskReportRow[], missingData: [] as LiftdeskReportRow[] };
    const row = (e: (typeof elevators)[number], extra: Partial<LiftdeskReportRow> = {}): LiftdeskReportRow => ({
      elevatorId: e.id,
      code: e.code,
      name: e.name,
      building: e.building.name,
      customer: e.building.customer.name,
      ...extra,
    });
    const groups = new Map<string, { customerId: string; customer: string; start: string; end: string; items: { e: (typeof elevators)[number]; price: string | null }[] }>();
    for (const e of elevators) {
      if (e.contractElevators.some((ce) => ce.contract.source === 'LIFTDESK')) {
        skipped.alreadyGenerated++;
        continue;
      }
      const d = (e.importData ?? {}) as Record<string, unknown>;
      if (d.source !== 'liftdesk' && d.contractStart === undefined && d.maintenancePrice === undefined) continue;
      const active = e.contractElevators.find((ce) => ce.active);
      if (active) {
        skipped.hasActiveContract.push(row(e, { contractNumber: active.contract.number }));
        continue;
      }
      const start = isoDay(d.contractStart);
      if (!start) {
        skipped.missingData.push(row(e, { reason: 'MISSING_START' }));
        continue;
      }
      const end = isoDay(d.contractEnd) ?? defaultContractEnd(start);
      if (end < start) {
        skipped.missingData.push(row(e, { reason: 'END_BEFORE_START' }));
        continue;
      }
      const price = typeof d.maintenancePrice === 'string' && /^\d{1,13}(\.\d{1,2})?$/.test(d.maintenancePrice) ? new Prisma.Decimal(d.maintenancePrice).toFixed(2) : null;
      const key = `${e.building.customer.id}|${start}|${end}`;
      const g = groups.get(key) ?? { customerId: e.building.customer.id, customer: e.building.customer.name, start, end, items: [] };
      g.items.push({ e, price });
      groups.set(key, g);
    }
    const list = [...groups.values()];
    // Ön izleme ile onay arasında veri değiştiyse (yeni aktarım, elle sözleşme) onay reddedilir: plan imzası.
    const token = createHash('sha256')
      .update(JSON.stringify(list.map((g) => [g.customerId, g.start, g.end, g.items.map((i) => [i.e.id, i.price])])))
      .digest('hex')
      .slice(0, 32);
    return { groups: list, skipped, row, token };
  }

  /** Ön izleme (Hata avı H3, 19.12.2026): kaç sözleşme, hangi cariler, aylık tutarlar; kayıt yapmaz. */
  previewLiftdesk(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const p = await this.liftdeskPlan(tx);
      const contracts = p.groups.map((g) => {
        const priced = g.items.filter((i) => i.price !== null);
        return {
          customerId: g.customerId,
          customer: g.customer,
          startDate: g.start,
          endDate: g.end,
          elevatorCount: g.items.length,
          monthlyTotal: priced.reduce((s, i) => s.plus(i.price!), new Prisma.Decimal(0)).toFixed(2),
          missingPriceCount: g.items.length - priced.length,
          elevators: g.items.map((i) => ({ ...p.row(i.e), monthlyPrice: i.price })),
        };
      });
      return {
        token: p.token,
        contractCount: contracts.length,
        elevatorCount: contracts.reduce((n, c) => n + c.elevatorCount, 0),
        customerCount: new Set(contracts.map((c) => c.customerId)).size,
        monthlyTotal: contracts.reduce((s, c) => s.plus(c.monthlyTotal), new Prisma.Decimal(0)).toFixed(2),
        missingPriceCount: contracts.reduce((n, c) => n + c.missingPriceCount, 0),
        contracts,
        alreadyGenerated: p.skipped.alreadyGenerated,
        hasActiveContract: p.skipped.hasActiveContract,
        missingData: p.skipped.missingData,
      };
    });
  }

  /**
   * Ön izlemesi onaylanan planı uygular. Plan imzası (token) ön izlemedekiyle aynı değilse kayıt açılmaz
   * (LIFTDESK_PLAN_CHANGED): kullanıcı yeni ön izlemeyi görüp yeniden onaylar.
   */
  generateFromLiftdesk(auth: AuthContext, token: string, ip: string) {
    return this.prisma.tx(
      auth.tenantId,
      async (tx) => {
        const p = await this.liftdeskPlan(tx);
        if (p.token !== token) throw Errors.conflict('LIFTDESK_PLAN_CHANGED');
        const report = {
          created: 0,
          elevatorCount: 0,
          contracts: [] as { id: string; number: string; customer: string; startDate: string; endDate: string; elevatorCount: number }[],
          alreadyGenerated: p.skipped.alreadyGenerated,
          hasActiveContract: p.skipped.hasActiveContract,
          missingData: p.skipped.missingData,
          missingPrice: [] as LiftdeskReportRow[],
        };
        for (const g of p.groups) {
          const c = await this.insertContract(tx, auth, {
            customerId: g.customerId,
            status: 'ACTIVE',
            source: 'LIFTDESK',
            startDate: g.start,
            endDate: g.end,
            autoRenew: true,
            elevators: g.items.map((i) => ({ elevatorId: i.e.id, monthlyPrice: i.price })),
            priceReason: 'LIFTDESK',
          });
          report.created++;
          report.elevatorCount += g.items.length;
          report.contracts.push({ id: c.id, number: c.number, customer: g.customer, startDate: g.start, endDate: g.end, elevatorCount: g.items.length });
          for (const i of g.items) if (i.price === null) report.missingPrice.push(p.row(i.e, { contractNumber: c.number }));
        }
        await this.audit.log(tx, {
          tenantId: auth.tenantId,
          userId: auth.userId,
          action: 'contract.generate_liftdesk',
          entityType: 'contract',
          after: {
            created: report.created,
            elevatorCount: report.elevatorCount,
            alreadyGenerated: report.alreadyGenerated,
            hasActiveContract: report.hasActiveContract.length,
            missingData: report.missingData.length,
            missingPrice: report.missingPrice.length,
            contracts: report.contracts.map((c) => c.number),
          },
          ip,
        });
        return report;
      },
      { timeoutMs: 120_000 },
    );
  }

  // ---------- Günlük tarama ----------

  /**
   * Aktif sözleşmeler: bitiş geçtiyse kendiliğinden uzayan 1 yıl (aynı fiyatla) uzar, uzamayan "süresi doldu" olur;
   * bitişe ayardaki gün kadar kala ofise bir kez uyarı gider. Dönen değer: işlem sayıları.
   */
  async dailyScan(now = new Date()) {
    const result = { renewed: 0, expired: 0, warned: 0 };
    const tenants = await this.prisma.client.tenant.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
    for (const t of tenants) try {
      await this.scanTenant(t.id, now, result);
    } catch (e) {
      tenantScanFailed('contracts', t.id, e);
    }
    return result;
  }

  /** Tek firmanın günlük sözleşme taraması ("Sorunları tara" düzeltmesi de bunu çağırır; tekrar çalıştırmak güvenli). */
  async scanTenant(tenantId: string, now = new Date(), result = { renewed: 0, expired: 0, warned: 0 }) {
    const day = istanbulDate(now);
    const cfg = await this.settings.contractSettings(tenantId);
    await this.prisma.tx(tenantId, async (tx) => {
      const ended = await tx.contract.findMany({ where: { status: 'ACTIVE', endDate: { lt: toDay(day) } }, select: { id: true, number: true, autoRenew: true, endDate: true } });
      for (const c of ended) {
        if (c.autoRenew) {
          let end = dayText(c.endDate);
          let periodStart = addDays(end, 1);
          while (end < day) {
            periodStart = addDays(end, 1);
            end = defaultContractEnd(periodStart);
          }
          // Dönem başı saklanır: uzamadan sonra açılan yenileme (zam) teklifi bu döneme tarihlenir (bir yıl sonraya değil).
          await tx.contract.update({ where: { id: c.id }, data: { endDate: toDay(end), autoRenewedFrom: toDay(periodStart), version: { increment: 1 } } });
          await this.audit.log(tx, { tenantId: tenantId, action: 'contract.auto_renew', entityType: 'contract', entityId: c.id, before: { endDate: dayText(c.endDate) }, after: { endDate: end } });
          // Denetim 24.12.2026 (urun-02): sessizce uzamasın; sözleşme yetkililerine "eski fiyatla uzadı, zam bekliyor" bildirimi.
          await notifyUsers(tx, tenantId, await usersWithPermission(tx, 'contract.manage'), 'contract.auto_renewed', { contractId: c.id, number: c.number, endDate: end });
          result.renewed++;
        } else {
          await tx.contract.update({ where: { id: c.id }, data: { status: 'EXPIRED', version: { increment: 1 } } });
          await tx.contractElevator.updateMany({ where: { contractId: c.id }, data: { active: false } });
          await this.audit.log(tx, { tenantId: tenantId, action: 'contract.expire', entityType: 'contract', entityId: c.id, after: { number: c.number, endDate: dayText(c.endDate) } });
          result.expired++;
        }
      }
      const soon = await tx.contract.findMany({
        where: { status: 'ACTIVE', endDate: { gte: toDay(day), lte: toDay(addDays(day, cfg.renewalWarningDays)) } },
        select: { id: true, number: true, endDate: true, renewalWarnedFor: true, autoRenew: true, customer: { select: { name: true } } },
      });
      const due = soon.filter((c) => !c.renewalWarnedFor || c.renewalWarnedFor.getTime() !== c.endDate.getTime());
      if (!due.length) return;
      const recipients = await usersWithPermission(tx, 'contract.manage');
      for (const c of due) {
        await tx.contract.update({ where: { id: c.id }, data: { renewalWarnedFor: c.endDate } });
        await notifyUsers(tx, tenantId, recipients, 'contract.expiring', { contractId: c.id, number: c.number, customer: c.customer.name, endDate: dayText(c.endDate), autoRenew: c.autoRenew });
        result.warned++;
      }
    });
    return result;
  }
}

/**
 * Yenileme (zam) teklifinde yeni fiyatın geçerli olacağı gün (docs/01 "Yenileme"; denetim backend-para-03).
 * Olağan durum: bitişin ertesi günü. Sözleşme kendiliğinden uzadıysa ve içinde bulunulan dönem için henüz ücret
 * belirlenmediyse (o dönemde fiyat satırı yok), dönemin ilk yarısında açılan teklif bu dönemin başına tarihlenir;
 * yoksa 2 Ocak'ta açılan zam teklifi bir yıl sonraya (ertesi yılın 1 Ocak'ına) kayardı.
 */
export function renewalPeriodStart(c: { status: string; endDate: string; autoRenewedFrom: string | null; priceDates: string[]; day: string }): string {
  const next = addDays(c.endDate, 1);
  const from = c.autoRenewedFrom;
  if (c.status !== 'ACTIVE' || !from) return next;
  // Saklanan dönem başı bugünkü bitişle tutmuyorsa (bitiş elle değiştirilmiş) ya da gün dönemin dışındaysa güvenilmez.
  if (defaultContractEnd(from) !== c.endDate || c.day < from || c.day > c.endDate) return next;
  if (c.priceDates.some((d) => d >= from)) return next;
  return daysBetween(from, c.day) < daysBetween(c.day, next) ? from : next;
}

function isoDay(v: unknown): string | null {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null;
}

function activeConflict(elevators: { id: string; code: string; name: string; contractId?: string; contractNumber?: string }[]) {
  return new AppError(HttpStatus.CONFLICT, 'CONTRACT_ELEVATOR_HAS_ACTIVE', { meta: { elevators } });
}

/** Eşzamanlı iki işlemde kısmi tekil indeks devreye girer; aynı hata koduna çevrilir. */
async function catchActive<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw activeConflict([]);
    throw e;
  }
}
