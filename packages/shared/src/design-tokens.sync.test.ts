import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DESIGN_TOKENS } from './design-tokens.js';

/**
 * Denetim 24.12.2026, marka-22: renkler üç yerde (web CSS, telefon uygulaması, PDF) elle tutuluyordu ve aralarında
 * fark oluşmuştu. Telefon ve PDF artık doğrudan DESIGN_TOKENS okur; web'in `globals.css` dosyası CSS olduğu için
 * değerleri kendi içinde yazar. Bu test ikisi ayrışırsa kırılır: renk değiştiren kişi iki dosyayı birlikte günceller.
 */
const css = readFileSync(fileURLToPath(new URL('../../../apps/web/src/app/globals.css', import.meta.url)), 'utf8');
const block = (start: string) => {
  const from = css.indexOf(start);
  expect(from, start).toBeGreaterThanOrEqual(0);
  return css.slice(from, css.indexOf('\n}', from));
};
const read = (body: string, name: string) => new RegExp(`--${name}:[^;]*?(#[0-9a-fA-F]{6})\\b[^;]*;`).exec(body)?.[1]?.toLowerCase();
const kebab = (key: string) => key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);

/** Web'de marka renginden türetilen (color-mix) ya da başka adla tutulan anahtarlar. */
const DERIVED = new Set(['brandStrong', 'brandSoft', 'onBrand', 'brandText']);

describe('tasarım belirteçleri tek kaynak: globals.css = DESIGN_TOKENS', () => {
  const light = block('@theme {');
  const dark = block("html[data-theme='dark'] {");

  it('açık tema renkleri aynı', () => {
    for (const [key, value] of Object.entries(DESIGN_TOKENS.light)) {
      if (DERIVED.has(key)) continue;
      expect(read(light, `color-${kebab(key)}`), key).toBe(value);
    }
  });
  it('koyu tema renkleri aynı (marka rengi web\'de firma ayarından gelir, yazı tonu ayrıca tutulur)', () => {
    for (const [key, value] of Object.entries(DESIGN_TOKENS.dark)) {
      if (DERIVED.has(key) || key === 'brand') continue;
      expect(read(dark, `color-${kebab(key)}`), key).toBe(value);
    }
    expect(read(dark, 'text-color-brand')).toBe(DESIGN_TOKENS.dark.brandText);
  });
  it('etiket renkleri aynı', () => {
    for (const key of ['GREEN', 'BLUE', 'YELLOW', 'RED'] as const) expect(read(light, `color-label-${key.toLowerCase()}`), key).toBe(DESIGN_TOKENS.label[key].toLowerCase());
  });
  it('belge kâğıdı (.doc-paper) açık tema renklerini kullanır', () => {
    const paper = block('.doc-paper {');
    for (const key of ['ink', 'surface', 'canvas', 'line', 'muted', 'danger', 'success', 'warning', 'info'] as const) expect(read(paper, `color-${key}`), key).toBe(DESIGN_TOKENS.light[key]);
  });
});
