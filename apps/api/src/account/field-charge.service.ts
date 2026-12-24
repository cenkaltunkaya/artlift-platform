import { Injectable } from '@nestjs/common';
import { calculateCharge, istanbulDate, type FieldChargeStatus, type FieldPart } from '@artlift/shared';
import { AuditService } from '../audit/audit.service.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { contractPriceOn } from '../contracts/common.js';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { SettingsService } from '../settings/settings.service.js';
import { addDaysIso, autoAllocate, D, lockCustomer, money, postEntry, serverText, todayIso, ZERO } from './ledger.js';
import { entryView } from './account.service.js';

export type FieldChargeLine = { kind: 'PART' | 'SERVICE'; materialId: string | null; name: string; quantity: number; unit: string | null };
const REF_FIELD_CHARGE = 'FIELD_CHARGE';

/** Onaylı teklifin kapsadığı miktar düşülür: kalan (teklifsiz) kısım ofisin kuyruğuna girer. */
export function unbilledParts(parts: FieldPart[], covered: { materialId: string | null; name: string; quantity: number }[]): FieldChargeLine[] {
  const key = (p: { materialId?: string | null; name: string }) => p.materialId ?? `ad:${p.name.trim().toLocaleLowerCase('tr')}`;
  const left = new Map<string, number>();
  for (const c of covered) left.set(key(c), (left.get(key(c)) ?? 0) + c.quantity);
  const out: FieldChargeLine[] = [];
  for (const p of parts) {
    const k = key(p);
    const cover = Math.min(left.get(k) ?? 0, p.quantity);
    if (cover > 0) left.set(k, (left.get(k) ?? 0) - cover);
    const q = Math.round((p.quantity - cover) * 1000) / 1000;
    if (q > 0) out.push({ kind: 'PART', materialId: p.materialId ?? null, name: p.name, quantity: q, unit: p.unit ?? null });
  }
  return out;
}

/**
 * Denetim 24.12.2026 (urun-01). Sahada teklifsiz kullanılan parça ve sözleşme dışı arıza servisi ofisin "faturalanacak"
 * kuyruğuna düşer; borç yalnız ofisin kararıyla yazılır. Satırlarda fiyat tutulmaz; teknisyen bu uçlara erişemez.
 */
