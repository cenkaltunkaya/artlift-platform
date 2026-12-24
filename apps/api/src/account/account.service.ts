import { alreadyDeleted, deleteStamp, deletedInfo, notDeletable, notDeleted, RESTORE_STAMP } from '../common/deletion.js';
import { HttpStatus, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { v5 as uuidv5, v7 as uuidv7 } from 'uuid';
import { z } from 'zod';
import {
  agingBucket,
  AGING_BUCKETS,
  calculateCharge,
  firstWorkdayOfMonth,
  LIST_CAP,
  monthRange,
  previousPeriod,
  proportionalTaxes,
  searchKey,
  type balanceListSchema,
  type entryListSchema,
  type manualEntrySchema,
  type quoteWorkDoneSchema,
  type singleOpeningSchema,
  type workOrderPartialSchema,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { AppError, Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { notifyUsers, usersWithPermission } from '../contracts/common.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  addDaysIso,
  autoAllocate,
  balanceOf,
  balancesOf,
  chargeCutoff,
  D,
  day,
  lockCustomer,
  openRows,
  money,
  postEntry,
  REF,
  reverseEntry,
  serverText,
  todayIso,
  ZERO,
  type Dec,
} from './ledger.js';
import { noteJobError, registerJob, trackJob } from '../common/job-heartbeat.js';

type ManualInput = z.output<typeof manualEntrySchema>;
type OpeningInput = z.output<typeof singleOpeningSchema>;
type PartialInput = z.output<typeof workOrderPartialSchema>;
type WorkDoneInput = z.output<typeof quoteWorkDoneSchema>;
type BalanceQuery = z.output<typeof balanceListSchema>;
type EntryQuery = z.output<typeof entryListSchema>;

const has = (auth: AuthContext, p: string) => auth.permissions.has(p);

/** Ofis görünümü: tüm alanlar (gerekçe, kaynak, aktarım). Müşteri/portal görünümü ayrı (statementRow). */
export function entryView(e: Prisma.AccountEntryGetPayload<object>, extra: { open?: Dec } = {}) {
  return {
    id: e.id,
    number: e.number,
    customerId: e.customerId,
    buildingId: e.buildingId,
    elevatorId: e.elevatorId,
    workOrderId: e.workOrderId,
    entryDate: day(e.entryDate),
    dueDate: day(e.dueDate),
    kind: e.kind,
    direction: e.direction,
    netAmount: money(e.netAmount),
    vatAmount: money(e.vatAmount),
    withholdingAmount: money(e.withholdingAmount),
    totalAmount: money(e.totalAmount),
    currency: e.currency,
    vatRate: e.vatRate ? e.vatRate.toFixed(2) : null,
    withholdingTenths: e.withholdingTenths,
    description: e.description,
    refType: e.refType,
    refId: e.refId,
    invoiceStatus: e.invoiceStatus,
    invoiceNo: e.invoiceNo,
    invoicedAt: e.invoicedAt,
    exportBatchId: e.exportBatchId,
    reversedById: e.reversedById,
    reversalOfId: e.reversalOfId,
    reason: e.reason,
    createdById: e.createdById,
    createdAt: e.createdAt,
    ...(extra.open ? { openAmount: money(extra.open) } : {}),
  };
}

/** Ekstre satırı (müşteriye de gösterilir): iç gerekçe, oluşturan, kaynak kimliği yok. */
function statementRow(e: Prisma.AccountEntryGetPayload<object>, balance: Dec) {
  const debit = e.direction === 'DEBIT' ? e.totalAmount : null;
  const credit = e.direction === 'CREDIT' ? e.totalAmount : null;
  return {
    id: e.id,
    number: e.number,
    date: day(e.entryDate),
    dueDate: day(e.dueDate),
    kind: e.kind,
    description: e.description,
    net: money(e.netAmount),
    vat: money(e.vatAmount),
    withholding: money(e.withholdingAmount),
    debit: money(debit),
    credit: money(credit),
    balance: money(balance),
    invoiceNo: e.invoiceNo,
    reversed: Boolean(e.reversedById),
    isReversal: e.kind === 'REVERSAL',
  };
}
export type StatementRow = ReturnType<typeof statementRow>;

export interface Statement {
  from: string | null;
  to: string | null;
  openingBalance: string;
  closingBalance: string;
  totalDebit: string;
  totalCredit: string;
  rows: StatementRow[];
  /** Dönemdeki toplam hareket sayısı; `truncated` ise `rows` yalnız en yeni STATEMENT_LIMIT.rows satırdır (toplamlar hepsini kapsar). */
  rowCount: number;
  truncated: boolean;
}

const WORK_ORDER_TOTALS_SELECT = {
  id: true, number: true, title: true, status: true, billingStatus: true, customerId: true, buildingId: true, elevatorIds: true, deliveredAt: true,
  quote: { select: { id: true, number: true, revision: true, netTotal: true, vatTotal: true, withholdingTotal: true, grandTotal: true, withholdingTenths: true } },
  extraQuotes: { where: { status: { in: ['APPROVED', 'CONVERTED'] } }, select: { netTotal: true, vatTotal: true, withholdingTotal: true, grandTotal: true } },
} satisfies Prisma.WorkOrderSelect;
type WorkOrderTotalsRow = Prisma.WorkOrderGetPayload<{ select: typeof WORK_ORDER_TOTALS_SELECT }>;
type ChargedRow = { netAmount: Prisma.Decimal; vatAmount: Prisma.Decimal; withholdingAmount: Prisma.Decimal; totalAmount: Prisma.Decimal };

/** İş emrinin teklif + onaylı ek teklif toplamı ve yazılmış (ters kaydı yapılmamış) borçları. */
function workOrderSums(w: WorkOrderTotalsRow, charged: ChargedRow[]) {
  const all = [...(w.quote ? [w.quote] : []), ...w.extraQuotes];
  const sum = (k: 'netTotal' | 'vatTotal' | 'withholdingTotal' | 'grandTotal') => all.reduce((s, q) => s.plus(q[k]), ZERO);
  const base = { net: sum('netTotal'), vat: sum('vatTotal'), withholding: sum('withholdingTotal'), total: sum('grandTotal') };
  const ch = {
    net: charged.reduce((s, e) => s.plus(e.netAmount), ZERO),
    vat: charged.reduce((s, e) => s.plus(e.vatAmount), ZERO),
    withholding: charged.reduce((s, e) => s.plus(e.withholdingAmount), ZERO),
    total: charged.reduce((s, e) => s.plus(e.totalAmount), ZERO),
  };
  return { w, base, charged: ch, hasQuote: Boolean(w.quote) };
}

function billingRow({ w, base, charged, hasQuote }: ReturnType<typeof workOrderSums>, customer: { id: string; name: string } | null) {
  return {
    id: w.id, number: w.number, title: w.title, status: w.status, billingStatus: w.billingStatus, customer, hasQuote,
    quote: w.quote ? { id: w.quote.id, number: w.quote.number, revision: w.quote.revision } : null,
    total: { net: money(base.net), total: money(base.total) },
    charged: { net: money(charged.net), total: money(charged.total) },
    remaining: { net: money(base.net.minus(charged.net)), total: money(base.total.minus(charged.total)) },
  };
}

/** Ekstrede tek seferde dönen en çok satır (nesne: test küçültebilsin). */
export const STATEMENT_LIMIT = { rows: 5000 };

/**
 * Cari, borç ve ters kayıtlar, Açılış Fişi, ekstre, bakiye listesi, ücreti eksik bakımlar, iş emri ve tamirat borçları,
 * ödeme hatırlatması ve günlük taramalar (Aşama 10).
 */
/** Dönemli elle bakım borcunun belirlenimci kaynak anahtarı için ad alanı (uuid v5; değiştirilmez). */
const MANUAL_MAINTENANCE_NS = '6f1c2a5e-8b7d-4c1e-9a3f-2d4b6e8f0a1c';

@Injectable()
export class AccountService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Cari');
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  /** Günlük taramalar saatte bir denenir, Türkiye saatiyle 08:00'den sonra çalışır (testte kapalı, elle çağrılır). */
  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    registerJob('account', 60 * 60_000, 50_000);
    const run = () => {
      const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
      void trackJob('account', async () => {
        if (hour >= 8) await this.scan();
      }).catch((e) => this.logger.error(e));
    };
    setTimeout(run, 50_000).unref();
    this.timer = setInterval(run, 60 * 60_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Tetikleyici reddi (değiştirilemez satır) 409'a çevrilir. */
  async run<T>(tenantId: string, fn: (tx: Tx) => Promise<T>, timeoutMs = 30_000): Promise<T> {
    try {
      return await this.prisma.tx(tenantId, fn, { timeoutMs });
    } catch (e) {
      if (e instanceof Error && !(e instanceof AppError) && /ACCOUNT_ENTRY_IMMUTABLE|PAYMENT_IMMUTABLE|CASH_MOVEMENT_IMMUTABLE/.test(e.message)) throw Errors.conflict('ACCOUNT_ENTRY_IMMUTABLE');
      throw e;
    }
  }

  async locale(tenantId: string) {
    return (await this.settings.get(tenantId)).defaultLocale;
  }

  private async customerFor(tx: Tx, id: string) {
    const c = await tx.customer.findUnique({
      where: { id },
      select: { id: true, name: true, code: true, status: true, archivedAt: true, addVat: true, defaultWithholdingTenths: true, paymentTermDays: true, openingDate: true, taxNumber: true, taxOffice: true, address: true, smsEnabled: true, phone: true },
    });
    if (!c) throw Errors.notFound();
    return c;
  }

  // ---------- Okuma ----------

  /** Cari bakiye listesi + yaşlandırma (0–30 / 31–60 / 61–90 / 90+ gün, açık borçların vadesine göre). */
  async balances(auth: AuthContext, q: BalanceQuery) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const words = q.q ? searchKey(q.q).split(' ').filter(Boolean) : [];
      const having = q.filter === 'debt' ? Prisma.sql`HAVING SUM(CASE WHEN e.direction = 'DEBIT' THEN e.total_amount ELSE -e.total_amount END) > 0`
        : q.filter === 'credit' ? Prisma.sql`HAVING SUM(CASE WHEN e.direction = 'DEBIT' THEN e.total_amount ELSE -e.total_amount END) < 0`
        : q.filter === 'nonzero' ? Prisma.sql`HAVING SUM(CASE WHEN e.direction = 'DEBIT' THEN e.total_amount ELSE -e.total_amount END) <> 0`
        : Prisma.empty;
      const search = words.length ? Prisma.sql`AND ${Prisma.join(words.map((w) => Prisma.sql`c.search LIKE ${`%${w}%`}`), ' AND ')}` : Prisma.empty;
      const join = q.filter === 'all' ? Prisma.sql`LEFT JOIN` : Prisma.sql`JOIN`;
      // 24.12.2026 denetim (ekran-masaustu-para-07): süzgece uyan TÜM carilerin toplamı (sayfadan bağımsız) ve sütuna göre
      // sıralama. Yaş dilimleri `agingOf` ile aynı kural: açık borcun vadesinden bugüne gün sayısı.
      const today = todayIso();
      const base = Prisma.sql`
        WITH bal AS (
          SELECT c.id, c.name, c.code, c.deactivated_at,
                 COALESCE(SUM(CASE WHEN e.direction = 'DEBIT' THEN e.total_amount ELSE -e.total_amount END), 0) AS balance
          FROM customer c ${join} account_entry e ON e.customer_id = c.id
          WHERE c.status = 'ACTIVE' ${search}
          GROUP BY c.id ${having}
        ), od AS (
          SELECT e.customer_id, e.due_date, GREATEST(0, ${today}::date - e.due_date) AS age, e.total_amount - COALESCE(SUM(a.amount), 0) AS open
          FROM account_entry e
          LEFT JOIN account_allocation a ON a.released_at IS NULL AND a.debit_entry_id = e.id
          WHERE e.direction = 'DEBIT' AND e.customer_id IN (SELECT id FROM bal)
          GROUP BY e.id
          HAVING e.total_amount - COALESCE(SUM(a.amount), 0) > 0
        ), ag AS (
          SELECT customer_id,
                 COALESCE(SUM(open) FILTER (WHERE age <= 30), 0) AS d0_30,
                 COALESCE(SUM(open) FILTER (WHERE age > 30 AND age <= 60), 0) AS d31_60,
                 COALESCE(SUM(open) FILTER (WHERE age > 60 AND age <= 90), 0) AS d61_90,
                 COALESCE(SUM(open) FILTER (WHERE age > 90), 0) AS d90_plus,
                 MIN(due_date) AS oldest
          FROM od GROUP BY customer_id
        )`;
      const offset = q.cursor?.startsWith('o:') ? Math.max(0, Number(q.cursor.slice(2)) || 0) : 0;
      const firstPage = !q.cursor;
      const totalsRow = firstPage
        ? (
            await tx.$queryRaw<{ count: bigint; balance: string | null; d0_30: string | null; d31_60: string | null; d61_90: string | null; d90_plus: string | null }[]>`
              ${base}
              SELECT COUNT(*) AS count, SUM(bal.balance)::text AS balance, SUM(ag.d0_30)::text AS d0_30, SUM(ag.d31_60)::text AS d31_60,
                     SUM(ag.d61_90)::text AS d61_90, SUM(ag.d90_plus)::text AS d90_plus
              FROM bal LEFT JOIN ag ON ag.customer_id = bal.id`
          )[0]
        : undefined;
      const totals = totalsRow
        ? {
            count: Number(totalsRow.count),
            balance: money(D(totalsRow.balance ?? '0')),
            aging: Object.fromEntries(AGING_BUCKETS.map((b) => [b, money(D(totalsRow[b] ?? '0'))])),
          }
        : undefined;
      let sortedIds: string[] | null = null;
      let sortedMore = false;
      if (q.sort && q.sort !== 'name') {
        const desc = q.sort.startsWith('-');
        const key = q.sort.replace(/^-/, '');
        // Sütun adı sabit listeden seçilir (kullanıcı metni sorguya girmez).
        const col =
          key === 'name' ? Prisma.sql`bal.name`
          : key === 'balance' ? Prisma.sql`bal.balance`
          : key === 'oldest' ? Prisma.sql`ag.oldest`
          : key === 'd0_30' ? Prisma.sql`COALESCE(ag.d0_30, 0)`
          : key === 'd31_60' ? Prisma.sql`COALESCE(ag.d31_60, 0)`
          : key === 'd61_90' ? Prisma.sql`COALESCE(ag.d61_90, 0)`
          : Prisma.sql`COALESCE(ag.d90_plus, 0)`;
        const dir = desc ? Prisma.sql`DESC NULLS LAST` : Prisma.sql`ASC NULLS LAST`;
        const idRows = await tx.$queryRaw<{ id: string }[]>`
          ${base}
          SELECT bal.id FROM bal LEFT JOIN ag ON ag.customer_id = bal.id
          ORDER BY ${col} ${dir}, bal.name, bal.id
          LIMIT ${q.limit + 1} OFFSET ${offset}`;
        sortedMore = idRows.length > q.limit;
        sortedIds = idRows.slice(0, q.limit).map((r) => r.id);
      }
      const after = sortedIds
        ? Prisma.sql`AND c.id = ANY(${sortedIds}::uuid[])`
        : q.cursor
          ? Prisma.sql`AND (c.name, c.id) > (SELECT name, id FROM customer WHERE id = ${q.cursor}::uuid)`
          : Prisma.empty;
      const rows = await tx.$queryRaw<{ id: string; name: string; code: string | null; deactivated_at: Date | null; balance: string | null }[]>`
        SELECT c.id, c.name, c.code, c.deactivated_at,
               SUM(CASE WHEN e.direction = 'DEBIT' THEN e.total_amount ELSE -e.total_amount END)::text AS balance
        FROM customer c ${join} account_entry e ON e.customer_id = c.id
        WHERE c.status = 'ACTIVE' ${search} ${after}
        GROUP BY c.id ${having}
        ORDER BY c.name, c.id
        LIMIT ${q.limit + 1}`;
      const hasMore = sortedIds ? sortedMore : rows.length > q.limit;
      const order = sortedIds ? new Map(sortedIds.map((id, i) => [id, i])) : null;
      const page = order ? [...rows].sort((x, y) => order.get(x.id)! - order.get(y.id)!) : hasMore ? rows.slice(0, q.limit) : rows;
      const ids = page.map((r) => r.id);
      const aging = await this.agingOf(tx, ids);
      const lastPay = ids.length
        ? await tx.payment.groupBy({ by: ['customerId'], where: { customerId: { in: ids }, reversedAt: null }, _max: { paidOn: true } })
        : [];
      const lastReminder = ids.length
        ? await tx.accountReminder.groupBy({ by: ['customerId'], where: { customerId: { in: ids }, kind: 'SMS_REMINDER' }, _max: { createdAt: true } })
        : [];
      const lp = new Map(lastPay.map((p) => [p.customerId, p._max.paidOn]));
      const lr = new Map(lastReminder.map((p) => [p.customerId!, p._max.createdAt]));
      return {
        items: page.map((r) => ({
          customer: { id: r.id, name: r.name, code: r.code, deactivatedAt: r.deactivated_at },
          balance: money(D(r.balance ?? '0')),
          aging: aging.get(r.id) ?? Object.fromEntries(AGING_BUCKETS.map((b) => [b, '0.00'])),
          lastPaymentOn: lp.get(r.id) ? day(lp.get(r.id)!) : null,
          lastReminderAt: lr.get(r.id) ?? null,
        })),
        nextCursor: hasMore ? (sortedIds ? `o:${offset + q.limit}` : page[page.length - 1]!.id) : null,
        ...(totals ? { totals } : {}),
      };
      // mimari-07: liste tüm hareketleri topladığı için veri büyüdükçe yavaşlar; varsayılan 5 sn sınırı aşılıp ekran
      // hata vermesin diye süre uzatıldı. Kalıcı çözüm (cari başına saklanan bakiye) docs/02-mimari.md "Bilinen sınırlar".
    }, { timeoutMs: 20_000 });
  }

  private async agingOf(tx: Tx, customerIds: string[]) {
    const out = new Map<string, Record<string, string>>();
    if (!customerIds.length) return out;
    const today = todayIso();
    const rows = await tx.$queryRaw<{ customer_id: string; due_date: Date; open: string }[]>`
      SELECT e.customer_id, e.due_date, (e.total_amount - COALESCE(SUM(a.amount), 0))::text AS open
      FROM account_entry e
      LEFT JOIN account_allocation a ON a.released_at IS NULL AND a.debit_entry_id = e.id
      WHERE e.customer_id = ANY(${customerIds}::uuid[]) AND e.direction = 'DEBIT'
      GROUP BY e.id
      HAVING e.total_amount - COALESCE(SUM(a.amount), 0) > 0`;
    for (const r of rows) {
      const m = out.get(r.customer_id) ?? Object.fromEntries(AGING_BUCKETS.map((b) => [b, '0.00']));
      const age = Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - r.due_date.getTime()) / 86_400_000));
      const b = agingBucket(age);
      m[b] = D(m[b]!).plus(D(r.open)).toFixed(2);
      out.set(r.customer_id, m);
    }
    return out;
  }

  /** Cari özeti: bakiye, açık borç, avans, açılış, son tahsilat. */
  summary(auth: AuthContext, customerId: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const c = await this.customerFor(tx, customerId);
      const balance = await balanceOf(tx, customerId);
      const open = await tx.$queryRaw<{ direction: string; open: string }[]>`
        SELECT e.direction, SUM(e.total_amount - COALESCE((SELECT SUM(a.amount) FROM account_allocation a WHERE a.released_at IS NULL AND (a.debit_entry_id = e.id OR a.credit_entry_id = e.id)), 0))::text AS open
        FROM account_entry e WHERE e.customer_id = ${customerId}::uuid GROUP BY e.direction`;
      const opening = await tx.accountEntry.findFirst({ where: { refType: REF.opening, refId: customerId, reversedById: null }, select: { id: true, number: true, entryDate: true, direction: true, totalAmount: true } });
      const lastPayment = await tx.payment.findFirst({ where: { customerId, reversedAt: null }, orderBy: [{ paidOn: 'desc' }, { createdAt: 'desc' }], select: { id: true, number: true, paidOn: true, amount: true, method: true } });
      // Faturalanacaklar sayfasıyla aynı ölçüt (ters kaydı yapılmış satır sayılmaz).
      const toInvoice = await tx.accountEntry.count({ where: { customerId, invoiceStatus: 'TO_INVOICE', reversedById: null } });
      return {
        customer: { id: c.id, name: c.name, code: c.code, addVat: c.addVat, defaultWithholdingTenths: c.defaultWithholdingTenths, paymentTermDays: c.paymentTermDays, openingDate: c.openingDate ? day(c.openingDate) : null },
        balance: money(balance),
        openDebit: money(D(open.find((o) => o.direction === 'DEBIT')?.open ?? '0')),
        unallocatedCredit: money(D(open.find((o) => o.direction === 'CREDIT')?.open ?? '0')),
        opening: opening ? { id: opening.id, number: opening.number, date: day(opening.entryDate), direction: opening.direction, amount: money(opening.totalAmount) } : null,
        lastPayment: lastPayment ? { ...lastPayment, paidOn: day(lastPayment.paidOn), amount: money(lastPayment.amount) } : null,
        toInvoiceCount: toInvoice,
      };
    });
  }

  /** Ekstre: dönem başı bakiye, hareketler (yürüyen bakiye), dönem sonu. Açılış Fişi aynı gündeki satırlardan önce gelir. */
  async statementTx(tx: Tx, customerId: string, from?: string, to?: string): Promise<Statement> {
    const before = from
      ? await tx.$queryRaw<{ b: string | null }[]>`
          SELECT SUM(CASE WHEN direction = 'DEBIT' THEN total_amount ELSE -total_amount END)::text AS b
          FROM account_entry WHERE customer_id = ${customerId}::uuid AND entry_date < ${from}::date AND deleted_at IS NULL`
      : [{ b: '0' }];
    // Silinen hareket ve ters kaydı birlikte gizlenir (açılış bakiyesinden de): toplamları sıfır olduğundan bakiye değişmez.
    const where = { customerId, deletedAt: null, entryDate: { ...(from ? { gte: new Date(`${from}T00:00:00Z`) } : {}), ...(to ? { lte: new Date(`${to}T00:00:00Z`) } : {}) } };
    // Toplamlar ve kapanış bakiyesi satır sınırından bağımsızdır (denetim 24.12.2026, backend-para-20): dönemdeki TÜM
    // hareketlerden veritabanında hesaplanır. Sınır aşılırsa en YENİ satırlar gösterilir, yürüyen bakiye kapanışa bağlanır.
    const sums = await tx.accountEntry.groupBy({ by: ['direction'], where, _sum: { totalAmount: true }, _count: { _all: true } });
    const debit = sums.find((g) => g.direction === 'DEBIT')?._sum.totalAmount ?? ZERO;
    const credit = sums.find((g) => g.direction === 'CREDIT')?._sum.totalAmount ?? ZERO;
    const rowCount = sums.reduce((n, g) => n + g._count._all, 0);
    const limit = STATEMENT_LIMIT.rows;
    const truncated = rowCount > limit;
    const rows = truncated
      ? (await tx.accountEntry.findMany({ where, orderBy: [{ entryDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }], take: limit })).reverse()
      : await tx.accountEntry.findMany({ where, orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] });
    rows.sort((a, b) => a.entryDate.getTime() - b.entryDate.getTime() || Number(b.kind === 'OPENING') - Number(a.kind === 'OPENING'));
    const opening = D(before[0]?.b ?? '0');
    const closing = opening.plus(debit).minus(credit);
    // Gösterilmeyen eski satırların etkisi yürüyen bakiyenin başlangıcına katılır (kesilmemişse = açılış bakiyesi).
    const shown = rows.reduce((s, e) => (e.direction === 'DEBIT' ? s.plus(e.totalAmount) : s.minus(e.totalAmount)), ZERO);
    let bal = closing.minus(shown);
    const out = rows.map((e) => {
      bal = e.direction === 'DEBIT' ? bal.plus(e.totalAmount) : bal.minus(e.totalAmount);
      return statementRow(e, bal);
    });
    return { from: from ?? null, to: to ?? null, openingBalance: opening.toFixed(2), closingBalance: closing.toFixed(2), totalDebit: debit.toFixed(2), totalCredit: credit.toFixed(2), rows: out, rowCount, truncated };
  }

  statement(auth: AuthContext, customerId: string, from?: string, to?: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const c = await this.customerFor(tx, customerId);
      return { customer: { id: c.id, name: c.name, code: c.code }, ...(await this.statementTx(tx, customerId, from, to)) };
    });
  }

  /**
   * Carinin açık borçları (denetim 24.12.2026, web-kod-14): tahsilatı elle eşleştirirken ekran en yeni 40 borca bakıyordu,
   * yıllar önceki ödenmemiş borç listede çıkmıyordu. Sınır yok; tek sorgu. Ters kayıtla kapatılmış ya da silinmiş borç gelmez.
   */
  openDebits(auth: AuthContext, customerId: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      await this.customerFor(tx, customerId);
      const open = (await openRows(tx, customerId)).filter((r) => r.direction === 'DEBIT');
      if (!open.length) return { items: [] };
      const byId = new Map(open.map((r) => [r.id, r]));
      const rows = await tx.accountEntry.findMany({ where: { id: { in: open.map((r) => r.id) }, deletedAt: null, reversedById: null, kind: { not: 'REVERSAL' } } });
      return {
        items: rows
          .map((e) => entryView(e, { open: byId.get(e.id)!.open }))
          .sort((a, b) => new Date(a.entryDate).getTime() - new Date(b.entryDate).getTime() || new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()),
      };
    });
  }

  listEntries(auth: AuthContext, q: EntryQuery) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.accountEntry.findMany({
        where: {
          deletedAt: null,
          ...(q.customerId ? { customerId: q.customerId } : {}),
          ...(q.kind ? { kind: q.kind } : {}),
          ...(q.invoiceStatus ? { invoiceStatus: q.invoiceStatus } : {}),
          entryDate: { ...(q.from ? { gte: new Date(`${q.from}T00:00:00Z`) } : {}), ...(q.to ? { lte: new Date(`${q.to}T00:00:00Z`) } : {}) },
        },
        include: { customer: { select: { id: true, name: true, code: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: q.limit + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      });
      const hasMore = rows.length > q.limit;
      const page = hasMore ? rows.slice(0, q.limit) : rows;
      return { items: page.map((e) => ({ ...entryView(e), customer: e.customer })), nextCursor: hasMore ? page[page.length - 1]!.id : null };
    });
  }

  getEntry(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const e = await tx.accountEntry.findUnique({ where: { id }, include: { customer: { select: { id: true, name: true, code: true } } } });
      if (!e) throw Errors.notFound();
      const allocations = await tx.accountAllocation.findMany({ where: { releasedAt: null, OR: [{ creditEntryId: id }, { debitEntryId: id }] }, orderBy: { createdAt: 'asc' } });
      const otherIds = allocations.map((a) => (a.creditEntryId === id ? a.debitEntryId : a.creditEntryId));
      const others = new Map((await tx.accountEntry.findMany({ where: { id: { in: otherIds } }, select: { id: true, number: true, kind: true } })).map((o) => [o.id, o]));
      const used = allocations.reduce((s, a) => s.plus(a.amount), ZERO);
      return {
        ...entryView(e, { open: e.totalAmount.minus(used) }),
        ...(await deletedInfo(tx, e)),
        customer: e.customer,
        allocations: allocations.map((a) => ({ id: a.id, amount: money(a.amount), manual: a.manual, entry: others.get(a.creditEntryId === id ? a.debitEntryId : a.creditEntryId) ?? null })),
      };
    });
  }

  // ---------- Elle borç/alacak, ters kayıt, Açılış Fişi ----------

  async manual(auth: AuthContext, input: ManualInput, ip: string) {
    return this.run(auth.tenantId, async (tx) => {
      const c = await this.customerFor(tx, input.customerId);
      if (c.status !== 'ACTIVE') throw Errors.conflict('CUSTOMER_IS_PROSPECT');
      if (input.buildingId && !(await tx.building.count({ where: { id: input.buildingId, customerId: c.id } }))) throw Errors.badRequest('BUILDING_NOT_OF_CUSTOMER');
      if (input.elevatorId && !(await tx.elevator.count({ where: { id: input.elevatorId, building: { customerId: c.id } } }))) throw Errors.badRequest('ELEVATOR_NOT_OF_CUSTOMER');
      await lockCustomer(tx, c.id);
      const entryDate = input.entryDate ?? todayIso();
      // Tekrar gönderim: aynı anahtarla yazılmış etkin satır varsa ikinci satır yazılmaz (müşteri kilidi altında).
      if (input.clientId && !input.maintenancePeriod) {
        const prev = await tx.accountEntry.findFirst({ where: { refType: REF.manual, refId: input.clientId, reversedById: null } });
        if (prev) {
          if (prev.customerId !== c.id) throw Errors.conflict('CLIENT_ID_REUSED');
          return entryView(prev);
        }
      }
      const ref = await this.manualMaintenanceGuard(tx, c.id, input, entryDate);
      const t = calculateCharge({ amount: input.amount, vatRate: input.vatRate, addVat: true, withholdingTenths: input.withholdingTenths ?? c.defaultWithholdingTenths });
      const e = await postEntry(tx, {
        ...ref,
        tenantId: auth.tenantId,
        userId: auth.userId,
        customerId: c.id,
        buildingId: input.buildingId ?? null,
        elevatorId: input.elevatorId ?? null,
        entryDate,
        dueDate: input.dueDate ?? addDaysIso(entryDate, input.direction === 'DEBIT' ? c.paymentTermDays : 0),
        kind: input.direction === 'DEBIT' ? 'MANUAL_DEBIT' : 'MANUAL_CREDIT',
        direction: input.direction,
        net: t.net,
        vat: t.vat,
        withholding: t.withholding,
        total: t.total,
        vatRate: t.vatRate,
        withholdingTenths: t.withholdingTenths,
        description: input.description,
        invoiceStatus: input.invoice ? 'TO_INVOICE' : 'NOT_INVOICED',
        reason: input.reason,
      });
      await autoAllocate(tx, auth.tenantId, c.id);
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'account.manual_entry', entityType: 'account_entry', entityId: e.id, after: { ...entryView(e) }, ip });
      return entryView(e);
    });
  }

  /**
   * Kullanıcı denemesi (ofis-burak): bakım borcu bakım tamamlanınca kendiliğinden yazılır; ofis bunu bilmeden aynı ayın
   * bakım ücretini "Elle borç" ile yazınca mükerrer oluyordu. Elle borç bir dönemin bakım ücretiyse (dönem verildiyse
   * veya açıklamada "bakım" geçiyorsa işlem ayı) o dönemin etkin bakım borcu aranır; varsa 409 (numaralarıyla) döner,
   * kullanıcı görüp onaylarsa (confirmDuplicate) yazılır. Dönemli elle bakım borcu cari (+asansör) ve dönem başına
   * tektir: kaynak anahtarı belirlenimci (uuid v5) olduğundan "kaynak başına tek etkin satır" indeksi ikincisini
   * veritabanında da reddeder; ters kaydedilince yenisi yazılabilir.
   */
  private async manualMaintenanceGuard(tx: Tx, customerId: string, input: ManualInput, entryDate: string): Promise<{ refType?: string; refId?: string }> {
    const noRef = input.clientId ? { refType: REF.manual, refId: input.clientId } : {};
    if (input.direction !== 'DEBIT') return noRef;
    const looksLikeMaintenance = /bak[ıi]m|maintenance/i.test(input.description);
    if (!input.maintenancePeriod && !looksLikeMaintenance) return noRef;
    const period = input.maintenancePeriod ?? entryDate.slice(0, 7);
    const periodStart = new Date(`${period}-01T00:00:00Z`);
    const maintenances = await tx.maintenance.findMany({
      where: { period: periodStart, ...(input.elevatorId ? { elevatorId: input.elevatorId } : { elevator: { building: { customerId } } }) },
      select: { id: true },
    });
    const refKey = input.maintenancePeriod ? uuidv5(`${customerId}:${input.elevatorId ?? '*'}:${period}`, MANUAL_MAINTENANCE_NS) : null;
    const existing = await tx.accountEntry.findMany({
      where: {
        customerId,
        reversedById: null,
        direction: 'DEBIT',
        OR: [
          ...(maintenances.length ? [{ refType: REF.maintenance, refId: { in: maintenances.map((m) => m.id) } }] : []),
          ...(refKey ? [{ refType: REF.manualMaintenance, refId: refKey }] : []),
        ],
      },
      select: { number: true, refType: true },
      orderBy: { number: 'asc' },
    });
    if (refKey && existing.some((x) => x.refType === REF.manualMaintenance))
      throw new AppError(HttpStatus.CONFLICT, 'MAINTENANCE_PERIOD_ALREADY_CHARGED', { meta: { period, entries: existing.map((x) => x.number).join(', ') } });
    if (existing.length && !input.confirmDuplicate)
      throw new AppError(HttpStatus.CONFLICT, 'MAINTENANCE_ALREADY_CHARGED', { meta: { period, entries: existing.map((x) => x.number).join(', '), count: existing.length } });
    return refKey ? { refType: REF.manualMaintenance, refId: refKey } : noRef;
  }

  /** Ters kayıt (gerekçeli). Tahsilatın satırı buradan değil, tahsilat ters kaydıyla geri alınır. */
  async reverse(auth: AuthContext, id: string, reason: string, ip: string) {
    const locale = await this.locale(auth.tenantId);
    return this.run(auth.tenantId, async (tx) => {
      const e = await tx.accountEntry.findUnique({ where: { id }, select: { kind: true, refType: true, workOrderId: true } });
      if (!e) throw Errors.notFound();
      if (e.kind === 'PAYMENT') throw Errors.conflict('USE_PAYMENT_REVERSAL');
      const r = await this.reverseIn(tx, auth, locale, id, reason, ip);
      return { reversal: entryView(r.reversal), warning: r.baytCorrection ? 'BAYT_CORRECTION_REQUIRED' : null };
    });
  }

  /**
   * "Sil" (docs/01 §3): ters kaydı yapılmamış hareket önce bugünkü kuralla ters kaydedilir (bakiye düzelir), sonra
   * hareket ve ters kaydı birlikte gizlenir. Tahsilat satırı tahsilattan, ters kaydın kendisi asıl hareketten silinir.
   */
  async deleteEntry(auth: AuthContext, id: string, reason: string, ip: string) {
    const locale = await this.locale(auth.tenantId);
    return this.run(auth.tenantId, (tx) => this.deleteEntryInTx(tx, auth, locale, id, reason, ip));
  }

  async deleteEntryInTx(tx: Tx, auth: AuthContext, locale: string, id: string, reason: string, ip: string, opts: { chain?: boolean } = {}) {
    const e = await tx.accountEntry.findUnique({ where: { id }, select: { id: true, number: true, kind: true, reversedById: true, deletedAt: true } });
    if (!e) throw Errors.notFound();
    if (e.deletedAt) throw alreadyDeleted();
    if (e.kind === 'PAYMENT' || e.kind === 'REVERSAL') throw notDeletable();
    let warning: string | null = null;
    let reversalId = e.reversedById;
    if (!reversalId) {
      const r = await this.reverseIn(tx, auth, locale, id, reason, ip);
      reversalId = r.reversal.id;
      if (r.baytCorrection) warning = 'BAYT_CORRECTION_REQUIRED';
    }
    await tx.accountEntry.updateMany({ where: { id: { in: [id, reversalId] } }, data: deleteStamp(auth.userId) });
    await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'account.delete', entityType: 'account_entry', entityId: id, before: { number: e.number, reversed: Boolean(e.reversedById) }, after: { reversalId, reason, ...(opts.chain ? { chain: true } : {}) }, ip });
    return { ok: true, warning };
  }

  async restoreEntry(auth: AuthContext, id: string, ip: string) {
    await this.run(auth.tenantId, async (tx) => {
      const e = await tx.accountEntry.findUnique({ where: { id }, select: { id: true, number: true, kind: true, reversedById: true, deletedAt: true } });
      if (!e) throw Errors.notFound();
      if (!e.deletedAt) throw notDeleted();
      if (e.kind === 'PAYMENT' || e.kind === 'REVERSAL') throw notDeletable();
      await tx.accountEntry.updateMany({ where: { id: { in: [id, ...(e.reversedById ? [e.reversedById] : [])] } }, data: RESTORE_STAMP });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'account.restore', entityType: 'account_entry', entityId: id, after: { number: e.number }, ip });
    });
    return this.getEntry(auth, id);
  }

  private async reverseIn(tx: Tx, auth: AuthContext, locale: string, id: string, reason: string, ip: string) {
    {
      const r = await reverseEntry(tx, { tenantId: auth.tenantId, userId: auth.userId, locale }, id, reason);
      // Teklif borcu ters kaydedilince teklif "iş yapıldı" listesine döner; iş emri borcu durumu yeniden hesaplanır.
      if (r.original.refType === REF.quote && r.original.refId) await tx.quote.update({ where: { id: r.original.refId }, data: { workDoneAt: null, status: 'APPROVED', convertedAt: null } });
      if (r.original.workOrderId) await this.refreshWorkOrderBilling(tx, r.original.workOrderId);
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'account.reverse',
        entityType: 'account_entry',
        entityId: id,
        before: { number: r.original.number, invoiceStatus: r.original.invoiceStatus },
        after: { reversal: r.reversal.number, reason, baytCorrection: r.baytCorrection },
        ip,
      });
      if (r.baytCorrection) await notifyUsers(tx, auth.tenantId, await usersWithPermission(tx, 'account.export'), 'account.bayt_correction', { entryId: id, number: r.original.number, invoiceNo: r.original.invoiceNo ?? '' });
      return r;
    }
  }

  /** Açılış Fişi yazar (cari başına tek etkin fiş). Çağıran cariyi kilitlemiş olmalı. */
  async writeOpening(tx: Tx, ctx: { tenantId: string; userId: string; locale: string }, customerId: string, date: string, balance: Dec, note: string) {
    const existing = await tx.accountEntry.findFirst({ where: { refType: REF.opening, refId: customerId, reversedById: null }, select: { id: true, number: true } });
    if (existing) throw Errors.conflict('OPENING_EXISTS');
    const amount = balance.abs();
    const e = await postEntry(tx, {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      customerId,
      entryDate: date,
      kind: 'OPENING',
      direction: balance.isNegative() ? 'CREDIT' : 'DEBIT',
      net: amount.toFixed(2),
      total: amount.toFixed(2),
      description: serverText(ctx.locale, 'd_opening'),
      refType: REF.opening,
      refId: customerId,
      // BAYT'ta zaten var: aktarıma girmez.
      invoiceStatus: 'NOT_INVOICED',
      reason: note,
    });
    // updated_at değişmesin (BAYT "değişen cari kartları" sayfası yalnızca kart değişikliğini izler).
    await tx.$executeRaw`UPDATE customer SET opening_date = ${date}::date WHERE id = ${customerId}::uuid`;
    await autoAllocate(tx, ctx.tenantId, customerId);
    return e;
  }

  async singleOpening(auth: AuthContext, customerId: string, input: OpeningInput, ip: string) {
    const locale = await this.locale(auth.tenantId);
    return this.run(auth.tenantId, async (tx) => {
      const c = await this.customerFor(tx, customerId);
      if (c.status !== 'ACTIVE') throw Errors.conflict('CUSTOMER_IS_PROSPECT');
      await lockCustomer(tx, customerId);
      const e = await this.writeOpening(tx, { tenantId: auth.tenantId, userId: auth.userId, locale }, customerId, input.date, D(input.balance), input.note);
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'account.opening', entityType: 'customer', entityId: customerId, after: { entry: e.number, date: input.date, balance: input.balance }, ip });
      return entryView(e);
    });
  }

  // ---------- Bakım borcu ----------

  /**
   * Tamamlanan bakımın borcu (aynı bakım için tek satır; çevrimdışı tekrar gönderim ve tarama tekrarı güvenli).
   * Ücreti boşsa, cari aday ise, asansör montajdaysa veya bakım cari başlangıç/açılış tarihinden önceyse yazılmaz.
   */
  async chargeMaintenanceTx(tx: Tx, tenantId: string, maintenanceId: string, userId: string | null, locale: string) {
    const m = await tx.maintenance.findUnique({
      where: { id: maintenanceId },
      select: {
        id: true, status: true, price: true, completedAt: true, period: true, number: true, redLabelDecision: true,
        elevator: { select: { id: true, code: true, name: true, lifecycle: true, buildingId: true, building: { select: { customerId: true, name: true } } } },
      },
    });
    if (!m || m.status !== 'COMPLETED' || !m.completedAt) return { skipped: 'NOT_COMPLETED' as const };
    if (m.price === null) return { skipped: 'NO_PRICE' as const };
    if (m.elevator.lifecycle !== 'ACTIVE') return { skipped: 'INSTALLING' as const };
    const c = await this.customerFor(tx, m.elevator.building.customerId);
    if (c.status !== 'ACTIVE') return { skipped: 'PROSPECT' as const };
    const s = await this.settings.accountSettings(tenantId);
    const done = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(m.completedAt);
    const cutoff = chargeCutoff(c, s);
    if (cutoff && done < cutoff) return { skipped: 'BEFORE_OPENING' as const };
    await lockCustomer(tx, c.id);
    // Ters kaydedilmiş bir borç varsa da yeniden yazılmaz (düzeltme ofisten bilinçli yapılır).
    if (await tx.accountEntry.count({ where: { refType: REF.maintenance, refId: m.id } })) return { skipped: 'ALREADY' as const };
    // Kırmızı etiket (hata 6): yönetmelik kırmızı etiket sürerken bakım ücreti istenmesini yasaklıyor. Borç sessizce
    // yazılmaz; ofis "yine de yaz" (CHARGE) demedikçe bakım "onay bekleyen" kalır, "yazma" (WAIVE) hiç yazmaz.
    if (m.redLabelDecision === 'WAIVE') return { skipped: 'RED_LABEL_WAIVED' as const };
    if (m.redLabelDecision !== 'CHARGE' && (await redLabelOn(tx, m.elevator.id, done))) {
      await this.redLabelNotice(tx, tenantId, { id: m.id, number: m.number, elevator: `${m.elevator.name} (${m.elevator.code})`, building: m.elevator.building.name });
      return { skipped: 'RED_LABEL' as const };
    }
    const vatRate = (await this.settings.quoteSettings(tenantId)).defaultVatRate;
    const t = calculateCharge({ amount: m.price.toFixed(2), vatRate, addVat: c.addVat, withholdingTenths: c.defaultWithholdingTenths });
    const period = new Intl.DateTimeFormat(locale === 'tr' ? 'tr-TR' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(m.period);
    const e = await postEntry(tx, {
      tenantId,
      userId,
      customerId: c.id,
      buildingId: m.elevator.buildingId,
      elevatorId: m.elevator.id,
      entryDate: done,
      dueDate: addDaysIso(done, c.paymentTermDays),
      kind: 'MAINTENANCE',
      direction: 'DEBIT',
      net: t.net,
      vat: t.vat,
      withholding: t.withholding,
      total: t.total,
      vatRate: t.vatRate,
      withholdingTenths: t.withholdingTenths,
      description: serverText(locale, 'd_maintenance', { elevator: `${m.elevator.name} (${m.elevator.code})`, period, number: m.number ?? '' }),
      refType: REF.maintenance,
      refId: m.id,
      invoiceStatus: 'TO_INVOICE',
    });
    await autoAllocate(tx, tenantId, c.id);
    await this.audit.log(tx, { tenantId, userId, action: 'account.charge_maintenance', entityType: 'maintenance', entityId: m.id, after: { entry: e.number, total: t.total } });
    return { entry: e };
  }

  /** Kırmızı etiket bekletmesi: ofise (cari yönetimi) bakım başına bir kez bildirim. */
  private async redLabelNotice(tx: Tx, tenantId: string, m: { id: string; number: string | null; elevator: string; building: string }) {
    if (await tx.accountReminder.count({ where: { kind: 'RED_LABEL_HOLD', refId: m.id } })) return;
    await tx.accountReminder.create({ data: { tenantId, kind: 'RED_LABEL_HOLD', refId: m.id } });
    await notifyUsers(tx, tenantId, await usersWithPermission(tx, 'account.manage'), 'account.red_label_hold', {
      maintenanceId: m.id,
      number: m.number ?? '',
      elevator: m.elevator,
      building: m.building,
      url: '/account/pending?tab=redLabel',
    });
  }

  /**
   * Kırmızı etiket – onay bekleyen bakımlar: tamamlanmış, ücreti olan, borcu yazılmamış, kararı verilmemiş ve tamamlandığı
   * gün asansörün etiketi kırmızı (aday cari, montajdaki asansör ve başlangıçtan öncekiler hariç).
   */
  async redLabelHolds(auth: AuthContext) {
    const s = await this.settings.accountSettings(auth.tenantId);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.$queryRaw<{ id: string; number: string | null; period: Date; completed_at: Date; elevator_id: string; elevator_code: string; elevator_name: string; building_name: string; customer_id: string; customer_name: string; inspection_id: string; inspection_number: string; fix_deadline: Date | null }[]>`
        SELECT m.id, m.number, m.period, m.completed_at, e.id AS elevator_id, e.code AS elevator_code, e.name AS elevator_name,
               b.name AS building_name, c.id AS customer_id, c.name AS customer_name,
               li.id AS inspection_id, li.number AS inspection_number, li.fix_deadline
        FROM maintenance m
        JOIN elevator e ON e.id = m.elevator_id
        JOIN building b ON b.id = e.building_id
        JOIN customer c ON c.id = b.customer_id
        CROSS JOIN LATERAL (
          SELECT i.id, i.number, i.label_color, i.fix_deadline FROM inspection i
          WHERE i.elevator_id = m.elevator_id AND i.status = 'APPROVED' AND i.archived_at IS NULL
            AND (i.inspected_on IS NULL OR i.inspected_on <= (m.completed_at AT TIME ZONE 'Europe/Istanbul')::date)
          ORDER BY i.inspected_on DESC NULLS LAST, i.created_at DESC, i.id DESC
          LIMIT 1
        ) li
        WHERE m.status = 'COMPLETED' AND m.price IS NOT NULL AND m.red_label_decision IS NULL
          AND li.label_color = 'RED' AND c.status = 'ACTIVE' AND e.lifecycle = 'ACTIVE'
          AND (m.completed_at AT TIME ZONE 'Europe/Istanbul')::date >= COALESCE(c.opening_date, ${s.startDate}::date, '-infinity'::date)
          AND NOT EXISTS (SELECT 1 FROM account_entry x WHERE x.ref_type = 'MAINTENANCE' AND x.ref_id = m.id)
        ORDER BY m.completed_at
        LIMIT ${LIST_CAP.redLabelHolds}`;
      return rows.map((r) => ({
        id: r.id,
        number: r.number,
        period: r.period.toISOString().slice(0, 7),
        completedAt: r.completed_at,
        elevator: { id: r.elevator_id, code: r.elevator_code, name: r.elevator_name },
        building: { name: r.building_name },
        customer: { id: r.customer_id, name: r.customer_name },
        inspection: { id: r.inspection_id, number: r.inspection_number, fixDeadline: r.fix_deadline ? r.fix_deadline.toISOString().slice(0, 10) : null },
      }));
    });
  }

  /**
   * Ofis kararı: "yine de yaz" (CHARGE) aynı işlemde tek borç satırı yazar; "yazma" (WAIVE) borç yazmaz. Karar bir kez
   * verilir (ikinci karar 409); işlem geçmişine yazılır.
   */
  async decideRedLabel(auth: AuthContext, id: string, input: { decision: 'CHARGE' | 'WAIVE'; note: string }, ip: string) {
    const locale = await this.locale(auth.tenantId);
    return this.run(auth.tenantId, async (tx) => {
      const m = await tx.maintenance.findUnique({ where: { id }, select: { id: true, status: true, number: true, redLabelDecision: true, elevator: { select: { code: true } } } });
      if (!m) throw Errors.notFound();
      if (m.status !== 'COMPLETED') throw Errors.conflict('MAINTENANCE_NOT_COMPLETED');
      if (m.redLabelDecision) throw Errors.conflict('RED_LABEL_DECIDED');
      if (await tx.accountEntry.count({ where: { refType: REF.maintenance, refId: id } })) throw Errors.conflict('MAINTENANCE_ALREADY_CHARGED');
      const { count } = await tx.maintenance.updateMany({
        where: { id, redLabelDecision: null },
        data: { redLabelDecision: input.decision, redLabelDecidedById: auth.userId, redLabelDecidedAt: new Date(), version: { increment: 1 } },
      });
      if (!count) throw Errors.conflict('RED_LABEL_DECIDED');
      const r = input.decision === 'CHARGE' ? await this.chargeMaintenanceTx(tx, auth.tenantId, id, auth.userId, locale) : null;
      const entry = r && 'entry' in r && r.entry ? r.entry : null;
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'account.red_label_decision',
        entityType: 'maintenance',
        entityId: id,
        before: { decision: null },
        after: { decision: input.decision, note: input.note, number: m.number, elevator: m.elevator.code, entry: entry?.number ?? null },
        ip,
      });
      return { maintenanceId: id, decision: input.decision, entry: entry ? entryView(entry) : null, skipped: r && 'skipped' in r ? r.skipped : null };
    });
  }

  /** Bakım tamamlandıktan sonra çağrılır. Bakım cari yüzünden asla reddedilmez: hata loglanır, tarama yeniden dener. */
  async chargeMaintenanceSafe(tenantId: string, maintenanceId: string, userId: string | null) {
    try {
      const locale = await this.locale(tenantId);
      return await this.run(tenantId, (tx) => this.chargeMaintenanceTx(tx, tenantId, maintenanceId, userId, locale));
    } catch (e) {
      this.logger.error(`Bakım borcu yazılamadı (${maintenanceId}): ${(e as Error).message}`);
      return { skipped: 'ERROR' as const };
    }
  }

  /** Ücreti eksik bakımlar: tamamlanmış, ücreti boş, borcu yazılmamış (aday cari ve başlangıçtan öncekiler hariç). */
  async missingPrice(auth: AuthContext) {
    const s = await this.settings.accountSettings(auth.tenantId);
    return this.prisma.tx(auth.tenantId, (tx) => this.missingPriceTx(tx, s.startDate));
  }

  private async missingPriceTx(tx: Tx, startDate: string | null) {
    const rows = await tx.$queryRaw<{ id: string; number: string | null; period: Date; completed_at: Date; elevator_id: string; elevator_code: string; elevator_name: string; building_name: string; customer_id: string; customer_name: string }[]>`
      SELECT m.id, m.number, m.period, m.completed_at, e.id AS elevator_id, e.code AS elevator_code, e.name AS elevator_name,
             b.name AS building_name, c.id AS customer_id, c.name AS customer_name
      FROM maintenance m
      JOIN elevator e ON e.id = m.elevator_id
      JOIN building b ON b.id = e.building_id
      JOIN customer c ON c.id = b.customer_id
      WHERE m.status = 'COMPLETED' AND m.price IS NULL AND c.status = 'ACTIVE' AND e.lifecycle = 'ACTIVE'
        AND (m.completed_at AT TIME ZONE 'Europe/Istanbul')::date >= COALESCE(c.opening_date, ${startDate}::date, '-infinity'::date)
        AND NOT EXISTS (SELECT 1 FROM account_entry x WHERE x.ref_type = 'MAINTENANCE' AND x.ref_id = m.id)
      ORDER BY m.completed_at
      LIMIT ${LIST_CAP.missingPrice}`;
    return rows.map((r) => ({
      id: r.id,
      number: r.number,
      period: r.period.toISOString().slice(0, 7),
      completedAt: r.completed_at,
      elevator: { id: r.elevator_id, code: r.elevator_code, name: r.elevator_name },
      building: { name: r.building_name },
      customer: { id: r.customer_id, name: r.customer_name },
    }));
  }

  /** Ofis ücreti eksik bakıma ücret girer: ücret bakım kaydına yazılır ve aynı işlemde tek borç satırı oluşur. */
  async setMaintenancePrice(auth: AuthContext, id: string, price: string, ip: string) {
    const locale = await this.locale(auth.tenantId);
    return this.run(auth.tenantId, async (tx) => {
      const m = await tx.maintenance.findUnique({ where: { id }, select: { id: true, status: true, price: true, number: true } });
      if (!m) throw Errors.notFound();
      if (m.status !== 'COMPLETED') throw Errors.conflict('MAINTENANCE_NOT_COMPLETED');
      if (m.price !== null) throw Errors.conflict('MAINTENANCE_PRICE_SET');
      await tx.maintenance.update({ where: { id }, data: { price: D(price), version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'maintenance.price', entityType: 'maintenance', entityId: id, before: { price: null }, after: { price }, ip });
      const r = await this.chargeMaintenanceTx(tx, auth.tenantId, id, auth.userId, locale);
      return { maintenanceId: id, number: m.number, price, entry: 'entry' in r && r.entry ? entryView(r.entry) : null, skipped: 'skipped' in r ? r.skipped : null };
    });
  }

  // ---------- Tamirat / yedek parça teklifi ----------

  /** Onaylı, işi yapılmamış tamirat/parça teklifleri (borç yazılacaklar). */
  repairQuotes(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.quote.findMany({
        where: { status: 'APPROVED', type: { in: ['REPAIR', 'PARTS'] }, workDoneAt: null, workOrderId: null },
        select: { id: true, number: true, revision: true, type: true, title: true, decidedAt: true, faultId: true, netTotal: true, vatTotal: true, withholdingTotal: true, grandTotal: true, customer: { select: { id: true, name: true } }, building: { select: { id: true, name: true } } },
        orderBy: [{ decidedAt: 'asc' }],
        take: LIST_CAP.repairQuotes,
      });
      return rows.map((q) => ({ ...q, netTotal: money(q.netTotal), vatTotal: money(q.vatTotal), withholdingTotal: money(q.withholdingTotal), grandTotal: money(q.grandTotal) }));
    });
  }

  /**
   * Tamirat/parça teklifinin işi yapıldı: teklif toplamı borç yazılır (vergiler teklifteki oranlarla). Kısmen yapılan
   * işte matrah düşürülebilir (gerekçe zorunlu). Bağlı arıza kapatılınca kendiliğinden (auto) çağrılır.
   */
  async chargeQuoteTx(tx: Tx, ctx: { tenantId: string; userId: string | null; locale: string; ip?: string }, quoteId: string, input: WorkDoneInput, auto = false) {
    const q = await tx.quote.findUnique({
      where: { id: quoteId },
      select: { id: true, number: true, revision: true, type: true, status: true, title: true, workDoneAt: true, workOrderId: true, buildingId: true, elevatorIds: true, netTotal: true, vatTotal: true, withholdingTotal: true, grandTotal: true, withholdingTenths: true, customerId: true },
    });
    if (!q) throw Errors.notFound();
    if (q.type !== 'REPAIR' && q.type !== 'PARTS') throw Errors.conflict('QUOTE_NOT_REPAIR');
    if (q.workDoneAt) throw Errors.conflict('QUOTE_WORK_ALREADY_DONE');
    if (q.status !== 'APPROVED') throw Errors.conflict('QUOTE_NOT_APPROVED');
    if (q.workOrderId) throw Errors.conflict('QUOTE_IS_EXTRA_WORK');
    const c = await this.customerFor(tx, q.customerId);
    if (c.status !== 'ACTIVE') throw Errors.conflict('CUSTOMER_IS_PROSPECT');
    const date = input.entryDate ?? todayIso();
    if (auto) {
      const cutoff = chargeCutoff(c, await this.settings.accountSettings(ctx.tenantId));
      if (cutoff && date < cutoff) return null;
    }
    const net = input.netAmount ? D(input.netAmount) : q.netTotal;
    if (net.gt(q.netTotal)) throw Errors.badRequest('AMOUNT_EXCEEDS_QUOTE', { max: money(q.netTotal) });
    const reduced = net.lt(q.netTotal);
    if (reduced && input.reason.length < 3) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { reason: 'errors.reason_required' } });
    await lockCustomer(tx, c.id);
    const t = reduced
      ? proportionalTaxes(net.toFixed(2), { net: q.netTotal.toFixed(2), vat: q.vatTotal.toFixed(2), withholding: q.withholdingTotal.toFixed(2) })
      : { net: q.netTotal.toFixed(2), vat: q.vatTotal.toFixed(2), withholding: q.withholdingTotal.toFixed(2), total: q.grandTotal.toFixed(2) };
    if (D(t.total).lte(0)) throw Errors.badRequest('AMOUNT_EXCEEDS_QUOTE', { max: money(q.netTotal) });
    const number = q.revision ? `${q.number} / Rev.${q.revision}` : q.number;
    const e = await postEntry(tx, {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      customerId: c.id,
      buildingId: q.buildingId,
      elevatorId: q.elevatorIds.length === 1 ? q.elevatorIds[0]! : null,
      entryDate: date,
      dueDate: addDaysIso(date, c.paymentTermDays),
      kind: 'REPAIR',
      direction: 'DEBIT',
      net: t.net,
      vat: t.vat,
      withholding: t.withholding,
      total: t.total,
      withholdingTenths: q.withholdingTenths,
      description: serverText(ctx.locale, 'd_repair', { number, title: q.title }).trim(),
      refType: REF.quote,
      refId: q.id,
      invoiceStatus: 'TO_INVOICE',
      reason: reduced ? input.reason : '',
    });
    await tx.quote.update({ where: { id: q.id }, data: { workDoneAt: new Date(), status: 'CONVERTED', convertedAt: new Date(), version: { increment: 1 } } });
    await autoAllocate(tx, ctx.tenantId, c.id);
    await this.audit.log(tx, { tenantId: ctx.tenantId, userId: ctx.userId, action: 'account.charge_quote', entityType: 'quote', entityId: q.id, after: { entry: e.number, net: t.net, total: t.total, reduced, reason: input.reason, auto }, ip: ctx.ip });
    return e;
  }

  async quoteWorkDone(auth: AuthContext, quoteId: string, input: WorkDoneInput, ip: string) {
    const locale = await this.locale(auth.tenantId);
    return this.run(auth.tenantId, async (tx) => {
      // Malzemeli yedek parça satışı teklif ekranındaki "Teslim edildi" ile yapılır (stoktan düşüş + borç birlikte);
      // burada yalnız borç yazılırsa malzeme depoda görünmeye devam ederdi.
      const parts = await tx.quote.findFirst({ where: { id: quoteId, type: 'PARTS', faultId: null, lines: { some: { materialId: { not: null } } } }, select: { id: true } });
      // Depo çıkışı daha önce yapılmış ve duruyorsa (borç ters kaydedilmiş teklif) yalnız borç yeniden yazılır (backend-para-08).
      const issued = parts ? await tx.stockMovement.count({ where: { refType: 'QUOTE', refId: quoteId, reversedById: null } }) : 0;
      if (parts && !issued) throw Errors.conflict('QUOTE_DELIVER_ON_QUOTE');
      const e = await this.chargeQuoteTx(tx, { tenantId: auth.tenantId, userId: auth.userId, locale, ip }, quoteId, input);
      return entryView(e!);
    });
  }

  /** Arıza kapatılınca bağlı onaylı tamirat/parça teklifleri "iş yapıldı" olur (hata arızayı bozmaz). */
  async chargeFaultQuotesSafe(tenantId: string, faultId: string, userId: string | null) {
    try {
      const locale = await this.locale(tenantId);
      const ids = await this.prisma.tx(tenantId, async (tx) =>
        (await tx.quote.findMany({ where: { faultId, status: 'APPROVED', type: { in: ['REPAIR', 'PARTS'] }, workDoneAt: null, workOrderId: null }, select: { id: true } })).map((q) => q.id),
      );
      for (const id of ids) await this.run(tenantId, (tx) => this.chargeQuoteTx(tx, { tenantId, userId, locale }, id, { reason: '' }, true));
    } catch (e) {
      this.logger.error(`Arıza teklif borcu yazılamadı (${faultId}): ${(e as Error).message}`);
    }
  }

  // ---------- Revizyon / montaj iş emri ----------

  /** Teklif + onaylı ek tekliflerin toplamları (kısmi borç sınırı) ve yazılmış iş emri borçları. */
  private async workOrderTotals(tx: Tx, workOrderId: string) {
    const w = await tx.workOrder.findUnique({ where: { id: workOrderId }, select: WORK_ORDER_TOTALS_SELECT });
    if (!w) throw Errors.notFound();
    const charged = await tx.accountEntry.findMany({ where: { workOrderId, reversedById: null, kind: { in: ['WORK_ORDER', 'WORK_ORDER_PARTIAL'] } }, select: { netAmount: true, vatAmount: true, withholdingAmount: true, totalAmount: true } });
    return workOrderSums(w, charged);
  }

  private async refreshWorkOrderBilling(tx: Tx, workOrderId: string) {
    const { w, base, charged } = await this.workOrderTotals(tx, workOrderId);
    const status = w.status === 'DELIVERED' ? (charged.net.gte(base.net) && base.net.gt(0) ? 'DONE' : 'PENDING') : charged.net.gt(0) ? 'PARTIAL' : 'NONE';
    if (status !== w.billingStatus) await tx.workOrder.update({ where: { id: workOrderId }, data: { billingStatus: status } });
  }

  /** İş emri borç listesi (faturalanacak iş emirleri): teklif + ek teklif toplamı, yazılan ve kalan. */
  workOrderBilling(auth: AuthContext, status?: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.workOrder.findMany({
        where: { status: { not: 'CANCELLED' }, ...(status && status !== 'OPEN' ? { billingStatus: status } : { billingStatus: { in: ['PARTIAL', 'PENDING'] } }) },
        select: { id: true },
        orderBy: { createdAt: 'desc' },
        take: LIST_CAP.workOrderBilling,
      });
      // Satır başına ayrı sorgu yerine toplu okuma (denetim 24.12.2026, backend-para-20): iş emirleri, yazılan borçlar ve cariler üç sorguda.
      const ids = rows.map((r) => r.id);
      if (!ids.length) return [];
      const [ws, entries] = await Promise.all([
        tx.workOrder.findMany({ where: { id: { in: ids } }, select: WORK_ORDER_TOTALS_SELECT }),
        tx.accountEntry.findMany({ where: { workOrderId: { in: ids }, reversedById: null, kind: { in: ['WORK_ORDER', 'WORK_ORDER_PARTIAL'] } }, select: { workOrderId: true, netAmount: true, vatAmount: true, withholdingAmount: true, totalAmount: true } }),
      ]);
      const customers = new Map((await tx.customer.findMany({ where: { id: { in: [...new Set(ws.map((w) => w.customerId))] } }, select: { id: true, name: true } })).map((c) => [c.id, c]));
      const byId = new Map(ws.map((w) => [w.id, w]));
      const out = [];
      for (const id of ids) {
        const w = byId.get(id);
        if (!w) continue;
        out.push(billingRow(workOrderSums(w, entries.filter((e) => e.workOrderId === id)), customers.get(w.customerId) ?? null));
      }
      return out;
    });
  }

  /** Tek iş emrinin borç özeti (iptal edilmiş iş emri de görünür; kısmi borç yine yazılamaz). */
  workOrderBillingOne(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, (tx) => this.workOrderBillingRow(tx, id));
  }

  private async workOrderBillingRow(tx: Tx, id: string) {
    const t = await this.workOrderTotals(tx, id);
    return billingRow(t, await tx.customer.findUnique({ where: { id: t.w.customerId }, select: { id: true, name: true } }));
  }

  /** Kısmi borç (avans, ara ödeme): toplamı teklif + onaylı ek teklif matrahını geçemez. Teslimden önce yazılır. */
  async workOrderPartial(auth: AuthContext, workOrderId: string, input: PartialInput, ip: string) {
    const locale = await this.locale(auth.tenantId);
    return this.run(auth.tenantId, async (tx) => {
      const first = await this.workOrderTotals(tx, workOrderId);
      await lockCustomer(tx, first.w.customerId);
      const { w, base, charged, hasQuote } = await this.workOrderTotals(tx, workOrderId);
      if (w.status === 'CANCELLED') throw Errors.conflict('WORK_ORDER_CANCELLED');
      if (w.status === 'DELIVERED') throw Errors.conflict('WORK_ORDER_DELIVERED');
      if (!hasQuote) throw Errors.conflict('WORK_ORDER_NO_QUOTE');
      const c = await this.customerFor(tx, w.customerId);
      if (c.status !== 'ACTIVE') throw Errors.conflict('CUSTOMER_IS_PROSPECT');
      const net = D(input.netAmount);
      if (charged.net.plus(net).gt(base.net)) throw Errors.conflict('PARTIAL_EXCEEDS_TOTAL');
      const t = proportionalTaxes(net.toFixed(2), { net: base.net.toFixed(2), vat: base.vat.toFixed(2), withholding: base.withholding.toFixed(2) });
      const date = input.entryDate ?? todayIso();
      const e = await postEntry(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        customerId: c.id,
        buildingId: w.buildingId,
        workOrderId: w.id,
        entryDate: date,
        dueDate: addDaysIso(date, c.paymentTermDays),
        kind: 'WORK_ORDER_PARTIAL',
        direction: 'DEBIT',
        net: t.net,
        vat: t.vat,
        withholding: t.withholding,
        total: t.total,
        withholdingTenths: w.quote?.withholdingTenths ?? 0,
        description: serverText(locale, 'd_workOrderPartial', { number: w.number, text: input.description }),
        refType: REF.workOrderPartial,
        refId: uuidv7(),
        invoiceStatus: 'TO_INVOICE',
      });
      await tx.workOrder.update({ where: { id: w.id }, data: { billingStatus: 'PARTIAL' } });
      await autoAllocate(tx, auth.tenantId, c.id);
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'account.work_order_partial', entityType: 'work_order', entityId: w.id, after: { entry: e.number, net: t.net, total: t.total, chargedNet: charged.net.plus(net).toFixed(2), capNet: base.net.toFixed(2) }, ip });
      return entryView(e);
    });
  }

  /**
   * Teslimde kalan tutar kendiliğinden "faturalanacak" borç olur: matrah = toplam − kısmi borçlar; vergiler de toplamdan
   * kısmi borçların vergileri düşülerek (toplamlar birebir tutar). Teklifsiz iş emri "borç yazılacak" (PENDING) kalır.
   */
  async chargeWorkOrderTx(tx: Tx, tenantId: string, workOrderId: string, userId: string | null, locale: string, auto: boolean, manual: { entryDate?: string; ip?: string } | null = null) {
    const first = await this.workOrderTotals(tx, workOrderId);
    if (manual) {
      if (first.w.status === 'CANCELLED') throw Errors.conflict('WORK_ORDER_CANCELLED');
      if (first.w.status !== 'DELIVERED') throw Errors.conflict('WORK_ORDER_NOT_DELIVERED');
      if (!first.hasQuote) throw Errors.conflict('WORK_ORDER_NO_QUOTE');
    }
    if (first.w.status !== 'DELIVERED' || !first.hasQuote) return null;
    const c = await this.customerFor(tx, first.w.customerId);
    if (manual && c.status !== 'ACTIVE') throw Errors.conflict('CUSTOMER_IS_PROSPECT');
    if (c.status !== 'ACTIVE') return null;
    if (auto && first.w.deliveredAt) {
      const cutoff = chargeCutoff(c, await this.settings.accountSettings(tenantId));
      const delivered = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(first.w.deliveredAt);
      if (cutoff && delivered < cutoff) return null;
    }
    await lockCustomer(tx, c.id);
    // Kendiliğinden yazımda ters kaydı yapılmış eski borç da sayılır (ofis bilerek geri aldı; tarama yeniden yazmaz).
    // Elle "Kalan tutarı borç yaz" yalnız geçerli borca bakar (denetim backend-para-09).
    if (await tx.accountEntry.count({ where: { refType: REF.workOrder, refId: workOrderId, ...(manual ? { reversedById: null } : {}) } })) {
      if (manual) throw Errors.conflict('WORK_ORDER_ALREADY_CHARGED');
      return null;
    }
    const { w, base, charged } = await this.workOrderTotals(tx, workOrderId);
    const net = base.net.minus(charged.net);
    if (net.lte(0)) {
      await tx.workOrder.update({ where: { id: w.id }, data: { billingStatus: 'DONE' } });
      if (manual) throw Errors.conflict('WORK_ORDER_ALREADY_CHARGED');
      return null;
    }
    const vat = Prisma.Decimal.max(base.vat.minus(charged.vat), ZERO);
    const withholding = Prisma.Decimal.max(base.withholding.minus(charged.withholding), ZERO);
    const date = manual?.entryDate ?? todayIso();
    const e = await postEntry(tx, {
      tenantId,
      userId,
      customerId: c.id,
      buildingId: w.buildingId,
      workOrderId: w.id,
      entryDate: date,
      dueDate: addDaysIso(date, c.paymentTermDays),
      kind: 'WORK_ORDER',
      direction: 'DEBIT',
      net: net.toFixed(2),
      vat: vat.toFixed(2),
      withholding: withholding.toFixed(2),
      total: net.plus(vat).minus(withholding).toFixed(2),
      withholdingTenths: w.quote?.withholdingTenths ?? 0,
      description: serverText(locale, charged.net.gt(0) ? 'd_workOrderRest' : 'd_workOrder', { number: w.number, title: w.title }).trim(),
      refType: REF.workOrder,
      refId: w.id,
      invoiceStatus: 'TO_INVOICE',
    });
    await tx.workOrder.update({ where: { id: w.id }, data: { billingStatus: 'DONE' } });
    await autoAllocate(tx, tenantId, c.id);
    await this.audit.log(tx, { tenantId, userId, action: 'account.charge_work_order', entityType: 'work_order', entityId: w.id, after: { entry: e.number, net: net.toFixed(2), total: e.totalAmount.toFixed(2), ...(manual ? { manual: true } : {}) }, ...(manual?.ip ? { ip: manual.ip } : {}) });
    return e;
  }

  /**
   * "Kalan tutarı borç yaz" (denetim 24.12.2026, backend-para-09): teslim edilmiş iş emrinin borcu ters kaydedildiyse
   * kalan tutar (teklif + onaylı ek teklif − geçerli kısmi borçlar) elle yeniden yazılır; iş emri "borç yazılacak"
   * listesinden düşer. Geçerli bir teslim borcu varsa 409.
   */
  async workOrderChargeRemaining(auth: AuthContext, workOrderId: string, input: { entryDate?: string }, ip: string) {
    const locale = await this.locale(auth.tenantId);
    return this.run(auth.tenantId, async (tx) => {
      const e = await this.chargeWorkOrderTx(tx, auth.tenantId, workOrderId, auth.userId, locale, false, { entryDate: input.entryDate, ip });
      return entryView(e!);
    });
  }

  async chargeWorkOrderSafe(tenantId: string, workOrderId: string, userId: string | null) {
    try {
      const locale = await this.locale(tenantId);
      return await this.run(tenantId, (tx) => this.chargeWorkOrderTx(tx, tenantId, workOrderId, userId, locale, false));
    } catch (e) {
      this.logger.error(`İş emri borcu yazılamadı (${workOrderId}): ${(e as Error).message}`);
      return null;
    }
  }

  // ---------- Cari arşiv kuralı ----------

  /** Bakiyesi olan cari arşivlenmez; "pasife al" önerilir. */
  async assertNoBalance(tx: Tx, customerId: string) {
    const b = await balanceOf(tx, customerId);
    if (!b.isZero()) throw new AppError(HttpStatus.CONFLICT, 'CUSTOMER_HAS_BALANCE', { meta: { balance: b.toFixed(2), suggestion: 'DEACTIVATE' } });
  }

  // ---------- Günlük taramalar ----------

  /**
   * Tüm firmalar (tekrar çalıştırmak güvenli; tekil günlük kaydı): kaçan borçları yazar (bakım, teslim edilen iş emri),
   * personel kasasında süresi geçen tahsilat uyarısı (teknisyen + ofis + yetkili, tahsilat başına bir kez), çek vadesi,
   * ücreti eksik bakımlar (günlük toplu), ayın ilk iş günü "geçen ayın faturalanacakları hazır".
   */
  async scan(now = new Date()) {
    const result = { charged: 0, handover: 0, cheques: 0, missingPrice: 0, invoiceReady: 0 };
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
    const tenants = await this.prisma.client.tenant.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
    for (const t of tenants) {
      try {
        const s = await this.settings.accountSettings(t.id);
        const locale = await this.locale(t.id);
        // 1) Kaçan borçlar (sunucu kapanması vb.): ücreti olan, borcu yazılmamış bakımlar ve teslim edilmiş iş emirleri.
        const pending = await this.prisma.tx(t.id, async (tx) => {
          const ms = await tx.$queryRaw<{ id: string }[]>`
            SELECT m.id FROM maintenance m
            JOIN elevator e ON e.id = m.elevator_id
            JOIN building b ON b.id = e.building_id
            JOIN customer c ON c.id = b.customer_id
            WHERE m.status = 'COMPLETED' AND m.price IS NOT NULL AND e.lifecycle = 'ACTIVE' AND c.status = 'ACTIVE'
              AND (m.completed_at AT TIME ZONE 'Europe/Istanbul')::date >= COALESCE(c.opening_date, ${s.startDate}::date, '-infinity'::date)
              AND NOT EXISTS (SELECT 1 FROM account_entry x WHERE x.ref_type = 'MAINTENANCE' AND x.ref_id = m.id)
              -- Kırmızı etiket: "yazma" kararlılar ve ofis kararı bekleyenler taramada tekrar denenmez (kuyruğu tıkamasın).
              AND m.red_label_decision IS DISTINCT FROM 'WAIVE'
              AND NOT (m.red_label_decision IS NULL AND EXISTS (SELECT 1 FROM account_reminder r WHERE r.kind = 'RED_LABEL_HOLD' AND r.ref_id = m.id))
            ORDER BY m.completed_at LIMIT 500`;
          const ws = await tx.workOrder.findMany({ where: { status: 'DELIVERED', billingStatus: { in: ['PENDING', 'PARTIAL'] }, quoteId: { not: null } }, select: { id: true }, take: 200 });
          return { ms: ms.map((m) => m.id), ws: ws.map((w) => w.id) };
        });
        for (const id of pending.ms) {
          const r = await this.run(t.id, (tx) => this.chargeMaintenanceTx(tx, t.id, id, null, locale));
          if ('entry' in r) result.charged++;
        }
        for (const id of pending.ws) if (await this.run(t.id, (tx) => this.chargeWorkOrderTx(tx, t.id, id, null, locale, true))) result.charged++;

        await this.prisma.tx(t.id, async (tx) => {
          // 2) Personel kasasında teslim edilmeyen tahsilat
          const limit = new Date(now.getTime() - s.handoverDays * 86_400_000);
          const overdue = await tx.payment.findMany({
            where: { reversedAt: null, handedOverAt: null, cashAccount: { type: 'STAFF' }, createdAt: { lte: limit } },
            select: { id: true, number: true, amount: true, createdAt: true, collectedById: true, customer: { select: { name: true } } },
          });
          if (overdue.length) {
            const done = new Set((await tx.accountReminder.findMany({ where: { kind: 'HANDOVER_OVERDUE', refId: { in: overdue.map((p) => p.id) } }, select: { refId: true } })).map((r) => r.refId));
            const office = await usersWithPermission(tx, 'payment.manage');
            for (const p of overdue.filter((x) => !done.has(x.id))) {
              await tx.accountReminder.create({ data: { tenantId: t.id, kind: 'HANDOVER_OVERDUE', refId: p.id } });
              const days = Math.floor((now.getTime() - p.createdAt.getTime()) / 86_400_000);
              await notifyUsers(tx, t.id, [...(p.collectedById ? [p.collectedById] : []), ...office], 'payment.handover_overdue', { paymentId: p.id, number: p.number, customer: p.customer.name, amount: money(p.amount), days });
              result.handover++;
            }
          }
          // 3) Çek vadesi
          const due = addDaysIso(today, s.chequeReminderDays);
          const cheques = await tx.cheque.findMany({
            where: { status: { in: ['IN_PORTFOLIO', 'DEPOSITED'] }, dueOn: { lte: new Date(`${due}T00:00:00Z`) }, payment: { reversedAt: null } },
            select: { id: true, chequeNo: true, dueOn: true, bank: true, payment: { select: { id: true, number: true, amount: true, customer: { select: { name: true } } } } },
          });
          if (cheques.length) {
            const done = new Set((await tx.accountReminder.findMany({ where: { kind: 'CHEQUE_DUE', refId: { in: cheques.map((c) => c.id) } }, select: { refId: true } })).map((r) => r.refId));
            const office = await usersWithPermission(tx, 'payment.manage');
            for (const c of cheques.filter((x) => !done.has(x.id))) {
              await tx.accountReminder.create({ data: { tenantId: t.id, kind: 'CHEQUE_DUE', refId: c.id } });
              await notifyUsers(tx, t.id, office, 'payment.cheque_due', { chequeId: c.id, chequeNo: c.chequeNo, dueOn: day(c.dueOn), bank: c.bank, number: c.payment.number, customer: c.payment.customer.name, amount: money(c.payment.amount) });
              result.cheques++;
            }
          }
          // 4) Ücreti eksik bakımlar (günde tek toplu bildirim)
          const missing = await this.missingPriceTx(tx, s.startDate);
          if (missing.length && !(await tx.accountReminder.count({ where: { kind: 'MISSING_PRICE', refDate: new Date(`${today}T00:00:00Z`) } }))) {
            await tx.accountReminder.create({ data: { tenantId: t.id, kind: 'MISSING_PRICE', refDate: new Date(`${today}T00:00:00Z`) } });
            await notifyUsers(tx, t.id, await usersWithPermission(tx, 'account.manage'), 'account.missing_price', { count: missing.length });
            result.missingPrice++;
          }
          // 5) Ayın ilk iş günü: geçen ayın faturalanacakları hazır
          const period = today.slice(0, 7);
          if (today === firstWorkdayOfMonth(period, await this.settings.workHours(t.id))) {
            const monthStart = new Date(`${period}-01T00:00:00Z`);
            if (!(await tx.accountReminder.count({ where: { kind: 'INVOICE_READY', refDate: monthStart } }))) {
              const prev = monthRange(previousPeriod(period));
              const count = await tx.accountEntry.count({ where: { invoiceStatus: 'TO_INVOICE', entryDate: { gte: new Date(`${prev.from}T00:00:00Z`), lte: new Date(`${prev.to}T00:00:00Z`) } } });
              await tx.accountReminder.create({ data: { tenantId: t.id, kind: 'INVOICE_READY', refDate: monthStart } });
              if (count) await notifyUsers(tx, t.id, await usersWithPermission(tx, 'account.export'), 'account.invoice_ready', { period: previousPeriod(period), count });
              if (count) result.invoiceReady++;
            }
          }
        });
      } catch (e) {
        this.logger.error(`Cari taraması hata verdi (${t.id}): ${(e as Error).message}`);
        noteJobError(e);
      }
    }
    return result;
  }
}

/**
 * Bakımın tamamlandığı gün (Europe/Istanbul) asansörün etiketi kırmızı mıydı: o güne kadarki en son onaylı (arşivde
 * olmayan) denetim kaydı. Tarihsiz başlangıç kaydı en eski sayılır.
 */
async function redLabelOn(tx: Tx, elevatorId: string, day: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ label_color: string }[]>`
    SELECT i.label_color::text AS label_color FROM inspection i
    WHERE i.elevator_id = ${elevatorId}::uuid AND i.status = 'APPROVED' AND i.archived_at IS NULL
      AND (i.inspected_on IS NULL OR i.inspected_on <= ${day}::date)
    ORDER BY i.inspected_on DESC NULLS LAST, i.created_at DESC, i.id DESC
    LIMIT 1`;
  return rows[0]?.label_color === 'RED';
}
