import { z } from 'zod';
import { LABEL_COLORS, type LabelColor } from './registry.js';
import { addYears, EN81_COLORS } from './quote.js';
import { addDays } from './workhours.js';

/**
 * Yıllık (periyodik) denetim takibi (Aşama 9). Kararlar: docs/01-gereksinimler.md "Aşama 9 kararları",
 * mimari "Aşama 9'da eklenenler".
 */
export const INSPECTION_KINDS = ['ANNUAL', 'FOLLOW_UP', 'BASELINE'] as const;
export type InspectionKind = (typeof INSPECTION_KINDS)[number];
export const INSPECTION_STATUSES = ['PENDING_APPROVAL', 'APPROVED'] as const;
export type InspectionStatus = (typeof INSPECTION_STATUSES)[number];
export const INSPECTION_SOURCES = ['OFFICE', 'TECHNICIAN', 'WORK_ORDER', 'BASELINE'] as const;
export type InspectionSource = (typeof INSPECTION_SOURCES)[number];

export const DEFECT_RESPONSIBILITIES = ['OURS', 'CUSTOMER'] as const;
export type DefectResponsibility = (typeof DEFECT_RESPONSIBILITIES)[number];
/** Açık → Teklif verildi → Giderildi; veya Müşteri yaptırmıyor (gerekçeli). */
export const DEFECT_STATUSES = ['OPEN', 'QUOTED', 'FIXED', 'DECLINED'] as const;
export type DefectStatus = (typeof DEFECT_STATUSES)[number];

/** Planlandı → Yapıldı (kayıt girilince) / Ertelendi (yeni tarih) / İptal (gerekçeli). */
export const APPOINTMENT_STATUSES = ['PLANNED', 'DONE', 'POSTPONED', 'CANCELLED'] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];
/** Açık (henüz sonuçlanmamış) randevu durumları. */
export const ACTIVE_APPOINTMENT_STATUSES = ['PLANNED', 'POSTPONED'] as const;

/**
 * Etiket durumu (hesaplanan, saklanmaz): Geçerli / Yaklaşıyor / Süresi geçti / Tarihi girilmemiş / Etiket yok.
 * `NO_DATE` (24.12.2026 denetim, ekran-masaustu-saha-01): rengi girilmiş ama geçerlilik tarihi boş etiket; eskiden
 * "Etiket yok" sayılıyordu. `NONE` yalnız gerçekten etiketi olmayan asansördür.
 */
export const LABEL_STATUSES = ['VALID', 'DUE_SOON', 'EXPIRED', 'NO_DATE', 'NONE'] as const;
export type LabelStatus = (typeof LABEL_STATUSES)[number];
/** Müşteriye görünen yerlerde (portal, karne, aylık özet) "tarihi girilmemiş" ayrımı yapılmaz; eskisi gibi `NONE` döner. */
export type PublicLabelStatus = Exclude<LabelStatus, 'NO_DATE'>;
export const publicLabelStatus = (s: LabelStatus): PublicLabelStatus => (s === 'NO_DATE' ? 'NONE' : s);

/** Sarı ve kırmızı etikette kusur giderme son tarihi ve takip denetimi. */
export const FOLLOW_UP_COLORS: LabelColor[] = ['YELLOW', 'RED'];

export const INSPECTION_PREFIX = 'DNT';
export const INSPECTION_SEQUENCE = 'INSPECTION';
/** Denetim kaydındaki rapor/etiket dosyası (fotoğraf veya PDF) sınırı. */
export const INSPECTION_FILE_MAX = 5;
export const INSPECTION_FILE_MAX_BYTES = 10 * 1024 * 1024;

/** İki ISO gün arasındaki gün farkı (b − a). */
const diffDays = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/**
 * Etiket durumu, verilen güne (Europe/Istanbul) göre. Bitiş günü dahil geçerlidir (o gün "Yaklaşıyor").
 * `dueSoonDays`: firma ayarındaki en büyük hatırlatma eşiği (varsayılan 60).
 */
export function labelStatus(color: LabelColor | string, validUntil: string | null, today: string, dueSoonDays = 60): { status: LabelStatus; daysLeft: number | null } {
  if (color === 'NONE') return { status: 'NONE', daysLeft: null };
  if (!validUntil) return { status: 'NO_DATE', daysLeft: null };
  const daysLeft = diffDays(today, validUntil);
  if (daysLeft < 0) return { status: 'EXPIRED', daysLeft };
  return { status: daysLeft <= dueSoonDays ? 'DUE_SOON' : 'VALID', daysLeft };
}

