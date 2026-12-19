import PDFDocument from 'pdfkit';
import { FONT, FONT_BOLD, pdfMessages, pdfUpper } from '../maintenance/maintenance.pdf.js';

/** Müşteri teklif PDF'i verisi. İç maliyet ve kâr bu tipte yoktur (ayrı DTO). */
export type QuotePdfData = {
  locale: string;
  /** Ar-Ge tur 7: gönderilmemiş (taslak) teklif. Her sayfada "TASLAK" şeridi ve filigranı basılır. */
  draft: boolean;
  company: { name: string; phone: string; address: string; email: string; taxOffice: string; taxNumber: string; logo: Buffer | null; color: string };
  displayNumber: string;
  type: string;
  date: Date;
  validUntil: string | null;
  title: string;
  customer: { name: string; address: string | null; taxNumber: string | null; taxOffice: string | null };
  building: { name: string; address: string } | null;
  elevators: { code: string; name: string; building: string }[];
  currency: string;
  /** amount: kalem indirimi düşülmüş, genel indirimden önceki satır tutarı (satırların toplamı = ara toplam). */
  lines: { name: string; description: string | null; quantity: number; unit: string; unitPrice: string; lineDiscount: string; vatRate: string; amount: string; elevator: { code: string } | null }[];
  totals: {
    subtotal: string;
    generalDiscount: string;
    net: string;
    vatBreakdown: { rate: string; base: string; vat: string }[];
    vat: string;
    totalWithVat: string;
    withholdingTenths: number;
    withholding: string;
    grandTotal: string;
  };
  note: string;
  terms: string;
  /** Aşama 8: EN 81-20 maddeleri (renkleriyle) ve müşteriye ait işler */
  en81Items: { group: string; title: string; description: string; color: string; note: string; elevator: { code: string; name: string } | null }[];
  customerTasks: string[];
};

/** EN 81-20 renkleri: mavi hafif kusur, sarı kusurlu, kırmızı güvensiz. */
export const EN81_PDF_COLORS: Record<string, string> = { BLUE: '#2563EB', YELLOW: '#EAB308', RED: '#DC2626' };

/** "1234567.5" → "1.234.567,50 TL" (tr) / "1,234,567.50 TRY" (en). Metin üzerinde; kayan nokta yok. */
export function formatMoney(value: string, locale: string, currency: string) {
  const [i = '0', f = '00'] = value.split('.');
  const neg = i.startsWith('-');
  const digits = neg ? i.slice(1) : i;
  const sep = locale === 'tr' ? ['.', ','] : [',', '.'];
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, sep[0]!);
  const cur = currency === 'TRY' ? (locale === 'tr' ? 'TL' : 'TRY') : currency;
  return `${neg ? '-' : ''}${grouped}${sep[1]}${f.padEnd(2, '0').slice(0, 2)} ${cur}`;
}

const qtyText = (n: number, locale: string) => {
  const s = n.toFixed(3).replace(/\.?0+$/, '');
  return locale === 'tr' ? s.replace('.', ',') : s;
};
const fmtDate = (d: Date | string, locale: string) =>
  new Intl.DateTimeFormat(locale === 'tr' ? 'tr-TR' : 'en-GB', { dateStyle: 'short', timeZone: 'Europe/Istanbul' }).format(typeof d === 'string' ? new Date(`${d}T12:00:00Z`) : d);

