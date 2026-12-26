/**
 * "Bugün" ekranının saf yardımcıları (web `today-work.tsx` + `PlannedChip` ile aynı kural; iş kuralı sunucudadır,
 * burada yalnız gösterim). Testte React Native olmadan çalışır.
 */
import { formatPhone as sharedFormatPhone } from '@artlift/shared';

/** Bakım kartındaki gün etiketi: web'deki "Gecikti · 8 Ara" / "Bugün" / "Pzt 22 Ara" / "Gecikti · Kasım bakımı". */
export type PlanChip =
  | { kind: 'overdue'; date: string }
  | { kind: 'today'; date: string }
  | { kind: 'planned'; date: string }
  | { kind: 'carriedOver'; period: string }
  | null;

/**
 * Sunucudaki `isOverdue` ile aynı: bakım bitmedi ve planlanan günü geçti ya da kendi ayı geçti (önceki aydan kalan).
 * `today`: Türkiye saatine göre 'YYYY-AA-GG'. `period`: 'YYYY-AA'.
 */
export function planChip(m: { status: string; period: string }, plannedDate: string | null | undefined, today: string): PlanChip {
  if (m.status === 'COMPLETED') return null;
  const carried = m.period < today.slice(0, 7);
  if (!plannedDate) return carried ? { kind: 'carriedOver', period: m.period } : null;
  if (plannedDate < today || carried) return { kind: 'overdue', date: plannedDate };
  if (plannedDate === today) return { kind: 'today', date: plannedDate };
  return { kind: 'planned', date: plannedDate };
}

/** Listede gecikenler öne alınır (aynı durum içinde): gecikti → bugün → planlı → günsüz. */
export const planRank = (c: PlanChip) => (!c ? 3 : c.kind === 'overdue' || c.kind === 'carriedOver' ? 0 : c.kind === 'today' ? 1 : 2);

/** +905321112233 → +90 532 111 22 33 (web `formatPhone` ile aynı); tanınmayan biçim olduğu gibi kalır. */
export function formatPhone(phone: string): string {
  return sharedFormatPhone(phone); // kural ortak pakette (mimari-24)
}

/** Arama bağlantısı: yalnız rakam ve "+" kalır. */
export const telUrl = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`;

/** Yol tarifi: telefonun kendi harita uygulaması (asansör kartındakiyle aynı). */
export function directionsUrl(lat: number | null | undefined, lng: number | null | undefined, os: string): string | null {
  if (lat == null || lng == null) return null;
  return os === 'ios' ? `maps:0,0?q=${lat},${lng}` : os === 'android' ? `geo:${lat},${lng}?q=${lat},${lng}` : `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
}

/**
 * Bugün'deki bakım kartına dokununca ne açılır (saha taraması 19.12, 2b: kart → "QR okut" çıkmazı):
 * - başlamış/bitmiş bakım → bakım ekranı
 * - QR zorunlu ve kodla başlatma yetkisi yok → doğrudan QR kamerası
 * - diğer → bakım ekranı (orada kodla başlatılabilir)
 */
export function maintenanceTapTarget(status: string, qrRequired: boolean, canSkipQr: boolean): 'scan' | 'screen' {
  return status === 'PLANNED' && qrRequired && !canSkipQr ? 'scan' : 'screen';
}

/**
 * Asansör kartındaki "Bakımı başlat" (2c: ikinci başlat ekranı kalksın):
 * - 'direct': karttan hemen başlatılır (QR'la gelindi ya da QR zorunlu değil)
 * - 'locate': önce binanın ilk konum kaydı penceresi açılır, sonra başlatılır
 * - 'screen': kodla gelindi ve QR zorunlu → bakım ekranındaki başlatma bloğu (gerekçe / QR okut) açılır
 */
export function cardStartMode(a: { method: 'QR' | 'MANUAL'; qrRequired: boolean; needsBuildingLocation: boolean }): 'direct' | 'locate' | 'screen' {
  if (a.method === 'MANUAL' && a.qrRequired) return 'screen';
  return a.needsBuildingLocation ? 'locate' : 'direct';
}

/** QR sekmesinde "Kodu elle yaz" yalnız QR zorunlu değilse ya da kodla başlatma yetkisi varsa görünür (web QR ekranıyla aynı). */
export const manualCodeAllowed = (qrRequired: boolean, canSkipQr: boolean) => !qrRequired || canSkipQr;

/** Kırmızı etiketli asansörde bakım başlatılamaz (firma ayarı açıkken; eski paketlerde alan yoktur, karar sunucudadır). */
export const redLabelBlocks = (labelColor: string | undefined, rules: { redLabelBlocked?: boolean }) => labelColor === 'RED' && rules.redLabelBlocked === true;
