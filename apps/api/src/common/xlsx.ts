import { strToU8, zipSync } from 'fflate';

const esc = (s: string) =>
  s
    // XML 1.0'da geçersiz denetim karakterleri (müşteri notundan gelebilir) dosyayı bozmasın.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
const col = (i: number): string =>
  i < 26 ? String.fromCharCode(65 + i) : col(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26));

/**
 * Hücre:
 * - metin (`string`), boş (`null`)
 * - sayı `{ n: "1234.5" }` — ondalık metin olarak yazılır, kayan nokta kullanılmaz
 * - para `{ m: "1234.50" }` — sayı hücresi + "#,##0.00" biçimi (Excel'de toplanabilir)
 * - gün `{ d: "2026-12-17" }` — tarih hücresi (gg.aa.yyyy)
 * - an `{ dt: Date }` — Türkiye saatiyle tarih + saat hücresi
 */
export type XlsxCell = string | null | { n: string } | { m: string } | { d: string } | { dt: Date };
export interface XlsxSheet {
  name: string;
  rows: XlsxCell[][];
  widths?: number[];
  /** İlk satır başlık mı (kalın, sabit). Varsayılan: evet. */
  header?: boolean;
  /** Başlık satırında Excel süzgeç okları açık gelsin (rapor dışa aktarımı). */
  filter?: boolean;
}

/** Stil sırası styles.xml'deki cellXfs ile aynı. */
const S = { normal: 0, bold: 1, date: 2, dateTime: 3, money: 4, textSafe: 5 } as const;
const NUMBER = /^-?\d+(\.\d+)?$/;
/** Excel'de formül gibi yorumlanabilecek metin (formül enjeksiyonu): =, +, -, @, sekme, satır başı ile başlayan. */
export const looksLikeFormula = (v: string) => /^[=+\-@\t\r]/.test(v);

const DAY_MS = 86_400_000;
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);
/** "2026-12-17" → Excel gün seri numarası (tam sayı; kayan nokta yok). */
export function excelDay(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number) as [number, number, number];
  return Math.round((Date.UTC(y, m - 1, d) - EXCEL_EPOCH) / DAY_MS);
}
/** An → Türkiye saatiyle Excel seri numarası (gün + saniye kesri; zaman gösterimi içindir, para değil). */
export function excelDateTime(at: Date): string {
  const local = at.getTime() + 3 * 3_600_000; // Türkiye 2016'dan beri sabit UTC+3
  const days = Math.floor((local - EXCEL_EPOCH) / DAY_MS);
  const seconds = Math.round((local - EXCEL_EPOCH - days * DAY_MS) / 1000);
  return seconds ? `${days}.${String(Math.round((seconds / 86_400) * 1e6)).padStart(6, '0')}` : String(days);
}

function cellXml(v: XlsxCell, ref: string, header: boolean): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') {
    const style = header ? S.bold : looksLikeFormula(v) ? S.textSafe : S.normal;
    return `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ''}><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
  }
  if ('n' in v) return NUMBER.test(v.n) ? `<c r="${ref}"><v>${v.n}</v></c>` : cellXml(v.n, ref, false);
  if ('m' in v)
    return NUMBER.test(v.m) ? `<c r="${ref}" s="${S.money}"><v>${v.m}</v></c>` : cellXml(v.m, ref, false);
  if ('d' in v)
    return /^\d{4}-\d{2}-\d{2}/.test(v.d)
      ? `<c r="${ref}" s="${S.date}"><v>${excelDay(v.d)}</v></c>`
      : cellXml(v.d, ref, false);
  return `<c r="${ref}" s="${S.dateTime}"><v>${excelDateTime(v.dt)}</v></c>`;
}

const STYLES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<numFmts count="2"><numFmt numFmtId="164" formatCode="dd\\.mm\\.yyyy"/><numFmt numFmtId="165" formatCode="dd\\.mm\\.yyyy\\ hh:mm"/></numFmts>' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="6">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  // quotePrefix: hücre metin kalır, Excel'de düzenlense bile formül olarak çalışmaz (görünür kesme işareti yok).
  '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" quotePrefix="1"/>' +
  '</cellXfs></styleSheet>';

/**
 * Çok sayfalı basit Excel (.xlsx): ilk satır kalın başlık, sayılar ve para sayı hücresi, tarihler tarih hücresi.
 * Metin hücreleri satır içi metindir (formül çalışmaz); formüle benzeyen metinler ayrıca "metin" olarak işaretlenir.
 * Şablonlar, BAYT aktarım dosyası ve Aşama 13 rapor dışa aktarımı bu yazıcıyı kullanır.
 */
function filterRange(sh: XlsxSheet): string | null {
  const width = sh.rows[0]?.length ?? 0;
  if (!sh.filter || sh.header === false || !width) return null;
  return `A1:${col(width - 1)}${Math.max(sh.rows.length, 1)}`;
}
const sheetTitle = (name: string) => name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31);

export function buildWorkbook(sheets: XlsxSheet[]): Buffer {
  // Süzgeç aralığı Excel'in beklediği gizli adla da yazılır (bazı sürümler okları ancak böyle gösterir).
  const names = sheets
    .map((sh, i) => {
      const range = filterRange(sh);
      if (!range) return '';
      const abs = range.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2');
      return `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${esc(sheetTitle(sh.name).replace(/'/g, "''"))}'!${abs}</definedName>`;
    })
    .join('');
  const defined = names ? `<definedNames>${names}</definedNames>` : '';
  const sheetXml = (sh: XlsxSheet) => {
    const header = sh.header !== false;
    const rows = sh.rows
      .map(
        (r, ri) =>
          `<row r="${ri + 1}">${r.map((v, ci) => cellXml(v, `${col(ci)}${ri + 1}`, header && ri === 0)).join('')}</row>`,
      )
      .join('');
    const cols = sh.widths?.length
      ? `<cols>${sh.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
      : '';
    const pane = header ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : '';
    const range = filterRange(sh);
    const filter = range ? `<autoFilter ref="${range}"/>` : '';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews>${cols}<sheetData>${rows}</sheetData>${filter}</worksheet>`;
  };
  const files: Record<string, string> = {
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    '_rels/.rels':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((sh, i) => `<sheet name="${esc(sheetTitle(sh.name))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${defined}</workbook>`,
    'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': STYLES,
  };
  sheets.forEach((sh, i) => (files[`xl/worksheets/sheet${i + 1}.xml`] = sheetXml(sh)));
  const zipped = zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
  return Buffer.from(zipped);
}

/**
 * Tek sayfalık basit Excel (.xlsx) dosyası: metin hücreler, ilk satır kalın başlık.
 * Yalnızca indirilebilir şablonlar için; hesaplama/biçim yok.
 */
export function buildXlsx(sheetName: string, rows: string[][], widths: number[] = []): Buffer {
  return buildWorkbook([{ name: sheetName, rows, widths }]);
}

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
