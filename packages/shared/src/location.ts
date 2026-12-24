import { z } from 'zod';

/**
 * Aşama 14 — saha konumu (mimari M.3 "son 10 dakika" kuralı). Konum yalnız iş anında alınır; makine dairesinde uydu
 * görünmezse uygulama son alınan konumu (`source: 'PREVIOUS'`, `capturedAt` ile) gönderebilir. Sunucu önceki konumu
 * yalnız işlem anından en çok 10 dakika önce alınmışsa kabul eder; daha eskiyse konum yokmuş gibi davranır.
 * Saf modül: Node'a özgü içe aktarma yok (mobil paketleyici de kullanır).
 */

export const LOCATION_SOURCES = ['LIVE', 'PREVIOUS'] as const;
export type LocationSource = (typeof LOCATION_SOURCES)[number];

/** Önceki konumun kabul edildiği en uzun süre (dakika). */
export const PREVIOUS_LOCATION_MAX_AGE_MINUTES = 10;
/** Telefon saati biraz ileride olabilir: işlem anından bu kadar sonraki `capturedAt` da kabul edilir. */
const FUTURE_TOLERANCE_MS = 60_000;

export const fieldLocationSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(100000).optional(),
  /** Konumun telefonda alındığı an (önceki konumda zorunlu). */
  capturedAt: z.iso.datetime({ offset: true }).optional(),
  /** LIVE: işlem anında alındı (varsayılan); PREVIOUS: son 10 dakikada alınmış önceki konum. */
  source: z.enum(LOCATION_SOURCES).optional(),
});
export type FieldLocation = z.output<typeof fieldLocationSchema>;

export interface AcceptedLocation {
  latitude: number;
  longitude: number;
  accuracy?: number;
  source: LocationSource;
  capturedAt: Date | null;
}

/**
 * İstekteki konumun kullanılıp kullanılmayacağı. `PREVIOUS` konum `capturedAt` olmadan veya işlem anından 10 dakikadan
 * eskiyse `null` döner (konum yok sayılır; "konum zorunlu" kuralı aynen işler). `LIVE` (veya kaynak belirtilmemiş) konum
 * olduğu gibi kabul edilir.
 */
export function acceptLocation(
  loc: FieldLocation | null | undefined,
  actionAt: Date,
): AcceptedLocation | null {
  if (!loc) return null;
  const capturedAt = loc.capturedAt ? new Date(loc.capturedAt) : null;
  const base = {
    latitude: loc.latitude,
    longitude: loc.longitude,
    ...(loc.accuracy === undefined ? {} : { accuracy: loc.accuracy }),
  };
  if (loc.source !== 'PREVIOUS') return { ...base, source: 'LIVE', capturedAt };
  if (!capturedAt || Number.isNaN(capturedAt.getTime())) return null;
  const age = actionAt.getTime() - capturedAt.getTime();
  if (age > PREVIOUS_LOCATION_MAX_AGE_MINUTES * 60_000 || age < -FUTURE_TOLERANCE_MS) return null;
  return { ...base, source: 'PREVIOUS', capturedAt };
}

/**
 * 19.12.2026 — ilk işlemde konum kaydı (gereksinimler "İlk işlemde konum kaydı"). Binada konum yoksa saha personeli
 * QR/kod sonrası binanın konumunu kaydeder; doğruluk bu sınırdan iyi olmalıdır (metre).
 */
export const BUILDING_LOCATION_MAX_ACCURACY_M = 50;
/** Pencerede bu kadar saniyede yeterli doğruluk gelmezse "açık alana çıkın" uyarısı. */
export const BUILDING_LOCATION_HINT_AFTER_S = 30;
export const BUILDING_LOCATION_REF_TYPES = ['maintenance', 'fault', 'workOrder'] as const;
export type BuildingLocationRefType = (typeof BUILDING_LOCATION_REF_TYPES)[number];

/** POST /field/buildings/:id/location */
export const buildingLocationSchema = fieldLocationSchema.extend({
  accuracy: z.number().min(0).max(100000),
  /** İşlem anı (çevrimdışı kuyrukta telefonun anı); "önceki konum" 10 dk kuralı buna göre. */
  at: z.iso.datetime({ offset: true }).optional(),
  ref: z.object({ type: z.enum(BUILDING_LOCATION_REF_TYPES), id: z.uuid().optional() }),
  /** Çevrimdışı kuyruk kimliği (isteğe bağlı). Aynı konum tekrar gönderilirse 409 yerine kayıtlı konum döner (`duplicate: true`). */
  clientId: z.uuid().optional(),
});
export type BuildingLocationInput = z.input<typeof buildingLocationSchema>;

/** Konum kaydı doğruluğu yeterli mi (istemci ve sunucu aynı kuralı kullanır). */
export const accurateEnough = (accuracy: number | null | undefined) =>
  typeof accuracy === 'number' && Number.isFinite(accuracy) && accuracy <= BUILDING_LOCATION_MAX_ACCURACY_M;
