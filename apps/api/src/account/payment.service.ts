import { alreadyDeleted, deleteStamp, deletedInfo, notDeleted, RESTORE_STAMP } from '../common/deletion.js';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';
import {
  CHEQUE_TRANSITIONS,
  FIELD_PAYMENT_METHODS,
  accountFitsMethod,
  searchKey,
  type cashAccountCreateSchema,
  type cashAccountUpdateSchema,
  type cashTransferSchema,
  type chequeListSchema,
  type chequeStatusSchema,
  type handoverSchema,
  type paymentCreateSchema,
  type paymentListSchema,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { nextDocumentNumber } from '../db/document-sequence.js';
import { AppError, Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { ManagerNotifyService } from '../field/manager-notify.service.js';
import { StorageService } from '../storage/storage.service.js';
import { IMAGE_TYPES, matchesImageSignature, type UploadedFile } from '../common/images.js';
import { newPublicToken } from '../field/uploads.js';
import { notifyUsers, usersWithPermission } from '../contracts/common.js';
import { formatMoney } from '../quotes/quote.pdf.js';
import { enqueue, tenantInfo } from '../messaging/outbox.js';
import { Prisma } from '../generated/prisma/client.js';
import { AccountService } from './account.service.js';
import { allocate, autoAllocate, balanceOf, balancesOf, D, day, lockCustomer, money, openAmountOf, postEntry, REF, reverseEntry, SEQ, serverText, todayIso, ZERO } from './ledger.js';

type CreateInput = z.output<typeof paymentCreateSchema>;
type ListQuery = z.output<typeof paymentListSchema>;

const has = (auth: AuthContext, p: string) => auth.permissions.has(p);
const userRef = { select: { id: true, firstName: true, lastName: true } } as const;
export const RECEIPT_FILE_MAX = 10 * 1024 * 1024;

const paymentInclude = {
  customer: { select: { id: true, name: true, code: true } },
  cashAccount: { select: { id: true, name: true, type: true, userId: true } },
  cheque: true,
} satisfies Prisma.PaymentInclude;
type PaymentRow = Prisma.PaymentGetPayload<{ include: typeof paymentInclude }>;

function chequeView(c: PaymentRow['cheque']) {
  return c ? { id: c.id, bank: c.bank, chequeNo: c.chequeNo, dueOn: day(c.dueOn), drawer: c.drawer, status: c.status, version: c.version } : null;
}

/** Ofis görünümü. */
function officeView(p: PaymentRow, users: Map<string, { id: string; firstName: string; lastName: string }>) {
  const staff = p.cashAccount.type === 'STAFF' && !p.handedOverAt && !p.reversedAt;
  return {
    id: p.id,
    number: p.number,
    customer: p.customer,
    paidOn: day(p.paidOn),
    amount: money(p.amount),
    currency: p.currency,
    method: p.method,
    cashAccount: { id: p.cashAccount.id, name: p.cashAccount.name, type: p.cashAccount.type },
    payerName: p.payerName,
    collectedBy: p.collectedById ? (users.get(p.collectedById) ?? null) : null,
    source: p.source,
    note: p.note,
    maintenanceId: p.maintenanceId,
    faultId: p.faultId,
    fileIds: p.fileIds,
    entryId: p.entryId,
    cheque: chequeView(p.cheque),
    status: p.reversedAt ? 'REVERSED' : 'ACTIVE',
    reversedAt: p.reversedAt,
    reverseReason: p.reverseReason,
    handedOverAt: p.handedOverAt,
    /** Aşama 12: tahsilat parasından onaylanan harcamaya giden kısım (teslim edilecek = tutar − bu) */
    spentAmount: money(p.spentAmount),
    undelivered: staff,
    daysAtStaff: staff ? Math.floor((Date.now() - p.createdAt.getTime()) / 86_400_000) : null,
    exportBatchId: p.exportBatchId,
    receiptSmsAt: p.smsAt,
    createdAt: p.createdAt,
    version: p.version,
  };
}

/** Teknisyen görünümü: borç satırları, eşleştirme, hesaplar ve başkalarının bilgisi yok. */
function fieldView(p: PaymentRow) {
  return {
    id: p.id,
    number: p.number,
    customer: { id: p.customer.id, name: p.customer.name },
    paidOn: day(p.paidOn),
    amount: money(p.amount),
    method: p.method,
    payerName: p.payerName,
    cheque: p.cheque ? { chequeNo: p.cheque.chequeNo, bank: p.cheque.bank, dueOn: day(p.cheque.dueOn) } : null,
    status: p.reversedAt ? 'REVERSED' : 'ACTIVE',
    handedOver: Boolean(p.handedOverAt),
    receiptSmsSent: Boolean(p.smsAt),
    createdAt: p.createdAt,
  };
}

/**
 * Tahsilat, kasa/banka/personel kasası, virman, teslim alma, çek takibi (Aşama 10). Her tahsilat aynı işlemde bir cari
 * alacak satırı ve bir kasa hareketi yazar; numarası MKB-YYYY-NNNN (sırada boşluk olmaz: işlemle birlikte geri alınır).
 */
@Injectable()
export class PaymentService {
  private readonly logger = new Logger('Tahsilat');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly notify: ManagerNotifyService,
    private readonly storage: StorageService,
    private readonly account: AccountService,
  ) {}

  private isOffice(auth: AuthContext) {
    return has(auth, 'payment.manage');
  }

  private async users(tx: Tx, ids: (string | null)[]) {
    const list = [...new Set(ids.filter((x): x is string => Boolean(x)))];
    if (!list.length) return new Map<string, { id: string; firstName: string; lastName: string }>();
    return new Map((await tx.user.findMany({ where: { id: { in: list } }, ...userRef })).map((u) => [u.id, u]));
  }

  // ---------- Saha kapsamı ----------

  /**
   * Teknisyenin tahsilat alabileceği cariler: bakım/arıza teknisyeni olduğu asansörler, son 60 günde üstlendiği arıza
   * veya yaptığı bakım. Kapsam dışı cari için 404.
   */
  private fieldCustomerWhere(userId: string): Prisma.CustomerWhereInput {
    const since = new Date(Date.now() - 60 * 86_400_000);
    return {
      status: 'ACTIVE',
      archivedAt: null,
      buildings: {
        some: {
          elevators: {
            some: {
              OR: [
                { maintenanceTechnicianId: userId },
                { faultTechnicianId: userId },
                { faults: { some: { assigneeId: userId, createdAt: { gte: since } } } },
                { maintenances: { some: { performedById: userId, startedAt: { gte: since } } } },
              ],
            },
          },
        },
      },
    };
  }

  private async assertCustomerScope(tx: Tx, auth: AuthContext, customerId: string) {
    if (this.isOffice(auth) || has(auth, 'payment.read')) {
      const c = await tx.customer.findUnique({ where: { id: customerId }, select: { id: true, status: true } });
      if (!c) throw Errors.notFound();
      return c;
    }
    const c = await tx.customer.findFirst({ where: { id: customerId, ...this.fieldCustomerWhere(auth.userId) }, select: { id: true, status: true } });
    if (!c) throw Errors.notFound();
    return c;
  }

  /** Teknisyenin tahsilat ekranı: yalnızca carinin toplam açık bakiyesi (borç satırı, fiyat, ekstre yok). */
  async collectContext(auth: AuthContext, q: { customerId?: string; maintenanceId?: string; faultId?: string }) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      let customerId = q.customerId;
      if (!customerId && q.maintenanceId) {
        const m = await tx.maintenance.findUnique({ where: { id: q.maintenanceId }, select: { performedById: true, elevator: { select: { maintenanceTechnicianId: true, building: { select: { customerId: true } } } } } });
        if (!m) throw Errors.notFound();
        if (!this.isOffice(auth) && m.performedById !== auth.userId && m.elevator.maintenanceTechnicianId !== auth.userId) throw Errors.notFound();
        customerId = m.elevator.building.customerId;
      }
      if (!customerId && q.faultId) {
        const f = await tx.fault.findUnique({ where: { id: q.faultId }, select: { assigneeId: true, elevator: { select: { faultTechnicianId: true, building: { select: { customerId: true } } } } } });
        if (!f) throw Errors.notFound();
        if (!this.isOffice(auth) && f.assigneeId !== auth.userId && f.elevator.faultTechnicianId !== auth.userId) throw Errors.notFound();
        customerId = f.elevator.building.customerId;
      }
      if (!customerId) throw Errors.badRequest('CUSTOMER_REQUIRED');
      if (!q.maintenanceId && !q.faultId) await this.assertCustomerScope(tx, auth, customerId);
      const c = await tx.customer.findUniqueOrThrow({
        where: { id: customerId },
        select: { id: true, name: true, phone: true, email: true, contactName: true, smsEnabled: true, emailEnabled: true, buildings: { where: { archivedAt: null }, select: { managerName: true, managerPhone: true, managerEmail: true }, take: 2 } },
      });
      const base = { customer: { id: c.id, name: c.name }, balance: money(await balanceOf(tx, customerId)) };
      // Ofis formu: makbuzun kime gideceği kaydetmeden görünür ve "ödeyen kişi" yetkilinin adıyla dolu gelir
      // (24.12.2026 denetim, ekran-masaustu-para-01/-03). Hedef kuralı queueReceipt ile aynıdır. Teknisyene dönmez.
      if (!this.isOffice(auth)) return base;
      const single = c.buildings.length === 1 ? c.buildings[0]! : null;
      return {
        ...base,
        receipt: { phone: c.smsEnabled ? (c.phone ?? single?.managerPhone ?? null) : null, email: c.emailEnabled ? (c.email ?? single?.managerEmail ?? null) : null, smsEnabled: c.smsEnabled },
        payerSuggestion: c.contactName ?? single?.managerName ?? null,
      };
    });
  }

  /** Teknisyenin arayıp tahsilat alabileceği cariler (ad + toplam bakiye). */
  fieldCustomers(auth: AuthContext, q?: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const words = q ? searchKey(q).split(' ').filter(Boolean) : [];
      const rows = await tx.customer.findMany({
        where: { AND: [this.isOffice(auth) ? { status: 'ACTIVE', archivedAt: null } : this.fieldCustomerWhere(auth.userId), ...words.map((w) => ({ search: { contains: w } }))] },
        select: { id: true, name: true },
        orderBy: [{ name: 'asc' }],
        take: 100,
      });
      const b = await balancesOf(tx, rows.map((r) => r.id));
      return rows.map((r) => ({ ...r, balance: money(b.get(r.id) ?? ZERO) }));
    });
  }

  // ---------- Hesaplar ----------

  /** Teknisyenin personel kasası (yoksa açılır; eşzamanlı iki istekte tek kasa). */
  async ensureStaffAccount(tx: Tx, tenantId: string, userId: string) {
    const found = await tx.cashAccount.findFirst({ where: { type: 'STAFF', userId, archivedAt: null } });
    if (found) return found;
    const u = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { firstName: true, lastName: true } });
    await tx.$executeRaw`
      INSERT INTO cash_account (id, tenant_id, type, name, user_id, updated_at)
      VALUES (${uuidv7()}::uuid, ${tenantId}::uuid, 'STAFF', ${`${u.firstName} ${u.lastName}`}, ${userId}::uuid, now())
      ON CONFLICT (tenant_id, user_id) WHERE type = 'STAFF' AND archived_at IS NULL DO NOTHING`;
    return tx.cashAccount.findFirstOrThrow({ where: { type: 'STAFF', userId, archivedAt: null } });
  }

  private async centralCash(tx: Tx) {
    const c = await tx.cashAccount.findFirst({ where: { isDefault: true, archivedAt: null } });
    if (!c) throw Errors.conflict('CENTRAL_CASH_MISSING');
    return c;
  }

  async accounts(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      // Tahsilat yetkisi olan (yönetim yetkisi olmayan) personele kasa kendiliğinden açılır.
      const collectors = await tx.user.findMany({
        where: {
          status: 'ACTIVE',
          archivedAt: null,
          roleAssignments: { some: { role: { archivedAt: null, side: 'COMPANY', systemKey: { not: 'owner' }, permissions: { some: { permission: 'payment.collect' } } } } },
          NOT: { roleAssignments: { some: { role: { permissions: { some: { permission: 'payment.manage' } } } } } },
        },
        select: { id: true },
      });
      const withAccount = new Set((await tx.cashAccount.findMany({ where: { type: 'STAFF', archivedAt: null }, select: { userId: true } })).map((a) => a.userId));
      for (const u of collectors) if (!withAccount.has(u.id)) await this.ensureStaffAccount(tx, auth.tenantId, u.id);
      const rows = await tx.cashAccount.findMany({ orderBy: [{ archivedAt: { sort: 'desc', nulls: 'first' } }, { type: 'asc' }, { name: 'asc' }] });
      const sums = await tx.cashMovement.groupBy({ by: ['cashAccountId'], _sum: { amount: true } });
      const bal = new Map(sums.map((s) => [s.cashAccountId, s._sum.amount ?? ZERO]));
      const undelivered = await tx.payment.groupBy({ by: ['cashAccountId'], where: { reversedAt: null, handedOverAt: null, cashAccount: { type: 'STAFF' } }, _count: { _all: true } });
      const und = new Map(undelivered.map((u) => [u.cashAccountId, u._count._all]));
      // Tahsil edilmemiş çekler (denetim backend-para-15): bakiyenin içindedir ama elde nakit değildir; ayrı gösterilir.
      // Çek bulunduğu hesapta sayılır (teslim alındıysa teslim alınan hesap). Para hareketi kuralı değişmedi.
      const cheques = await tx.payment.findMany({
        where: { method: 'CHEQUE', reversedAt: null, cheque: { status: { in: ['IN_PORTFOLIO', 'DEPOSITED'] } } },
        select: { amount: true, spentAmount: true, cashAccountId: true, handedOverAt: true, handoverAccountId: true },
      });
      const chq = new Map<string, Prisma.Decimal>();
      for (const c of cheques) {
        const at = c.handedOverAt && c.handoverAccountId ? c.handoverAccountId : c.cashAccountId;
        chq.set(at, (chq.get(at) ?? ZERO).plus(c.amount.minus(c.spentAmount)));
      }
      const users = await this.users(tx, rows.map((r) => r.userId));
      return rows.map((a) => ({
        id: a.id,
        type: a.type,
        name: a.name,
        iban: a.iban,
        accountingCode: a.accountingCode,
        isDefault: a.isDefault,
        user: a.userId ? (users.get(a.userId) ?? null) : null,
        balance: money(bal.get(a.id) ?? ZERO),
        /** Bakiyenin içindeki tahsil edilmemiş çek tutarı ve çek hariç (nakit/banka) kısım */
        chequeBalance: money(chq.get(a.id) ?? ZERO),
        cashBalance: money((bal.get(a.id) ?? ZERO).minus(chq.get(a.id) ?? ZERO)),
        undeliveredCount: und.get(a.id) ?? 0,
        archivedAt: a.archivedAt,
        version: a.version,
      }));
    });
  }

  async createAccount(auth: AuthContext, input: z.output<typeof cashAccountCreateSchema>, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const a = await tx.cashAccount.create({ data: { tenantId: auth.tenantId, type: input.type, name: input.name, iban: input.iban || null, accountingCode: input.accountingCode || null } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'cash_account.create', entityType: 'cash_account', entityId: a.id, after: a, ip });
      return a;
    });
  }

  async updateAccount(auth: AuthContext, id: string, input: z.output<typeof cashAccountUpdateSchema>, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const a = await tx.cashAccount.findUnique({ where: { id } });
      if (!a) throw Errors.notFound();
      if (a.version !== input.version) throw Errors.versionConflict();
      if (input.archived && a.isDefault) throw Errors.conflict('CASH_ACCOUNT_DEFAULT');
      if (input.archived && !a.archivedAt) {
        const sum = await tx.cashMovement.aggregate({ where: { cashAccountId: id }, _sum: { amount: true } });
        if (!(sum._sum.amount ?? ZERO).isZero()) throw Errors.conflict('CASH_ACCOUNT_HAS_BALANCE');
      }
      const after = await tx.cashAccount.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.iban !== undefined ? { iban: input.iban || null } : {}),
          ...(input.accountingCode !== undefined ? { accountingCode: input.accountingCode || null } : {}),
          ...(input.archived !== undefined ? { archivedAt: input.archived ? (a.archivedAt ?? new Date()) : null } : {}),
          version: { increment: 1 },
        },
      });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'cash_account.update', entityType: 'cash_account', entityId: id, before: a, after, ip });
      return after;
    });
  }

  movements(auth: AuthContext, accountId: string, q: { from?: string; to?: string; limit: number; cursor?: string }) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      if (!(await tx.cashAccount.count({ where: { id: accountId } }))) throw Errors.notFound();
      // Silinen tahsilatın giriş ve ters kayıt hareketleri birlikte gizlenir (toplamları sıfır; kasa bakiyesi değişmez).
      const hidden = (await tx.payment.findMany({ where: { deletedAt: { not: null }, OR: [{ cashAccountId: accountId }, { handoverAccountId: accountId }] }, select: { id: true } })).map((p) => p.id);
      const rows = await tx.cashMovement.findMany({
        where: { cashAccountId: accountId, ...(hidden.length ? { OR: [{ paymentId: null }, { paymentId: { notIn: hidden } }] } : {}), movedOn: { ...(q.from ? { gte: new Date(`${q.from}T00:00:00Z`) } : {}), ...(q.to ? { lte: new Date(`${q.to}T00:00:00Z`) } : {}) } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: q.limit + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      });
      const hasMore = rows.length > q.limit;
      const page = hasMore ? rows.slice(0, q.limit) : rows;
      const pays = new Map((await tx.payment.findMany({ where: { id: { in: page.map((m) => m.paymentId).filter((x): x is string => Boolean(x)) } }, select: { id: true, number: true, customer: { select: { id: true, name: true } } } })).map((p) => [p.id, p]));
      return {
        items: page.map((m) => ({ id: m.id, kind: m.kind, amount: money(m.amount), movedOn: day(m.movedOn), description: m.description, payment: m.paymentId ? (pays.get(m.paymentId) ?? null) : null, transferGroupId: m.transferGroupId, createdAt: m.createdAt })),
        nextCursor: hasMore ? page[page.length - 1]!.id : null,
      };
    });
  }

  /** Hesaplar arası virman (ör. kasadan bankaya yatırma). İki satır, aynı grup kimliği. */
  async transfer(auth: AuthContext, input: z.output<typeof cashTransferSchema>, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const [from, to] = await Promise.all([tx.cashAccount.findUnique({ where: { id: input.fromAccountId } }), tx.cashAccount.findUnique({ where: { id: input.toAccountId } })]);
      if (!from || !to) throw Errors.notFound();
      if (from.archivedAt || to.archivedAt) throw Errors.conflict('CASH_ACCOUNT_ARCHIVED');
      // Kasa (merkez/personel) eksiye düşmez; banka hesabında ek hesap olabileceği için sınır yok.
      if (from.type === 'CASH' || from.type === 'STAFF') {
        await tx.$queryRaw`SELECT id FROM cash_account WHERE id = ${from.id}::uuid FOR NO KEY UPDATE`;
        const bal = (await tx.cashMovement.aggregate({ where: { cashAccountId: from.id }, _sum: { amount: true } }))._sum.amount ?? ZERO;
        if (bal.lt(D(input.amount))) throw new AppError(HttpStatus.CONFLICT, 'CASH_ACCOUNT_INSUFFICIENT', { meta: { balance: money(bal) } });
      }
      const group = uuidv7();
      const movedOn = new Date(`${input.date ?? todayIso()}T00:00:00Z`);
      await tx.cashMovement.createMany({
        data: [
          { id: uuidv7(), tenantId: auth.tenantId, cashAccountId: from.id, amount: D(input.amount).negated(), kind: 'TRANSFER_OUT', transferGroupId: group, movedOn, description: input.description, createdById: auth.userId },
          { id: uuidv7(), tenantId: auth.tenantId, cashAccountId: to.id, amount: D(input.amount), kind: 'TRANSFER_IN', transferGroupId: group, movedOn, description: input.description, createdById: auth.userId },
        ],
      });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'cash.transfer', entityType: 'cash_account', entityId: from.id, after: { from: from.name, to: to.name, amount: input.amount, group }, ip });
      return { transferGroupId: group };
    });
  }

  /**
   * Ofis "teslim aldım": personel kasasındaki tahsilatlar merkez kasaya (veya seçilen hesaba) geçer; süresi geçen
   * tahsilat uyarıları kapanır (okundu işaretlenir).
   */
  async handover(auth: AuthContext, input: z.output<typeof handoverSchema>, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const target = input.targetAccountId ? await tx.cashAccount.findUnique({ where: { id: input.targetAccountId } }) : await this.centralCash(tx);
      if (!target) throw Errors.notFound();
      if (target.archivedAt || target.type === 'STAFF' || target.type === 'ONLINE') throw Errors.conflict('CASH_ACCOUNT_INVALID_TARGET');
      // Satır kilidi (denetim backend-para-10): aynı tahsilat için eşzamanlı ikinci "teslim aldım" (çift tıklama, iki ofis
      // çalışanı) ya da aynı ana denk gelen harcama onayı sıraya girer; ikincisi güncel durumu ("zaten teslim alındı") görür.
      await tx.$queryRaw`SELECT id FROM payment WHERE id = ANY(${[...new Set(input.paymentIds)]}::uuid[]) ORDER BY id FOR NO KEY UPDATE`;
      const pays = await tx.payment.findMany({ where: { id: { in: input.paymentIds } }, include: paymentInclude });
      if (pays.length !== new Set(input.paymentIds).size) throw Errors.notFound();
      const now = new Date();
      const movedOn = new Date(`${todayIso()}T00:00:00Z`);
      for (const p of pays) {
        if (p.cashAccount.type !== 'STAFF') throw Errors.conflict('PAYMENT_NOT_AT_STAFF');
        if (p.reversedAt) throw Errors.conflict('PAYMENT_REVERSED');
        if (p.handedOverAt) throw Errors.conflict('PAYMENT_ALREADY_HANDED_OVER');
        // Aşama 12: tahsilat parasından onaylanan harcama bu tahsilattan düştüyse teslim edilecek olan kalanıdır.
        const rest = p.amount.minus(p.spentAmount);
        const group = uuidv7();
        if (rest.gt(ZERO))
          await tx.cashMovement.createMany({
            data: [
              { id: uuidv7(), tenantId: auth.tenantId, cashAccountId: p.cashAccountId, amount: rest.negated(), kind: 'HANDOVER_OUT', paymentId: p.id, transferGroupId: group, movedOn, createdById: auth.userId },
              { id: uuidv7(), tenantId: auth.tenantId, cashAccountId: target.id, amount: rest, kind: 'HANDOVER_IN', paymentId: p.id, transferGroupId: group, movedOn, createdById: auth.userId },
            ],
          });
        await tx.payment.update({ where: { id: p.id }, data: { handedOverAt: now, handedOverById: auth.userId, handoverAccountId: target.id, version: { increment: 1 } } });
        await tx.notification.updateMany({ where: { type: 'payment.handover_overdue', readAt: null, data: { path: ['paymentId'], equals: p.id } }, data: { readAt: now } });
      }
      const total = pays.reduce((s, p) => s.plus(p.amount.minus(p.spentAmount)), ZERO);
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'payment.handover', entityType: 'cash_account', entityId: target.id, after: { payments: pays.map((p) => p.number), total: total.toFixed(2) }, ip });
      return { count: pays.length, total: money(total), targetAccountId: target.id };
    });
  }

  // ---------- Tahsilat ----------

  /**
   * Tahsilat girer. Ofis (payment.manage) tüm türler ve hesaplar; sahada yalnızca nakit/çek, teknisyenin personel
   * kasası ve kapsamındaki cariler. Çevrimdışı tekrar gönderimde (aynı clientId) ikinci kayıt yazılmaz, ilki döner.
   */
  async create(auth: AuthContext, input: CreateInput, ip: string) {
    const office = this.isOffice(auth);
    if (!office) {
      if (!(FIELD_PAYMENT_METHODS as readonly string[]).includes(input.method)) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { method: 'errors.field_payment_method' } });
      if (input.allocations.length || input.cashAccountId) throw Errors.forbidden();
    }
    if (input.clientId) {
      const prev = await this.byClientId(auth, input.clientId);
      if (prev) return prev;
    }
    const locale = await this.account.locale(auth.tenantId);
    let created: { id: string; smsSent: boolean };
    try {
      created = await this.account.run(auth.tenantId, async (tx) => {
        const c = await this.assertCustomerScope(tx, auth, input.customerId);
        if (c.status !== 'ACTIVE') throw Errors.conflict('CUSTOMER_IS_PROSPECT');
        let account;
        if (office) {
          account = input.cashAccountId ? await tx.cashAccount.findUnique({ where: { id: input.cashAccountId } }) : null;
          if (!account) {
            if (input.method === 'TRANSFER' || input.method === 'CARD') throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { cashAccountId: 'errors.required' } });
            account = await this.centralCash(tx);
          }
          if (account.archivedAt) throw Errors.conflict('CASH_ACCOUNT_ARCHIVED');
          if (account.type === 'ONLINE' || (account.type === 'STAFF' && account.userId !== auth.userId)) throw Errors.conflict('CASH_ACCOUNT_INVALID_TARGET');
        } else account = await this.ensureStaffAccount(tx, auth.tenantId, auth.userId);
        // Havale/kart kasaya, nakit bankaya yazılmasın (bkz. PAYMENT_ACCOUNT_TYPES).
        if (!accountFitsMethod(input.method, account.type))
          throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'PAYMENT_ACCOUNT_MISMATCH', { fields: { cashAccountId: 'errors.payment_account_mismatch' } });
        if (input.maintenanceId && !(await tx.maintenance.count({ where: { id: input.maintenanceId, elevator: { building: { customerId: c.id } } } }))) throw Errors.notFound();
        if (input.faultId && !(await tx.fault.count({ where: { id: input.faultId, elevator: { building: { customerId: c.id } } } }))) throw Errors.notFound();
        await lockCustomer(tx, c.id);
        const id = uuidv7();
        const number = await nextDocumentNumber(tx, auth.tenantId, SEQ.receipt[0], SEQ.receipt[1]);
        const paidOn = input.paidOn ?? todayIso();
        const p = await tx.payment.create({
          data: {
            id,
            tenantId: auth.tenantId,
            number,
            customerId: c.id,
            paidOn: new Date(`${paidOn}T00:00:00Z`),
            amount: D(input.amount),
            method: input.method,
            cashAccountId: account.id,
            payerName: input.payerName,
            collectedById: auth.userId,
            source: office ? 'OFFICE' : 'FIELD',
            clientId: input.clientId ?? null,
            maintenanceId: input.maintenanceId ?? null,
            faultId: input.faultId ?? null,
            note: input.note,
            publicToken: newPublicToken(),
          },
        });
        await this.writeLedger(tx, { tenantId: auth.tenantId, userId: auth.userId, locale }, p, account.id, input.allocations);
        if (input.method === 'CHEQUE' && input.cheque) {
          await tx.cheque.create({ data: { tenantId: auth.tenantId, paymentId: id, bank: input.cheque.bank, chequeNo: input.cheque.chequeNo, dueOn: new Date(`${input.cheque.dueOn}T00:00:00Z`), drawer: input.cheque.drawer } });
        }
        await this.audit.log(tx, {
          tenantId: auth.tenantId,
          userId: auth.userId,
          action: 'payment.create',
          entityType: 'payment',
          entityId: id,
          after: { number, customerId: c.id, amount: input.amount, method: input.method, account: account.name, source: office ? 'OFFICE' : 'FIELD', clientId: input.clientId ?? null, allocations: input.allocations, ...(input.sendReceipt === false ? { sendReceipt: false } : {}) },
          ip,
        });
        // Ofis "makbuz gönder" kutucuğunu kapattıysa müşteriye SMS/e-posta gitmez (ekran-masaustu-para-01).
        const smsSent = input.sendReceipt === false ? false : await this.queueReceipt(tx, auth.tenantId, id);
        return { id, smsSent };
      });
    } catch (e) {
      // Aynı clientId ile eşzamanlı ikinci istek: ilki döner.
      if (input.clientId && e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const prev = await this.byClientId(auth, input.clientId);
        if (prev) return prev;
      }
      throw e;
    }
    const view = await this.get(auth, created.id);
    return { ...view, receiptSmsSent: created.smsSent, duplicate: false };
  }

  private async byClientId(auth: AuthContext, clientId: string) {
    const p = await this.prisma.tx(auth.tenantId, (tx) => tx.payment.findFirst({ where: { clientId }, select: { id: true, collectedById: true } }));
    if (!p) return null;
    if (p.collectedById !== auth.userId) throw Errors.conflict('DUPLICATE_CLIENT_ID');
    return { ...(await this.get(auth, p.id)), duplicate: true };
  }

  /** Alacak satırı + kasa hareketi + eşleştirme (elle seçilenler önce, kalan en eski borçtan). Cari kilitli olmalı. */
  async writeLedger(tx: Tx, ctx: { tenantId: string; userId: string | null; locale: string }, p: { id: string; number: string; customerId: string; amount: Prisma.Decimal; paidOn: Date; method: string }, cashAccountId: string, allocations: { entryId: string; amount: string }[] = []) {
    const entry = await postEntry(tx, {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      customerId: p.customerId,
      entryDate: day(p.paidOn),
      kind: 'PAYMENT',
      direction: 'CREDIT',
      net: p.amount.toFixed(2),
      total: p.amount.toFixed(2),
      description: serverText(ctx.locale, p.method === 'ONLINE' ? 'd_online' : 'd_payment', { number: p.number }),
      refType: REF.payment,
      refId: p.id,
      invoiceStatus: 'NOT_INVOICED',
    });
    await tx.payment.update({ where: { id: p.id }, data: { entryId: entry.id } });
    await tx.cashMovement.create({ data: { tenantId: ctx.tenantId, cashAccountId, amount: p.amount, kind: 'PAYMENT', paymentId: p.id, movedOn: p.paidOn, createdById: ctx.userId } });
    let left = p.amount;
    for (const a of allocations) {
      const d = await tx.accountEntry.findUnique({ where: { id: a.entryId }, select: { customerId: true, direction: true } });
      if (!d || d.customerId !== p.customerId || d.direction !== 'DEBIT') throw Errors.badRequest('ALLOCATION_INVALID_ENTRY');
      const amt = D(a.amount);
      if (amt.gt(await openAmountOf(tx, a.entryId)) || amt.gt(left)) throw Errors.badRequest('ALLOCATION_EXCEEDS_OPEN');
      await allocate(tx, ctx.tenantId, entry.id, a.entryId, amt, true);
      left = left.minus(amt);
    }
    await autoAllocate(tx, ctx.tenantId, p.customerId);
    return entry;
  }

  /**
   * Makbuz SMS'i + PDF ekli e-postası (carinin SMS/e-posta ayarı açıksa): bakım/arızadaki binanın yöneticisine, yoksa
   * cariye. Tahsilatı yazan işlemle aynı işlemde giden kutusuna yazılır. O an alınan tahsilatın makbuzu acildir
   * (sessiz saatte de gider); geçmiş tarihli (çekimsiz kalıp sonra gelen) makbuz acil sayılmaz.
   */
  async queueReceipt(tx: Tx, tenantId: string, paymentId: string): Promise<boolean> {
    const p = await tx.payment.findUnique({
      where: { id: paymentId },
      select: {
        number: true, amount: true, currency: true, publicToken: true, maintenanceId: true, faultId: true, smsAt: true, paidOn: true,
        customer: { select: { id: true, phone: true, email: true, buildings: { where: { archivedAt: null }, select: { managerPhone: true, managerEmail: true }, take: 2 } } },
      },
    });
    if (!p || p.smsAt) return false;
    let b: { id: string; managerPhone: string | null; managerEmail: string | null } | null | undefined = null;
    if (p.maintenanceId) b = (await tx.maintenance.findUnique({ where: { id: p.maintenanceId }, select: { elevator: { select: { building: { select: { id: true, managerPhone: true, managerEmail: true } } } } } }))?.elevator.building;
    else if (p.faultId) b = (await tx.fault.findUnique({ where: { id: p.faultId }, select: { elevator: { select: { building: { select: { id: true, managerPhone: true, managerEmail: true } } } } } }))?.elevator.building;
    const single = p.customer.buildings.length === 1 ? p.customer.buildings[0]! : null;
    const phone = b?.managerPhone ?? p.customer.phone ?? single?.managerPhone ?? null;
    const email = b?.managerEmail ?? p.customer.email ?? single?.managerEmail ?? null;
    const t = await tenantInfo(tx, tenantId);
    const origin = await this.notify.origin(tenantId, tx);
    const params = { number: p.number, amount: formatMoney(p.amount.toFixed(2), t.defaultLocale, p.currency), link: `${origin}/f/${p.publicToken}` };
    const common = { kind: 'PAYMENT_RECEIPT' as const, params, ref: { type: 'payment', id: paymentId }, dedupe: `PAYMENT_RECEIPT:${paymentId}`, urgent: day(p.paidOn) === todayIso() };
    const [sms] = await enqueue(tx, tenantId, { ...common, channels: ['SMS'], target: phone ? { type: 'PHONE', phone, customerId: p.customer.id, buildingId: b?.id } : { type: 'CUSTOMER', customerId: p.customer.id } });
    await enqueue(tx, tenantId, {
      ...common,
      urgent: false,
      channels: ['EMAIL'],
      target: email ? { type: 'EMAIL', email, customerId: p.customer.id, buildingId: b?.id } : { type: 'CUSTOMER', customerId: p.customer.id },
      attachments: [{ type: 'RECEIPT', id: paymentId }],
    });
    if (sms?.status !== 'QUEUED') return false;
    await tx.payment.update({ where: { id: paymentId }, data: { smsAt: new Date() } });
    await this.audit.log(tx, { tenantId, action: 'payment.receipt_sms', entityType: 'payment', entityId: paymentId, after: { phone: sms.to } });
    return true;
  }

  async list(auth: AuthContext, q: ListQuery) {
    const office = has(auth, 'payment.read');
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const where: Prisma.PaymentWhereInput = {
        ...(q.customerId ? { customerId: q.customerId } : {}),
        ...(q.method ? { method: q.method } : {}),
        ...(q.cashAccountId ? { cashAccountId: q.cashAccountId } : {}),
        ...(q.collectedById ? { collectedById: q.collectedById } : {}),
        ...(q.source ? { source: q.source } : {}),
        ...(q.undelivered ? { reversedAt: null, handedOverAt: null, cashAccount: { type: 'STAFF' } } : {}),
        paidOn: { ...(q.from ? { gte: new Date(`${q.from}T00:00:00Z`) } : {}), ...(q.to ? { lte: new Date(`${q.to}T00:00:00Z`) } : {}) },
        // Teknisyen yalnızca kendi aldığı tahsilatları görür.
        ...(office ? {} : { collectedById: auth.userId }),
        deletedAt: null,
      };
      const rows = await tx.payment.findMany({ where, include: paymentInclude, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: q.limit + 1, ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}) });
      const hasMore = rows.length > q.limit;
      const page = hasMore ? rows.slice(0, q.limit) : rows;
      const users = office ? await this.users(tx, page.map((p) => p.collectedById)) : new Map();
      return { items: page.map((p) => (office ? officeView(p, users) : fieldView(p))), nextCursor: hasMore ? page[page.length - 1]!.id : null };
    });
  }

  /**
   * Tahsilat listesinin üstündeki özet sayılar (denetim 24.12.2026, gorsel-13): listedeki süzgeçlerle (cari, tür, kaynak,
   * dönem) toplam, nakit, havale/kart ve personelin üzerinde bekleyen (teslim edilmemiş) tutar. Geri alınan ve silinen
   * tahsilat sayılmaz. Kapsam listeyle aynıdır: ofis hepsini, teknisyen yalnız kendi aldıklarını toplar.
   */
  async summary(auth: AuthContext, q: ListQuery) {
    const office = has(auth, 'payment.read');
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const where: Prisma.PaymentWhereInput = {
        ...(q.customerId ? { customerId: q.customerId } : {}),
        ...(q.method ? { method: q.method } : {}),
        ...(q.cashAccountId ? { cashAccountId: q.cashAccountId } : {}),
        ...(q.collectedById ? { collectedById: q.collectedById } : {}),
        ...(q.source ? { source: q.source } : {}),
        paidOn: { ...(q.from ? { gte: new Date(`${q.from}T00:00:00Z`) } : {}), ...(q.to ? { lte: new Date(`${q.to}T00:00:00Z`) } : {}) },
        ...(office ? {} : { collectedById: auth.userId }),
        reversedAt: null,
        deletedAt: null,
      };
      const staffHeldWhere: Prisma.PaymentWhereInput = { ...where, handedOverAt: null, cashAccount: { type: 'STAFF' } };
      const byMethod = await tx.payment.groupBy({ by: ['method'], where: q.undelivered ? staffHeldWhere : where, _sum: { amount: true }, _count: { _all: true } });
      const held = await tx.payment.aggregate({ where: staffHeldWhere, _sum: { amount: true }, _count: { _all: true } });
      const sum = (...methods: string[]) => byMethod.filter((r) => !methods.length || methods.includes(r.method)).reduce((a, r) => a.plus(r._sum.amount ?? ZERO), ZERO);
      return {
        count: byMethod.reduce((a, r) => a + r._count._all, 0),
        total: money(sum()),
        cash: money(sum('CASH')),
        transferCard: money(sum('TRANSFER', 'CARD', 'ONLINE')),
        cheque: money(sum('CHEQUE')),
        staffHeld: money(held._sum.amount ?? ZERO),
        staffHeldCount: held._count._all,
      };
    });
  }

  /** Ofis her tahsilatı görür; teknisyen yalnızca kendi aldığını (başkasınınki 404). */
  async get(auth: AuthContext, id: string) {
    const office = has(auth, 'payment.read');
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const p = await tx.payment.findUnique({ where: { id }, include: paymentInclude });
      if (!p || (!office && p.collectedById !== auth.userId)) throw Errors.notFound();
      if (!office) return fieldView(p);
      const users = await this.users(tx, [p.collectedById, p.reversedById, p.handedOverById]);
      const allocations = p.entryId
        ? await tx.accountAllocation.findMany({ where: { creditEntryId: p.entryId, releasedAt: null }, select: { amount: true, manual: true, debitEntryId: true } })
        : [];
      const debits = new Map((await tx.accountEntry.findMany({ where: { id: { in: allocations.map((a) => a.debitEntryId) } }, select: { id: true, number: true, description: true, entryDate: true } })).map((e) => [e.id, e]));
      return {
        ...officeView(p, users),
        ...(await deletedInfo(tx, p)),
        reversedBy: p.reversedById ? (users.get(p.reversedById) ?? null) : null,
        handedOverBy: p.handedOverById ? (users.get(p.handedOverById) ?? null) : null,
        allocations: allocations.map((a) => {
          const d = debits.get(a.debitEntryId);
          return { amount: money(a.amount), manual: a.manual, entry: d ? { id: d.id, number: d.number, description: d.description, date: day(d.entryDate) } : null };
        }),
      };
    });
  }

  /** Teknisyenin kendi kasası ve kendi tahsilatları. */
  async mine(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const a = await this.ensureStaffAccount(tx, auth.tenantId, auth.userId);
      const sum = await tx.cashMovement.aggregate({ where: { cashAccountId: a.id }, _sum: { amount: true } });
      const rows = await tx.payment.findMany({ where: { collectedById: auth.userId, deletedAt: null }, include: paymentInclude, orderBy: [{ createdAt: 'desc' }], take: 100 });
      const und = rows.filter((p) => p.cashAccount.type === 'STAFF' && !p.handedOverAt && !p.reversedAt);
      return {
        account: { id: a.id, name: a.name, balance: money(sum._sum.amount ?? ZERO) },
        undelivered: { count: und.length, total: money(und.reduce((s, p) => s.plus(p.amount.minus(p.spentAmount)), ZERO)) },
        payments: rows.map(fieldView),
      };
    });
  }

  /** Dekont/çek fotoğrafı (havale dekontu vb.): resim veya PDF, en fazla 10 MB, en fazla 3 dosya. */
  async addFile(auth: AuthContext, id: string, f: UploadedFile | undefined, ip: string) {
    if (!f) throw Errors.badRequest('FILE_REQUIRED');
    const isPdf = f.mimetype === 'application/pdf' && f.buffer.subarray(0, 5).toString() === '%PDF-';
    const isImage = Boolean(IMAGE_TYPES[f.mimetype]) && matchesImageSignature(f.buffer, f.mimetype);
    if (!isPdf && !isImage) throw Errors.badRequest('INVALID_FILE_TYPE');
    if (f.size > RECEIPT_FILE_MAX) throw Errors.badRequest('FILE_TOO_LARGE');
    // İşlem hata verirse yazılan dosya diskten silinir (backend-para-21).
    return this.storage.withCleanup((put) => this.prisma.tx(auth.tenantId, async (tx) => {
      const p = await tx.payment.findUnique({ where: { id }, select: { id: true, collectedById: true, fileIds: true } });
      if (!p || (!has(auth, 'payment.read') && p.collectedById !== auth.userId)) throw Errors.notFound();
      if (p.fileIds.length >= 3) throw Errors.badRequest('TOO_MANY_PHOTOS', { max: 3 });
      const fileId = uuidv7();
      const key = `${auth.tenantId}/payments/${id}/${fileId}.${isPdf ? 'pdf' : IMAGE_TYPES[f.mimetype]}`;
      await put(key, f.buffer);
      await tx.storedFile.create({ data: { id: fileId, tenantId: auth.tenantId, storageKey: key, name: f.originalname.slice(0, 200), mime: f.mimetype, size: f.size, uploadedBy: auth.userId } });
      await tx.payment.update({ where: { id }, data: { fileIds: [...p.fileIds, fileId] } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'payment.file', entityType: 'payment', entityId: id, after: { fileId }, ip });
      return { fileId };
    }));
  }

  async file(auth: AuthContext, id: string, fileId: string) {
    const f = await this.prisma.tx(auth.tenantId, async (tx) => {
      const p = await tx.payment.findUnique({ where: { id }, select: { collectedById: true, fileIds: true } });
      if (!p || (!has(auth, 'payment.read') && p.collectedById !== auth.userId) || !p.fileIds.includes(fileId)) throw Errors.notFound();
      return tx.storedFile.findUnique({ where: { id: fileId } });
    });
    if (!f) throw Errors.notFound();
    return { mime: f.mime, stream: this.storage.read(f.storageKey) };
  }

  /**
   * Tahsilat ters kaydı (gerekçeli): alacak satırı ters kaydedilir (kapattığı borçlar geri açılır), para bulunduğu
   * hesaptan çıkar, makbuz "iptal" görünür. Hiçbir kayıt silinmez.
   */
  async reverseTx(tx: Tx, ctx: { tenantId: string; userId: string; locale: string; ip?: string }, id: string, reason: string) {
    const p = await tx.payment.findUnique({ where: { id }, include: paymentInclude });
    if (!p) throw Errors.notFound();
    if (p.reversedAt) throw Errors.conflict('PAYMENT_REVERSED');
    if (!p.entryId) throw Errors.conflict('PAYMENT_REVERSED');
    const r = await reverseEntry(tx, { tenantId: ctx.tenantId, userId: ctx.userId, locale: ctx.locale }, p.entryId, reason);
    const accountId = p.handedOverAt && p.handoverAccountId ? p.handoverAccountId : p.cashAccountId;
    await tx.cashMovement.create({ data: { tenantId: ctx.tenantId, cashAccountId: accountId, amount: p.amount.negated(), kind: 'REVERSAL', paymentId: p.id, movedOn: new Date(`${todayIso()}T00:00:00Z`), description: reason.slice(0, 300), createdById: ctx.userId } });
    await tx.payment.update({ where: { id }, data: { reversedAt: new Date(), reversedById: ctx.userId, reverseReason: reason, reversalEntryId: r.reversal.id, version: { increment: 1 } } });
    await tx.notification.updateMany({ where: { type: 'payment.handover_overdue', readAt: null, data: { path: ['paymentId'], equals: p.id } }, data: { readAt: new Date() } });
    // Muhasebeye (BAYT) aktarılmış tahsilat geri alındı (denetim backend-para-13): ofise uyarı + aktarım yetkililerine
    // bildirim; tahsilat bir sonraki aktarım dosyasının "İptal edilen tahsilatlar" bölümüne girer.
    const baytCorrection = Boolean(p.exportBatchId);
    await this.audit.log(tx, { tenantId: ctx.tenantId, userId: ctx.userId, action: 'payment.reverse', entityType: 'payment', entityId: id, before: { number: p.number, amount: money(p.amount) }, after: { reversal: r.reversal.number, reason, ...(baytCorrection ? { baytCorrection } : {}) }, ip: ctx.ip });
    if (baytCorrection) await notifyUsers(tx, ctx.tenantId, await usersWithPermission(tx, 'account.export'), 'payment.bayt_correction', { paymentId: id, number: p.number });
    return { ...r, baytCorrection };
  }

  async reverse(auth: AuthContext, id: string, reason: string, ip: string) {
    const locale = await this.account.locale(auth.tenantId);
    const r = await this.account.run(auth.tenantId, (tx) => this.reverseTx(tx, { tenantId: auth.tenantId, userId: auth.userId, locale, ip }, id, reason));
    return { ...(await this.get(auth, id)), warning: r.baytCorrection ? ('BAYT_CORRECTION_REQUIRED' as const) : null };
  }

  /**
   * "Sil" (docs/01 §3): ters kaydı yapılmamış tahsilat önce bugünkü kuralla ters kaydedilir (borç geri açılır, para
   * hesaptan çıkar), sonra tahsilat ve cari satırları (alacak + ters kaydı) birlikte gizlenir.
   */
  async delete(auth: AuthContext, id: string, reason: string, ip: string) {
    const locale = await this.account.locale(auth.tenantId);
    return this.account.run(auth.tenantId, (tx) => this.deleteInTx(tx, auth, locale, id, reason, ip));
  }

  async deleteInTx(tx: Tx, auth: AuthContext, locale: string, id: string, reason: string, ip: string, opts: { chain?: boolean } = {}) {
    await tx.$queryRaw`SELECT id FROM payment WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
    const p = await tx.payment.findUnique({ where: { id }, select: { id: true, number: true, reversedAt: true, deletedAt: true } });
    if (!p) throw Errors.notFound();
    if (p.deletedAt) throw alreadyDeleted();
    const rev = p.reversedAt ? null : await this.reverseTx(tx, { tenantId: auth.tenantId, userId: auth.userId, locale, ip }, id, reason);
    const fresh = await tx.payment.findUniqueOrThrow({ where: { id }, select: { entryId: true, reversalEntryId: true } });
    const stamp = deleteStamp(auth.userId);
    await tx.payment.update({ where: { id }, data: { ...stamp, version: { increment: 1 } } });
    const entryIds = [fresh.entryId, fresh.reversalEntryId].filter((v): v is string => Boolean(v));
    if (entryIds.length) await tx.accountEntry.updateMany({ where: { id: { in: entryIds } }, data: stamp });
    await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'payment.delete', entityType: 'payment', entityId: id, before: { number: p.number, reversed: Boolean(p.reversedAt) }, after: { reason, ...(opts.chain ? { chain: true } : {}) }, ip });
    return { ok: true, warning: rev?.baytCorrection ? ('BAYT_CORRECTION_REQUIRED' as const) : null };
  }

  async restore(auth: AuthContext, id: string, ip: string) {
    await this.account.run(auth.tenantId, async (tx) => {
      const p = await tx.payment.findUnique({ where: { id }, select: { id: true, number: true, deletedAt: true, entryId: true, reversalEntryId: true } });
      if (!p) throw Errors.notFound();
      if (!p.deletedAt) throw notDeleted();
      await tx.payment.update({ where: { id }, data: { ...RESTORE_STAMP, version: { increment: 1 } } });
      const entryIds = [p.entryId, p.reversalEntryId].filter((v): v is string => Boolean(v));
      if (entryIds.length) await tx.accountEntry.updateMany({ where: { id: { in: entryIds } }, data: RESTORE_STAMP });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'payment.restore', entityType: 'payment', entityId: id, after: { number: p.number }, ip });
    });
    return this.get(auth, id);
  }

  // ---------- Çek ----------

  cheques(auth: AuthContext, q: z.output<typeof chequeListSchema>) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const today = todayIso();
      const until = q.dueWithin !== undefined ? new Date(Date.parse(`${today}T00:00:00Z`) + q.dueWithin * 86_400_000) : undefined;
      const rows = await tx.cheque.findMany({
        where: { ...(q.status ? { status: q.status } : {}), ...(until ? { dueOn: { lte: until } } : {}) },
        include: { payment: { select: { id: true, number: true, amount: true, paidOn: true, reversedAt: true, customer: { select: { id: true, name: true } } } } },
        orderBy: [{ dueOn: 'asc' }, { id: 'asc' }],
        take: q.limit + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      });
      const hasMore = rows.length > q.limit;
      const page = hasMore ? rows.slice(0, q.limit) : rows;
      return {
        items: page.map((c) => ({
          ...chequeView(c),
          daysToDue: Math.round((c.dueOn.getTime() - Date.parse(`${today}T00:00:00Z`)) / 86_400_000),
          payment: { id: c.payment.id, number: c.payment.number, amount: money(c.payment.amount), paidOn: day(c.payment.paidOn), reversed: Boolean(c.payment.reversedAt), customer: c.payment.customer },
        })),
        nextCursor: hasMore ? page[page.length - 1]!.id : null,
      };
    });
  }

  /** Çek durumu: Portföyde → Bankaya verildi → Tahsil edildi / Karşılıksız. Karşılıksızda tahsilat ters kaydedilir, borç geri açılır. */
  async chequeStatus(auth: AuthContext, id: string, input: z.output<typeof chequeStatusSchema>, ip: string) {
    const locale = await this.account.locale(auth.tenantId);
    return this.account.run(auth.tenantId, async (tx) => {
      const c = await tx.cheque.findUnique({ where: { id }, include: { payment: { select: { id: true, number: true, reversedAt: true, customer: { select: { name: true } } } } } });
      if (!c) throw Errors.notFound();
      if (!CHEQUE_TRANSITIONS[c.status].includes(input.status)) throw Errors.conflict('CHEQUE_INVALID_TRANSITION');
      if (c.payment.reversedAt) throw Errors.conflict('PAYMENT_REVERSED');
      await tx.cheque.update({ where: { id }, data: { status: input.status, statusChangedAt: new Date(), version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'cheque.status', entityType: 'cheque', entityId: id, before: { status: c.status }, after: { status: input.status, note: input.note }, ip });
      let bounce: { baytCorrection: boolean } | null = null;
      if (input.status === 'BOUNCED') {
        bounce = await this.reverseTx(tx, { tenantId: auth.tenantId, userId: auth.userId, locale, ip }, c.paymentId, `${serverText(locale, 'd_bounced', { chequeNo: c.chequeNo })}${input.note ? ` – ${input.note}` : ''}`);
        await notifyUsers(tx, auth.tenantId, await usersWithPermission(tx, 'payment.manage'), 'payment.cheque_bounced', { chequeId: id, chequeNo: c.chequeNo, number: c.payment.number, customer: c.payment.customer.name });
      }
      const fresh = await tx.cheque.findUniqueOrThrow({ where: { id } });
      return { ...chequeView(fresh), paymentId: c.paymentId, warning: bounce?.baytCorrection ? ('BAYT_CORRECTION_REQUIRED' as const) : null };
    });
  }
}
