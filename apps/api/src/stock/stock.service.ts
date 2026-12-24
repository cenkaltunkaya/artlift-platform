import { alreadyDeleted, deleteStamp, deletedInfo, notDeletable, notDeleted, RESTORE_STAMP } from '../common/deletion.js';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';
import {
  createMovementSchema,
  movementListSchema,
  partPickerSchema,
  reverseMovementSchema,
  searchWords,
  stockCountSchema,
  type FieldPart,
  type StockRefType,
} from '@artlift/shared';
import { notifyUsers } from '../messaging/outbox.js';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { AppError, Errors } from '../common/errors.js';
import { toPage } from '../common/pagination.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../settings/settings.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { balanceOf, dec, lockBalances, postMovement, qty, type Dec, type LedgerLine, type NegativeBalance } from './ledger.js';
import { stockManagerIds } from './alerts.js';
import { renderMovementPdf } from './movement.pdf.js';
import { tr } from '../messaging/texts.js';
import { canViewCost, movementSelect, movementView, type MovementRow, type RefInfo } from './views.js';
import { defaultDepot, depotItems, vehicleDepotOf } from './depots.service.js';

type MovementInput = z.output<typeof createMovementSchema>;
type CountInput = z.output<typeof stockCountSchema>;
type ListQuery = z.output<typeof movementListSchema>;
type PickerQuery = z.output<typeof partPickerSchema>;

/** Türkiye saatiyle günün başlangıcı (Türkiye 2016'dan beri sabit UTC+3). */
const dayStart = (d: string) => new Date(`${d}T00:00:00+03:00`);

const hasAny = (auth: AuthContext, perms: string[]) => perms.some((p) => auth.permissions.has(p));

/** Siparişi aşan giriş satırı: ordered = null → malzeme siparişte yok. */
type OverReceiptItem = { materialId: string; code: string; name: string; quantity: number; ordered: number | null; received: number; over: number };

@Injectable()
export class StockService {
  private readonly log = new Logger('Stock');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  // ---------- Hareketler ----------

