import { describe, expect, it } from 'vitest';
import { DEFAULT_WORK_HOURS, isWorkingTime, onCallRotationSchema, onCallWeekAt, weekStartOf, workHoursSchema } from './workhours.js';

// İstanbul UTC+3: yerel saat = UTC + 3.
const ist = (local: string) => new Date(`${local}+03:00`);

describe('mesai saatleri', () => {
  it('hafta içi 09:00–19:00 mesai; 19:00 ve hafta sonu mesai dışı', () => {
    expect(isWorkingTime(ist('2026-12-08T09:00'), DEFAULT_WORK_HOURS)).toBe(true); // salı
    expect(isWorkingTime(ist('2026-12-08T18:59'), DEFAULT_WORK_HOURS)).toBe(true);
    expect(isWorkingTime(ist('2026-12-08T19:00'), DEFAULT_WORK_HOURS)).toBe(false);
    expect(isWorkingTime(ist('2026-12-08T08:59'), DEFAULT_WORK_HOURS)).toBe(false);
    expect(isWorkingTime(ist('2026-12-12T11:00'), DEFAULT_WORK_HOURS)).toBe(false); // cumartesi
    expect(isWorkingTime(ist('2026-12-13T11:00'), DEFAULT_WORK_HOURS)).toBe(false); // pazar
  });

  it('"23:59" bitiş günün sonudur: 00:00–23:59 açık günde gece yarısından önceki son dakika da mesai içi', () => {
    const allDay = { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map(() => ({ open: true, start: '00:00', end: '23:59' })) };
    expect(isWorkingTime(ist('2026-12-08T23:59:30'), allDay)).toBe(true);
    expect(isWorkingTime(ist('2026-12-09T00:00'), allDay)).toBe(true);
    const evening = { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map(() => ({ open: true, start: '09:00', end: '23:00' })) };
    expect(isWorkingTime(ist('2026-12-08T23:00'), evening)).toBe(false);
  });

  it('UTC gece yarısına yakın saatler İstanbul gününe göre değerlendirilir', () => {
    // UTC pazartesi 22:30 = İstanbul salı 01:30 → mesai dışı
    expect(isWorkingTime(new Date('2026-12-07T22:30:00Z'), DEFAULT_WORK_HOURS)).toBe(false);
    // UTC 06:30 = İstanbul 09:30 → mesai içi
    expect(isWorkingTime(new Date('2026-12-08T06:30:00Z'), DEFAULT_WORK_HOURS)).toBe(true);
  });

  it('tatil günü tamamen mesai dışı; ayar değişince hesap değişir', () => {
    const cfg = workHoursSchema.parse({ ...DEFAULT_WORK_HOURS, holidays: [{ date: '2026-12-08', name: 'Özel' }] });
    expect(isWorkingTime(ist('2026-12-08T11:00'), cfg)).toBe(false);
    const sat = workHoursSchema.parse({ ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map((d, i) => (i === 5 ? { open: true, start: '09:00', end: '13:00' } : d)) });
    expect(isWorkingTime(ist('2026-12-12T11:00'), sat)).toBe(true);
    expect(isWorkingTime(ist('2026-12-12T13:00'), sat)).toBe(false);
  });

  it('saat farklı yazımlarla girilebilir', () => {
    const days = DEFAULT_WORK_HOURS.days.map((d, i) => (i === 0 ? { open: true, start: '8.30', end: '1730' } : d));
    const r = workHoursSchema.parse({ ...DEFAULT_WORK_HOURS, days, handoverTime: '9:00' });
    expect(r.handoverTime).toBe('09:00');
    expect(r.days[0]).toEqual({ open: true, start: '08:30', end: '17:30' });
    expect(workHoursSchema.safeParse({ ...DEFAULT_WORK_HOURS, handoverTime: '24:00' }).success).toBe(false);
  });

  it('başlangıç bitişten sonra olamaz; aynı tatil iki kez girilemez', () => {
    const days = DEFAULT_WORK_HOURS.days.map((d, i) => (i === 0 ? { open: true, start: '19:00', end: '09:00' } : d));
    expect(workHoursSchema.safeParse({ ...DEFAULT_WORK_HOURS, days }).error?.issues[0]?.message).toBe('errors.time_range');
    // Kapalı günde saatler önemsiz.
    const closed = DEFAULT_WORK_HOURS.days.map((d, i) => (i === 0 ? { open: false, start: '19:00', end: '09:00' } : d));
    expect(workHoursSchema.safeParse({ ...DEFAULT_WORK_HOURS, days: closed }).success).toBe(true);
    const dup = workHoursSchema.safeParse({ ...DEFAULT_WORK_HOURS, holidays: [{ date: '2027-01-01' }, { date: '2027-01-01' }] });
    expect(dup.error?.issues[0]?.message).toBe('errors.duplicate_date');
  });
});

describe('nöbet haftası', () => {
  it('haftanın pazartesisi bulunur', () => {
    expect(weekStartOf('2026-12-08')).toBe('2026-12-07');
    expect(weekStartOf('2026-12-13')).toBe('2026-12-07');
    expect(weekStartOf('2026-12-14')).toBe('2026-12-14');
    expect(weekStartOf('2027-01-01')).toBe('2026-12-28');
  });

  it('pazartesi devir saatinden önce önceki haftanın nöbetidir', () => {
    expect(onCallWeekAt(ist('2026-12-14T03:00'), DEFAULT_WORK_HOURS)).toBe('2026-12-07');
    expect(onCallWeekAt(ist('2026-12-14T08:59'), DEFAULT_WORK_HOURS)).toBe('2026-12-07');
    expect(onCallWeekAt(ist('2026-12-14T09:00'), DEFAULT_WORK_HOURS)).toBe('2026-12-14');
    expect(onCallWeekAt(ist('2026-12-13T23:00'), DEFAULT_WORK_HOURS)).toBe('2026-12-07');
    expect(onCallWeekAt(ist('2026-12-14T08:00'), { handoverTime: '08:00' })).toBe('2026-12-14');
  });

  it('dönüşüm listesi pazartesi ile başlar, aynı kişi iki kez olamaz', () => {
    const id = '01a24bec-774f-7419-837a-10b8daef5ef9';
    expect(onCallRotationSchema.safeParse({ startWeek: '2026-12-14', weeks: 4, userIds: [id] }).success).toBe(true);
    expect(onCallRotationSchema.safeParse({ startWeek: '2026-12-15', weeks: 4, userIds: [id] }).success).toBe(false);
    expect(onCallRotationSchema.safeParse({ startWeek: '2026-12-14', weeks: 4, userIds: [id, id] }).success).toBe(false);
  });
});