/** Varsayılan geçerlilik bitişi: denetim tarihi + 1 yıl. */
export const defaultLabelValidUntil = (inspectedOn: string) => addYears(inspectedOn, 1);
/** Varsayılan kusur giderme son tarihi: denetim + ayardaki gün. */
export const defaultFixDeadline = (inspectedOn: string, days: number) => addDays(inspectedOn, days);
/** Etiket rengine göre kusur giderme süresi (gün); sarı/kırmızı dışında null. */
export function fixDaysFor(color: LabelColor | string | null, s: { yellowFixDays: number; redFixDays: number }): number | null {
  return color === 'RED' ? s.redFixDays : color === 'YELLOW' ? s.yellowFixDays : null;
}

/**
 * Kusurlu (sarı/kırmızı) etiketin görünümü: renk ve kusur giderme son tarihine kalan gün (geçtiyse eksi).
 * Sarı/kırmızı dışında null; son tarih yoksa `daysLeft` null.
 */
export function defectLabel(color: LabelColor | string, fixDeadline: string | null, today: string): { color: 'RED' | 'YELLOW'; daysLeft: number | null } | null {
  if (color !== 'RED' && color !== 'YELLOW') return null;
  return { color, daysLeft: fixDeadline ? diffDays(today, fixDeadline) : null };
}

// ---------------------------------------------------------------- Ayarlar

export const inspectionSettingsSchema = z.object({
  /** Ofis hatırlatma eşikleri (etiket bitişine kalan gün); bitiş günü ayrıca bildirilir. */
  reminderDays: z
    .array(z.coerce.number().int().min(1).max(365))
    .min(1)
    .max(5)
    .default([60, 30, 7])
    .transform((l) => [...new Set(l)].sort((a, b) => b - a)),
  /** Bina yöneticisine SMS eşiği (gün); 0 ise SMS gönderilmez. */
  customerSmsDays: z.coerce.number().int().min(0).max(365).default(30),
  /**
   * Kusur giderme süresi (gün), renge göre ayrı (Periyodik Kontrol Yön. md. 11; 19.12.2026): sarı 120, kırmızı 60.
   * Yasal süre sahip/kuruluşla teyit edilene kadar ayardır.
   */
  yellowFixDays: z.coerce.number().int().min(1).max(365).default(120),
  redFixDays: z.coerce.number().int().min(1).max(365).default(60),
  /** Kusur giderme son tarihine kaç gün kala ofise uyarı. */
  followUpWarnDays: z.coerce.number().int().min(1).max(180).default(15),
  /** Muayene kuruluşu adları (formda açılır listeden seçilir). */
  bodies: z.array(z.string().trim().min(1, 'errors.required').max(200, 'errors.too_long')).max(30).default([]),
  /**
   * İlçe → sorumlu muayene kuruluşu (19.12.2026 sahip kararı). Formda binanın ilçesine göre kuruluş kendiliğinden
   * seçilir. Boş değerli satırlar atılır.
   */
  districtBodies: z
    .record(z.string().trim().min(1).max(60), z.string().trim().max(200, 'errors.too_long'))
    .refine((r) => Object.keys(r).length <= 40, 'errors.too_long')
    .default({})
    .transform((r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== ''))),
})
  // Listeden çıkarılan kuruluşa bağlı ilçe eşlemeleri temizlenir.
  .transform((s) => ({ ...s, districtBodies: Object.fromEntries(Object.entries(s.districtBodies).filter(([, v]) => s.bodies.includes(v))) }));
export type InspectionSettings = z.output<typeof inspectionSettingsSchema>;
export const DEFAULT_INSPECTION_SETTINGS: InspectionSettings = inspectionSettingsSchema.parse({});

/** Bursa'nın 17 ilçesi (Türkçe alfabe sırası); ayarlarda ilçe → muayene kuruluşu eşlemesi için. */
export const BURSA_DISTRICTS = [
  'Büyükorhan',
  'Gemlik',
  'Gürsu',
  'Harmancık',
  'İnegöl',
  'İznik',
  'Karacabey',
  'Keles',
  'Kestel',
  'Mudanya',
  'Mustafakemalpaşa',
  'Nilüfer',
  'Orhaneli',
  'Orhangazi',
  'Osmangazi',
  'Yenişehir',
  'Yıldırım',
] as const;

const districtKey = (v: string) => v.trim().toLocaleLowerCase('tr-TR');

/**
 * Binanın ilçesine göre sorumlu muayene kuruluşu (büyük/küçük harf ve Türkçe harf duyarsız).
 * Kuruluş artık listede değilse boş döner.
 */
export function bodyForDistrict(settings: Pick<InspectionSettings, 'bodies' | 'districtBodies'> | null | undefined, district: string | null | undefined): string {
  if (!settings || !district?.trim()) return '';
  const key = districtKey(district);
  const hit = Object.entries(settings.districtBodies ?? {}).find(([d]) => districtKey(d) === key)?.[1];
  return hit && settings.bodies.includes(hit) ? hit : '';
}

