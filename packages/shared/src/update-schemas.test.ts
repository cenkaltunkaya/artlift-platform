import { describe, expect, it } from 'vitest';
import * as shared from './index.js';

/**
 * Denetim 24.12.2026, test-15: kayıt düzeltme (PATCH) şemaları gönderilmeyen alanı varsayılan değerle DOLDURMAMALI.
 * Doldurursa yalnız tek alanı düzelten istek diğer alanları siler (ör. belge tarihini düzeltirken belge numarası,
 * kasa adını düzeltirken IBAN boşalıyordu). Tüm `update…Schema` / `…UpdateSchema` şemaları kendiliğinden taranır.
 */
type Parser = { safeParse: (v: unknown) => { success: boolean; data?: Record<string, unknown> } };
const isParser = (v: unknown): v is Parser => Boolean(v) && typeof (v as Parser).safeParse === 'function';

describe('Düzeltme şemaları', () => {
  const schemas = Object.entries(shared).filter(([k, v]) => /^(update|correct).*Schema$|UpdateSchema$/.test(k) && isParser(v)) as [string, Parser][];

  it('tarama boş değil', () => {
    expect(schemas.length).toBeGreaterThan(15);
  });

  it('yalnız sürüm numarası gönderilince başka alan üretmez (varsayılan değer düzeltmede uygulanmaz)', () => {
    const filled: string[] = [];
    for (const [name, schema] of schemas) {
      const r = schema.safeParse({ version: 1, reason: 'Düzeltme' });
      if (!r.success || !r.data) continue; // zorunlu alanı olan şemalar (tam gövde ister) bu kuralın dışında
      const extra = Object.keys(r.data).filter((k) => k !== 'version' && k !== 'reason' && r.data![k] !== undefined);
      if (extra.length) filled.push(`${name}: ${extra.join(', ')}`);
    }
    expect(filled).toEqual([]);
  });
});
