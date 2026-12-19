import { z } from 'zod';
import { normalizePhone } from './phone.js';

/**
 * Aşama 15: test verisi tarama listesi (gereksinimler "Aşama 15 kararları" B.5 ve Karar 6, mimari 15.9).
 * Tarama yalnız okur; hiçbir şey silinmez. Liste canlıya geçiş günü sahibin onayına sunulur.
 */

/** Aranan sözcükler (küçük harfle; eşleşme büyük/küçük harf duyarsızdır). */
export const TEST_WORDS = ['test', 'e2e', 'deneme'] as const;
export type TestWord = (typeof TEST_WORDS)[number];

/**
 * Sözcük, önünde ve arkasında HARF olmadan geçmeli: "TEST Cari", "E2E-Blok 12", "Deneme_3", "Cari (test)" eşleşir;
 * "Testere", "Denemek", "Yük testi", "Protest" eşleşmez. \p{L} Türkçe harfleri (İ, ı, ş, ğ...) de harf sayar; aranan
 * sözcüklerde i/ı olmadığı için Türkçe büyük/küçük harf dönüşümü sorun çıkarmaz.
 */
const WORD_RE = /(?<!\p{L})(test|e2e|deneme)(?!\p{L})/iu;

/** Metin eşleşirse sözcüğü ve yerini döner (başta mı, içinde ayrı sözcük olarak mı). */
export function matchTestText(text: string | null | undefined): { word: TestWord; at: 'start' | 'word' } | null {
  if (!text) return null;
  const s = text.trim();
  const m = WORD_RE.exec(s);
  if (!m) return null;
  return { word: m[1]!.toLowerCase() as TestWord, at: m.index === 0 ? 'start' : 'word' };
}

/**
 * Açıkça sahte telefon aralıkları (E.164 öneki). Bilerek dar tutulur, gerçek hat yakalanmasın:
 * - `+90500000`: 0500 000 xx xx. Tohum hesabı (0500 000 00 00) ve uygulama testleri bu bloğu kullanır.
 * - `+9053900000`: 0539 000 00 xx (100 numara). Uçtan uca testler 0539 + rastgele 7 hane üretir; 0539'un tamamı
 *   gerçek Turkcell hattıdır, bu yüzden yalnız en baştaki küçük blok sayılır. Diğer e2e hesapları adlarındaki "E2E" ile yakalanır.
 */
export const FAKE_PHONE_PREFIXES = ['+90500000', '+9053900000'] as const;

export function isFakePhone(phone: string | null | undefined): boolean {
  if (!phone) return false;
  const e164 = normalizePhone(phone);
  return !!e164 && FAKE_PHONE_PREFIXES.some((p) => e164.startsWith(p));
}

/** Grup başına dönen en çok satır (toplam sayı özette). */
export const CLEANUP_LIST_LIMIT = 500;

export const cleanupFieldSchema = z.enum(['name', 'code', 'title', 'description', 'firstName', 'lastName', 'phone', 'managerPhone']);
export type CleanupField = z.infer<typeof cleanupFieldSchema>;

/** Neden: TEXT_START = alan sözcükle başlıyor, TEXT_WORD = alanda ayrı sözcük olarak geçiyor, FAKE_PHONE = sahte telefon. */
export const cleanupReasonSchema = z.object({
  code: z.enum(['TEXT_START', 'TEXT_WORD', 'FAKE_PHONE']),
  field: cleanupFieldSchema,
  word: z.enum(TEST_WORDS).optional(),
});
export type CleanupReason = z.infer<typeof cleanupReasonSchema>;

const count = z.number().int().nonnegative();

export const cleanupCustomerSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  code: z.string().nullable(),
  archived: z.boolean(),
  reasons: z.array(cleanupReasonSchema),
  counts: z.object({
    buildings: count,
    elevators: count,
    faults: count,
    maintenances: count,
    quotes: count,
    contracts: count,
    workOrders: count,
    payments: count,
    accountEntries: count,
  }),
  /** Bakiye (borç +, alacak −), TRY, 2 hane metin */
  balance: z.string(),
});

