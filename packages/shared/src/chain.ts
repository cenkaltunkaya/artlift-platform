import { z } from 'zod';

/**
 * Bağlı kayıtlar ve "Zincirle iptal et / sil" (22.12.2026, docs/01 "Bağlı kayıtlar ve zincirle iptal", docs/02
 * "Bağlı kayıtlar"). Bir kaydın ayrıntısında üstte bağlı kayıtlar bandı; tek onayla, tek veritabanı işleminde bağlı
 * halkalar (stok, borç, iş emri, sözleşme...) sırayla geri alınır, sonra kayıt iptal edilip gizlenir.
 */

/** Zincirin halkası olabilen kayıt türleri. `customer` yalnız test verisi temizliğinde kök olur. */
export const CHAIN_NODE_TYPES = [
  'quote',
  'work_order',
  'contract',
  'part_request',
  'fault',
  'maintenance',
  'stock_movement',
  'account_entry',
  'payment',
  'customer',
] as const;
export type ChainNodeType = (typeof CHAIN_NODE_TYPES)[number];

/** Ayrıntı sayfasında bandın gösterildiği (kök olabilen) türler. */
export const CHAIN_ROOT_TYPES = ['quote', 'work_order', 'contract', 'part_request', 'fault', 'maintenance'] as const;
export type ChainRootType = (typeof CHAIN_ROOT_TYPES)[number];

/**
 * Adımın yaptığı iş:
 * - REVERSE_HIDE: ters kayıt (stok depoya geri girer / borç-alacak ters kaydı) + gizle
 * - CANCEL_HIDE: bugünkü iptal kuralıyla iptal + gizle
 * - HIDE: zaten iptal/ters kayıtlı; yalnız gizlenir
 * - HIDE_CLOSED: yalnız test verisi temizliğinde; kapanmış kayıt (giderilmiş arıza, tamamlanmış bakım, teslim edilmiş
 *   iş emri, takılmış parça talebi) durumu değişmeden gizlenir (parası/stoğu önceki adımlarda geri alınır)
 * - HARD_DELETE: hiç işlenmemiş taslak teklif tamamen silinir
 * - TERMINATE: sözleşme bugünden feshedilir (sözleşme silinmez)
 * - ARCHIVE: cari (binaları ve asansörleriyle) arşive alınır (yalnız test verisi temizliği)
 */
export const CHAIN_ACTIONS = ['REVERSE_HIDE', 'CANCEL_HIDE', 'HIDE', 'HIDE_CLOSED', 'HARD_DELETE', 'TERMINATE', 'ARCHIVE'] as const;
export type ChainAction = (typeof CHAIN_ACTIONS)[number];

/** Geri alınamayan halka: akış bunu söyleyip durur. */
export const CHAIN_BLOCKERS = [
  /** Teslim edilmiş iş emri (tutanak) iptal edilemez */
  'WORK_ORDER_DELIVERED',
  /** Giderilmiş arıza iptal edilemez */
  'FAULT_RESOLVED',
  /** Tamamlanmış bakım geri alınamaz */
  'MAINTENANCE_COMPLETED',
  /** Takılmış parça talebi iptal edilemez */
  'PART_INSTALLED',
  /** Borç BAYT'a aktarıldı ya da faturası kesildi */
  'ENTRY_INVOICED',
  /** Borca tahsilat eşleşmiş: önce tahsilat geri alınmalı */
  'ENTRY_PAID',
  /** Tahsilat BAYT'a aktarıldı */
  'PAYMENT_EXPORTED',
  /** Online (kartla) ödeme: iade ödeme sağlayıcısından yapılır */
  'PAYMENT_ONLINE',
  /** Yenileme teklifi sözleşmeye yeni dönem fiyatı olarak işlendi */
  'RENEWAL_APPLIED',
] as const;
export type ChainBlockerCode = (typeof CHAIN_BLOCKERS)[number];

export type ChainRef = { type: ChainNodeType; id: string; number: string };

export type ChainStockLine = { materialId: string; code: string; name: string; unit: string; depotId: string; depot: string; /** Depoya geri giren (+) / depodan geri çıkan (−) miktar */ quantity: number };

