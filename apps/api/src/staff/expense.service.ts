import { alreadyDeleted, deleteStamp, deletedInfo, notDeletable, notDeleted, RESTORE_STAMP } from '../common/deletion.js';
import { HttpStatus, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { istanbulDate, splitCollectionCash, type expenseCreateSchema, type expenseListSchema } from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { nextDocumentNumber } from '../db/document-sequence.js';
import { AppError, Errors } from '../common/errors.js';
import { IMAGE_TYPES, matchesImageSignature, type UploadedFile } from '../common/images.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { StorageService } from '../storage/storage.service.js';
import { FILE_MAX_BYTES, PHOTO_MAX, storeUpload } from '../field/uploads.js';
import { notifyUsers, usersWithPermission } from '../contracts/common.js';
import { PaymentService } from '../account/payment.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { assertStaffUser, D, dayText, fullName, money, remember, STAFF_SEQ, toDay, todayIso, userRef, ZERO, assertNotOwnRequest } from './common.js';

type ExpenseRow = Prisma.ExpenseGetPayload<object>;
type User = { id: string; firstName: string; lastName: string };

function expenseView(e: ExpenseRow, users: Map<string, User>) {
  return {
    id: e.id,
    number: e.number,
    user: users.get(e.userId) ?? null,
    spentOn: dayText(e.spentOn),
    category: e.category,
    amount: money(e.amount),
    vatAmount: money(e.vatAmount),
    currency: e.currency,
    paymentSource: e.paymentSource,
    cashPart: money(e.cashPart),
    ownPart: money(e.ownPart),
    refType: e.refType,
    refId: e.refId,
    fileIds: e.fileIds,
    noReceipt: e.fileIds.length === 0,
    noReceiptReason: e.noReceiptReason,
    note: e.note,
    status: e.status,
    decidedBy: e.decidedById ? (users.get(e.decidedById) ?? null) : null,
    decidedAt: e.decidedAt,
    /** Reddedilen harcamada teknisyen gerekçeyi görür */
    decisionNote: e.decisionNote,
    receivedAt: e.receivedAt,
    createdAt: e.createdAt,
    version: e.version,
  };
}

/**
 * Harcama (Aşama 12): teknisyen telefondan girer (fiş fotoğrafı veya "fiş yok" gerekçesi; çevrimdışı tekrar güvenli),
 * ofis onaylar. Ödeme şekli: kendi cebinden (firma personele borçlanır), tahsilat parasından (personel kasasından düşer;
 * kasadakinden fazlası "kendi cebinden" sayılır, kayıt reddedilmez), firma kartı (yalnızca kayıt).
 */
@Injectable()
export class ExpenseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly storage: StorageService,
    private readonly payments: PaymentService,
  ) {}

  private async users(tx: Tx, ids: (string | null | undefined)[]) {
    const list = [...new Set(ids.filter((x): x is string => Boolean(x)))];
    return new Map((await tx.user.findMany({ where: { id: { in: list } }, ...userRef })).map((u) => [u.id, u]));
  }

  private async one(tx: Tx, e: ExpenseRow) {
    return { ...expenseView(e, await this.users(tx, [e.userId, e.decidedById])), ...(await deletedInfo(tx, e)) };
  }

  async create(auth: AuthContext, input: z.output<typeof expenseCreateSchema>, files: UploadedFile[], ip: string) {
    const approver = auth.permissions.has('expense.approve');
    if (!approver && !auth.permissions.has('expense.submit')) throw Errors.forbidden();
    const userId = input.userId && input.userId !== auth.userId ? input.userId : auth.userId;
    if (userId !== auth.userId && !approver) throw Errors.forbidden();
    if (files.length > PHOTO_MAX) throw Errors.badRequest('TOO_MANY_PHOTOS', { max: PHOTO_MAX });
    for (const f of files) {
      if (!IMAGE_TYPES[f.mimetype] || !matchesImageSignature(f.buffer, f.mimetype)) throw Errors.badRequest('INVALID_FILE_TYPE');
      if (f.size > FILE_MAX_BYTES) throw Errors.badRequest('FILE_TOO_LARGE');
    }
    const s = await this.settings.staffSettings(auth.tenantId);
    return this.prisma.tx(
      auth.tenantId,
      async (tx) => {
        const dup = await tx.expense.findUnique({ where: { tenantId_clientId: { tenantId: auth.tenantId, clientId: input.clientId } } });
        if (dup) {
          if (dup.userId !== userId) throw Errors.conflict('CLIENT_ID_REUSED');
          return { ...(await this.one(tx, dup)), duplicate: true };
        }
        if (!files.length && input.noReceiptReason.length < 3) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { noReceiptReason: 'errors.receipt_or_reason' } });
        if (!s.expense.categories.includes(input.category)) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { category: 'errors.invalid' } });
        if (input.spentOn > istanbulDate()) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { spentOn: 'errors.invalid_date' } });
        await assertStaffUser(tx, userId);
        if (input.refType && input.refId) {
          const found =
            input.refType === 'FAULT'
              ? await tx.fault.count({ where: { id: input.refId } })
              : input.refType === 'MAINTENANCE'
                ? await tx.maintenance.count({ where: { id: input.refId } })
                : await tx.workOrder.count({ where: { id: input.refId } });
          if (!found) throw Errors.badRequest('REF_NOT_FOUND');
        }
        const ids: string[] = [];
        for (const [i, f] of files.entries()) ids.push(await storeUpload(tx, this.storage, auth, `expenses/${userId}`, f, `fis-${i + 1}`));
        const number = await nextDocumentNumber(tx, auth.tenantId, STAFF_SEQ.expense[0], STAFF_SEQ.expense[1]);
        const e = await tx.expense.create({
          data: {
            tenantId: auth.tenantId,
            number,
            userId,
            spentOn: toDay(input.spentOn),
            category: input.category,
            amount: D(input.amount),
            vatAmount: input.vatAmount ? D(input.vatAmount) : null,
            paymentSource: input.paymentSource,
            refType: input.refType && input.refId ? input.refType : null,
            refId: input.refType && input.refId ? input.refId : null,
            fileIds: ids,
            noReceiptReason: ids.length ? '' : input.noReceiptReason,
            note: input.note,
            createdById: auth.userId,
            clientId: input.clientId,
          },
        });
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'expense.create', entityType: 'expense', entityId: e.id, after: { number, userId, amount: input.amount, paymentSource: input.paymentSource, receipt: ids.length > 0 }, ip });
        return { ...(await this.one(tx, e)), duplicate: false };
      },
      { timeoutMs: 30_000 },
    );
  }

  /** expense.approve hepsini; diğerleri yalnızca kendi harcamalarını görür. */
  async list(auth: AuthContext, q: z.output<typeof expenseListSchema>) {
    const all = auth.permissions.has('expense.approve');
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const where = {
        deletedAt: null,
        ...(all ? (q.userId ? { userId: q.userId } : {}) : { userId: auth.userId }),
        ...(q.category ? { category: q.category } : {}),
        ...(q.paymentSource ? { paymentSource: q.paymentSource } : {}),
        ...(q.refType ? { refType: q.refType } : {}),
        ...(q.refId ? { refId: q.refId } : {}),
        ...(q.from || q.to ? { spentOn: { ...(q.from ? { gte: toDay(q.from) } : {}), ...(q.to ? { lte: toDay(q.to) } : {}) } } : {}),
      };
      const listWhere = { ...where, ...(q.status ? { status: q.status } : {}) };
      const rows = await tx.expense.findMany({
        where: listWhere,
        orderBy: [{ spentOn: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        skip: q.offset,
        take: q.limit,
      });
      // Toplamlar ekrana gelen satırlardan değil, süzgece uyan TÜM kayıtlardan hesaplanır (denetim 24.12.2026, backend-para-17):
      // liste sınırı aşılsa da doğru kalır; reddedilen ve bekleyen tutar onaylananla karışmaz.
      const groups = await tx.expense.groupBy({ by: ['status'], where: listWhere, _sum: { amount: true }, _count: { _all: true } });
      const sumOf = (st: string) => groups.find((g) => g.status === st)?._sum.amount ?? ZERO;
      const count = groups.reduce((n, g) => n + g._count._all, 0);
      const users = await this.users(tx, rows.flatMap((e) => [e.userId, e.decidedById]));
      const totals = { approved: sumOf('APPROVED').toFixed(2), submitted: sumOf('SUBMITTED').toFixed(2), rejected: sumOf('REJECTED').toFixed(2) };
      return {
        items: rows.map((e) => expenseView(e, users)),
        /** Reddedilenler hariç (onaylanan + onay bekleyen). */
        total: sumOf('APPROVED').plus(sumOf('SUBMITTED')).toFixed(2),
        totals,
        count,
        hasMore: q.offset + rows.length < count,
      };
    });
  }

  async get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const e = await tx.expense.findUnique({ where: { id } });
      if (!e || (e.userId !== auth.userId && !auth.permissions.has('expense.approve'))) throw Errors.notFound();
      return this.one(tx, e);
    });
  }

  /**
   * Onay (expense.approve). Tahsilat parasından: personel kasası satır kilidiyle okunur; kasadaki kadarı kasadan düşer
   * (en eski teslim edilmemiş tahsilatlardan başlayarak), aşan kısım personelin alacağına yazılır ve ofise uyarı gider.
   */
  async approve(auth: AuthContext, id: string, note: string, ip: string) {
    await this.prisma.tx(auth.tenantId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM expense WHERE id = ${id}::uuid FOR UPDATE`;
      const e = await tx.expense.findUnique({ where: { id } });
      if (!e) throw Errors.notFound();
      assertNotOwnRequest(auth, e.userId);
      if (e.status !== 'SUBMITTED') throw Errors.conflict('EXPENSE_NOT_PENDING');
      let cashPart = ZERO;
      let ownPart = ZERO;
      if (e.paymentSource === 'OWN') ownPart = e.amount;
      if (e.paymentSource === 'COLLECTION_CASH') {
        const acc = await this.payments.ensureStaffAccount(tx, auth.tenantId, e.userId);
        await tx.$queryRaw`SELECT id FROM cash_account WHERE id = ${acc.id}::uuid FOR NO KEY UPDATE`;
        const bal = (await tx.cashMovement.aggregate({ where: { cashAccountId: acc.id }, _sum: { amount: true } }))._sum.amount ?? ZERO;
        const split = splitCollectionCash(e.amount.toFixed(2), bal.toFixed(2));
        cashPart = D(split.cashPart);
        ownPart = D(split.ownPart);
        if (cashPart.gt(ZERO)) {
          await tx.cashMovement.create({ data: { tenantId: auth.tenantId, cashAccountId: acc.id, amount: cashPart.negated(), kind: 'EXPENSE', refType: 'EXPENSE', refId: e.id, movedOn: toDay(todayIso()), description: e.number, createdById: auth.userId } });
          await this.consumePayments(tx, acc.id, cashPart, auth.userId);
        }
        if (ownPart.gt(ZERO)) {
          const u = await tx.user.findUniqueOrThrow({ where: { id: e.userId }, ...userRef });
          const office = await usersWithPermission(tx, 'expense.approve');
          await notifyUsers(tx, auth.tenantId, office, 'expense.over_cash', { expenseId: e.id, number: e.number, name: fullName(u), amount: money(e.amount), cashPart: money(cashPart), ownPart: money(ownPart) });
        }
      }
      if (ownPart.gt(ZERO))
        await tx.staffLedger.create({ data: { tenantId: auth.tenantId, userId: e.userId, kind: 'EXPENSE_OWED', amount: ownPart.negated(), entryDate: e.spentOn, refType: 'EXPENSE', refId: e.id, reason: e.number, createdById: auth.userId } });
      await tx.expense.update({ where: { id }, data: { status: 'APPROVED', decidedById: auth.userId, decidedAt: new Date(), decisionNote: note, cashPart, ownPart, version: { increment: 1 } } });
      if (e.userId !== auth.userId) await notifyUsers(tx, auth.tenantId, [e.userId], 'expense.approved', { expenseId: e.id, number: e.number });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'expense.approve', entityType: 'expense', entityId: id, after: { number: e.number, paymentSource: e.paymentSource, cashPart: money(cashPart), ownPart: money(ownPart), note }, ip });
    });
    return this.get(auth, id);
  }

  /**
   * Tahsilat parasından harcanan tutar, personel kasasındaki en eski teslim edilmemiş tahsilatlardan düşülür (FIFO).
   * Tamamı harcanan tahsilat "teslim edildi" sayılır (teslim uyarısı kapanır); kısmen harcanan tahsilatın teslimde kalanı taşınır.
   */
  private async consumePayments(tx: Tx, cashAccountId: string, amount: Prisma.Decimal, userId: string) {
    let left = amount;
    // Satır kilidi (backend-para-10): aynı anda gelen "teslim aldım" ile yarışmasın (kimlik sırasıyla; kilitlenme olmasın).
    await tx.$queryRaw`SELECT id FROM payment WHERE cash_account_id = ${cashAccountId}::uuid AND handed_over_at IS NULL AND reversed_at IS NULL ORDER BY id FOR NO KEY UPDATE`;
    const pays = await tx.payment.findMany({ where: { cashAccountId, handedOverAt: null, reversedAt: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, amount: true, spentAmount: true } });
    const now = new Date();
    for (const p of pays) {
      if (left.lte(ZERO)) break;
      const rest = p.amount.minus(p.spentAmount);
      if (rest.lte(ZERO)) continue;
      const take = Prisma.Decimal.min(rest, left);
      const spent = p.spentAmount.plus(take);
      const full = spent.gte(p.amount);
      await tx.payment.update({ where: { id: p.id }, data: { spentAmount: spent, ...(full ? { handedOverAt: now, handedOverById: userId } : {}), version: { increment: 1 } } });
      if (full) await tx.notification.updateMany({ where: { type: 'payment.handover_overdue', readAt: null, data: { path: ['paymentId'], equals: p.id } }, data: { readAt: now } });
      left = left.minus(take);
    }
  }

  /**
   * Onayı geri al (denetim 24.12.2026, backend-para-14; expense.approve, gerekçeli): yanlış onaylanan harcama yeniden
   * "onay bekliyor" olur. Personel hesabındaki alacak satırı ters kayıtla kapanır; tahsilat parasından düşülen tutar
   * personel kasasına geri yazılır ve düşüldüğü tahsilatlara (en yeniden eskiye) iade edilir. Hiçbir satır silinmez.
   * Alacak bu arada personele ödenmiş/mahsup edilmişse ya da para düşülen tahsilat teslim alınmışsa geri alınmaz (409).
   */
  async unapprove(auth: AuthContext, id: string, reason: string, ip: string) {
    await this.prisma.tx(auth.tenantId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM expense WHERE id = ${id}::uuid FOR UPDATE`;
      const e = await tx.expense.findUnique({ where: { id } });
      if (!e) throw Errors.notFound();
      assertNotOwnRequest(auth, e.userId);
      if (e.status !== 'APPROVED' || e.deletedAt) throw Errors.conflict('EXPENSE_NOT_APPROVED');
      const today = toDay(todayIso());
      const ownPart = e.ownPart ?? ZERO;
      const cashPart = e.cashPart ?? ZERO;
      if (ownPart.gt(ZERO)) {
        await tx.$queryRaw`SELECT id FROM app_user WHERE id = ${e.userId}::uuid FOR NO KEY UPDATE`;
        const row = await tx.staffLedger.findFirst({ where: { kind: 'EXPENSE_OWED', refType: 'EXPENSE', refId: e.id, reversedById: null } });
        if (row) {
          // Firmanın personele harcama borcu (geçerli satırlar): alacaklar − ödenen/mahsup edilen. Bu harcama çıkınca eksiye düşmemeli.
          const sum = await tx.staffLedger.aggregate({
            where: { userId: e.userId, reversedById: null, OR: [{ kind: { in: ['EXPENSE_OWED', 'REIMBURSED'] } }, { kind: 'OFFSET', refType: 'EXPENSE_OFFSET' }] },
            _sum: { amount: true },
          });
          const owed = (sum._sum.amount ?? ZERO).negated();
          if (owed.lt(ownPart)) throw new AppError(HttpStatus.CONFLICT, 'EXPENSE_ALREADY_REIMBURSED', { meta: { owed: money(owed.lt(ZERO) ? ZERO : owed), ownPart: money(ownPart) } });
          const rev = await tx.staffLedger.create({ data: { tenantId: auth.tenantId, userId: e.userId, kind: 'REVERSAL', amount: row.amount.negated(), entryDate: today, refType: 'EXPENSE', refId: e.id, reason, createdById: auth.userId } });
          await tx.staffLedger.update({ where: { id: row.id }, data: { reversedById: rev.id } });
        }
      }
      if (cashPart.gt(ZERO)) {
        const acc = await this.payments.ensureStaffAccount(tx, auth.tenantId, e.userId);
        await tx.$queryRaw`SELECT id FROM cash_account WHERE id = ${acc.id}::uuid FOR NO KEY UPDATE`;
        await tx.$queryRaw`SELECT id FROM payment WHERE cash_account_id = ${acc.id}::uuid AND spent_amount > 0 ORDER BY id FOR NO KEY UPDATE`;
        // Harcamaya giden para: teslim edilmemiş ya da tamamı harcandığı için "teslim edildi" sayılmış tahsilatlar.
        const pays = await tx.payment.findMany({
          where: { cashAccountId: acc.id, reversedAt: null, spentAmount: { gt: 0 }, OR: [{ handedOverAt: null }, { handoverAccountId: null }] },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: { id: true, spentAmount: true, handedOverAt: true, handoverAccountId: true },
        });
        let left = cashPart;
        for (const p of pays) {
          if (left.lte(ZERO)) break;
          const take = Prisma.Decimal.min(p.spentAmount, left);
          const reopen = Boolean(p.handedOverAt) && !p.handoverAccountId;
          await tx.payment.update({ where: { id: p.id }, data: { spentAmount: p.spentAmount.minus(take), ...(reopen ? { handedOverAt: null, handedOverById: null } : {}), version: { increment: 1 } } });
          left = left.minus(take);
        }
        // Kalan varsa para düşülen tahsilat ofise teslim edilmiş: kasaya geri yazılacak para bir tahsilata bağlanamaz.
        if (left.gt(ZERO)) throw Errors.conflict('EXPENSE_CASH_HANDED_OVER');
        await tx.cashMovement.create({ data: { tenantId: auth.tenantId, cashAccountId: acc.id, amount: cashPart, kind: 'REVERSAL', refType: 'EXPENSE', refId: e.id, movedOn: today, description: `${e.number} – ${reason}`.slice(0, 300), createdById: auth.userId } });
      }
      await tx.expense.update({ where: { id }, data: { status: 'SUBMITTED', decidedById: null, decidedAt: null, decisionNote: '', cashPart: null, ownPart: null, version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'expense.unapprove', entityType: 'expense', entityId: id, before: { number: e.number, status: 'APPROVED', cashPart: money(cashPart), ownPart: money(ownPart) }, after: { status: 'SUBMITTED', reason }, ip });
    });
    return this.get(auth, id);
  }

  /** Ret: tahsilat parasından düşülmez; teknisyen gerekçeyi görür. */
  async reject(auth: AuthContext, id: string, note: string, ip: string) {
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const e = await tx.expense.findUnique({ where: { id } });
      if (!e) throw Errors.notFound();
      assertNotOwnRequest(auth, e.userId);
      const { count } = await tx.expense.updateMany({ where: { id, status: 'SUBMITTED' }, data: { status: 'REJECTED', decidedById: auth.userId, decidedAt: new Date(), decisionNote: note, version: { increment: 1 } } });
      if (!count) throw Errors.conflict('EXPENSE_NOT_PENDING');
      if (e.userId !== auth.userId) await notifyUsers(tx, auth.tenantId, [e.userId], 'expense.rejected', { expenseId: e.id, number: e.number });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'expense.reject', entityType: 'expense', entityId: id, after: { number: e.number, note }, ip });
    });
    return this.get(auth, id);
  }

  /**
   * "Sil" (docs/01 §3): bekleyen harcama bugünkü ret kuralıyla reddedilir (kendi harcamasını reddedemez), sonra gizlenir;
   * reddedilmiş harcama yalnız gizlenir. Onaylanmış harcamanın kasa/personel hesabı etkisini geri alan bir kural
   * olmadığı için silinemez.
   */
  async delete(auth: AuthContext, id: string, reason: string, ip: string) {
    await this.prisma.tx(auth.tenantId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM expense WHERE id = ${id}::uuid FOR UPDATE`;
      const e = await tx.expense.findUnique({ where: { id } });
      if (!e) throw Errors.notFound();
      if (e.deletedAt) throw alreadyDeleted();
      if (e.status === 'APPROVED') throw notDeletable();
      if (e.status === 'SUBMITTED') {
        assertNotOwnRequest(auth, e.userId);
        await tx.expense.update({ where: { id }, data: { status: 'REJECTED', decidedById: auth.userId, decidedAt: new Date(), decisionNote: reason, version: { increment: 1 } } });
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'expense.reject', entityType: 'expense', entityId: id, after: { number: e.number, note: reason }, ip });
      }
      await tx.expense.update({ where: { id }, data: { ...deleteStamp(auth.userId), version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'expense.delete', entityType: 'expense', entityId: id, before: { number: e.number, status: e.status }, after: { reason }, ip });
    });
    return { ok: true };
  }

  async restore(auth: AuthContext, id: string, ip: string) {
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const e = await tx.expense.findUnique({ where: { id } });
      if (!e) throw Errors.notFound();
      if (!e.deletedAt) throw notDeleted();
      await tx.expense.update({ where: { id }, data: { ...RESTORE_STAMP, version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'expense.restore', entityType: 'expense', entityId: id, after: { number: e.number }, ip });
    });
    return this.get(auth, id);
  }

  async file(auth: AuthContext, id: string, fileId: string) {
    const f = await this.prisma.tx(auth.tenantId, async (tx) => {
      const e = await tx.expense.findUnique({ where: { id }, select: { userId: true, fileIds: true } });
      if (!e || (e.userId !== auth.userId && !auth.permissions.has('expense.approve'))) throw Errors.notFound();
      if (!e.fileIds.includes(fileId)) throw Errors.notFound();
      return tx.storedFile.findUnique({ where: { id: fileId } });
    });
    if (!f) throw Errors.notFound();
    return { mime: f.mime, stream: this.storage.read(f.storageKey) };
  }

  /** Onaylayana günde tek toplu bildirim (bekleyen harcamalar). */
  async digest(tenantId: string, now = new Date()) {
    const today = istanbulDate(now);
    return this.prisma.tx(tenantId, async (tx) => {
      const count = await tx.expense.count({ where: { status: 'SUBMITTED' } });
      if (!count) return 0;
      if (!(await remember(tx, tenantId, 'EXP_DIGEST', null, today))) return 0;
      await notifyUsers(tx, tenantId, await usersWithPermission(tx, 'expense.approve'), 'expense.pending_digest', { count });
      return 1;
    });
  }
}
