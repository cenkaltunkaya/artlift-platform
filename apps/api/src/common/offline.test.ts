import { describe, expect, it } from 'vitest';
import { isUniqueClientId, occurredAtOr, OFFLINE_MAX_AGE_MS } from './offline.js';

const NOW = new Date('2026-12-24T10:00:00.000Z');

describe('occurredAtOr (telefondaki işlem anı)', () => {
  it('geçerli geçmiş an aynen kullanılır', () => {
    expect(occurredAtOr('2026-12-24T08:30:00.000Z', NOW).toISOString()).toBe('2026-12-24T08:30:00.000Z');
    expect(occurredAtOr('2026-12-24T11:30:00+03:00', NOW).toISOString()).toBe('2026-12-24T08:30:00.000Z');
  });
  it('gelecekteki an sunucu anına çekilir', () => {
    expect(occurredAtOr('2026-12-24T10:05:00.000Z', NOW)).toEqual(NOW);
  });
  it('7 günden eski, boş ya da bozuk değer yok sayılır (sunucu anı)', () => {
    expect(occurredAtOr(new Date(NOW.getTime() - OFFLINE_MAX_AGE_MS - 1000), NOW)).toEqual(NOW);
    expect(occurredAtOr(new Date(NOW.getTime() - OFFLINE_MAX_AGE_MS + 1000), NOW).getTime()).toBe(NOW.getTime() - OFFLINE_MAX_AGE_MS + 1000);
    expect(occurredAtOr(undefined, NOW)).toEqual(NOW);
    expect(occurredAtOr(null, NOW)).toEqual(NOW);
    expect(occurredAtOr('saat değil', NOW)).toEqual(NOW);
  });
  it('alt sınırdan (kaydın açılışı) önceki an alt sınıra çekilir; alt sınır gelecekteyse sunucu anı', () => {
    const floor = new Date('2026-12-24T09:00:00.000Z');
    expect(occurredAtOr('2026-12-24T08:00:00.000Z', NOW, floor)).toEqual(floor);
    expect(occurredAtOr('2026-12-24T09:30:00.000Z', NOW, floor).toISOString()).toBe('2026-12-24T09:30:00.000Z');
    expect(occurredAtOr('2026-12-24T08:00:00.000Z', NOW, new Date('2026-12-24T12:00:00.000Z'))).toEqual(NOW);
  });
});

describe('isUniqueClientId', () => {
  it('yalnız client_id tekil dizini ihlalini tanır', () => {
    expect(isUniqueClientId({ code: 'P2002', meta: { target: ['tenant_id', 'client_id'] } })).toBe(true);
    expect(isUniqueClientId({ code: 'P2002', meta: { target: ['tenant_id', 'number'] } })).toBe(false);
    expect(isUniqueClientId({ code: 'P2025', meta: { target: ['client_id'] } })).toBe(false);
    expect(isUniqueClientId(new Error('x'))).toBe(false);
    expect(isUniqueClientId(null)).toBe(false);
  });
});
