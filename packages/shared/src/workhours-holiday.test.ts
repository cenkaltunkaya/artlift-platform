import { describe, expect, it } from 'vitest';
import { DEFAULT_WORK_HOURS, isHolidayDate, isWorkingTime, missingFixedHolidays, workHoursSchema } from './workhours.js';

/** Denetim 24.12.2026 (backend-saha-12): sabit resmi tatiller. 1 Ocak 2027 Cuma; hafta içi 09:00–19:00 mesai. */
describe('sabit resmi tatiller', () => {
  const newYearNoon = new Date('2027-01-01T12:00:00+03:00');

  it('ayar kapalıyken (varsayılan) davranış değişmez: listede olmayan 1 Ocak mesai içi sayılır', () => {
    expect(workHoursSchema.parse({ days: DEFAULT_WORK_HOURS.days }).autoNationalHolidays).toBe(false);
    expect(isWorkingTime(newYearNoon, DEFAULT_WORK_HOURS)).toBe(true);
    expect(missingFixedHolidays(2027, DEFAULT_WORK_HOURS).map((h) => h.date)).toEqual(['2027-01-01', '2027-04-23', '2027-05-01', '2027-05-19', '2027-07-15', '2027-08-30', '2027-10-29']);
  });

  it('ayar açıkken sabit resmi tatiller her yıl kendiliğinden mesai dışıdır', () => {
    const cfg = { ...DEFAULT_WORK_HOURS, autoNationalHolidays: true };
    expect(isWorkingTime(newYearNoon, cfg)).toBe(false);
    expect(isWorkingTime(new Date('2028-10-29T12:00:00+03:00'), cfg)).toBe(false);
    // Tatil olmayan iş günü etkilenmez.
    expect(isWorkingTime(new Date('2027-01-04T12:00:00+03:00'), cfg)).toBe(true);
    expect(missingFixedHolidays(2027, cfg)).toEqual([]);
    expect(isHolidayDate('2027-05-19', cfg)).toBe(true);
  });

  it('listeye elle yazılan tatil eksik sayılmaz', () => {
    const cfg = { ...DEFAULT_WORK_HOURS, holidays: [{ date: '2027-01-01', name: 'Yılbaşı' }] };
    expect(isWorkingTime(newYearNoon, cfg)).toBe(false);
    expect(missingFixedHolidays(2027, cfg)).toHaveLength(6);
  });
});
