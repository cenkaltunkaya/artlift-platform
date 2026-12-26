import { z } from 'zod';
import { fieldLocationSchema } from './location.js';
import { fieldPartsSchema } from './stock.js';

/**
 * Aylık bakım (Aşama 3). Her ay her aktif asansör için bir bakım kaydı açılır;
 * teknisyen sahada QR + konum ile başlatır, kontrol listesini doldurur, imza alır.
 */
export const MAINTENANCE_STATUSES = ['PLANNED', 'IN_PROGRESS', 'COMPLETED'] as const;
export type MaintenanceStatus = (typeof MAINTENANCE_STATUSES)[number];

/** Kontrol maddesi sonucu: uygun / uygun değil / bu asansörde yok. */
export const CHECK_RESULTS = ['OK', 'FAULT', 'NA'] as const;
export type CheckResult = (typeof CHECK_RESULTS)[number];

/**
 * Başlangıçta konumun durumu. REFERENCE_SET: binanın konumu yoktu, bu konum binaya yazıldı.
 * MISSING: konum zorunluluğu kapalıyken konum alınamadan başlatıldı.
 */
export const LOCATION_STATUSES = ['VERIFIED', 'FAR', 'REFERENCE_SET', 'MISSING'] as const;
export type LocationStatus = (typeof LOCATION_STATUSES)[number];

export const START_METHODS = ['QR', 'MANUAL'] as const;

const title = z.string().trim().min(1, 'errors.required').max(120, 'errors.too_long');
const id = z.string().trim().min(1).max(40);

export const checklistItemSchema = z.object({ id, title });
export const checklistGroupSchema = z.object({ id, title, items: z.array(checklistItemSchema).min(1, 'errors.required').max(40) });
export const checklistSchema = z
  .array(checklistGroupSchema)
  .min(1, 'errors.required')
  .max(20)
  .superRefine((groups, ctx) => {
    const seen = new Set<string>();
    groups.forEach((g, gi) =>
      g.items.forEach((it, ii) => {
        if (seen.has(it.id)) ctx.addIssue({ code: 'custom', message: 'errors.duplicate_item', path: [gi, 'items', ii, 'id'] });
        seen.add(it.id);
      }),
    );
  });
export type Checklist = z.output<typeof checklistSchema>;

/**
 * Başlangıç kontrol listesi: Artlift'in Liftdesk'te kullandığı maddeler (08.12.2026).
 * Firma ayarlarından değiştirilebilir; her bakım başlarken o anki liste bakıma kopyalanır.
 */