  async list(auth: AuthContext, q: ListQuery) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const lineFilter: Prisma.StockMovementLineWhereInput = {};
      if (q.depotId) lineFilter.depotId = q.depotId;
      if (q.materialId) lineFilter.materialId = q.materialId;
      const createdAt: Prisma.DateTimeFilter = {};
      if (q.from) createdAt.gte = dayStart(q.from);
      if (q.to) createdAt.lt = new Date(dayStart(q.to).getTime() + 86_400_000);
      const rows = await tx.stockMovement.findMany({
        where: {
          deletedAt: null,
          ...(q.type ? { type: q.type } : {}),
          ...(q.depotId || q.materialId ? { lines: { some: lineFilter } } : {}),
          ...(q.from || q.to ? { createdAt } : {}),
        },
        select: movementSelect,
        orderBy: { id: 'desc' },
        take: q.limit + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      });
      const page = toPage(rows, q.limit);
      const refs = await this.refNumbers(tx, page.items);
      const withCost = canViewCost(auth);
      return { ...page, items: page.items.map((m) => movementView(m, withCost, m.refId ? (refs.get(m.refId) ?? null) : null)) };
    });
  }

  async get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const m = await tx.stockMovement.findUnique({ where: { id }, select: movementSelect });
      if (!m) throw Errors.notFound();
      const refs = await this.refNumbers(tx, [m]);
      return { ...movementView(m, canViewCost(auth), m.refId ? (refs.get(m.refId) ?? null) : null), ...(await deletedInfo(tx, m)) };
    });
  }

  /** Hareket fişi PDF (sevk / çıkış / giriş fişi). Fiyat içermez; teslim eden/alan için imza alanı. */
  async pdf(auth: AuthContext, id: string) {
    const m = await this.get(auth, id);
    const s = await this.settings.get(auth.tenantId);
    const logo = s.logoFileId ? await this.settings.logoBuffer(auth.tenantId) : null;
    const locale = s.defaultLocale;
    const nf = new Intl.NumberFormat(locale === 'tr' ? 'tr-TR' : 'en-GB', { maximumFractionDigits: 3 });
    const person = (u: { firstName: string; lastName: string } | null | undefined) => (u ? `${u.firstName} ${u.lastName}`.trim() : null);
    const depot = (d: typeof m.sourceDepot) => (d ? { name: d.name, person: person(d.user) } : null);
    // Transferde her malzeme için çıkış (−) ve giriş (+) satırı var: fişte malzeme başına bir satır, miktar mutlak.
    const seen = new Map<string, { code: string; name: string; quantity: number; unit: string }>();
    for (const l of m.lines) {
      if (m.type === 'TRANSFER' && l.quantity > 0) continue;
      const cur = seen.get(l.material.id);
      seen.set(l.material.id, { code: l.material.code, name: l.material.name, unit: l.material.unit, quantity: (cur?.quantity ?? 0) + Math.abs(l.quantity) });
    }
    const buffer = await renderMovementPdf({
      locale,
      company: { name: s.companyName, phone: s.phone, email: s.email, address: s.address, taxOffice: s.taxOffice, taxNumber: s.taxNumber, logo, color: s.primaryColor },
      number: m.number,
      type: m.type,
      createdAt: m.createdAt,
      createdBy: person(m.createdBy) ?? '',
      source: depot(m.sourceDepot),
      target: depot(m.targetDepot),
      reason: m.reason,
      supplier: m.supplier,
      documentNo: m.documentNo,
      ref: m.ref?.number ?? null,
      reversed: Boolean(m.reversedById),
      lines: [...seen.values()].map((l) => ({ code: l.code, name: l.name, quantity: nf.format(l.quantity), unit: tr(locale, `stock.unit.${l.unit}`) ?? l.unit })),
    });
    return { buffer, filename: `${m.number}.pdf` };
  }

  /** Hareketlerin bağlı olduğu bakım/arıza (BK-…, AR-…), teklif (TKL-…, yedek parça satışı) ve iş emri (RVZ-…, MNT-…; kayıt kimliğinden) numaraları. */
  private async refNumbers(tx: Tx, rows: MovementRow[]) {
    const ids = (t: string) => rows.filter((r) => r.refType === t && r.refId).map((r) => r.refId!);
    const woIds = rows.filter((r) => r.refType?.startsWith('WORK_ORDER_') && r.refId).map((r) => r.refId!);
    const [m, f, w] = await Promise.all([
      ids('MAINTENANCE').length ? tx.maintenance.findMany({ where: { id: { in: ids('MAINTENANCE') } }, select: { id: true, number: true } }) : [],
      ids('FAULT').length ? tx.fault.findMany({ where: { id: { in: ids('FAULT') } }, select: { id: true, number: true } }) : [],
      woIds.length ? tx.workOrderEntry.findMany({ where: { id: { in: woIds } }, select: { id: true, workOrder: { select: { id: true, number: true } } } }) : [],
    ]);
    const qs = ids('QUOTE').length ? await tx.quote.findMany({ where: { id: { in: ids('QUOTE') } }, select: { id: true, number: true, revision: true } }) : [];
    return new Map<string, RefInfo>([
      ...[...m, ...f].map((r) => [r.id, { number: r.number }] as const),
      ...qs.map((q) => [q.id, { number: q.revision ? `${q.number} / Rev.${q.revision}` : q.number }] as const),
      ...w.map((e) => [e.id, { number: e.workOrder.number, workOrderId: e.workOrder.id }] as const),
    ]);
  }

  /** Giriş, çıkış, transfer. Eksi stok ayarı kapalıyken çıkış/transfer bakiyeyi eksiye düşüremez. */
  async create(auth: AuthContext, input: MovementInput, ip: string) {
    const { allowNegative } = await this.settings.stockSettings(auth.tenantId);
    const withCost = canViewCost(auth);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const sourceId = input.type === 'IN' ? null : input.sourceDepotId;
      const targetId = input.type === 'OUT' ? null : input.targetDepotId;
      await this.activeDepots(tx, [sourceId, targetId].filter((x): x is string => Boolean(x)));
      // Arşivdeki malzeme girişe/transfere giremez; çıkışla (iade, fire) eldeki kalan düşülebilir.
      const materials = await this.materials(tx, input.lines.map((l) => l.materialId), input.type !== 'OUT');
      // Satın alma siparişinin teslim alınması: sipariş açık olmalı (kapatılmış siparişe giriş bağlanmaz).
      const purchaseOrderId = input.type === 'IN' ? (input.purchaseOrderId ?? null) : null;
      let poNumber: string | null = null;
      let overReceipt: OverReceiptItem[] = [];
      if (purchaseOrderId) {
        await tx.$queryRaw`SELECT id FROM purchase_order WHERE id = ${purchaseOrderId}::uuid FOR UPDATE`;
        const po = await tx.purchaseOrder.findUnique({ where: { id: purchaseOrderId }, select: { number: true, closedAt: true } });
        if (!po) throw Errors.notFound();
        if (po.closedAt) throw Errors.conflict('PURCHASE_ORDER_CLOSED');
        poNumber = po.number;
        // Siparişten fazla gelen miktar ve siparişte olmayan malzeme açık onay ister (denetim 24.12.2026, backend-para-18):
        // bir sıfır fazla yazmak stoğu şişirmesin, sipariş dışı malzeme sessizce siparişe bağlanmasın.
        overReceipt = await this.overReceipt(tx, purchaseOrderId, input.lines, materials);
        if (overReceipt.length && !(input.type === 'IN' && input.confirmOverReceipt))
          throw new AppError(HttpStatus.CONFLICT, 'PURCHASE_ORDER_OVER_RECEIPT', { meta: { purchaseOrder: po.number, items: overReceipt } });
      }

      const lines: LedgerLine[] = [];
      for (const l of input.lines) {
        const q = dec(l.quantity);
        if (sourceId) lines.push({ materialId: l.materialId, depotId: sourceId, quantity: q.negated() });
        if (targetId) {
          const unitCost = input.type === 'IN' && withCost && 'unitCost' in l && l.unitCost != null ? dec(l.unitCost) : null;
          lines.push({ materialId: l.materialId, depotId: targetId, quantity: q, unitCost });
        }
      }
      const { movement } = await postMovement(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        type: input.type,
        sourceDepotId: sourceId,
        targetDepotId: targetId,
        reason: input.reason,
        supplier: input.type === 'IN' ? input.supplier : null,
        documentNo: input.type === 'IN' ? input.documentNo : null,
        purchaseOrderId,
        lines,
        enforceNonNegative: !allowNegative,
        materialNames: materials,
      });
      // Girişteki birim maliyet, alış fiyatı boş olan malzeme kartına yazılır (stok değeri "—" kalmasın).
      // Dolu alış fiyatı değiştirilmez (karar: yalnızca boşsa doldurulur).
      // 24.12.2026 (ekran-masaustu-para-08): kullanıcı açıkça işaretlediyse dolu fiyat da güncellenir (maliyet izni şart).
      if (input.type === 'IN') await this.fillEmptyPurchasePrices(tx, auth, lines, ip, withCost && input.updatePurchasePrices);
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: `stock.${input.type.toLowerCase()}`,
        entityType: 'stock_movement',
        entityId: movement.id,
        after: { number: movement.number, type: input.type, sourceDepotId: sourceId, targetDepotId: targetId, ...(poNumber ? { purchaseOrderId, purchaseOrder: poNumber } : {}), ...(overReceipt.length ? { overReceiptConfirmed: overReceipt } : {}), lines: input.lines.map((l) => ({ materialId: l.materialId, quantity: l.quantity })) },
        ip,
      });
      return this.view(tx, auth, movement.id);
    });
  }

  /**
   * Siparişe bağlı girişte siparişi aşan satırlar: siparişte olmayan malzeme (ordered = null) ya da
   * daha önce gelenle birlikte sipariş miktarını geçen malzeme. İptal edilmiş girişler sayılmaz.
   */
  private async overReceipt(tx: Tx, purchaseOrderId: string, lines: { materialId: string; quantity: number | string }[], materials: Map<string, { code: string; name: string }>) {
    const ordered = new Map((await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId }, select: { materialId: true, quantity: true } })).map((l) => [l.materialId, l.quantity]));
    const got = await tx.$queryRaw<{ material_id: string; received: string }[]>`
      SELECT ml.material_id, sum(ml.quantity)::text AS received
      FROM stock_movement m JOIN stock_movement_line ml ON ml.movement_id = m.id
      WHERE m.purchase_order_id = ${purchaseOrderId}::uuid AND m.reversed_by_id IS NULL AND m.type = 'IN'
      GROUP BY ml.material_id`;
    const received = new Map(got.map((r) => [r.material_id, dec(r.received)]));
    const incoming = new Map<string, Dec>();
    for (const l of lines) incoming.set(l.materialId, (incoming.get(l.materialId) ?? dec(0)).plus(dec(l.quantity)));
    const out: OverReceiptItem[] = [];
    for (const [materialId, q] of incoming) {
      const o = ordered.get(materialId);
      const r = received.get(materialId) ?? dec(0);
      const m = materials.get(materialId);
      const base = { materialId, code: m?.code ?? '', name: m?.name ?? '', quantity: qty(q)! };
      if (!o) out.push({ ...base, ordered: null, received: 0, over: qty(q)! });
      else if (r.plus(q).greaterThan(o)) out.push({ ...base, ordered: qty(o)!, received: qty(r)!, over: qty(r.plus(q).minus(o))! });
    }
    return out;
  }

  private async fillEmptyPurchasePrices(tx: Tx, auth: AuthContext, lines: LedgerLine[], ip: string, overwrite = false) {
    const costs = new Map<string, Dec>();
    for (const l of lines) if (l.unitCost && l.unitCost.greaterThan(0) && !costs.has(l.materialId)) costs.set(l.materialId, l.unitCost);
    if (!costs.size) return;
    const empty = await tx.material.findMany({ where: { id: { in: [...costs.keys()] }, purchasePrice: null }, select: { id: true } });
    for (const m of empty) {
      const price = costs.get(m.id)!;
      const { count } = await tx.material.updateMany({ where: { id: m.id, purchasePrice: null }, data: { purchasePrice: price, version: { increment: 1 } } });
      if (count)
        await this.audit.log(tx, {
          tenantId: auth.tenantId,
          userId: auth.userId,
          action: 'material.purchase_price_from_stock_in',
          entityType: 'material',
          entityId: m.id,
          before: { purchasePrice: null },
          after: { purchasePrice: price.toFixed(2) },
          ip,
        });
    }
    if (!overwrite) return;
    const filled = await tx.material.findMany({ where: { id: { in: [...costs.keys()] }, purchasePrice: { not: null } }, select: { id: true, purchasePrice: true } });
    for (const m of filled) {
      const price = costs.get(m.id)!;
      if (m.purchasePrice!.equals(price)) continue;
      await tx.material.update({ where: { id: m.id }, data: { purchasePrice: price, version: { increment: 1 } } });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'material.purchase_price_from_stock_in',
        entityType: 'material',
        entityId: m.id,
        before: { purchasePrice: m.purchasePrice!.toFixed(2) },
        after: { purchasePrice: price.toFixed(2) },
        ip,
      });
    }
  }

  /** Hatalı hareket silinmez: ters hareket (REVERSAL) yazılır. Bir hareket yalnızca bir kez iptal edilir. */
  async reverse(auth: AuthContext, id: string, input: z.output<typeof reverseMovementSchema>, ip: string) {
    const { allowNegative } = await this.settings.stockSettings(auth.tenantId);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      // Aynı anda iki iptal isteği: satır kilidiyle sıraya girer, ikincisi "zaten iptal" görür.
      await tx.$queryRaw`SELECT id FROM stock_movement WHERE id = ${id}::uuid FOR UPDATE`;
      const orig = await tx.stockMovement.findUnique({ where: { id }, include: { lines: true } });
      if (!orig) throw Errors.notFound();
      if (orig.type === 'REVERSAL') throw Errors.conflict('MOVEMENT_NOT_REVERSIBLE');
      if (orig.reversedById) throw Errors.conflict('MOVEMENT_ALREADY_REVERSED');
      const movement = await this.reverseIn(tx, auth, orig, input.reason, allowNegative, ip);
      return this.view(tx, auth, movement.id);
    });
  }

  private async reverseIn(tx: Tx, auth: AuthContext, orig: Prisma.StockMovementGetPayload<{ include: { lines: true } }>, reason: string, allowNegative: boolean, ip: string) {
    const input = { reason };
    {
      await this.activeDepots(tx, [...new Set(orig.lines.map((l) => l.depotId))]);
      const materials = await this.materials(tx, [...new Set(orig.lines.map((l) => l.materialId))], false);
      const { movement } = await postMovement(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        type: 'REVERSAL',
        sourceDepotId: orig.targetDepotId,
        targetDepotId: orig.sourceDepotId,
        reason: input.reason,
        reversalOfId: orig.id,
        lines: orig.lines.map((l) => ({ materialId: l.materialId, depotId: l.depotId, quantity: l.quantity.negated(), unitCost: l.unitCost })),
        enforceNonNegative: !allowNegative,
        materialNames: materials,
      });
      await tx.stockMovement.update({ where: { id: orig.id }, data: { reversedById: movement.id } });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'stock.reverse',
        entityType: 'stock_movement',
        entityId: orig.id,
        after: { number: orig.number, type: orig.type, reversalId: movement.id, reversalNumber: movement.number, reason: input.reason },
        ip,
      });
      return movement;
    }
  }

  /**
   * "Sil" (docs/01 §3): ters kaydı yapılmamış hareket önce bugünkü kuralla ters kaydedilir (stok geri döner), sonra
   * hareket ve ters hareketi birlikte gizlenir. Ters hareketin kendisi silinmez (asıl hareket silinir).
   */
  async delete(auth: AuthContext, id: string, reason: string, ip: string) {
    const { allowNegative } = await this.settings.stockSettings(auth.tenantId);
    await this.prisma.tx(auth.tenantId, (tx) => this.deleteInTx(tx, auth, id, reason, ip, allowNegative));
    return { ok: true };
  }

  async deleteInTx(tx: Tx, auth: AuthContext, id: string, reason: string, ip: string, allowNegative: boolean, opts: { chain?: boolean } = {}) {
    await tx.$queryRaw`SELECT id FROM stock_movement WHERE id = ${id}::uuid FOR UPDATE`;
    const orig = await tx.stockMovement.findUnique({ where: { id }, include: { lines: true } });
    if (!orig) throw Errors.notFound();
    if (orig.deletedAt) throw alreadyDeleted();
    if (orig.type === 'REVERSAL') throw notDeletable();
    const reversalId = orig.reversedById ?? (await this.reverseIn(tx, auth, orig, reason, allowNegative, ip)).id;
    await tx.stockMovement.updateMany({ where: { id: { in: [id, reversalId] } }, data: deleteStamp(auth.userId) });
    await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'stock.delete', entityType: 'stock_movement', entityId: id, before: { number: orig.number, type: orig.type, reversed: Boolean(orig.reversedById) }, after: { reversalId, reason, ...(opts.chain ? { chain: true } : {}) }, ip });
    return { ok: true };
  }

  /** Geri getir: hareket ve ters hareketi listelere döner (stok yeniden değişmez). */
  async restore(auth: AuthContext, id: string, ip: string) {
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const m = await tx.stockMovement.findUnique({ where: { id }, select: { id: true, number: true, deletedAt: true, reversedById: true } });
      if (!m) throw Errors.notFound();
      if (!m.deletedAt) throw notDeleted();
      await tx.stockMovement.updateMany({ where: { id: { in: [m.id, ...(m.reversedById ? [m.reversedById] : [])] } }, data: RESTORE_STAMP });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'stock.restore', entityType: 'stock_movement', entityId: id, after: { number: m.number }, ip });
    });
    return this.get(auth, id);
  }

  /** Sayım: sayılan miktar girilir; yalnızca farklar SAYIM hareketi olarak yazılır. Fark yoksa hareket açılmaz. */
  async count(auth: AuthContext, input: CountInput, ip: string, opts: { reason?: string } = {}) {
    return this.prisma.tx(auth.tenantId, (tx) => this.countInTx(tx, auth, input, ip, opts), { timeoutMs: 60_000 });
  }

  async countInTx(tx: Tx, auth: AuthContext, input: CountInput, ip: string, opts: { reason?: string; action?: string } = {}) {
    await this.activeDepots(tx, [input.depotId]);
    const materials = await this.materials(tx, input.lines.map((l) => l.materialId), false);
    const locked = await lockBalances(tx, auth.tenantId, input.lines.map((l) => ({ depotId: input.depotId, materialId: l.materialId })));
    const lines: LedgerLine[] = [];
    for (const l of input.lines) {
      const expected = balanceOf(locked, { depotId: input.depotId, materialId: l.materialId });
      const counted = dec(l.countedQuantity);
      const diff = counted.minus(expected);
      if (!diff.isZero()) lines.push({ materialId: l.materialId, depotId: input.depotId, quantity: diff, expectedQuantity: expected, countedQuantity: counted });
    }
    let movementId: string | null = null;
    let number: string | null = null;
    if (lines.length) {
      const { movement } = await postMovement(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        type: 'COUNT',
        targetDepotId: input.depotId,
        reason: opts.reason ?? input.reason,
        lines,
        enforceNonNegative: false,
        materialNames: materials,
      });
      movementId = movement.id;
      number = movement.number;
    }
    await this.audit.log(tx, {
      tenantId: auth.tenantId,
      userId: auth.userId,
      action: opts.action ?? 'stock.count',
      entityType: movementId ? 'stock_movement' : 'depot',
      entityId: movementId ?? input.depotId,
      after: { depotId: input.depotId, counted: input.lines.length, differences: lines.length, number },
      ip,
    });
    return { counted: input.lines.length, differences: lines.length, movement: movementId ? await this.view(tx, auth, movementId) : null };
  }

  private async view(tx: Tx, auth: AuthContext, id: string) {
    const m = await tx.stockMovement.findUniqueOrThrow({ where: { id }, select: movementSelect });
    return movementView(m, canViewCost(auth));
  }

  /** Depolar bu firmada var ve aktif mi? */
  private async activeDepots(tx: Tx, ids: string[]) {
    if (!ids.length) return;
    const rows = await tx.depot.findMany({ where: { id: { in: ids } }, select: { id: true, archivedAt: true } });
    if (rows.length !== new Set(ids).size) throw Errors.badRequest('DEPOT_NOT_FOUND');
    if (rows.some((r) => r.archivedAt)) throw Errors.badRequest('DEPOT_ARCHIVED');
  }

  private async materials(tx: Tx, ids: string[], activeOnly: boolean) {
    const rows = await tx.material.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, name: true, archivedAt: true } });
    const missing = ids.find((id) => !rows.some((r) => r.id === id));
    if (missing) throw Errors.badRequest('MATERIAL_NOT_FOUND', { materialId: missing });
    const archived = activeOnly ? rows.find((r) => r.archivedAt) : undefined;
    if (archived) throw Errors.badRequest('MATERIAL_ARCHIVED', { materialId: archived.id, code: archived.code, name: archived.name });
    return new Map(rows.map((r) => [r.id, { code: r.code, name: r.name }]));
  }

  // ---------- Teknisyen ----------

  /** Teknisyenin kendi araç deposu (salt okunur). Maliyet hiç dönmez. */
  async my(auth: AuthContext) {
    if (!hasAny(auth, ['stock.read_own', 'stock.read'])) throw Errors.forbidden();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const depot = await vehicleDepotOf(tx, auth.userId);
      const items = depot ? await depotItems(tx, depot.id, false) : [];
      // urun-25: teknisyen son isteğinin akıbetini görür (açık / tamamlandı).
      const restockRequest = depot ? ((await this.restockRows(tx, { depotId: depot.id, includeClosed: true }))[0] ?? null) : null;
      return { depot, items, restockRequest: restockRequest && { requestedAt: restockRequest.requestedAt, open: restockRequest.open, remaining: restockRequest.items.filter((i) => i.stillMissing > 0).length, count: restockRequest.items.length } };
    });
  }

  /**
   * Denetim 24.12.2026 (urun-25): araç talepleri izlenebilir. Ayrı tablo yok: talep = işlem geçmişindeki
   * `stock.restock_request` kaydı (son 30 gün, araç başına en yenisi). İstenen kalemlerden biri araçta hâlâ eksikse talep
   * AÇIKTIR; depocu transfer yapıp eksikler kapanınca kendiliğinden kapanır. Fiyat/maliyet dönmez.
   */
  private async restockRows(tx: Tx, opts: { depotId?: string; includeClosed?: boolean } = {}) {
    const since = new Date(Date.now() - 30 * 86_400_000);
    const logs = await tx.auditLog.findMany({
      where: { action: 'stock.restock_request', entityType: 'depot', createdAt: { gte: since }, ...(opts.depotId ? { entityId: opts.depotId } : {}) },
      select: { id: true, entityId: true, userId: true, createdAt: true, after: true },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    const latest = new Map<string, (typeof logs)[number]>();
    for (const l of logs) if (l.entityId && !latest.has(l.entityId)) latest.set(l.entityId, l);
    if (!latest.size) return [];
    const depots = await tx.depot.findMany({ where: { id: { in: [...latest.keys()] }, archivedAt: null }, select: { id: true, name: true, plate: true, user: { select: { id: true, firstName: true, lastName: true } } } });
    const out = [];
    for (const d of depots) {
      const log = latest.get(d.id)!;
      const after = (log.after ?? {}) as { items?: { materialId: string; code: string; name: string; unit: string; missing: number }[]; note?: string | null };
      const now = new Map((await depotItems(tx, d.id, false)).map((i) => [i.material.id, i.missing ?? 0]));
      const items = (after.items ?? []).map((i) => ({ materialId: i.materialId, code: i.code, name: i.name, unit: i.unit, requested: i.missing, stillMissing: Math.min(i.missing, now.get(i.materialId) ?? 0) }));
      const open = items.some((i) => i.stillMissing > 0);
      if (!open && !opts.includeClosed) continue;
      out.push({ id: log.id, depot: { id: d.id, name: d.name, plate: d.plate }, technician: d.user, requestedAt: log.createdAt, note: after.note ?? null, open, items });
    }
    return out.sort((a, b) => a.requestedAt.getTime() - b.requestedAt.getTime());
  }

  /** Bekleyen araç talepleri (stok hareketi yapabilen: depocu, ofis, yetkili). */
  restockRequests(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => ({ items: await this.restockRows(tx) }));
  }

  /**
   * Teknisyen aracındaki eksikleri (araç donanım listesine göre) ofisten ister: firma sahibine ve stok
   * sorumlularına bildirim gider, dokununca aracın sayfası açılır. Aynı kişi 30 dakikada bir isteyebilir.
   */
  async requestRestock(auth: AuthContext, note: string | null | undefined, ip: string, clientId?: string) {
    if (!hasAny(auth, ['stock.read_own', 'stock.read'])) throw Errors.forbidden();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      // Çevrimdışı tekrar gönderim (24.12.2026): aynı kimlikle gelen ikinci istek ofise ikinci bildirim göndermez, 409 da
      // almaz; ilk isteğin yanıtı döner. Kimlik denetim kaydında tutulur; eşzamanlı iki istek kilitle sıraya girer.
      if (clientId) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`restock_request:${auth.tenantId}:${clientId}`}))`;
        const first = await tx.auditLog.findFirst({
          where: { action: 'stock.restock_request', userId: auth.userId, after: { path: ['clientId'], equals: clientId } },
          select: { after: true },
        });
        if (first) {
          const a = (first.after ?? {}) as { items?: unknown[]; notified?: number };
          return { count: a.items?.length ?? 0, notified: a.notified ?? 0, duplicate: true };
        }
      }
      const depot = await vehicleDepotOf(tx, auth.userId);
      if (!depot) throw Errors.badRequest('RESTOCK_NO_VEHICLE');
      const missing = (await depotItems(tx, depot.id, false)).filter((i) => (i.missing ?? 0) > 0);
      if (!missing.length) throw Errors.badRequest('RESTOCK_NOTHING_MISSING');
      const since = new Date(Date.now() - 30 * 60_000);
      if (await tx.auditLog.count({ where: { action: 'stock.restock_request', userId: auth.userId, createdAt: { gte: since } } })) {
        throw Errors.conflict('RESTOCK_ALREADY_REQUESTED');
      }
      const me = await tx.user.findUniqueOrThrow({ where: { id: auth.userId }, select: { firstName: true, lastName: true } });
      const technician = `${me.firstName} ${me.lastName}`.trim();
      const ids = (await stockManagerIds(tx)).filter((id) => id !== auth.userId);
      const items = missing.map((i) => ({ materialId: i.material.id, code: i.material.code, name: i.material.name, unit: i.material.unit, missing: i.missing }));
      if (ids.length) {
        await notifyUsers(tx, auth.tenantId, ids, 'stock.restock_requested', {
          depot: depot.name,
          technician,
          count: items.length,
          note: note?.trim() || null,
          items,
          url: `/stock/depots/${depot.id}`,
        });
      }
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'stock.restock_request',
        entityType: 'depot',
        entityId: depot.id,
        after: { items, note: note ?? null, notified: ids.length, ...(clientId ? { clientId } : {}) },
        ip,
      });
      return { count: items.length, notified: ids.length, duplicate: false };
    });
  }

  /**
   * Saha parça seçici: önce teknisyenin araç stoğundakiler (miktarıyla), sonra "Arıza ve bakım listesinde göster"
   * işaretli malzemeler, sonra kalan katalog (her grup kendi içinde ada göre).
   * Bakım/arıza yapan herkes kullanır; fiyat dönmez.
   */
  async parts(auth: AuthContext, q: PickerQuery) {
    if (!hasAny(auth, ['maintenance.perform', 'fault.claim', 'stock.read', 'stock.read_own'])) throw Errors.forbidden();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const depot = await vehicleDepotOf(tx, auth.userId);
      const words = searchWords(q.q);
      const where: Prisma.MaterialWhereInput = { archivedAt: null, AND: words.map((w) => ({ search: { contains: w } })) };
      const select = { id: true, code: true, name: true, unit: true, category: true, brand: true, showInField: true } as const;
      const own = depot
        ? await tx.stockBalance.findMany({
            where: { depotId: depot.id, quantity: { gt: 0 }, material: where },
            select: { quantity: true, material: { select } },
            take: q.limit,
          })
        : [];
      own.sort((a, b) => a.material.name.localeCompare(b.material.name, 'tr'));
      const ownIds = own.map((o) => o.material.id);
      const rest =
        own.length < q.limit
          ? await tx.material.findMany({ where: { ...where, id: { notIn: ownIds } }, select, orderBy: [{ showInField: 'desc' }, { name: 'asc' }, { id: 'asc' }], take: q.limit - own.length })
          : [];
      // Katalogdakilerin araçtaki (sıfır veya eksi) miktarı da gösterilir.
      const restBalances = depot && rest.length
        ? await tx.stockBalance.findMany({ where: { depotId: depot.id, materialId: { in: rest.map((r) => r.id) } }, select: { materialId: true, quantity: true } })
        : [];
      const restQty = new Map(restBalances.map((b) => [b.materialId, qty(b.quantity)]));
      return {
        depot,
        items: [
          ...own.map((o) => ({ ...o.material, inMyStock: true, myQuantity: qty(o.quantity) })),
          ...rest.map((m) => ({ ...m, inMyStock: false, myQuantity: depot ? (restQty.get(m.id) ?? 0) : null })),
        ],
      };
    });
  }

  // ---------- Saha bağlantısı ----------

  /**
   * Bakım/arıza tamamlanırken çağrılır (aynı işlem içinde). Listeden seçilen parçalar tek bir KULLANIM
   * hareketiyle tamamlayanın araç deposundan (yoksa varsayılan merkez depodan) düşer. Stok yetmese de
   * form reddedilmez; eksiye düşen bakiye için stok yöneticilerine bildirim yazılır.
   * Aynı kayıt için ikinci kez hareket yazılmaz. Dönen dizi formun anlık görüntüsüdür (PDF ondan basılır):
   * bilinmeyen/arşivdeki malzeme elle yazılmış parça sayılır.
   */
  async recordUsage(tx: Tx, auth: AuthContext, ref: { type: StockRefType; id: string; number?: string | null }, parts: FieldPart[], ip: string): Promise<FieldPart[]> {
    const ids = [...new Set(parts.map((p) => p.materialId).filter((x): x is string => Boolean(x)))];
    const materials = ids.length
      ? await tx.material.findMany({ where: { id: { in: ids }, archivedAt: null }, select: { id: true, code: true, name: true, unit: true } })
      : [];
    const known = new Map(materials.map((m) => [m.id, m]));
    const snapshot: FieldPart[] = parts.map((p) => {
      const m = p.materialId ? known.get(p.materialId) : undefined;
      return m
        ? { materialId: m.id, name: p.name, quantity: p.quantity, unit: m.unit as FieldPart['unit'] }
        : { materialId: null, name: p.name, quantity: p.quantity, unit: p.unit ?? null };
    });
    const used = snapshot.filter((p) => p.materialId);
    if (!used.length) return snapshot;
    if (await tx.stockMovement.count({ where: { refType: ref.type, refId: ref.id } })) return snapshot;

    const depot = (await vehicleDepotOf(tx, auth.userId)) ?? (await defaultDepot(tx));
    if (!depot) {
      this.log.warn(`Kullanım düşülemedi: depo yok (${ref.type} ${ref.id})`);
      return snapshot;
    }
    const lines: LedgerLine[] = used.map((p) => ({ materialId: p.materialId!, depotId: depot.id, quantity: dec(p.quantity).negated() }));
    const { movement, crossedNegative } = await postMovement(tx, {
      tenantId: auth.tenantId,
      userId: auth.userId,
      type: 'USAGE',
      sourceDepotId: depot.id,
      refType: ref.type,
      refId: ref.id,
      reason: ref.number ?? '',
      lines,
      enforceNonNegative: false,
    });
    await this.audit.log(tx, {
      tenantId: auth.tenantId,
      userId: auth.userId,
      action: 'stock.usage',
      entityType: 'stock_movement',
      entityId: movement.id,
      after: { number: movement.number, ref, depotId: depot.id, lines: used.map((p) => ({ materialId: p.materialId, quantity: p.quantity })) },
      ip,
    });
    if (crossedNegative.length) await this.notifyNegative(tx, auth.tenantId, depot, movement, crossedNegative, known);
    return snapshot;
  }

  /** Eksiye düşen stok: stok yönetimi yetkisi olanlara uygulama içi bildirim. */
  private async notifyNegative(
    tx: Tx,
    tenantId: string,
    depot: { id: string; name: string },
    movement: { id: string; number: string },
    items: NegativeBalance[],
    materials: Map<string, { code: string; name: string }>,
  ) {
    const ids = await stockManagerIds(tx);
    if (!ids.length) return;
    const list = items.map((i) => ({ materialId: i.materialId, code: materials.get(i.materialId)?.code, name: materials.get(i.materialId)?.name, quantity: qty(i.quantity) }));
    const data = {
      depot: depot.name,
      depotId: depot.id,
      material: list.map((i) => i.name).join(', '),
      count: list.length,
      movementId: movement.id,
      number: movement.number,
      items: list,
    };
    await notifyUsers(tx, tenantId, ids, 'stock.negative', data);
  }
}
