import PDFDocument from 'pdfkit';
import { FONT, FONT_BOLD, pdfMessages, pdfUpper } from '../maintenance/maintenance.pdf.js';
import { formatMoney } from '../quotes/quote.pdf.js';

export type Company = { name: string; phone: string; address: string; email: string; logo: Buffer | null; color: string };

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

export function start(title: string, company: Company) {
  const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true, info: { Title: title, Author: company.name } });
  doc.registerFont('regular', FONT);
  doc.registerFont('bold', FONT_BOLD);
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  return { doc, done };
}

const INK = '#231F20';
const MUTED = '#6B7280';
const LINE = '#E5E7EB';

export function header(doc: PDFKit.PDFDocument, company: Company, title: string, lines: string[]) {
  const W = doc.page.width - 80;
  const brand = /^#[0-9a-fA-F]{6}$/.test(company.color) ? company.color : '#3E6CBD';
  let x = 40;
  if (company.logo) {
    try {
      doc.image(company.logo, 40, 40, { fit: [120, 44] });
      x = 172;
    } catch {
      /* desteklenmeyen logo biçimi */
    }
  }
  doc.font('bold').fontSize(13).fillColor(INK).text(company.name, x, 40, { width: 260 });
  const contact = [company.phone, company.email, company.address].filter(Boolean).join('  ·  ');
  if (contact) doc.font('regular').fontSize(8).fillColor(MUTED).text(contact, x, doc.y + 2, { width: 260 });
  doc.font('bold').fontSize(16).fillColor(brand).text(title, 340, 40, { width: W - 300, align: 'right' });
  for (const l of lines) doc.font('regular').fontSize(9).fillColor(INK).text(l, 340, doc.y + 1, { width: W - 300, align: 'right' });
  const y = Math.max(doc.y, 100) + 10;
  doc.moveTo(40, y).lineTo(40 + W, y).strokeColor(brand).lineWidth(1.5).stroke();
  return { y: y + 10, W, brand };
}

export function renderStatementPdf(d: StatementPdfData): Promise<Buffer> {
  const t = pdfMessages(d.locale);
  const loc = d.locale === 'tr' ? 'tr' : 'en';
  const money = (v: string | null) => (v === null ? '' : formatMoney(v, loc, d.currency));
  const { doc, done } = start(`${t.s_title} ${d.customer.name}`, d.company);
  const period = d.from || d.to ? `${d.from ? fmtDay(d.from, loc) : '…'} – ${d.to ? fmtDay(d.to, loc) : '…'}` : t.s_allTime!;
  let { y, W } = header(doc, d.company, t.s_title!, [`${t.s_period}: ${period}`, `${t.s_printedOn}: ${fmtDay(d.printedOn, loc)}`]);
  const bottom = doc.page.height - 60;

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
  doc.end();
  return done;
}

export function renderReceiptPdf(d: ReceiptPdfData): Promise<Buffer> {
  const t = pdfMessages(d.locale);
  const loc = d.locale === 'tr' ? 'tr' : 'en';
  const money = (v: string) => formatMoney(v, loc, d.currency);
  const { doc, done } = start(`${t.r_title} ${d.number}`, d.company);
  let { y, W } = header(doc, d.company, t.r_title!, [`${t.r_number}: ${d.number}`, `${t.r_date}: ${fmtDay(d.paidOn, loc)}`]);
  if (d.reversed) {
    doc.font('bold').fontSize(12).fillColor('#DC2626').text(pdfUpper(t.r_reversed!, loc), 40, y, { width: W, align: 'center' });
    y = doc.y + 8;
  }
  const field = (label: string, value: string) => {
    doc.font('regular').fontSize(8).fillColor(MUTED).text(label, 40, y, { width: 150 });
    doc.font('bold').fontSize(10).fillColor(INK).text(value, 190, y, { width: W - 150 });
    y = Math.max(doc.y, y + 12) + 6;
  };
  field(t.r_customer!, d.customer);
  if (d.payerName) field(t.r_payer!, d.payerName);
  field(t.r_amount!, money(d.amount));
  field(t.r_method!, t[`r_method_${d.method}`] ?? d.method);
  if (d.cheque) field(t.r_cheque!, `${d.cheque.bank} · ${d.cheque.chequeNo} · ${fmtDay(d.cheque.dueOn, loc)}`);
  if (d.collectedBy) field(t.r_collectedBy!, d.collectedBy);
  y += 10;
  doc.font('regular').fontSize(8).fillColor(MUTED).text(t.r_footer!, 40, y, { width: W });
  doc.end();
  return done;
}
