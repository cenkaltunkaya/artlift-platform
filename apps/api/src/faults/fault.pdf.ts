import PDFDocument from 'pdfkit';
import type { Checklist } from '@artlift/shared';
import { FONT, FONT_BOLD, pdfMessages } from '../maintenance/maintenance.pdf.js';

export type FaultPdfData = {
  locale: string;
  company: { name: string; phone: string; address: string; email: string; logo: Buffer | null; color: string };
  number: string;
  openedAt: Date;
  arrivedAt: Date | null;
  resolvedAt: Date;
  customer: string;
  building: string;
  address: string;
  elevator: { name: string; code: string; identityNo: string | null; type: string };
  technician: string;
  description: string;
  checklist: Checklist;
  faultyItems: string[];
  runState: string;
  cause: string;
  parts: { name: string; quantity: number; unit?: string | null }[];
  note: string;
  signature: Buffer | null;
  signerName: string;
};

const fmt = (d: Date, locale: string) =>
  new Intl.DateTimeFormat(locale === 'tr' ? 'tr-TR' : 'en-GB', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Istanbul' }).format(d);

/** Müşteriye giden arıza formu (tek sayfa). İç bilgiler girmez. */
export function renderFaultPdf(d: FaultPdfData): Promise<Buffer> {
  const t = pdfMessages(d.locale);
  const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: `${t.f_title} ${d.number}`, Author: d.company.name } });
  doc.registerFont('regular', FONT);
  doc.registerFont('bold', FONT_BOLD);
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  const W = doc.page.width - 80;
  const brand = /^#[0-9a-fA-F]{6}$/.test(d.company.color) ? d.company.color : '#3E6CBD';
  const ink = '#231F20';
  const muted = '#6B7280';
  const line = '#E5E7EB';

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
  doc.font('bold').fontSize(16).fillColor(brand).text(t.f_title!, 340, 40, { width: W - 300, align: 'right' });
  doc.font('regular').fontSize(9).fillColor(ink).text(`${t.number}: ${d.number}`, 340, doc.y + 2, { width: W - 300, align: 'right' });
  let y = Math.max(doc.y, 92) + 12;
  doc.moveTo(40, y).lineTo(40 + W, y).strokeColor(brand).lineWidth(1.5).stroke();
  y += 10;

  const info: [string, string][] = [
    [t.customer!, d.customer],
    [t.building!, d.building],
    [t.address!, d.address || '—'],
    [t.elevator!, `${d.elevator.name} (${d.elevator.code})`],
    [t.f_openedAt!, fmt(d.openedAt, d.locale)],
    [t.f_arrivedAt!, d.arrivedAt ? fmt(d.arrivedAt, d.locale) : '—'],
    [t.f_resolvedAt!, fmt(d.resolvedAt, d.locale)],
    [t.technician!, d.technician],
  ];
  const infoW = W / 4;
  info.forEach(([k, v], i) => {
    const cx = 40 + (i % 4) * infoW;
    const cy = y + Math.floor(i / 4) * 34;
    doc.font('regular').fontSize(7).fillColor(muted).text(k.toLocaleUpperCase(d.locale), cx, cy, { width: infoW - 8 });
    doc.font('bold').fontSize(8.5).fillColor(ink).text(v, cx, cy + 9, { width: infoW - 8, height: 22, ellipsis: true });
  });
  y += 2 * 34 + 6;

  const section = (title: string, body: () => void) => {
    doc.font('bold').fontSize(10).fillColor(ink).text(title, 40, y);
    doc.moveDown(0.2);
    body();
    y = doc.y + 10;
  };
  if (d.description) section(t.f_description!, () => doc.font('regular').fontSize(9).fillColor(ink).text(d.description, { width: W }));

  // Sonuç: durum ve sebep yan yana kutularda.
  const half = W / 2;
  doc.roundedRect(40, y, half - 6, 40, 4).fill('#F3F4F6');
  doc.roundedRect(40 + half + 6, y, half - 6, 40, 4).fill('#F3F4F6');
  doc.font('regular').fontSize(7).fillColor(muted).text(t.f_runState!.toLocaleUpperCase(d.locale), 48, y + 7);
  doc.font('bold').fontSize(10).fillColor(ink).text(t[`run_${d.runState}`] ?? d.runState, 48, y + 19);
  doc.font('regular').fontSize(7).fillColor(muted).text(t.f_cause!.toLocaleUpperCase(d.locale), 48 + half + 6, y + 7);
  doc.font('bold').fontSize(10).fillColor(ink).text(t[`cause_${d.cause}`] ?? d.cause, 48 + half + 6, y + 19);
  y += 52;

  const faulty = new Set(d.faultyItems);
  const items = d.checklist.flatMap((g) => g.items);
  section(t.f_checked!, () => {
    const list = items.filter((i) => faulty.has(i.id)).map((i) => i.title);
    if (list.length) doc.font('regular').fontSize(9).fillColor('#c0262d').list(list, { bulletRadius: 1.5 });
    else doc.font('regular').fontSize(9).fillColor(muted).text(t.f_noneMarked!);
  });
  if (d.parts.length) section(t.parts!, () => doc.font('regular').fontSize(9).fillColor(ink).list(d.parts.map((p) => `${p.name} × ${p.quantity}${p.unit ? ` ${t[`unit_${p.unit}`] ?? p.unit}` : ''}`), { bulletRadius: 1.5 }));
  if (d.note) section(t.note!, () => doc.font('regular').fontSize(9).fillColor(ink).text(d.note, { width: W }));

  if (y > doc.page.height - 130) {
    doc.addPage();
    y = 40;
  }
  const boxY = y + 4;
  doc.roundedRect(40, boxY, half - 10, 76, 4).strokeColor(line).lineWidth(1).stroke();
  doc.roundedRect(40 + half + 10, boxY, half - 10, 76, 4).stroke();
  doc.font('regular').fontSize(7.5).fillColor(muted).text(t.f_performer!.toLocaleUpperCase(d.locale), 48, boxY + 6);
  doc.font('bold').fontSize(9).fillColor(ink).text(d.technician, 48, boxY + 58);
  doc.font('regular').fontSize(7.5).fillColor(muted).text(t.customerSignature!.toUpperCase(), 48 + half + 10, boxY + 6);
  if (d.signature) {
    try {
      doc.image(d.signature, 48 + half + 10, boxY + 16, { fit: [half - 30, 40] });
    } catch {
      /* imza okunamadı */
    }
    doc.font('bold').fontSize(9).fillColor(ink).text(d.signerName, 48 + half + 10, boxY + 58);
  } else {
    doc.font('bold').fontSize(9).fillColor('#a15c07').text(t.unsigned!, 48 + half + 10, boxY + 28, { width: half - 30 });
  }
  doc.page.margins.bottom = 0;
  doc.font('regular').fontSize(7).fillColor(muted).text(t.footer!, 40, doc.page.height - 28, { width: W, align: 'center', lineBreak: false });
  doc.end();
  return done;
}
