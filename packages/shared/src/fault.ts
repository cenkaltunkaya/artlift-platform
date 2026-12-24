import { z } from 'zod';
import { fieldLocationSchema } from './location.js';
import { fieldPartsSchema } from './stock.js';
import { checklistSchema, type Checklist } from './maintenance.js';
import { optionalPhoneSchema } from './registry.js';
import { DEFAULT_FAULT_TARGETS, faultTargetsSchema, postponeDay } from './fault-target.js';
import { addDays, weekStartOf } from './workhours.js';

/** Arıza yönetimi (Aşama 4). */
export const FAULT_STATUSES = ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'CANCELLED'] as const;
export type FaultStatus = (typeof FAULT_STATUSES)[number];
/** Açık sayılan durumlar (havuz + atanmış + sahada). */
export const OPEN_FAULT_STATUSES = ['OPEN', 'ASSIGNED', 'IN_PROGRESS'] as const;

/** Asansörün çalışma durumu: son kapatılan arızada seçilir. */
export const RUN_STATES = ['WORKING', 'WAITING_PARTS', 'NOT_WORKING'] as const;
export type RunState = (typeof RUN_STATES)[number];

/** Arıza sebebi (Liftdesk'teki gibi). */
export const FAULT_CAUSES = ['USER_ERROR', 'ORDINARY', 'EXTRAORDINARY'] as const;
export type FaultCause = (typeof FAULT_CAUSES)[number];

/** Başlangıç arıza kontrol listesi: Liftdesk'teki 15 madde (09.12.2026). */
export const DEFAULT_FAULT_CHECKLIST: Checklist = [
  {
    id: 'fault',
    title: 'Arıza kontrol listesi',
    items: [
      'Kat kapısı ve kilitleri',
      'Raylar ve patenler',
      'Valf bloğunun kontrolü',
      'Paraşüt blokları',
      'Kumanda panosu',
      'Keçelerin durumu',
      'Mekanizma ayakları',
      'Makine motor grubu',
      'Hidrolik yağ seviyesi',
      'Halat gerginliği',
      'OTM kata getirici',
      'Kabin ve kat kasetleri',
      'Katta duruş mesafeleri',
      'Makine dairesi',
      'Kabin aydınlatmaları',
    ].map((title, i) => ({ id: `f-${i + 1}`, title })),
  },
];

export const faultSettingsSchema = z.object({
  checklist: checklistSchema.default(DEFAULT_FAULT_CHECKLIST),
  /** Mahsur kalma ve nöbetçisiz mesai dışı arızada SMS alacak yetkililer (personel). */
  alertUserIds: z.array(z.uuid()).max(20).default([]),
  /** Mahsur kalma: bu kadar dakika içinde üstlenilmezse SMS tekrarlanır. */
  escalationMinutes: z.coerce.number().int().min(1).max(60).default(5),
  /** Ek istekler 1: acil parça talebi bu kadar dakika fiyatlanmazsa yetkililere bir kez tekrar uyarı. */
  partsEscalationMinutes: z.coerce.number().int().min(5).max(240).default(15),
  /** Ek istekler 1: müşteriye gönderilen parça teklifine mesai içinde bu kadar dakika cevap gelmezse ofise uyarı. */
  partsCustomerSilentMinutes: z.coerce.number().int().min(15).max(1440).default(120),
  /** Ar-Ge tur 8: sahaya varış hedef süreleri (mahsur / acil / normal, dakika). Eski kayıtta yoksa varsayılan. */
  targets: faultTargetsSchema.default({ ...DEFAULT_FAULT_TARGETS }),
});
export type FaultSettings = z.output<typeof faultSettingsSchema>;
export const DEFAULT_FAULT_SETTINGS: FaultSettings = {
  checklist: DEFAULT_FAULT_CHECKLIST,
  alertUserIds: [],
  escalationMinutes: 5,
  partsEscalationMinutes: 15,
  partsCustomerSilentMinutes: 120,
  targets: { ...DEFAULT_FAULT_TARGETS },
};

