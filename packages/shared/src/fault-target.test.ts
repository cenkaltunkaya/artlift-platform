import { describe, expect, it } from 'vitest';
import { activePostponement, canPostponeFault, faultSettingsSchema, postponePresets, postponeRange } from './fault.js';
import { clockOffsetFromDateHeader, DEFAULT_FAULT_TARGETS, faultTargetMinutes, faultTargetStart, faultTargetStatus, faultTargetsSchema, faultTargetTier, splitMinutes } from './fault-target.js';
import { notificationCategory } from './messaging.js';

const T = DEFAULT_FAULT_TARGETS;
const at = (iso: string) => new Date(iso);

describe('Arıza hedef süresi (Ar-Ge tur 8)', () => {
  it('öncelik: mahsur > acil > normal; varsayılanlar 30 dk / 2 sa / 8 sa', () => {
    expect(faultTargetTier({ trapped: true, urgent: true })).toBe('TRAPPED');
    expect(faultTargetTier({ trapped: false, urgent: true })).toBe('URGENT');
    expect(faultTargetTier({ trapped: false })).toBe('NORMAL');
    expect(faultTargetMinutes({ trapped: true }, T)).toBe(30);
    expect(faultTargetMinutes({ trapped: false, urgent: true }, T)).toBe(120);
    expect(faultTargetMinutes({ trapped: false, urgent: false }, T)).toBe(480);
    expect(faultTargetsSchema.parse({})).toEqual(T);
    // Eski kayıtta "targets" yok: varsayılan gelir.
    expect(faultSettingsSchema.parse({}).targets).toEqual(T);
    expect(faultTargetsSchema.safeParse({ trappedMinutes: 2 }).success).toBe(false);
  });

  it('varılmamış arıza: kalan süre ve gecikme (tam dakika)', () => {
    const f = { status: 'OPEN', createdAt: '2026-12-22T10:00:00Z', arrivedAt: null };
    expect(faultTargetStatus(f, 30, at('2026-12-22T10:00:00Z'))).toMatchObject({ state: 'REMAINING', minutes: 30 });
    expect(faultTargetStatus(f, 30, at('2026-12-22T10:17:30Z'))).toMatchObject({ state: 'REMAINING', minutes: 13 });
    expect(faultTargetStatus(f, 30, at('2026-12-22T10:29:59Z'))).toMatchObject({ state: 'REMAINING', minutes: 1 });
    expect(faultTargetStatus(f, 30, at('2026-12-22T10:30:00Z'))).toMatchObject({ state: 'OVERDUE', minutes: 1 });
    expect(faultTargetStatus(f, 30, at('2026-12-22T10:42:10Z'))).toMatchObject({ state: 'OVERDUE', minutes: 12 });
    expect(faultTargetStatus(f, 30, Date.parse('2026-12-22T10:42:10Z'))?.dueAt).toBe(Date.parse('2026-12-22T10:30:00Z'));
  });

  it('mesai dışı ve gece yok sayılmaz: duvar saatiyle sayılır', () => {
    // Cuma 23:00 (Türkiye) açılan normal arıza (8 sa) cumartesi 07:00'de hedefi doldurur.
    const f = { status: 'ASSIGNED', createdAt: '2026-12-25T20:00:00Z', arrivedAt: null };
    expect(faultTargetStatus(f, 480, at('2026-12-26T03:59:00Z'))).toMatchObject({ state: 'REMAINING', minutes: 1 });
    expect(faultTargetStatus(f, 480, at('2026-12-26T05:00:00Z'))).toMatchObject({ state: 'OVERDUE', minutes: 60 });
  });

  it('varıldıysa hedefte / N dk geç vardı (şimdiki saatten bağımsız)', () => {
    const base = { status: 'IN_PROGRESS', createdAt: '2026-12-22T10:00:00Z' };
    expect(faultTargetStatus({ ...base, arrivedAt: '2026-12-22T10:30:00Z' }, 30, at('2027-01-01T00:00:00Z'))).toMatchObject({ state: 'ON_TIME', minutes: 0 });
    expect(faultTargetStatus({ ...base, arrivedAt: '2026-12-22T10:38:20Z' }, 30, at('2027-01-01T00:00:00Z'))).toMatchObject({ state: 'LATE', minutes: 9 });
    expect(faultTargetStatus({ ...base, status: 'RESOLVED', arrivedAt: '2026-12-22T10:10:00Z' }, 30, Date.now())).toMatchObject({ state: 'ON_TIME' });
  });

  it('iptal, varışsız kapatma ve hedefsiz kayıtta durum yok', () => {
    const f = { createdAt: '2026-12-22T10:00:00Z', arrivedAt: null };
    expect(faultTargetStatus({ ...f, status: 'CANCELLED' }, 30, Date.now())).toBeNull();
    expect(faultTargetStatus({ ...f, status: 'RESOLVED' }, 30, Date.now())).toBeNull();
    expect(faultTargetStatus({ ...f, status: 'OPEN' }, undefined, Date.now())).toBeNull();
    expect(faultTargetStatus({ ...f, status: 'OPEN' }, 0, Date.now())).toBeNull();
  });

  it('gösterim ve sunucu saati farkı', () => {
    expect(splitMinutes(80)).toEqual({ hours: 1, minutes: 20 });
    expect(splitMinutes(45)).toEqual({ hours: 0, minutes: 45 });
    const received = Date.parse('2026-12-22T10:00:00Z');
    expect(clockOffsetFromDateHeader('Tue, 22 Dec 2026 10:05:00 GMT', received)).toBe(5 * 60_000 + 500);
    expect(clockOffsetFromDateHeader(null, received)).toBeNull();
    expect(clockOffsetFromDateHeader('bozuk', received)).toBeNull();
  });

  it('bildirim kategorisi kendi başına kapatılabilir', () => {
    expect(notificationCategory('fault.overdue')).toBe('FAULT_OVERDUE');
  });
});

