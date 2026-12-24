import { describe, expect, it } from 'vitest';
import { attendancePrompt, DEFAULT_WORK_HOURS, personalWorkHours, shiftOn, staffWorkHoursSchema } from './workhours.js';

const hm = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
const base = { endTime: '19:00', checkedIn: false, startedToday: false, onLeave: false, carriedOver: false };
const shift = { start: '08:00', end: '17:00' };

describe('ana sayfa "Günü başlat / bitir" hatırlatması', () => {
  it('sabah mesai başlangıcına 15 dk kala çıkar, daha önce çıkmaz', () => {
    expect(attendancePrompt({ ...base, shift, minutes: hm('07:44') })).toBeNull();
    expect(attendancePrompt({ ...base, shift, minutes: hm('07:45') })).toBe('start');
    expect(attendancePrompt({ ...base, shift, minutes: hm('12:00') })).toBe('start');
    expect(attendancePrompt({ ...base, shift, minutes: hm('17:00') })).toBeNull();
  });

  it('gün başlatılınca kaybolur; bitişe 15 dk kala "Günü bitir" çıkar ve basılana kadar kalır', () => {
    const working = { ...base, shift, checkedIn: true, startedToday: true };
    expect(attendancePrompt({ ...working, minutes: hm('09:00') })).toBeNull();
    expect(attendancePrompt({ ...working, minutes: hm('16:44') })).toBeNull();
    expect(attendancePrompt({ ...working, minutes: hm('16:45') })).toBe('end');
    expect(attendancePrompt({ ...working, minutes: hm('23:30') })).toBe('end');
  });

  it('gün bitince ikisi de görünmez', () => {
    expect(attendancePrompt({ ...base, shift, startedToday: true, minutes: hm('18:00') })).toBeNull();
  });

  it('gece yarısını geçen açık gün: "Günü bitir" hemen görünür', () => {
    expect(attendancePrompt({ ...base, shift, checkedIn: true, carriedOver: true, minutes: hm('01:00') })).toBe('end');
  });

  it('kapalı gün, tatil ve izinli günde sabah hatırlatması yok; kapalı günde çalışılırsa bitiş yedek saatle', () => {
    expect(attendancePrompt({ ...base, shift: null, minutes: hm('09:00') })).toBeNull();
    expect(attendancePrompt({ ...base, shift, onLeave: true, minutes: hm('09:00') })).toBeNull();
    expect(attendancePrompt({ ...base, shift: null, checkedIn: true, startedToday: true, minutes: hm('18:44') })).toBeNull();
    expect(attendancePrompt({ ...base, shift: null, checkedIn: true, startedToday: true, minutes: hm('18:45') })).toBe('end');
  });
});

describe('personele özel mesai saati', () => {
  it('kişinin saati firmanın açık günlerine uygulanır; kapalı gün ve tatil firmadan gelir', () => {
    const wh = personalWorkHours({ ...DEFAULT_WORK_HOURS, holidays: [{ date: '2026-12-31', name: '' }] }, { start: '08:00', end: '17:00' });
    expect(shiftOn(wh, '2026-12-24')).toEqual({ start: '08:00', end: '17:00' }); // perşembe
    expect(shiftOn(wh, '2026-12-26')).toBeNull(); // cumartesi
    expect(shiftOn(wh, '2026-12-31')).toBeNull(); // tatil
    expect(personalWorkHours(DEFAULT_WORK_HOURS, { start: null, end: null })).toBe(DEFAULT_WORK_HOURS);
  });

  it('şema: ikisi birlikte boş ya da dolu, başlangıç bitişten önce', () => {
    expect(staffWorkHoursSchema.safeParse({ start: '9.00', end: '18:00' }).data).toEqual({ start: '09:00', end: '18:00' });
    expect(staffWorkHoursSchema.safeParse({ start: null, end: null }).success).toBe(true);
    expect(staffWorkHoursSchema.safeParse({ start: '09:00', end: null }).success).toBe(false);
    expect(staffWorkHoursSchema.safeParse({ start: '18:00', end: '09:00' }).success).toBe(false);
  });
});
