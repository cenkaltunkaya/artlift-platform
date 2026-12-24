/**
 * Zamanlanmış işlerin (setInterval taramaları) son çalışma kaydı — "Sorunları tara" (mimari 15.10) buradan okur.
 * Bellekte tutulur (süreç yeniden başlayınca sıfırlanır; tek API süreci var). Testte zamanlayıcılar kapalı olduğundan
 * kayıt boştur; testler `registerJob`/`trackJob` ile doldurur.
 */
export const JOB_NAMES = [
  'messages',
  'fault_escalation',
  'part_requests',
  'quotes',
  'contracts',
  'account',
  'online_payments',
  'inspections',
  'staff',
  'work_orders',
  'reports',
  'report_exports',
  'backup_results',
  'backup_alerts',
  'retention',
] as const;
export type JobName = (typeof JOB_NAMES)[number];

export interface JobBeat {
  name: JobName;
  intervalMs: number;
  /** İlk çalışmadan önceki bekleme (süreç açılışında) */
  firstDelayMs: number;
  registeredAt: number;
  lastStartAt: number | null;
  lastEndAt: number | null;
  lastOk: boolean | null;
}

const jobs = new Map<JobName, JobBeat>();

export function registerJob(name: JobName, intervalMs: number, firstDelayMs = intervalMs, now = Date.now()) {
  jobs.set(name, { name, intervalMs, firstDelayMs, registeredAt: now, lastStartAt: null, lastEndAt: null, lastOk: null });
}

/** İşi çalıştırır ve başlangıç/bitiş/başarıyı yazar (hata yeniden fırlatılır; çağıran zaten günlüğe yazar). */
export async function trackJob<T>(name: JobName, fn: () => Promise<T>): Promise<T> {
  const j = jobs.get(name);
  if (j) j.lastStartAt = Date.now();
  try {
    const r = await fn();
    if (j) Object.assign(j, { lastEndAt: Date.now(), lastOk: true });
    return r;
  } catch (e) {
    if (j) Object.assign(j, { lastEndAt: Date.now(), lastOk: false });
    throw e;
  }
}

export function jobBeats(): JobBeat[] {
  return [...jobs.values()].map((j) => ({ ...j }));
}

/** Yalnız testler için. */
export function resetJobs() {
  jobs.clear();
}

export type JobHealth = 'OK' | 'LATE' | 'FAILED' | 'STUCK' | 'WAITING';

/**
 * İşin durumu. Süre: aralığın iki katı + 2 dk tolerans (saatlik iş 2 sa 2 dk'dır çalışmadıysa "gecikti").
 * Bir çalışma 30 dk'dan (ve aralığın iki katından) uzun sürüyorsa "takıldı".
 */
export function jobHealth(j: JobBeat, now = Date.now()): JobHealth {
  const grace = j.intervalMs * 2 + 120_000;
  if (j.lastStartAt !== null && (j.lastEndAt === null || j.lastEndAt < j.lastStartAt)) {
    return now - j.lastStartAt > Math.max(30 * 60_000, j.intervalMs * 2) ? 'STUCK' : 'OK';
  }
  if (j.lastStartAt === null) return now - j.registeredAt > j.firstDelayMs + grace ? 'LATE' : 'WAITING';
  if (now - j.lastStartAt > grace) return 'LATE';
  return j.lastOk === false ? 'FAILED' : 'OK';
}
