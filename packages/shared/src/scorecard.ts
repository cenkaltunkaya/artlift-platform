import { z } from 'zod';
import { addMonths } from './fault-parts.js';
import { faultTargetMinutes, faultTargetStatus, type FaultTargets } from './fault-target.js';

/**
 * Ar-Ge tur 9 — müşteriye performans karnesi. Saf hesap: sunucu (panel, portal, PDF) aynı fonksiyonu kullanır.
 * Tanımlar docs/01-gereksinimler.md "Ar-Ge tur 9 (yönetim özeti)" altındaki "Karne:" maddelerindedir.
 * Karnede para, maliyet, kâr, iç not ve teknisyen bilgisi yoktur.
 */

/** Dönem: son 12 ay (varsayılan) / son 3 ay / bu yıl. Hepsi bugün biter. */
export const SCORECARD_PERIODS = ['12m', '3m', 'ytd'] as const;
export type ScorecardPeriod = (typeof SCORECARD_PERIODS)[number];

export const scorecardQuerySchema = z.object({ period: z.enum(SCORECARD_PERIODS).default('12m') });
export const portalScorecardQuerySchema = scorecardQuerySchema.extend({ customerId: z.uuid().optional() });

/**
 * Dönemin Türkiye günü olarak başı ve sonu (ikisi dahil). Bakım ay ay sayıldığı için dönem ay başında başlar:
 * "Son 12 ay" bu ay dahil geriye 12 takvim ayı (ör. 22.12.2026 → 01.01.2026–22.12.2026), "Son 3 ay" bu ay dahil
 * 3 takvim ayı, "Bu yıl" 1 Ocak → bugün.
 */
export function scorecardRange(period: ScorecardPeriod, today: string): { from: string; to: string } {
  const monthStart = `${today.slice(0, 7)}-01`;
  switch (period) {
    case '12m':
      return { from: addMonths(monthStart, -11), to: today };
    case '3m':
      return { from: addMonths(monthStart, -2), to: today };
    case 'ytd':
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
  }
}

/** Yüzde (bir ondalık); payda 0 ise null ("—"). Gösterim içindir, para değildir. */
export const scorecardPercent = (n: number, d: number): number | null => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);

type T = Date | string | number;
const ms = (v: T) => (typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : v.getTime());
const STOPPED = new Set(['NOT_WORKING', 'WAITING_PARTS']);

export type ScorecardFault = {
  status: string;
  trapped: boolean;
  urgent: boolean;
  cause: string | null;
  createdAt: T;
  arrivedAt: T | null;
  resolvedAt: T | null;
  /** 23.12.2026: ertelenen gün (hedef süre o günün 09:00'ından sayılır) */
  postponedUntil?: string | Date | null;
  /** Kapanışta seçilen çalışma durumu */
  runState: string | null;
  /** Arıza asansörü "Çalışmıyor" yaparak açıldıysa önceki durum (dolu = açılışta durduruldu) */
  priorRunState: string | null;
  /** Ofisten "Arızayı gider" ile kapatıldı (sahada form yok) */
  officeClosed: boolean;
  signed: boolean;
  photo: boolean;
  /** Ar-Ge tur 11: yanıtlanmış memnuniyet anketinin puanı (1–5); anket yoksa / yanıtlanmadıysa boş. */
  surveyRating?: number | null;
};

export type ScorecardMaintenance = {
  /** Ayın ilk günü (YYYY-MM-DD) */
  period: string;
  status: string;
  completedAt: T | null;
  signed: boolean;
  photo: boolean;
};

export type ScorecardInput = {
  /** Asansörün sisteme giriş anı: izlenen süre bundan önce başlamaz */
  elevatorCreatedAt: T;
  /** Asansörün şu anki çalışma durumu */
  runState: string;
  /** İptal edilenler ve silinenler hariç, dönem sonundan önce açılmış tüm arızalar */
  faults: ScorecardFault[];
  /** Silinenler hariç, dönemin aylarına ait bakım kayıtları */
  maintenances: ScorecardMaintenance[];
  /** Dönem başı (dahil) ve sonu (hariç) */
  start: T;
  end: T;
  /** Sunucu saati; dönem sonu bundan sonraysa ölçüm burada biter */
  now: T;
  targets: FaultTargets;
};

