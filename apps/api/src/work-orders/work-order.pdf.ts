import PDFDocument from 'pdfkit';
import { FONT, FONT_BOLD, pdfMessages, pdfUpper } from '../maintenance/maintenance.pdf.js';

export type WorkOrderPdfData = {
  locale: string;
  company: { name: string; phone: string; address: string; email: string; logo: Buffer | null; color: string };
  number: string;
  type: 'REVISION' | 'INSTALLATION';
  title: string;
  customer: string;
  building: string;
  address: string;
  elevators: { name: string; code: string; identityNo: string | null; driveType: string | null }[];
  startedAt: Date | null;
  completedAt: Date | null;
  deliveredAt: Date;
  warrantyUntil: string | null;
  /** source: TEMPLATE / EN81 / EXTRA. EN 81 adımlarının başlığı kusuru anlatır ("Kabin kapısı yok"). */
  steps: { title: string; source: string; status: 'TODO' | 'DONE' | 'NOT_NEEDED'; reason: string }[];
  customerTasks: { title: string; status: 'PENDING' | 'DONE' }[];
  inspection: {
    items: { section: string; title: string; unit: string | null; result: string | null; value: string }[];
    override: boolean;
    notifiedBody: { date: string | null; bodyName: string; result: string | null } | null;
  } | null;
  deliveredBy: string;
  receiverName: string;
  signature: Buffer | null;
  signatureMissingReason: string;
};

const fmtDate = (d: Date, locale: string) =>
  new Intl.DateTimeFormat(locale === 'tr' ? 'tr-TR' : 'en-GB', { dateStyle: 'short', timeZone: 'Europe/Istanbul' }).format(d);
const fmtDay = (s: string, locale: string) => fmtDate(new Date(`${s}T12:00:00Z`), locale);

type StepRow = { sym: string; tone: 'ok' | 'muted' | 'warn'; text: string; extra: string };

/**
 * Tutanaktaki adım bölümleri. Yapılan işler: yapıldı ✓, gerek yok – (gerekçe), yapılmadı ○.
 * EN 81-20 adımlarının başlığı kusuru anlatır ("Kabin kapısı yok"); onay işareti kusurun yanına
 * konmaz, ayrı bölümde "Giderildi: …" yazılır.
 */
export function stepSections(steps: WorkOrderPdfData['steps'], t: (k: string) => string): { title: string; rows: StepRow[] }[] {
  const work = steps.filter((s) => s.source !== 'EN81');
  const defects = steps.filter((s) => s.source === 'EN81');
  const notNeeded = (s: WorkOrderPdfData['steps'][number]): StepRow => ({ sym: '–', tone: 'muted', text: s.title, extra: `${t('notNeeded')}: ${s.reason}` });
  const out: { title: string; rows: StepRow[] }[] = [];
  if (work.length || !defects.length)
    out.push({
      title: t('steps'),
      rows: work.map((s) =>
        s.status === 'DONE' ? { sym: '✓', tone: 'ok', text: s.title, extra: '' } : s.status === 'NOT_NEEDED' ? notNeeded(s) : { sym: '○', tone: 'warn', text: s.title, extra: t('notDone') },
      ),
    });
  if (defects.length)
    out.push({
      title: t('en81Defects'),
      rows: defects.map((s) =>
        s.status === 'DONE'
          ? { sym: '✓', tone: 'ok', text: `${t('fixed')}: ${s.title}`, extra: '' }
          : s.status === 'NOT_NEEDED'
            ? notNeeded(s)
            : { sym: '○', tone: 'warn', text: s.title, extra: t('notFixed') },
      ),
    });
  return out;
}

/**
 * Teslim tutanağı (revizyon/montaj). Müşteriye gider: fiyat, maliyet, kâr, malzeme ve iç not (adım notu,
 * ek iş/ara notlar, iç kayıtlar) bu belgeye girmez. Metinler pdf.workOrder.* çevirilerinden gelir.
 */
