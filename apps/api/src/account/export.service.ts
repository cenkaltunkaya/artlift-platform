import { Inject, Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';
import { type exportCreateSchema, type toInvoiceQuerySchema } from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { nextDocumentNumber } from '../db/document-sequence.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { StorageService } from '../storage/storage.service.js';
import { readTable } from '../import/table.js';
import { Prisma } from '../generated/prisma/client.js';
import { ACCOUNTING_EXPORTER, type AccountingExporter, type ExportCancelledPaymentRow, type ExportCustomerRow, type ExportInvoiceRow, type ExportPaymentRow } from './accounting-exporter.js';
import { entryView } from './account.service.js';
import { day, money, SEQ, ZERO } from './ledger.js';

type ToInvoiceQuery = z.output<typeof toInvoiceQuerySchema>;
type CreateInput = z.output<typeof exportCreateSchema>;

const entryInclude = {
  customer: { select: { id: true, name: true, code: true, taxNumber: true, taxOffice: true, eInvoice: true } },
} satisfies Prisma.AccountEntryInclude;

/**
 * Faturalanacaklar ve BAYT aktarımı (Aşama 10). Aktarılan satırlar "Aktarıldı" olur ve ikinci kez aktarılmaz;
 * aktarım gerekçeyle geri alınabilir. BAYT'ta kesilen faturanın numarası tek tek veya liste yüklenerek yazılır.
 */
@Injectable()
export class ExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly storage: StorageService,
    @Inject(ACCOUNTING_EXPORTER) private readonly exporter: AccountingExporter,
  ) {}

  private where(q: { from?: string; to?: string; customerIds?: string[] }): Prisma.AccountEntryWhereInput {
    return {
      invoiceStatus: 'TO_INVOICE',
      reversedById: null,
      deletedAt: null,
      ...(q.customerIds?.length ? { customerId: { in: q.customerIds } } : {}),
      entryDate: { ...(q.from ? { gte: new Date(`${q.from}T00:00:00Z`) } : {}), ...(q.to ? { lte: new Date(`${q.to}T00:00:00Z`) } : {}) },
    };
  }

  /**
   * Faturalanacaklar: cari başına satırlar (bakımlar asansör ve ay bilgisiyle), toplamlar; cari kodu boşsa uyarı.
   * Ar-Ge 19.12.2026: dönem verilmezse "tüm bekleyenler" gelir (sayfa geçen ayla açılıp boş görünüyordu, cari kartı
   * ise satır var diyordu). Dönen from/to, bekleyen en eski satırdan bugüne (aktarım bu aralıkla yapılır).
   */
  toInvoice(auth: AuthContext, q: ToInvoiceQuery) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.accountEntry.findMany({ where: this.where(q), include: entryInclude, orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }], take: 5000 });
      const todayText = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());
      const newest = rows.length ? day(rows[rows.length - 1]!.entryDate) : null;
      const range = { from: q.from ?? (rows.length ? day(rows[0]!.entryDate) : todayText), to: q.to ?? (newest && newest > todayText ? newest : todayText) };
      const groups = new Map<string, { customer: (typeof rows)[number]['customer']; missingCode: boolean; rows: ReturnType<typeof entryView>[]; net: Prisma.Decimal; total: Prisma.Decimal }>();
      for (const e of rows) {
        const g = groups.get(e.customerId) ?? { customer: e.customer, missingCode: !e.customer.code, rows: [], net: ZERO, total: ZERO };
        const sign = e.direction === 'DEBIT' ? 1 : -1;
        g.rows.push(entryView(e));
        g.net = g.net.plus(e.netAmount.times(sign));
        g.total = g.total.plus(e.totalAmount.times(sign));
        groups.set(e.customerId, g);
      }
      const list = [...groups.values()].sort((a, b) => a.customer.name.localeCompare(b.customer.name, 'tr'));
      return {
        from: range.from,
        to: range.to,
        all: !q.from && !q.to,
        customers: list.map((g) => ({ customer: g.customer, missingCode: g.missingCode, net: money(g.net), total: money(g.total), entries: g.rows })),
        warnings: list.filter((g) => g.missingCode).map((g) => ({ code: 'CUSTOMER_CODE_MISSING', customer: { id: g.customer.id, name: g.customer.name } })),
        count: rows.length,
      };
    });
  }

  private async serviceCode(tx: Tx, tenantId: string, entries: { kind: string; workOrderId: string | null }[]) {
    const codes = (await this.settings.accountSettings(tenantId)).serviceCodes;
    const woIds = [...new Set(entries.map((e) => e.workOrderId).filter((x): x is string => Boolean(x)))];
    const types = new Map((await tx.workOrder.findMany({ where: { id: { in: woIds } }, select: { id: true, type: true } })).map((w) => [w.id, w.type]));
    return (e: { kind: string; workOrderId: string | null }) => {
      if (e.kind === 'MAINTENANCE') return codes.maintenance;
      if (e.kind === 'REPAIR') return codes.repair;
      if (e.workOrderId) return types.get(e.workOrderId) === 'INSTALLATION' ? codes.installation : codes.revision;
      return codes.other;
    };
  }

  /** Aktarım dosyası oluşturur; satırlar "Aktarıldı" olur. Aynı satır ikinci kez gelmez (satır kilidiyle). */
  async create(auth: AuthContext, input: CreateInput, ip: string) {
    if (input.to < input.from) throw Errors.badRequest('END_BEFORE_START');
    const locale = (await this.settings.get(auth.tenantId)).defaultLocale;
    // İşlem hata verirse yazılan aktarım dosyası diskten silinir (backend-para-21).
    return this.storage.withCleanup((put) => this.prisma.tx(
      auth.tenantId,
      async (tx) => {
        const where = this.where(input);
        const candidates = await tx.accountEntry.findMany({ where, select: { id: true } });
        // Eşzamanlı iki aktarım aynı satırı alamasın: satırlar kilitlenir, durum yeniden okunur.
        if (candidates.length) await tx.$queryRaw`SELECT id FROM account_entry WHERE id = ANY(${candidates.map((c) => c.id)}::uuid[]) FOR NO KEY UPDATE`;
        const entries = await tx.accountEntry.findMany({ where: { ...where, id: { in: candidates.map((c) => c.id) } }, include: entryInclude, orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }] });
        const payments = await tx.payment.findMany({
          where: {
            exportBatchId: null,
            reversedAt: null,
            paidOn: { gte: new Date(`${input.from}T00:00:00Z`), lte: new Date(`${input.to}T00:00:00Z`) },
            ...(input.customerIds?.length ? { customerId: { in: input.customerIds } } : {}),
          },
          include: { customer: { select: { id: true, name: true, code: true } }, cashAccount: { select: { accountingCode: true } } },
          orderBy: [{ paidOn: 'asc' }, { number: 'asc' }],
        });
        // Daha önce aktarılmış ve sonradan geri alınmış tahsilatlar (backend-para-13): dönemden bağımsız, henüz
        // bildirilmemiş olanların hepsi bu dosyanın "İptal edilen tahsilatlar" bölümüne girer.
        const cancelled = await tx.payment.findMany({
          where: { exportBatchId: { not: null }, reversedAt: { not: null }, reversalExportBatchId: null, ...(input.customerIds?.length ? { customerId: { in: input.customerIds } } : {}) },
          include: { customer: { select: { id: true, name: true, code: true } }, cashAccount: { select: { accountingCode: true } } },
          orderBy: [{ reversedAt: 'asc' }, { number: 'asc' }],
        });
        if (!entries.length && !payments.length && !cancelled.length) throw Errors.conflict('NOTHING_TO_EXPORT');
        const batchNo = new Map((await tx.exportBatch.findMany({ where: { id: { in: [...new Set(cancelled.map((p) => p.exportBatchId!))] } }, select: { id: true, number: true } })).map((b) => [b.id, b.number]));
        const cancelledRows: ExportCancelledPaymentRow[] = cancelled.map((p) => ({
          receiptNo: p.number,
          date: day(p.paidOn),
          customerCode: p.customer.code ?? '',
          customerName: p.customer.name,
          method: p.method,
          accountCode: p.cashAccount.accountingCode ?? '',
          amount: p.amount.toFixed(2),
          cancelledOn: new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(p.reversedAt!),
          exportNo: batchNo.get(p.exportBatchId!) ?? '',
          reason: p.reverseReason ?? '',
        }));
        const customerIds = [...new Set([...entries.map((e) => e.customerId), ...payments.map((p) => p.customerId)])];
        const custs = await tx.customer.findMany({ where: { id: { in: customerIds } } });
        const cardRows = custs.filter((c) => !c.accountingExportedAt || c.updatedAt > c.accountingExportedAt);
        const code = await this.serviceCode(tx, auth.tenantId, entries);
        const invoices: ExportInvoiceRow[] = entries.map((e) => {
          const sign = e.direction === 'DEBIT' ? '' : '-';
          const neg = (v: Prisma.Decimal) => (sign && !v.isZero() ? `-${v.toFixed(2)}` : v.toFixed(2));
          return {
            customerCode: e.customer.code ?? '',
            customerName: e.customer.name,
            taxNumber: e.customer.taxNumber ?? '',
            taxOffice: e.customer.taxOffice ?? '',
            eInvoice: e.customer.eInvoice,
            date: day(e.entryDate),
            serviceCode: code(e),
            description: e.description,
            quantity: '1',
            unitPrice: neg(e.netAmount),
            vatRate: e.vatRate ? e.vatRate.toFixed(2) : e.netAmount.isZero() ? '0' : e.vatAmount.times(100).dividedBy(e.netAmount).toDecimalPlaces(2).toFixed(2),
            vat: neg(e.vatAmount),
            withholdingTenths: e.withholdingTenths,
            withholding: neg(e.withholdingAmount),
            total: neg(e.totalAmount),
            sourceNo: e.number,
          };
        });
        const paymentRows: ExportPaymentRow[] = payments.map((p) => ({
          receiptNo: p.number,
          date: day(p.paidOn),
          customerCode: p.customer.code ?? '',
          customerName: p.customer.name,
          method: p.method,
          accountCode: p.cashAccount.accountingCode ?? '',
          amount: p.amount.toFixed(2),
        }));
        const customerRows: ExportCustomerRow[] = cardRows.map((c) => ({
          code: c.code ?? '', name: c.name, taxNumber: c.taxNumber ?? '', taxOffice: c.taxOffice ?? '', eInvoice: c.eInvoice, phone: c.phone ?? '', email: c.email ?? '',
          address: c.address ?? '', city: c.city ?? '', district: c.district ?? '', isNew: !c.accountingExportedAt,
        }));
        const id = uuidv7();
        const number = await nextDocumentNumber(tx, auth.tenantId, SEQ.export[0], SEQ.export[1]);
        const file = await this.exporter.export({ locale, number, from: input.from, to: input.to, invoices, payments: paymentRows, customers: customerRows, cancelledPayments: cancelledRows });
        const fileId = uuidv7();
        const key = `${auth.tenantId}/exports/${fileId}.xlsx`;
        await put(key, file.buffer);
        await tx.storedFile.create({ data: { id: fileId, tenantId: auth.tenantId, storageKey: key, name: file.filename, mime: file.mime, size: file.buffer.length, uploadedBy: auth.userId } });
        const missing = custs.filter((c) => !c.code).map((c) => ({ code: 'CUSTOMER_CODE_MISSING', customer: { id: c.id, name: c.name } }));
        const total = entries.reduce((s, e) => (e.direction === 'DEBIT' ? s.plus(e.totalAmount) : s.minus(e.totalAmount)), ZERO);
        const batch = await tx.exportBatch.create({
          data: {
            id, tenantId: auth.tenantId, number, periodFrom: new Date(`${input.from}T00:00:00Z`), periodTo: new Date(`${input.to}T00:00:00Z`), customerIds: input.customerIds ?? [],
            formatVersion: this.exporter.formatVersion, fileId, entryCount: entries.length, paymentCount: payments.length, customerCount: customerRows.length, total,
            warnings: missing as Prisma.InputJsonValue, createdById: auth.userId,
          },
        });
        if (entries.length) await tx.accountEntry.updateMany({ where: { id: { in: entries.map((e) => e.id) } }, data: { invoiceStatus: 'EXPORTED', exportBatchId: id } });
        if (payments.length) await tx.payment.updateMany({ where: { id: { in: payments.map((p) => p.id) } }, data: { exportBatchId: id } });
        if (cancelled.length) await tx.payment.updateMany({ where: { id: { in: cancelled.map((p) => p.id) } }, data: { reversalExportBatchId: id } });
        // Kart "aktarıldı" zamanı updated_at'i değiştirmeden yazılır (değişen kart takibi bozulmasın).
        if (cardRows.length) await tx.$executeRaw`UPDATE customer SET accounting_exported_at = now() WHERE id = ANY(${cardRows.map((c) => c.id)}::uuid[])`;
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'account.export', entityType: 'export_batch', entityId: id, after: { number, from: input.from, to: input.to, entries: entries.length, payments: payments.length, cancelledPayments: cancelled.length, customers: customerRows.length, formatVersion: this.exporter.formatVersion, warnings: missing.length }, ip });
        return { ...this.batchView(batch), cancelledPaymentCount: cancelled.length };
      },
      { timeoutMs: 120_000 },
    ));
  }

  private batchView(b: Prisma.ExportBatchGetPayload<object>) {
    return {
      id: b.id,
      number: b.number,
      from: day(b.periodFrom),
      to: day(b.periodTo),
      customerIds: b.customerIds,
      formatVersion: b.formatVersion,
      entryCount: b.entryCount,
      paymentCount: b.paymentCount,
      customerCount: b.customerCount,
      total: money(b.total),
      warnings: b.warnings,
      createdById: b.createdById,
      createdAt: b.createdAt,
      revertedAt: b.revertedAt,
      revertReason: b.revertReason,
      hasFile: Boolean(b.fileId),
    };
  }

  list(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => (await tx.exportBatch.findMany({ orderBy: { createdAt: 'desc' }, take: 200 })).map((b) => this.batchView(b)));
  }

  async file(auth: AuthContext, id: string) {
    const f = await this.prisma.tx(auth.tenantId, async (tx) => {
      const b = await tx.exportBatch.findUnique({ where: { id }, select: { fileId: true } });
      if (!b?.fileId) throw Errors.notFound();
      return tx.storedFile.findUnique({ where: { id: b.fileId } });
    });
    if (!f) throw Errors.notFound();
    return { mime: f.mime, name: f.name, stream: this.storage.read(f.storageKey) };
  }

  /** Aktarımı geri alır (gerekçeli): satırlar yeniden "Faturalanacak" olur. Faturası yazılmış satır varsa geri alınmaz. */
  async revert(auth: AuthContext, id: string, reason: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const b = await tx.exportBatch.findUnique({ where: { id } });
      if (!b) throw Errors.notFound();
      if (b.revertedAt) throw Errors.conflict('EXPORT_ALREADY_REVERTED');
      if (await tx.accountEntry.count({ where: { exportBatchId: id, invoiceStatus: 'INVOICED' } })) throw Errors.conflict('EXPORT_HAS_INVOICED');
      const entries = await tx.accountEntry.updateMany({ where: { exportBatchId: id, invoiceStatus: 'EXPORTED', reversedById: null }, data: { invoiceStatus: 'TO_INVOICE', exportBatchId: null } });
      await tx.accountEntry.updateMany({ where: { exportBatchId: id, invoiceStatus: 'EXPORTED' }, data: { exportBatchId: null } });
      // Tahsilatlar yeniden aktarılabilir olur. İptali sonraki bir dosyada bildirilmiş tahsilatın ilk aktarım bağı
      // kayıt için korunur; iptal bildirimi BU dosyayla yapılmış tahsilatlar yeniden bildirilecek hale gelir (backend-para-13).
      const payments = await tx.payment.updateMany({ where: { exportBatchId: id, reversedAt: null }, data: { exportBatchId: null } });
      await tx.payment.updateMany({ where: { exportBatchId: id, reversedAt: { not: null }, reversalExportBatchId: null }, data: { exportBatchId: null } });
      await tx.payment.updateMany({ where: { reversalExportBatchId: id }, data: { reversalExportBatchId: null } });
      const after = await tx.exportBatch.update({ where: { id }, data: { revertedAt: new Date(), revertedById: auth.userId, revertReason: reason } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'account.export_revert', entityType: 'export_batch', entityId: id, after: { number: b.number, reason, entries: entries.count, payments: payments.count }, ip });
      return this.batchView(after);
    });
  }

  private async applyInvoiceNo(tx: Tx, auth: AuthContext, e: { id: string; number: string; invoiceStatus: string; invoiceNo: string | null }, invoiceNo: string, ip: string) {
    if (e.invoiceStatus !== 'EXPORTED' && e.invoiceStatus !== 'INVOICED') return 'NOT_EXPORTED' as const;
    await tx.accountEntry.update({ where: { id: e.id }, data: { invoiceStatus: 'INVOICED', invoiceNo, invoicedAt: new Date() } });
    await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'account.invoice_no', entityType: 'account_entry', entityId: e.id, before: { invoiceStatus: e.invoiceStatus, invoiceNo: e.invoiceNo }, after: { invoiceStatus: 'INVOICED', invoiceNo }, ip });
    return 'OK' as const;
  }

  /** Tek satıra BAYT fatura numarası: satır "Faturalandı" olur. */
  async setInvoiceNo(auth: AuthContext, entryId: string, invoiceNo: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const e = await tx.accountEntry.findUnique({ where: { id: entryId } });
      if (!e) throw Errors.notFound();
      if ((await this.applyInvoiceNo(tx, auth, e, invoiceNo, ip)) !== 'OK') throw Errors.conflict('ENTRY_NOT_EXPORTED');
      return entryView(await tx.accountEntry.findUniqueOrThrow({ where: { id: entryId } }));
    });
  }

  /** Liste ile fatura numarası: satırlar kaynak no (CH-…) ile eşlenir; her satırın sonucu döner. */
  async bulkInvoiceNo(auth: AuthContext, rows: { ref: string; invoiceNo: string }[], ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const out: { ref: string; invoiceNo: string; result: 'OK' | 'NOT_FOUND' | 'NOT_EXPORTED' }[] = [];
      for (const r of rows) {
        const e = await tx.accountEntry.findFirst({ where: { number: r.ref.trim().toUpperCase() } });
        out.push({ ...r, result: e ? await this.applyInvoiceNo(tx, auth, e, r.invoiceNo, ip) : 'NOT_FOUND' });
      }
      return { ok: out.filter((o) => o.result === 'OK').length, rows: out };
    });
  }

  /** BAYT'tan alınan liste dosyası (xlsx/csv): kaynak no ve fatura no sütunları (seçilmezse başlıktan bulunur). */
  async bulkInvoiceFile(auth: AuthContext, file: { buffer: Buffer; originalname: string } | undefined, cols: { refColumn?: string; invoiceColumn?: string }, ip: string) {
    if (!file) throw Errors.badRequest('FILE_REQUIRED');
    const t = await readTable(file);
    const ref = cols.refColumn ?? t.headers.find((h) => ['kaynak no', 'source no', 'ch no', 'belge no', 'aciklama no'].includes(h)) ?? t.headers.find((h) => h.includes('kaynak'));
    const inv = cols.invoiceColumn ?? t.headers.find((h) => ['fatura no', 'fatura numarasi', 'invoice no'].includes(h)) ?? t.headers.find((h) => h.includes('fatura'));
    if (!ref || !inv || !t.headers.includes(ref) || !t.headers.includes(inv)) throw Errors.badRequest('INVOICE_COLUMNS_NOT_FOUND', { headers: t.headers });
    const rows = t.rows
      .map((r) => ({ ref: String(r[ref] ?? '').trim(), invoiceNo: String(r[inv] ?? '').trim() }))
      .filter((r) => r.ref && r.invoiceNo)
      .slice(0, 5000);
    if (!rows.length) throw Errors.badRequest('IMPORT_FILE_EMPTY');
    return this.bulkInvoiceNo(auth, rows, ip);
  }
}
