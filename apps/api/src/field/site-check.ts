import { HttpStatus } from '@nestjs/common';
import { acceptLocation, distanceM, type AcceptedLocation, type FieldLocation, type MaintenanceSettings } from '@artlift/shared';
import { AppError, Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import type { Prisma } from '../generated/prisma/client.js';

export type SiteLocation = { latitude: number; longitude: number; accuracy?: number } | AcceptedLocation | null;

/**
 * Aşama 14 (M.3): istekteki konumun kullanılacak hâli. "Önceki konum" (PREVIOUS) yalnız işlem anından en çok 10 dk önce
 * alınmışsa kabul edilir; daha eskiyse konum yokmuş gibi davranılır ("konum zorunlu" kuralı aynen işler).
 */
export function fieldLocation(loc: FieldLocation | null | undefined, at?: string | Date | null): AcceptedLocation | null {
  const when = at ? new Date(at) : new Date();
  return acceptLocation(loc, Number.isNaN(when.getTime()) ? new Date() : when);
}
/** REFERENCE_SET: 19.12.2026'dan önceki kayıtlarda (konum sessizce binaya yazılırdı); artık üretilmez. */
export type LocationStatus = 'VERIFIED' | 'FAR' | 'REFERENCE_SET' | 'MISSING';

/**
 * Sahada başlatma kuralları (bakım ve arıza ortak). "QR zorunlu" açıkken kodla başlatma
 * `maintenance.skip_qr` yetkisi ve gerekçe ister; "Konum zorunlu" açıkken konum gerekir.
 */
export function assertStartAllowed(auth: AuthContext, cfg: MaintenanceSettings, input: { method: 'QR' | 'MANUAL'; qrSkipReason: string; location: SiteLocation; qrPermissionId?: string }) {
  // Ar-Ge tur 6 kalanları: ofisin verdiği tek seferlik QR izni varsa yetki ve gerekçe istenmez; izin iş işleminde
  // `useQrPermission` ile doğrulanıp kullanılır (eşleşmezse QR_PERMISSION_INVALID).
  if (input.method === 'MANUAL' && cfg.qrRequired && !input.qrPermissionId) {
    if (!auth.permissions.has('maintenance.skip_qr')) throw Errors.badRequest('QR_REQUIRED');
    if (input.qrSkipReason.length < 3) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { qrSkipReason: 'errors.reason_required' } });
  }
  if (!input.location && cfg.locationRequired) throw Errors.badRequest('LOCATION_REQUIRED');
}

/**
 * Binaya uzaklık. Konum zorunluyken binadan uzakta başlatılamaz. Binanın konumu yoksa (19.12.2026, "İlk işlemde konum
 * kaydı") artık hiçbir şey yazılmaz: "Konum zorunlu" açıkken 400 BUILDING_LOCATION_REQUIRED (istemci konum kaydı
 * penceresini açar, POST /field/buildings/:id/location sonrası aynı isteği yeniden gönderir); kapalıyken işlem konumsuz
 * (MISSING) başlar ve bina konumu boş kalır.
 */
export function checkSite(
  ctx: { ref: { type: string; id?: string | null } },
  cfg: MaintenanceSettings,
  building: { id: string; name?: string; latitude: Prisma.Decimal | null; longitude: Prisma.Decimal | null },
  loc: SiteLocation,
): { locationStatus: LocationStatus; distanceM: number | null } {
  if (building.latitude === null || building.longitude === null) {
    if (cfg.locationRequired) {
      throw Errors.badRequest('BUILDING_LOCATION_REQUIRED', {
        buildingId: building.id,
        buildingName: building.name ?? null,
        ref: { type: ctx.ref.type, ...(ctx.ref.id ? { id: ctx.ref.id } : {}) },
      });
    }
    return { locationStatus: 'MISSING', distanceM: null };
  }
  if (!loc) return { locationStatus: 'MISSING', distanceM: null };
  const dist = distanceM({ latitude: Number(building.latitude), longitude: Number(building.longitude) }, loc);
  if (dist > cfg.radiusM && cfg.locationRequired) throw Errors.badRequest('LOCATION_TOO_FAR', { distance: dist, radius: cfg.radiusM });
  return { locationStatus: dist <= cfg.radiusM ? 'VERIFIED' : 'FAR', distanceM: dist };
}

export const locationData = (loc: SiteLocation) => ({
  latitude: loc?.latitude ?? null,
  longitude: loc?.longitude ?? null,
  accuracyM: loc?.accuracy === undefined ? null : Math.round(loc.accuracy),
  // Aşama 14: konumun kaynağı (LIVE / PREVIOUS) ve alındığı an; ofis ekranında "önceki konum" rozeti.
  locationSource: loc && 'source' in loc ? loc.source : null,
  locationCapturedAt: loc && 'capturedAt' in loc ? loc.capturedAt : null,
});
