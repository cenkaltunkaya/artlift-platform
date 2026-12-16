import PDFDocument from 'pdfkit';
import { FONT, FONT_BOLD, pdfUpper } from '../maintenance/maintenance.pdf.js';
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

export function renderAssetPdf(d: AssetPdfData): Promise<Buffer> {
  const t = (k: string) => tr(d.locale, `pdf.asset.${k}`) ?? k;
  const label = (group: string, k: string) => tr(d.locale, `staff.${group}.${k}`) ?? k;
  const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: `${t('title')} ${d.number}`, Author: d.company.name } });
  doc.registerFont('regular', FONT);
  doc.registerFont('bold', FONT_BOLD);
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  const W = doc.page.width - 80;
  const brand = /^#[0-9a-fA-F]{6}$/.test(d.company.color) ? d.company.color : '#3E6CBD';
  const ink = '#231F20';
  const muted = '#6B7280';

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
  doc.font('bold').fontSize(15).fillColor(brand).text(pdfUpper(t('title'), d.locale), 330, 40, { width: W - 290, align: 'right' });
  doc.font('regular').fontSize(9).fillColor(ink).text(`${t('number')}: ${d.number}`, 330, doc.y + 2, { width: W - 290, align: 'right' });
  let y = Math.max(doc.y, 100) + 10;
  doc.moveTo(40, y).lineTo(40 + W, y).strokeColor(brand).lineWidth(1.5).stroke();
  y += 14;

  const row = (k: string, v: string) => {
    doc.font('bold').fontSize(9).fillColor(muted).text(k, 40, y, { width: 150 });
    doc.font('regular').fontSize(10).fillColor(ink).text(v || '—', 190, y, { width: W - 150 });
    y = Math.max(doc.y, y + 12) + 4;
  };
  row(t('asset'), `${d.asset.name} (${d.asset.code})`);
  row(t('type'), label('assetType', d.asset.type));
  if (d.asset.serial) row(t('serial'), d.asset.serial);
  if (d.asset.plate) row(t('plate'), d.asset.plate);
  row(t('person'), d.person);
  row(t('givenAt'), fmt(d.givenAt, d.locale));
  row(t('givenBy'), d.givenBy);
  row(t('conditionOut'), d.conditionOut);

  const signature = (title: string, name: string, img: Buffer | null, missing: string) => {
    y += 8;
    doc.font('bold').fontSize(9).fillColor(muted).text(pdfUpper(title, d.locale), 40, y);
    y = doc.y + 4;
    if (img) {
      try {
        doc.image(img, 40, y, { fit: [180, 70] });
      } catch {
        /* bozuk imza */
      }
      y += 74;
    } else {
      doc.font('regular').fontSize(9).fillColor(muted).text(missing || t('unsigned'), 40, y);
      y = doc.y + 4;
    }
    doc.font('regular').fontSize(10).fillColor(ink).text(name, 40, y);
    y = doc.y + 6;
  };
  signature(t('receiverSignature'), d.outSigner, d.outSignature, '');

  if (d.returned) {
    y += 6;
    doc.moveTo(40, y).lineTo(40 + W, y).strokeColor('#E5E7EB').lineWidth(1).stroke();
    y += 10;
    doc.font('bold').fontSize(12).fillColor(brand).text(t('returnTitle'), 40, y);
    y = doc.y + 6;
    row(t('returnedAt'), fmt(d.returned.at, d.locale));
    row(t('receivedBy'), d.returned.receivedBy);
    row(t('conditionIn'), label('returnCondition', d.returned.condition));
    if (d.returned.note) row(t('note'), d.returned.note);
    signature(t('returnerSignature'), d.returned.signer, d.returned.signature, d.returned.signatureMissing);
  }
  doc.font('regular').fontSize(7).fillColor(muted).text(t('footer'), 40, doc.page.height - 50, { width: W, align: 'center' });
  doc.end();
  return done;
}
