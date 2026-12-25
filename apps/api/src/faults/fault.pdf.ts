import type { Checklist } from '@artlift/shared';
import { createPdf, drawFooter, drawHeader, footerLabel, PDF_INK, PDF_LINE, PDF_MUTED, type PdfCompany, PDF_DANGER, PDF_FILL, PDF_WARNING } from '../common/pdf-paper.js';
import { pdfMessages, pdfUpper } from '../maintenance/maintenance.pdf.js';

export type FaultPdfData = {
  locale: string;
  company: PdfCompany;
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
  const { doc, done, frame } = createPdf('A4', { Title: `${t.f_title} ${d.number}`, Author: d.company.name });
  const W = frame.width;
  const ink = PDF_INK;
  const muted = PDF_MUTED;
  const line = PDF_LINE;
  let { y } = drawHeader(doc, frame, d.company, t.f_title!, [{ text: `${t.number}: ${d.number}` }, { text: `${t.f_resolvedAt}: ${fmt(d.resolvedAt, d.locale)}` }], { locale: d.locale });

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
  const infoW = (W - 16) / 4;
  doc.roundedRect(40, y - 2, W, 2 * 34 + 6, 5).fill(PDF_FILL);
  info.forEach(([k, v], i) => {
    const cx = 48 + (i % 4) * infoW;
    const cy = y + 6 + Math.floor(i / 4) * 34;
    doc.font('regular').fontSize(7).fillColor(muted).text(pdfUpper(k, d.locale), cx, cy, { width: infoW - 8 });
    doc.font('bold').fontSize(8.5).fillColor(ink).text(v, cx, cy + 9, { width: infoW - 8, height: 23.5, ellipsis: true });
  });
  y += 2 * 34 + 14;

  const section = (title: string, body: () => void) => {
    doc.font('bold').fontSize(10).fillColor(ink).text(title, 40, y);
    doc.moveDown(0.2);
    body();
    y = doc.y + 10;
  };
  if (d.description) section(t.f_description!, () => doc.font('regular').fontSize(9).fillColor(ink).text(d.description, { width: W }));

  // Sonuç: durum ve sebep yan yana kutularda.
  const half = W / 2;
  doc.roundedRect(40, y, half - 6, 40, 4).fill(PDF_FILL);
  doc.roundedRect(40 + half + 6, y, half - 6, 40, 4).fill(PDF_FILL);
  doc.font('regular').fontSize(7).fillColor(muted).text(pdfUpper(t.f_runState!, d.locale), 48, y + 7);
  doc.font('bold').fontSize(10).fillColor(ink).text(t[`run_${d.runState}`] ?? d.runState, 48, y + 19);
  doc.font('regular').fontSize(7).fillColor(muted).text(pdfUpper(t.f_cause!, d.locale), 48 + half + 6, y + 7);
  doc.font('bold').fontSize(10).fillColor(ink).text(t[`cause_${d.cause}`] ?? d.cause, 48 + half + 6, y + 19);
  y += 52;

  const faulty = new Set(d.faultyItems);
  const items = d.checklist.flatMap((g) => g.items);
  section(t.f_checked!, () => {
    const list = items.filter((i) => faulty.has(i.id)).map((i) => i.title);
    if (list.length) doc.font('regular').fontSize(9).fillColor(PDF_DANGER).list(list, { bulletRadius: 1.5 });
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
  doc.font('regular').fontSize(7.5).fillColor(muted).text(pdfUpper(t.f_performer!, d.locale), 48, boxY + 6);
  doc.font('bold').fontSize(9).fillColor(ink).text(d.technician, 48, boxY + 58);
  doc.font('regular').fontSize(7.5).fillColor(muted).text(pdfUpper(t.customerSignature!, d.locale), 48 + half + 10, boxY + 6);
  if (d.signature) {
    try {
      doc.image(d.signature, 48 + half + 10, boxY + 16, { fit: [half - 30, 40] });
    } catch {
      /* imza okunamadı */
    }
    doc.font('bold').fontSize(9).fillColor(ink).text(d.signerName, 48 + half + 10, boxY + 58);
  } else {
    doc.font('bold').fontSize(9).fillColor(PDF_WARNING).text(t.unsigned!, 48 + half + 10, boxY + 28, { width: half - 30 });
  }
  drawFooter(doc, frame, footerLabel(d.company, d.number));
  doc.end();
  return done;
}