describe('erteleme (23.12.2026)', () => {
  const f = { status: 'ASSIGNED', createdAt: '2026-12-22T10:00:00Z', arrivedAt: null, postponedUntil: '2026-12-27' };
  it('ertelenen günün 09:00\'ına kadar durum yok; sonra süre o andan sayılır', () => {
    expect(faultTargetStart(f)).toBe(Date.parse('2026-12-27T06:00:00Z'));
    expect(faultTargetStatus(f, 480, Date.parse('2026-12-26T12:00:00Z'))).toBeNull();
    expect(faultTargetStatus(f, 480, Date.parse('2026-12-27T07:00:00Z'))).toMatchObject({ state: 'REMAINING', minutes: 420 });
    expect(faultTargetStatus(f, 480, Date.parse('2026-12-27T14:05:00Z'))).toMatchObject({ state: 'OVERDUE', minutes: 5 });
    // Prisma Date değeri de kabul edilir.
    expect(faultTargetStart({ ...f, postponedUntil: new Date('2026-12-27T00:00:00Z') })).toBe(Date.parse('2026-12-27T06:00:00Z'));
  });
  it('ertelenen günden önce varılırsa hedefte sayılır', () => {
    expect(faultTargetStatus({ ...f, arrivedAt: '2026-12-24T10:00:00Z' }, 480, Date.now())).toMatchObject({ state: 'ON_TIME' });
  });
  it('rozet yalnız açık/atanmış arızada ve gün geçmediyse; mahsur ertelenmez', () => {
    expect(activePostponement(f, '2026-12-27')).toBe('2026-12-27');
    expect(activePostponement(f, '2026-12-28')).toBeNull();
    expect(activePostponement({ ...f, status: 'IN_PROGRESS' }, '2026-12-23')).toBeNull();
    expect(canPostponeFault({ status: 'OPEN', trapped: true })).toBe(false);
    expect(canPostponeFault({ status: 'IN_PROGRESS', trapped: false })).toBe(false);
    expect(postponeRange('2026-12-23')).toEqual({ min: '2026-12-24', max: '2027-03-23' });
    // 23.12.2026 Çarşamba → gelecek hafta = 28.12 Pazartesi
    expect(postponePresets('2026-12-23')).toEqual({ tomorrow: '2026-12-24', thisWeek: '2026-12-25', weekend: '2026-12-26', nextWeek: '2026-12-28' });
    // Cuma: "bu hafta içinde" yok; cumartesi/pazar: "bu hafta sonu" da yok.
    expect(postponePresets('2026-12-25')).toEqual({ tomorrow: '2026-12-26', thisWeek: null, weekend: '2026-12-26', nextWeek: '2026-12-28' });
    expect(postponePresets('2026-12-27')).toEqual({ tomorrow: '2026-12-28', thisWeek: null, weekend: null, nextWeek: '2026-12-28' });
  });
});