/** Ofiste (veya sahada telefonla gelen bildirimle) arıza açma. */
export const createFaultSchema = z.object({
  elevatorId: z.uuid(),
  description: z.string().trim().min(3, 'errors.required').max(1000, 'errors.too_long'),
  /** Gizlilik turu (19.12.2026): ofisin iç notu; müşteri tarafına ve forma hiç gitmez. */
  internalNote: z.string().trim().max(1000, 'errors.too_long').default(''),
  reporterName: z.string().trim().max(120, 'errors.too_long').default(''),
  reporterPhone: optionalPhoneSchema,
  trapped: z.boolean().default(false),
  /** Tasarım 34. tur: "Acil" öncelik (mahsur değilse); listede mahsurdan sonra, normalden önce gelir. */
  urgent: z.boolean().default(false),
  /** Bildirime göre asansör çalışmıyor. */
  notWorking: z.boolean().default(true),
  /** Doğrudan atama (fault.assign); boşsa havuz veya mesai dışında nöbetçi. */
  assigneeId: z.uuid().nullish(),
  /**
   * Çevrimdışı kuyruk (24.12.2026): istemcinin ürettiği tekil kimlik. Aynı firmada aynı kimlikle ikinci istek yeni arıza
   * açmaz; ilk arıza `duplicate: true` ile döner (bildirim/SMS ikinci kez gitmez).
   */
  clientId: z.uuid().optional(),
  /** Telefonda arızanın açıldığı an (çekimsizken gönderim gecikebilir). Gelecekteki an sunucu anına çekilir; 7 günden eskisi yok sayılır. */
  occurredAt: z.iso.datetime({ offset: true }).optional(),
});

export const assignFaultSchema = z.object({ userId: z.uuid() });
export const faultPrioritySchema = z.object({ urgent: z.boolean() });

// ---------- Erteleme (23.12.2026, Cenk kararı; docs/01 "Arıza erteleme") ----------

/** Ertelenebilen durumlar: açık ve sahaya gidilmemiş. Mahsur arıza ertelenmez. */
export const POSTPONABLE_FAULT_STATUSES = ['OPEN', 'ASSIGNED'] as const;
/** En çok bu kadar gün sonrasına ertelenir (yarından başlayarak). */
export const FAULT_POSTPONE_MAX_DAYS = 90;
/** Gün gelince atanan teknisyene ve ofise giden bildirim. */
export const FAULT_POSTPONED_DUE_NOTIFICATION = 'fault.postponed_due';

export const postponeFaultSchema = z.object({
  until: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.invalid_date')
    .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v, 'errors.invalid_date'),
  reason: z.string().trim().max(500, 'errors.too_long').default(''),
});
export type PostponeFaultInput = z.input<typeof postponeFaultSchema>;

/** Seçilebilen ilk ve son gün (Türkiye günü `today`'e göre). */
export const postponeRange = (today: string) => ({ min: addDays(today, 1), max: addDays(today, FAULT_POSTPONE_MAX_DAYS) });

/**
 * Kısayollar (23.12.2026, Cenk'in iOS örneği): yarın; bu hafta içinde (bu haftanın cuması, bugün cuma ya da sonrasıysa yok);
 * bu hafta sonu (cumartesi, bugün cumartesi/pazarsa yok); gelecek hafta (gelecek pazartesi).
 */
export const postponePresets = (today: string) => {
  const monday = weekStartOf(today);
  const friday = addDays(monday, 4);
  const saturday = addDays(monday, 5);
  return {
    tomorrow: addDays(today, 1),
    thisWeek: today < friday ? friday : null,
    weekend: today < saturday ? saturday : null,
    nextWeek: addDays(monday, 7),
  };
};

