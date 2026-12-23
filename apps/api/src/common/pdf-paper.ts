import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import PDFDocument from 'pdfkit';

const require = createRequire(import.meta.url);
const FONT_DIR = join(dirname(require.resolve('dejavu-fonts-ttf/package.json')), 'ttf');
export const FONT = join(FONT_DIR, 'DejaVuSans.ttf');
export const FONT_BOLD = join(FONT_DIR, 'DejaVuSans-Bold.ttf');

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

export const PDF_INK = '#231F20';
export const PDF_MUTED = '#6B7280';
export const PDF_LINE = '#E5E7EB';

export type PdfCompany = { name: string; phone: string; address: string; email: string; logo: Buffer | null; color: string };

/** Sayfanın kullanılabilir alanı. `bottom`: içeriğin inebileceği en alt çizgi (alt bilgiye yer kalır). */
export type PdfFrame = { paper: Paper; left: number; top: number; width: number; right: number; bottom: number; pageWidth: number; pageHeight: number };

export function pageFrame(paper: Paper): PdfFrame {
  const p = PAPER[paper];
  const footer = paper === 'A5' ? 14 : 20;
  return { paper, left: p.margin, top: p.margin, width: p.width - 2 * p.margin, right: p.width - p.margin, bottom: p.height - p.margin - footer, pageWidth: p.width, pageHeight: p.height };
}

/** Yeni PDF: kâğıt boyutu dikey, yazı tipleri kayıtlı. `done` belge bitince içeriği verir. */
export function createPdf(paper: Paper, info: { Title: string; Author: string }, opts: { bufferPages?: boolean } = {}) {
  const p = PAPER[paper];
  const doc = new PDFDocument({ size: p.size, layout: 'portrait', margin: p.margin, bufferPages: opts.bufferPages ?? false, info });
  doc.registerFont('regular', FONT);
  doc.registerFont('bold', FONT_BOLD);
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

export const brandColor = (color: string) => (/^#[0-9a-fA-F]{6}$/.test(color) ? color : '#3E6CBD');

export type HeaderLine = { text: string; bold?: boolean; muted?: boolean };

/**
 * Belge başlığı: solda logo + firma adı ve iletişim, sağda belge adı ve satırlar; altında marka renginde çizgi.
 * Sağ sütun yazının gerçek genişliğine göre (sayfanın %30–%50'si) ayrılır, firma adı kalan alana sarılır:
 * iki sütun A4'te de A5'te de üst üste binmez. Dönüş: çizginin altındaki ilk y.
 */
export function drawHeader(
  doc: PDFKit.PDFDocument,
  f: PdfFrame,
  company: PdfCompany,
  title: string,
  lines: HeaderLine[],
  opts: { titleSize?: number; extraLeft?: string[] } = {},
): { y: number; brand: string } {
  const small = f.paper === 'A5';
  const brand = brandColor(company.color);
  const titleSize = (opts.titleSize ?? 16) - (small ? 3 : 0);
  const lineSize = small ? 8 : 9;
  const gap = small ? 10 : 14;
  const top = f.top;

  doc.font('bold').fontSize(titleSize);
  let need = doc.widthOfString(title);
  for (const l of lines) need = Math.max(need, doc.font(l.bold ? 'bold' : 'regular').fontSize(lineSize).widthOfString(l.text));
  const rightW = Math.min(f.width * 0.5, Math.max(f.width * 0.3, need + 2));
  const rightX = f.right - rightW;

  let x = f.left;
  let logoBottom = top;
  if (company.logo) {
    const box: [number, number] = small ? [80, 32] : [120, 44];
    try {
      doc.image(company.logo, f.left, top, { fit: box });
      x = f.left + box[0] + (small ? 8 : 12);
      logoBottom = top + box[1];
    } catch {
      /* desteklenmeyen logo biçimi: yalnızca firma adı yazılır */
    }
  }
  const leftW = Math.max(60, rightX - gap - x);
  doc.font('bold').fontSize(small ? 10.5 : 13).fillColor(PDF_INK).text(company.name, x, top, { width: leftW });
  const contact = [company.phone, company.email, company.address].filter(Boolean).join('  ·  ');
  if (contact) doc.font('regular').fontSize(small ? 7 : 8).fillColor(PDF_MUTED).text(contact, x, doc.y + 2, { width: leftW });
  for (const e of opts.extraLeft ?? []) doc.font('regular').fontSize(small ? 7 : 8).fillColor(PDF_MUTED).text(e, x, doc.y + 1, { width: leftW });
  const leftBottom = doc.y;

  doc.font('bold').fontSize(titleSize).fillColor(brand).text(title, rightX, top, { width: rightW, align: 'right' });
  let first = true;
  for (const l of lines) {
    doc
      .font(l.bold ? 'bold' : 'regular')
      .fontSize(lineSize)
      .fillColor(l.muted ? PDF_MUTED : PDF_INK)
      .text(l.text, rightX, doc.y + (first ? 2 : 1), { width: rightW, align: 'right' });
    first = false;
  }
  const y = Math.max(doc.y, leftBottom, logoBottom, top + (small ? 40 : 52)) + (small ? 8 : 12);
  doc.moveTo(f.left, y).lineTo(f.right, y).strokeColor(brand).lineWidth(small ? 1.2 : 1.5).stroke();
  return { y: y + (small ? 10 : 12), brand };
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

/** Üretilen PDF'teki her sayfanın boyutu (MediaBox). Testlerde kullanılır. */
export function pdfPageSizes(buf: Buffer): { width: number; height: number }[] {
  const out: { width: number; height: number }[] = [];
  const re = /\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/g;
  const text = buf.toString('latin1');
  for (let m = re.exec(text); m; m = re.exec(text)) out.push({ width: Number(m[3]) - Number(m[1]), height: Number(m[4]) - Number(m[2]) });
  return out;
}
