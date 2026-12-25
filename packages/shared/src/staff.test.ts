import { describe, expect, it } from 'vitest';
import {
  anniversaries,
  breakFor,
  computeTimesheet,
  countLeaveDays,
  DEFAULT_STAFF_SETTINGS,
  dueForMonth,
  faultsAfterMaintenance,
  fullYears,
  hasWeeklyRest,
  installmentPlan,
  isInLastDays,
  leaveEntitlement,
  performanceRange,
  rate,
  repeatedFaults,
  splitCollectionCash,
  weeksOverlapping,
  averageMetrics,
} from './staff.js';
import { DEFAULT_WORK_HOURS } from './workhours.js';

const L = DEFAULT_STAFF_SETTINGS.leave;
const A = DEFAULT_STAFF_SETTINGS.attendance;
const at = (iso: string) => new Date(iso);

describe('yıllık izin hakkı (İş Kanunu md. 53, firma ayarı)', () => {
  it('kademeler: 1–5 yıl 14, 6–14 yıl 20, 15+ yıl 26; ilk yıl dolmadan hak yok', () => {
    expect(leaveEntitlement(0, 30, L)).toBe('0.0');
    expect(leaveEntitlement(1, 30, L)).toBe('14.0');
    expect(leaveEntitlement(5, 30, L)).toBe('14.0');
    expect(leaveEntitlement(6, 30, L)).toBe('20.0');
    expect(leaveEntitlement(14, 40, L)).toBe('20.0');
    expect(leaveEntitlement(15, 40, L)).toBe('26.0');
  });

  it('kabul 2: 52 yaşında, 2 yıl kıdem → 14 değil 20 gün; 18 yaş ve altı da en az 20', () => {
    expect(leaveEntitlement(2, 52, L)).toBe('20.0');
    expect(leaveEntitlement(1, 18, L)).toBe('20.0');
    expect(leaveEntitlement(1, 19, L)).toBe('14.0');
    expect(leaveEntitlement(15, 55, L)).toBe('26.0');
  });

  it('kişiye özel ek gün eklenir', () => {
    expect(leaveEntitlement(1, 30, L, '2.5')).toBe('16.5');
  });

  it('kabul 1: kıdem 01.03.2021 → 01.03.2027 yıl dönümünde 6 yıl (20 gün)', () => {
    expect(fullYears('2021-03-01', '2027-03-01')).toBe(6);
    expect(fullYears('2021-03-01', '2027-02-28')).toBe(5);
    expect(anniversaries('2021-03-01', '2027-03-01').at(-1)).toEqual({ years: 6, date: '2027-03-01' });
    expect(leaveEntitlement(6, fullYears('1990-06-15', '2027-03-01'), L)).toBe('20.0');
  });
});

describe('izin günü sayımı', () => {
  const cfg = { ...DEFAULT_WORK_HOURS, holidays: [{ date: '2027-03-08', name: 'Tatil' }] };
  it('kabul 4: cuma–salı, arada hafta sonu ve resmi tatil → 2 iş günü', () => {
    // 2027-03-05 cuma, 03-08 pazartesi tatil, 03-09 salı
    expect(countLeaveDays({ startDate: '2027-03-05', endDate: '2027-03-09' }, cfg)).toBe('2.0');
  });
  it('yarım gün', () => {
    expect(countLeaveDays({ startDate: '2027-03-05', endDate: '2027-03-05', startHalf: true }, cfg)).toBe('0.5');
    expect(countLeaveDays({ startDate: '2027-03-04', endDate: '2027-03-05', endHalf: true }, cfg)).toBe('1.5');
  });
  it('cumartesi ayarı: COUNT her zaman sayar', () => {
    expect(countLeaveDays({ startDate: '2027-03-05', endDate: '2027-03-07' }, cfg, 'COUNT')).toBe('2.0');
    expect(countLeaveDays({ startDate: '2027-03-05', endDate: '2027-03-07' }, cfg, 'WORK_HOURS')).toBe('1.0');
  });
  it('nöbet haftaları', () => {
    expect(weeksOverlapping('2027-03-05', '2027-03-09')).toEqual(['2027-03-01', '2027-03-08']);
  });
});

