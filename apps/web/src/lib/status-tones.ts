import type { FaultStatus, MaintenanceStatus } from '@artlift/shared';

/**
 * Durum renkleri — tek tablo (denetim 24.12.2026, marka-04/05/19). Etiket (Badge), sayfa başlığındaki sayaç noktası,
 * rapor ve pano aynı tanımı kullanır; bir durumun rengi sayfadan sayfaya değişmez.
 *
 *  - `neutral` (gri)      : bekliyor / kapandı, yapılacak bir şey yok (Taslak, İptal, Kapalı).
 *  - `brand`   (mavi-gri) : süreçte, yolunda gidiyor (Planlandı, Atandı, Sahada, Gönderildi). Firma renginden bağımsız.
 *  - `warning` (turuncu)  : birinin ilgilenmesi gerekiyor (Havuzda, Beklemede, Ertelendi, Kısmi).
 *  - `danger`  (kırmızı)  : YALNIZ mahsur kalma, süresi geçen iş, reddedilen/geri alınamayan işlem.
 *  - `success` (yeşil)    : bitti (Çözüldü, Tamamlandı, Onaylandı).
 *
 * Kırmızı her havuz arızasında yanarsa gerçekten acil olan (mahsur, geciken) ayırt edilemez; o yüzden "Havuzda"
 * turuncudur, mahsur ve gecikme ayrı kırmızı etiketle gösterilir.
 */
export type StatusTone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger';

export const FAULT_STATUS_TONE: Record<FaultStatus, StatusTone> = {
  OPEN: 'warning',
  ASSIGNED: 'brand',
  IN_PROGRESS: 'brand',
  RESOLVED: 'success',
  CANCELLED: 'neutral',
};

export const MAINTENANCE_STATUS_TONE: Record<MaintenanceStatus, StatusTone> = {
  PLANNED: 'brand',
  IN_PROGRESS: 'brand',
  COMPLETED: 'success',
};

/** Dağıtım panosu ve takvimdeki bakım durumu (gecikme ayrı bir durumdur ve kırmızıdır). */
export const MAINTENANCE_STATE_TONE = { PLANNED: 'brand', IN_PROGRESS: 'brand', OVERDUE: 'danger', DONE: 'success' } as const satisfies Record<string, StatusTone>;

/** Dağıtım panosunda arıza aşaması (havuz = atanmayı bekliyor; yolda/sahada = süreçte). */
export const FAULT_STAGE_TONE = { POOL: 'warning', ASSIGNED: 'brand', EN_ROUTE: 'brand', ON_SITE: 'brand' } as const satisfies Record<string, StatusTone>;