export type ScorecardMetrics = {
  /** İzlenen süre ve servis dışı süre (dakika) */
  monitoredMinutes: number;
  downtimeMinutes: number;
  uptimePercent: number | null;
  /** Asansör sisteme gireli 30 günden az: çalışma oranı yanıltıcı olacağı için yazılmaz (ekran-portal-09). Toplamda: hiçbir asansörde yeterli veri yok. */
  uptimeInsufficient: boolean;
  /** Toplamada çalışma oranına giren (yeterli verisi olan asansörlerin) izlenen ve servis dışı süresi */
  uptimeMonitoredMinutes: number;
  uptimeDowntimeMinutes: number;
  /** Dönemde açılan arızalar (kullanıcı hatası hariç) ve ayrıca kullanıcı hatası */
  faults: number;
  userErrorFaults: number;
  trappedFaults: number;
  /** Sahaya varılan arıza sayısı ve ortalama varış (dk) */
  arrivals: number;
  avgArrivalMinutes: number | null;
  /** Hedefe göre ölçülen (varılmış ya da hedefi geçmiş açık) ve hedef içinde varılan */
  targetMeasured: number;
  targetOnTime: number;
  targetPercent: number | null;
  /** Mahsur kalma: varılan arıza ve ortalama kurtarma (varış) süresi */
  trappedArrivals: number;
  avgTrappedArrivalMinutes: number | null;
  /** Bakım: süresi dolmuş aylar (zamanında + geç + yapılmadı), bu ay bekleyen ayrıca */
  maintenanceDue: number;
  maintenanceOnTime: number;
  maintenanceLate: number;
  maintenanceMissed: number;
  maintenancePending: number;
  maintenanceOnTimePercent: number | null;
  /** Saha formları: tamamlanan bakım + sahada kapatılan arıza */
  forms: number;
  signedForms: number;
  photoForms: number;
  signedPercent: number | null;
  photoPercent: number | null;
  /** Ar-Ge tur 11: dönemde açılan arızaların yanıtlanmış memnuniyet anketleri ve ortalama puan (1 ondalık) */
  surveyResponses: number;
  avgSurveyRating: number | null;
  /** Toplamada ortalamayı doğru almak için (yanıtta da döner) */
  arrivalMinutesSum: number;
  trappedArrivalMinutesSum: number;
  surveyRatingSum: number;
};

/** Ortalama puan, bir ondalık (yanıt yoksa boş). */
export const surveyAverage = (sum: number, n: number): number | null => (n > 0 ? Math.round((sum / n) * 10) / 10 : null);

/** Türkiye ayının bitişi (sonraki ayın ilk anı). */
const monthEnd = (period: string) => Date.parse(`${addMonths(`${period.slice(0, 7)}-01`, 1)}T00:00:00+03:00`);

/** Aralıkların birleşiminin [lo, hi) içindeki uzunluğu (ms). */
export function unionLength(intervals: [number, number][], lo: number, hi: number): number {
  const xs = intervals
    .map(([a, b]) => [Math.max(a, lo), Math.min(b, hi)] as [number, number])
    .filter(([a, b]) => b > a)
    .sort((p, q) => p[0] - q[0]);
  let total = 0;
  let cur: [number, number] | null = null;
  for (const x of xs) {
    if (!cur || x[0] > cur[1]) {
      if (cur) total += cur[1] - cur[0];
      cur = [x[0], x[1]];
    } else cur[1] = Math.max(cur[1], x[1]);
  }
  if (cur) total += cur[1] - cur[0];
  return total;
}

/**
 * Servis dışı aralıkları (yaklaşık; asansör durum geçmişi tutulmadığı için arızalardan çıkarılır). Bir arıza asansörü
 * durdurmuş sayılır: mahsur kalma varsa, açılırken "Çalışmıyor" yapıldıysa, kapanışta "Çalışmıyor/Parça bekliyor"
 * seçildiyse ya da hâlâ açıkken asansör şu an çalışmıyorsa. Aralık açılışta başlar; açık arızada şimdiye, "Çalışıyor"
 * kapanışta kapanış anına, "Çalışmıyor" kapanışta aynı asansörün sonraki "Çalışıyor" kapanışına (yoksa ve asansör hâlâ
 * çalışmıyorsa şimdiye; asansör çalışıyorsa kapanış anına) kadar sürer.
 */
