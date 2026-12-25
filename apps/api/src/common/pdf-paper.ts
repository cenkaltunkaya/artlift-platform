import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DESIGN_TOKENS } from '@artlift/shared';
import PDFDocument from 'pdfkit';

const require = createRequire(import.meta.url);
const FONT_DIR = join(dirname(require.resolve('dejavu-fonts-ttf/package.json')), 'ttf');
/**
 * Belgelerin yazı tipi ekranla aynıdır: IBM Plex Sans (denetim 24.12.2026, marka-15; dosyalar `apps/api/assets/fonts`,
 * SIL OFL lisanslı). Dosya bulunamazsa (eksik kurulum) eski DejaVu Sans'a düşülür: belge yine üretilir.
 * ✓ ✗ ○ gibi işaretler Plex'te yok; onlar için `symbol` (DejaVu) kayıtlıdır.
 */
const PLEX_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', 'fonts');
const DEJAVU = join(FONT_DIR, 'DejaVuSans.ttf');
const DEJAVU_BOLD = join(FONT_DIR, 'DejaVuSans-Bold.ttf');
/** Yazı tipi dosyaları: `dir` içinde Plex varsa o, yoksa (canlıda dosya imaja girmemişse) DejaVu. */
export function pdfFontPaths(dir: string = PLEX_DIR): { regular: string; bold: string } {
  const pick = (file: string, fallback: string) => (existsSync(join(dir, file)) ? join(dir, file) : fallback);
  return { regular: pick('IBMPlexSans-Regular.woff', DEJAVU), bold: pick('IBMPlexSans-SemiBold.woff', DEJAVU_BOLD) };
}
export const FONT = pdfFontPaths().regular;
export const FONT_BOLD = pdfFontPaths().bold;
export const FONT_SYMBOL = DEJAVU_BOLD;

/**
 * Evrak boyutu (Cenk 22.12.2026; docs/02 §"Evrak boyutu"): her belge dikey. Büyük belgeler A4, küçük fiş ve
 * fişler A5 (makbuz 23.12.2026'dan beri A4). Ölçüler PDF noktası (1/72 inç); pdfkit'in A4/A5 ölçüleriyle aynı.
 * Yerleşim sabit piksel yerine sayfa genişliğinden hesaplanır (pageFrame, splitWidths, drawHeader):
 * aynı çizim kodu A5'te taşmaz.
 */
export const PAPER = {
  A4: { size: 'A4', width: 595.28, height: 841.89, margin: 40 },
  A5: { size: 'A5', width: 419.53, height: 595.28, margin: 28 },
} as const;
export type Paper = keyof typeof PAPER;

/** Kâğıt renkleri ekranın açık temasıyla aynı kaynaktan (packages/shared design-tokens). */
export const PDF_INK = DESIGN_TOKENS.light.ink;
export const PDF_MUTED = DESIGN_TOKENS.light.muted;
export const PDF_LINE = DESIGN_TOKENS.light.line;
/** marka-22: belgelerdeki bütün sabit renkler buradan gelir; *.pdf.ts içinde elle renk yazılmaz (test korur). */
export const PDF_WHITE = DESIGN_TOKENS.light.surface;
export const PDF_FILL = DESIGN_TOKENS.light.canvas;
export const PDF_DANGER = DESIGN_TOKENS.light.danger;
export const PDF_DANGER_SOFT = DESIGN_TOKENS.light.dangerSoft;
export const PDF_WARNING = DESIGN_TOKENS.light.warning;
export const PDF_SUCCESS = DESIGN_TOKENS.light.success;
export const PDF_SUCCESS_SOFT = DESIGN_TOKENS.light.successSoft;

/** Antette basılan firma bilgileri. Vergi ve web alanları boşsa o satır hiç basılmaz. */
export type PdfCompany = { name: string; phone: string; address: string; email: string; logo: Buffer | null; color: string; taxOffice?: string; taxNumber?: string; website?: string };

/** Sayfanın kullanılabilir alanı. `bottom`: içeriğin inebileceği en alt çizgi (alt bilgiye yer kalır). */
export type PdfFrame = { paper: Paper; left: number; top: number; width: number; right: number; bottom: number; pageWidth: number; pageHeight: number };

export function pageFrame(paper: Paper): PdfFrame {
  const p = PAPER[paper];
  const footer = paper === 'A5' ? 14 : 20;
  return { paper, left: p.margin, top: p.margin, width: p.width - 2 * p.margin, right: p.width - p.margin, bottom: p.height - p.margin - footer, pageWidth: p.width, pageHeight: p.height };
}

