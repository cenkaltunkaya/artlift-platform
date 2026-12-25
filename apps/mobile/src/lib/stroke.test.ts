import { describe, expect, it } from 'vitest';
import { rasterize } from './signature-png';
import { simplifyStroke, strokeChunks } from './stroke';

describe('mobil-17 — imza çizgisi', () => {
  const wave = Array.from({ length: 300 }, (_, i) => [10 + i, 80 + 40 * Math.sin(i / 20)]).flat();
  it('uzun çizgi belirgin azalır, uçlar ve görüntü korunur', () => {
    const s = simplifyStroke(wave);
    expect(s.length).toBeLessThan(wave.length / 3);
    expect(s.slice(0, 2)).toEqual(wave.slice(0, 2));
    expect(s.slice(-2)).toEqual(wave.slice(-2));
    const ink = (st: number[]) => rasterize({ width: 340, height: 170, strokes: [st] }).pixels.reduce((n, p) => n + (p ? 0 : 1), 0);
    expect(Math.abs(ink(s) - ink(wave)) / ink(wave)).toBeLessThan(0.05);
  });
  it('gidip aynı yoldan dönen çizginin ucu kaybolmaz', () => {
    expect(simplifyStroke([0, 0, 50, 0, 100, 0, 50, 0, 0, 0])).toEqual([0, 0, 100, 0, 0, 0]);
  });
  it('nokta ve tek parça aynen kalır', () => {
    expect(simplifyStroke([1, 2])).toEqual([1, 2]);
    expect(simplifyStroke([1, 2, 3, 4])).toEqual([1, 2, 3, 4]);
  });
  it('parçalar ortak noktada birleşir; yeni nokta yalnız son parçayı değiştirir', () => {
    expect(strokeChunks(50, 24)).toEqual([[0, 24], [24, 48], [48, 49]]);
    expect(strokeChunks(51, 24).slice(0, 2)).toEqual(strokeChunks(50, 24).slice(0, 2));
    expect(strokeChunks(1)).toEqual([[0, 0]]);
    expect(strokeChunks(0)).toEqual([]);
  });
});
