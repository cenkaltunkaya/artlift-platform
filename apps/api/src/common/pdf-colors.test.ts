import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Denetim 24.12.2026, marka-22: belgelerin ve e-postaların renkleri DESIGN_TOKENS'tan okunur (pdf-paper.ts PDF_*
 * sabitleri). Üretici dosyalara elle renk yazılırsa bu test kırılır.
 */
const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const files = [
  ...(readdirSync(src, { recursive: true }) as string[]).filter((f) => f.endsWith('.pdf.ts')),
  'common/pdf-paper.ts',
  'messaging/email-html.ts',
];

describe('marka-22: belgelerde elle yazılmış renk yok', () => {
  it('üretici dosyalar bulunur', () => expect(files.length).toBeGreaterThan(8));
  it.each(files)('%s', (f) => {
    const found = readFileSync(join(src, f), 'utf8').match(/['"`: ]#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g);
    expect(found ?? []).toEqual([]);
  });
});
