import { createPdf, drawFooter, drawHeader, PDF_INK, PDF_LINE, PDF_MUTED, splitWidths } from '../common/pdf-paper.js';
import { pdfUpper } from '../maintenance/maintenance.pdf.js';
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

/**
 * Stok hareket fişi: A5 dikey (sevk/çıkış/giriş fişi; docs/02 "Evrak boyutu"). Sütunlar sayfa genişliğinden
 * hesaplanır; kalemler sayfaya sığmazsa başlık tekrarlanarak sonraki sayfaya geçer, imza kutuları bölünmez.
 */
export function renderMovementPdf(d: MovementPdfData): Promise<Buffer> {
  const t = (k: string) => tr(d.locale, `pdf.stockMovement.${k}`) ?? k;
  const title = t(`title.${d.type}`);
  const { doc, done, frame } = createPdf('A5', { Title: `${title} ${d.number}`, Author: d.company.name }, { bufferPages: true });
  const W = frame.width;
  const L = frame.left;
  const ink = PDF_INK;
  const muted = PDF_MUTED;
  const line = PDF_LINE;

  // Başlık: logo + firma, sağda belge adı, numara ve tarih
  let { y } = drawHeader(doc, frame, d.company, pdfUpper(title, d.locale), [{ text: `${t('number')}: ${d.number}` }, { text: `${t('date')}: ${fmt(d.createdAt, d.locale)}` }], { titleSize: 15 });
  const newPage = () => {
    doc.addPage();
    y = frame.top;
  };

  if (d.reversed) {
    doc.font('bold').fontSize(9).fillColor('#C4320A').text(t('reversed'), L, y, { width: W });
    y = doc.y + 6;
  }

  const [labelW, valueW] = splitWidths(W, [{ weight: 3 }, { weight: 7 }]) as [number, number];
  const row = (k: string, v: string) => {
    const h = Math.max(doc.font('regular').fontSize(9).heightOfString(v || '—', { width: valueW }), 11) + 4;
    if (y + h > frame.bottom) newPage();
    doc.font('bold').fontSize(7.5).fillColor(muted).text(k, L, y + 1, { width: labelW - 6 });
    doc.font('regular').fontSize(9).fillColor(ink).text(v || '—', L + labelW, y, { width: valueW });
    y += h;
  };
  const depot = (p: { name: string; person: string | null }) => (p.person ? `${p.name} (${p.person})` : p.name);
  if (d.source) row(t('source'), depot(d.source));
  if (d.target) row(t('target'), depot(d.target));
  if (d.supplier) row(t('supplier'), d.supplier);
  if (d.documentNo) row(t('documentNo'), d.documentNo);
  if (d.ref) row(t('ref'), d.ref);
  if (d.reason && d.reason !== d.ref) row(t('reason'), d.reason);
  row(t('createdBy'), d.createdBy);

  // Kalemler: # | kod | malzeme | miktar
  y += 6;
  const [noW, codeW, nameW, qtyW] = splitWidths(W, [{ fixed: 20 }, { weight: 2.2 }, { weight: 5.3 }, { weight: 2 }]) as [number, number, number, number];
  const xNo = L;
  const xCode = xNo + noW;
  const xName = xCode + codeW;
  const xQty = xName + nameW;
  const head = () => {
    doc.rect(L, y, W, 16).fill('#F5F6F8');
    doc.font('bold').fontSize(7.5).fillColor(muted);
    doc.text('#', xNo + 3, y + 4.5, { width: noW - 4, lineBreak: false });
    doc.text(t('code'), xCode, y + 4.5, { width: codeW - 6, height: 10, ellipsis: true });
    doc.text(t('material'), xName, y + 4.5, { width: nameW - 6, height: 10, ellipsis: true });
    doc.text(t('quantity'), xQty, y + 4.5, { width: qtyW - 3, align: 'right', lineBreak: false });
    y += 19;
  };
  head();
  d.lines.forEach((l, i) => {
    const h =
      Math.max(
        doc.font('regular').fontSize(8.5).heightOfString(l.name, { width: nameW - 6 }),
        doc.font('regular').fontSize(7.5).heightOfString(l.code, { width: codeW - 6 }),
        doc.font('bold').fontSize(8.5).heightOfString(`${l.quantity} ${l.unit}`, { width: qtyW - 3 }),
        10,
      ) + 6;
    if (y + h > frame.bottom) {
      newPage();
      head();
    }
    doc.font('regular').fontSize(7.5).fillColor(muted).text(String(i + 1), xNo + 3, y + 1.5, { width: noW - 4 });
    doc.font('regular').fontSize(7.5).fillColor(muted).text(l.code, xCode, y + 1.5, { width: codeW - 6 });
    doc.font('regular').fontSize(8.5).fillColor(ink).text(l.name, xName, y + 1, { width: nameW - 6 });
    doc.font('bold').fontSize(8.5).fillColor(ink).text(`${l.quantity} ${l.unit}`, xQty, y + 1, { width: qtyW - 3, align: 'right' });
    y += h;
    doc.moveTo(L, y - 2.5).lineTo(L + W, y - 2.5).strokeColor(line).lineWidth(0.5).stroke();
  });
  doc.font('regular').fontSize(7.5).fillColor(muted).text(t('lineCount').replace('{count}', String(d.lines.length)), L, y + 2, { width: W, align: 'right' });
  y = doc.y + 12;

  // İmza alanları: teslim eden / teslim alan (ıslak imza). Kutular bölünmez.
  const boxH = 56;
  const signH = 12 + boxH + 34;
  if (y + signH > frame.bottom) newPage();
  const gap = 12;
  const boxW = (W - gap) / 2;
  const sign = (bx: number, label: string, name: string | null) => {
    doc.font('bold').fontSize(7.5).fillColor(muted).text(pdfUpper(label, d.locale), bx, y, { width: boxW, height: 10, ellipsis: true });
    doc.rect(bx, y + 12, boxW, boxH).strokeColor(line).lineWidth(1).stroke();
    doc.font('regular').fontSize(7.5).fillColor(muted).text(`${t('nameSurname')}: ${name ?? ''}`, bx + 4, y + 16 + boxH, { width: boxW - 8, height: 10, ellipsis: true });
    doc.font('regular').fontSize(7.5).fillColor(muted).text(`${t('signDate')}: ....../....../..........`, bx + 4, y + 26 + boxH, { width: boxW - 8, height: 10, ellipsis: true });
  };
  sign(L, t('deliveredBy'), d.type === 'IN' ? d.supplier : (d.source?.person ?? d.createdBy));
  sign(L + boxW + gap, t('receivedBy'), d.type === 'OUT' ? null : (d.target?.person ?? null));

  drawFooter(doc, frame, (i, n) => (n > 1 ? `${t('footer')}  ·  ${d.number}  ·  ${i}/${n}` : t('footer')));
  doc.end();
  return done;
}
