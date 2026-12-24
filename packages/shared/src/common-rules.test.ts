import { describe, expect, it } from 'vitest';
import { balanceSide, initialsOfName, isFieldPerson } from './common-rules.js';
import { formatPhone } from './phone.js';
import type { Permission } from './permissions.js';

/** Denetim 24.12.2026, mimari-24: web ve telefonun ortak kullandığı küçük kurallar. */
const can = (...list: Permission[]) => (p: Permission) => list.includes(p);

describe('isFieldPerson', () => {
  it('ofis yetkisi olmayan, arıza alan ya da bakım yapan kişi saha kişisidir', () => {
    expect(isFieldPerson(can('fault.claim'))).toBe(true);
    expect(isFieldPerson(can('maintenance.perform'))).toBe(true);
  });
  it('ofis listesini gören (arıza ya da teklif) saha kişisi sayılmaz; hiçbir saha yetkisi olmayan da', () => {
    expect(isFieldPerson(can('fault.claim', 'fault.read'))).toBe(false);
    expect(isFieldPerson(can('maintenance.perform', 'quote.read'))).toBe(false);
    expect(isFieldPerson(can())).toBe(false);
  });
});

describe('balanceSide', () => {
  it('işarete göre yön verir; sıfır ve boş değer "zero"', () => {
    expect(balanceSide('1250.50')).toBe('debit');
    expect(balanceSide('-30.00')).toBe('credit');
    expect(balanceSide('0.01')).toBe('debit');
    for (const v of ['0', '0.00', '-0.00', '', null, undefined]) expect(balanceSide(v)).toBe('zero');
  });
});

describe('initialsOfName', () => {
  it('ilk ve son kelimenin baş harfi, Türkçe büyük harfle', () => {
    expect(initialsOfName('Emre K.')).toBe('EK');
    expect(initialsOfName('ali veli ışık')).toBe('AI');
    expect(initialsOfName('  irem  ')).toBe('İ');
    expect(initialsOfName('')).toBe('');
  });
});

describe('formatPhone', () => {
  it('boşluklu ya da tireli girilmiş numarayı da biçimler; tanınmayanı olduğu gibi bırakır', () => {
    expect(formatPhone('+905321112233')).toBe('+90 532 111 22 33');
    expect(formatPhone('+90 (532) 111-22 33')).toBe('+90 532 111 22 33');
    expect(formatPhone('+4915112345678')).toBe('+4915112345678');
  });
});
