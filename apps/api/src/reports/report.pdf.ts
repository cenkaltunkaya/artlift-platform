import { createPdf, drawFooter, drawHeader, PDF_INK, PDF_LINE, PDF_MUTED, type PdfCompany } from '../common/pdf-paper.js';

/**
 * Rapor PDF'leri (B.7): yönetim paneli özeti, puantaj, müşteri aylık bakım özeti. Hepsi aynı sade düzen: firma başlığı,
 * bölüm başlıkları ve tablolar. Metinler çağıran tarafta çeviriden gelir; burada yalnız yerleşim var.
 */
export type PdfColumn = { label: string; width: number; align?: 'left' | 'right' };
export type PdfBlock =
  | { heading: string }
  | { table: { columns: PdfColumn[]; rows: string[][] } }
  | { pairs: [string, string][] }
  | { note: string };

export interface ReportPdfData {
  company: PdfCompany;
  /** Antet etiketlerinin dili (verilmezse Türkçe). */
  locale?: string;
  title: string;
  /** Başlığın sağ altındaki satırlar (dönem, basım zamanı). */
  lines: string[];
  blocks: PdfBlock[];
  footer?: string;
}

const INK = PDF_INK;
const MUTED = PDF_MUTED;
const LINE = PDF_LINE;

export function renderReportPdf(d: ReportPdfData): Promise<Buffer> {
  const { doc, done, frame } = createPdf('A4', { Title: d.title, Author: d.company.name }, { bufferPages: true });
  const W = frame.width;
  const head = drawHeader(doc, frame, d.company, d.title, d.lines.map((text) => ({ text })), { locale: d.locale });
  const brand = head.brand;
  let y = head.y;
  const bottom = () => frame.bottom;
  const ensure = (h: number) => {
    if (y + h > bottom()) {
      doc.addPage();
      y = 40;
    }
  };

  for (const b of d.blocks) {
    if ('heading' in b) {
      ensure(30);
      y += 6;
      doc.font('bold').fontSize(11).fillColor(brand).text(b.heading, 40, y, { width: W });
      y = doc.y + 4;
    } else if ('note' in b) {
      doc.font('regular').fontSize(8);
      const h = doc.heightOfString(b.note, { width: W });
      ensure(h + 4);
      doc.fillColor(MUTED).text(b.note, 40, y, { width: W });
      y = doc.y + 4;
    } else if ('pairs' in b) {
      for (const [k, v] of b.pairs) {
        doc.font('regular').fontSize(9);
        const h =
          Math.max(doc.heightOfString(k, { width: W * 0.5 - 6 }), doc.heightOfString(v, { width: W * 0.5 })) +
          4;
        ensure(h);
        doc.fillColor(MUTED).text(k, 40, y + 2, { width: W * 0.5 - 6 });
        doc
          .font('bold')
          .fillColor(INK)
          .text(v, 40 + W * 0.5, y + 2, { width: W * 0.5, align: 'right' });
        y += h;
        doc
          .moveTo(40, y)
          .lineTo(40 + W, y)
          .strokeColor(LINE)
          .lineWidth(0.5)
          .stroke();
      }
      y += 4;
    } else {
      const { columns, rows } = b.table;
      const total = columns.reduce((a, c) => a + c.width, 0);
      const widths = columns.map((c) => (c.width / total) * W);
      const drawRow = (cells: string[], bold: boolean) => {
        doc.font(bold ? 'bold' : 'regular').fontSize(8);
        const h =
          Math.max(...cells.map((c, i) => doc.heightOfString(c || ' ', { width: widths[i]! - 4 }))) + 5;
        ensure(h);
        let x = 40;
        cells.forEach((c, i) => {
          doc
            .fillColor(bold ? MUTED : INK)
            .text(c, x + 2, y + 2, { width: widths[i]! - 4, align: columns[i]!.align ?? 'left' });
          x += widths[i]!;
        });
        y += h;
        doc
          .moveTo(40, y)
          .lineTo(40 + W, y)
          .strokeColor(LINE)
          .lineWidth(0.5)
          .stroke();
      };
      drawRow(
        columns.map((c) => c.label),
        true,
      );
      for (const r of rows) drawRow(r, false);
      y += 6;
    }
  }

  // Alt bilgi her sayfada; eskiden alt kenar boşluğuna taştığı için boş bir sayfa daha açılıyordu.
  const footer = d.footer;
  drawFooter(doc, frame, (i, n) => [footer, n > 1 ? `${i}/${n}` : ''].filter(Boolean).join('  ·  '));
  doc.end();
  return done;
}
