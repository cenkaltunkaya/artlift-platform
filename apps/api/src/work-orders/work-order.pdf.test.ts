import { describe, expect, it } from 'vitest';
import { pdfMessages, pdfUpper } from '../maintenance/maintenance.pdf.js';
import { stepSections } from './work-order.pdf.js';

describe('PDF metinleri', () => {
  it('Türkçe büyük harf: i → İ', () => {
    expect(pdfUpper('Teslim eden', 'tr')).toBe('TESLİM EDEN');
    expect(pdfUpper('Müşteri imzası', 'tr')).toBe('MÜŞTERİ İMZASI');
    expect(pdfUpper('Delivered by', 'en')).toBe('DELIVERED BY');
  });

  it('EN 81-20 kusuru onay işaretiyle değil "Giderildi" ile yazılır; gerek yok gerekçesiyle', () => {
    const m = pdfMessages('tr');
    const t = (k: string) => m[`w_${k}`] ?? k;
    const sections = stepSections(
      [
        { title: 'Kabin aydınlatması', source: 'TEMPLATE', status: 'DONE', reason: '' },
        { title: 'Kabin kapısı yok', source: 'EN81', status: 'DONE', reason: '' },
        { title: 'Kuyu aydınlatması yetersiz', source: 'EN81', status: 'NOT_NEEDED', reason: 'Yeni yapılmış' },
        { title: 'Acil durum butonu çalışmıyor', source: 'EN81', status: 'TODO', reason: '' },
      ],
      t,
    );
    expect(sections.map((s) => s.title)).toEqual(['Yapılan işler', 'EN 81-20 kusurları']);
    expect(sections[0]!.rows).toEqual([{ sym: '✓', tone: 'ok', text: 'Kabin aydınlatması', extra: '' }]);
    expect(sections[1]!.rows).toEqual([
      { sym: '✓', tone: 'ok', text: 'Giderildi: Kabin kapısı yok', extra: '' },
      { sym: '–', tone: 'muted', text: 'Kuyu aydınlatması yetersiz', extra: 'Gerek yok: Yeni yapılmış' },
      { sym: '○', tone: 'warn', text: 'Acil durum butonu çalışmıyor', extra: 'Giderilmedi' },
    ]);
  });
});
