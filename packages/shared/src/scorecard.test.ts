import { describe, expect, it } from 'vitest';
import { DEFAULT_FAULT_TARGETS } from './fault-target.js';
import { downtimeIntervals, elevatorScorecard, scorecardRange, sumScorecards, unionLength, type ScorecardFault } from './scorecard.js';

const H = 3_600_000;
const base = Date.parse('2026-03-01T00:00:00+03:00');
const f = (o: Partial<ScorecardFault>): ScorecardFault => ({
  status: 'RESOLVED', trapped: false, urgent: false, cause: 'ORDINARY', createdAt: base, arrivedAt: null, resolvedAt: null,
  runState: 'WORKING', priorRunState: null, officeClosed: false, signed: false, photo: false, ...o,
});

describe('karne dönemi', () => {
  it('son 12 ay / son 3 ay bu ay dahil takvim ayı; bu yıl 1 Ocak', () => {
    expect(scorecardRange('12m', '2026-12-22')).toEqual({ from: '2026-01-01', to: '2026-12-22' });
    expect(scorecardRange('3m', '2026-02-10')).toEqual({ from: '2025-12-01', to: '2026-02-10' });
    expect(scorecardRange('ytd', '2026-12-22')).toEqual({ from: '2026-01-01', to: '2026-12-22' });
  });
});

describe('servis dışı süre', () => {
  it('çakışan aralıklar bir kez sayılır, dönem dışına taşan kırpılır', () => {
    expect(unionLength([[0, 10], [5, 15], [20, 30], [-5, 2]], 0, 25)).toBe(20);
  });
  it('çalışırken açılıp çalışır kapanan arıza servis dışı sayılmaz; mahsur ve "çalışmıyor" açılış sayılır', () => {
    const list = [
      f({ createdAt: base, resolvedAt: base + 2 * H }),
      f({ createdAt: base + 10 * H, resolvedAt: base + 11 * H, trapped: true }),
      f({ createdAt: base + 20 * H, resolvedAt: base + 23 * H, priorRunState: 'WORKING' }),
    ];
    expect(downtimeIntervals(list, 'WORKING', base + 100 * H)).toEqual([[base + 10 * H, base + 11 * H], [base + 20 * H, base + 23 * H]]);
  });
  it('"çalışmıyor" kapanış sonraki "çalışıyor" kapanışa kadar sürer; yoksa ve asansör hâlâ duruyorsa şimdiye', () => {
    const a = f({ createdAt: base, resolvedAt: base + H, runState: 'NOT_WORKING' });
    const b = f({ createdAt: base + 5 * H, resolvedAt: base + 8 * H });
    expect(downtimeIntervals([a, b], 'WORKING', base + 50 * H)).toEqual([[base, base + 8 * H]]);
    expect(downtimeIntervals([a], 'NOT_WORKING', base + 50 * H)).toEqual([[base, base + 50 * H]]);
    expect(downtimeIntervals([a], 'WORKING', base + 50 * H)).toEqual([[base, base + H]]);
  });
});

describe('asansör karnesi', () => {
  it('varış, hedef, bakım zamanında ve form oranları', () => {
    const now = Date.parse('2026-04-15T12:00:00+03:00');
    const m = elevatorScorecard({
      elevatorCreatedAt: '2025-01-01T00:00:00Z', runState: 'WORKING', start: base, end: Date.parse('2026-05-01T00:00:00+03:00'), now,
      targets: { ...DEFAULT_FAULT_TARGETS },
      faults: [
        f({ trapped: true, createdAt: base, arrivedAt: base + 20 * 60_000, resolvedAt: base + H, signed: true, photo: true }),
        f({ createdAt: base + 24 * H, arrivedAt: base + 34 * H, resolvedAt: base + 35 * H }),
        f({ createdAt: base + 48 * H, resolvedAt: base + 49 * H, officeClosed: true, cause: 'USER_ERROR' }),
        f({ createdAt: base - 24 * H, arrivedAt: base - 23 * H, resolvedAt: base - 22 * H }),
      ],
      maintenances: [
        { period: '2026-03-01', status: 'COMPLETED', completedAt: '2026-03-31T20:30:00Z', signed: true, photo: false },
        { period: '2026-04-01', status: 'PLANNED', completedAt: null, signed: false, photo: false },
        { period: '2026-03-01', status: 'COMPLETED', completedAt: '2026-04-02T10:00:00Z', signed: false, photo: false },
      ],
    });
    expect(m.faults).toBe(2);
    expect(m.userErrorFaults).toBe(1);
    expect(m.arrivals).toBe(2);
    expect(m.avgArrivalMinutes).toBe(310);
    expect(m.avgTrappedArrivalMinutes).toBe(20);
    expect([m.targetMeasured, m.targetOnTime, m.targetPercent]).toEqual([2, 1, 50]);
    // 31.03 23:30 Türkiye: kendi ayında; 02.04: geç. Nisan bekliyor.
    expect([m.maintenanceOnTime, m.maintenanceLate, m.maintenanceMissed, m.maintenancePending]).toEqual([1, 1, 0, 1]);
    expect(m.maintenanceOnTimePercent).toBe(50);
    expect([m.forms, m.signedForms, m.photoForms]).toEqual([4, 2, 1]);
    expect(m.downtimeMinutes).toBe(60);
    const total = sumScorecards([m, m]);
    expect(total.downtimeMinutes).toBe(120);
    expect(total.avgArrivalMinutes).toBe(310);
    expect(total.uptimePercent).toBe(m.uptimePercent);
  });
});

