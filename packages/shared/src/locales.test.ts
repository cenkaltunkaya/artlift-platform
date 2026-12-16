import { describe, expect, it } from 'vitest';
import { LOCALES, toLocale } from './locales.js';
import { createUserSchema, tenantSettingsSchema, updateProfileSchema } from './schemas.js';

describe('diller', () => {
  it('yalnızca Türkçe ve İngilizce desteklenir', () => {
    expect(LOCALES).toEqual(['tr', 'en']);
  });
  it('eski/bilinmeyen dil değeri Türkçeye düşer', () => {
    expect(toLocale('ar')).toBe('tr');
    expect(toLocale(undefined)).toBe('tr');
    expect(toLocale('en')).toBe('en');
  });
  it('Arapça artık kabul edilmez', () => {
    expect(updateProfileSchema.safeParse({ locale: 'ar' }).success).toBe(false);
    expect(createUserSchema.safeParse({ firstName: 'A', lastName: 'B', phone: '0532 123 45 67', locale: 'ar', roleAssignments: [] }).success).toBe(false);
    expect(tenantSettingsSchema.safeParse({ companyName: 'X', defaultLocale: 'ar' }).success).toBe(false);
  });
});
