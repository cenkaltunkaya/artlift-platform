import type {
  AppointmentStatus,
  ChequeStatus,
  ContractStatus,
  DefectStatus,
  FaultStatus,
  FieldUnprocessedStatus,
  InvoiceStatus,
  LabelStatus,
  MaintenanceStatus,
  MessageStatus,
  PurchaseOrderStatus,
  QuoteStatus,
} from '@artlift/shared';
import type { AdvanceStatus, AssetStatus, ExpenseStatus, LeaveStatus } from './staff';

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

export const INVOICE_STATUS_TONE: Record<InvoiceStatus, StatusTone> = {
  TO_INVOICE: 'warning',
  EXPORTED: 'brand',
  INVOICED: 'success',
  NOT_INVOICED: 'neutral',
};

export const CHEQUE_STATUS_TONE: Record<ChequeStatus, StatusTone> = {
  IN_PORTFOLIO: 'brand',
  DEPOSITED: 'neutral',
  COLLECTED: 'success',
  BOUNCED: 'danger',
};

export const LEAVE_STATUS_TONE: Record<LeaveStatus, StatusTone> = {
  REQUESTED: 'warning',
  APPROVED: 'success',
  REJECTED: 'danger',
  CANCELLED: 'neutral',
};

export const ADVANCE_STATUS_TONE: Record<AdvanceStatus, StatusTone> = {
  REQUESTED: 'warning',
  APPROVED: 'brand',
  REJECTED: 'danger',
  PAID: 'success',
  CLOSED: 'neutral',
  CANCELLED: 'neutral',
};

export const EXPENSE_STATUS_TONE: Record<ExpenseStatus, StatusTone> = {
  SUBMITTED: 'warning',
  APPROVED: 'success',
  REJECTED: 'danger',
};

export const ASSET_STATUS_TONE: Record<AssetStatus, StatusTone> = {
  IN_STOCK: 'success',
  ASSIGNED: 'brand',
  IN_REPAIR: 'warning',
  LOST: 'danger',
  SCRAPPED: 'neutral',
};

export const LABEL_STATUS_TONE: Record<LabelStatus, StatusTone> = {
  VALID: 'success',
  DUE_SOON: 'warning',
  EXPIRED: 'danger',
  NO_DATE: 'warning',
  NONE: 'neutral',
};

export const DEFECT_STATUS_TONE: Record<DefectStatus, StatusTone> = {
  OPEN: 'warning',
  QUOTED: 'brand',
  FIXED: 'success',
  DECLINED: 'neutral',
};

export const APPOINTMENT_STATUS_TONE: Record<AppointmentStatus, StatusTone> = {
  PLANNED: 'brand',
  POSTPONED: 'warning',
  DONE: 'success',
  CANCELLED: 'neutral',
};

export const MESSAGE_STATUS_TONE: Record<MessageStatus, StatusTone> = {
  QUEUED: 'warning',
  SENDING: 'brand',
  SENT: 'brand',
  DELIVERED: 'success',
  UNDELIVERED: 'danger',
  SKIPPED: 'neutral',
  FAILED: 'danger',
  CANCELLED: 'neutral',
};

export const QUOTE_STATUS_TONE: Record<QuoteStatus, StatusTone> = {
  DRAFT: 'neutral',
  SENT: 'brand',
  APPROVED: 'success',
  REJECTED: 'danger',
  EXPIRED: 'warning',
  CONVERTED: 'success',
  CANCELLED: 'neutral',
  SUPERSEDED: 'neutral',
};

export const CONTRACT_STATUS_TONE: Record<ContractStatus, StatusTone> = {
  DRAFT: 'neutral',
  ACTIVE: 'success',
  EXPIRED: 'warning',
  TERMINATED: 'danger',
};

export const UNPROCESSED_STATUS_TONE: Record<FieldUnprocessedStatus, StatusTone> = {
  OPEN: 'warning',
  LINKED: 'success',
  CLOSED: 'neutral',
};

export const PURCHASE_ORDER_STATUS_TONE: Record<PurchaseOrderStatus, StatusTone> = {
  OPEN: 'brand',
  PARTIAL: 'warning',
  RECEIVED: 'success',
  CLOSED: 'neutral',
  CANCELLED: 'neutral',
};