describe('puantaj', () => {
  it('ara dinlenme kademeleri', () => {
    expect(breakFor(0, 60)).toBe(0);
    expect(breakFor(200, 60)).toBe(15);
    expect(breakFor(400, 60)).toBe(30);
    expect(breakFor(600, 60)).toBe(60);
  });

  it('kabul 11: haftada 49 saat → 4 saat fazla çalışma (haftanın son saatlerine yazılır)', () => {
    // 2026-11-09 pazartesi … 13 cuma: her gün 08:00–18:48 (10s48dk brüt − 60 dk ara = 9s48dk) → 49 saat
    const days = ['09', '10', '11', '12', '13'].map((d) => ({ date: `2026-11-${d}`, checkIn: at(`2026-11-${d}T05:00:00Z`), checkOut: at(`2026-11-${d}T15:48:00Z`) }));
    const r = computeTimesheet('2026-11', days, DEFAULT_WORK_HOURS, A);
    expect(r.summary.workedMinutes).toBe(49 * 60);
    expect(r.summary.overtimeMinutes).toBe(4 * 60);
    expect(r.summary.normalMinutes).toBe(45 * 60);
    const fri = r.days.find((d) => d.date === '2026-11-13')!;
    expect(fri.overtimeMinutes).toBe(240);
    expect(fri.checkIn).toBe('08:00');
    expect(r.days).toHaveLength(30);
  });

  it('kapalı günde çalışma tamamen fazla çalışma, resmi tatil ayrı sütun; 11 saati aşan gün uyarısı', () => {
    const cfg = { ...DEFAULT_WORK_HOURS, holidays: [{ date: '2026-11-02', name: 'x' }] };
    const r = computeTimesheet(
      '2026-11',
      [
        { date: '2026-11-01', checkIn: at('2026-11-01T06:00:00Z'), checkOut: at('2026-11-01T08:00:00Z') },
        { date: '2026-11-02', checkIn: at('2026-11-02T06:00:00Z'), checkOut: at('2026-11-02T08:00:00Z') },
        { date: '2026-11-03', checkIn: at('2026-11-03T04:00:00Z'), checkOut: at('2026-11-03T17:00:00Z'), calloutMinutes: 100 },
      ],
      cfg,
      A,
    );
    expect(r.summary.closedDayMinutes).toBe(105);
    expect(r.summary.holidayMinutes).toBe(105);
    expect(r.summary.calloutMinutes).toBe(100);
    expect(r.days.find((d) => d.date === '2026-11-03')!.warnings).toContain('DAY_OVER_LIMIT');
  });

  it('haftalık 24 saat kesintisiz dinlenme', () => {
    const ws = at('2026-11-09T06:00:00Z');
    const we = at('2026-11-16T06:00:00Z');
    const daily = Array.from({ length: 7 }, (_, i) => ({ start: new Date(ws.getTime() + i * 86_400_000 + 3_600_000), end: new Date(ws.getTime() + i * 86_400_000 + 10 * 3_600_000) }));
    expect(hasWeeklyRest(daily, ws, we)).toBe(false);
    expect(hasWeeklyRest(daily.slice(0, 5), ws, we)).toBe(true);
  });
});

describe('avans ve harcama (float yok)', () => {
  it('kabul 12: 6.000 TL 3 ayda → 2.000 TL taksit', () => {
    const plan = installmentPlan('6000.00', 3, '2027-01');
    expect(plan).toEqual([
      { month: '2027-01', amount: '2000.00' },
      { month: '2027-02', amount: '2000.00' },
      { month: '2027-03', amount: '2000.00' },
    ]);
    expect(dueForMonth(plan, '2027-01', '0.00', '6000.00')).toBe('2000.00');
    expect(dueForMonth(plan, '2027-02', '2000.00', '4000.00')).toBe('2000.00');
    // Ocak işlenmediyse şubatta iki taksit
    expect(dueForMonth(plan, '2027-02', '0.00', '6000.00')).toBe('4000.00');
    expect(dueForMonth(plan, '2026-12', '0.00', '6000.00')).toBe('0.00');
  });
  it('kuruş farkı son taksitte, yıl devri', () => {
    expect(installmentPlan('100.00', 3, '2026-12')).toEqual([
      { month: '2026-12', amount: '33.33' },
      { month: '2027-01', amount: '33.33' },
      { month: '2027-02', amount: '33.34' },
    ]);
  });
  it('kabul 13–14: tahsilat parasından harcama kasadaki kadar düşer, aşan kendi cebinden', () => {
    expect(splitCollectionCash('800.00', '3000.00')).toEqual({ cashPart: '800.00', ownPart: '0.00' });
    expect(splitCollectionCash('800.00', '500.00')).toEqual({ cashPart: '500.00', ownPart: '300.00' });
    expect(splitCollectionCash('800.00', '-10.00')).toEqual({ cashPart: '0.00', ownPart: '800.00' });
  });
});