export function downtimeIntervals(faults: ScorecardFault[], currentRunState: string, now: number): [number, number][] {
  const workingCloses = faults
    .filter((f) => f.status === 'RESOLVED' && f.resolvedAt && !STOPPED.has(f.runState ?? 'WORKING'))
    .map((f) => ms(f.resolvedAt!))
    .sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (const f of faults) {
    if (f.status === 'CANCELLED') continue;
    const open = f.status !== 'RESOLVED' || !f.resolvedAt;
    const closedDown = !open && STOPPED.has(f.runState ?? '');
    const stopped = f.trapped || !!f.priorRunState || closedDown || (open && currentRunState !== 'WORKING');
    if (!stopped) continue;
    const from = ms(f.createdAt);
    let to: number;
    if (open) to = now;
    else if (!closedDown) to = ms(f.resolvedAt!);
    else {
      const closed = ms(f.resolvedAt!);
      const next = workingCloses.find((x) => x > closed);
      to = next ?? (currentRunState !== 'WORKING' ? now : closed);
    }
    if (to > from) out.push([from, to]);
  }
  return out;
}

const minutes = (msv: number) => Math.round(msv / 60_000);

/** Çalışma oranı iki ondalıkla; servis dışı süre varken %100 yazılmaz (en çok %99,99). */
export function uptimePercent(downtime: number, monitored: number): number | null {
  if (monitored <= 0) return null;
  const v = Math.round((1 - downtime / monitored) * 10_000) / 100;
  return downtime > 0 && v >= 100 ? 99.99 : v;
}

/** Çalışma oranının yazılması için asansörün sistemde bulunması gereken en az süre (gün). */
export const SCORECARD_MIN_UPTIME_DAYS = 30;

/** Bir asansörün karnesi. */
export function elevatorScorecard(i: ScorecardInput): ScorecardMetrics {
  const start = ms(i.start);
  const now = ms(i.now);
  const end = Math.min(ms(i.end), now);
  const lo = Math.max(start, ms(i.elevatorCreatedAt));
  const monitored = Math.max(0, end - lo);
  const down = monitored > 0 ? unionLength(downtimeIntervals(i.faults, i.runState, now), lo, end) : 0;
  // 24.12.2026 denetim (ekran-portal-09): yeni eklenen asansörde oran birkaç saatlik süreden hesaplanıp %2,77 gibi
  // korkutucu çıkıyordu. Sisteme gireli 30 gün olmamış asansörde oran yazılmaz ("henüz yeterli veri yok").
  const young = now - ms(i.elevatorCreatedAt) < SCORECARD_MIN_UPTIME_DAYS * 86_400_000;

  const inPeriod = i.faults.filter((f) => f.status !== 'CANCELLED' && ms(f.createdAt) >= start && ms(f.createdAt) < ms(i.end));
  const userError = inPeriod.filter((f) => f.cause === 'USER_ERROR').length;
  let arrivals = 0;
  let arrivalSum = 0;
  let trappedArrivals = 0;
  let trappedSum = 0;
  let measured = 0;
  let onTime = 0;
  for (const f of inPeriod) {
    if (f.arrivedAt) {
      const d = Math.max(0, ms(f.arrivedAt) - ms(f.createdAt));
      arrivals++;
      arrivalSum += d;
      if (f.trapped) {
        trappedArrivals++;
        trappedSum += d;
      }
    }
    const st = faultTargetStatus(f, faultTargetMinutes(f, i.targets), now);
    if (st && st.state !== 'REMAINING') {
      measured++;
      if (st.state === 'ON_TIME') onTime++;
    }
  }

  // Bakım: kayıt kendi ayına aittir (geç yapılan bakım kendi ayının bakımıdır). Ay bitmeden yapılmadıysa "bekliyor".
  let mOnTime = 0;
  let mLate = 0;
  let mMissed = 0;
  let mPending = 0;
  let forms = 0;
  let signed = 0;
  let photo = 0;
  for (const m of i.maintenances) {
    const due = monthEnd(m.period);
    if (m.status === 'COMPLETED' && m.completedAt) {
      if (ms(m.completedAt) < due) mOnTime++;
      else mLate++;
      forms++;
      if (m.signed) signed++;
      if (m.photo) photo++;
    } else if (due <= now) mMissed++;
    else mPending++;
  }
  for (const f of inPeriod) {
    if (f.status !== 'RESOLVED' || f.officeClosed) continue;
    forms++;
    if (f.signed) signed++;
    if (f.photo) photo++;
  }
  const mDue = mOnTime + mLate + mMissed;
  const rated = inPeriod.filter((f) => typeof f.surveyRating === 'number');
  const ratingSum = rated.reduce((a, f) => a + (f.surveyRating as number), 0);
  return {
    monitoredMinutes: minutes(monitored),
    downtimeMinutes: minutes(down),
    uptimePercent: young ? null : uptimePercent(down, monitored),
    uptimeInsufficient: young,
    uptimeMonitoredMinutes: young ? 0 : minutes(monitored),
    uptimeDowntimeMinutes: young ? 0 : minutes(down),
    faults: inPeriod.length - userError,
    userErrorFaults: userError,
    trappedFaults: inPeriod.filter((f) => f.trapped).length,
    arrivals,
    avgArrivalMinutes: arrivals ? minutes(arrivalSum / arrivals) : null,
    targetMeasured: measured,
    targetOnTime: onTime,
    targetPercent: scorecardPercent(onTime, measured),
    trappedArrivals,
    avgTrappedArrivalMinutes: trappedArrivals ? minutes(trappedSum / trappedArrivals) : null,
    maintenanceDue: mDue,
    maintenanceOnTime: mOnTime,
    maintenanceLate: mLate,
    maintenanceMissed: mMissed,
    maintenancePending: mPending,
    maintenanceOnTimePercent: scorecardPercent(mOnTime, mDue),
    forms,
    signedForms: signed,
    photoForms: photo,
    signedPercent: scorecardPercent(signed, forms),
    photoPercent: scorecardPercent(photo, forms),
    surveyResponses: rated.length,
    avgSurveyRating: surveyAverage(ratingSum, rated.length),
    arrivalMinutesSum: minutes(arrivalSum),
    trappedArrivalMinutesSum: minutes(trappedSum),
    surveyRatingSum: ratingSum,
  };
}

