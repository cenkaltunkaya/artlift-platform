import { z } from 'zod';
import { normalizePhone } from './phone.js';

/**
 * Cari > Bina > Asansör kayıtları (Aşama 1).
 * Sabit listeler kodda; ekranda çeviri dosyasından gösterilir (customer.type.*, elevator.type.* ...).
 */
export const CUSTOMER_TYPES = ['CORPORATE', 'INDIVIDUAL'] as const;
/** Aday (teklif aşamasında) veya müşteri (Aşama 7). Aday cari bakım listesine, portala ve QR etiketine girmez. */
export const CUSTOMER_STATUSES = ['ACTIVE', 'PROSPECT'] as const;
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];
export type CustomerType = (typeof CUSTOMER_TYPES)[number];

export const ELEVATOR_TYPES = [
  'PASSENGER',
  'FREIGHT',
  'STRETCHER',
  'HYDRAULIC',
  'MRL',
  'GOODS_PASSENGER',
  'DUMBWAITER',
  'VEHICLE',
  'PLATFORM',
  'ESCALATOR',
  'OTHER',
] as const;
export type ElevatorType = (typeof ELEVATOR_TYPES)[number];

/** Periyodik kontrol etiketi (yeşil/mavi/sarı/kırmızı) veya etiketsiz. */
export const LABEL_COLORS = ['GREEN', 'BLUE', 'YELLOW', 'RED', 'NONE'] as const;
export type LabelColor = (typeof LABEL_COLORS)[number];

/** Aşama 8: tahrik tipi (son muayene formu buna göre gelir). Boş olabilir. */
export const DRIVE_TYPES = ['HYDRAULIC', 'TRACTION_MR', 'TRACTION_MRL'] as const;
export type DriveType = (typeof DRIVE_TYPES)[number];

/** Aşama 8: montajdaki asansör (INSTALLING) bakım listesine, sözleşmeye, portal kaydına ve borca girmez. */
export const ELEVATOR_LIFECYCLES = ['ACTIVE', 'INSTALLING'] as const;
export type ElevatorLifecycle = (typeof ELEVATOR_LIFECYCLES)[number];

export const WARRANTY_STATUSES = ['UNKNOWN', 'IN_WARRANTY', 'OUT_OF_WARRANTY'] as const;
export type WarrantyStatus = (typeof WARRANTY_STATUSES)[number];

/** Ar-Ge tur 11: garanti bitişine bu kadar gün kala ofise bir kez bildirim; listede "Garantisi bitenler" süzgeci. */
export const WARRANTY_NOTICE_DAYS = 60;

/**
 * Asansör garantide mi (Ar-Ge tur 11). Garanti bitişi girilmişse bugün (Türkiye günü, YYYY-MM-DD) bitişten sonra
 * değilse garantidedir; "Garanti dışı" elle seçilmişse garantide sayılmaz. Bitiş yoksa yalnız "Garantide" seçimi geçerli.
 */