@Injectable()
export class FieldChargeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  /** Form tamamlanırken, aynı işlemde. Form başına tek satır (tekrar gönderim ikinci satır yazmaz). */
  async queueTx(
    tx: Tx,
    i: { tenantId: string; refType: 'FAULT' | 'MAINTENANCE'; refId: string; refNumber: string | null; elevatorId: string; technicianId: string; parts: FieldPart[]; covered?: { materialId: string | null; name: string; quantity: number }[]; hasQuote?: boolean; at: Date; locale: string },
  ) {
    const lines = unbilledParts(i.parts, i.covered ?? []);
    // Sözleşmesi olmayan asansörde kapatılan arıza: servis ücreti satırı (teklifle yürüyen arızada ücret teklifin içindedir).
    if (i.refType === 'FAULT' && !i.hasQuote && !(await contractPriceOn(tx, i.elevatorId, istanbulDate(i.at))))
      lines.unshift({ kind: 'SERVICE', materialId: null, name: serverText(i.locale, 'd_fieldService'), quantity: 1, unit: null });
    if (!lines.length) return null;
    const e = await tx.elevator.findUnique({ where: { id: i.elevatorId }, select: { buildingId: true, building: { select: { customerId: true } } } });
    if (!e) return null;
    if (await tx.fieldCharge.count({ where: { refType: i.refType, refId: i.refId } })) return null;
    return tx.fieldCharge.create({
      data: { tenantId: i.tenantId, refType: i.refType, refId: i.refId, refNumber: i.refNumber ?? '', customerId: e.building.customerId, buildingId: e.buildingId, elevatorId: i.elevatorId, technicianId: i.technicianId, lines: lines as unknown as Prisma.InputJsonValue },
    });
  }

  async list(auth: AuthContext, status: FieldChargeStatus) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.fieldCharge.findMany({ where: { status }, orderBy: [{ createdAt: status === 'PENDING' ? 'asc' : 'desc' }, { id: 'asc' }], take: 300, include: { customer: { select: { id: true, name: true, status: true } } } });
      const count = status === 'PENDING' ? await tx.fieldCharge.count({ where: { status: 'PENDING' } }) : rows.length;
      const all = rows.flatMap((r) => r.lines as unknown as FieldChargeLine[]);
      const matIds = [...new Set(all.map((l) => l.materialId).filter((x): x is string => !!x))];
      const mats = new Map((matIds.length ? await tx.material.findMany({ where: { id: { in: matIds } }, select: { id: true, code: true, salePrice: true, vatRate: true } }) : []).map((m) => [m.id, m]));
      const elevators = new Map((await tx.elevator.findMany({ where: { id: { in: rows.map((r) => r.elevatorId) } }, select: { id: true, code: true, name: true, building: { select: { id: true, name: true } } } })).map((e) => [e.id, e]));
      const userIds = [...new Set(rows.flatMap((r) => [r.technicianId, r.decidedById]).filter((x): x is string => !!x))];
      const users = new Map((userIds.length ? await tx.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true } }) : []).map((u) => [u.id, u]));
      const entryIds = rows.map((r) => r.accountEntryId).filter((x): x is string => !!x);
      const entries = new Map((entryIds.length ? await tx.accountEntry.findMany({ where: { id: { in: entryIds } }, select: { id: true, number: true, totalAmount: true } }) : []).map((e) => [e.id, e]));
      return {
        count,
        rows: rows.map((r) => {
          const el = elevators.get(r.elevatorId);
          const en = r.accountEntryId ? entries.get(r.accountEntryId) : null;
          return {
            id: r.id,
            refType: r.refType,
            refId: r.refId,
            refNumber: r.refNumber,
            status: r.status,
            createdAt: r.createdAt,
            customer: { id: r.customer.id, name: r.customer.name },
            building: el ? { id: el.building.id, name: el.building.name } : null,
            elevator: el ? { id: el.id, code: el.code, name: el.name } : null,
            technician: r.technicianId ? (users.get(r.technicianId) ?? null) : null,
            // Öneri fiyat yalnız ofise (account.read) gider; kayıtta saklanmaz.
            lines: (r.lines as unknown as FieldChargeLine[]).map((l) => {
              const m = l.materialId ? mats.get(l.materialId) : null;
              return { ...l, code: m?.code ?? null, suggestedPrice: money(m?.salePrice ?? null), suggestedVatRate: m?.vatRate ? m.vatRate.toFixed(2) : null };
            }),
            decidedAt: r.decidedAt,
            decidedBy: r.decidedById ? (users.get(r.decidedById) ?? null) : null,
            note: r.note,
            entry: en ? { id: en.id, number: en.number, total: money(en.totalAmount) } : null,
          };
        }),
      };
    });
  }

  async charge(auth: AuthContext, id: string, input: { prices: string[]; vatRate: string; note: string }, ip: string) {
    const locale = (await this.settings.get(auth.tenantId)).defaultLocale;
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const fc = await tx.fieldCharge.findUnique({ where: { id }, include: { customer: true } });
      if (!fc) throw Errors.notFound();
      if (fc.status !== 'PENDING') throw Errors.conflict('FIELD_CHARGE_DECIDED');
      if (fc.customer.status !== 'ACTIVE') throw Errors.conflict('CUSTOMER_IS_PROSPECT');
      const lines = fc.lines as unknown as FieldChargeLine[];
      if (input.prices.length !== lines.length) throw Errors.badRequest('FIELD_CHARGE_PRICE_COUNT');
      let net = ZERO;
      lines.forEach((l, i) => {
        net = net.plus(D(input.prices[i]!).times(D(l.quantity)).toDecimalPlaces(2));
      });
      if (net.lte(ZERO)) throw Errors.badRequest('AMOUNT_POSITIVE');
      await lockCustomer(tx, fc.customerId);
      // Koşullu yazım: aynı anda iki karar verilirse yalnız biri yazar.
      const { count } = await tx.fieldCharge.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'CHARGED', decidedById: auth.userId, decidedAt: new Date(), note: input.note, version: { increment: 1 } } });
      if (!count) throw Errors.conflict('FIELD_CHARGE_DECIDED');
      const t = calculateCharge({ amount: net.toFixed(2), vatRate: input.vatRate, addVat: true, withholdingTenths: fc.customer.defaultWithholdingTenths });
      const entryDate = todayIso();
      const description = serverText(locale, fc.refType === 'FAULT' ? 'd_fieldChargeFault' : 'd_fieldChargeMaintenance', {
        number: fc.refNumber,
        items: lines.filter((_, i) => D(input.prices[i]!).gt(ZERO)).map((l) => (l.kind === 'SERVICE' ? l.name : `${l.name} × ${l.quantity}`)).join(', '),
      });
      const e = await postEntry(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        customerId: fc.customerId,
        buildingId: fc.buildingId,
        elevatorId: fc.elevatorId,
        entryDate,
        dueDate: addDaysIso(entryDate, fc.customer.paymentTermDays),
        kind: 'MANUAL_DEBIT',
        direction: 'DEBIT',
        net: t.net,
        vat: t.vat,
        withholding: t.withholding,
        total: t.total,
        vatRate: t.vatRate,
        withholdingTenths: t.withholdingTenths,
        description,
        refType: REF_FIELD_CHARGE,
        refId: fc.id,
        invoiceStatus: 'TO_INVOICE',
        reason: input.note,
      });
      await tx.fieldCharge.update({ where: { id }, data: { accountEntryId: e.id } });
      await autoAllocate(tx, auth.tenantId, fc.customerId);
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'account.field_charge',
        entityType: 'field_charge',
        entityId: id,
        before: { status: 'PENDING' },
        after: { status: 'CHARGED', refType: fc.refType, refNumber: fc.refNumber, entry: e.number, net: t.net, total: t.total, prices: input.prices, note: input.note },
        ip,
      });
      return { id, status: 'CHARGED' as const, entry: entryView(e) };
    });
  }

  async waive(auth: AuthContext, id: string, note: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const fc = await tx.fieldCharge.findUnique({ where: { id } });
      if (!fc) throw Errors.notFound();
      const { count } = await tx.fieldCharge.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'WAIVED', decidedById: auth.userId, decidedAt: new Date(), note, version: { increment: 1 } } });
      if (!count) throw Errors.conflict('FIELD_CHARGE_DECIDED');
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'account.field_charge_waive', entityType: 'field_charge', entityId: id, before: { status: 'PENDING' }, after: { status: 'WAIVED', refType: fc.refType, refNumber: fc.refNumber, note }, ip });
      return { id, status: 'WAIVED' as const };
    });
  }
}
