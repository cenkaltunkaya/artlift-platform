import { describe, expect, it } from 'vitest';
import { isFakePhone, matchTestText } from './data-cleanup.js';

describe('matchTestText', () => {
  it.each([
    ['TEST Cari', 'test', 'start'],
    ['test', 'test', 'start'],
    ['E2E Blok 1234', 'e2e', 'start'],
    ['e2e-blok', 'e2e', 'start'],
    ['Deneme_3', 'deneme', 'start'],
    ['DENEME SİTESİ', 'deneme', 'start'],
    ['TEST123', 'test', 'start'],
    ['Yedek E2E', 'e2e', 'word'],
    ['Cari (Test)', 'test', 'word'],
    ['Kardelen Sitesi Deneme', 'deneme', 'word'],
  ])('%s → %s/%s', (text, word, at) => expect(matchTestText(text)).toEqual({ word, at }));

  it.each(['Testere', 'Denemek', 'Yük testi', 'Protest Apt.', 'TESTİ', 'Kardelen Sitesi', '', null, undefined])('eşleşmez: %s', (text) =>
    expect(matchTestText(text)).toBeNull(),
  );
});

describe('isFakePhone', () => {
  it.each(['+905000000000', '0500 000 00 01', '+905390000012', '0539 000 00 99'])('sahte: %s', (p) => expect(isFakePhone(p)).toBe(true));
  it.each(['+905391234567', '+905390001234', '+905390012345', '+905001000000', '+905321111111', '0539 123 45 67', '', null])('gerçek olabilir: %s', (p) =>
    expect(isFakePhone(p)).toBe(false),
  );
});
