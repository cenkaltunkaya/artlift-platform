import { Injectable } from '@nestjs/common';
import { PrismaService } from '../db/prisma.service.js';
import { Errors } from '../common/errors.js';
import { SettingsService } from '../settings/settings.service.js';
import { renderReceiptPdf, renderStatementPdf, type ReceiptPdfData, type StatementPdfData } from './account.pdf.js';
import { AccountService } from './account.service.js';
import { day, todayIso } from './ledger.js';

/**
 * Ekstre ve makbuz PDF'leri. Kapsam denetimi çağıran tarafta yapılır (ofis izni, portal kapsamı, teknisyenin kendi
 * tahsilatı). Ekstre verisi müşteri satırından (statementRow) gelir: iç not/gerekçe/maliyet yok.
 */
@Injectable()
export class AccountPdfService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly account: AccountService,
  ) {}

  private async company(tenantId: string) {
    const s = await this.settings.get(tenantId);
    const logo = s.logoFileId ? await this.settings.logoBuffer(tenantId) : null;
    return { locale: s.defaultLocale, company: { name: s.companyName, phone: s.phone, email: s.email, address: s.address, taxOffice: s.taxOffice, taxNumber: s.taxNumber, logo, color: s.primaryColor } };
  }

  async statementData(tenantId: string, customerId: string, from?: string, to?: string): Promise<StatementPdfData> {
    const { locale, company } = await this.company(tenantId);
    const acc = await this.settings.accountSettings(tenantId);
    return this.prisma.tx(tenantId, async (tx) => {
      const c = await tx.customer.findUnique({ where: { id: customerId }, select: { name: true, code: true, taxNumber: true, taxOffice: true, address: true, district: true, city: true, status: true } });
      if (!c || c.status === 'PROSPECT') throw Errors.notFound();
      const st = await this.account.statementTx(tx, customerId, from, to);
      return {
        locale,
        company,
        customer: { name: c.name, code: c.code, taxNumber: c.taxNumber, taxOffice: c.taxOffice, address: [c.address, c.district, c.city].filter(Boolean).join(', ') },
        from: st.from,
        to: st.to,
        printedOn: todayIso(),
        currency: 'TRY',
        openingBalance: st.openingBalance,
        closingBalance: st.closingBalance,
        totalDebit: st.totalDebit,
        totalCredit: st.totalCredit,
        rows: st.rows.map((r) => ({ date: r.date, number: r.number, description: r.description, debit: r.debit, credit: r.credit, balance: r.balance ?? '0.00', invoiceNo: r.invoiceNo })),
        bank: acc.iban ? { bankName: acc.bankName, accountHolder: acc.accountHolder, iban: acc.iban } : null,
      };
    });
  }

  async statement(tenantId: string, customerId: string, from?: string, to?: string) {
    const d = await this.statementData(tenantId, customerId, from, to);
    const safe = d.customer.name.replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 40);
    return { buffer: await renderStatementPdf(d), filename: `ekstre-${safe}-${d.printedOn}.pdf` };
  }

  async receiptData(tenantId: string, where: { id: string } | { publicToken: string }): Promise<ReceiptPdfData> {
    const { locale, company } = await this.company(tenantId);
    return this.prisma.tx(tenantId, async (tx) => {
      const p = await tx.payment.findFirst({
        // Herkese açık makbuz bağlantısı silinen tahsilatı göstermez.
        where: 'publicToken' in where ? { ...where, deletedAt: null } : where,
        select: {
          number: true, paidOn: true, amount: true, currency: true, method: true, payerName: true, reversedAt: true, collectedById: true,
          customer: { select: { name: true } },
          cheque: { select: { bank: true, chequeNo: true, dueOn: true } },
        },
      });
      if (!p) throw Errors.notFound();
      const u = p.collectedById ? await tx.user.findUnique({ where: { id: p.collectedById }, select: { firstName: true, lastName: true } }) : null;
      return {
        locale,
        company,
        number: p.number,
        paidOn: day(p.paidOn),
        customer: p.customer.name,
        payerName: p.payerName,
        amount: p.amount.toFixed(2),
        currency: p.currency,
        method: p.method,
        cheque: p.cheque ? { bank: p.cheque.bank, chequeNo: p.cheque.chequeNo, dueOn: day(p.cheque.dueOn) } : null,
        collectedBy: u ? `${u.firstName} ${u.lastName}`.trim() : '',
        reversed: Boolean(p.reversedAt),
      };
    });
  }

  async receipt(tenantId: string, where: { id: string } | { publicToken: string }) {
    const d = await this.receiptData(tenantId, where);
    return { buffer: await renderReceiptPdf(d), filename: `${d.number}.pdf` };
  }

  /** SMS bağlantısı (/f/:token): makbuz. */
  receiptPublic(tenantId: string, token: string) {
    return this.receipt(tenantId, { publicToken: token });
  }
}
