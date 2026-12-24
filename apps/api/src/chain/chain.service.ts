import { createHash } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  istanbulDate,
  quoteDisplayNumber,
  type ChainAction,
  type ChainBlocker,
  type ChainBlockerCode,
  type ChainLink,
  type ChainLinkRelation,
  type ChainMoney,
  type ChainNodeType,
  type ChainPlan,
  type ChainRootType,
  type ChainStep,
  type ChainStockLine,
  type ChainView,
  type CleanupPreview,
  type CleanupSelection,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { AppError, Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { QuoteService } from '../quotes/quote.service.js';
import { WorkOrderService } from '../work-orders/work-order.service.js';
import { PartRequestService } from '../faults/part-request.service.js';
import { FaultService } from '../faults/fault.service.js';
import { MaintenanceService } from '../maintenance/maintenance.service.js';
import { StockService } from '../stock/stock.service.js';
import { AccountService } from '../account/account.service.js';
import { PaymentService } from '../account/payment.service.js';
import { ContractService } from '../contracts/contract.service.js';
import { CustomersService } from '../registry/customers.service.js';
import { BackupService } from '../system/backup.service.js';
import { REF, serverText } from '../account/ledger.js';

/** Her halkayı geri almak için gereken izin: o bölümün iptal/ters kayıt ("Sil") izni (docs/01 "Sil düğmesi"). */
export const CHAIN_PERMISSION: Record<ChainNodeType, string> = {
  quote: 'quote.create',
  work_order: 'workorder.manage',
  contract: 'contract.manage',
  part_request: 'quote.create',
  fault: 'fault.manage',
  maintenance: 'maintenance.manage',
  stock_movement: 'stock.move',
  account_entry: 'account.manage',
  payment: 'payment.manage',
  customer: 'customer.archive',
};

/** Bandı görmek için kök türün okuma izni (biri yeterli). */
const READ_PERMISSION: Record<ChainRootType, string[]> = {
  quote: ['quote.read'],
  work_order: ['workorder.read', 'workorder.manage'],
  contract: ['contract.read'],
  part_request: ['quote.create'],
  fault: ['fault.read'],
  maintenance: ['maintenance.read', 'maintenance.manage'],
};

/** İş emrine bağlı stok hareketlerinin kaynak türleri (ref_id = iş emri kaydı). Sevkin geri alınması iadeden önce. */
const WO_STOCK_REFS = ['WORK_ORDER_DISPATCH', 'WORK_ORDER_USAGE', 'WORK_ORDER_RETURN'];

type Mode = 'record' | 'cleanup';
type Key = `${ChainNodeType}:${string}`;

const money2 = (v: { toFixed(n: number): string }) => v.toFixed(2);
const num3 = (v: { toFixed(n: number): string }) => Number(v.toFixed(3));

/**
 * Bağlı kayıtlar planlayıcısı: kökten başlayarak bağlı halkaları (iş emri, sözleşme, stok çıkışı, cari borcu...)
 * derinlik öncelikli dolaşır; her halka kendi bağlılarından SONRA plana girer (önce bağlılar geri alınır). Yalnız okur.
 */
class Planner {
  readonly steps: ChainStep[] = [];
  readonly blockers: ChainBlocker[] = [];
  readonly links = new Map<string, ChainLink>();
  private readonly visited = new Set<Key>();
  /** Planda ters kaydı yazılacak tahsilatların alacak satırları (bu borçlar "tahsil edildi" engeli sayılmaz). */
  private readonly plannedPaymentEntries = new Set<string>();
  private readonly seeMoney: boolean;

  constructor(
    private readonly tx: Tx,
    private readonly auth: AuthContext,
    private readonly mode: Mode,
  ) {
    this.seeMoney = auth.permissions.has('account.read');
  }

  private link(l: ChainLink) {
    const k = `${l.type}:${l.id}`;
    if (!this.links.has(k)) this.links.set(k, l);
  }

  private step(s: Omit<ChainStep, 'order' | 'permission' | 'permitted'>) {
    const permission = CHAIN_PERMISSION[s.type];
    this.steps.push({ ...s, order: this.steps.length + 1, permission, permitted: this.auth.permissions.has(permission) });
  }

  private block(type: ChainNodeType, id: string, number: string, status: string, code: ChainBlockerCode, ref: ChainBlocker['ref'] = null) {
    this.blockers.push({ type, id, number, status, code, ref });
  }

  /** true: ilk ziyaret. */
  private enter(type: ChainNodeType, id: string) {
    const k: Key = `${type}:${id}`;
    if (this.visited.has(k)) return false;
    this.visited.add(k);
    return true;
  }

  async node(type: ChainNodeType, id: string, relation: ChainLinkRelation = 'dependent'): Promise<void> {
    switch (type) {
      case 'quote':
        return this.quote(id, relation);
      case 'work_order':
        return this.workOrder(id, relation);
      case 'contract':
        return this.contract(id, relation);
      case 'part_request':
        return this.partRequest(id, relation);
      case 'fault':
        return this.fault(id, relation);
      case 'maintenance':
        return this.maintenance(id, relation);
      case 'stock_movement':
        return this.movement(id, relation);
      case 'account_entry':
        return this.entry(id, relation);
      case 'payment':
        return this.payment(id, relation);
      case 'customer':
        return this.customer(id);
    }
  }

  // ---------- Teklif ----------

  private async quote(id: string, relation: ChainLinkRelation) {
    let q = await this.tx.quote.findUnique({ where: { id }, select: quoteSel });
    if (!q) throw Errors.notFound();
    // Eski revizyon: zincir geçerli revizyondan yürür (silme tüm revizyonlara birlikte uygulanır).
    if (q.status === 'SUPERSEDED') {
      const cur = await this.tx.quote.findFirst({ where: { number: q.number, status: { not: 'SUPERSEDED' } }, orderBy: { revision: 'desc' }, select: quoteSel });
      if (cur) q = cur;
    }
    if (!this.enter('quote', q.id)) return;
    const number = quoteDisplayNumber(q.number, q.revision);
    this.link({ type: 'quote', id: q.id, number, status: q.status, relation, deleted: Boolean(q.deletedAt) });
    if (q.deletedAt) return;

    // Bağlılar: işe dönüştüğü iş emri, ek teklifinin iş emri değil (o kaynaktır), sözleşme, teslim stok çıkışı, borç.
    if (q.sourceOf && !q.sourceOf.deletedAt) await this.workOrder(q.sourceOf.id, 'dependent');
    else if (q.sourceOf) this.link({ type: 'work_order', id: q.sourceOf.id, number: q.sourceOf.number, status: q.sourceOf.status, relation: 'dependent', deleted: true });
    if (q.contract) {
      if (q.renewalPeriodStart && q.status === 'CONVERTED') {
        this.link({ type: 'contract', id: q.contract.id, number: q.contract.number, status: q.contract.status, relation: 'dependent', deleted: false });
        this.block('quote', q.id, number, q.status, 'RENEWAL_APPLIED', { type: 'contract', id: q.contract.id, number: q.contract.number });
      } else if (q.contract.quoteId === q.id) await this.contract(q.contract.id, 'dependent');
      else this.link({ type: 'contract', id: q.contract.id, number: q.contract.number, status: q.contract.status, relation: 'source', deleted: false });
    }
    const movements = await this.tx.stockMovement.findMany({ where: { refType: 'QUOTE', refId: q.id }, select: { id: true } });
    for (const m of movements) await this.movement(m.id, 'dependent');
    const entries = await this.tx.accountEntry.findMany({ where: { refType: REF.quote, refId: q.id, kind: { notIn: ['REVERSAL', 'PAYMENT'] } }, select: { id: true } });
    for (const e of entries) await this.entry(e.id, 'dependent');
    // Bir taslağın kaynağı olduğu iş emri (montaj teslimindeki bakım teklifi) ve diğer kaynaklar: yalnız bilgi.
    if (q.workOrder) this.link({ type: 'work_order', id: q.workOrder.id, number: q.workOrder.number, status: q.workOrder.status, relation: 'source', deleted: Boolean(q.workOrder.deletedAt) });
    const maintWo = await this.tx.workOrder.findFirst({ where: { maintenanceQuoteId: q.id }, select: { id: true, number: true, status: true, deletedAt: true } });
    if (maintWo) this.link({ type: 'work_order', id: maintWo.id, number: maintWo.number, status: maintWo.status, relation: 'source', deleted: Boolean(maintWo.deletedAt) });
    if (q.partRequest) this.link({ type: 'part_request', id: q.partRequest.id, number: q.partRequest.fault.number, status: q.partRequest.status, relation: 'source', deleted: Boolean(q.partRequest.deletedAt) });
    if (q.fault) {
      if (this.mode === 'cleanup' && !q.partRequest) await this.fault(q.fault.id, 'dependent');
      else this.link({ type: 'fault', id: q.fault.id, number: q.fault.number, status: q.fault.status, relation: 'related', deleted: Boolean(q.fault.deletedAt) });
    }
    const defects = await this.tx.inspectionDefect.findMany({ where: { quoteId: q.id }, select: { inspection: { select: { id: true, status: true, elevator: { select: { code: true } } } } }, take: 5 });
    for (const d of defects) this.link({ type: 'inspection', id: d.inspection.id, number: d.inspection.elevator.code, status: d.inspection.status, relation: 'source', deleted: false });

    const fresh = q.status;
    const bare = q.status === 'DRAFT' && q.revision === 0 && !q.sentAt && !q.partRequest && !q.sourceOf && !q.workOrderId && !q.contractId && !q.faultId && defects.length === 0 && !maintWo;
    const action: ChainAction = bare ? 'HARD_DELETE' : fresh === 'CANCELLED' ? 'HIDE' : 'CANCEL_HIDE';
    this.step({ type: 'quote', id: q.id, number, title: [q.customer.name, q.title].filter(Boolean).join(' · '), status: q.status, action });
  }

  // ---------- İş emri ----------

  private async workOrder(id: string, relation: ChainLinkRelation) {
    if (!this.enter('work_order', id)) return;
    const w = await this.tx.workOrder.findUnique({
      where: { id },
      select: { id: true, number: true, status: true, title: true, deletedAt: true, quote: { select: { id: true, number: true, revision: true, status: true, deletedAt: true } }, building: { select: { name: true } } },
    });
    if (!w) throw Errors.notFound();
    this.link({ type: 'work_order', id: w.id, number: w.number, status: w.status, relation, deleted: Boolean(w.deletedAt) });
    if (w.quote && relation !== 'dependent') this.link({ type: 'quote', id: w.quote.id, number: quoteDisplayNumber(w.quote.number, w.quote.revision), status: w.quote.status, relation: 'source', deleted: Boolean(w.quote.deletedAt) });
    if (w.deletedAt) return;
    const extras = await this.tx.quote.findMany({ where: { workOrderId: w.id, status: { not: 'SUPERSEDED' } }, select: { id: true }, orderBy: { createdAt: 'asc' } });
    for (const x of extras) await this.quote(x.id, 'dependent');
    const entryIds = (await this.tx.workOrderEntry.findMany({ where: { workOrderId: w.id, kind: { in: ['DISPATCH', 'RETURN', 'USAGE'] } }, select: { id: true } })).map((e) => e.id);
    if (entryIds.length) {
      const movements = await this.tx.stockMovement.findMany({ where: { refType: { in: WO_STOCK_REFS }, refId: { in: entryIds } }, select: { id: true, refType: true, createdAt: true }, orderBy: { createdAt: 'asc' } });
      movements.sort((a, b) => WO_STOCK_REFS.indexOf(a.refType!) - WO_STOCK_REFS.indexOf(b.refType!));
      for (const m of movements) await this.movement(m.id, 'dependent');
    }
    const entries = await this.tx.accountEntry.findMany({ where: { workOrderId: w.id, kind: { notIn: ['REVERSAL', 'PAYMENT'] } }, select: { id: true }, orderBy: { createdAt: 'asc' } });
    for (const e of entries) await this.entry(e.id, 'dependent');
    let action: ChainAction = w.status === 'CANCELLED' ? 'HIDE' : 'CANCEL_HIDE';
    if (w.status === 'DELIVERED') {
      if (this.mode === 'cleanup') action = 'HIDE_CLOSED';
      else this.block('work_order', w.id, w.number, w.status, 'WORK_ORDER_DELIVERED');
    }
    this.step({ type: 'work_order', id: w.id, number: w.number, title: [w.building.name, w.title].filter(Boolean).join(' · '), status: w.status, action });
  }

  // ---------- Sözleşme ----------

  private async contract(id: string, relation: ChainLinkRelation) {
    if (!this.enter('contract', id)) return;
    const c = await this.tx.contract.findUnique({ where: { id }, select: { id: true, number: true, status: true, quoteId: true, customer: { select: { name: true } } } });
    if (!c) throw Errors.notFound();
    this.link({ type: 'contract', id: c.id, number: c.number, status: c.status, relation, deleted: false });
    if (relation !== 'dependent') {
      const quotes = await this.tx.quote.findMany({ where: { OR: [{ id: c.quoteId ?? undefined }, { contractId: c.id }], status: { not: 'SUPERSEDED' } }, select: { id: true, number: true, revision: true, status: true, deletedAt: true }, take: 20 });
      for (const q of quotes) this.link({ type: 'quote', id: q.id, number: quoteDisplayNumber(q.number, q.revision), status: q.status, relation: 'source', deleted: Boolean(q.deletedAt) });
    }
    // Sözleşme silinmez; etkin/süresi dolmuş sözleşme bugünden feshedilir. Taslak ve feshedilmiş sözleşmede adım yok.
    if (c.status === 'ACTIVE' || c.status === 'EXPIRED') this.step({ type: 'contract', id: c.id, number: c.number, title: c.customer.name, status: c.status, action: 'TERMINATE' });
  }

  // ---------- Parça talebi ----------

  private async partRequest(id: string, relation: ChainLinkRelation) {
    if (!this.enter('part_request', id)) return;
    const r = await this.tx.faultPartRequest.findUnique({ where: { id }, select: { id: true, status: true, quoteId: true, deletedAt: true, fault: { select: { id: true, number: true, status: true, deletedAt: true, elevator: { select: { code: true } } } } } });
    if (!r) throw Errors.notFound();
    this.link({ type: 'part_request', id: r.id, number: r.fault.number, status: r.status, relation, deleted: Boolean(r.deletedAt) });
    if (relation !== 'dependent') this.link({ type: 'fault', id: r.fault.id, number: r.fault.number, status: r.fault.status, relation: 'source', deleted: Boolean(r.fault.deletedAt) });
    if (r.deletedAt) return;
    if (r.quoteId) await this.quote(r.quoteId, 'dependent');
    let action: ChainAction = ['AWAITING_PRICE', 'QUOTED', 'APPROVED'].includes(r.status) ? 'CANCEL_HIDE' : 'HIDE';
    if (r.status === 'INSTALLED') {
      if (this.mode === 'cleanup') action = 'HIDE_CLOSED';
      else this.block('part_request', r.id, r.fault.number, r.status, 'PART_INSTALLED');
    }
    this.step({ type: 'part_request', id: r.id, number: r.fault.number, title: r.fault.elevator.code, status: r.status, action });
  }

  // ---------- Arıza ----------

  private async fault(id: string, relation: ChainLinkRelation) {
    if (!this.enter('fault', id)) return;
    const f = await this.tx.fault.findUnique({ where: { id }, select: { id: true, number: true, status: true, deletedAt: true, elevator: { select: { code: true, building: { select: { name: true } } } } } });
    if (!f) throw Errors.notFound();
    this.link({ type: 'fault', id: f.id, number: f.number, status: f.status, relation, deleted: Boolean(f.deletedAt) });
    if (f.deletedAt) return;
    const requests = await this.tx.faultPartRequest.findMany({ where: { faultId: f.id }, select: { id: true }, orderBy: { createdAt: 'asc' } });
    for (const r of requests) await this.partRequest(r.id, 'dependent');
    const quotes = await this.tx.quote.findMany({ where: { faultId: f.id, status: { not: 'SUPERSEDED' }, partRequest: null }, select: { id: true, number: true, revision: true, status: true, deletedAt: true } });
    for (const q of quotes) {
      if (this.mode === 'cleanup') await this.quote(q.id, 'dependent');
      else this.link({ type: 'quote', id: q.id, number: quoteDisplayNumber(q.number, q.revision), status: q.status, relation: 'related', deleted: Boolean(q.deletedAt) });
    }
    const movements = await this.tx.stockMovement.findMany({ where: { refType: 'FAULT', refId: f.id }, select: { id: true } });
    for (const m of movements) await this.movement(m.id, 'dependent');
    let action: ChainAction = f.status === 'CANCELLED' ? 'HIDE' : 'CANCEL_HIDE';
    if (f.status === 'RESOLVED') {
      if (this.mode === 'cleanup') action = 'HIDE_CLOSED';
      else this.block('fault', f.id, f.number, f.status, 'FAULT_RESOLVED');
    }
    this.step({ type: 'fault', id: f.id, number: f.number, title: `${f.elevator.code} · ${f.elevator.building.name}`, status: f.status, action });
  }

  // ---------- Bakım ----------

  private async maintenance(id: string, relation: ChainLinkRelation) {
    if (!this.enter('maintenance', id)) return;
    const m = await this.tx.maintenance.findUnique({ where: { id }, select: { id: true, number: true, status: true, period: true, deletedAt: true, elevator: { select: { code: true, building: { select: { name: true } } } } } });
    if (!m) throw Errors.notFound();
    const number = m.number ?? `${m.elevator.code} ${m.period.toISOString().slice(0, 7)}`;
    this.link({ type: 'maintenance', id: m.id, number, status: m.status, relation, deleted: Boolean(m.deletedAt) });
    if (m.deletedAt) return;
    const movements = await this.tx.stockMovement.findMany({ where: { refType: 'MAINTENANCE', refId: m.id }, select: { id: true } });
    for (const x of movements) await this.movement(x.id, 'dependent');
    const entries = await this.tx.accountEntry.findMany({ where: { refType: REF.maintenance, refId: m.id, kind: { notIn: ['REVERSAL', 'PAYMENT'] } }, select: { id: true } });
    for (const e of entries) await this.entry(e.id, 'dependent');
    let action: ChainAction = m.status === 'IN_PROGRESS' ? 'CANCEL_HIDE' : 'HIDE';
    if (m.status === 'COMPLETED') {
      if (this.mode === 'cleanup') action = 'HIDE_CLOSED';
      else this.block('maintenance', m.id, number, m.status, 'MAINTENANCE_COMPLETED');
    }
    this.step({ type: 'maintenance', id: m.id, number, title: `${m.period.toISOString().slice(0, 7)} · ${m.elevator.code} · ${m.elevator.building.name}`, status: m.status, action });
  }

  // ---------- Stok hareketi ----------

  private async movement(id: string, relation: ChainLinkRelation) {
    if (!this.enter('stock_movement', id)) return;
    const m = await this.tx.stockMovement.findUnique({
      where: { id },
      select: { id: true, number: true, type: true, reason: true, reversedById: true, deletedAt: true, lines: { select: { materialId: true, depotId: true, quantity: true, material: { select: { code: true, name: true, unit: true } }, depot: { select: { name: true } } } } },
    });
    if (!m || m.type === 'REVERSAL') return;
    const status = m.reversedById ? 'REVERSED' : m.type;
    this.link({ type: 'stock_movement', id: m.id, number: m.number, status, relation, deleted: Boolean(m.deletedAt) });
    if (m.deletedAt) return;
    if (m.reversedById) {
      this.step({ type: 'stock_movement', id: m.id, number: m.number, title: m.reason, status, action: 'HIDE' });
      return;
    }
    // Ters hareket her satırın tersini yazar: çıkışta (−) depoya geri girer (+).
    const stock: ChainStockLine[] = m.lines.map((l) => ({
      materialId: l.materialId,
      code: l.material.code,
      name: l.material.name,
      unit: l.material.unit,
      depotId: l.depotId,
      depot: l.depot.name,
      quantity: -num3(l.quantity),
    }));
    this.step({ type: 'stock_movement', id: m.id, number: m.number, title: m.reason, status, action: 'REVERSE_HIDE', stock });
  }

  // ---------- Cari hareketi ----------

  private async entry(id: string, relation: ChainLinkRelation) {
    if (!this.enter('account_entry', id)) return;
    const e = await this.tx.accountEntry.findUnique({
      where: { id },
      select: { id: true, number: true, kind: true, direction: true, totalAmount: true, currency: true, description: true, invoiceStatus: true, reversedById: true, deletedAt: true, customerId: true, customer: { select: { name: true } } },
    });
    if (!e || e.kind === 'REVERSAL' || e.kind === 'PAYMENT') return;
    const status = e.reversedById ? 'REVERSED' : e.invoiceStatus;
    this.link({ type: 'account_entry', id: e.id, number: e.number, status, relation, deleted: Boolean(e.deletedAt), amount: this.seeMoney ? money2(e.totalAmount) : null, currency: this.seeMoney ? e.currency : null });
    if (e.deletedAt) return;
    if (e.reversedById) {
      this.step({ type: 'account_entry', id: e.id, number: e.number, title: e.description, status, action: 'HIDE' });
      return;
    }
    if (e.invoiceStatus === 'EXPORTED' || e.invoiceStatus === 'INVOICED') this.block('account_entry', e.id, e.number, status, 'ENTRY_INVOICED');
    // Borca tahsilat eşleşmişse: tahsilat planda değilse önce o geri alınmalı.
    if (e.direction === 'DEBIT') {
      const allocs = await this.tx.accountAllocation.findMany({ where: { debitEntryId: e.id, releasedAt: null }, select: { creditEntryId: true } });
      const credits = allocs.length ? await this.tx.accountEntry.findMany({ where: { id: { in: allocs.map((a) => a.creditEntryId) }, kind: 'PAYMENT' }, select: { id: true } }) : [];
      for (const c of credits) {
        if (this.plannedPaymentEntries.has(c.id)) continue;
        const p = await this.tx.payment.findFirst({ where: { entryId: c.id }, select: { id: true, number: true } });
        this.block('account_entry', e.id, e.number, status, 'ENTRY_PAID', p ? { type: 'payment', id: p.id, number: p.number } : null);
      }
    }
    const money: ChainMoney | null = this.seeMoney
      ? { customerId: e.customerId, customer: e.customer.name, direction: e.direction === 'DEBIT' ? 'CREDIT' : 'DEBIT', amount: money2(e.totalAmount), currency: e.currency }
      : null;
    this.step({ type: 'account_entry', id: e.id, number: e.number, title: e.description, status, action: 'REVERSE_HIDE', money });
  }

  // ---------- Tahsilat ----------

  private async payment(id: string, relation: ChainLinkRelation) {
    if (!this.enter('payment', id)) return;
    const p = await this.tx.payment.findUnique({ where: { id }, select: { id: true, number: true, amount: true, currency: true, reversedAt: true, deletedAt: true, exportBatchId: true, onlinePaymentId: true, entryId: true, customerId: true, customer: { select: { name: true } } } });
    if (!p) throw Errors.notFound();
    const status = p.reversedAt ? 'REVERSED' : 'ACTIVE';
    this.link({ type: 'payment', id: p.id, number: p.number, status, relation, deleted: Boolean(p.deletedAt), amount: this.seeMoney ? money2(p.amount) : null, currency: this.seeMoney ? p.currency : null });
    if (p.deletedAt) return;
    if (p.reversedAt) {
      this.step({ type: 'payment', id: p.id, number: p.number, title: p.customer.name, status, action: 'HIDE' });
      return;
    }
    if (p.exportBatchId) this.block('payment', p.id, p.number, status, 'PAYMENT_EXPORTED');
    if (p.onlinePaymentId) this.block('payment', p.id, p.number, status, 'PAYMENT_ONLINE');
    if (p.entryId) this.plannedPaymentEntries.add(p.entryId);
    const money: ChainMoney | null = this.seeMoney ? { customerId: p.customerId, customer: p.customer.name, direction: 'DEBIT', amount: money2(p.amount), currency: p.currency } : null;
    this.step({ type: 'payment', id: p.id, number: p.number, title: p.customer.name, status, action: 'REVERSE_HIDE', money });
  }

  // ---------- Cari (yalnız test verisi temizliği) ----------

  private async customer(id: string) {
    if (!this.enter('customer', id)) return;
    const c = await this.tx.customer.findUnique({ where: { id }, select: { id: true, name: true, code: true, archivedAt: true } });
    if (!c) throw Errors.notFound();
    this.link({ type: 'customer', id: c.id, number: c.code ?? c.name, status: c.archivedAt ? 'ARCHIVED' : 'ACTIVE', relation: 'dependent', deleted: Boolean(c.archivedAt) });
    const byCustomer = { building: { customerId: c.id } };
    // Önce tahsilatlar: borçlara eşleşmiş paralar serbest kalsın.
    for (const p of await this.tx.payment.findMany({ where: { customerId: c.id, deletedAt: null }, select: { id: true }, orderBy: { createdAt: 'asc' } })) await this.payment(p.id, 'dependent');
    for (const q of await this.tx.quote.findMany({ where: { customerId: c.id, deletedAt: null, status: { not: 'SUPERSEDED' } }, select: { id: true }, orderBy: { createdAt: 'asc' } })) await this.quote(q.id, 'dependent');
    for (const w of await this.tx.workOrder.findMany({ where: { customerId: c.id, deletedAt: null }, select: { id: true }, orderBy: { createdAt: 'asc' } })) await this.workOrder(w.id, 'dependent');
    for (const f of await this.tx.fault.findMany({ where: { deletedAt: null, elevator: byCustomer }, select: { id: true }, orderBy: { createdAt: 'asc' } })) await this.fault(f.id, 'dependent');
    for (const m of await this.tx.maintenance.findMany({ where: { deletedAt: null, elevator: byCustomer }, select: { id: true }, orderBy: [{ period: 'asc' }, { id: 'asc' }] })) await this.maintenance(m.id, 'dependent');
    for (const k of await this.tx.contract.findMany({ where: { customerId: c.id }, select: { id: true }, orderBy: { createdAt: 'asc' } })) await this.contract(k.id, 'dependent');
    for (const e of await this.tx.accountEntry.findMany({ where: { customerId: c.id, deletedAt: null, kind: { notIn: ['REVERSAL', 'PAYMENT'] } }, select: { id: true }, orderBy: { createdAt: 'asc' } })) await this.entry(e.id, 'dependent');
    if (!c.archivedAt) this.step({ type: 'customer', id: c.id, number: c.code ?? c.name, title: c.name, status: 'ACTIVE', action: 'ARCHIVE' });
  }

  plan(): ChainPlan {
    const missing = [...new Set(this.steps.filter((s) => !s.permitted).map((s) => s.permission))].sort();
    const sign = JSON.stringify({
      s: this.steps.map((s) => [s.type, s.id, s.action, s.money?.amount ?? '', (s.stock ?? []).map((l) => [l.materialId, l.depotId, l.quantity])]),
      b: this.blockers.map((b) => [b.type, b.id, b.code]),
    });
    return {
      steps: this.steps,
      blockers: this.blockers,
      missingPermissions: missing,
      canRun: this.steps.length > 0 && this.blockers.length === 0 && missing.length === 0,
      planHash: createHash('sha256').update(sign).digest('hex'),
    };
  }
}

const quoteSel = {
  id: true,
  number: true,
  revision: true,
  status: true,
  title: true,
  sentAt: true,
  deletedAt: true,
  workOrderId: true,
  contractId: true,
  faultId: true,
  renewalPeriodStart: true,
  customer: { select: { name: true } },
  sourceOf: { select: { id: true, number: true, status: true, deletedAt: true } },
  workOrder: { select: { id: true, number: true, status: true, deletedAt: true } },
  contract: { select: { id: true, number: true, status: true, quoteId: true } },
  fault: { select: { id: true, number: true, status: true, deletedAt: true } },
  partRequest: { select: { id: true, status: true, deletedAt: true, fault: { select: { number: true } } } },
} as const;

/**
 * Bağlı kayıtlar bandı ve "Zincirle iptal et / sil" (docs/01 "Bağlı kayıtlar ve zincirle iptal", docs/02 "Bağlı kayıtlar").
 * Önizleme yalnız okur; çalıştırma tek veritabanı işleminde planı yeniden çıkarır, önizlemedeki imzayla karşılaştırır ve
 * her halkayı o bölümün kendi silme kuralıyla (ters kayıt + iptal + deleted_at) sırayla uygular: hepsi ya da hiçbiri.
 */
@Injectable()
export class ChainService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly quotes: QuoteService,
    private readonly workOrders: WorkOrderService,
    private readonly partRequests: PartRequestService,
    private readonly faults: FaultService,
    private readonly maintenance: MaintenanceService,
    private readonly stock: StockService,
    private readonly account: AccountService,
    private readonly payments: PaymentService,
    private readonly contracts: ContractService,
    private readonly customers: CustomersService,
    private readonly backups: BackupService,
  ) {}

  /** Okuma izni + kaydın kendi ayrıntı ucunun veri kapsamı denetimi (kapsam dışı kayıt 404). */
  private async assertRead(auth: AuthContext, type: ChainRootType, id: string) {
    if (!READ_PERMISSION[type].some((p) => auth.permissions.has(p))) throw Errors.forbidden();
    const get: Record<ChainRootType, () => Promise<unknown>> = {
      quote: () => this.quotes.get(auth, id),
      work_order: () => this.workOrders.get(auth, id),
      contract: () => this.contracts.get(auth, id),
      part_request: () => this.partRequests.get(auth, id),
      fault: () => this.faults.get(auth, id),
      maintenance: () => this.maintenance.get(auth, id),
    };
    await get[type]();
  }

  private async build(tx: Tx, auth: AuthContext, mode: Mode, roots: { type: ChainNodeType; id: string }[]) {
    const p = new Planner(tx, auth, mode);
    // Kök "related" ile girer: kaynak kayıtları (teklifin iş emri, sözleşmenin teklifi...) bantta "Kaynak" olarak görünür.
    for (const r of roots) await p.node(r.type, r.id, 'related');
    return p;
  }

  /** Kaydın bağlı kayıtları ve zincir planı (yalnız okur). */
  async view(auth: AuthContext, type: ChainRootType, id: string): Promise<ChainView> {
    await this.assertRead(auth, type, id);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const p = await this.build(tx, auth, 'record', [{ type, id }]);
      const links = [...p.links.values()];
      // Kökün bağlantısı ilk eklenendir (eski revizyonda geçerli revizyon).
      const rootLink = links[0];
      if (!rootLink) throw Errors.notFound();
      return {
        root: { type, id: rootLink.id, number: rootLink.number, status: rootLink.status, deleted: rootLink.deleted },
        links: links.filter((l) => l !== rootLink),
        plan: p.plan(),
      };
    });
  }

  /** "Zincirle iptal et / sil": önizlemedeki plan aynıysa tek işlemde uygular. */
  async run(auth: AuthContext, type: ChainRootType, id: string, input: { planHash: string; reason: string }, ip: string) {
    await this.assertRead(auth, type, id);
    const ctx = await this.context(auth.tenantId);
    return this.account.run(
      auth.tenantId,
      async (tx) => {
        const p = await this.build(tx, auth, 'record', [{ type, id }]);
        const plan = this.check(p.plan(), input.planHash);
        const reason = input.reason || serverText(ctx.locale, 'd_chainCancel', { number: plan.steps[plan.steps.length - 1]?.number ?? '' });
        const warnings = await this.execute(tx, auth, plan.steps, reason, ip, ctx, 'record');
        await this.audit.log(tx, {
          tenantId: auth.tenantId,
          userId: auth.userId,
          action: 'chain.run',
          entityType: type,
          entityId: id,
          after: { reason: input.reason, steps: plan.steps.map((s) => ({ type: s.type, id: s.id, number: s.number, action: s.action })) },
          ip,
        });
        return { ok: true, steps: plan.steps.length, warnings };
      },
      120_000,
    );
  }

  // ---------- Test verisi toplu temizliği (Yönetim > Veri temizliği) ----------

  private roots(s: CleanupSelection) {
    return [
      ...s.customerIds.map((id) => ({ type: 'customer' as const, id })),
      ...s.workOrderIds.map((id) => ({ type: 'work_order' as const, id })),
      ...s.quoteIds.map((id) => ({ type: 'quote' as const, id })),
      ...s.faultIds.map((id) => ({ type: 'fault' as const, id })),
    ];
  }

  cleanupPreview(auth: AuthContext, selection: CleanupSelection): Promise<CleanupPreview> {
    return this.prisma.tx(
      auth.tenantId,
      async (tx) => {
        const p = await this.build(tx, auth, 'cleanup', this.roots(selection));
        return this.withSummary(p.plan());
      },
      { timeoutMs: 60_000 },
    );
  }

  async cleanupRun(auth: AuthContext, selection: CleanupSelection, input: { planHash: string; reason: string; password: string; totp?: string; backupRequestId?: string }, ip: string) {
    // guvenlik-24: yüzlerce kaydı birden iptal edip gizleyen işlem şifre (+ iki adımlı kod) ister. Yedek sistemi kuruluysa
    // hemen önce alınmış yeni yedek (`POST …/backup`) olmadan başlamaz (yanlış temizlik geri alınabilsin); istek anahtarı
    // olmayan eski kurulumda son 26 saatin gece yedeği aranır. İki adımlı kod yedek istenirken doğrulandıysa (kod yedek
    // sürerken eskir) yeniden sorulmaz; şifre her seferinde sorulur.
    const preBackup = this.backups.readyPreBackup(auth, input.backupRequestId);
    await this.backups.assertReauth(auth, input.password, input.totp, { totpDone: !!preBackup });
    if (this.backups.canRequestBackup() ? !preBackup : this.backups.installed() && this.backups.isStale()) throw Errors.conflict('CLEANUP_NEEDS_BACKUP');
    const ctx = await this.context(auth.tenantId);
    const done = await this.account.run(
      auth.tenantId,
      async (tx) => {
        const p = await this.build(tx, auth, 'cleanup', this.roots(selection));
        const plan = this.check(p.plan(), input.planHash);
        const reason = input.reason || serverText(ctx.locale, 'd_testCleanup');
        const warnings = await this.execute(tx, auth, plan.steps, reason, ip, ctx, 'cleanup');
        const summary = this.withSummary(plan).summary;
        await this.audit.log(tx, {
          tenantId: auth.tenantId,
          userId: auth.userId,
          action: 'data_cleanup.run',
          entityType: 'tenant',
          entityId: auth.tenantId,
          after: { reason: input.reason, selection, summary, backupId: preBackup, steps: plan.steps.map((s) => ({ type: s.type, id: s.id, number: s.number, action: s.action })) },
          ip,
        });
        return { ok: true, steps: plan.steps.length, summary, warnings };
      },
      300_000,
    );
    if (input.backupRequestId) this.backups.consumePreBackup(input.backupRequestId);
    return done;
  }

  private withSummary(plan: ChainPlan): CleanupPreview {
    const byType: Partial<Record<ChainNodeType, number>> = {};
    for (const s of plan.steps) byType[s.type] = (byType[s.type] ?? 0) + 1;
    return {
      ...plan,
      summary: { byType, stockLines: plan.steps.reduce((n, s) => n + (s.stock?.length ?? 0), 0), moneyLines: plan.steps.filter((s) => s.action === 'REVERSE_HIDE' && (s.type === 'account_entry' || s.type === 'payment')).length },
    };
  }

  // ---------- Ortak ----------

  private async context(tenantId: string) {
    const [{ allowNegative }, locale] = await Promise.all([this.settings.stockSettings(tenantId), this.account.locale(tenantId)]);
    return { allowNegative, locale };
  }

  /** İmza farklıysa (arada bir halka değişti) 409; geri alınamayan halka 409; eksik izin 403 (hangi izin eksik). */
  private check(plan: ChainPlan, hash: string) {
    if (plan.planHash !== hash) throw Errors.conflict('CHAIN_PLAN_CHANGED');
    if (plan.blockers.length) throw new AppError(HttpStatus.CONFLICT, 'CHAIN_BLOCKED', { meta: { blockers: plan.blockers.map((b) => ({ type: b.type, number: b.number, code: b.code })) } });
    if (plan.missingPermissions.length) throw new AppError(HttpStatus.FORBIDDEN, 'CHAIN_PERMISSION_MISSING', { meta: { permissions: plan.missingPermissions } });
    if (!plan.steps.length) throw Errors.conflict('CHAIN_NOTHING_TO_DO');
    return plan;
  }

  private async execute(tx: Tx, auth: AuthContext, steps: ChainStep[], reason: string, ip: string, ctx: { allowNegative: boolean; locale: string }, mode: Mode) {
    const warnings = new Set<string>();
    const today = istanbulDate();
    for (const s of steps) {
      const closed = s.action === 'HIDE_CLOSED' && mode === 'cleanup';
      const opts = { chain: true, closed };
      // Önceki bir adım bu kaydı birlikte gizlediyse (ör. parça talebiyle teklifi) adım tamamlanmış sayılır.
      if (await this.alreadyHidden(tx, s)) continue;
      switch (s.type) {
        case 'quote':
          await this.quotes.deleteInTx(tx, auth, s.id, reason, ip, { chain: true });
          break;
        case 'work_order':
          await this.workOrders.deleteInTx(tx, auth, s.id, reason, ip, opts);
          break;
        case 'part_request':
          await this.partRequests.deleteInTx(tx, auth, s.id, reason, ip, opts);
          break;
        case 'fault':
          await this.faults.deleteInTx(tx, auth, s.id, reason, ip, opts);
          break;
        case 'maintenance':
          await this.maintenance.deleteInTx(tx, auth, s.id, reason, ip, opts);
          break;
        case 'stock_movement':
          await this.stock.deleteInTx(tx, auth, s.id, reason, ip, ctx.allowNegative, { chain: true });
          break;
        case 'account_entry': {
          const r = await this.account.deleteEntryInTx(tx, auth, ctx.locale, s.id, reason, ip, { chain: true });
          if (r.warning) warnings.add(r.warning);
          break;
        }
        case 'payment':
          await this.payments.deleteInTx(tx, auth, ctx.locale, s.id, reason, ip, { chain: true });
          break;
        case 'contract': {
          const c = await tx.contract.findUniqueOrThrow({ where: { id: s.id }, select: { startDate: true } });
          const start = c.startDate.toISOString().slice(0, 10);
          await this.contracts.terminateInTx(tx, auth, s.id, { date: start > today ? start : today, reason: reason.length >= 3 ? reason : serverText(ctx.locale, 'd_chainCancel', { number: s.number }) }, ip);
          break;
        }
        case 'customer':
          await this.customers.archiveInTx(tx, auth, s.id, ip);
          break;
      }
    }
    return [...warnings];
  }

  private async alreadyHidden(tx: Tx, s: ChainStep) {
    if (s.type === 'quote') return Boolean((await tx.quote.findUnique({ where: { id: s.id }, select: { deletedAt: true } }))?.deletedAt) || !(await tx.quote.count({ where: { id: s.id } }));
    if (s.type === 'part_request') return Boolean((await tx.faultPartRequest.findUnique({ where: { id: s.id }, select: { deletedAt: true } }))?.deletedAt);
    return false;
  }
}