/** Asansör karnelerinin toplamı: süreler toplanır, oranlar toplam sayılardan yeniden hesaplanır. */
export function sumScorecards(list: ScorecardMetrics[]): ScorecardMetrics {
  const s = (k: keyof ScorecardMetrics) => list.reduce((a, m) => a + ((m[k] as number | null) ?? 0), 0);
  const monitored = s('monitoredMinutes');
  const down = s('downtimeMinutes');
  const arrivals = s('arrivals');
  const trappedArrivals = s('trappedArrivals');
  const mDue = s('maintenanceDue');
  const forms = s('forms');
  return {
    monitoredMinutes: monitored,
    downtimeMinutes: down,
    // Oran yalnız yeterli verisi olan asansörlerden hesaplanır.
    uptimePercent: uptimePercent(s('uptimeDowntimeMinutes'), s('uptimeMonitoredMinutes')),
    uptimeInsufficient: list.length > 0 && list.every((m) => m.uptimeInsufficient),
    uptimeMonitoredMinutes: s('uptimeMonitoredMinutes'),
    uptimeDowntimeMinutes: s('uptimeDowntimeMinutes'),
    faults: s('faults'),
    userErrorFaults: s('userErrorFaults'),
    trappedFaults: s('trappedFaults'),
    arrivals,
    avgArrivalMinutes: arrivals ? Math.round(s('arrivalMinutesSum') / arrivals) : null,
    targetMeasured: s('targetMeasured'),
    targetOnTime: s('targetOnTime'),
    targetPercent: scorecardPercent(s('targetOnTime'), s('targetMeasured')),
    trappedArrivals,
    avgTrappedArrivalMinutes: trappedArrivals ? Math.round(s('trappedArrivalMinutesSum') / trappedArrivals) : null,
    maintenanceDue: mDue,
    maintenanceOnTime: s('maintenanceOnTime'),
    maintenanceLate: s('maintenanceLate'),
    maintenanceMissed: s('maintenanceMissed'),
    maintenancePending: s('maintenancePending'),
    maintenanceOnTimePercent: scorecardPercent(s('maintenanceOnTime'), mDue),
    forms,
    signedForms: s('signedForms'),
    photoForms: s('photoForms'),
    signedPercent: scorecardPercent(s('signedForms'), forms),
    photoPercent: scorecardPercent(s('photoForms'), forms),
    surveyResponses: s('surveyResponses'),
    avgSurveyRating: surveyAverage(s('surveyRatingSum'), s('surveyResponses')),
    arrivalMinutesSum: s('arrivalMinutesSum'),
    trappedArrivalMinutesSum: s('trappedArrivalMinutesSum'),
    surveyRatingSum: s('surveyRatingSum'),
  };
}
