import { Logger } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';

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
  // mimari-03 (24.12.2026 denetimi): önceden izlenmeyen işler
  'warranty',
  'task_due',
  'attendance_reminders',
  'fault_targets',
  'fault_postponed',
  'announcements',
  'conversations',
  'job_alerts',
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
  /** Üst üste kaç çalışma hata verdi (başarılı çalışmada sıfırlanır). */
  consecutiveFailures: number;
  /** Son hatanın kısa metni (yalnız sunucu içi; istemciye verilmez). */
  lastError: string | null;
}

const jobs = new Map<JobName, JobBeat>();

export function registerJob(name: JobName, intervalMs: number, firstDelayMs = intervalMs, now = Date.now()) {
  jobs.set(name, { name, intervalMs, firstDelayMs, registeredAt: now, lastStartAt: null, lastEndAt: null, lastOk: null, consecutiveFailures: 0, lastError: null });
}

/** Çalışan işin bağlamı: iş içinde yakalanıp yutulan hatalar (firma başına try/catch) buraya not edilir. */
const current = new AsyncLocalStorage<{ error: string | null }>();

/**
 * Bir işin İÇİNDE yakalanan (yeniden fırlatılmayan) hatayı o çalışmaya "başarısız" olarak işler. İş dışında çağrılırsa
 * hiçbir şey yapmaz. Firma başına try/catch kullanan taramalar hatayı günlüğe yazdıktan sonra bunu çağırır; yoksa
 * "Sorunları tara" ve iş uyarısı o işi sağlıklı sanar.
 */
export function noteJobError(e: unknown) {
  const ctx = current.getStore();
  if (ctx && ctx.error === null) ctx.error = (e instanceof Error ? e.message : String(e)).slice(0, 300);
}

/**
 * İşi çalıştırır ve başlangıç/bitiş/başarıyı yazar (hata yeniden fırlatılır; çağıran zaten günlüğe yazar).
 * İçeride `noteJobError` ile not edilen hata da çalışmayı başarısız sayar.
 */
export async function trackJob<T>(name: JobName, fn: () => Promise<T>): Promise<T> {
  const j = jobs.get(name);
  if (j) j.lastStartAt = Date.now();
  const ctx = { error: null as string | null };
  const done = (error: string | null) => {
    if (!j) return;
    Object.assign(j, { lastEndAt: Date.now(), lastOk: error === null, lastError: error, consecutiveFailures: error === null ? 0 : j.consecutiveFailures + 1 });
  };
  try {
    const r = await current.run(ctx, fn);
    done(ctx.error);
    return r;
  } catch (e) {
    done((e instanceof Error ? e.message : String(e)).slice(0, 300));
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

/**
 * mimari-03: kendiliğinden uyarı gerektiren durum mu. Gecikme ve takılma her zaman; hata ise üst üste yinelenince
 * (30 dk ve daha seyrek işlerde 2, sık işlerde 3 çalışma): tek seferlik geçici hata kimseyi rahatsız etmesin.
 */
export function jobNeedsAlert(j: JobBeat, now = Date.now()): JobHealth | null {
  const h = jobHealth(j, now);
  if (h === 'LATE' || h === 'STUCK') return h;
  if (h === 'FAILED' && j.consecutiveFailures >= (j.intervalMs >= 30 * 60_000 ? 2 : 3)) return h;
  return null;
}

const scanLogger = new Logger('FirmaTaramasi');
/**
 * Denetim 24.12.2026, mimari-17: firma firma dönen arka plan taramalarında bir firmadaki hata sıradaki firmaları
 * durdurmasın. Döngü gövdesi `for (const t of tenants) try { … } catch (e) { tenantScanFailed('ad', t.id, e); }` biçiminde
 * yazılır: hata günlüğe firma kimliğiyle düşer, çalışan iş "başarısız" sayılır (iş uyarısı ve "Sorunları tara" görür),
 * tarama öbür firmalarla sürer.
 */
export function tenantScanFailed(scan: string, tenantId: string, e: unknown) {
  scanLogger.error(`${scan} — firma ${tenantId}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
  noteJobError(e);
}
