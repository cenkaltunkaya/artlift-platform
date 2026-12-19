import { describe, expect, it } from 'vitest';
import { formatPhone, normalizePhone } from './phone.js';

describe('normalizePhone', () => {
  it.each([
    ['0532 123 45 67', '+905321234567'],
    ['532-123-4567', '+905321234567'],
    ['+90 532 123 45 67', '+905321234567'],
    ['905321234567', '+905321234567'],
    ['0224 123 45 67', '+902241234567'],
    ['+966 50 123 4567', '+966501234567'],
    ['00966501234567', '+966501234567'],
  ])('%s → %s', (input, expected) => expect(normalizePhone(input)).toBe(expected));

  it.each(['', 'abc', '12345', '0532 123'])('geçersiz: %s', (input) => expect(normalizePhone(input)).toBeNull());
});

describe('formatPhone', () => {
  it('Türkiye numarasını gruplar', () => expect(formatPhone('+905324103001')).toBe('+90 532 410 30 01'));
  it('tanınmayan numara olduğu gibi kalır', () => expect(formatPhone('+966501234567')).toBe('+966501234567'));
});