/** Yeni PDF: kâğıt boyutu dikey, yazı tipleri kayıtlı. `done` belge bitince içeriği verir. */
export function createPdf(paper: Paper, info: { Title: string; Author: string }, opts: { bufferPages?: boolean; fontDir?: string } = {}) {
  const p = PAPER[paper];
  const doc = new PDFDocument({ size: p.size, layout: 'portrait', margin: p.margin, bufferPages: opts.bufferPages ?? false, info });
  const fonts = opts.fontDir ? pdfFontPaths(opts.fontDir) : { regular: FONT, bold: FONT_BOLD };
  doc.registerFont('regular', fonts.regular);
  doc.registerFont('bold', fonts.bold);
  doc.registerFont('symbol', FONT_SYMBOL);
  // Dosya var ama okunamıyorsa (bozuk/yarım kopya) belge üretimi çökmesin: yazı tipi ilk kullanımda açılır, burada
  // denenir ve açılamazsa ikisi birden DejaVu'ya çevrilir (kalın ve normal aynı aileden kalsın).
  try {
    doc.font('bold').font('regular');
  } catch {
    doc.registerFont('regular', DEJAVU);
    doc.registerFont('bold', DEJAVU_BOLD);
    doc.font('regular');
  }
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  return { doc, done, frame: pageFrame(paper) };
}

/** Sütun genişlikleri: ağırlıklar toplam genişliğe oranlanır; `fixed` verilen sütunlar sabit kalır. */
export function splitWidths(total: number, cols: ({ fixed: number } | { weight: number })[]): number[] {
  const fixed = cols.reduce((a, c) => a + ('fixed' in c ? c.fixed : 0), 0);
  const weights = cols.reduce((a, c) => a + ('weight' in c ? c.weight : 0), 0);
  const rest = Math.max(0, total - fixed);
  return cols.map((c) => ('fixed' in c ? c.fixed : weights ? (c.weight / weights) * rest : 0));
}