describe('performans', () => {
  it('kabul 19: 30 gün içinde tekrar eden arıza ("kullanıcı hatası" hariç)', () => {
    const closed = [{ id: 'a', elevatorId: 'e', resolvedAt: at('2027-03-05T10:00:00Z') }];
    const ordinary = [{ id: 'b', elevatorId: 'e', createdAt: at('2027-03-20T10:00:00Z'), cause: 'ORDINARY', status: 'RESOLVED' }];
    expect(repeatedFaults(closed, ordinary, 30)).toEqual(['a']);
    expect(repeatedFaults(closed, ordinary, 7)).toEqual([]);
    expect(repeatedFaults(closed, [{ ...ordinary[0]!, cause: 'USER_ERROR' }], 30)).toEqual([]);
    expect(repeatedFaults(closed, [{ ...ordinary[0]!, status: 'CANCELLED' }], 30)).toEqual([]);
  });

  it('hızlı arama, tek tek karşılaştırmayla aynı sonucu verir; büyük dönemde takılmaz (mimari-09)', () => {
    const day = 86_400_000;
    const start = Date.UTC(2026, 0, 1);
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n;
    const all = Array.from({ length: 400 }, (_, i) => {
      const createdAt = new Date(start + rnd(365) * day);
      return { id: `f${i}`, elevatorId: `e${rnd(25)}`, createdAt, resolvedAt: new Date(createdAt.getTime() + (rnd(5) - 1) * day), cause: rnd(6) ? null : 'USER_ERROR', status: rnd(6) ? 'RESOLVED' : 'CANCELLED' };
    });
    const slow = all
      .filter((c) => all.some((o) => o.id !== c.id && o.elevatorId === c.elevatorId && o.status !== 'CANCELLED' && o.cause !== 'USER_ERROR' && o.createdAt > c.resolvedAt && o.createdAt.getTime() <= c.resolvedAt.getTime() + 7 * day))
      .map((c) => c.id);
    expect(slow.length).toBeGreaterThan(0);
    expect(repeatedFaults(all, all, 7)).toEqual(slow);

    const many = Array.from({ length: 30_000 }, (_, i) => ({ id: `m${i}`, elevatorId: `e${i % 4}`, createdAt: new Date(start + i * 900_000), resolvedAt: new Date(start + i * 900_000), cause: null, status: 'RESOLVED' }));
    const t = performance.now();
    expect(repeatedFaults(many, many, 0.001)).toHaveLength(0);
    expect(performance.now() - t).toBeLessThan(1_000);
  });
  it('bakımdan sonra 7 gün içinde arıza', () => {
    const m = [{ id: 'm', elevatorId: 'e', completedAt: at('2027-03-01T10:00:00Z') }];
    expect(faultsAfterMaintenance(m, [{ elevatorId: 'e', createdAt: at('2027-03-07T10:00:00Z'), status: 'OPEN' }])).toEqual(['m']);
    expect(faultsAfterMaintenance(m, [{ elevatorId: 'e', createdAt: at('2027-03-09T10:00:00Z'), status: 'OPEN' }])).toEqual([]);
  });
  it('oran, son günler, dönem aralığı, isimsiz ortalama', () => {
    expect(rate(1, 3)).toBe(0.333);
    expect(rate(0, 0)).toBeNull();
    expect(isInLastDays('2027-02-24', 5)).toBe(true);
    expect(isInLastDays('2027-02-23', 5)).toBe(false);
    expect(performanceRange('QUARTER', '2027-05')).toEqual({ from: '2027-04-01', to: '2027-06-30', months: ['2027-04', '2027-05', '2027-06'] });
    expect(performanceRange('YEAR', '2027-05').months).toHaveLength(12);
    expect(averageMetrics([{ a: 1, b: null }, { a: 3, b: 2 }])).toEqual({ a: 2, b: 2 });
  });
});
