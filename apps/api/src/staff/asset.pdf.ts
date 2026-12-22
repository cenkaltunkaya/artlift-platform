import { createPdf, drawFooter, drawHeader, PDF_INK, PDF_LINE, PDF_MUTED, splitWidths } from '../common/pdf-paper.js';
import { pdfUpper } from '../maintenance/maintenance.pdf.js';
import { tr } from '../messaging/texts.js';

/**
 * Zimmet teslim/iade tutanağı. Demirbaşın değeri (iç bilgi) bu veriye hiç girmez; yalnızca tanıtıcı bilgiler,
 * teslim/iade anı, durum notu ve imza.
 */
export type AssetPdfData = {
  locale: string;
  company: { name: string; phone: string; address: string; email: string; logo: Buffer | null; color: string };
  number: string;
  asset: { code: string; name: string; type: string; serial: string | null; plate: string | null };
  person: string;
  givenAt: Date;
  givenBy: string;
  conditionOut: string;
  outSigner: string;
  outSignedAt: Date | null;
  outSignature: Buffer | null;
  returned: { at: Date; receivedBy: string; condition: string; note: string; signer: string; signature: Buffer | null; signatureMissing: string } | null;
};

const fmt = (d: Date, locale: string) =>
  new Intl.DateTimeFormat(locale === 'tr' ? 'tr-TR' : 'en-GB', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Istanbul' }).format(d);

/**
 * Zimmet teslim/iade tutanağı: A5 dikey (tek demirbaş, kısa belge; docs/02 "Evrak boyutu"). Yerleşim sayfa
 * genişliğinden hesaplanır; iade bölümü ve imzalar sayfaya sığmazsa sonraki sayfaya geçer.
 */
export function renderAssetPdf(d: AssetPdfData): Promise<Buffer> {
  const t = (k: string) => tr(d.locale, `pdf.asset.${k}`) ?? k;
  const label = (group: string, k: string) => tr(d.locale, `staff.${group}.${k}`) ?? k;
  const { doc, done, frame } = createPdf('A5', { Title: `${t('title')} ${d.number}`, Author: d.company.name }, { bufferPages: true });
  const W = frame.width;
  const L = frame.left;
  const ink = PDF_INK;
  const muted = PDF_MUTED;

  const head = drawHeader(doc, frame, d.company, pdfUpper(t('title'), d.locale), [{ text: `${t('number')}: ${d.number}` }], { titleSize: 15 });
  const brand = head.brand;
  let y = head.y;
  const ensure = (h: number) => {
    if (y + h <= frame.bottom) return;
    doc.addPage();
    y = frame.top;
  };

  const [labelW, valueW] = splitWidths(W, [{ weight: 3 }, { weight: 7 }]) as [number, number];
  const row = (k: string, v: string) => {
    const h = Math.max(doc.font('regular').fontSize(9).heightOfString(v || '—', { width: valueW }), 11) + 4;
    ensure(h);
    doc.font('bold').fontSize(7.5).fillColor(muted).text(k, L, y + 1, { width: labelW - 6 });
    doc.font('regular').fontSize(9).fillColor(ink).text(v || '—', L + labelW, y, { width: valueW });
    y += h;
  };
  row(t('asset'), `${d.asset.name} (${d.asset.code})`);
  row(t('type'), label('assetType', d.asset.type));
  if (d.asset.serial) row(t('serial'), d.asset.serial);
  if (d.asset.plate) row(t('plate'), d.asset.plate);
  row(t('person'), d.person);
  row(t('givenAt'), fmt(d.givenAt, d.locale));
  row(t('givenBy'), d.givenBy);
  row(t('conditionOut'), d.conditionOut);

  // İmza bloğu bölünmez: başlık + imza resmi (ya da "imzasız" notu) + ad.
  const imgH = 56;
  const signature = (title: string, name: string, img: Buffer | null, missing: string) => {
    y += 6;
    ensure(12 + imgH + 18);
    doc.font('bold').fontSize(7.5).fillColor(muted).text(pdfUpper(title, d.locale), L, y, { width: W });
    y = doc.y + 3;
    if (img) {
      try {
        doc.image(img, L, y, { fit: [Math.min(170, W * 0.55), imgH] });
      } catch {
        /* bozuk imza */
      }
      y += imgH + 2;
    } else {
      doc.font('regular').fontSize(8).fillColor(muted).text(missing || t('unsigned'), L, y, { width: W });
      y = doc.y + 3;
    }
    doc.font('regular').fontSize(9).fillColor(ink).text(name, L, y, { width: W });
    y = doc.y + 4;
  };
  signature(t('receiverSignature'), d.outSigner, d.outSignature, '');

  if (d.returned) {
    y += 4;
    ensure(40);
    doc.moveTo(L, y).lineTo(L + W, y).strokeColor(PDF_LINE).lineWidth(1).stroke();
    y += 8;
    doc.font('bold').fontSize(10.5).fillColor(brand).text(t('returnTitle'), L, y, { width: W });
    y = doc.y + 5;
    row(t('returnedAt'), fmt(d.returned.at, d.locale));
    row(t('receivedBy'), d.returned.receivedBy);
    row(t('conditionIn'), label('returnCondition', d.returned.condition));
    if (d.returned.note) row(t('note'), d.returned.note);
    signature(t('returnerSignature'), d.returned.signer, d.returned.signature, d.returned.signatureMissing);
  }
  drawFooter(doc, frame, (i, n) => (n > 1 ? `${t('footer')}  ·  ${d.number}  ·  ${i}/${n}` : t('footer')));
  doc.end();
  return done;
}
