import { describe, expect, it } from 'vitest';
import { androidKeyboardPad } from './keyboard-pad';

describe('klavye boşluğu (mobil-07)', () => {
  it('klavye kapalıyken boşluk yok', () => {
    expect(androidKeyboardPad({ fullHeight: 700, currentHeight: 700, keyboardHeight: 0 })).toBe(0);
  });
  it('pencere kendisi küçüldüyse (sistem yer açtı) ikinci kez boşluk eklenmez', () => {
    expect(androidKeyboardPad({ fullHeight: 700, currentHeight: 400, keyboardHeight: 300 })).toBe(0);
    expect(androidKeyboardPad({ fullHeight: 700, currentHeight: 520, keyboardHeight: 300 })).toBe(0);
  });
  it('pencere küçülmediyse (kenardan kenara) klavye kadar boşluk eklenir', () => {
    expect(androidKeyboardPad({ fullHeight: 700, currentHeight: 700, keyboardHeight: 300 })).toBe(300);
    expect(androidKeyboardPad({ fullHeight: 700, currentHeight: 660, keyboardHeight: 300 })).toBe(260);
  });
});