export const DEFAULT_CHECKLIST: Checklist = (
  [
    ['pit', 'Kuyu dibi kontrolü', ['Kuyu dibi temizliği', 'Kuyu dibi tamponları ve kontağı', 'Kuyu dibi nem', 'Kuyu dibi stop', 'Kuyu aydınlatması ve anahtarı', 'Regülatör halat uzaması ve kontağı', 'Sınır kesicilerin kontrolü']],
    ['shaft', 'Kuyu boyu kontrolü', ['Kapı amortisörü kontrolü', 'Kapı yayı kontrolleri', 'Kapı kilitleri kontrolü', 'Kapı fiş-kontak kontrolü', 'Kat seviyesi kontrolleri', 'Otomatik kapı mekanizması ve kızakları', 'Kat kapısı ve acil kilit açma tertibatları', 'Kabin ve kat kapısı panelleri', 'Kabin ve karşı ağırlık raylarının yağlanması', 'Kat butonları ve göstergeleri']],
    ['car', 'Kabin kontrolleri', ['Kabin aydınlatması', 'Kabin etiketleri', 'Fotosel kontrolü', 'Kat-kabin butonlarının işlevselliği', 'Acil aydınlatma ve akü kontrolü', 'Alarm ve diafon kontrolü']],
    ['cartop', 'Kabin üstü kontrolü', ['Kabin halat bağlantıları ve gerginlikleri', 'Kabin halatlarının kalınlıkları', 'Acil durum fren sistemi kontrolü', 'Kabin patenlerinin kontrolleri', 'Kabin üstü temizlik', 'Kabin üstü stop butonu ve revizyon kumandası', 'Yağdanlıkların kontrolü ve rayların yağlanması', 'Sınır kesicilerin kontrolü']],
    ['machine', 'Makine dairesi kontrolü', ['Uyarıcı etiket ve levhalar', 'Aydınlatma kontrolü', 'Gresörlüklerin kontrolü', 'Motor fren balataları ve mekanik kontrolü', 'Motor tahrik kasnağı kontrolü', 'Hız regülatörü ve kontağı', 'Acil durum kurtarma sistemi ve UPS kontrolü', 'Kumanda paneli genel kontrolü (şönt, tesisat vb.)', 'Kaçak akım rölesi kontrolü (enerji besleme panosu)', 'Halat bağlantıları kontrolü (şişeler, kupilyalar vb.)', 'Makine/ünite dairesi havalandırması']],
    ['mr', 'Makine daireli ise', ['Makine motor yağları kontrolü', 'Makine dairesi temizliği', 'Kabin katta işaretlemesi (halat üzerinde)', 'Saptırma kasnağı kontrolü', 'Makine dairesi kapı kilitlemesi']],
    ['mrl', 'Makine dairesiz ise', ['Makine şasesi ve bağlantılarının kontrolü', 'Mekanik fren tertibatı kontrolü', "Kabin katta LED'i kontrolü"]],
    ['hyd', 'Hidrolik kontrolü', ['Hortum donanımı', 'Piston bağlantıları ve sabitlemesi', 'Hidrolik ünite yağ seviyesi kontrolü', 'Tank, valf, piston ve hortum yağ sızıntı kontrolü', 'Yukarı yön sınır kesici kontrolü', 'El pompası ve valf kontrolü']],
  ] as const
).map(([gid, gtitle, items]) => ({ id: gid, title: gtitle, items: items.map((t, i) => ({ id: `${gid}-${i + 1}`, title: t })) }));

export const maintenanceSettingsSchema = z.object({
  /** Teknisyen binaya bu kadar metreden yakınsa "binada" sayılır. */
  radiusM: z.coerce.number().int().min(20, 'errors.radius_range').max(2000, 'errors.radius_range').default(150),
  /**
   * Konum zorunlu (proje sahibinin Liftdesk'teki "Bakım Konumu" alışkanlığı): açıkken konumsuz veya
   * binadan uzakta bakım başlamaz. Teknisyenin telefonunda konum sorunu olunca ofis geçici kapatır.
   */
  locationRequired: z.boolean().default(true),
  /** QR zorunlu: açıkken kodla başlatma yalnızca `maintenance.skip_qr` yetkisi ve gerekçeyle; kapalıyken herkes kodla başlatabilir. */
  qrRequired: z.boolean().default(true),
  /** Kırmızı etiketli asansörde bakım başlatılmaz (Cenk 26.12.2026); özel durumda ofis kapatır. */
  redLabelBlocked: z.boolean().default(true),
  checklist: checklistSchema.default(DEFAULT_CHECKLIST),
});
export type MaintenanceSettings = z.output<typeof maintenanceSettingsSchema>;
export const DEFAULT_MAINTENANCE_SETTINGS: MaintenanceSettings = { radiusM: 150, locationRequired: true, qrRequired: true, redLabelBlocked: true, checklist: DEFAULT_CHECKLIST };

/** Aşama 14: konum nesnesi `capturedAt` ve `source` (LIVE/PREVIOUS) alanlarıyla genişledi (bkz. location.ts). */
const coordinate = fieldLocationSchema;

/**
 * Sahada bakımı başlatma: QR okutarak veya kod yazarak. Kodla başlatmanın ve konumun
 * zorunlu olup olmadığı firma ayarına bağlıdır; sunucu denetler.
 */
