import { describe, expect, it } from 'vitest';
import { localeSync } from './locale-sync';

describe('mobil-24 — dil hesaba kaydedilir, hesaptaki dil uygulamaya gelir', () => {
  it('ilk girişte hesapta kayıtlı dil kullanılır (telefon İngilizce, hesap Türkçe)', () => {
    expect(localeSync({ current: 'en', account: 'tr', dirty: false })).toEqual({ kind: 'adopt', locale: 'tr' });
  });
  it('uygulamada dil değişince hesaba yazılır', () => {
    expect(localeSync({ current: 'en', account: 'tr', dirty: true })).toEqual({ kind: 'push', locale: 'en' });
  });
  it('hesap zaten aynı dildeyse yazmaya gerek yok; işaret temizlenir', () => {
    expect(localeSync({ current: 'en', account: 'en', dirty: true })).toEqual({ kind: 'clear' });
  });
  it('diller aynıysa hiçbir şey yapılmaz', () => {
    expect(localeSync({ current: 'tr', account: 'tr', dirty: false })).toEqual({ kind: 'none' });
  });
  it('hesapta desteklenmeyen dil varsa uygulamanın dili bozulmaz', () => {
    expect(localeSync({ current: 'tr', account: 'ar', dirty: false })).toEqual({ kind: 'none' });
    expect(localeSync({ current: 'tr', account: null, dirty: false })).toEqual({ kind: 'none' });
  });
});
