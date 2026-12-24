import { todayIso } from '../lib/time';

/**
 * Telefondaki saha paketinin yaşı (docs/01 B.4, 24.12.2026): çekim varken paket 15 dakikada bir yenilenir; saatlerdir
 * yenilenmediyse teknisyen eski listeye baktığını bilmelidir ("Liste 5 saat önceki").
 * - `sameDay`: son güncelleme bugün mü (Türkiye saati). Değilse "Son güncelleme" satırı saatle birlikte tarihi de yazar
 *   (dünkü "08:12" bugünkü gibi okunmasın).
 * - `stale`: uyarı bandı gösterilsin mi; `unit`/`count`: "5 saat" / "2 gün".
 */
export const PACKAGE_STALE_AFTER_MS = 3 * 3_600_000;

export type PackageAge = { sameDay: boolean; stale: boolean; unit: 'hours' | 'days'; count: number };

export function packageAge(lastSync: string | null | undefined, now: Date = new Date()): PackageAge | null {
  if (!lastSync) return null;
  const at = new Date(lastSync);
  if (Number.isNaN(at.getTime())) return null;
  const ms = Math.max(0, now.getTime() - at.getTime());
  const hours = Math.floor(ms / 3_600_000);
  const days = Math.floor(hours / 24);
  return {
    sameDay: todayIso(at) === todayIso(now),
    stale: ms >= PACKAGE_STALE_AFTER_MS,
    unit: days >= 1 ? 'days' : 'hours',
    count: days >= 1 ? days : hours,
  };
}
