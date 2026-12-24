import { describe, expect, it } from 'vitest';
import { bodyForDistrict, BURSA_DISTRICTS, defaultFixDeadline, defaultLabelValidUntil, defectLabel, fixDaysFor, inspectionSettingsSchema, labelStatus } from './inspection.js';

describe('etiket durumu', () => {
  it('Geçerli / Yaklaşıyor / Süresi geçti / Yok (bitiş günü dahil geçerli)', () => {
    expect(labelStatus('GREEN', '2027-03-01', '2026-12-16')).toEqual({ status: 'VALID', daysLeft: 75 });
    expect(labelStatus('GREEN', '2027-02-14', '2026-12-16')).toEqual({ status: 'DUE_SOON', daysLeft: 60 });
    expect(labelStatus('BLUE', '2026-12-16', '2026-12-16')).toEqual({ status: 'DUE_SOON', daysLeft: 0 });
    expect(labelStatus('YELLOW', '2026-12-15', '2026-12-16')).toEqual({ status: 'EXPIRED', daysLeft: -1 });
    expect(labelStatus('NONE', '2027-12-15', '2026-12-16').status).toBe('NONE');
    // 24.12.2026 (ekran-masaustu-saha-01): rengi var, tarihi yok -> "Etiket yok" değil "tarihi girilmemiş".
    expect(labelStatus('RED', null, '2026-12-16').status).toBe('NO_DATE');
    expect(labelStatus('GREEN', null, '2026-12-16')).toEqual({ status: 'NO_DATE', daysLeft: null });
    expect(labelStatus('NONE', null, '2026-12-16').status).toBe('NONE');
    expect(labelStatus('GREEN', '2027-02-14', '2026-12-16', 30).status).toBe('VALID');
  });

  it('varsayılan tarihler ve ayarlar', () => {
    expect(defaultLabelValidUntil('2028-02-29')).toBe('2029-03-01');
    expect(defaultFixDeadline('2026-12-16', 60)).toBe('2027-02-14');
    expect(inspectionSettingsSchema.parse({ reminderDays: [7, 60, 30, 30] }).reminderDays).toEqual([60, 30, 7]);
    expect(inspectionSettingsSchema.safeParse({ yellowFixDays: 0 }).success).toBe(false);
    expect(inspectionSettingsSchema.safeParse({ redFixDays: 366 }).success).toBe(false);
  });

  it('kusur giderme süresi renge göre ayrı: sarı 120, kırmızı 60 (ayardan değişir)', () => {
    const s = inspectionSettingsSchema.parse({});
    expect([s.yellowFixDays, s.redFixDays]).toEqual([120, 60]);
    expect(fixDaysFor('YELLOW', s)).toBe(120);
    expect(fixDaysFor('RED', s)).toBe(60);
    expect(fixDaysFor('GREEN', s)).toBeNull();
    expect(fixDaysFor('RED', { yellowFixDays: 90, redFixDays: 30 })).toBe(30);
    expect(defaultFixDeadline('2026-12-16', fixDaysFor('YELLOW', s)!)).toBe('2027-04-15');
  });

  it('kusurlu etiket: kalan/geçen gün, yeşil/mavi için yok', () => {
    expect(defectLabel('RED', '2026-12-28', '2026-12-16')).toEqual({ color: 'RED', daysLeft: 12 });
    expect(defectLabel('YELLOW', '2026-12-13', '2026-12-16')).toEqual({ color: 'YELLOW', daysLeft: -3 });
    expect(defectLabel('RED', null, '2026-12-16')).toEqual({ color: 'RED', daysLeft: null });
    expect(defectLabel('GREEN', '2026-12-28', '2026-12-16')).toBeNull();
  });
});

describe('muayene kuruluşu ilçe eşlemesi', () => {
  it('ilçe listesi 17 ve Türkçe alfabe sırasında', () => {
    expect(BURSA_DISTRICTS).toHaveLength(17);
    expect([...BURSA_DISTRICTS].sort((a, b) => a.localeCompare(b, 'tr'))).toEqual([...BURSA_DISTRICTS]);
  });
  it('listede olmayan kuruluşa bağlı eşleme ve boş değerler atılır', () => {
    const s = inspectionSettingsSchema.parse({ bodies: ['A Belge'], districtBodies: { Nilüfer: 'A Belge', Kestel: 'B Belge', Gemlik: '' } });
    expect(s.districtBodies).toEqual({ Nilüfer: 'A Belge' });
  });
  it('ilçe eşleşmesi büyük/küçük harf duyarsız', () => {
    const s = inspectionSettingsSchema.parse({ bodies: ['A Belge'], districtBodies: { İnegöl: 'A Belge', Nilüfer: 'A Belge' } });
    expect(bodyForDistrict(s, 'İNEGÖL')).toBe('A Belge');
    expect(bodyForDistrict(s, ' nilüfer ')).toBe('A Belge');
    expect(bodyForDistrict(s, 'Kestel')).toBe('');
    expect(bodyForDistrict(s, null)).toBe('');
    expect(bodyForDistrict({ bodies: [], districtBodies: { Nilüfer: 'A Belge' } }, 'Nilüfer')).toBe('');
  });
});
