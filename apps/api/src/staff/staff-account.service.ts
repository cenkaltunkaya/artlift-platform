import { alreadyDeleted, deleteStamp, deletedInfo, notDeletable, notDeleted, RESTORE_STAMP } from '../common/deletion.js';
import { HttpStatus, Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';
import {
  addDays,
  dueForMonth,
  installmentPlan,
  isHolidayDate,
  istanbulDate,
  monthRange,
  weekdayOf,
  type advanceApproveSchema,
  type advanceCreateSchema,
  type advanceDeductionSchema,
  type advanceListSchema,
  type advancePaySchema,
  type staffLedgerEntrySchema,
  type staffOffsetSchema,
  type staffReimburseSchema,
  type staffRepaySchema,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { nextDocumentNumber } from '../db/document-sequence.js';
import { AppError, Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { notifyUsers, usersWithPermission } from '../contracts/common.js';
import { Prisma } from '../generated/prisma/client.js';
import { assertSelfOr, assertStaffUser, D, dayOrNull, dayText, fullName, money, monthDate, remember, STAFF_SEQ, staffCash, toDay, todayIso, userRef, ZERO, assertNotOwnRequest } from './common.js';

type AdvanceRow = Prisma.AdvanceGetPayload<object>;
type User = { id: string; firstName: string; lastName: string };
const nextMonth = (iso: string) => {
  const [y, m] = iso.split('-').map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};

/**
 * Avans ve personel hesabı (Aşama 12). Her personelin tek hesabı vardır (müşteri carisinden ayrı): avans borçlandırır,
 * maaştan kesinti/nakit iade borcu azaltır, iade edilecek harcamalar firmanın personele borcudur. Satırlar silinmez;
 * düzeltme ters kayıtla. Kasadan çıkan/giren para aynı işlemde kasa hareketi olarak yazılır (kasa eksiye düşmez).
 */
@Injectable()
export class StaffAccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  private async users(tx: Tx, ids: (string | null | undefined)[]) {
    const list = [...new Set(ids.filter((x): x is string => Boolean(x)))];
    return new Map((await tx.user.findMany({ where: { id: { in: list } }, ...userRef })).map((u) => [u.id, u]));
  }

  /** Avansın kalan borcu (avansa bağlı satırların toplamı). */
  private async outstanding(tx: Tx, advanceId: string) {
    const s = await tx.staffLedger.aggregate({ where: { refType: 'ADVANCE', refId: advanceId }, _sum: { amount: true } });
    return s._sum.amount ?? ZERO;
  }

  private planOf(a: AdvanceRow) {
    if (!a.firstDeductionMonth) return [];
    return installmentPlan(a.amount.toFixed(2), a.installments, dayText(a.firstDeductionMonth).slice(0, 7));
  }

  private async view(tx: Tx, a: AdvanceRow, users: Map<string, User>, manage: boolean) {
    const outstanding = a.status === 'PAID' || a.status === 'CLOSED' ? await this.outstanding(tx, a.id) : null;
    const account = manage && a.paidFromAccountId ? await tx.cashAccount.findUnique({ where: { id: a.paidFromAccountId }, select: { id: true, name: true, type: true } }) : null;
    return {
      id: a.id,
      number: a.number,
      user: users.get(a.userId) ?? null,
      amount: money(a.amount),
      currency: a.currency,
      reason: a.reason,
      installments: a.installments,
      status: a.status,
      requestedBy: users.get(a.requestedById) ?? null,
      decidedBy: a.decidedById ? (users.get(a.decidedById) ?? null) : null,
      decidedAt: a.decidedAt,
      decisionNote: a.decisionNote,
      paidAt: a.paidAt,
      paidOn: dayOrNull(a.paidOn),
      ...(manage ? { paidFromAccount: account } : {}),
      firstDeductionMonth: a.firstDeductionMonth ? dayText(a.firstDeductionMonth).slice(0, 7) : null,
      plan: this.planOf(a),
      outstanding: money(outstanding),
      closedAt: a.closedAt,
      createdAt: a.createdAt,
      version: a.version,
    };
  }

  private async openAdvanceWarning(tx: Tx, userId: string) {
    const open = await tx.advance.findMany({ where: { userId, status: { in: ['REQUESTED', 'APPROVED', 'PAID'] } }, select: { id: true, status: true } });
    for (const a of open) if (a.status !== 'PAID' || (await this.outstanding(tx, a.id)).gt(ZERO)) return true;
    return false;
  }

  /** Avans talebi (kendi; advance.manage personel adına). Açık avansı olana uyarı (engel değil). */
  async create(auth: AuthContext, input: z.output<typeof advanceCreateSchema>, ip: string) {
    const userId = input.userId && input.userId !== auth.userId ? input.userId : auth.userId;
    if (userId !== auth.userId && !auth.permissions.has('advance.manage')) throw Errors.forbidden();
    const r = await this.prisma.tx(auth.tenantId, async (tx) => {
      if (input.clientId) {
        const dup = await tx.advance.findUnique({ where: { tenantId_clientId: { tenantId: auth.tenantId, clientId: input.clientId } } });
        if (dup) return { id: dup.id, warnings: [] as string[] };
      }
      await assertStaffUser(tx, userId);
      const warnings = (await this.openAdvanceWarning(tx, userId)) ? ['OPEN_ADVANCE'] : [];
      const number = await nextDocumentNumber(tx, auth.tenantId, STAFF_SEQ.advance[0], STAFF_SEQ.advance[1]);
      const a = await tx.advance.create({ data: { tenantId: auth.tenantId, number, userId, amount: D(input.amount), reason: input.reason, installments: input.installments, requestedById: auth.userId, clientId: input.clientId ?? null } });
      const u = await tx.user.findUniqueOrThrow({ where: { id: userId }, ...userRef });
      await notifyUsers(tx, auth.tenantId, (await usersWithPermission(tx, 'advance.manage')).filter((id) => id !== userId), 'advance.requested', { advanceId: a.id, number, name: fullName(u), amount: input.amount });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'advance.request', entityType: 'advance', entityId: a.id, after: { number, userId, amount: input.amount, installments: input.installments, warnings }, ip });
      return { id: a.id, warnings };
    });
    return { ...(await this.get(auth, r.id)), warnings: r.warnings };
  }

  async get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const a = await tx.advance.findUnique({ where: { id } });
      if (!a) throw Errors.notFound();
      assertSelfOr(auth, a.userId, 'advance.manage');
      const users = await this.users(tx, [a.userId, a.requestedById, a.decidedById]);
      return { ...(await this.view(tx, a, users, auth.permissions.has('advance.manage'))), ...(await deletedInfo(tx, a)) };
    });
  }

  /** advance.manage hepsini; diğerleri yalnızca kendi avanslarını görür. */
  async list(auth: AuthContext, q: z.output<typeof advanceListSchema>) {
    const manage = auth.permissions.has('advance.manage');
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.advance.findMany({
        where: { deletedAt: null, ...(manage ? (q.userId ? { userId: q.userId } : {}) : { userId: auth.userId }), ...(q.status ? { status: q.status } : {}) },
        orderBy: [{ createdAt: 'desc' }],
        take: q.limit,
      });
      const users = await this.users(tx, rows.flatMap((a) => [a.userId, a.requestedById, a.decidedById]));
      const out = [];
      for (const a of rows) out.push(await this.view(tx, a, users, manage));
      return out;
    });
  }

  async approve(auth: AuthContext, id: string, input: z.output<typeof advanceApproveSchema>, ip: string) {
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const a = await tx.advance.findUnique({ where: { id } });
      if (!a) throw Errors.notFound();
      assertNotOwnRequest(auth, a.userId);
      const { count } = await tx.advance.updateMany({
        where: { id, status: 'REQUESTED' },
        data: { status: 'APPROVED', decidedById: auth.userId, decidedAt: new Date(), decisionNote: input.note, ...(input.installments ? { installments: input.installments } : {}), version: { increment: 1 } },
      });
      if (!count) throw Errors.conflict('ADVANCE_NOT_PENDING');
      if (a.userId !== auth.userId) await notifyUsers(tx, auth.tenantId, [a.userId], 'advance.approved', { advanceId: id, number: a.number });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'advance.approve', entityType: 'advance', entityId: id, after: { installments: input.installments ?? a.installments, note: input.note }, ip });
    });
    return this.get(auth, id);
  }

  async reject(auth: AuthContext, id: string, note: string, ip: string) {
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const a = await tx.advance.findUnique({ where: { id } });
      if (!a) throw Errors.notFound();
      assertNotOwnRequest(auth, a.userId);
      const { count } = await tx.advance.updateMany({ where: { id, status: { in: ['REQUESTED', 'APPROVED'] } }, data: { status: 'REJECTED', decidedById: auth.userId, decidedAt: new Date(), decisionNote: note, version: { increment: 1 } } });
      if (!count) throw Errors.conflict('ADVANCE_NOT_PENDING');
      if (a.userId !== auth.userId) await notifyUsers(tx, auth.tenantId, [a.userId], 'advance.rejected', { advanceId: id, number: a.number });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'advance.reject', entityType: 'advance', entityId: id, after: { note }, ip });
    });
    return this.get(auth, id);
  }

  /** Talep eden onaydan önce geri çekebilir. */
  async cancel(auth: AuthContext, id: string, ip: string) {
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const a = await tx.advance.findUnique({ where: { id } });
      if (!a) throw Errors.notFound();
      assertSelfOr(auth, a.userId, 'advance.manage');
      const { count } = await tx.advance.updateMany({ where: { id, status: 'REQUESTED' }, data: { status: 'CANCELLED', version: { increment: 1 } } });
      if (!count) throw Errors.conflict('ADVANCE_NOT_PENDING');
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'advance.cancel', entityType: 'advance', entityId: id, ip });
    });
    return this.get(auth, id);
  }

  /**
   * "Sil" (docs/01 §3): bekleyen talep bugünkü geri çekme kuralıyla iptal edilir, sonra gizlenir; iptal/reddedilmiş
   * talep yalnız gizlenir. Onaylanmış, ödenmiş ya da kapanmış avans iptal edilemediği için silinemez.
   */
  async delete(auth: AuthContext, id: string, reason: string, ip: string) {
    await this.prisma.tx(auth.tenantId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM advance WHERE id = ${id}::uuid FOR UPDATE`;
      const a = await tx.advance.findUnique({ where: { id } });
      if (!a) throw Errors.notFound();
      assertSelfOr(auth, a.userId, 'advance.manage');
      if (a.deletedAt) throw alreadyDeleted();
      if (!['REQUESTED', 'CANCELLED', 'REJECTED'].includes(a.status)) throw notDeletable();
      if (a.status === 'REQUESTED') {
        await tx.advance.update({ where: { id }, data: { status: 'CANCELLED', version: { increment: 1 } } });
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'advance.cancel', entityType: 'advance', entityId: id, ip });
      }
      await tx.advance.update({ where: { id }, data: { ...deleteStamp(auth.userId), version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'advance.delete', entityType: 'advance', entityId: id, before: { number: a.number, status: a.status }, after: { reason }, ip });
    });
    return { ok: true };
  }

  async restore(auth: AuthContext, id: string, ip: string) {
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const a = await tx.advance.findUnique({ where: { id } });
      if (!a) throw Errors.notFound();
      assertSelfOr(auth, a.userId, 'advance.manage');
      if (!a.deletedAt) throw notDeleted();
      await tx.advance.update({ where: { id }, data: { ...RESTORE_STAMP, version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'advance.restore', entityType: 'advance', entityId: id, after: { number: a.number }, ip });
    });
    return this.get(auth, id);
  }

  /** Kasa/banka hesabından para hareketi; kasa (CASH) eksiye düşmez. Personel kasası ve online hesap kullanılamaz. */
  private async cashOut(tx: Tx, auth: AuthContext, accountId: string, amount: Prisma.Decimal, kind: 'ADVANCE_OUT' | 'REIMBURSE_OUT', ref: { type: string; id: string }, movedOn: string, description: string) {
    const acc = await tx.cashAccount.findUnique({ where: { id: accountId } });
    if (!acc) throw Errors.notFound();
    if (acc.archivedAt || acc.type === 'STAFF' || acc.type === 'ONLINE') throw Errors.conflict('CASH_ACCOUNT_INVALID_TARGET');
    if (acc.type === 'CASH') {
      await tx.$queryRaw`SELECT id FROM cash_account WHERE id = ${acc.id}::uuid FOR NO KEY UPDATE`;
      const bal = (await tx.cashMovement.aggregate({ where: { cashAccountId: acc.id }, _sum: { amount: true } }))._sum.amount ?? ZERO;
      if (bal.lt(amount)) throw new AppError(HttpStatus.CONFLICT, 'CASH_ACCOUNT_INSUFFICIENT', { meta: { balance: money(bal) } });
    }
    return tx.cashMovement.create({ data: { tenantId: auth.tenantId, cashAccountId: acc.id, amount: amount.negated(), kind, refType: ref.type, refId: ref.id, movedOn: toDay(movedOn), description: description.slice(0, 300), createdById: auth.userId } });
  }

  private async cashIn(tx: Tx, auth: AuthContext, accountId: string, amount: Prisma.Decimal, ref: { type: string; id: string }, description: string) {
    const acc = await tx.cashAccount.findUnique({ where: { id: accountId } });
    if (!acc) throw Errors.notFound();
    if (acc.archivedAt || acc.type === 'STAFF' || acc.type === 'ONLINE') throw Errors.conflict('CASH_ACCOUNT_INVALID_TARGET');
    return tx.cashMovement.create({ data: { tenantId: auth.tenantId, cashAccountId: acc.id, amount, kind: 'CASH_REPAY_IN', refType: ref.type, refId: ref.id, movedOn: toDay(todayIso()), description: description.slice(0, 300), createdById: auth.userId } });
  }

  /**
   * Ödeme: seçilen kasa/bankadan çıkış hareketi + personel hesabına borç (aynı işlemde). İlk kesinti varsayılan olarak
   * ödemeden sonraki ay; taksit planı bu aydan başlar.
   */
  async pay(auth: AuthContext, id: string, input: z.output<typeof advancePaySchema>, ip: string) {
    const paidOn = input.paidOn ?? todayIso();
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const a = await tx.advance.findUnique({ where: { id } });
      if (!a) throw Errors.notFound();
      if (a.status !== 'APPROVED') throw Errors.conflict('ADVANCE_NOT_APPROVED');
      const mv = await this.cashOut(tx, auth, input.cashAccountId, a.amount, 'ADVANCE_OUT', { type: 'ADVANCE', id }, paidOn, a.number);
      await tx.staffLedger.create({ data: { tenantId: auth.tenantId, userId: a.userId, kind: 'ADVANCE', amount: a.amount, entryDate: toDay(paidOn), refType: 'ADVANCE', refId: id, cashMovementId: mv.id, reason: a.number, createdById: auth.userId } });
      const first = input.firstDeductionMonth ?? nextMonth(paidOn.slice(0, 7));
      const { count } = await tx.advance.updateMany({
        where: { id, status: 'APPROVED' },
        data: { status: 'PAID', paidFromAccountId: input.cashAccountId, paidById: auth.userId, paidAt: new Date(), paidOn: toDay(paidOn), firstDeductionMonth: monthDate(first), version: { increment: 1 } },
      });
      if (!count) throw Errors.conflict('ADVANCE_NOT_APPROVED');
      if (a.userId !== auth.userId) await notifyUsers(tx, auth.tenantId, [a.userId], 'advance.paid', { advanceId: id, number: a.number });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'advance.pay', entityType: 'advance', entityId: id, after: { amount: money(a.amount), cashAccountId: input.cashAccountId, paidOn, firstDeductionMonth: first, cashMovementId: mv.id }, ip });
    });
    return this.get(auth, id);
  }

  /**
   * Ödemeyi geri al (denetim 24.12.2026, backend-para-14; advance.manage, gerekçeli): yanlış ödenen avans (tutar, kişi ya
   * da kasa yanlış) yeniden "onaylandı" olur. Para ödendiği kasaya/bankaya geri yazılır, personel hesabındaki borç satırı
   * ters kayıtla kapanır. Avansa kesinti, nakit iade ya da mahsup işlendiyse önce onlar geri alınmalıdır (409).
   */
  async unpay(auth: AuthContext, id: string, reason: string, ip: string) {
    await this.prisma.tx(auth.tenantId, (tx) => this.unpayTx(tx, auth, id, reason, ip));
    return this.get(auth, id);
  }

  private async unpayTx(tx: Tx, auth: AuthContext, id: string, reason: string, ip: string) {
    await tx.$queryRaw`SELECT id FROM advance WHERE id = ${id}::uuid FOR UPDATE`;
    const a = await tx.advance.findUnique({ where: { id } });
    if (!a) throw Errors.notFound();
    if (a.status !== 'PAID' || !a.paidFromAccountId) throw Errors.conflict('ADVANCE_NOT_PAID');
    const rows = await tx.staffLedger.findMany({ where: { refType: 'ADVANCE', refId: id, reversedById: null, kind: { not: 'REVERSAL' } } });
    const paid = rows.find((r) => r.kind === 'ADVANCE');
    if (!paid) throw Errors.conflict('ADVANCE_NOT_PAID');
    if (rows.some((r) => r.kind !== 'ADVANCE')) throw Errors.conflict('ADVANCE_HAS_MOVEMENTS');
    const today = toDay(todayIso());
    const rev = await tx.staffLedger.create({ data: { tenantId: auth.tenantId, userId: a.userId, kind: 'REVERSAL', amount: paid.amount.negated(), entryDate: today, refType: 'ADVANCE', refId: id, reason, createdById: auth.userId } });
    await tx.staffLedger.update({ where: { id: paid.id }, data: { reversedById: rev.id } });
    const mv = await tx.cashMovement.create({ data: { tenantId: auth.tenantId, cashAccountId: a.paidFromAccountId, amount: a.amount, kind: 'REVERSAL', refType: 'ADVANCE', refId: id, movedOn: today, description: `${a.number} – ${reason}`.slice(0, 300), createdById: auth.userId } });
    await tx.advance.update({ where: { id }, data: { status: 'APPROVED', paidFromAccountId: null, paidById: null, paidAt: null, paidOn: null, firstDeductionMonth: null, version: { increment: 1 } } });
    await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'advance.unpay', entityType: 'advance', entityId: id, before: { number: a.number, status: 'PAID', amount: money(a.amount), cashAccountId: a.paidFromAccountId }, after: { status: 'APPROVED', reason, reversal: rev.id, cashMovementId: mv.id }, ip });
    return { id: rev.id };
  }

  private async closeIfPaidOff(tx: Tx, advanceId: string) {
    const out = await this.outstanding(tx, advanceId);
    if (out.lte(ZERO)) await tx.advance.updateMany({ where: { id: advanceId, status: 'PAID' }, data: { status: 'CLOSED', closedAt: new Date(), version: { increment: 1 } } });
    else await tx.advance.updateMany({ where: { id: advanceId, status: 'CLOSED' }, data: { status: 'PAID', closedAt: null, version: { increment: 1 } } });
  }

  /** "Bu ay maaştan düşülecekler" (taksit planından; gecikenler eklenir, erken iadeler düşer). */
  async deductions(auth: AuthContext, month: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => this.deductionRows(tx, month));
  }

  private async deductionRows(tx: Tx, month: string) {
    const rows = await tx.advance.findMany({ where: { status: { in: ['PAID', 'CLOSED'] }, firstDeductionMonth: { lte: monthDate(month) } }, orderBy: [{ paidAt: 'asc' }] });
    const users = await this.users(tx, rows.map((a) => a.userId));
    const items = [];
    let total = ZERO;
    for (const a of rows) {
      const out = await this.outstanding(tx, a.id);
      const done = await tx.staffLedger.aggregate({ where: { kind: 'DEDUCTION', refId: a.id, period: monthDate(month), reversedById: null }, _sum: { amount: true } });
      const deducted = (done._sum.amount ?? ZERO).negated();
      if (a.status === 'CLOSED' && deducted.isZero()) continue;
      const plan = this.planOf(a);
      const reduced = a.amount.minus(out);
      const due = D(dueForMonth(plan, month, reduced.toFixed(2), out.toFixed(2)));
      const installment = plan.find((p) => p.month === month)?.amount ?? '0.00';
      if (due.isZero() && deducted.isZero()) continue;
      total = total.plus(due);
      items.push({ advanceId: a.id, number: a.number, user: users.get(a.userId) ?? null, installment, due: money(due), deducted: money(deducted), outstanding: money(out), status: deducted.gt(ZERO) && due.isZero() ? 'DONE' : 'PENDING' });
    }
    return { month, total: money(total), items };
  }

  /** "Maaştan düşüldü" (maaş ödendikten sonra ofis işler): personel borcu azalır; aynı ay iki kez işlenmez. */
  async deduct(auth: AuthContext, id: string, input: z.output<typeof advanceDeductionSchema>, ip: string) {
    await this.prisma.tx(auth.tenantId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM advance WHERE id = ${id}::uuid FOR UPDATE`;
      const a = await tx.advance.findUnique({ where: { id } });
      if (!a) throw Errors.notFound();
      if (a.status !== 'PAID') throw Errors.conflict('ADVANCE_NOT_PAID');
      if (await tx.staffLedger.count({ where: { kind: 'DEDUCTION', refId: id, period: monthDate(input.month), reversedById: null } })) throw Errors.conflict('DEDUCTION_EXISTS');
      const out = await this.outstanding(tx, id);
      const due = D(dueForMonth(this.planOf(a), input.month, a.amount.minus(out).toFixed(2), out.toFixed(2)));
      const amount = input.amount ? D(input.amount) : due;
      if (amount.lte(ZERO)) throw Errors.conflict('NOTHING_DUE');
      if (amount.gt(out)) throw Errors.badRequest('AMOUNT_EXCEEDS_DEBT', { outstanding: money(out) });
      const row = await tx.staffLedger.create({ data: { tenantId: auth.tenantId, userId: a.userId, kind: 'DEDUCTION', amount: amount.negated(), entryDate: toDay(todayIso()), refType: 'ADVANCE', refId: id, period: monthDate(input.month), reason: `${a.number} ${input.month}`, createdById: auth.userId } });
      await this.closeIfPaidOff(tx, id);
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'advance.deduct', entityType: 'advance', entityId: id, after: { month: input.month, amount: money(amount), ledgerId: row.id }, ip });
    });
    return this.get(auth, id);
  }

  // ---------- Personel hesabı ----------

  /** Hesap özeti: avans borcu, iade bekleyen harcama (firmanın borcu), diğer, personel kasasındaki para. */
  async account(auth: AuthContext, userId: string) {
    assertSelfOr(auth, userId, 'advance.manage', 'expense.approve');
    const manage = auth.permissions.has('advance.manage') || auth.permissions.has('expense.approve');
    return this.prisma.tx(auth.tenantId, async (tx) => {
      if (!(await tx.user.count({ where: { id: userId, roleAssignments: { some: { role: { side: 'COMPANY' } } } } }))) throw Errors.notFound();
      const rows = await tx.staffLedger.findMany({ where: { userId }, orderBy: [{ entryDate: 'desc' }, { createdAt: 'desc' }], take: 300 });
      const all = await tx.staffLedger.groupBy({ by: ['refType'], where: { userId }, _sum: { amount: true } });
      let advanceDebt = ZERO;
      let other = ZERO;
      for (const g of all) (g.refType === 'ADVANCE' ? (advanceDebt = advanceDebt.plus(g._sum.amount ?? ZERO)) : (other = other.plus(g._sum.amount ?? ZERO)));
      const cash = await staffCash(tx, userId);
      const pendingExpenses = await tx.expense.aggregate({ where: { userId, status: 'SUBMITTED' }, _sum: { amount: true }, _count: { _all: true } });
      const users = await this.users(tx, rows.map((r) => r.createdById));
      return {
        userId,
        balance: money(advanceDebt.plus(other)),
        advanceDebt: money(advanceDebt),
        /** Firmanın personele borcu (onaylı, iade edilmemiş harcamalar) */
        owedToStaff: money(other.lt(ZERO) ? other.negated() : ZERO),
        otherDebt: money(other.gt(ZERO) ? other : ZERO),
        pendingExpenses: { count: pendingExpenses._count._all, total: money(pendingExpenses._sum.amount ?? ZERO) },
        staffCash: cash ? money(cash.balance) : '0.00',
        entries: rows.map((r) => ({
          id: r.id,
          kind: r.kind,
          amount: money(r.amount),
          entryDate: dayText(r.entryDate),
          refType: r.refType,
          refId: r.refId,
          period: r.period ? dayText(r.period).slice(0, 7) : null,
          reason: r.reason,
          reversed: Boolean(r.reversedById),
          ...(manage ? { createdBy: r.createdById ? (users.get(r.createdById) ?? null) : null } : {}),
          createdAt: r.createdAt,
        })),
      };
    });
  }

  /** Personel hesapları listesi (advance.manage). */
  async accounts(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const sums = await tx.staffLedger.groupBy({ by: ['userId', 'refType'], _sum: { amount: true } });
      const by = new Map<string, { adv: Prisma.Decimal; other: Prisma.Decimal }>();
      for (const s of sums) {
        const cur = by.get(s.userId) ?? { adv: ZERO, other: ZERO };
        if (s.refType === 'ADVANCE') cur.adv = cur.adv.plus(s._sum.amount ?? ZERO);
        else cur.other = cur.other.plus(s._sum.amount ?? ZERO);
        by.set(s.userId, cur);
      }
      const users = await this.users(tx, [...by.keys()]);
      return [...by.entries()].map(([userId, v]) => ({ user: users.get(userId) ?? null, advanceDebt: money(v.adv), owedToStaff: money(v.other.lt(ZERO) ? v.other.negated() : ZERO), otherDebt: money(v.other.gt(ZERO) ? v.other : ZERO), balance: money(v.adv.plus(v.other)) }));
    });
  }

  private async otherBucket(tx: Tx, userId: string) {
    const s = await tx.staffLedger.aggregate({ where: { userId, OR: [{ refType: null }, { refType: { not: 'ADVANCE' } }] }, _sum: { amount: true } });
    return s._sum.amount ?? ZERO;
  }

  /** Harcama iadesi (expense.approve): kasadan personele ödeme; firmanın borcu azalır. */
  async reimburse(auth: AuthContext, userId: string, input: z.output<typeof staffReimburseSchema>, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      await assertStaffUser(tx, userId, { allowArchived: true });
      await tx.$queryRaw`SELECT id FROM app_user WHERE id = ${userId}::uuid FOR NO KEY UPDATE`;
      const owed = (await this.otherBucket(tx, userId)).negated();
      const amount = D(input.amount);
      if (amount.gt(owed)) throw Errors.badRequest('AMOUNT_EXCEEDS_DEBT', { outstanding: money(owed.lt(ZERO) ? ZERO : owed) });
      const id = uuidv7();
      const mv = await this.cashOut(tx, auth, input.cashAccountId, amount, 'REIMBURSE_OUT', { type: 'STAFF_LEDGER', id }, todayIso(), input.note || 'REIMBURSE');
      await tx.staffLedger.create({ data: { id, tenantId: auth.tenantId, userId, kind: 'REIMBURSED', amount, entryDate: toDay(todayIso()), cashMovementId: mv.id, reason: input.note, createdById: auth.userId } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'staff_account.reimburse', entityType: 'staff_ledger', entityId: id, after: { userId, amount: money(amount), cashAccountId: input.cashAccountId }, ip });
      return { id };
    });
  }

  /** Avansın nakit iadesi (advance.manage): kasaya giriş; avans borcu azalır. */
  async repay(auth: AuthContext, userId: string, input: z.output<typeof staffRepaySchema>, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      await assertStaffUser(tx, userId, { allowArchived: true });
      const amount = D(input.amount);
      if (input.advanceId) {
        await tx.$queryRaw`SELECT id FROM advance WHERE id = ${input.advanceId}::uuid FOR UPDATE`;
        const a = await tx.advance.findUnique({ where: { id: input.advanceId } });
        if (!a || a.userId !== userId) throw Errors.notFound();
        const out = await this.outstanding(tx, a.id);
        if (amount.gt(out)) throw Errors.badRequest('AMOUNT_EXCEEDS_DEBT', { outstanding: money(out) });
      }
      const id = uuidv7();
      const mv = await this.cashIn(tx, auth, input.cashAccountId, amount, { type: 'STAFF_LEDGER', id }, input.note || 'REPAY');
      await tx.staffLedger.create({ data: { id, tenantId: auth.tenantId, userId, kind: 'CASH_REPAY', amount: amount.negated(), entryDate: toDay(todayIso()), refType: input.advanceId ? 'ADVANCE' : null, refId: input.advanceId ?? null, cashMovementId: mv.id, reason: input.note, createdById: auth.userId } });
      if (input.advanceId) await this.closeIfPaidOff(tx, input.advanceId);
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'staff_account.repay', entityType: 'staff_ledger', entityId: id, after: { userId, amount: money(amount), advanceId: input.advanceId ?? null }, ip });
      return { id };
    });
  }

  /** Mahsup (advance.manage): iade edilecek harcama avans borcundan düşülür (iki satır, para hareketi yok). */
  async offset(auth: AuthContext, userId: string, input: z.output<typeof staffOffsetSchema>, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM advance WHERE id = ${input.advanceId}::uuid FOR UPDATE`;
      const a = await tx.advance.findUnique({ where: { id: input.advanceId } });
      if (!a || a.userId !== userId) throw Errors.notFound();
      const amount = D(input.amount);
      const out = await this.outstanding(tx, a.id);
      const owed = (await this.otherBucket(tx, userId)).negated();
      if (amount.gt(out) || amount.gt(owed)) throw Errors.badRequest('AMOUNT_EXCEEDS_DEBT', { outstanding: money(out), owed: money(owed) });
      const today = toDay(todayIso());
      await tx.staffLedger.create({ data: { tenantId: auth.tenantId, userId, kind: 'OFFSET', amount: amount.negated(), entryDate: today, refType: 'ADVANCE', refId: a.id, reason: a.number, createdById: auth.userId } });
      await tx.staffLedger.create({ data: { tenantId: auth.tenantId, userId, kind: 'OFFSET', amount, entryDate: today, refType: 'EXPENSE_OFFSET', refId: a.id, reason: a.number, createdById: auth.userId } });
      await this.closeIfPaidOff(tx, a.id);
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'staff_account.offset', entityType: 'advance', entityId: a.id, after: { amount: money(amount) }, ip });
      return { ok: true };
    });
  }

  /** Gerekçeli borç/alacak (advance.manage): zimmet hasarı/kaybı bedeli veya düzeltme. */
  async addEntry(auth: AuthContext, userId: string, input: z.output<typeof staffLedgerEntrySchema>, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      await assertStaffUser(tx, userId, { allowArchived: true });
      if (input.assetAssignmentId) {
        const asg = await tx.assetAssignment.findUnique({ where: { id: input.assetAssignmentId }, select: { userId: true } });
        if (!asg || asg.userId !== userId) throw Errors.notFound();
      }
      const row = await tx.staffLedger.create({
        data: { tenantId: auth.tenantId, userId, kind: input.kind, amount: D(input.amount), entryDate: toDay(todayIso()), refType: input.assetAssignmentId ? 'ASSET_ASSIGNMENT' : null, refId: input.assetAssignmentId ?? null, reason: input.reason, createdById: auth.userId },
      });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'staff_account.entry', entityType: 'staff_ledger', entityId: row.id, after: { userId, kind: input.kind, amount: input.amount, reason: input.reason }, ip });
      return { id: row.id };
    });
  }

  /**
   * Ters kayıt (advance.manage): maaş kesintisi, hasar bedeli ve düzeltme satırları. Denetim backend-para-14 ile kasa
   * satırları da geri alınır: harcama iadesi (REIMBURSED) → para ödendiği kasaya geri yazılır; avansın nakit iadesi
   * (CASH_REPAY) → para kasadan geri çıkar (kasa eksiye düşmez); ödenmiş avans (ADVANCE) → "ödemeyi geri al".
   * Onaylı harcamanın alacak satırı (EXPENSE_OWED) harcamanın kendi "onayı geri al" işlemiyle düzeltilir.
   */
  async reverse(auth: AuthContext, id: string, reason: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM staff_ledger WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await tx.staffLedger.findUnique({ where: { id } });
      if (!row) throw Errors.notFound();
      if (row.reversedById) throw Errors.conflict('STAFF_LEDGER_REVERSED');
      if (row.kind === 'ADVANCE' && row.refType === 'ADVANCE' && row.refId) return this.unpayTx(tx, auth, row.refId, reason, ip);
      if (!['DEDUCTION', 'ASSET_DAMAGE', 'ADJUSTMENT', 'REIMBURSED', 'CASH_REPAY'].includes(row.kind)) throw Errors.conflict('STAFF_LEDGER_NOT_REVERSIBLE');
      let cashMovementId: string | null = null;
      if (row.kind === 'REIMBURSED' || row.kind === 'CASH_REPAY') {
        const orig = row.cashMovementId ? await tx.cashMovement.findUnique({ where: { id: row.cashMovementId } }) : null;
        if (!orig) throw Errors.conflict('STAFF_LEDGER_NOT_REVERSIBLE');
        if (row.refType === 'ADVANCE' && row.refId) await tx.$queryRaw`SELECT id FROM advance WHERE id = ${row.refId}::uuid FOR UPDATE`;
        const acc = await tx.cashAccount.findUniqueOrThrow({ where: { id: orig.cashAccountId } });
        // Nakit iadenin geri alınması kasadan çıkıştır: kasa (CASH) eksiye düşmez.
        if (orig.amount.gt(ZERO) && acc.type === 'CASH') {
          await tx.$queryRaw`SELECT id FROM cash_account WHERE id = ${acc.id}::uuid FOR NO KEY UPDATE`;
          const bal = (await tx.cashMovement.aggregate({ where: { cashAccountId: acc.id }, _sum: { amount: true } }))._sum.amount ?? ZERO;
          if (bal.lt(orig.amount)) throw new AppError(HttpStatus.CONFLICT, 'CASH_ACCOUNT_INSUFFICIENT', { meta: { balance: money(bal) } });
        }
        const mv = await tx.cashMovement.create({ data: { tenantId: auth.tenantId, cashAccountId: acc.id, amount: orig.amount.negated(), kind: 'REVERSAL', refType: 'STAFF_LEDGER', refId: row.id, movedOn: toDay(todayIso()), description: reason.slice(0, 300), createdById: auth.userId } });
        cashMovementId = mv.id;
      }
      const rev = await tx.staffLedger.create({ data: { tenantId: auth.tenantId, userId: row.userId, kind: 'REVERSAL', amount: row.amount.negated(), entryDate: toDay(todayIso()), refType: row.refType, refId: row.refId, reason, createdById: auth.userId } });
      await tx.staffLedger.update({ where: { id }, data: { reversedById: rev.id } });
      if (row.refType === 'ADVANCE' && row.refId) await this.closeIfPaidOff(tx, row.refId);
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'staff_account.reverse', entityType: 'staff_ledger', entityId: id, before: { kind: row.kind, amount: money(row.amount) }, after: { reversal: rev.id, reason, ...(cashMovementId ? { cashMovementId } : {}) }, ip });
      return { id: rev.id };
    });
  }

  // ---------- Tarama ----------

  /** Ayın son iş günü ofise "maaştan düşülecek avanslar" bildirimi (bir kez). */
  async deductionReminder(tenantId: string, now = new Date()) {
    const today = istanbulDate(now);
    const wh = await this.settings.workHours(tenantId);
    const r = monthRange(today.slice(0, 7));
    let last = r.to;
    for (let i = 0; i < 10; i++) {
      if ((wh.days[weekdayOf(last)]?.open ?? false) && !isHolidayDate(last, wh)) break;
      last = addDays(last, -1);
    }
    if (today !== last) return 0;
    return this.prisma.tx(tenantId, async (tx) => {
      const d = await this.deductionRows(tx, today.slice(0, 7));
      const pending = d.items.filter((i) => i.status === 'PENDING');
      if (!pending.length) return 0;
      if (!(await remember(tx, tenantId, 'ADV_DEDUCT', null, `${today.slice(0, 7)}-01`))) return 0;
      await notifyUsers(tx, tenantId, await usersWithPermission(tx, 'advance.manage'), 'advance.deductions_due', { month: d.month, count: pending.length, total: d.total });
      return 1;
    });
  }
}
