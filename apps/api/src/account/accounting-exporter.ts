import { ACCOUNTING_FORMAT_VERSION } from '@artlift/shared';
import { buildWorkbook, type XlsxCell } from '../common/xlsx.js';
import { pdfMessages } from '../maintenance/maintenance.pdf.js';

/** Aktarım dosyasına giren fatura satırı (cari hareketi). Tutarlar "1250.50" metni. */
export interface ExportInvoiceRow {
  customerCode: string;
  customerName: string;
  taxNumber: string;
  taxOffice: string;
  eInvoice: boolean;
  date: string;
  serviceCode: string;
  description: string;
  quantity: string;
  unitPrice: string;
  vatRate: string;
  vat: string;
  withholdingTenths: number;
  withholding: string;
  total: string;
  /** Cari hareketi numarası (CH-…): fatura numarası listesi bununla geri eşlenir. */
  sourceNo: string;
}
export interface ExportPaymentRow {
  receiptNo: string;
  date: string;
  customerCode: string;
  customerName: string;
  method: string;
  accountCode: string;
  amount: string;
}
/** Daha önce aktarılmış, sonradan geri alınmış (ters kayıt / silme / karşılıksız çek) tahsilat (backend-para-13). */
export interface ExportCancelledPaymentRow extends ExportPaymentRow {
  cancelledOn: string;
  /** İlk aktarıldığı dosyanın numarası */
  exportNo: string;
  reason: string;
}
export interface ExportCustomerRow {
  code: string;
  name: string;
  taxNumber: string;
  taxOffice: string;
  eInvoice: boolean;
  phone: string;
  email: string;
  address: string;
  city: string;
  district: string;
  isNew: boolean;
}
export interface AccountingExportData {
  locale: string;
  number: string;
  from: string;
  to: string;
  invoices: ExportInvoiceRow[];
  payments: ExportPaymentRow[];
  customers: ExportCustomerRow[];
  /** Boşsa sayfa eklenmez (dosya biçimi değişmez). */
  cancelledPayments?: ExportCancelledPaymentRow[];
}
export interface AccountingExportResult {
  buffer: Buffer;
  filename: string;
  mime: string;
}

/**
 * Muhasebe programına aktarım (BAYT). Bugün Excel dosyası; BAYT API dokümanı gelirse aynı arayüzle doğrudan gönderim
 * yapan bir uygulama eklenir. Biçim `formatVersion` ile sürümlenir (BAYT örnek içe aktarım dosyası gelince kesinleşir).
 */
export interface AccountingExporter {
  readonly formatVersion: string;
  readonly kind: 'FILE' | 'API';
  export(data: AccountingExportData): Promise<AccountingExportResult>;
}

/**
 * Yer tutucu Excel biçimi (mimari "Aşama 10"): 1) Faturalar, 2) Tahsilatlar, 3) Cariler (yeni/değişen kartlar).
 * Başlıklar firmanın dilinde, çeviri dosyasından (pdf.accountExport.*).
 */
export class ExcelAccountingExporter implements AccountingExporter {
  readonly formatVersion = ACCOUNTING_FORMAT_VERSION;
  readonly kind = 'FILE' as const;

  async export(d: AccountingExportData): Promise<AccountingExportResult> {
    const t = pdfMessages(d.locale);
    const h = (k: string) => t[`x_${k}`] ?? k;
    const yes = (v: boolean) => (v ? h('yes') : h('no'));
    const n = (v: string): XlsxCell => ({ n: v });
    const invoices: XlsxCell[][] = [
      ['customerCode', 'customerName', 'taxNumber', 'taxOffice', 'eInvoice', 'invoiceDate', 'serviceCode', 'description', 'quantity', 'unitPrice', 'vatRate', 'vat', 'withholding', 'withholdingAmount', 'total', 'sourceNo'].map(h),
      ...d.invoices.map((r) => [
        r.customerCode, r.customerName, r.taxNumber, r.taxOffice, yes(r.eInvoice), r.date, r.serviceCode, r.description,
        n(r.quantity), n(r.unitPrice), n(r.vatRate), n(r.vat), r.withholdingTenths ? `${r.withholdingTenths}/10` : '', n(r.withholding), n(r.total), r.sourceNo,
      ]),
    ];
    const payments: XlsxCell[][] = [
      ['receiptNo', 'date', 'customerCode', 'customerName', 'method', 'accountCode', 'amount'].map(h),
      ...d.payments.map((p) => [p.receiptNo, p.date, p.customerCode, p.customerName, t[`r_method_${p.method}`] ?? p.method, p.accountCode, n(p.amount)]),
    ];
    const customers: XlsxCell[][] = [
      ['customerCode', 'customerName', 'taxNumber', 'taxOffice', 'eInvoice', 'phone', 'email', 'address', 'district', 'city', 'change'].map(h),
      ...d.customers.map((c) => [c.code, c.name, c.taxNumber, c.taxOffice, yes(c.eInvoice), c.phone, c.email, c.address, c.district, c.city, c.isNew ? h('new') : h('changed')]),
    ];
    const cancelled: XlsxCell[][] = [
      ['receiptNo', 'date', 'customerCode', 'customerName', 'method', 'accountCode', 'amount', 'cancelledOn', 'exportNo', 'cancelReason'].map(h),
      ...(d.cancelledPayments ?? []).map((p) => [p.receiptNo, p.date, p.customerCode, p.customerName, t[`r_method_${p.method}`] ?? p.method, p.accountCode, n(`-${p.amount}`), p.cancelledOn, p.exportNo, p.reason]),
    ];
    const buffer = buildWorkbook([
      { name: h('sheetInvoices'), rows: invoices, widths: [14, 32, 14, 16, 9, 12, 14, 48, 8, 12, 8, 12, 10, 12, 14, 16] },
      { name: h('sheetPayments'), rows: payments, widths: [16, 12, 14, 32, 16, 18, 14] },
      { name: h('sheetCustomers'), rows: customers, widths: [14, 32, 14, 16, 9, 16, 24, 40, 14, 14, 10] },
      ...(d.cancelledPayments?.length ? [{ name: h('sheetCancelledPayments'), rows: cancelled, widths: [16, 12, 14, 32, 16, 18, 14, 12, 16, 40] }] : []),
    ]);
    return { buffer, filename: `${d.number}.xlsx`, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
  }
}

export const ACCOUNTING_EXPORTER = Symbol('ACCOUNTING_EXPORTER');
