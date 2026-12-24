import type { FlushResult } from './outbox';
import type { SyncOutcome } from './sync';

/**
 * 24.12.2026 denetim (mobil-04) — arka planda gönderim (mimari M.3 "sistemin verdiği arka plan fırsatında").
 * Uygulama kapalı/arka plandayken işletim sistemi fırsat verdiğinde çalışan işin saf hâli: bekleyen kayıtları gönderir,
 * teknisyenin saha paketini tazeler. Giriş yapılmamışsa (yenileme anahtarı yok) hiçbir istek atılmaz. Konum ALINMAZ,
 * bildirim gösterilmez. Kuyruğun kuralları aynen geçerlidir (sıra, artan bekleme, tekil kimlik).
 */
export type BackgroundDeps = {
  hasSession: () => Promise<boolean>;
  outbox: { pendingSummary(): Promise<{ count: number }>; flush(opts?: { force?: boolean }): Promise<FlushResult> };
  sync: { getPackage(): Promise<unknown>; refresh(): Promise<SyncOutcome> };
};

export type BackgroundRun = { ran: boolean; sent: number; unprocessed: number; refreshed: boolean };

export async function runBackgroundWork(d: BackgroundDeps): Promise<BackgroundRun> {
  const out: BackgroundRun = { ran: false, sent: 0, unprocessed: 0, refreshed: false };
  if (!(await d.hasSession())) return out;
  out.ran = true;
  let wiped = false;
  if ((await d.outbox.pendingSummary()).count > 0) {
    // Zorlama yok: artan bekleme süresi arka planda da uygulanır (sunucuya art arda istek gitmez).
    const r = await d.outbox.flush();
    out.sent = r.sent;
    out.unprocessed = r.unprocessed;
    wiped = r.wiped;
  }
  // Paket yalnız saha kişisinde (telefonda paketi olan) tazelenir; oturum silindiyse istek atılmaz.
  if (!wiped && (await d.sync.getPackage())) {
    const s = await d.sync.refresh().catch(() => 'OFFLINE' as const);
    out.refreshed = s === 'UPDATED' || s === 'NOT_MODIFIED';
  }
  return out;
}
