import { describe, expect, it } from 'vitest';
import { brandColorHardToRead, onBrandColor } from './design-tokens.js';

describe('marka rengi üstündeki yazı', () => {
  it('koyu renklerde beyaz, açık renklerde koyu yazı', () => {
    expect(onBrandColor('#3E6CBD')).toBe('#ffffff');
    expect(onBrandColor('#C62828')).toBe('#ffffff');
    expect(onBrandColor('#F2C200')).toBe('#231f20');
    expect(onBrandColor('#8BC34A')).toBe('#231f20');
    expect(onBrandColor('bozuk')).toBe('#ffffff');
  });
  it('orta tonlarda okunurluk uyarısı', () => {
    expect(brandColorHardToRead('#3E6CBD')).toBe(false);
    expect(brandColorHardToRead('#F2C200')).toBe(false);
    expect(brandColorHardToRead('#E53935')).toBe(true);
  });
});
