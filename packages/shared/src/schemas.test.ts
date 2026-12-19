import { describe, expect, it } from 'vitest';
import { createUserSchema, tenantSettingsSchema, updateProfileSchema, updateUserSchema } from './schemas.js';
import { createCustomerSchema, createElevatorSchema, searchKey, searchWords, updateCustomerSchema } from './index.js';

const base = { firstName: 'Ali', lastName: 'Veli', phone: '0532 123 45 67', roleAssignments: [{ roleId: '01a24bec-774f-7419-837a-10b8daef5ef9' }] };

describe('şemalar', () => {
  it('istemcinin dönüştürdüğü çıktı sunucuda tekrar doğrulanabilir (gidiş-dönüş)', () => {
    for (const email of ['', 'A@B.COM', undefined]) {
      const once = createUserSchema.parse({ ...base, email });
      expect(createUserSchema.parse(once)).toEqual(once);
    }
    const s = tenantSettingsSchema.parse({ companyName: 'X' });
    expect(tenantSettingsSchema.parse(s)).toEqual(s);
  });

  it('boş e-posta silme, gönderilmeyen e-posta "değiştirme" anlamına gelir', () => {
    expect(createUserSchema.parse({ ...base, email: '' }).email).toBeNull();
    expect(updateUserSchema.parse({ version: 1 })).toEqual({ version: 1 });
    expect(updateProfileSchema.parse({ email: 'Kisi@Ornek.com' }).email).toBe('kisi@ornek.com');
  });

  it('hatalar çeviri anahtarı olarak döner', () => {
    const r = createUserSchema.safeParse({ ...base, phone: '123', email: 'x' });
    const msgs = r.error!.issues.map((i) => i.message);
    expect(msgs).toContain('errors.invalid_phone');
    expect(msgs).toContain('errors.invalid_email');
  });
});

describe('Cari/asansör şemaları', () => {
  it('arama anahtarı Türkçe harfleri sadeleştirir', () => {
    expect(searchKey('ÖZEL Eğitim', 'Işık  Apt.')).toBe('ozel egitim isik apt.');
    expect(searchKey('İSTANBUL')).toBe('istanbul');
  });
  it('arama kelimeleri ünsüz yumuşamasına dayanıklıdır', () => {
    const key = searchKey('Kapı kontağı', 'Kapı kilidi', 'MZ-0010');
    for (const w of searchWords('kontak kilit')) expect(key).toContain(w);
    expect(searchWords('MZ-0010 ray')).toEqual(['mz-0010', 'ray']);
  });

  it('boş alanlar null olur, telefon E.164e çevrilir, varsayılanlar uygulanır', () => {
    const c = createCustomerSchema.parse({ name: ' Acarsoy ', phone: '5327409776', email: '', taxNumber: '' });
    expect(c).toMatchObject({ name: 'Acarsoy', phone: '+905327409776', email: null, taxNumber: null, type: 'CORPORATE', smsEnabled: true });
  });

  it('kısmi güncellemede gönderilmeyen alan değişmez', () => {
    const u = updateCustomerSchema.parse({ version: 1, name: 'Yeni' });
    expect(u).toEqual({ version: 1, name: 'Yeni' });
  });

  it('geçersiz vergi no, sayı ve tarih reddedilir', () => {
    const r = createElevatorSchema.safeParse({
      buildingId: '0190a0b0-0000-7000-8000-000000000000',
      name: 'A',
      capacityKg: 'abc',
      labelDate: '08.12.2026',
    });
    expect(r.success).toBe(false);
    const msgs = r.error!.issues.map((i) => i.message);
    expect(msgs).toContain('errors.invalid_number');
    expect(msgs).toContain('errors.invalid_date');
    expect(createCustomerSchema.safeParse({ name: 'A', taxNumber: '12' }).success).toBe(false);
  });
});
