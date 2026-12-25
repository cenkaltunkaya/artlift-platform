import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Checklist, CheckResult } from '@artlift/shared';

const require = createRequire(import.meta.url);
export { FONT, FONT_BOLD } from '../common/pdf-paper.js';
import { createPdf, drawFooter, drawHeader, drawLegend, footerLabel, PDF_INK, PDF_LINE, PDF_MUTED, type PdfCompany, PDF_DANGER, PDF_DANGER_SOFT, PDF_FILL, PDF_SUCCESS, PDF_SUCCESS_SOFT, PDF_WARNING } from '../common/pdf-paper.js';

type Messages = Record<string, string>;
const cache = new Map<string, Messages>();

/** PDF metinleri çeviri dosyasından gelir (pdf.maintenance.*). Türkçe dışındaki her dil İngilizce basılır. */
/** PDF başlıklarında büyük harf: Türkçede "i" → "İ" (TESLİM, İMZA), İngilizcede olağan. */
export const pdfUpper = (text: string, locale: string) => text.toLocaleUpperCase(locale === 'tr' ? 'tr-TR' : 'en-GB');

export function pdfMessages(locale: string): Messages {
  const loc = locale === 'tr' ? 'tr' : 'en';
  let m = cache.get(loc);
  if (!m) {
    const all = JSON.parse(readFileSync(require.resolve(`@artlift/i18n/messages/${loc}.json`), 'utf8')) as {
      pdf: { maintenance: Messages; fault: Messages; quote: Messages; workOrder: Messages; statement: Messages; receipt: Messages; accountExport: Messages; accountText: Messages; contract: Messages };
      elevators: { type: Messages };
      faults: { runState: Messages; cause: Messages };
      stock: { unit: Messages };
      quotes: { unit: Messages; type: Messages };
    };
    const prefix = (p: string, o: Messages) => Object.fromEntries(Object.entries(o).map(([k, v]) => [`${p}${k}`, v]));
    // Asansör tipi, çalışma durumu ve arıza sebebi adları ekranla aynı çeviriden gelir.
    m = {
      ...all.pdf.maintenance,
      ...prefix('f_', all.pdf.fault),
      ...prefix('type_', all.elevators.type),
      ...prefix('run_', all.faults.runState),
      ...prefix('cause_', all.faults.cause),
      ...prefix('unit_', all.stock.unit),
      ...prefix('unit_', all.quotes.unit),
      ...prefix('q_', all.pdf.quote),
      ...prefix('qtype_', all.quotes.type),
      ...prefix('w_', all.pdf.workOrder),
      // Aşama 10: ekstre, makbuz, BAYT aktarım dosyası başlıkları ve cari hareketi açıklamaları
      ...prefix('s_', all.pdf.statement),
      ...prefix('r_', all.pdf.receipt),
      ...prefix('x_', all.pdf.accountExport),
      ...prefix('d_', all.pdf.accountText),
      // Ar-Ge tur 8: sözleşme PDF'i
      ...prefix('c_', all.pdf.contract),
    };
    cache.set(loc, m);
  }
  return m;
}

export type MaintenancePdfData = {
  locale: string;
  company: PdfCompany;
  number: string;
  period: string;
  startedAt: Date;
  completedAt: Date;
  customer: string;
  building: string;
  address: string;
  elevator: { name: string; code: string; identityNo: string | null; type: string };
  technician: string;
  checklist: Checklist;
  answers: Record<string, CheckResult>;
  parts: { name: string; quantity: number; unit?: string | null }[];
  note: string;
  signature: Buffer | null;
  signerName: string;
  signatureMissingReason: string;
};

