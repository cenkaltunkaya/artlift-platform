import { createPdf, drawFooter, drawHeader, PDF_INK, PDF_LINE, PDF_MUTED, splitWidths, type PdfCompany } from '../common/pdf-paper.js';
import { pdfMessages, pdfUpper } from '../maintenance/maintenance.pdf.js';
import { formatMoney } from '../quotes/quote.pdf.js';

export type Company = PdfCompany;

/** Müşteriye giden cari ekstresi. İç gerekçe, maliyet, oluşturan kişi gibi alanlar bu veriye hiç girmez. */
export type StatementPdfData = {
  locale: string;
  company: Company;
  customer: { name: string; code: string | null; taxNumber: string | null; taxOffice: string | null; address: string };
  from: string | null;
  to: string | null;
  printedOn: string;
  currency: string;
  openingBalance: string;
  closingBalance: string;
  totalDebit: string;
  totalCredit: string;
  rows: { date: string; number: string; description: string; debit: string | null; credit: string | null; balance: string; invoiceNo: string | null }[];
  bank: { bankName: string; accountHolder: string; iban: string } | null;
};

/** Tahsilat makbuzu. */
export type ReceiptPdfData = {
  locale: string;
  company: Company;
  number: string;
  paidOn: string;
  customer: string;
  payerName: string;
  amount: string;
  currency: string;
  method: string;
  cheque: { bank: string; chequeNo: string; dueOn: string } | null;
  collectedBy: string;
  reversed: boolean;
};

const fmtDay = (s: string, locale: string) =>
  new Intl.DateTimeFormat(locale === 'tr' ? 'tr-TR' : 'en-GB', { dateStyle: 'short', timeZone: 'Europe/Istanbul' }).format(new Date(`${s}T12:00:00Z`));

const INK = PDF_INK;
const MUTED = PDF_MUTED;
const LINE = PDF_LINE;

export function renderStatementPdf(d: StatementPdfData): Promise<Buffer> {
  const t = pdfMessages(d.locale);
  const loc = d.locale === 'tr' ? 'tr' : 'en';
  const money = (v: string | null) => (v === null ? '' : formatMoney(v, loc, d.currency));
  const { doc, done, frame } = createPdf('A4', { Title: `${t.s_title} ${d.customer.name}`, Author: d.company.name }, { bufferPages: true });
  const W = frame.width;
  const period = d.from || d.to ? `${d.from ? fmtDay(d.from, loc) : '…'} – ${d.to ? fmtDay(d.to, loc) : '…'}` : t.s_allTime!;
  let { y } = drawHeader(doc, frame, d.company, t.s_title!, [{ text: `${t.s_period}: ${period}` }, { text: `${t.s_printedOn}: ${fmtDay(d.printedOn, loc)}` }]);
  const bottom = frame.bottom;

  doc.font('regular').fontSize(7).fillColor(MUTED).text(pdfUpper(t.s_customer!, loc), 40, y);
  doc.font('bold').fontSize(10).fillColor(INK).text(d.customer.name, 40, y + 10, { width: W });
  const info = [d.customer.code ? `${t.s_code}: ${d.customer.code}` : '', [d.customer.taxOffice, d.customer.taxNumber].filter(Boolean).join(' / '), d.customer.address].filter(Boolean).join('\n');
  if (info) doc.font('regular').fontSize(8).fillColor(INK).text(info, 40, doc.y + 1, { width: W });
  y = doc.y + 12;

  const cols = [
    { key: 'date', w: 58, align: 'left' as const },
    { key: 'number', w: 78, align: 'left' as const },
    { key: 'description', w: W - 58 - 78 - 3 * 82, align: 'left' as const },
    { key: 'debit', w: 82, align: 'right' as const },
    { key: 'credit', w: 82, align: 'right' as const },
    { key: 'balance', w: 82, align: 'right' as const },
  ];
  const drawHead = () => {
    let x = 40;
    doc.rect(40, y, W, 16).fill('#F3F4F6');
    for (const c of cols) {
      doc.font('bold').fontSize(7.5).fillColor(INK).text(t[`s_${c.key}`] ?? c.key, x + 3, y + 4, { width: c.w - 6, align: c.align });
      x += c.w;
    }
    y += 18;
  };
  drawHead();
  const row = (vals: Record<string, string>, bold = false) => {
    const h = Math.max(...cols.map((c) => doc.font(bold ? 'bold' : 'regular').fontSize(8).heightOfString(vals[c.key] ?? '', { width: c.w - 6 }))) + 6;
    if (y + h > bottom) {
      doc.addPage();
      y = 40;
      drawHead();
    }
    let x = 40;
    for (const c of cols) {
      doc.font(bold ? 'bold' : 'regular').fontSize(8).fillColor(INK).text(vals[c.key] ?? '', x + 3, y + 3, { width: c.w - 6, align: c.align });
      x += c.w;
    }
    y += h;
    doc.moveTo(40, y).lineTo(40 + W, y).strokeColor(LINE).lineWidth(0.5).stroke();
  };
  row({ date: d.from ? fmtDay(d.from, loc) : '', description: t.s_openingBalance!, balance: money(d.openingBalance) }, true);
  for (const r of d.rows)
    row({
      date: fmtDay(r.date, loc),
      number: r.number,
      description: r.invoiceNo ? `${r.description} (${t.s_invoiceNo}: ${r.invoiceNo})` : r.description,
      debit: money(r.debit),
      credit: money(r.credit),
      balance: money(r.balance),
    });
  row({ description: t.s_totals!, debit: money(d.totalDebit), credit: money(d.totalCredit), balance: money(d.closingBalance) }, true);

  y += 10;
  if (y + 60 > bottom) {
    doc.addPage();
    y = 40;
  }
  const closing = d.closingBalance.startsWith('-') ? `${t.s_creditBalance}: ${money(d.closingBalance.slice(1))}` : `${t.s_debitBalance}: ${money(d.closingBalance)}`;
  doc.font('bold').fontSize(11).fillColor(INK).text(closing, 40, y, { width: W, align: 'right' });
  y = doc.y + 10;
  if (d.bank && d.bank.iban) {
    doc.font('regular').fontSize(7).fillColor(MUTED).text(pdfUpper(t.s_bank!, loc), 40, y);
    doc.font('regular').fontSize(9).fillColor(INK).text([d.bank.bankName, d.bank.accountHolder, d.bank.iban].filter(Boolean).join('\n'), 40, y + 10, { width: W });
  }
  drawFooter(doc, frame, (i, n) => (n > 1 ? `${d.customer.name}  ·  ${i}/${n}` : ''));
  doc.end();
  return done;
}