export const startMaintenanceSchema = z.object({
  code: z.string().trim().min(1).max(40),
  method: z.enum(START_METHODS),
  qrSkipReason: z.string().trim().max(300, 'errors.too_long').default(''),
  location: coordinate.nullable(),
  /**
   * Telefondaki işlem anı (boşsa sunucu anı). "Önceki konum" tazeliği buna göre ölçülür; 24.12.2026'dan beri başlangıç anı da
   * budur (çekimsiz kuyruktan geç gelen başlatmada süre doğru kalsın): gelecekteki an sunucu anına çekilir, 7 günden eskisi yok sayılır.
   */
  at: z.iso.datetime({ offset: true }).optional(),
  /** Çevrimdışı kuyruk kimliği (isteğe bağlı). Başlatma doğal olarak tekrar güvenlidir: süren bakım `resumed: true` döner. */
  clientId: z.uuid().optional(),
  /**
   * Bu asansörde kişiye atanmış açık arıza varken bakım başlatma onayı. Verilmezse sunucu 409
   * FAULT_ASSIGNED_ON_ELEVATOR döner (kullanıcı denemesi: arızaya giden teknisyen QR okutunca yanlışlıkla bakım başlıyordu).
   */
  confirmOpenFault: z.boolean().default(false),
  /** Ar-Ge tur 6 kalanları: QR okunmadı, ofis izin verdi (tek seferlik izin kaydı; MANUAL ile birlikte). */
  qrPermissionId: z.uuid().optional(),
});

/** Tamamlama verisi (fotoğraf ve imza dosya olarak ayrıca gelir). */
export const completeMaintenanceSchema = z
  .object({
    answers: z.record(z.string().max(40), z.enum(CHECK_RESULTS)),
    /** Kullanılan parçalar; listeden seçilenler (materialId) stoktan düşer (Aşama 6). */
    parts: fieldPartsSchema,
    note: z.string().trim().max(2000, 'errors.too_long').default(''),
    signerName: z.string().trim().max(120, 'errors.too_long').default(''),
    /** İmza alınamadıysa isteğe bağlı açıklama (09.12.2026: imza zorunlu değil). */
    signatureMissingReason: z.string().trim().max(300, 'errors.too_long').default(''),
    /** Bina yöneticisi/sorumlu arandı, bilgi verildi (zorunlu; sunucu denetler). */
    managerInformed: z.boolean().default(false),
    /** Telefonda "Tamamla"ya basılan an (çekim yokken gönderim gecikebilir). */
    completedAt: z.iso.datetime({ offset: true }),
  });
export type CompleteMaintenanceInput = z.output<typeof completeMaintenanceSchema>;

export const MAINTENANCE_FLAGS = ['UNSIGNED', 'QR_SKIPPED', 'FAR', 'FAULTS', 'SKIPPED'] as const;

/**
 * Bakım planlama süzgeci (İstanbul gününe göre). OVERDUE: planlanan günü geçmiş ve bitmemiş; TODAY: bugüne planlı;
 * WEEK: bugünden itibaren 7 gün; UNPLANNED: günü verilmemiş, bitmemiş.
 */
export const MAINTENANCE_WHEN = ['OVERDUE', 'TODAY', 'WEEK', 'UNPLANNED'] as const;
export type MaintenanceWhen = (typeof MAINTENANCE_WHEN)[number];

const ymd = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, 'errors.invalid_date');

export const maintenanceListSchema = z.object({
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'errors.invalid_period').optional(),
  status: z.enum(MAINTENANCE_STATUSES).optional(),
  /** "none": o ay sorumlusu olmayan (teknisyen atanmamış) bakımlar. */
  technicianId: z.union([z.uuid(), z.literal('none')]).optional(),
  region: z.string().trim().max(80).optional(),
  flag: z.enum(MAINTENANCE_FLAGS).optional(),
  when: z.enum(MAINTENANCE_WHEN).optional(),
  q: z.string().trim().max(100).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  /** Sütuna göre sıralama (ekran-masaustu-saha-04): elevator, planned, technician, status, date; "-" azalan. */
  sort: z.string().regex(/^-?[a-zA-Z]{1,20}$/).optional(),
});

/**
 * Aşama 12: izindeki teknisyenin o ayki bekleyen bakımlarını başka teknisyene devretme (asansör kartındaki kalıcı
 * teknisyen değişmez). elevatorIds verilmezse kişinin o aydaki tüm bekleyen bakımları devredilir.
 */
