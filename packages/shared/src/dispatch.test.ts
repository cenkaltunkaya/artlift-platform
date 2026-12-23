import { describe, expect, it } from 'vitest';
import { dispatchBoardSchema, dispatchFaultStage, istanbulDayBounds, nameInitials, sortDispatchFaults } from './dispatch.js';

describe('Ar-Ge tur 10: dağıtım panosu yardımcıları', () => {
  it('aşama: havuzda / atandı / yolda / sahada; kapalıda yok', () => {
    expect(dispatchFaultStage({ status: 'OPEN' })).toBe('POOL');
    expect(dispatchFaultStage({ status: 'ASSIGNED' })).toBe('ASSIGNED');
    expect(dispatchFaultStage({ status: 'ASSIGNED', departedAt: '2026-12-22T08:00:00Z' })).toBe('EN_ROUTE');
    expect(dispatchFaultStage({ status: 'IN_PROGRESS' })).toBe('ON_SITE');
    expect(dispatchFaultStage({ status: 'RESOLVED' })).toBeNull();
    expect(dispatchFaultStage({ status: 'CANCELLED' })).toBeNull();
  });

  it('sıra: mahsur > acil > normal; aynı öncelikte havuzdaki önce, sonra en eski', () => {
    const rows = [
      { id: 'a', trapped: false, urgent: false, status: 'OPEN', createdAt: '2026-12-22T06:00:00Z' },
      { id: 'b', trapped: false, urgent: true, status: 'ASSIGNED', createdAt: '2026-12-22T05:00:00Z' },
      { id: 'c', trapped: true, urgent: false, status: 'ASSIGNED', createdAt: '2026-12-22T07:00:00Z' },
      { id: 'd', trapped: false, urgent: false, status: 'ASSIGNED', createdAt: '2026-12-22T04:00:00Z' },
      { id: 'e', trapped: true, urgent: true, status: 'OPEN', createdAt: '2026-12-22T08:00:00Z' },
      { id: 'f', trapped: false, urgent: false, status: 'OPEN', createdAt: '2026-12-22T05:30:00Z' },
    ];
    expect(sortDispatchFaults(rows).map((r) => r.id)).toEqual(['e', 'c', 'b', 'f', 'a', 'd']);
    expect(rows[0]!.id).toBe('a');
  });

  it('gün sınırı Türkiye saatiyle', () => {
    const { start, end } = istanbulDayBounds('2026-12-22');
    expect(start.toISOString()).toBe('2026-12-21T21:00:00.000Z');
    expect(end.toISOString()).toBe('2026-12-22T21:00:00.000Z');
  });

  it('tarih süzgeci: boş olabilir, geçersiz gün reddedilir', () => {
    expect(dispatchBoardSchema.parse({})).toEqual({});
    expect(dispatchBoardSchema.parse({ date: '2026-12-22' })).toEqual({ date: '2026-12-22' });
    expect(dispatchBoardSchema.safeParse({ date: '2026-02-30' }).success).toBe(false);
    expect(dispatchBoardSchema.safeParse({ date: '22.12.2026' }).success).toBe(false);
  });

  it('baş harfler', () => {
    expect(nameInitials('Ali', 'Yılmaz')).toBe('AY');
    expect(nameInitials('ismail', 'Kaya Demir')).toBe('İD');
  });
});
