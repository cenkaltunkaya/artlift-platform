import PDFDocument from 'pdfkit';
import { FONT, FONT_BOLD, pdfMessages, pdfUpper } from '../maintenance/maintenance.pdf.js';
import { formatMoney } from '../quotes/quote.pdf.js';

/**
 * Sözleşme PDF'i verisi (Ar-Ge tur 8). Müşteriye gider: iç maliyet, kâr ve aktarım verisi bu tipte yoktur.
 * Tutarlar metin ("1250.00"); kayan nokta kullanılmaz.
 */
export type ContractPdfData = {
  locale: string;
  status: string;
  company: { name: string; phone: string; address: string; email: string; taxOffice: string; taxNumber: string; logo: Buffer | null; color: string };
  number: string;
  date: Date;
  startDate: string;
  endDate: string;
  terminatedOn: string | null;
  autoRenew: boolean;
  customer: { name: string; address: string | null; taxOffice: string | null; taxNumber: string | null; phone: string | null };
  /** Yönetmelik: her asansörün kodu, kimlik (tescil) no'su ve adresi. */
  elevators: { code: string; identityNo: string | null; name: string; building: string; address: string; monthlyPrice: string | null }[];
  currency: string;
  totals: { monthly: string; addVat: boolean; vatRate: string; net: string; vat: string; withholdingTenths: number; withholding: string; payable: string };
  paymentNote: string;
  terms: string;
};

const fmtDate = (d: Date | string, locale: string) =>
  new Intl.DateTimeFormat(locale === 'tr' ? 'tr-TR' : 'en-GB', { dateStyle: 'short', timeZone: 'Europe/Istanbul' }).format(typeof d === 'string' ? new Date(`${d}T12:00:00Z`) : d);

