import { describe, expect, it } from 'vitest';
import { brandColorHardToRead, brandTextAdjusted, brandTextColor, contrastRatio, onBrandColor, relativeLuminance } from './design-tokens.js';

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

describe('marka renginin yazı tonu (marka-13/14)', () => {
  const on = (fg: string, bg: string) => contrastRatio(relativeLuminance(fg)!, relativeLuminance(bg)!);
  it('varsayılan mavi açık temada aynen kalır', () => {
    expect(brandTextColor('#3E6CBD')).toBe('#3e6cbd');
    expect(brandTextAdjusted('#3E6CBD')).toBe(false);
  });
  it('açık renkler (sarı, turuncu, açık yeşil) beyaz zeminde okunacak kadar koyulaşır', () => {
    for (const c of ['#F2B600', '#F2C200', '#FF9800', '#8BC34A', '#00BCD4', '#FFFFFF']) {
      expect(on(brandTextColor(c), '#ffffff'), c).toBeGreaterThanOrEqual(4.5);
      expect(brandTextAdjusted(c), c).toBe(true);
    }
  });
  it('koyu temada her renk koyu zeminde okunacak kadar açılır', () => {
    for (const c of ['#3E6CBD', '#1A237E', '#C62828', '#231F20', '#F2B600']) {
      expect(on(brandTextColor(c, 'dark'), '#1a1d22'), c).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('geçersiz renkte varsayılan marka rengi', () => {
    expect(brandTextColor('bozuk')).toBe('#3e6cbd');
    expect(brandTextAdjusted('bozuk')).toBe(false);
  });
});
