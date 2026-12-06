import { describe, expect, it } from 'vitest';
import { createUserSchema, tenantSettingsSchema, updateProfileSchema, updateUserSchema } from './schemas.js';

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
