import { describe, expect, it } from 'vitest';
import { coverVisible, lockAfterRead, LOCK_AFTER_MS, shouldRelock } from './lock';

describe('mobil-26 (4) — yüz/parmak izi kilidi', () => {
  it('ayar okunana kadar içerik örtülüdür (bir an bile görünmez)', () => {
    expect(coverVisible('checking', true)).toBe(true);
    expect(coverVisible('locked', true)).toBe(true);
    expect(coverVisible('open', true)).toBe(false);
    expect(coverVisible('checking', false)).toBe(false);
  });
  it('ayar açıksa kilitli, kapalıysa açık', () => {
    expect(lockAfterRead(true)).toBe('locked');
    expect(lockAfterRead(false)).toBe('open');
  });
  it('5 dakikadan uzun arka plan yeniden kilitler', () => {
    expect(shouldRelock(null, 1_000)).toBe(false);
    expect(shouldRelock(0, LOCK_AFTER_MS)).toBe(false);
    expect(shouldRelock(0, LOCK_AFTER_MS + 1)).toBe(true);
  });
});