type PostponeView = { status: string; trapped: boolean; postponedUntil?: string | Date | null };
/** Ertele düğmesi görünür mü (yetki ayrıca: `fault.assign`). */
export const canPostponeFault = (f: PostponeView) => !f.trapped && (POSTPONABLE_FAULT_STATUSES as readonly string[]).includes(f.status);
/** "Ertelendi: 27 Ara" rozeti: açık (sahaya gidilmemiş) ve ertelenen gün bugün ya da sonra. */
export function activePostponement(f: PostponeView, today: string): string | null {
  const day = postponeDay(f.postponedUntil);
  return day && day >= today && (POSTPONABLE_FAULT_STATUSES as readonly string[]).includes(f.status) ? day : null;
}
/** Ofisin iç notu (müşteri görmez); kapanmış arızada da güncellenebilir. */
export const faultInternalNoteSchema = z.object({ internalNote: z.string().trim().max(1000, 'errors.too_long') });
export type FaultInternalNoteInput = z.output<typeof faultInternalNoteSchema>;

/**
 * 18.12.2026 (Cenk): ofisten "Arızayı gider". Asansörün son durumu seçilir: çalışıyor (arıza geçmişe düşer),
 * servis dışı (asansör arızalı görünmeye devam eder) ya da parça bekleniyor ("Parça bekleyen asansörler"de görünür).
 */
export const officeResolveFaultSchema = z.object({
  runState: z.enum(RUN_STATES, 'errors.required'),
  cause: z.enum(FAULT_CAUSES, 'errors.required'),
  note: z.string().trim().min(3, 'errors.required').max(2000, 'errors.too_long'),
  /** Arızayı gideren teknisyen (atanmış değilse); boşsa atanan kişi kalır. */
  technicianId: z.uuid().nullish(),
  /**
   * Denetim 24.12.2026 (backend-saha-08): arızada fiyat/müşteri onayı bekleyen ya da onaylanmış (takılmamış) parça talebi
   * varken ofis kapatamaz (409 `FAULT_HAS_OPEN_PART_REQUESTS`); `CANCEL` ile talepler ve bağlı teklifleri iptal edilerek kapatılır.
   */
  openPartRequests: z.enum(['CANCEL']).optional(),
});
export type OfficeResolveFaultInput = z.output<typeof officeResolveFaultSchema>;
export const cancelFaultSchema = z.object({ reason: z.string().trim().min(3, 'errors.reason_required').max(300, 'errors.too_long') });

/** Sahada başlatma (varış): QR/kod + konum; faultId yoksa o asansördeki arıza alınır ya da yeni açılır. */
export const arriveFaultSchema = z.object({
  code: z.string().trim().min(1).max(40),
  method: z.enum(['QR', 'MANUAL']),
  qrSkipReason: z.string().trim().max(300, 'errors.too_long').default(''),
  location: fieldLocationSchema.nullable(),
  faultId: z.uuid().optional(),
  /**
   * Telefondaki işlem anı (boşsa sunucu anı). "Önceki konum" tazeliği buna göre ölçülür; 24.12.2026'dan beri varış anı da
   * budur (çekimsiz kuyruktan geç gelen varışta süre doğru kalsın): [arızanın açılışı, şimdi] aralığına çekilir.
   */
  at: z.iso.datetime({ offset: true }).optional(),
  /**
   * Denetim 24.12.2026 (backend-saha-09): `faultId` verilmeden okutulan asansörde başkasına atanmış açık arıza varsa
   * yeni arıza sessizce açılmaz (409 `ELEVATOR_HAS_OPEN_FAULT`); teknisyen "yine de yeni arıza aç" derse `true` gelir.
   */
  confirmNew: z.boolean().optional(),
  /** Çevrimdışı kuyruk kimliği (isteğe bağlı). Varış doğal olarak tekrar güvenlidir: sahadaki arıza `resumed: true` döner. */
  clientId: z.uuid().optional(),
  description: z.string().trim().max(1000, 'errors.too_long').default(''),
  /** Ar-Ge tur 6 kalanları: QR okunmadı, ofis izin verdi (tek seferlik izin kaydı; MANUAL ile birlikte). */
  qrPermissionId: z.uuid().optional(),
});