export function renderQuotePdf(d: QuotePdfData): Promise<Buffer> {
  const t = pdfMessages(d.locale);
  const loc = d.locale === 'tr' ? 'tr' : 'en';
  const money = (v: string) => formatMoney(v, loc, d.currency);
  const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true, info: { Title: `${t.q_title} ${d.displayNumber}`, Author: d.company.name } });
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

  // Başlık: logo + firma bilgileri, sağda belge adı ve numara.
  let x = 40;
  if (d.company.logo) {
    try {
      doc.image(d.company.logo, 40, 40, { fit: [120, 44] });
      x = 172;
    } catch {
      /* desteklenmeyen logo biçimi */
    }
  }
  doc.font('bold').fontSize(13).fillColor(ink).text(d.company.name, x, 40, { width: 260 });
  const contact = [d.company.phone, d.company.email, d.company.address].filter(Boolean).join('  ·  ');
  if (contact) doc.font('regular').fontSize(8).fillColor(muted).text(contact, x, doc.y + 2, { width: 260 });
  const tax = [d.company.taxOffice, d.company.taxNumber].filter(Boolean).join(' / ');
  if (tax) doc.font('regular').fontSize(8).fillColor(muted).text(`${t.q_tax}: ${tax}`, x, doc.y + 1, { width: 260 });
  doc.font('bold').fontSize(16).fillColor(brand).text(t.q_title!, 340, 40, { width: W - 300, align: 'right' });
  doc.font('regular').fontSize(9).fillColor(ink).text(`${t.number}: ${d.displayNumber}`, 340, doc.y + 2, { width: W - 300, align: 'right' });
  doc.text(`${t.q_type}: ${t[`qtype_${d.type}`] ?? d.type}`, 340, doc.y + 1, { width: W - 300, align: 'right' });
  doc.text(`${t.q_date}: ${fmtDate(d.date, loc)}`, 340, doc.y + 1, { width: W - 300, align: 'right' });
  if (d.validUntil) doc.font('bold').text(`${t.q_validUntil}: ${fmtDate(d.validUntil, loc)}`, 340, doc.y + 1, { width: W - 300, align: 'right' });
  let y = Math.max(doc.y, 100) + 10;
  doc.moveTo(40, y).lineTo(40 + W, y).strokeColor(brand).lineWidth(1.5).stroke();
  y += 10;

  // Müşteri ve bina/asansörler
  const half = W / 2;
  doc.font('regular').fontSize(7).fillColor(muted).text(pdfUpper(t.customer!, loc), 40, y);
  doc.font('bold').fontSize(10).fillColor(ink).text(d.customer.name, 40, y + 10, { width: half - 10 });
  const custInfo = [d.customer.address, [d.customer.taxOffice, d.customer.taxNumber].filter(Boolean).join(' / ')].filter(Boolean).join('\n');
  if (custInfo) doc.font('regular').fontSize(8).fillColor(ink).text(custInfo, 40, doc.y + 1, { width: half - 10 });
  const yLeft = doc.y;
  if (d.building || d.elevators.length) {
    doc.font('regular').fontSize(7).fillColor(muted).text(pdfUpper((d.building ? t.building! : t.q_elevators!), loc), 40 + half, y);
    if (d.building) doc.font('bold').fontSize(10).fillColor(ink).text(d.building.name, 40 + half, y + 10, { width: half });
    if (d.building?.address) doc.font('regular').fontSize(8).text(d.building.address, 40 + half, doc.y + 1, { width: half });
    if (d.elevators.length)
      doc
        .font('regular')
        .fontSize(8)
        .fillColor(ink)
        .text(d.elevators.map((e) => `${e.name} (${e.code})${d.building ? '' : ` – ${e.building}`}`).join('\n'), 40 + half, d.building ? doc.y + 2 : y + 10, { width: half });
  }
  y = Math.max(yLeft, doc.y) + 12;
  if (d.title) {
    doc.font('bold').fontSize(11).fillColor(ink).text(d.title, 40, y, { width: W });
    y = doc.y + 8;
  }

  // Kalem tablosu
  const cols = [
    { key: 'no', w: 22, align: 'left' as const },
    { key: 'name', w: W - 22 - 55 - 75 - 55 - 38 - 80, align: 'left' as const },
    { key: 'qty', w: 55, align: 'right' as const },
    { key: 'price', w: 75, align: 'right' as const },
    { key: 'disc', w: 55, align: 'right' as const },
    { key: 'vat', w: 38, align: 'right' as const },
    { key: 'net', w: 80, align: 'right' as const },
  ];
  const header = ['#', t.q_item!, t.q_quantity!, t.q_unitPrice!, t.q_discount!, t.q_vatRate!, t.q_amount!];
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
  d.lines.forEach((l, i) => {
    const name = [l.name, l.description].filter(Boolean).join('\n');
    doc.font('regular').fontSize(8.5);
    const h = Math.max(doc.heightOfString(name, { width: cols[1]!.w - 6 }), 10) + 6;
    if (y + h > bottom) {
      doc.addPage();
      y = 40;
      drawHeader();
    }
    const cells = [
      String(i + 1),
      name,
      `${qtyText(l.quantity, loc)} ${t[`unit_${l.unit}`] ?? l.unit}`,
      money(l.unitPrice),
      l.lineDiscount === '0.00' ? '' : money(l.lineDiscount),
      `%${l.vatRate}`,
      money(l.amount),
    ];
    let cx = 40;
    cells.forEach((c, k) => {
      doc.font(k === 6 ? 'bold' : 'regular').fontSize(8.5).fillColor(ink).text(c, cx + 3, y + 3, { width: cols[k]!.w - 6, align: cols[k]!.align });
      cx += cols[k]!.w;
    });
    y += h;
    doc.moveTo(40, y).lineTo(40 + W, y).strokeColor(line).lineWidth(0.5).stroke();
  });

  // Toplamlar (sağda)
  const rows: [string, string, boolean?][] = [];
  // Satır tutarları kalem indirimi düşülmüş hâldedir; toplamları ara toplamdır. Genel indirim yalnızca burada bir kez düşülür.
  if (d.totals.generalDiscount !== '0.00') {
    rows.push([t.q_subtotal!, money(d.totals.subtotal)]);
    rows.push([t.q_generalDiscount!, `-${money(d.totals.generalDiscount)}`]);
  }
  rows.push([t.q_net!, money(d.totals.net)]);
  for (const v of d.totals.vatBreakdown) if (v.vat !== '0.00' || d.totals.vatBreakdown.length > 1) rows.push([`${t.q_vat} (%${v.rate})`, money(v.vat)]);
  if (d.totals.vat === '0.00' && d.totals.vatBreakdown.every((v) => v.vat === '0.00')) rows.push([t.q_vat!, money('0.00')]);
  rows.push([t.q_totalWithVat!, money(d.totals.totalWithVat)]);
  if (d.totals.withholdingTenths) rows.push([`${t.q_withholding} (${d.totals.withholdingTenths}/10)`, `-${money(d.totals.withholding)}`]);
  rows.push([t.q_grandTotal!, money(d.totals.grandTotal), true]);
  if (y + rows.length * 16 + 20 > bottom) {
    doc.addPage();
    y = 40;
  }
  y += 8;
  const tx0 = 40 + W - 260;
  for (const [k, v, strong] of rows) {
    if (strong) {
      doc.rect(tx0, y - 3, 260, 20).fill(brand);
      doc.font('bold').fontSize(10).fillColor('#FFFFFF').text(k, tx0 + 6, y + 2, { width: 140 });
      doc.text(v, tx0 + 120, y + 2, { width: 134, align: 'right' });
      y += 22;
    } else {
      doc.font('regular').fontSize(8.5).fillColor(ink).text(k, tx0 + 6, y, { width: 150 });
      doc.text(v, tx0 + 120, y, { width: 134, align: 'right' });
      y += 15;
    }
  }
  y += 10;

  const section = (title: string, body: string) => {
    if (!body) return;
    doc.font('regular').fontSize(8.5);
    const h = doc.heightOfString(body, { width: W }) + 18;
    if (y + Math.min(h, 120) > bottom) {
      doc.addPage();
      y = 40;
    }
    doc.font('bold').fontSize(10).fillColor(ink).text(title, 40, y);
    doc.font('regular').fontSize(8.5).fillColor(ink).text(body, 40, doc.y + 3, { width: W });
    y = doc.y + 12;
  };
  section(t.note!, d.note);

  // EN 81-20 maddeleri: grup başlığı altında renk kutusu + madde (+ asansör, açıklama, not)
  if (d.en81Items.length) {
    if (y + 60 > bottom) {
      doc.addPage();
      y = 40;
    }
    doc.font('bold').fontSize(10).fillColor(ink).text(t.q_en81Title!, 40, y);
    y = doc.y + 2;
    let lx = 40;
    for (const c of ['RED', 'YELLOW', 'BLUE'] as const) {
      const label = t[`q_en81_${c}`] ?? c;
      doc.rect(lx, y + 1.5, 6, 6).fill(EN81_PDF_COLORS[c]!);
      doc.font('regular').fontSize(7.5).fillColor(muted).text(label, lx + 9, y, { lineBreak: false });
      lx += 9 + doc.widthOfString(label) + 16;
    }
    y += 16;
    let group = '';
    for (const it of d.en81Items) {
      const body = [`${it.title}${it.elevator ? ` (${it.elevator.name} – ${it.elevator.code})` : ''}`, it.description, it.note].filter(Boolean).join('\n');
      doc.font('regular').fontSize(8.5);
      const labelText = t[`q_en81_${it.color}`] ?? it.color;
      const bodyH = doc.heightOfString(body, { width: W - 96 });
      doc.font('bold').fontSize(7.5);
      const labelH = doc.heightOfString(labelText, { width: 74 });
      doc.font('regular').fontSize(8.5);
      const h = Math.max(bodyH, labelH) + 6 + (it.group !== group ? 18 : 0);
      if (y + h > bottom) {
        doc.addPage();
        y = 40;
        group = '';
      }
      if (it.group !== group) {
        group = it.group;
        doc.font('bold').fontSize(8).fillColor(muted).text(pdfUpper(group, loc), 40, y + 4, { width: W });
        y = doc.y + 4;
      }
      const color = EN81_PDF_COLORS[it.color] ?? muted;
      doc.rect(40, y + 1.5, 8, 8).fill(color);
      doc.font('bold').fontSize(7.5).fillColor(color).text(labelText, 52, y + 1, { width: 74 });
      doc.font('regular').fontSize(8.5).fillColor(ink).text(body, 136, y, { width: W - 96 });
      y += Math.max(bodyH, labelH, 10) + 6;
    }
    y += 6;
  }
  if (d.customerTasks.length) section(t.q_customerTasks!, d.customerTasks.map((x) => `•  ${x}`).join('\n'));
  section(t.q_terms!, d.terms);

  // İmza / kaşe alanları
  if (y + 90 > bottom) {
    doc.addPage();
    y = 40;
  }
  doc.roundedRect(40, y, half - 10, 76, 4).strokeColor(line).lineWidth(1).stroke();
  doc.roundedRect(40 + half + 10, y, half - 10, 76, 4).stroke();
  doc.font('regular').fontSize(7.5).fillColor(muted).text(pdfUpper(t.q_companySignature!, loc), 48, y + 6, { width: half - 26 });
  doc.font('bold').fontSize(9).fillColor(ink).text(d.company.name, 48, y + 58, { width: half - 26 });
  doc.font('regular').fontSize(7.5).fillColor(muted).text(pdfUpper(t.q_customerApproval!, loc), 48 + half + 10, y + 6, { width: half - 26 });
  doc.font('regular').fontSize(7.5).fillColor(muted).text(t.q_signatureHint!, 48 + half + 10, y + 58, { width: half - 26 });

  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    if (d.draft) {
      // Taslak: çapraz soluk filigran + üstte kırmızı şerit (fiyat onaylanmadan müşteriye gitmesin).
      const cx = doc.page.width / 2;
      const cy = doc.page.height / 2;
      doc.save();
      doc.rotate(-35, { origin: [cx, cy] });
      doc.font('bold').fontSize(110).fillColor('#DC2626').fillOpacity(0.1);
      doc.text(pdfUpper(t.q_draft!, loc), cx - 400, cy - 60, { width: 800, align: 'center', lineBreak: false });
      doc.restore();
      doc.save();
      doc.rect(0, 0, doc.page.width, 16).fill('#DC2626');
      doc.font('bold').fontSize(8).fillColor('#FFFFFF').text(t.q_draftBanner!, 40, 4.5, { width: W, align: 'center', lineBreak: false });
      doc.restore();
    } else doc.rect(0, 0, doc.page.width, 4).fill(brand);
    doc.page.margins.bottom = 0;
    doc.font('regular').fontSize(7).fillColor(muted).text(`${t.footer}  ·  ${d.displayNumber}  ·  ${i + 1}/${range.count}`, 40, doc.page.height - 28, { width: W, align: 'center', lineBreak: false });
  }
  doc.end();
  return done;
}