export const cleanupBuildingSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  customerId: z.uuid(),
  customerName: z.string(),
  archived: z.boolean(),
  reasons: z.array(cleanupReasonSchema),
  counts: z.object({ elevators: count, faults: count, maintenances: count, quotes: count, workOrders: count }),
});

export const cleanupElevatorSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  buildingName: z.string(),
  archived: z.boolean(),
  reasons: z.array(cleanupReasonSchema),
  counts: z.object({ faults: count, maintenances: count }),
});

export const cleanupUserSchema = z.object({
  id: z.uuid(),
  firstName: z.string(),
  lastName: z.string(),
  /** Maskeli: "+90 500 *** ** 00" */
  phone: z.string(),
  roles: z.array(z.string()),
  status: z.enum(['ACTIVE', 'PENDING', 'INACTIVE']),
  archived: z.boolean(),
  /** Taramayı yapan kişinin kendisi (silinmemesi gereken hesap olabilir) */
  self: z.boolean(),
  reasons: z.array(cleanupReasonSchema),
});

export const cleanupMaterialSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  archived: z.boolean(),
  reasons: z.array(cleanupReasonSchema),
});

export const cleanupDepotSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  archived: z.boolean(),
  reasons: z.array(cleanupReasonSchema),
});

/** Test carisine/asansörüne bağlı olmayan ama metni eşleşen arıza, teklif, iş emri. */
export const cleanupDocumentSchema = z.object({
  id: z.uuid(),
  number: z.string(),
  /** Arıza açıklaması / teklif ve iş emri başlığı (en çok 140 karakter) */
  text: z.string(),
  /** Bağlam: arızada asansör ve bina, teklif ve iş emrinde cari */
  context: z.string(),
  reasons: z.array(cleanupReasonSchema),
});

const groupCounts = z.object({
  customers: count,
  buildings: count,
  elevators: count,
  users: count,
  materials: count,
  depots: count,
  faults: count,
  quotes: count,
  workOrders: count,
});

export const dataCleanupScanSchema = z.object({
  generatedAt: z.iso.datetime(),
  summary: z.object({
    /** Her grupta eşleşen kayıt sayısı (listeler en çok CLEANUP_LIST_LIMIT satır) */
    matched: groupCounts,
    /**
     * Test kümesine girmeyen (gerçek görünen) iş kayıtları. Hepsi 0 ise Karar 6'ya göre veritabanı sıfırlanabilir;
     * değilse liste sahibe onaylatılır ve yalnız onlar silinir.
     */
    real: z.object({ customers: count, faults: count, maintenances: count, quotes: count, payments: count }),
  }),
  customers: z.array(cleanupCustomerSchema),
  buildings: z.array(cleanupBuildingSchema),
  elevators: z.array(cleanupElevatorSchema),
  users: z.array(cleanupUserSchema),
  materials: z.array(cleanupMaterialSchema),
  depots: z.array(cleanupDepotSchema),
  faults: z.array(cleanupDocumentSchema),
  quotes: z.array(cleanupDocumentSchema),
  workOrders: z.array(cleanupDocumentSchema),
});
export type DataCleanupScan = z.infer<typeof dataCleanupScanSchema>;
export type CleanupCustomer = z.infer<typeof cleanupCustomerSchema>;
export type CleanupBuilding = z.infer<typeof cleanupBuildingSchema>;
export type CleanupElevator = z.infer<typeof cleanupElevatorSchema>;
export type CleanupUser = z.infer<typeof cleanupUserSchema>;
export type CleanupMaterial = z.infer<typeof cleanupMaterialSchema>;
export type CleanupDepot = z.infer<typeof cleanupDepotSchema>;
export type CleanupDocument = z.infer<typeof cleanupDocumentSchema>;