export function warrantyInfo(e: { warrantyStatus: string; warrantyUntil: string | null }, today: string): { active: boolean; until: string | null; daysLeft: number | null } {
  const until = e.warrantyUntil ? e.warrantyUntil.slice(0, 10) : null;
  if (e.warrantyStatus === 'OUT_OF_WARRANTY') return { active: false, until, daysLeft: null };
  if (!until) return { active: e.warrantyStatus === 'IN_WARRANTY', until: null, daysLeft: null };
  const daysLeft = Math.round((Date.parse(`${until}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  return { active: daysLeft >= 0, until, daysLeft };
}

/** Garanti bitişi: teslim günü + ay (ay sonu taşmaz: 31.01 + 1 ay = 28/29.02). */
export function warrantyEnd(handover: string, months: number): string {
  const [y, m, d] = handover.slice(0, 10).split('-').map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/** Asansörün sisteme özel, değişmeyen kısa kodu: AL-00123. QR etiketine basılır. */
export const ELEVATOR_CODE_PREFIX = 'AL-';
export function formatElevatorCode(no: number): string {
  return `${ELEVATOR_CODE_PREFIX}${String(no).padStart(5, '0')}`;
}

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, 'errors.too_long')
    .nullish()
    .transform((v) => (v === undefined ? undefined : v ? v : null));
const required = (max: number) => z.string().trim().min(1, 'errors.required').max(max, 'errors.too_long');

/** Boş bırakılabilen telefon; doluysa E.164'e çevrilir. */
export const optionalPhoneSchema = z
  .string()
  .nullish()
  .transform((v, ctx) => {
    if (v === undefined) return undefined;
    if (!v || !v.trim()) return null;
    const p = normalizePhone(v);
    if (!p) {
      ctx.addIssue({ code: 'custom', message: 'errors.invalid_phone' });
      return z.NEVER;
    }
    return p;
  });

const email = z
  .union([z.literal(''), z.email('errors.invalid_email')])
  .nullish()
  .transform((v) => (v ? v.toLowerCase() : v === undefined ? undefined : null));

/** Boş metin → null; sayı değilse hata. */
const optionalInt = (min: number, max: number) =>
  z
    .union([z.number(), z.string()])
    .nullish()
    .transform((v, ctx) => {
      if (v === undefined) return undefined;
      if (v === null || v === '') return null;
      const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
      if (!Number.isInteger(n) || n < min || n > max) {
        ctx.addIssue({ code: 'custom', message: 'errors.invalid_number' });
        return z.NEVER;
      }
      return n;
    });

const optionalCoord = (limit: number) =>
  z
    .union([z.number(), z.string()])
    .nullish()
    .transform((v, ctx) => {
      if (v === undefined) return undefined;
      if (v === null || v === '') return null;
      const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
      if (!Number.isFinite(n) || Math.abs(n) > limit) {
        ctx.addIssue({ code: 'custom', message: 'errors.invalid_coordinate' });
        return z.NEVER;
      }
      return Math.round(n * 1e7) / 1e7;
    });

/** gg.aa.yyyy değil, ISO tarih (2026-12-08). Boş → null. */
const optionalDate = z
  .string()
  .nullish()
  .transform((v, ctx) => {
    if (v === undefined) return undefined;
    if (!v) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) {
      ctx.addIssue({ code: 'custom', message: 'errors.invalid_date' });
      return z.NEVER;
    }
    return v;
  });

/** Kişi rehberi (20.12.2026). Rehberdeki kişinin türü. */
export const CONTACT_KINDS = ['BUILDING_MANAGER', 'CARETAKER', 'CUSTOMER_CONTACT', 'ADMIN', 'TECHNICIAN', 'OFFICE', 'OTHER'] as const;
export type ContactKind = (typeof CONTACT_KINDS)[number];
/** Carideki yetkilinin sıfatı (rehber türlerinin müşteri tarafı). */
export const CUSTOMER_CONTACT_ROLES = ['BUILDING_MANAGER', 'CARETAKER', 'CUSTOMER_CONTACT', 'ADMIN', 'OTHER'] as const;
export type CustomerContactRole = (typeof CUSTOMER_CONTACT_ROLES)[number];

const contactFields = {
  name: required(120),
  phone: optionalPhoneSchema,
  email,
  kind: z.enum(CONTACT_KINDS),
  organization: text(120),
  note: text(1000),
};
export const createContactSchema = z.object({ ...contactFields, kind: contactFields.kind.default('OTHER') });
export type CreateContactInput = z.input<typeof createContactSchema>;
export const updateContactSchema = z.object(contactFields).partial().extend({ version: z.number().int() });
export const contactListSchema = z.object({
  q: z.string().trim().max(100).optional(),
  kind: z.enum(CONTACT_KINDS).optional(),
  archived: z.enum(['true', 'false', 'all']).default('false'),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

const customerFields = {
  type: z.enum(CUSTOMER_TYPES),
  name: required(200),
  code: text(40),
  contactName: text(120),
  /** Rehberden seçilen yetkili; boşsa ve contactName doluysa sunucu rehberde eşini bulur ya da yeni kişi açar. */
  contactId: z.uuid().nullish(),
  contactRole: z.enum(CUSTOMER_CONTACT_ROLES).nullish(),
  phone: optionalPhoneSchema,
  email,
  city: text(60),
  district: text(60),
  address: text(500),
  taxNumber: z
    .string()
    .trim()
    .nullish()
    .transform((v, ctx) => {
      if (v === undefined) return undefined;
      if (!v) return null;
      if (!/^\d{10,11}$/.test(v)) {
        ctx.addIssue({ code: 'custom', message: 'errors.invalid_tax_number' });
        return z.NEVER;
      }
      return v;
    }),
  taxOffice: text(80),
  smsEnabled: z.boolean(),
  emailEnabled: z.boolean(),
  eInvoice: z.boolean(),
  addVat: z.boolean(),
  /** Aşama 10: bakım borcunda uygulanan varsayılan KDV tevkifatı (onda kaç; 0 = yok) */
  defaultWithholdingTenths: z.coerce.number().int().refine((n) => [0, 2, 5, 7, 9].includes(n), 'errors.invalid_number'),
  /** Aşama 10: vade günü (borç tarihine eklenir; 0 = işlem günü) */
  paymentTermDays: z.coerce.number().int().min(0, 'errors.invalid_number').max(365, 'errors.invalid_number'),
  notes: text(2000),
  /** Yönetim şirketi (26.12.2026, ADR-0013): apartman yönetim şirketi; altına yönettiği binalar (bağlı cariler) eklenir. */
  isManagementCompany: z.boolean(),
  /** Bu cariyi yöneten yönetim şirketi; null = bağlı değil. */
  parentCustomerId: z.uuid().nullish(),
};

export const createCustomerSchema = z
  .object({
    ...customerFields,
    type: customerFields.type.default('CORPORATE'),
    smsEnabled: customerFields.smsEnabled.default(true),
    emailEnabled: customerFields.emailEnabled.default(true),
    eInvoice: customerFields.eInvoice.default(false),
    addVat: customerFields.addVat.default(true),
    defaultWithholdingTenths: customerFields.defaultWithholdingTenths.default(0),
    paymentTermDays: customerFields.paymentTermDays.default(0),
    isManagementCompany: customerFields.isManagementCompany.default(false),
    /** Aday cari ad + telefonla açılabilir; vergi bilgisi sonra. "Müşteriye dönüştür" ile ACTIVE olur. */
    status: z.enum(CUSTOMER_STATUSES).default('ACTIVE'),
  })
  .superRefine((c, ctx) => {
    if (c.status === 'PROSPECT' && !c.phone) ctx.addIssue({ code: 'custom', message: 'errors.required', path: ['phone'] });
  });
export type CreateCustomerInput = z.input<typeof createCustomerSchema>;
/** Aday → müşteri dönüştürme: SMS ayarı onay penceresinde görülür ve istenirse değiştirilir. */
export const convertCustomerSchema = z.object({ smsEnabled: z.boolean().optional() });

export const updateCustomerSchema = z.object(customerFields).partial().extend({ version: z.number().int() });
export type UpdateCustomerInput = z.input<typeof updateCustomerSchema>;

const buildingFields = {
  customerId: z.uuid(),
  name: required(200),
  region: text(80),
  city: text(60),
  district: text(60),
  address: text(500),
  latitude: optionalCoord(90),
  longitude: optionalCoord(180),
  managerName: text(120),
  /** Rehberden seçilen yönetici; boşsa ve managerName doluysa sunucu rehberde eşini bulur ya da yeni kişi açar. */
  managerContactId: z.uuid().nullish(),
  managerPhone: optionalPhoneSchema,
  /** Aşama 11: yöneticinin e-postası (müşteri e-postaları önce buraya, yoksa carinin e-postasına gider) */
  managerEmail: email,
  notes: text(2000),
  /** Sakinler ve görevliler hesap ekstresini portalda görsün (19.12.2026'dan beri varsayılan açık; yalnızca tek binalı caride geçerli) */
  residentsSeeBalance: z.boolean(),
};
export const createBuildingSchema = z.object({ ...buildingFields, residentsSeeBalance: buildingFields.residentsSeeBalance.default(true) });
export type CreateBuildingInput = z.input<typeof createBuildingSchema>;
export const updateBuildingSchema = z.object(buildingFields).partial().extend({ version: z.number().int() });
export type UpdateBuildingInput = z.input<typeof updateBuildingSchema>;

const elevatorFields = {
  buildingId: z.uuid(),
  name: required(200),
  type: z.enum(ELEVATOR_TYPES),
  driveType: z.enum(DRIVE_TYPES).nullish(),
  identityNo: text(40),
  brand: text(80),
  installYear: optionalInt(1900, 2100),
  capacityKg: optionalInt(0, 100000),
  stopCount: optionalInt(0, 300),
  installerCompany: text(120),
  labelColor: z.enum(LABEL_COLORS),
  labelDate: optionalDate,
  labelValidUntil: optionalDate,
  detectionReportDone: z.boolean(),
  warrantyStatus: z.enum(WARRANTY_STATUSES),
  warrantyUntil: optionalDate,
  /** Ar-Ge tur 11: montaj teslim tarihi (montaj iş emri teslim edilince kendiliğinden yazılır; elle de girilebilir). */
  handoverDate: optionalDate,
  maintenanceTechnicianId: z.uuid().nullish(),
  /** Bakım planlama: her ayın kaçında bakım yapılır (1-28; 29-31 her ayda olmadığı için yok). */
  maintenanceDay: optionalInt(1, 28),
  faultTechnicianId: z.uuid().nullish(),
  notes: text(2000),
};
export const createElevatorSchema = z.object({
  ...elevatorFields,
  type: elevatorFields.type.default('PASSENGER'),
  labelColor: elevatorFields.labelColor.default('NONE'),
  detectionReportDone: elevatorFields.detectionReportDone.default(false),
  warrantyStatus: elevatorFields.warrantyStatus.default('UNKNOWN'),
});
export type CreateElevatorInput = z.input<typeof createElevatorSchema>;
export const updateElevatorSchema = z.object(elevatorFields).partial().extend({ version: z.number().int() });
export type UpdateElevatorInput = z.input<typeof updateElevatorSchema>;

/**
 * Cariye doğrudan asansör ekleme (26.12.2026 Cenk: tek apartmanda bina ayrıca açtırılmaz).
 * Carinin etkin binası yoksa sunucu cari adıyla bir bina açar; tek binası varsa onu kullanır;
 * birden çok binası (blok) varsa `buildingId` zorunludur. Asansörler "Asansör 1, 2..." adıyla açılır,
 * ayrıntıları sonra asansör kartından tamamlanır.
 */
export const QUICK_ELEVATOR_MAX = 20;
export const quickElevatorsSchema = z.object({
  count: z.coerce.number().int().min(1, 'errors.invalid_number').max(QUICK_ELEVATOR_MAX, 'errors.invalid_number'),
  buildingId: z.uuid().optional(),
  /** Ad öneki (ekran dilinde "Asansör" / "Elevator"); boşsa "Asansör". */
  baseName: z.string().trim().min(1).max(60).optional(),
});
export type QuickElevatorsInput = z.input<typeof quickElevatorsSchema>;

/** Liste sorgusu: arama, durum (aktif/arşiv), üst kayıt filtresi, sayfalama. */
export const registryListSchema = z.object({
  q: z.string().trim().max(100).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  archived: z
    .enum(['true', 'false', 'all'])
    .default('false'),
  customerId: z.uuid().optional(),
  buildingId: z.uuid().optional(),
  region: z.string().trim().max(80).optional(),
  labelColor: z.enum(LABEL_COLORS).optional(),
  technicianId: z.uuid().optional(),
  /** 18.12 (Cenk): "Parça bekleyen asansörler" / servis dışı süzgeci */
  runState: z.enum(['WORKING', 'WAITING_PARTS', 'NOT_WORKING']).optional(),
  /** Cari durumu: varsayılan yalnızca müşteriler (aday cariler "PROSPECT" veya "all" ile). */
  customerStatus: z.enum(['ACTIVE', 'PROSPECT', 'all']).optional(),
  /** Yalnız yönetim şirketleri (cari formundaki "Yönetim şirketi" seçimi için). */
  management: z.enum(['true']).optional(),
  /** Ar-Ge tur 11: "Garantisi bitenler (60 gün)" — garanti bitişi bugünden itibaren 60 gün içinde olanlar. */
  warranty: z.enum(['EXPIRING']).optional(),
  /**
   * Sütuna göre sıralama (24.12.2026 denetim, ekran-masaustu-saha-04): anahtar, başında "-" varsa azalan. Bilinmeyen
   * anahtar varsayılan sıraya düşer. Cari: name, contact, buildings, elevators. Asansör: name, building, region, label,
   * technician.
   */
  sort: z.string().regex(/^-?[a-zA-Z]{1,20}$/).optional(),
});
export type RegistryListQuery = z.input<typeof registryListSchema>;

/** QR etiketi toplu yazdırma: en fazla 500 asansör. */
export const labelPrintSchema = z.object({ ids: z.array(z.uuid()).min(1).max(500) });

/**
 * Arama anahtarı: küçük harf (Türkçe kurallarıyla), Türkçe harfler sadeleştirilmiş, boşluklar tekilleştirilmiş.
 * "ÖZEL Eğitim" → "ozel egitim". Hem kayıt hem arama metnine uygulanır; "ozel" yazan "Özel"i bulur.
 */
export function searchKey(...parts: (string | null | undefined)[]): string {
  return parts
    .filter(Boolean)
    .join(' ')
    .toLocaleLowerCase('tr')
    .replace(/[çğıöşüâîû]/g, (c) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' })[c]!)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Arama kelimeleri, Türkçe ünsüz yumuşamasına dayanıklı: "kontak" yazınca "kontağı",
 * "kilit" yazınca "kilidi" de bulunur. Harflerden oluşan 4+ harfli kelimenin sonundaki
 * k/g/p/b/t/d/c harfi atılır (anahtar zaten ğ→g, ç→c çevrilmiş haldedir).
 */
export function searchWords(q: string | null | undefined): string[] {
  return searchKey(q)
    .split(' ')
    .filter(Boolean)
    .map((w) => (w.length >= 4 && /^[a-z]+$/.test(w) && /[kgpbtdc]$/.test(w) ? w.slice(0, -1) : w));
}

/** Asansörlere toplu teknisyen atama (Aşama 2). userId null = atamayı kaldır. */
export const TECHNICIAN_ROLES = ['MAINTENANCE', 'FAULT', 'BOTH'] as const;
export const assignTechnicianSchema = z.object({
  ids: z.array(z.uuid()).min(1).max(1000),
  role: z.enum(TECHNICIAN_ROLES),
  userId: z.uuid().nullable(),
});

/** Liftdesk'ten gelen personel adını sistemdeki kişiyle eşleştirir (yalnızca boş atamalar doldurulur). */
export const technicianMatchSchema = z.object({
  name: z.string().trim().min(1).max(120),
  userId: z.uuid(),
});

/**
 * 19.12.2026 (tek teknisyen seçici): staff-options'a iş yükü ve izin bilgisi. `workload=true` olmadan yanıt değişmez.
 * İzin aralığı verilmezse bugün (Türkiye saati) kullanılır; bitiş başlangıçtan önce olamaz, en çok 92 gün.
 */
export const staffOptionsSchema = z
  .object({
    workload: z.enum(['true']).optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
  })
  .refine((v) => !v.from || !v.to || v.to >= v.from, { path: ['to'], message: 'RANGE_INVALID' })
  .refine((v) => !v.from || !v.to || (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 <= 92, { path: ['to'], message: 'RANGE_TOO_LONG' });

/** İş yükü ve izin bilgisini görebilen (atama/planlama yapan) izinler; biri yeterlidir. */
export const TECHNICIAN_PICKER_PERMISSIONS = [
  'fault.assign',
  'maintenance.manage',
  'workorder.manage',
  'inspection.manage',
  'oncall.manage',
  'elevator.assign_technician',
  'elevator.create',
  'elevator.update',
] as const;

/**
 * 24.12.2026 denetim (urun-17): bina görevlisine verilen kurtarma eğitimi kaydı (yönetmelik: yılda en az bir kez).
 * `remind` açıkken bir yıl dolmadan 14 gün önce kaydı girene "yenilenecek" görevi açılır.
 */
export const RESCUE_TRAINING_VALID_DAYS = 365;
export const RESCUE_TRAINING_REMIND_BEFORE_DAYS = 14;
export const createRescueTrainingSchema = z.object({
  trainedOn: z.iso.date(),
  trainerName: z.string().trim().min(1).max(120),
  traineeName: z.string().trim().min(1).max(120),
  traineeRole: z.string().trim().max(80).optional(),
  note: z.string().trim().max(1000).optional(),
  remind: z.boolean().default(true),
});
/** Eğitimin geçerlilik durumu: yok / geçerli / yakında doluyor (30 gün) / süresi doldu. */
export function rescueTrainingState(lastTrainedOn: string | null, today: string): 'NONE' | 'VALID' | 'DUE_SOON' | 'EXPIRED' {
  if (!lastTrainedOn) return 'NONE';
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${lastTrainedOn}T00:00:00Z`)) / 86_400_000);
  if (days >= RESCUE_TRAINING_VALID_DAYS) return 'EXPIRED';
  if (days >= RESCUE_TRAINING_VALID_DAYS - 30) return 'DUE_SOON';
  return 'VALID';
}

