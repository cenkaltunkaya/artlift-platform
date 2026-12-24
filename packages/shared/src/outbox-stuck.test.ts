import { describe, expect, it } from 'vitest';
import { isOutboxServerError, outboxStuck, OUTBOX_STUCK_MAX_MS } from './outbox-rules.js';

describe('outboxStuck (mobil-03: sırada takılan kayıt)', () => {
  const now = new Date('2026-12-24T12:00:00Z');
  const ago = (ms: number) => new Date(now.getTime() - ms);
  it('yalnız 5xx sunucu hatası sayılır', () => {
    expect(isOutboxServerError({ status: 500 })).toBe(true);
    expect(isOutboxServerError({ status: 503 })).toBe(true);
    for (const status of [null, 401, 408, 426, 429, 409]) expect(isOutboxServerError({ status })).toBe(false);
  });
  it('10 ardışık sunucu hatasında takılmış sayılır', () => {
    expect(outboxStuck({ serverErrors: 9, since: ago(60_000) }, now)).toBe(false);
    expect(outboxStuck({ serverErrors: 10, since: ago(60_000) }, now)).toBe(true);
  });
  it('ilk hatadan 2 saat sonra (en az 3 deneme) takılmış sayılır', () => {
    expect(outboxStuck({ serverErrors: 3, since: ago(OUTBOX_STUCK_MAX_MS - 1) }, now)).toBe(false);
    expect(outboxStuck({ serverErrors: 3, since: ago(OUTBOX_STUCK_MAX_MS) }, now)).toBe(true);
    expect(outboxStuck({ serverErrors: 2, since: ago(OUTBOX_STUCK_MAX_MS * 3) }, now)).toBe(false);
  });
  it('hiç sunucu hatası yoksa takılmış değildir', () => {
    expect(outboxStuck({ serverErrors: 0, since: null }, now)).toBe(false);
  });
});