describe('karne: memnuniyet anketi (Ar-Ge tur 11)', () => {
  it('dönemde açılan arızaların yanıtlanmış anketleri: sayı ve ortalama; toplamda yeniden hesaplanır', () => {
    const now = Date.parse('2026-04-15T12:00:00+03:00');
    const input = (ratings: (number | null)[]) =>
      elevatorScorecard({
        elevatorCreatedAt: '2025-01-01T00:00:00Z', runState: 'WORKING', start: base, end: Date.parse('2026-05-01T00:00:00+03:00'), now,
        targets: { ...DEFAULT_FAULT_TARGETS },
        faults: [
          ...ratings.map((r, i) => f({ createdAt: base + i * H, arrivedAt: base + i * H + 60_000, resolvedAt: base + i * H + 120_000, surveyRating: r })),
          // Dönem öncesi arızanın anketi girmez.
          f({ createdAt: base - 24 * H, arrivedAt: base - 23 * H, resolvedAt: base - 22 * H, surveyRating: 1 }),
        ],
        maintenances: [],
      });
    const a = input([5, 4, null]);
    expect([a.surveyResponses, a.avgSurveyRating]).toEqual([2, 4.5]);
    const b = input([2]);
    expect([b.surveyResponses, b.avgSurveyRating]).toEqual([1, 2]);
    const total = sumScorecards([a, b]);
    expect([total.surveyResponses, total.avgSurveyRating]).toEqual([3, 3.7]);
    expect(input([]).avgSurveyRating).toBeNull();
  });
  it('ekran-portal-09: sisteme gireli 30 gün olmamış asansörde çalışma oranı yazılmaz; toplam yalnız yeterli veriden', () => {
    const now = Date.parse('2026-04-15T12:00:00+03:00');
    const mk = (createdAt: string) =>
      elevatorScorecard({
        elevatorCreatedAt: createdAt, runState: 'WORKING', start: base, end: Date.parse('2026-05-01T00:00:00+03:00'), now,
        targets: { ...DEFAULT_FAULT_TARGETS },
        // Bugün açılıp 1 saat süren, asansörü durduran arıza.
        faults: [f({ trapped: true, createdAt: now - 2 * H, arrivedAt: now - 1.5 * H, resolvedAt: now - H })],
        maintenances: [],
      });
    const young = mk('2026-04-15T06:00:00+03:00');
    expect(young.uptimeInsufficient).toBe(true);
    expect(young.uptimePercent).toBeNull();
    expect(young.downtimeMinutes).toBe(60);
    const old = mk('2025-01-01T00:00:00Z');
    expect(old.uptimeInsufficient).toBe(false);
    expect(old.uptimePercent).toBeGreaterThan(99);
    const total = sumScorecards([young, old]);
    expect(total.uptimeInsufficient).toBe(false);
    expect(total.uptimePercent).toBe(old.uptimePercent);
    expect(sumScorecards([young]).uptimePercent).toBeNull();
    expect(sumScorecards([young]).uptimeInsufficient).toBe(true);
  });
});
