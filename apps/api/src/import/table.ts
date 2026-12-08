import { readSheet } from 'read-excel-file/node';
import { searchKey } from '@artlift/shared';
import { Errors } from '../common/errors.js';

export type Cell = string | number | boolean | Date | null;
export interface Table {
  /** Sadeleştirilmiş başlıklar ("Cari Kod" → "cari kod"). */
  headers: string[];
  /** Her satır: sadeleştirilmiş başlık → hücre. `__row` dosyadaki satır numarasıdır (başlık 1. satır). */
  rows: (Record<string, Cell> & { __row: number })[];
}

export const MAX_ROWS = 20_000;

/** CSV (; , veya sekme ile ayrılmış, tırnaklı çok satırlı alanlar dahil) veya XLSX dosyasını tabloya çevirir. */
export async function readTable(file: { buffer: Buffer; originalname: string }): Promise<Table> {
  const name = file.originalname.toLowerCase();
  let grid: Cell[][];
  if (name.endsWith('.xlsx')) {
    try {
      grid = (await readSheet(file.buffer)) as Cell[][];
    } catch {
      throw Errors.badRequest('IMPORT_FILE_UNREADABLE');
    }
  } else if (name.endsWith('.csv') || name.endsWith('.txt')) {
    grid = parseCsv(decode(file.buffer));
  } else {
    throw Errors.badRequest('IMPORT_FILE_TYPE');
  }
  const [head, ...body] = grid.filter((r) => r.some((c) => c !== null && String(c).trim() !== ''));
  if (!head) throw Errors.badRequest('IMPORT_FILE_EMPTY');
  if (body.length > MAX_ROWS) throw Errors.badRequest('IMPORT_TOO_MANY_ROWS', { max: MAX_ROWS });
  const headers = head.map((h) => searchKey(String(h ?? '')));
  const rows = body.map((r, i) => {
    const o: Record<string, Cell> & { __row: number } = { __row: i + 2 };
    headers.forEach((h, j) => {
      if (h) o[h] = r[j] ?? null;
    });
    return o;
  });
  return { headers, rows };
}

/** UTF-8 (BOM'lu/BOM'suz); geçersizse Windows-1254 (Türkçe Excel'in eski CSV çıktısı). */
function decode(buf: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('windows-1254').decode(buf);
  }
}

export function parseCsv(text: string): Cell[][] {
  const firstLine = text.slice(0, text.indexOf('\n') === -1 ? undefined : text.indexOf('\n'));
  const delim = [';', '\t', ','].map((d) => [d, firstLine.split(d).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const rows: Cell[][] = [];
  let row: Cell[] = [];
  let field = '';
  let quoted = false;
  let wasQuoted = false;
  const push = () => {
    row.push(field === '' && !wasQuoted ? null : field);
    field = '';
    wasQuoted = false;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === '') {
      quoted = true;
      wasQuoted = true;
    } else if (ch === delim) push();
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      push();
      rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== '' || row.length) {
    push();
    rows.push(row);
  }
  return rows;
}