/**
 * Tahsilat makbuzu: A5 dikey (tek tutarlı kısa belge; docs/02 "Evrak boyutu"). Yerleşim sayfa genişliğinden
 * hesaplanır; uzun cari/ödeyen adı sarılır, sayfaya sığmazsa yeni sayfaya geçer.
 */
export function renderReceiptPdf(d: ReceiptPdfData): Promise<Buffer> {
  const t = pdfMessages(d.locale);
  const loc = d.locale === 'tr' ? 'tr' : 'en';
  const money = (v: string) => formatMoney(v, loc, d.currency);
  const { doc, done, frame } = createPdf('A5', { Title: `${t.r_title} ${d.number}`, Author: d.company.name });
  const W = frame.width;
  const L = frame.left;
  let { y } = drawHeader(doc, frame, d.company, t.r_title!, [{ text: `${t.r_number}: ${d.number}` }, { text: `${t.r_date}: ${fmtDay(d.paidOn, loc)}` }]);
  const ensure = (h: number) => {
    if (y + h <= frame.bottom) return;
    doc.addPage();
    y = frame.top;
  };
  if (d.reversed) {
    doc.font('bold').fontSize(11).fillColor('#DC2626').text(pdfUpper(t.r_reversed!, loc), L, y, { width: W, align: 'center' });
    y = doc.y + 8;
  }
  const [labelW, valueW] = splitWidths(W, [{ weight: 3 }, { weight: 7 }]) as [number, number];
  const field = (label: string, value: string, big = false) => {
    const size = big ? 12 : 9.5;
    const h = Math.max(doc.font('bold').fontSize(size).heightOfString(value, { width: valueW }), 12) + 8;
    ensure(h);
    doc.font('regular').fontSize(7.5).fillColor(MUTED).text(label, L, y + (big ? 3 : 1.5), { width: labelW - 8 });
    doc.font('bold').fontSize(size).fillColor(INK).text(value, L + labelW, y, { width: valueW });
    y += h;
    doc.moveTo(L, y - 4).lineTo(L + W, y - 4).strokeColor(LINE).lineWidth(0.5).stroke();
  };
  field(t.r_customer!, d.customer);
  if (d.payerName) field(t.r_payer!, d.payerName);
  field(t.r_amount!, money(d.amount), true);
  field(t.r_method!, t[`r_method_${d.method}`] ?? d.method);
  if (d.cheque) field(t.r_cheque!, `${d.cheque.bank} · ${d.cheque.chequeNo} · ${fmtDay(d.cheque.dueOn, loc)}`);
  if (d.collectedBy) field(t.r_collectedBy!, d.collectedBy);
  y += 8;
  doc.font('regular').fontSize(7.5);
  ensure(doc.heightOfString(t.r_footer!, { width: W }));
  doc.fillColor(MUTED).text(t.r_footer!, L, y, { width: W });
  doc.end();
  return done;
}