const fmt = (d: Date, locale: string) =>
  new Intl.DateTimeFormat(locale === 'tr' ? 'tr-TR' : 'en-GB', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Istanbul' }).format(d);

/** "2026-12" → "Aralık 2026". */
export const periodLabel = (p: string, locale: string) =>
  /^\d{4}-\d{2}$/.test(p) ? new Intl.DateTimeFormat(locale === 'tr' ? 'tr-TR' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${p}-15T00:00:00Z`)) : p;

/** Müşteriye giden bakım formu. Ücret ve iç bilgiler bu belgeye girmez. */
export function renderMaintenancePdf(d: MaintenancePdfData): Promise<Buffer> {
  const t = pdfMessages(d.locale);
  const { doc, done, frame } = createPdf('A4', { Title: `${t.title} ${d.number}`, Author: d.company.name }, { bufferPages: true });
  const W = frame.width;
  const ink = PDF_INK;
  const muted = PDF_MUTED;
  const line = PDF_LINE;

  // Başlık: logo + firma bilgisi solda, belge adı ve numara sağda.
  let { y } = drawHeader(doc, frame, d.company, t.title!, [{ text: `${t.number}: ${d.number}` }, { text: `${t.period}: ${periodLabel(d.period, d.locale)}`, }], { locale: d.locale });

  // Bilgi kutusu: iki sütun.
  const info: [string, string][] = [
    [t.customer!, d.customer],
    [t.building!, d.building],
    [t.address!, d.address || '—'],
    [t.elevator!, `${d.elevator.name} (${d.elevator.code})`],
    [t.identityNo!, d.elevator.identityNo || '—'],
    [t.elevatorType!, d.elevator.type],
    [t.technician!, d.technician],
    [t.time!, `${fmt(d.startedAt, d.locale)} – ${fmt(d.completedAt, d.locale)}`],
  ];
  const colW = W / 2;
  // Bilgi kutusu açık gri zeminde (Cenk 23.12: şık, kurumsal).
  const infoW = (W - 16) / 4;
  // Satır yüksekliği içeriğe göre: uzun adres "…" ile kesilmez, en çok üç satıra sarılır (marka-17).
  doc.font('bold').fontSize(8.5);
  const lineH = doc.currentLineHeight(true);
  const rowHeights: number[] = [];
  for (let r = 0; r * 4 < info.length; r++) {
    const tallest = Math.max(...info.slice(r * 4, r * 4 + 4).map(([, v]) => doc.heightOfString(v, { width: infoW - 8 })));
    rowHeights.push(9 + Math.min(Math.max(tallest, lineH), 3 * lineH) + 6);
  }
  const infoH = rowHeights.reduce((a2, h) => a2 + h, 0) + 8;
  doc.roundedRect(40, y - 2, W, infoH, 5).fill(PDF_FILL);
  info.forEach(([k, v], i) => {
    const r = Math.floor(i / 4);
    const cx = 48 + (i % 4) * infoW;
    const cy = y + 6 + rowHeights.slice(0, r).reduce((a2, h) => a2 + h, 0);
    doc.font('regular').fontSize(7).fillColor(muted).text(pdfUpper(k, d.locale), cx, cy, { width: infoW - 8 });
    doc.font('bold').fontSize(8.5).fillColor(ink).text(v, cx, cy + 9, { width: infoW - 8, height: 3 * lineH + 1, ellipsis: true });
  });
  y += infoH + 6;

  // Sonuç şeridi: tüm maddeler uygun (yeşil) ya da kaç madde uygun değil (kırmızı).
  const allItems = d.checklist.flatMap((g) => g.items);
  const badCount = allItems.filter((i) => d.answers[i.id] === 'FAULT').length;
  const okCount = allItems.filter((i) => d.answers[i.id] === 'OK').length;
  const [bandBg, bandInk] = badCount ? [PDF_DANGER_SOFT, PDF_DANGER] : [PDF_SUCCESS_SOFT, PDF_SUCCESS];
  doc.roundedRect(40, y, W, 24, 5).fill(bandBg);
  doc.font('bold').fontSize(9.5).fillColor(bandInk).text(badCount ? (t.view_faultCount ?? '{count}').replace('{count}', String(badCount)) : (t.view_allOk ?? t.ok!), 50, y + 7.5, { width: W / 2 });
  doc.font('regular').fontSize(8).fillColor(bandInk).text((t.view_okOf ?? '{ok}/{total}').replace('{ok}', String(okCount)).replace('{total}', String(allItems.length)), 40 + W / 2, y + 8.5, { width: W / 2 - 10, align: 'right' });
  y += 31;

  // Kontrol listesi: gruplar iki sütunda, her madde için sonuç.
  doc.font('bold').fontSize(10).fillColor(ink).text(t.checklist!, 40, y);
  y = doc.y + 4;
  const mark: Record<CheckResult, [string, string]> = { OK: ['✓', PDF_SUCCESS], FAULT: ['✗', PDF_DANGER], NA: ['–', muted] };
  const rowH = 9.6;
  const col = [40, 40 + colW + 6];
  let colIdx = 0;
  let colY = [y, y];
  const ensureSpace = (h: number) => {
    if (colY[colIdx]! + h <= doc.page.height - 60) return;
    if (colIdx === 0) {
      colIdx = 1;
      if (colY[1]! + h <= doc.page.height - 60) return;
    }
    doc.addPage();
    colIdx = 0;
    colY = [40, 40];
  };
  const totalH = d.checklist.reduce((a, g) => a + 19 + g.items.length * rowH, 0);
  let leftH = 0;
  for (const g of d.checklist) {
    const h = 19 + g.items.length * rowH;
    if (colIdx === 0 && leftH > 0 && leftH + h / 2 > totalH / 2) colIdx = 1;
    leftH += h;
    ensureSpace(Math.min(h, 120));
    const cx = col[colIdx]!;
    const w = colW - 6;
    doc.rect(cx, colY[colIdx]!, w, 13).fill(PDF_FILL);
    doc.font('bold').fontSize(8).fillColor(ink).text(pdfUpper(g.title, d.locale), cx + 4, colY[colIdx]! + 3, { width: w - 8 });
    colY[colIdx]! += 15;
    for (const it of g.items) {
      ensureSpace(rowH);
      const ix = col[colIdx]!;
      const r = d.answers[it.id] ?? 'NA';
      const [sym, color] = mark[r];
      doc.font('symbol').fontSize(7.8).fillColor(color).text(sym, ix + 4, colY[colIdx]!, { width: 10 });
      doc.font('regular').fontSize(7.3).fillColor(r === 'FAULT' ? PDF_DANGER : ink).text(it.title, ix + 16, colY[colIdx]! + 0.5, { width: w - 20, height: rowH, ellipsis: true });
      colY[colIdx]! += rowH;
    }
    colY[colIdx]! += 4;
  }
  y = Math.max(colY[0]!, colY[1]!) + 2;
  drawLegend(doc, [['✓', t.ok!], ['✗', t.fault!], ['–', t.na!]], 40, y, muted);
  y = doc.y + 6;

  // Kullanılan parçalar ve not yan yana (ikisi de varsa), ardından imza kutuları. Denetim 24.12.2026, marka-17:
  // imza kutuları tek başına ikinci sayfaya düşmesin diye blok birlikte ölçülür; sığmıyorsa parçalar/not ile BİRLİKTE
  // sonraki sayfaya geçer (imza kontrol listesinden kopuk, boş bir sayfada kalmaz).
  const partsText = d.parts.map((p) => `•  ${p.name} × ${p.quantity}${p.unit ? ` ${t[`unit_${p.unit}`] ?? p.unit}` : ''}`).join('\n');
  const blocks: [string, string][] = [];
  if (partsText) blocks.push([t.parts!, partsText]);
  if (d.note) blocks.push([t.note!, d.note]);
  const gapX = 16;
  const blockW = blocks.length === 2 ? (W - gapX) / 2 : W;
  doc.font('regular').fontSize(8.5);
  const blocksH = blocks.length ? Math.max(...blocks.map(([, body]) => doc.heightOfString(body, { width: blockW }))) + 16 + 8 : 0;
  const signH = 62;
  if (y + blocksH + 4 + signH > frame.pageHeight - 44) {
    doc.addPage();
    y = 40;
  }
  if (blocks.length) {
    let end = y;
    blocks.forEach(([title, body], i) => {
      const bx = 40 + i * (blockW + gapX);
      doc.font('bold').fontSize(10).fillColor(ink).text(title, bx, y, { width: blockW });
      doc.font('regular').fontSize(8.5).fillColor(ink).text(body, bx, y + 16, { width: blockW });
      end = Math.max(end, doc.y);
    });
    y = end + 8;
  }

  // İmza alanı
  const boxY = y + 4;
  doc.roundedRect(40, boxY, colW - 10, signH, 4).strokeColor(line).lineWidth(1).stroke();
  doc.roundedRect(40 + colW + 10, boxY, colW - 10, signH, 4).stroke();
  doc.font('regular').fontSize(7.5).fillColor(muted).text(pdfUpper(t.technicianSignature!, d.locale), 48, boxY + 6);
  doc.font('bold').fontSize(9).fillColor(ink).text(d.technician, 48, boxY + signH - 17);
  doc.font('regular').fontSize(7.5).fillColor(muted).text(pdfUpper(t.customerSignature!, d.locale), 48 + colW + 10, boxY + 6);
  if (d.signature) {
    try {
      doc.image(d.signature, 48 + colW + 10, boxY + 16, { fit: [colW - 30, signH - 36] });
    } catch {
      /* imza resmi okunamadı */
    }
    doc.font('bold').fontSize(9).fillColor(ink).text(d.signerName, 48 + colW + 10, boxY + signH - 17);
  } else {
    doc.font('bold').fontSize(9).fillColor(PDF_WARNING).text(t.unsigned!, 48 + colW + 10, boxY + 18, { width: colW - 30 });
    doc.font('regular').fontSize(8).fillColor(ink).text(d.signatureMissingReason, 48 + colW + 10, doc.y + 1, { width: colW - 30, height: signH - 36, ellipsis: true });
  }

  // Alt bilgi her sayfada (sayfa numarasıyla).
  drawFooter(doc, frame, footerLabel(d.company, d.number));
  doc.end();
  return done;
}
