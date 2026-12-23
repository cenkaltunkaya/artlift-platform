import { describe, expect, it } from 'vitest';
import { CALENDAR_MAX_DAYS, calendarQuerySchema, calendarDayCount, eachDay, monthGrid } from './calendar.js';

describe('Ar-Ge tur 11: takvim yardımcıları', () => {
  it('gün sayısı iki uç dahil; aralık en çok 62 gün, ters aralık ve geçersiz gün reddedilir', () => {
    expect(calendarDayCount('2026-12-01', '2026-12-31')).toBe(31);
    expect(calendarQuerySchema.safeParse({ from: '2026-12-01', to: '2027-01-31' }).success).toBe(true); // 62 gün
    expect(calendarDayCount('2026-12-01', '2027-01-31')).toBe(CALENDAR_MAX_DAYS);
    expect(calendarQuerySchema.safeParse({ from: '2026-12-01', to: '2027-02-01' }).success).toBe(false);
    expect(calendarQuerySchema.safeParse({ from: '2026-12-10', to: '2026-12-09' }).success).toBe(false);
    expect(calendarQuerySchema.safeParse({ from: '2026-02-30', to: '2026-03-01' }).success).toBe(false);
  });

  it('ay ızgarası pazartesiden pazara, tam haftalar', () => {
    const g = monthGrid('2026-12');
    expect(g.from).toBe('2026-11-30');
    expect(g.to).toBe('2027-01-03');
    expect(g.weeks).toHaveLength(5);
    expect(g.weeks.every((w) => w.length === 7)).toBe(true);
    expect(monthGrid('2027-02').weeks.length).toBeGreaterThanOrEqual(4);
    expect(eachDay('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  });
});