/** Ar-Ge tur 6 kalanları: mahsur arızada "Yolcular kurtarıldı" (telefondaki an; boşsa sunucu anı). */
export const rescueFaultSchema = z.object({
  at: z.iso.datetime({ offset: true }).optional(),
  /** Çevrimdışı kuyruk kimliği (isteğe bağlı). İşaret bir kez yazılır; tekrar basış ilk anı döner. */
  clientId: z.uuid().optional(),
});
/** "Sonra döneceğim" (POST /faults/:id/leave-site): gövde isteğe bağlı. `at` telefonda basılan an ([varış, şimdi] aralığına çekilir). */
export const leaveSiteFaultSchema = z.object({ at: z.iso.datetime({ offset: true }).optional(), clientId: z.uuid().optional() }).default({});
export type LeaveSiteFaultInput = z.output<typeof leaveSiteFaultSchema>;
export type RescueFaultInput = z.output<typeof rescueFaultSchema>;
/** Yolcular kurtarıldı bildirimi (ofise, uygulama içi; SMS yok). */
export const FAULT_RESCUED_NOTIFICATION = 'fault.rescued';

/** Ar-Ge tur 6 kalanları: QR okunmuyorsa ofisten izin (tek seferlik, kişi + asansör + iş için). */
export const QR_PERMISSION_REASONS = ['NO_LABEL', 'DAMAGED', 'CAMERA'] as const;
export type QrPermissionReason = (typeof QR_PERMISSION_REASONS)[number];
export const QR_PERMISSION_KINDS = ['MAINTENANCE', 'FAULT'] as const;
export type QrPermissionKind = (typeof QR_PERMISSION_KINDS)[number];
export const QR_PERMISSION_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'USED'] as const;
export type QrPermissionStatus = (typeof QR_PERMISSION_STATUSES)[number];
/** Onaydan sonra izin bu kadar saat geçerlidir. */
export const QR_PERMISSION_VALID_HOURS = 12;
export const QR_PERMISSION_REQUESTED_NOTIFICATION = 'field.qr_permission_requested';
export const QR_PERMISSION_APPROVED_NOTIFICATION = 'field.qr_permission_approved';
export const QR_PERMISSION_REJECTED_NOTIFICATION = 'field.qr_permission_rejected';
export const qrPermissionCreateSchema = z
  .object({
    kind: z.enum(QR_PERMISSION_KINDS),
    /** Asansör kodu (etiketteki AL-…); arızada boş bırakılabilir (arızanın asansörü alınır). */
    code: z.string().trim().max(40).default(''),
    faultId: z.uuid().optional(),
    reason: z.enum(QR_PERMISSION_REASONS, 'errors.required'),
    note: z.string().trim().max(300, 'errors.too_long').default(''),
    /** Çevrimdışı kuyruk kimliği (isteğe bağlı). Aynı iş için bekleyen istek varken yenisi açılmaz (`duplicate: true`). */
    clientId: z.uuid().optional(),
  })
  .refine((v) => (v.kind === 'FAULT' ? !!v.faultId : v.code.length > 0), { message: 'errors.required', path: ['code'] });