export type ChainMoney = {
  customerId: string;
  customer: string;
  /** Ters kaydın yönü: CREDIT = borç silinir (alacak yazılır), DEBIT = alacak/tahsilat geri alınır (borç yazılır) */
  direction: 'DEBIT' | 'CREDIT';
  /** İki hane metin ("440.00") */
  amount: string;
  currency: string;
};

export type ChainStep = {
  order: number;
  type: ChainNodeType;
  id: string;
  number: string;
  title: string;
  /** Kaydın şimdiki durumu (türün kendi durum anahtarı) */
  status: string;
  action: ChainAction;
  /** Bu halkayı geri almak için gereken izin */
  permission: string;
  permitted: boolean;
  stock?: ChainStockLine[];
  /** Para etkisi; yalnız cari görme izni olana (account.read) dolu döner */
  money?: ChainMoney | null;
};

export type ChainBlocker = {
  type: ChainNodeType;
  id: string;
  number: string;
  status: string;
  code: ChainBlockerCode;
  /** Önce geri alınması gereken kayıt (ör. borca eşleşen tahsilat) */
  ref?: ChainRef | null;
};

export type ChainLinkRelation = 'source' | 'dependent' | 'related';

export type ChainLink = {
  type: ChainNodeType | 'inspection';
  id: string;
  number: string;
  status: string;
  relation: ChainLinkRelation;
  deleted: boolean;
  /** Tutar (yalnız account.read) */
  amount?: string | null;
  currency?: string | null;
};

export type ChainPlan = {
  steps: ChainStep[];
  blockers: ChainBlocker[];
  missingPermissions: string[];
  /** Adım yoksa (zaten iptal/gizli) false */
  canRun: boolean;
  /** Önizlemedeki planın imzası; çalıştırmada aynısı gönderilir (arada değiştiyse 409 CHAIN_PLAN_CHANGED) */
  planHash: string;
};

export type ChainView = {
  root: { type: ChainNodeType; id: string; number: string; status: string; deleted: boolean };
  links: ChainLink[];
  plan: ChainPlan;
};

export const chainRunSchema = z.object({
  planHash: z.string().regex(/^[a-f0-9]{64}$/, 'errors.invalid'),
  reason: z.string().trim().max(300, 'errors.too_long').default(''),
});
export type ChainRunInput = z.output<typeof chainRunSchema>;

/** Test verisi toplu temizliği: taramadan (ya da elle) seçilen kökler. */
const idList = z.array(z.uuid()).max(500).default([]);
export const cleanupSelectionSchema = z
  .object({
    customerIds: idList,
    quoteIds: idList,
    workOrderIds: idList,
    faultIds: idList,
  })
  .refine((s) => s.customerIds.length + s.quoteIds.length + s.workOrderIds.length + s.faultIds.length > 0, { message: 'errors.required' });
export type CleanupSelection = z.output<typeof cleanupSelectionSchema>;

export const cleanupRunSchema = z.object({
  selection: cleanupSelectionSchema,
  planHash: z.string().regex(/^[a-f0-9]{64}$/, 'errors.invalid'),
  reason: z.string().trim().max(300, 'errors.too_long').default(''),
  /** guvenlik-24 (24.12.2026 denetimi): toplu temizlik, yedekten dönüş gibi şifre (+ varsa iki adımlı kod) ister. */
  password: z.string().min(1, 'errors.required').max(200),
  totp: z
    .string()
    .regex(/^\d{6}$/, 'errors.invalid_code')
    .optional(),
  /** Temizlikten hemen önce istenen yedeğin kimliği (`POST /system/data-cleanup/backup`). */
  backupRequestId: z.uuid().optional(),
});
/** guvenlik-24: temizlikten hemen önce yedek iste (şifre + varsa iki adımlı kod burada doğrulanır). */
export const cleanupBackupSchema = cleanupRunSchema.pick({ password: true, totp: true });
export type CleanupBackupInput = z.output<typeof cleanupBackupSchema>;
export type CleanupRunInput = z.output<typeof cleanupRunSchema>;

export type CleanupPreview = ChainPlan & {
  /** Önizleme özeti: tür başına adım sayısı, depoya geri giren kalem sayısı, ters kaydı yazılacak toplam */
  summary: { byType: Partial<Record<ChainNodeType, number>>; stockLines: number; moneyLines: number };
};