export const brandColor = (color: string) => (/^#[0-9a-fA-F]{6}$/.test(color) ? color : DESIGN_TOKENS.light.brand);

export type HeaderLine = { text: string; bold?: boolean; muted?: boolean };

type HeaderLabels = { taxOffice: string; taxNumber: string };
const headerLabelCache = new Map<string, HeaderLabels>();
/** Antetteki sabit etiketler çeviri dosyasından gelir (pdf.header.*). Türkçe dışındaki her dil İngilizce basılır. */
function headerLabels(locale: string | undefined): HeaderLabels {
  const loc = locale === 'en' ? 'en' : locale && locale !== 'tr' ? 'en' : 'tr';
  let m = headerLabelCache.get(loc);
  if (!m) {
    const all = JSON.parse(readFileSync(require.resolve(`@artlift/i18n/messages/${loc}.json`), 'utf8')) as { pdf: { header: HeaderLabels } };
    m = all.pdf.header;
    headerLabelCache.set(loc, m);
  }
  return m;
}

/** Antetin sağındaki firma satırları: adres tek satır; telefon · e-posta · web tek satır; vergi bilgisi tek satır. */
export function companyLines(company: PdfCompany, locale?: string): string[] {
  const t = headerLabels(locale);
  const sep = '  ·  ';
  const tax = [company.taxOffice ? `${t.taxOffice}: ${company.taxOffice}` : '', company.taxNumber ? `${t.taxNumber}: ${company.taxNumber}` : ''].filter(Boolean).join(sep);
  return [company.address.replace(/\s*\n+\s*/g, ' '), [company.phone, company.email, company.website ?? ''].filter(Boolean).join(sep), tax].filter(Boolean);
}

/** Her sayfanın en üstündeki ince marka şeridi (bütün evraklarda aynı). */
function drawStrip(doc: PDFKit.PDFDocument, f: PdfFrame, brand: string) {
  doc.save().rect(0, 0, f.pageWidth, f.paper === 'A5' ? 3 : 4).fill(brand).restore();
}

/**
 * Ortak antet (denetim 24.12.2026, marka-16; Cenk: "solda görünür, okunur büyüklükte logo; sağda firma bilgileri,
 * alt alta çok satır değil"). Bütün evraklar bunu kullanır:
 *   üstte ince marka şeridi (her sayfada) · solda büyük logo · sağda firma adı (kalın) ve en çok üç kısa satır
 *   (adres · telefon/e-posta/web · vergi dairesi/no) · ince marka çizgisi · altında belge adı (solda) ve
 *   belge no / tarih gibi bilgiler (sağda, etiket üstte değer altta).
 * Logo yüklü değilse firma adı solda büyük puntoyla, yanında marka renginde ince bir çubukla yazılır.
 * Ölçüler sayfa genişliğinden hesaplanır: A4'te de A5'te de taşmaz. Dönüş: içeriğin başlayacağı ilk y.
 */
export function drawHeader(
  doc: PDFKit.PDFDocument,
  f: PdfFrame,
  company: PdfCompany,
  title: string,
  lines: HeaderLine[],
  opts: { locale?: string } = {},
): { y: number; brand: string } {
  const small = f.paper === 'A5';
  const upperLocale = opts.locale && opts.locale !== 'tr' ? 'en-GB' : 'tr-TR';
  // Belge adı her evrakta aynı yazımla: büyük harf (Türkçede i → İ).
  title = title.toLocaleUpperCase(upperLocale);
  const brand = brandColor(company.color);
  const top = f.top - (small ? 4 : 6);
  const gap = small ? 14 : 22;
  const infoSize = small ? 6.8 : 8;
  const nameSize = small ? 9.5 : 11.5;

  drawStrip(doc, f, brand);
  doc.on('pageAdded', () => drawStrip(doc, f, brand));

  // Sol: logo (yoksa firma adı).
  const box: [number, number] = small ? [118, 40] : [172, 58];
  let logo: { width: number; height: number } | null = null;
  if (company.logo) {
    try {
      const img = (doc as unknown as { openImage(src: Buffer): { width: number; height: number } }).openImage(company.logo);
      const scale = Math.min(box[0] / img.width, box[1] / img.height);
      logo = { width: img.width * scale, height: img.height * scale };
    } catch {
      /* desteklenmeyen logo biçimi: firma adı yazılır */
    }
  }
  const info = companyLines(company, opts.locale);
  const leftW = logo ? logo.width : Math.min(f.width * 0.54, f.width - gap - (small ? 120 : 170));
  // Logosuz antet: ad en çok iki satır kalsın diye uzun adlarda punto kademeli küçülür.
  let wordSize = small ? 13 : 16.5;
  if (!logo) {
    for (const size of small ? [13, 11.5, 10, 9] : [16.5, 14.5, 13, 11.5]) {
      wordSize = size;
      doc.font('bold').fontSize(size);
      if (doc.heightOfString(company.name, { width: leftW - 10, lineGap: 1 }) <= 2 * doc.currentLineHeight(true) + 2) break;
    }
  }
  const rightW = f.width - leftW - gap;
  const rightX = f.right - rightW;

  const leftH = logo ? logo.height : doc.font('bold').fontSize(wordSize).heightOfString(company.name, { width: leftW - 10, lineGap: 1 });
  let rightH = 0;
  if (logo) rightH += doc.font('bold').fontSize(nameSize).heightOfString(company.name, { width: rightW, align: 'right' }) + 2;
  for (const l of info) rightH += doc.font('regular').fontSize(infoSize).heightOfString(l, { width: rightW, align: 'right' }) + 1.5;
  const blockH = Math.max(leftH, rightH, small ? 30 : 40);

  if (logo && company.logo) doc.image(company.logo, f.left, top + (blockH - logo.height) / 2, { width: logo.width, height: logo.height });
  else {
    const ty = top + (blockH - leftH) / 2;
    doc.save().rect(f.left, ty + 1, 3, leftH - 2).fill(brand).restore();
    doc.font('bold').fontSize(wordSize).fillColor(PDF_INK).text(company.name, f.left + 10, ty, { width: leftW - 10, lineGap: 1 });
  }

  // Sağ: firma adı + kısa bilgi satırları, sağa yaslı ve blokta dikey ortalı.
  let ry = top + (blockH - rightH) / 2;
  if (logo) {
    doc.font('bold').fontSize(nameSize).fillColor(PDF_INK).text(company.name, rightX, ry, { width: rightW, align: 'right' });
    ry = doc.y + 2;
  }
  for (const l of info) {
    doc.font('regular').fontSize(infoSize).fillColor(PDF_MUTED).text(l, rightX, ry, { width: rightW, align: 'right' });
    ry = doc.y + 1.5;
  }

  let y = top + blockH + (small ? 8 : 10);
  doc.moveTo(f.left, y).lineTo(f.right, y).strokeColor(brand).lineWidth(small ? 0.8 : 1).stroke();
  y += small ? 9 : 12;

  // Belge adı solda; belge no / tarih gibi bilgiler sağda sütun sütun (etiket üstte, değer altta).
  const titleSize = small ? 12 : 15;
  const labelSize = small ? 5.8 : 6.5;
  const valueSize = small ? 8 : 9;
  const pairGap = small ? 12 : 18;
  const pairs = lines.map((l) => {
    const i = l.text.indexOf(': ');
    const label = i > 0 ? l.text.slice(0, i).toLocaleUpperCase(upperLocale) : '';
    const value = i > 0 ? l.text.slice(i + 2) : l.text;
    const font = l.muted ? 'regular' : 'bold';
    const w = Math.max(doc.font('regular').fontSize(labelSize).widthOfString(label), doc.font(font).fontSize(valueSize).widthOfString(value)) + 1;
    return { label, value, font, w, muted: !!l.muted };
  });
  const pairsW = pairs.reduce((a, p) => a + p.w, 0) + Math.max(0, pairs.length - 1) * pairGap;
  const pairH = labelSize + valueSize + 5;
  doc.font('bold').fontSize(titleSize);
  const oneLineTitleW = doc.widthOfString(title);
  const sideBySide = pairs.length === 0 || oneLineTitleW + 16 + pairsW <= f.width;
  const titleW = sideBySide ? f.width - (pairs.length ? pairsW + 16 : 0) : f.width;
  const titleH = doc.heightOfString(title, { width: titleW });
  const rowH = sideBySide ? Math.max(titleH, pairH) : titleH;
  doc.fillColor(PDF_INK).text(title, f.left, y + (rowH - titleH) / 2, { width: titleW });
  const drawPairs = (startX: number, py: number, maxX: number) => {
    let px = startX;
    let rowY = py;
    for (const p of pairs) {
      if (px + p.w > maxX + 0.5 && px > startX) {
        px = startX;
        rowY += pairH + 4;
      }
      if (p.label) doc.font('regular').fontSize(labelSize).fillColor(PDF_MUTED).text(p.label, px, rowY, { lineBreak: false });
      doc.font(p.font).fontSize(valueSize).fillColor(p.muted ? PDF_MUTED : PDF_INK).text(p.value, px, rowY + labelSize + 3, { lineBreak: false });
      px += p.w + pairGap;
    }
    return rowY + pairH;
  };
  if (sideBySide) {
    if (pairs.length) drawPairs(f.right - pairsW, y + (rowH - pairH) / 2, f.right);
    y += rowH;
  } else {
    y = drawPairs(f.left, y + titleH + 5, f.right);
  }
  return { y: y + (small ? 11 : 14), brand };
}

/**
 * Alt bilgi: her sayfanın en altına tek satır. Alt kenar boşluğu geçici kaldırılır; yoksa pdfkit metni
 * sığdıramayıp boş bir sayfa açar. Belge `bufferPages: true` ile açıldıysa tüm sayfalara, değilse yalnız
 * o anki sayfaya yazar. `label` sayfa numarası verilerek çağrılır.
 */
export function drawFooter(doc: PDFKit.PDFDocument, f: PdfFrame, label: (page: number, total: number) => string) {
  const write = (page: number, total: number) => {
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc
      .font('regular')
      .fontSize(f.paper === 'A5' ? 6.5 : 7)
      .fillColor(PDF_MUTED)
      .text(label(page, total), f.left, f.pageHeight - (f.paper === 'A5' ? 20 : 28), { width: f.width, align: 'center', lineBreak: false });
    doc.page.margins.bottom = bottom;
  };
  const range = doc.bufferedPageRange();
  if (range.count <= 1) return write(1, 1);
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    write(i - range.start + 1, range.count);
  }
}

