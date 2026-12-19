import { describe, expect, it } from 'vitest';
import { formatDecimalInput, fractionDigits, moneyInputError, parseDecimalInput } from './decimal.js';

describe('parseDecimalInput (form tutar/miktar okuma)', () => {
  it.each([
    ['1.500', '1500'],
    ['1.500,50', '1500.50'],
    ['1500,5', '1500.5'],
    ['1500.50', '1500.50'],
    ['1.5', '1.5'],
    ['12.345.678', '12345678'],
    ['12.345.678,9', '12345678.9'],
    ['1,500.50', '1500.50'],
    ['750', '750'],
    ['0,00', '0.00'],
    [' 1 500 ₺', '1500'],
    ['1500 TL', '1500'],
    ['0.125', '0.125'],
    ['1500.', '1500'],
  ])('%s → %s', (input, out) => {
    expect(parseDecimalInput(input)).toBe(out);
  });

  it.each(['', '  ', 'abc', '1,2,3', '1.50,5', '1.2.3', '-5', '1,500,000.5.1', ',', '.'])('geçersiz: %j', (input) => {
    expect(parseDecimalInput(input)).toBeNull();
  });

  it('null/undefined boş sayılır', () => {
    expect(parseDecimalInput(null)).toBeNull();
    expect(parseDecimalInput(undefined)).toBeNull();
  });
});

describe('formatDecimalInput (kayıtlı değeri forma yazma)', () => {
  it('Türkçede binlik nokta, ondalık virgül', () => {
    expect(formatDecimalInput('750.00', 'tr')).toBe('750,00');
    expect(formatDecimalInput('1500.5', 'tr')).toBe('1.500,50');
    expect(formatDecimalInput('1234567', 'tr')).toBe('1.234.567,00');
    expect(formatDecimalInput(2.125, 'tr', 0)).toBe('2,125');
    expect(formatDecimalInput(3, 'tr', 0)).toBe('3');
  });
  it('İngilizcede gruplama yok', () => {
    expect(formatDecimalInput('1500.5', 'en')).toBe('1500.50');
  });
  it('boş değer boş metin', () => {
    expect(formatDecimalInput(null, 'tr')).toBe('');
    expect(formatDecimalInput('', 'tr')).toBe('');
  });
  it('gidiş-dönüş değeri korur', () => {
    for (const v of ['0.00', '1.50', '999.99', '1000.00', '1234567.89']) {
      expect(parseDecimalInput(formatDecimalInput(v, 'tr'))).toBe(v);
      expect(parseDecimalInput(formatDecimalInput(v, 'en'))).toBe(v);
    }
  });
});

describe('moneyInputError (para girişi, yuvarlamadan denetim)', () => {
  it.each([
    ['10,555', 'errors.money_scale'],
    ['1.000,005', 'errors.money_scale'],
    ['10.555', null], // yalnız noktalı tam 3'lü grup Türkçe binliktir: 10555
    ['10.5555', 'errors.money_scale'],
    ['abc', 'errors.invalid_number'],
    ['1,2,3', 'errors.invalid_number'],
    ['10,55', null],
    ['1.000,50', null],
    ['1.500', null],
    ['10,500', null],
    ['', null],
    ['  ', null],
  ])('%s → %s', (input, expected) => {
    expect(moneyInputError(input)).toBe(expected);
  });

  it('fractionDigits sondaki sıfırları saymaz', () => {
    expect(fractionDigits('10.555')).toBe(3);
    expect(fractionDigits('10.500')).toBe(1);
    expect(fractionDigits('10')).toBe(0);
  });
});