export function renderContractPdf(d: ContractPdfData): Promise<Buffer> {
  const all = pdfMessages(d.locale);
  const loc = d.locale === 'tr' ? 'tr' : 'en';
  const t = (k: string, params: Record<string, string | number> = {}) => (all[`c_${k}`] ?? k).replace(/\{(\w+)\}/g, (_, p: string) => String(params[p] ?? ''));
  const money = (v: string) => formatMoney(v, loc, d.currency);
  const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true, info: { Title: `${t('title')} ${d.number}`, Author: d.company.name } });
  doc.registerFont('regular', FONT);
  doc.registerFont('bold', FONT_BOLD);
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  const W = doc.page.width - 80;
  const bottom = doc.page.height - 60;
  const brand = /^#[0-9a-fA-F]{6}$/.test(d.company.color) ? d.company.color : '#3E6CBD';
  const ink = '#231F20';
  const muted = '#6B7280';
  const line = '#E5E7EB';
  const half = W / 2;
  const newPage = () => {
    doc.addPage();
    return 40;
  };

  // Başlık: logo + firma, sağda belge adı, numara, tarih (ve kapanmış sözleşmede durum).
  let x = 40;
  if (d.company.logo) {
    try {
      doc.image(d.company.logo, 40, 40, { fit: [120, 44] });
      x = 172;
    } catch {
      /* desteklenmeyen logo biçimi */
    }
  }
  doc.font('bold').fontSize(13).fillColor(ink).text(d.company.name, x, 40, { width: 250 });
  const contact = [d.company.phone, d.company.email].filter(Boolean).join('  ·  ');
  if (contact) doc.font('regular').fontSize(8).fillColor(muted).text(contact, x, doc.y + 2, { width: 250 });
  const rightW = W - 290;
  doc.font('bold').fontSize(14).fillColor(brand).text(t('title'), 330, 40, { width: rightW, align: 'right' });
  doc.font('regular').fontSize(9).fillColor(ink).text(`${t('number')}: ${d.number}`, 330, doc.y + 2, { width: rightW, align: 'right' });
  doc.text(`${t('date')}: ${fmtDate(d.date, loc)}`, 330, doc.y + 1, { width: rightW, align: 'right' });
  if (d.status === 'TERMINATED' || d.status === 'EXPIRED') {
    const st = d.status === 'TERMINATED' && d.terminatedOn ? t('statusTerminated', { date: fmtDate(d.terminatedOn, loc) }) : t(`status_${d.status}`);
    doc.font('bold').fillColor('#DC2626').text(st, 330, doc.y + 1, { width: rightW, align: 'right' });
  }
  let y = Math.max(doc.y, 100) + 10;
  doc.moveTo(40, y).lineTo(40 + W, y).strokeColor(brand).lineWidth(1.5).stroke();
  y += 10;

  // Taraflar
  const party = (title: string, name: string, rows: string[], px: number) => {
    doc.font('regular').fontSize(7).fillColor(muted).text(pdfUpper(title, loc), px, y);
    doc.font('bold').fontSize(10).fillColor(ink).text(name, px, y + 10, { width: half - 10 });
    const body = rows.filter(Boolean).join('\n');
    if (body) doc.font('regular').fontSize(8).fillColor(ink).text(body, px, doc.y + 1, { width: half - 10 });
    return doc.y;
  };
  const taxLine = (office: string | null, no: string | null) => {
    const parts = [office ? `${t('taxOffice')}: ${office}` : '', no ? `${t('taxNumber')}: ${no}` : ''].filter(Boolean);
    return parts.join('  ·  ');
  };
  const leftEnd = party(t('contractor'), d.company.name, [d.company.address, [d.company.phone, d.company.email].filter(Boolean).join('  ·  '), taxLine(d.company.taxOffice, d.company.taxNumber)], 40);
  const rightEnd = party(t('client'), d.customer.name, [d.customer.address ?? '', d.customer.phone ?? '', taxLine(d.customer.taxOffice, d.customer.taxNumber)], 40 + half + 10);
  y = Math.max(leftEnd, rightEnd) + 14;

  // Süre
  doc.font('bold').fontSize(10).fillColor(ink).text(t('term'), 40, y);
  doc
    .font('regular')
    .fontSize(8.5)
    .text(`${t('termText', { start: fmtDate(d.startDate, loc), end: fmtDate(d.endDate, loc) })} ${d.autoRenew ? t('autoRenewYes') : t('autoRenewNo')}`, 40, doc.y + 3, { width: W });
  y = doc.y + 12;

  // Asansör tablosu
  doc.font('bold').fontSize(10).fillColor(ink).text(t('elevators', { count: d.elevators.length }), 40, y);
  y = doc.y + 4;
  const cols = [
    { w: 20, align: 'left' as const },
    { w: 62, align: 'left' as const },
    { w: 82, align: 'left' as const },
    { w: 120, align: 'left' as const },
    { w: W - 20 - 62 - 82 - 120 - 80, align: 'left' as const },
    { w: 80, align: 'right' as const },
  ];
  const header = ['#', t('code'), t('identityNo'), t('elevator'), t('address'), t('monthlyPrice')];
  const drawHeader = () => {
    doc.save().rect(40, y, W, 18).fillOpacity(0.08).fill(brand).restore();
    let cx = 40;
    header.forEach((h, i) => {
      doc.font('bold').fontSize(7.5).fillColor(brand).text(h, cx + 3, y + 5, { width: cols[i]!.w - 6, align: cols[i]!.align });
      cx += cols[i]!.w;
    });
    y += 20;
  };
  drawHeader();
  d.elevators.forEach((e, i) => {
    const cells = [String(i + 1), e.code, e.identityNo ?? '—', `${e.name}\n${e.building}`, e.address || '—', e.monthlyPrice ? money(e.monthlyPrice) : '—'];
    doc.font('regular').fontSize(8);
    const h = Math.max(...cells.map((c, k) => doc.heightOfString(c, { width: cols[k]!.w - 6 })), 10) + 6;
    if (y + h > bottom) {
      y = newPage();
      drawHeader();
    }
    let cx = 40;
    cells.forEach((c, k) => {
      doc.font(k === 5 ? 'bold' : 'regular').fontSize(8).fillColor(ink).text(c, cx + 3, y + 3, { width: cols[k]!.w - 6, align: cols[k]!.align });
      cx += cols[k]!.w;
    });
    y += h;
    doc.moveTo(40, y).lineTo(40 + W, y).strokeColor(line).lineWidth(0.5).stroke();
  });

  // Ücret (sağda): aylık toplam, KDV, tevkifat, aylık ödenecek.
  const rows: [string, string, boolean?][] = [];
  rows.push([d.totals.addVat ? t('monthlyNet') : t('monthlyGross'), money(d.totals.monthly)]);
  if (!d.totals.addVat) rows.push([t('net'), money(d.totals.net)]);
  rows.push([`${t('vat')} (%${d.totals.vatRate})`, money(d.totals.vat)]);
  if (d.totals.withholdingTenths) rows.push([`${t('withholding')} (${d.totals.withholdingTenths}/10)`, `-${money(d.totals.withholding)}`]);
  rows.push([t('payable'), money(d.totals.payable), true]);
  if (y + rows.length * 16 + 40 > bottom) y = newPage();
  y += 8;
  const tx0 = 40 + W - 270;
  for (const [k, v, strong] of rows) {
    if (strong) {
      doc.rect(tx0, y - 3, 270, 20).fill(brand);
      doc.font('bold').fontSize(9.5).fillColor('#FFFFFF').text(k, tx0 + 6, y + 2, { width: 150 });
      doc.text(v, tx0 + 130, y + 2, { width: 134, align: 'right' });
      y += 22;
    } else {
      doc.font('regular').fontSize(8.5).fillColor(ink).text(k, tx0 + 6, y, { width: 160 });
      doc.text(v, tx0 + 130, y, { width: 134, align: 'right' });
      y += 15;
    }
  }
  doc.font('regular').fontSize(7.5).fillColor(muted).text(d.totals.addVat ? t('vatExcludedHint') : t('vatIncludedHint'), 40, y + 2, { width: W });
  y = doc.y + 12;

  const section = (title: string, body: string) => {
    if (!body) return;
    doc.font('regular').fontSize(8.5);
    const h = doc.heightOfString(body, { width: W }) + 18;
    if (y + Math.min(h, 120) > bottom) y = newPage();
    doc.font('bold').fontSize(10).fillColor(ink).text(title, 40, y);
    doc.font('regular').fontSize(8.5).fillColor(ink).text(body, 40, doc.y + 3, { width: W });
    y = doc.y + 12;
  };
  section(t('payment'), d.paymentNote);
  section(t('terms'), d.terms);

  // İmza / kaşe alanları
  if (y + 90 > bottom) y = newPage();
  doc.roundedRect(40, y, half - 10, 76, 4).strokeColor(line).lineWidth(1).stroke();
  doc.roundedRect(40 + half + 10, y, half - 10, 76, 4).stroke();
  doc.font('regular').fontSize(7.5).fillColor(muted).text(pdfUpper(t('contractorSignature'), loc), 48, y + 6, { width: half - 26 });
  doc.font('bold').fontSize(9).fillColor(ink).text(d.company.name, 48, y + 58, { width: half - 26 });
  doc.font('regular').fontSize(7.5).fillColor(muted).text(pdfUpper(t('clientSignature'), loc), 48 + half + 10, y + 6, { width: half - 26 });
  doc.font('bold').fontSize(9).fillColor(ink).text(d.customer.name, 48 + half + 10, y + 46, { width: half - 26 });
  doc.font('regular').fontSize(7.5).fillColor(muted).text(t('signatureHint'), 48 + half + 10, y + 60, { width: half - 26 });

  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    if (d.status === 'DRAFT') {
      const cx = doc.page.width / 2;
      const cy = doc.page.height / 2;
      doc.save();
      doc.rotate(-35, { origin: [cx, cy] });
      doc.font('bold').fontSize(110).fillColor('#DC2626').fillOpacity(0.1);
      doc.text(pdfUpper(t('draft'), loc), cx - 400, cy - 60, { width: 800, align: 'center', lineBreak: false });
      doc.restore();
      doc.save();
      doc.rect(0, 0, doc.page.width, 16).fill('#DC2626');
      doc.font('bold').fontSize(8).fillColor('#FFFFFF').text(t('draftBanner'), 40, 4.5, { width: W, align: 'center', lineBreak: false });
      doc.restore();
    } else doc.rect(0, 0, doc.page.width, 4).fill(brand);
    doc.page.margins.bottom = 0;
    doc.font('regular').fontSize(7).fillColor(muted).text(`${all.footer}  ·  ${d.number}  ·  ${i + 1}/${range.count}`, 40, doc.page.height - 28, { width: W, align: 'center', lineBreak: false });
  }
  doc.end();
  return done;
}