/**
 * 24.12.2026 denetim (guvenlik-04): "yalnız kendi işleri" kapsamındaki kişi bir günde bundan çok FARKLI arama yaparsa
 * yetkiliye bir kez bildirim gider (arama engellenmez).
 */
export const SCOPED_SEARCH_DAILY_ALERT = 60;

/**
 * 24.12.2026 denetim (urun-18): firmanın kendi belgeleri (TSE hizmet yeterlilik belgesi, sorumluluk sigortası, yetki
 * belgeleri). Bitişe 60 ve 30 gün kala kaydı girene hatırlatma görevi açılır (`remind`).
 */
export const COMPANY_DOCUMENT_REMIND_DAYS = [60, 30] as const;
export const companyDocumentSchema = z.object({
  name: z.string().trim().min(1, 'errors.required').max(120),
  docNo: z.string().trim().max(60).optional().default(''),
  validUntil: z.iso.date().nullish(),
  note: z.string().trim().max(500).optional().default(''),
  remind: z.boolean().default(true),
});
/** Belge dosyası: fotoğraf ya da PDF. */
export const COMPANY_DOCUMENT_FILE_MAX_BYTES = 10 * 1024 * 1024;
/** Belgenin durumu: bitiş tarihi yok / geçerli / 60 gün içinde bitiyor / süresi doldu. */
export function companyDocumentState(validUntil: string | null, today: string): 'NO_DATE' | 'VALID' | 'DUE_SOON' | 'EXPIRED' {
  if (!validUntil) return 'NO_DATE';
  if (validUntil < today) return 'EXPIRED';
  const days = Math.round((Date.parse(`${validUntil}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  return days <= COMPANY_DOCUMENT_REMIND_DAYS[0] ? 'DUE_SOON' : 'VALID';
}
