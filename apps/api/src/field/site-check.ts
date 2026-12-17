import { HttpStatus } from '@nestjs/common';
import { acceptLocation, distanceM, type AcceptedLocation, type FieldLocation, type MaintenanceSettings } from '@artlift/shared';
import { AppError, Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import type { Tx } from '../db/prisma.service.js';
import type { AuditService } from '../audit/audit.service.js';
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
export type LocationStatus = 'VERIFIED' | 'FAR' | 'REFERENCE_SET' | 'MISSING';

/**
 * Sahada başlatma kuralları (bakım ve arıza ortak). "QR zorunlu" açıkken kodla başlatma
 * `maintenance.skip_qr` yetkisi ve gerekçe ister; "Konum zorunlu" açıkken konum gerekir.
 */
export function assertStartAllowed(auth: AuthContext, cfg: MaintenanceSettings, input: { method: 'QR' | 'MANUAL'; qrSkipReason: string; location: SiteLocation }) {
  if (input.method === 'MANUAL' && cfg.qrRequired) {
    if (!auth.permissions.has('maintenance.skip_qr')) throw Errors.badRequest('QR_REQUIRED');
    if (input.qrSkipReason.length < 3) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { qrSkipReason: 'errors.reason_required' } });
  }
  if (!input.location && cfg.locationRequired) throw Errors.badRequest('LOCATION_REQUIRED');
}

/**
 * Binaya uzaklık. Konum zorunluyken binadan uzakta başlatılamaz; binanın konumu yoksa
 * bu konum binaya yazılır (proje sahibinin kararı) ve denetime kaydedilir.
 */
export async function checkSite(
  tx: Tx,
  audit: AuditService,
  ctx: { auth: AuthContext; ip: string; ref: { type: string; id: string } },
  cfg: MaintenanceSettings,
  building: { id: string; latitude: Prisma.Decimal | null; longitude: Prisma.Decimal | null },
  loc: SiteLocation,
): Promise<{ locationStatus: LocationStatus; distanceM: number | null }> {
  if (!loc) return { locationStatus: 'MISSING', distanceM: null };
  if (building.latitude !== null && building.longitude !== null) {
    const dist = distanceM({ latitude: Number(building.latitude), longitude: Number(building.longitude) }, loc);
    if (dist > cfg.radiusM && cfg.locationRequired) throw Errors.badRequest('LOCATION_TOO_FAR', { distance: dist, radius: cfg.radiusM });
    return { locationStatus: dist <= cfg.radiusM ? 'VERIFIED' : 'FAR', distanceM: dist };
  }
  await tx.building.update({ where: { id: building.id }, data: { latitude: loc.latitude, longitude: loc.longitude, version: { increment: 1 } } });
  await audit.log(tx, {
    tenantId: ctx.auth.tenantId,
    userId: ctx.auth.userId,
    action: `building.location_from_${ctx.ref.type}`,
    entityType: 'building',
    entityId: building.id,
    after: { latitude: loc.latitude, longitude: loc.longitude, [`${ctx.ref.type}Id`]: ctx.ref.id },
    ip: ctx.ip,
  });
  return { locationStatus: 'REFERENCE_SET', distanceM: null };
}

export const locationData = (loc: SiteLocation) => ({
  latitude: loc?.latitude ?? null,
  longitude: loc?.longitude ?? null,
  accuracyM: loc?.accuracy === undefined ? null : Math.round(loc.accuracy),
  // Aşama 14: konumun kaynağı (LIVE / PREVIOUS) ve alındığı an; ofis ekranında "önceki konum" rozeti.
  locationSource: loc && 'source' in loc ? loc.source : null,
  locationCapturedAt: loc && 'capturedAt' in loc ? loc.capturedAt : null,
});
