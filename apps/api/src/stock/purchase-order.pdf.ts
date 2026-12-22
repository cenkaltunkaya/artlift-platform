import { createPdf, drawFooter, drawHeader, PDF_INK, PDF_LINE, PDF_MUTED } from '../common/pdf-paper.js';
import { pdfUpper } from '../maintenance/maintenance.pdf.js';
import { tr } from '../messaging/texts.js';

/**
 * 19.12.2026 (kullanıcı denemesi): tedarikçiye gönderilen satın alma siparişi. Yalnızca malzeme ve miktar:
 * alış fiyatı iç bilgidir, fişe girmez (fiyatı tedarikçi faturasında yazar).
 */
export type PurchaseOrderPdfData = {
  locale: string;
  company: { name: string; phone: string; address: string; email: string; logo: Buffer | null; color: string };
  number: string;
  createdAt: Date;
  createdBy: string;
  supplier: string;
  depot: string;
  expectedDate: string | null;
  note: string;
  closed: boolean;
  lines: { code: string; name: string; quantity: string; unit: string }[];
};

const fmt = (d: Date, locale: string) =>
  new Intl.DateTimeFormat(locale === 'tr' ? 'tr-TR' : 'en-GB', { dateStyle: 'short', timeZone: 'Europe/Istanbul' }).format(d);

export function renderPurchaseOrderPdf(d: PurchaseOrderPdfData): Promise<Buffer> {
  const t = (k: string) => tr(d.locale, `pdf.purchaseOrder.${k}`) ?? k;
  const title = t('title');
  const { doc, done, frame } = createPdf('A4', { Title: `${title} ${d.number}`, Author: d.company.name }, { bufferPages: true });
  const W = frame.width;
  const ink = PDF_INK;
  const muted = PDF_MUTED;
  const line = PDF_LINE;

  let { y } = drawHeader(doc, frame, d.company, pdfUpper(title, d.locale), [{ text: `${t('number')}: ${d.number}` }, { text: `${t('date')}: ${fmt(d.createdAt, d.locale)}` }], { titleSize: 15 });

  if (d.closed) {
    doc.font('bold').fontSize(10).fillColor('#C4320A').text(t('closed'), 40, y, { width: W });
    y = doc.y + 8;
  }

  const row = (k: string, v: string) => {
    doc.font('bold').fontSize(9).fillColor(muted).text(k, 40, y, { width: 150 });
    doc.font('regular').fontSize(10).fillColor(ink).text(v || '—', 190, y, { width: W - 150 });
    y = Math.max(doc.y, y + 12) + 4;
  };
  row(t('supplier'), d.supplier);
  row(t('deliverTo'), [d.company.name, d.depot, d.company.address].filter(Boolean).join(' · '));
  if (d.expectedDate) row(t('expectedDate'), d.expectedDate);
  if (d.note) row(t('note'), d.note);
  row(t('createdBy'), d.createdBy);

  y += 8;
  const cols = { no: 40, code: 66, name: 150, qty: 40 + W - 120 };
  const head = () => {
    doc.rect(40, y, W, 20).fill('#F5F6F8');
    doc.font('bold').fontSize(8.5).fillColor(muted);
    doc.text('#', cols.no + 4, y + 6, { width: 20 });
    doc.text(t('code'), cols.code, y + 6, { width: 80 });
    doc.text(t('material'), cols.name, y + 6, { width: cols.qty - cols.name - 10 });
    doc.text(t('quantity'), cols.qty, y + 6, { width: 116, align: 'right' });
    y += 24;
  };
  head();
  d.lines.forEach((l, i) => {
    const h = Math.max(doc.font('regular').fontSize(10).heightOfString(l.name, { width: cols.qty - cols.name - 10 }), 12) + 8;
    if (y + h > frame.bottom) {
      doc.addPage();
      y = 40;
      head();
    }
    doc.font('regular').fontSize(9).fillColor(muted).text(String(i + 1), cols.no + 4, y + 2, { width: 20 });
    doc.font('regular').fontSize(9).fillColor(muted).text(l.code, cols.code, y + 2, { width: 80 });
    doc.font('regular').fontSize(10).fillColor(ink).text(l.name, cols.name, y + 1, { width: cols.qty - cols.name - 10 });
    doc.font('bold').fontSize(10).fillColor(ink).text(`${l.quantity} ${l.unit}`, cols.qty, y + 1, { width: 116, align: 'right' });
    y += h;
    doc.moveTo(40, y - 3).lineTo(40 + W, y - 3).strokeColor(line).lineWidth(0.5).stroke();
  });
  doc.font('regular').fontSize(9).fillColor(muted).text(t('lineCount').replace('{count}', String(d.lines.length)), 40, y + 2, { width: W, align: 'right' });
  y = doc.y + 18;
  doc.font('regular').fontSize(9);
  if (y + doc.heightOfString(t('request'), { width: W }) > frame.bottom) {
    doc.addPage();
    y = frame.top;
  }
  doc.fillColor(ink).text(t('request'), 40, y, { width: W });

  drawFooter(doc, frame, (i, n) => (n > 1 ? `${t('footer')}  ·  ${i}/${n}` : t('footer')));
  doc.end();
  return done;
}
