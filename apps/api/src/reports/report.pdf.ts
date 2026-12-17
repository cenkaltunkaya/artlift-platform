import { header, start, type Company } from '../account/account.pdf.js';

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
  company: Company;
  title: string;
  /** Başlığın sağ altındaki satırlar (dönem, basım zamanı). */
  lines: string[];
  blocks: PdfBlock[];
  footer?: string;
}

const INK = '#231F20';
const MUTED = '#6B7280';
const LINE = '#E5E7EB';

export function renderReportPdf(d: ReportPdfData): Promise<Buffer> {
  const { doc, done } = start(d.title, d.company);
  let { y, W, brand } = header(doc, d.company, d.title, d.lines);
  const bottom = () => doc.page.height - 60;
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

  if (d.footer) {
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc
        .font('regular')
        .fontSize(7)
        .fillColor(MUTED)
        .text(d.footer, 40, doc.page.height - 40, { width: W, align: 'center', lineBreak: false });
    }
  }
  doc.end();
  return done;
}
