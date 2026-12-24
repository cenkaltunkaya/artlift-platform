import { describe, expect, it } from 'vitest';
import { stickMove } from './stick-end';

describe('mobil-19 — konuşma son mesajda açılır, yeni mesajda aşağı iner', () => {
  it('ilk dolduğunda canlandırmasız en alta atlar', () => {
    expect(stickMove(0, 12)).toBe('jump');
  });
  it('yeni mesaj gelince (ya da gönderince) en alta kayar', () => {
    expect(stickMove(12, 13)).toBe('animate');
  });
  it('sayı değişmediyse kullanıcının okuduğu yer bozulmaz', () => {
    expect(stickMove(12, 12)).toBeNull();
    expect(stickMove(12, 11)).toBeNull();
  });
  it('liste boşken ya da özellik kullanılmıyorken hiçbir şey yapmaz', () => {
    expect(stickMove(0, 0)).toBeNull();
    expect(stickMove(0, undefined)).toBeNull();
  });
});
