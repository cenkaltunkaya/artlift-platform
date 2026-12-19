import PDFDocument from 'pdfkit';
import { FONT, FONT_BOLD, pdfUpper } from '../maintenance/maintenance.pdf.js';
import { tr } from '../messaging/texts.js';

/**
 * 19.12.2026 (kullanıcı denemesi): stok hareket fişi — transferde "sevk fişi" (teknisyene imzalatılır),
 * çıkışta "çıkış fişi", girişte "giriş fişi". Fiyat/maliyet hiç girmez; teslim eden ve teslim alan için
 * ıslak imza alanı bırakılır.
 */
export type MovementPdfData = {
  locale: string;
  company: { name: string; phone: string; address: string; email: string; logo: Buffer | null; color: string };
  number: string;
  type: 'IN' | 'OUT' | 'TRANSFER' | 'COUNT' | 'USAGE' | 'REVERSAL';
  createdAt: Date;
  createdBy: string;
  source: { name: string; person: string | null } | null;
  target: { name: string; person: string | null } | null;
  reason: string;
  supplier: string | null;
  documentNo: string | null;
  ref: string | null;
  reversed: boolean;
  lines: { code: string; name: string; quantity: string; unit: string }[];
};

const fmt = (d: Date, locale: string) =>
  new Intl.DateTimeFormat(locale === 'tr' ? 'tr-TR' : 'en-GB', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Istanbul' }).format(d);

export function renderMovementPdf(d: MovementPdfData): Promise<Buffer> {
  const t = (k: string) => tr(d.locale, `pdf.stockMovement.${k}`) ?? k;
  const title = t(`title.${d.type}`);
  const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: `${title} ${d.number}`, Author: d.company.name } });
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

  // Başlık: logo + firma, sağda belge adı ve numarası
  let x = 40;
  if (d.company.logo) {
    try {
      doc.image(d.company.logo, 40, 40, { fit: [120, 44] });
      x = 172;
    } catch {
      /* desteklenmeyen logo */
    }
  }
  doc.font('bold').fontSize(13).fillColor(ink).text(d.company.name, x, 40, { width: 260 });
  const contact = [d.company.phone, d.company.email, d.company.address].filter(Boolean).join('  ·  ');
  if (contact) doc.font('regular').fontSize(8).fillColor(muted).text(contact, x, doc.y + 2, { width: 260 });
  doc.font('bold').fontSize(15).fillColor(brand).text(pdfUpper(title, d.locale), 330, 40, { width: W - 290, align: 'right' });
  doc.font('regular').fontSize(9).fillColor(ink).text(`${t('number')}: ${d.number}`, 330, doc.y + 2, { width: W - 290, align: 'right' });
  doc.font('regular').fontSize(9).fillColor(ink).text(`${t('date')}: ${fmt(d.createdAt, d.locale)}`, 330, doc.y + 1, { width: W - 290, align: 'right' });
  let y = Math.max(doc.y, 100) + 10;
  doc.moveTo(40, y).lineTo(40 + W, y).strokeColor(brand).lineWidth(1.5).stroke();
  y += 14;

  if (d.reversed) {
    doc.font('bold').fontSize(10).fillColor('#C4320A').text(t('reversed'), 40, y, { width: W });
    y = doc.y + 8;
  }

  const row = (k: string, v: string) => {
    doc.font('bold').fontSize(9).fillColor(muted).text(k, 40, y, { width: 150 });
    doc.font('regular').fontSize(10).fillColor(ink).text(v || '—', 190, y, { width: W - 150 });
    y = Math.max(doc.y, y + 12) + 4;
  };
  const depot = (p: { name: string; person: string | null }) => (p.person ? `${p.name} (${p.person})` : p.name);
  if (d.source) row(t('source'), depot(d.source));
  if (d.target) row(t('target'), depot(d.target));
  if (d.supplier) row(t('supplier'), d.supplier);
  if (d.documentNo) row(t('documentNo'), d.documentNo);
  if (d.ref) row(t('ref'), d.ref);
  if (d.reason && d.reason !== d.ref) row(t('reason'), d.reason);
  row(t('createdBy'), d.createdBy);

  // Kalemler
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
    if (y + h > doc.page.height - 190) {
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

  // İmza alanları: teslim eden / teslim alan (ıslak imza)
  if (y > doc.page.height - 170) {
    doc.addPage();
    y = 40;
  }
  const boxW = (W - 20) / 2;
  const sign = (bx: number, label: string, name: string | null) => {
    doc.font('bold').fontSize(9).fillColor(muted).text(pdfUpper(label, d.locale), bx, y, { width: boxW });
    doc.rect(bx, y + 16, boxW, 70).strokeColor(line).lineWidth(1).stroke();
    doc.font('regular').fontSize(9).fillColor(muted).text(`${t('nameSurname')}: ${name ?? ''}`, bx + 8, y + 92, { width: boxW - 16 });
    doc.font('regular').fontSize(9).fillColor(muted).text(`${t('signDate')}: ......../......../...........`, bx + 8, y + 106, { width: boxW - 16 });
  };
  sign(40, t('deliveredBy'), d.type === 'IN' ? d.supplier : d.source?.person ?? d.createdBy);
  sign(40 + boxW + 20, t('receivedBy'), d.type === 'OUT' ? null : d.target?.person ?? null);

  doc.font('regular').fontSize(7).fillColor(muted).text(t('footer'), 40, doc.page.height - 50, { width: W, align: 'center' });
  doc.end();
  return done;
}