// ---------------------------------------------------------------- Şemalar

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.invalid_date').refine((v) => !Number.isNaN(Date.parse(v)), 'errors.invalid_date');
const optText = (max: number) => z.string().trim().max(max, 'errors.too_long');
const reason = z.string('errors.reason_required').trim().min(3, 'errors.reason_required').max(500, 'errors.too_long');

/** Denetim kaydının düzenlenebilir alanları (ofis). */
const inspectionFields = {
  inspectedOn: isoDate,
  bodyName: optText(200),
  inspectorName: optText(120),
  reportNo: optText(80),
  labelColor: z.enum(LABEL_COLORS),
  /** Boşsa denetim tarihi + 1 yıl (renk "Yok" ise boş kalır). */
  validUntil: isoDate.nullish(),
  /** Sarı/kırmızıda; boşsa onayda denetim + ayardaki gün. */
  fixDeadline: isoDate.nullish(),
  note: optText(2000),
  accompaniedById: z.uuid().nullish(),
};

/**
 * Ofis kaydı (çok parçalı: "data" + en fazla 5 "files"; fotoğraf veya PDF). Doğrudan onaylıdır.
 * Takip denetiminde `followsInspectionId` boşsa asansörün son onaylı sarı/kırmızı kaydına bağlanır.
 */
export const createInspectionSchema = z.object({
  elevatorId: z.uuid(),
  kind: z.enum(['ANNUAL', 'FOLLOW_UP']).default('ANNUAL'),
  followsInspectionId: z.uuid().nullish(),
  ...inspectionFields,
  bodyName: inspectionFields.bodyName.default(''),
  inspectorName: inspectionFields.inspectorName.default(''),
  reportNo: inspectionFields.reportNo.default(''),
  note: inspectionFields.note.default(''),
});
export type CreateInspectionInput = z.input<typeof createInspectionSchema>;

/**
 * Teknisyenin sahadan kaydı (çok parçalı: "data" + en az 1, en fazla 5 "files"). Zorunlu: renk + tarih + dosya.
 * `clientId` telefonun ürettiği kimliktir: çekimsizken bekleyen kayıt tekrar gönderilirse ikinci kez yazılmaz.
 */
export const recordInspectionSchema = z.object({
  clientId: z.uuid(),
  elevatorId: z.uuid(),
  kind: z.enum(['ANNUAL', 'FOLLOW_UP']).default('ANNUAL'),
  followsInspectionId: z.uuid().nullish(),
  inspectedOn: isoDate,
  labelColor: z.enum(LABEL_COLORS),
  validUntil: isoDate.nullish(),
  bodyName: optText(200).default(''),
  inspectorName: optText(120).default(''),
  reportNo: optText(80).default(''),
  note: optText(2000).default(''),
});
export type RecordInspectionInput = z.input<typeof recordInspectionSchema>;

/** Onay bekleyen kaydı tamamlama (ofis). Gönderilmeyen alan değişmez. */
export const updateInspectionSchema = z.object({ ...inspectionFields }).partial().extend({ version: z.number().int() });
/** Onay (isteğe bağlı: son tarih). */
export const approveInspectionSchema = z.object({ version: z.number().int().optional(), fixDeadline: isoDate.nullish() });
/** Onaylı kayıtta gerekçeli düzeltme: eski ve yeni değer işlem geçmişine yazılır. */
export const correctInspectionSchema = z.object({ ...inspectionFields }).partial().extend({ version: z.number().int(), reason });
/** Kırmızı etiket sonrası "kullanım dışı işaretle". */
export const outOfServiceSchema = z.object({ confirm: z.literal(true) });

export const inspectionListSchema = z.object({
  q: z.string().trim().max(100).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  elevatorId: z.uuid().optional(),
  customerId: z.uuid().optional(),
  buildingId: z.uuid().optional(),
  status: z.enum(INSPECTION_STATUSES).optional(),
  kind: z.enum(INSPECTION_KINDS).optional(),
  /** Kaydın etiket rengi */
  color: z.enum(LABEL_COLORS).optional(),
  /** Asansörün güncel etiket durumu */
  labelStatus: z.enum(LABEL_STATUSES).optional(),
  openDefects: z.enum(['true', 'false']).optional(),
  /** Kusur giderme son tarihi: yaklaşan (uyarı süresi içinde) / geçen (takip denetimi girilmemiş kayıtlarda) */
  fixDeadline: z.enum(['soon', 'overdue']).optional(),
});