/**
 * Ortak alt bilgi metni (marka-15): firma adı · telefon · belge no · sayfa. Bütün evraklar aynı satırı basar;
 * `extra` belgeye özgü kısa not içindir (ör. rapor açıklaması).
 */
export const footerLabel =
  (company: PdfCompany, number?: string | null, extra?: string | null) =>
  (page: number, total: number): string =>
    [extra, company.name, company.phone, number, `${page}/${total}`].filter(Boolean).join('  ·  ');

/** "✓ Uygun   ✗ Uygun değil   – Yok" gibi açıklama satırı: işaretler `symbol`, yazılar gövde yazı tipiyle. */
export function drawLegend(doc: PDFKit.PDFDocument, items: [string, string][], x: number, y: number, color: string, size = 7) {
  let cx = x;
  for (const [sym, text] of items) {
    doc.font('symbol').fontSize(size).fillColor(color).text(sym, cx, y, { lineBreak: false });
    cx += doc.widthOfString(sym) + 3;
    doc.font('regular').fontSize(size).fillColor(color).text(text, cx, y, { lineBreak: false });
    cx += doc.widthOfString(text) + 10;
  }
  doc.x = x;
  doc.y = y + size * 1.35;
}

/** Üretilen PDF'teki her sayfanın boyutu (MediaBox). Testlerde kullanılır. */
export function pdfPageSizes(buf: Buffer): { width: number; height: number }[] {
  const out: { width: number; height: number }[] = [];
  const re = /\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/g;
  const text = buf.toString('latin1');
  for (let m = re.exec(text); m; m = re.exec(text)) out.push({ width: Number(m[3]) - Number(m[1]), height: Number(m[4]) - Number(m[2]) });
  return out;
}