export function renderWorkOrderPdf(d: WorkOrderPdfData): Promise<Buffer> {
  const m = pdfMessages(d.locale);
  const t = (k: string) => m[`w_${k}`] ?? k;
  const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true, info: { Title: `${t('title')} ${d.number}`, Author: d.company.name } });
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
  const bottomLimit = () => doc.page.height - 60;

  // Başlık
  let y = 40;
  let x = 40;
  if (d.company.logo) {
    try {
      doc.image(d.company.logo, 40, y, { fit: [120, 44] });
      x = 172;
    } catch {
      /* desteklenmeyen logo biçimi */
    }
  }
  doc.font('bold').fontSize(13).fillColor(ink).text(d.company.name, x, y, { width: 260 });
  doc.font('regular').fontSize(8).fillColor(muted);
  const contact = [d.company.phone, d.company.email, d.company.address].filter(Boolean).join('  ·  ');
  if (contact) doc.text(contact, x, doc.y + 2, { width: 260 });
  doc.font('bold').fontSize(16).fillColor(brand).text(t('title'), 340, y, { width: W - 300, align: 'right' });
  doc.font('regular').fontSize(9).fillColor(ink).text(`${t('number')}: ${d.number}`, 340, doc.y + 2, { width: W - 300, align: 'right' });
  doc.fillColor(muted).text(t(`type_${d.type}`), 340, doc.y + 1, { width: W - 300, align: 'right' });
  y = Math.max(doc.y, 92) + 12;
  doc.moveTo(40, y).lineTo(40 + W, y).strokeColor(brand).lineWidth(1.5).stroke();
  y += 10;

  // Bilgi kutusu
  const elevatorText = d.elevators.map((e) => `${e.name} (${e.code})${e.identityNo ? ` · ${e.identityNo}` : ''}`).join(', ') || '—';
  const info: [string, string][] = [
    [t('customer'), d.customer],
    [t('building'), d.building],
    [t('address'), d.address || '—'],
    [t('workTitle'), d.title || '—'],
    [t('started'), d.startedAt ? fmtDate(d.startedAt, d.locale) : '—'],
    [t('completed'), d.completedAt ? fmtDate(d.completedAt, d.locale) : '—'],
    [t('delivered'), fmtDate(d.deliveredAt, d.locale)],
    [t('warrantyUntil'), d.warrantyUntil ? fmtDay(d.warrantyUntil, d.locale) : '—'],
  ];
  const infoW = W / 4;
  info.forEach(([k, v], i) => {
    const cx = 40 + (i % 4) * infoW;
    const cy = y + Math.floor(i / 4) * 34;
    doc.font('regular').fontSize(7).fillColor(muted).text(pdfUpper(k, d.locale), cx, cy, { width: infoW - 8 });
    doc.font('bold').fontSize(8.5).fillColor(ink).text(v, cx, cy + 9, { width: infoW - 8, height: 22, ellipsis: true });
  });
  y += Math.ceil(info.length / 4) * 34 + 2;
  doc.font('regular').fontSize(7).fillColor(muted).text(pdfUpper(t('elevators'), d.locale), 40, y);
  doc.font('bold').fontSize(8.5).fillColor(ink).text(elevatorText, 40, y + 9, { width: W });
  y = doc.y + 10;

  const heading = (title: string) => {
    if (y > bottomLimit() - 40) {
      doc.addPage();
      y = 40;
    }
    doc.font('bold').fontSize(10).fillColor(ink).text(title, 40, y);
    y = doc.y + 4;
  };
  const row = (sym: string, color: string, text: string, extra = '') => {
    if (y > bottomLimit()) {
      doc.addPage();
      y = 40;
    }
    doc.font('bold').fontSize(8).fillColor(color).text(sym, 44, y, { width: 12 });
    doc.font('regular').fontSize(8).fillColor(ink).text(extra ? `${text} — ${extra}` : text, 58, y, { width: W - 20 });
    y = doc.y + 2;
  };

  // Yapılan işler ve EN 81-20 kusurları (bkz. stepSections)
  for (const sec of stepSections(d.steps, t)) {
    heading(sec.title);
    for (const r of sec.rows) row(r.sym, r.tone === 'ok' ? '#127a4b' : r.tone === 'muted' ? muted : '#a15c07', r.text, r.extra);
    y += 6;
  }

  // Son muayene
  if (d.inspection) {
    heading(t('inspection'));
    const sym: Record<string, [string, string]> = { OK: ['✓', '#127a4b'], NOT_OK: ['✗', '#c0262d'], NA: ['–', muted] };
    let section = '';
    for (const it of d.inspection.items) {
      if (it.section !== section) {
        section = it.section;
        if (y > bottomLimit()) {
          doc.addPage();
          y = 40;
        }
        doc.font('bold').fontSize(7.5).fillColor(muted).text(pdfUpper(t(`section_${section}`), d.locale), 44, y);
        y = doc.y + 2;
      }
      const [s, c] = sym[it.result ?? ''] ?? ['?', muted];
      row(s, c, it.title, it.value ? `${it.value}${it.unit ? ` ${it.unit}` : ''}` : '');
    }
    const notOk = d.inspection.items.filter((i) => i.result === 'NOT_OK').length;
    doc.font('regular').fontSize(7).fillColor(muted).text(`✓ ${t('ok')}   ✗ ${t('notOk')}   – ${t('na')}`, 40, y);
    y = doc.y + 2;
    const verdict = notOk === 0 ? t('inspectionPassed') : d.inspection.override ? t('inspectionAccepted') : t('inspectionFailed');
    doc.font('bold').fontSize(8.5).fillColor(notOk === 0 ? '#127a4b' : '#a15c07').text(verdict, 40, y, { width: W });
    y = doc.y + 4;
    if (d.inspection.notifiedBody) {
      const nb = d.inspection.notifiedBody;
      const parts = [nb.bodyName, nb.date ? fmtDay(nb.date, d.locale) : '', nb.result ? t(`label_${nb.result}`) : ''].filter(Boolean).join(' · ');
      doc.font('regular').fontSize(8.5).fillColor(ink).text(`${t('notifiedBody')}: ${parts}`, 40, y, { width: W });
      y = doc.y + 4;
    }
    y += 4;
  }

  // Müşteriye ait işler
  if (d.customerTasks.length) {
    heading(t('customerTasks'));
    for (const c of d.customerTasks) {
      if (c.status === 'DONE') row('✓', '#127a4b', c.title, t('taskDone'));
      else row('○', '#a15c07', c.title, t('taskPending'));
    }
    y += 6;
  }

  // İmza alanı
  if (y > doc.page.height - 130) {
    doc.addPage();
    y = 40;
  }
  const colW = W / 2;
  const boxY = y + 4;
  doc.roundedRect(40, boxY, colW - 10, 76, 4).strokeColor(line).lineWidth(1).stroke();
  doc.roundedRect(40 + colW + 10, boxY, colW - 10, 76, 4).stroke();
  doc.font('regular').fontSize(7.5).fillColor(muted).text(pdfUpper(t('deliveredBy'), d.locale), 48, boxY + 6);
  doc.font('bold').fontSize(9).fillColor(ink).text(d.deliveredBy, 48, boxY + 58);
  doc.font('regular').fontSize(7.5).fillColor(muted).text(pdfUpper(t('receivedBy'), d.locale), 48 + colW + 10, boxY + 6);
  if (d.signature) {
    try {
      doc.image(d.signature, 48 + colW + 10, boxY + 16, { fit: [colW - 30, 40] });
    } catch {
      /* imza resmi okunamadı */
    }
    doc.font('bold').fontSize(9).fillColor(ink).text(d.receiverName, 48 + colW + 10, boxY + 58);
  } else {
    doc.font('bold').fontSize(9).fillColor(ink).text(d.receiverName, 48 + colW + 10, boxY + 18, { width: colW - 30 });
    doc.font('bold').fontSize(8).fillColor('#a15c07').text(t('unsigned'), 48 + colW + 10, doc.y + 2, { width: colW - 30 });
    doc.font('regular').fontSize(8).fillColor(ink).text(d.signatureMissingReason, 48 + colW + 10, doc.y + 1, { width: colW - 30, height: 24, ellipsis: true });
  }

  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    const label = range.count > 1 ? `${t('footer')}  ·  ${i + 1}/${range.count}` : t('footer');
    doc.font('regular').fontSize(7).fillColor(muted).text(label, 40, doc.page.height - 28, { width: W, align: 'center', lineBreak: false });
    doc.page.margins.bottom = bottom;
  }
  doc.end();
  return done;
}