/** Etiket genel görünümü: her aktif asansör için bir satır. */
export const LABEL_DUE = ['overdue', 'soon', 'month'] as const;
export type LabelDue = (typeof LABEL_DUE)[number];
export const LABEL_DUE_SOON_DAYS = 10;
export const labelOverviewSchema = z.object({
  q: z.string().trim().max(100).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  status: z.enum(LABEL_STATUSES).optional(),
  color: z.enum(LABEL_COLORS).optional(),
  customerId: z.uuid().optional(),
  buildingId: z.uuid().optional(),
  technicianId: z.uuid().optional(),
  /** Takip denetimi bekleyenler (son onaylı kayıt sarı/kırmızı) */
  followUp: z.enum(['true']).optional(),
  /** Onay bekleyen kaydı olanlar */
  pendingApproval: z.enum(['true']).optional(),
  /** Randevusu olmayanlar */
  noAppointment: z.enum(['true']).optional(),
  /** Ana sayfa "Etiket takibi" (26.12.2026): denetim süresi geçen / 10 gün içinde dolan / bu ay dolan; bitişi en yakın üstte. */
  due: z.enum(LABEL_DUE).optional(),
});

// ---------------------------------------------------------------- Kusurlar

/**
 * Kusur: EN 81-20 listesinden (`en81ItemId`; başlık/grup/renk listeden gelir, renk değiştirilebilir), müşteriye ait
 * işler listesinden (`customerTaskId`, sorumlu Müşteri) veya serbest başlıkla.
 */
export const defectInputSchema = z
  .object({
    en81ItemId: z.string().trim().max(40).nullish(),
    customerTaskId: z.string().trim().max(40).nullish(),
    group: optText(80).optional(),
    title: optText(200).optional(),
    description: optText(1000).optional(),
    color: z.enum(EN81_COLORS).optional(),
    responsibility: z.enum(DEFECT_RESPONSIBILITIES).optional(),
    note: optText(1000).default(''),
  })
  .superRefine((d, ctx) => {
    if (!d.en81ItemId && !d.customerTaskId && !d.title) ctx.addIssue({ code: 'custom', message: 'errors.required', path: ['title'] });
  });
export const addDefectsSchema = z.object({ defects: z.array(defectInputSchema).min(1, 'errors.required').max(100) });
/** Kusur güncelleme. "Teklif verildi" yalnızca tekliften gelir; "Müşteri yaptırmıyor" gerekçe ister. */
export const updateDefectSchema = z
  .object({
    title: z.string().trim().min(1, 'errors.required').max(200, 'errors.too_long').optional(),
    group: optText(80).optional(),
    color: z.enum(EN81_COLORS).optional(),
    responsibility: z.enum(DEFECT_RESPONSIBILITIES).optional(),
    note: optText(1000).optional(),
    status: z.enum(['OPEN', 'FIXED', 'DECLINED']).optional(),
    declineReason: optText(500).optional(),
  })
  .superRefine((d, ctx) => {
    if (d.status === 'DECLINED' && (d.declineReason ?? '').length < 3) ctx.addIssue({ code: 'custom', message: 'errors.reason_required', path: ['declineReason'] });
  });
/** "Revizyon teklifi hazırla": seçilen kusurlar. `force`: kusurun açık teklifi varken ikinci teklif (uyarı onaylandı). */
export const defectQuoteSchema = z.object({ defectIds: z.array(z.uuid()).min(1, 'errors.required').max(100), force: z.boolean().default(false) });

// ---------------------------------------------------------------- Randevular

const timeWindow = optText(40);
export const createAppointmentSchema = z.object({
  elevatorId: z.uuid(),
  plannedOn: isoDate,
  timeWindow: timeWindow.default(''),
  bodyName: optText(200).default(''),
  technicianId: z.uuid().nullish(),
  note: optText(1000).default(''),
  /** Bina yöneticisine SMS (carinin SMS ayarı açıksa; ofis seçer). */
  notifyManager: z.boolean().default(false),
});
export const updateAppointmentSchema = z.object({
  timeWindow: timeWindow.optional(),
  bodyName: optText(200).optional(),
  technicianId: z.uuid().nullish(),
  note: optText(1000).optional(),
  version: z.number().int(),
});
export const postponeAppointmentSchema = z.object({
  plannedOn: isoDate,
  timeWindow: timeWindow.optional(),
  reason: optText(500).default(''),
  notifyManager: z.boolean().default(false),
  version: z.number().int(),
});
export const cancelAppointmentSchema = z.object({ reason, version: z.number().int().optional() });
export const appointmentListSchema = z.object({
  status: z.enum([...APPOINTMENT_STATUSES, 'active']).optional(),
  elevatorId: z.uuid().optional(),
  technicianId: z.uuid().optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
export const appointmentSmsPreviewSchema = z.object({ elevatorId: z.uuid() });