export const maintenanceReassignSchema = z
  .object({
    fromUserId: z.uuid(),
    toUserId: z.uuid(),
    period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'errors.invalid_period').optional(),
    elevatorIds: z.array(z.uuid()).max(1000).optional(),
  })
  .refine((v) => v.fromUserId !== v.toUserId, { message: 'errors.same_user', path: ['toUserId'] });

/**
 * Bakım planlama (ofis): seçili bekleyen bakımlara gün ve/veya teknisyen verir. plannedDate null = günü kaldır.
 * Gün, bakımın kendi ayı içinde olmalı (sunucu denetler). Teknisyen yalnız o ay için değişir; asansör kartı değişmez.
 */
export const maintenancePlanSchema = z
  .object({
    ids: z.array(z.uuid()).min(1).max(500),
    plannedDate: ymd.nullable().optional(),
    technicianId: z.uuid().optional(),
  })
  .refine((v) => v.plannedDate !== undefined || v.technicianId !== undefined, { message: 'errors.required', path: ['plannedDate'] });
export type MaintenancePlanInput = z.input<typeof maintenancePlanSchema>;

/**
 * Denetim 24.12.2026 (backend-saha-14): ofisin yapılmayan ESKİ AY bakımlarını toplu "yapılmadı olarak kapat"ması.
 * Yalnız bekleyen (başlanmamış) ve içinde bulunulan aydan önceki bakımlar kapanır; gerekçe zorunludur, borç yazılmaz.
 */
export const maintenanceSkipSchema = z.object({
  ids: z.array(z.uuid()).min(1).max(500),
  reason: z.string().trim().min(3, 'errors.reason_required').max(300, 'errors.too_long'),
});
export type MaintenanceSkipInput = z.input<typeof maintenanceSkipSchema>;

/** İki konum arası mesafe (metre, haversine). */
export function distanceM(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const R = 6371000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLng = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

/** Bir anın Türkiye saatine göre ayı: '2026-12'. */
export function periodOf(at: Date, timeZone = 'Europe/Istanbul'): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' }).formatToParts(at).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}`;
}

/**
 * Asansörün tahrik tipine uymayan standart bölümler (24.12.2026 denetim, ekran-telefon-18): makine daireli halatlı
 * asansörde "Makine dairesiz ise" ve "Hidrolik kontrolü" bölümleri yoktur. Bakım formu açılırken bu bölümlerin maddeleri
 * "bu asansörde yok" (NA) olarak hazır gelir; "Kalan maddeler uygun" bunlara dokunmaz, teknisyen isterse değiştirir.
 * Yalnız başlangıç listesinin bölüm kimlikleriyle (mr / mrl / hyd) çalışır; tahrik tipi bilinmiyorsa hiçbir şey doldurmaz.
 * Hidrolik asansörde "Makine daireli ise" bölümüne dokunulmaz (makine dairesi olabilir).
 */
const GROUPS_ABSENT_FOR: Record<string, string[]> = {
  TRACTION_MR: ['mrl', 'hyd'],
  TRACTION_MRL: ['mr', 'hyd'],
  HYDRAULIC: ['mrl'],
};
export function checklistNaDefaults(checklist: Checklist, driveType: string | null | undefined): Record<string, 'NA'> {
  const absent = driveType ? (GROUPS_ABSENT_FOR[driveType] ?? []) : [];
  return Object.fromEntries(checklist.filter((g) => absent.includes(g.id)).flatMap((g) => g.items.map((i) => [i.id, 'NA' as const])));
}

/** Kontrol listesinde cevaplanmamış madde var mı? */
export function unansweredItems(checklist: Checklist, answers: Record<string, string>): string[] {
  return checklist.flatMap((g) => g.items.map((i) => i.id)).filter((id) => !answers[id]);
}

/** QR içeriği bir bağlantı (…/q/AL-00012) ya da doğrudan kod olabilir. */
export function codeFromQr(text: string): string {
  const t = text.trim();
  const m = /\/q\/([^/?#\s]+)/.exec(t);
  return decodeURIComponent(m ? m[1]! : t).toUpperCase();
}