export type QrPermissionCreateInput = z.output<typeof qrPermissionCreateSchema>;
export const qrPermissionListSchema = z.object({
  mine: z.enum(['1', 'true', '0', 'false']).optional(),
  status: z.enum([...QR_PERMISSION_STATUSES, 'ALL']).default('PENDING'),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export const qrPermissionDecideSchema = z.object({ note: z.string().trim().max(300, 'errors.too_long').default('') });
/** İzin hâlâ kullanılabilir mi (onaylı, kullanılmamış, süresi dolmamış). */
export const qrPermissionUsable = (r: { status: string; decidedAt: Date | string | null; usedAt?: Date | string | null }, now: Date) =>
  r.status === 'APPROVED' && !r.usedAt && !!r.decidedAt && now.getTime() - new Date(r.decidedAt).getTime() <= QR_PERMISSION_VALID_HOURS * 3_600_000;

export const completeFaultSchema = z.object({
  faultyItems: z.array(z.string().max(40)).max(100).default([]),
  runState: z.enum(RUN_STATES, 'errors.required'),
  cause: z.enum(FAULT_CAUSES, 'errors.required'),
  /** Kullanılan parçalar; listeden seçilenler (materialId) stoktan düşer (Aşama 6). */
  parts: fieldPartsSchema,
  note: z.string().trim().max(2000, 'errors.too_long').default(''),
  signerName: z.string().trim().max(120, 'errors.too_long').default(''),
  managerInformed: z.boolean().default(false),
  completedAt: z.iso.datetime({ offset: true }),
  /**
   * Ek istekler 1: arızada fiyat/müşteri onayı bekleyen parça talebi varken kapatma, teknisyen "parçasız kapat"ı
   * onaylamadıysa 409 PARTS_REQUEST_PENDING ile durur.
   */
  closeWithPendingParts: z.boolean().default(false),
});
export type CompleteFaultInput = z.output<typeof completeFaultSchema>;

const listDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.invalid_date').refine((v) => !Number.isNaN(Date.parse(v)), 'errors.invalid_date');

export const FAULT_TABS = ['open', 'resolved', 'all'] as const;
export const faultListSchema = z.object({
  tab: z.enum(FAULT_TABS).default('open'),
  status: z.enum(FAULT_STATUSES).optional(),
  assigneeId: z.uuid().optional(),
  elevatorId: z.uuid().optional(),
  region: z.string().trim().max(80).optional(),
  trapped: z.enum(['true']).optional(),
  /** Tasarım 34. tur: yalnız "Acil" işaretliler (mahsur hariç) */
  /** 18.12: cari kartındaki geçmiş arızalar */
  customerId: z.uuid().optional(),
  urgent: z.enum(['true']).optional(),
  /** Ek istekler 1: "Parça onayı bekliyor" rozetliler */
  awaitingParts: z.enum(['true']).optional(),
  /** Ek istekler 1: açılış tarihi aralığı (Türkiye günü, iki uç dahil) */
  from: listDate.optional(),
  to: listDate.optional(),
  /** Ek istekler 1: sebep; NONE = sebebi henüz yok (kapanmamış) */
  cause: z.enum([...FAULT_CAUSES, 'NONE']).optional(),
  /**
   * Ek istekler 1: yalnız "en çok arıza" sayımına girenler (iptal ve kullanıcı hatası hariç). Asansör satırından
   * açılan listedeki sayı satırdaki toplamla aynı olsun diye.
   */
  counted: z.enum(['true']).optional(),
  /** Ar-Ge tur 8: "Gecikenler" — açık, sahaya varılmamış ve hedef süresi geçmiş arızalar. */
  overdue: z.enum(['true']).optional(),
  q: z.string().trim().max(100).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/**
 * Arızadan müşteriye elle SMS (20.12.2026, ofis kullanıcı denemesi): ofis hazır metinlerden birini seçip ya da yazıp
 * bina yöneticisine, arızayı bildirene, carinin telefonuna veya başka bir numaraya gönderir. Metnin başına firma adı
 * eklenir. Carinin SMS ayarı geçerlidir; sessiz saatte sabahı bekler, ofis "hemen gönder" derse beklemez.
 */
export const FAULT_SMS_TARGETS = ['MANAGER', 'REPORTER', 'CUSTOMER', 'OTHER'] as const;
export type FaultSmsTarget = (typeof FAULT_SMS_TARGETS)[number];
/** En çok 2 SMS (Türkçe karakterli SMS 70 harf/parça; firma adıyla birlikte). */
export const FAULT_SMS_MAX = 300;
/** Hazır metinler (çeviri: faults.sms.preset.*). */
export const FAULT_SMS_PRESETS = ['RECEIVED', 'ON_THE_WAY', 'PARTS', 'FIXED', 'CALL_US'] as const;
export type FaultSmsPreset = (typeof FAULT_SMS_PRESETS)[number];

export const faultSmsSchema = z
  .object({
    target: z.enum(FAULT_SMS_TARGETS),
    phone: optionalPhoneSchema,
    text: z.string().trim().min(1, 'errors.required').max(FAULT_SMS_MAX, 'errors.too_long'),
    /** Sessiz saati bekleme (ofisin bilerek gönderdiği gece mesajı). */
    now: z.boolean().default(false),
  })
  .refine((v) => v.target !== 'OTHER' || !!v.phone, { message: 'errors.required', path: ['phone'] });
export type FaultSmsInput = z.output<typeof faultSmsSchema>;
