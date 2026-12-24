import { describe, expect, it } from 'vitest';
import { appearanceFor, parseScheme, storedScheme } from './scheme';

describe('mobil-27 — tema seçimi', () => {
  it('kayıt yoksa ya da bozuksa telefonun teması (bugünkü davranış)', () => {
    expect(parseScheme(null)).toBe('system');
    expect(parseScheme('mor')).toBe('system');
    expect(appearanceFor('system')).toBe('unspecified');
    expect(storedScheme('system')).toBeNull();
  });
  it('açık ve koyu seçimi saklanır ve uygulanır', () => {
    expect(parseScheme('dark')).toBe('dark');
    expect(appearanceFor('dark')).toBe('dark');
    expect(storedScheme('light')).toBe('light');
  });
});
