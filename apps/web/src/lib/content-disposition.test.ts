import { describe, expect, it } from 'vitest';
import { fileNameFromDisposition } from './content-disposition';

// Denetim test-26: indirilen PDF/Excel dosyasının adı sunucu başlığından okunur (Türkçe harfli cari adları dahil).
describe('fileNameFromDisposition', () => {
  it('Türkçe harfli ad filename* (UTF-8) alanından okunur; ASCII yedeği yok sayılır', () => {
    const h = `attachment; filename="Gencsa-ekstre.pdf"; filename*=UTF-8''Gen%C3%A7sa%20Sitesi-ekstre.pdf`;
    expect(fileNameFromDisposition(h, 'belge.pdf')).toBe('Gençsa Sitesi-ekstre.pdf');
  });

  it('yalnız düz filename varsa o kullanılır (tırnaklı ve tırnaksız)', () => {
    expect(fileNameFromDisposition('attachment; filename="teklif-TKF-2026-0004.pdf"', 'x.pdf')).toBe('teklif-TKF-2026-0004.pdf');
    expect(fileNameFromDisposition('attachment; filename=rapor.xlsx', 'x.pdf')).toBe('rapor.xlsx');
  });

  it('başlık yoksa, boşsa ya da ad çıkarılamıyorsa yedek ad döner', () => {
    expect(fileNameFromDisposition(null, 'belge.pdf')).toBe('belge.pdf');
    expect(fileNameFromDisposition(undefined, 'belge.pdf')).toBe('belge.pdf');
    expect(fileNameFromDisposition('', 'belge.pdf')).toBe('belge.pdf');
    expect(fileNameFromDisposition('inline', 'belge.pdf')).toBe('belge.pdf');
  });

  it('bozuk yüzde kodlaması programı düşürmez: düz ada düşer', () => {
    expect(fileNameFromDisposition(`attachment; filename="yedek.pdf"; filename*=UTF-8''%E0%A4%A`, 'x.pdf')).toBe('yedek.pdf');
  });

  it('dosya adındaki klasör ayırıcılar temizlenir (başka klasöre yazdırma denemesi)', () => {
    expect(fileNameFromDisposition('attachment; filename="../../etc/passwd"', 'x.pdf')).toBe('.._.._etc_passwd');
    expect(fileNameFromDisposition(`attachment; filename*=UTF-8''a%2Fb%5Cc.pdf`, 'x.pdf')).toBe('a_b_c.pdf');
  });
});
