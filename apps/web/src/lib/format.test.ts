import { describe, expect, it } from 'vitest';
import { displayPhone, fullName, initials, showPhone } from './format';
import { pickParam } from './url-filters';

// Denetim test-26: ekranda gösterilen telefon, ad ve adres süzgeci biçimleri.
describe('telefon gösterimi', () => {
  it('showPhone: Türkiye numarası tek biçimde (+90 532 111 22 33); nasıl yazılmış olursa olsun', () => {
    for (const raw of ['+905321112233', '05321112233', '0532 111 22 33', '5321112233', '90 532 111 22 33', '(0532) 111-22-33']) expect(showPhone(raw), raw).toBe('+90 532 111 22 33');
  });

  it('displayPhone: form alanı için 0 ile başlayan gruplu biçim', () => {
    expect(displayPhone('+902240001122')).toBe('0224 000 11 22');
    expect(displayPhone('02240001122')).toBe('0224 000 11 22');
  });

  it('Türkiye numarası değilse ya da eksikse yazıldığı gibi kalır (uydurma numara üretilmez)', () => {
    for (const raw of ['+49 30 123456', '444 0 123', 'dahili 12', '']) {
      expect(showPhone(raw)).toBe(raw);
      expect(displayPhone(raw)).toBe(raw);
    }
  });
});

describe('ad gösterimi', () => {
  it('baş harfler Türkçe kurala göre büyütülür (i → İ, ı → I)', () => {
    expect(initials({ firstName: 'ilker', lastName: 'ışık' })).toBe('İI');
    expect(initials({ firstName: 'Çağla', lastName: 'öz' })).toBe('ÇÖ');
    expect(fullName({ firstName: 'Ali', lastName: 'Yetkili' })).toBe('Ali Yetkili');
  });
});

describe('pickParam (adresteki süzgeç)', () => {
  const allowed = ['OPEN', 'RESOLVED'] as const;
  it('izinli değer aynen döner; listede olmayan ya da eksik değer boş döner', () => {
    expect(pickParam(new URLSearchParams('status=OPEN'), 'status', allowed)).toBe('OPEN');
    expect(pickParam(new URLSearchParams('status=HACK'), 'status', allowed)).toBe('');
    expect(pickParam(new URLSearchParams('status=open'), 'status', allowed)).toBe('');
    expect(pickParam(new URLSearchParams(''), 'status', allowed)).toBe('');
  });
});
