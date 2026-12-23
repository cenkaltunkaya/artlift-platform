import { describe, expect, it } from 'vitest';
import { registryListSchema, surveyAnswerSchema, warrantyEnd, warrantyInfo } from './index.js';

/** Ar-Ge tur 11: garanti takibi ve anket yanıt şeması. */
describe('garanti', () => {
  it('bitiş günü dahil garantide; sonrası değil; "garanti dışı" seçimi önce gelir', () => {
    expect(warrantyInfo({ warrantyStatus: 'IN_WARRANTY', warrantyUntil: '2026-12-22' }, '2026-12-22')).toEqual({ active: true, until: '2026-12-22', daysLeft: 0 });
    expect(warrantyInfo({ warrantyStatus: 'UNKNOWN', warrantyUntil: '2027-02-20' }, '2026-12-22')).toMatchObject({ active: true, daysLeft: 60 });
    expect(warrantyInfo({ warrantyStatus: 'IN_WARRANTY', warrantyUntil: '2026-12-21' }, '2026-12-22').active).toBe(false);
    expect(warrantyInfo({ warrantyStatus: 'OUT_OF_WARRANTY', warrantyUntil: '2027-12-21' }, '2026-12-22').active).toBe(false);
    expect(warrantyInfo({ warrantyStatus: 'IN_WARRANTY', warrantyUntil: null }, '2026-12-22')).toEqual({ active: true, until: null, daysLeft: null });
    expect(warrantyInfo({ warrantyStatus: 'UNKNOWN', warrantyUntil: null }, '2026-12-22').active).toBe(false);
  });

  it('teslim + ay; ay sonu taşmaz', () => {
    expect(warrantyEnd('2026-12-22', 24)).toBe('2028-12-22');
    expect(warrantyEnd('2027-01-31', 1)).toBe('2027-02-28');
    expect(warrantyEnd('2027-11-15', 3)).toBe('2028-02-15');
    expect(warrantyEnd('2026-05-10', 0)).toBe('2026-05-10');
  });

  it('liste süzgeci ve anket şeması', () => {
    expect(registryListSchema.parse({ warranty: 'EXPIRING' }).warranty).toBe('EXPIRING');
    expect(registryListSchema.safeParse({ warranty: 'X' }).success).toBe(false);
    expect(surveyAnswerSchema.parse({ rating: '4', comment: '  iyi ' })).toEqual({ rating: 4, comment: 'iyi' });
    expect(surveyAnswerSchema.safeParse({ rating: 6 }).success).toBe(false);
    expect(surveyAnswerSchema.safeParse({ rating: 0 }).success).toBe(false);
    expect(surveyAnswerSchema.safeParse({ rating: 3, comment: 'x'.repeat(501) }).success).toBe(false);
  });
});
