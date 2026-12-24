import { z } from 'zod';
import { parseDecimalInput } from './decimal.js';

/**
 * Malzeme ve stok (Aşama 6). Kararlar: docs/01-gereksinimler.md "Aşama 6 kararları".
 * Miktarlar 3 ondalık (metre, kg), para 2 ondalık. Sabit listeler kodda; ekranda çeviriden (stock.unit.*).
 */
export const STOCK_UNITS = ['PIECE', 'METER', 'KG', 'LITER', 'SET', 'PACK'] as const;
export type StockUnit = (typeof STOCK_UNITS)[number];

export const DEPOT_TYPES = ['CENTRAL', 'VEHICLE'] as const;
export type DepotType = (typeof DEPOT_TYPES)[number];

export const STOCK_MOVEMENT_TYPES = ['IN', 'OUT', 'TRANSFER', 'COUNT', 'USAGE', 'REVERSAL'] as const;
export type StockMovementType = (typeof STOCK_MOVEMENT_TYPES)[number];

/**
 * Hareketin kaynak kaydı. Bakım/arıza formu (kullanım); Aşama 8: iş emrine sevk (merkezden çıkış), iş emrinden
 * iade (merkeze giriş) ve sahada araçtan sarf kullanımı. İş emri kayıtlarında ref_id = iş emri kaydının (sevk/iade/kullanım) kimliği.
 */
export const STOCK_REF_TYPES = ['MAINTENANCE', 'FAULT', 'WORK_ORDER_DISPATCH', 'WORK_ORDER_RETURN', 'WORK_ORDER_USAGE', 'QUOTE'] as const;
export type StockRefType = (typeof STOCK_REF_TYPES)[number];

export const MATERIAL_CODE_PREFIX = 'MZ-';
export function formatMaterialCode(no: number): string {
  return `${MATERIAL_CODE_PREFIX}${String(no).padStart(4, '0')}`;
}

export const CURRENCIES = ['TRY', 'USD', 'EUR'] as const;

/** Sayı metni: "1.234,50", "1.500", "12,5", "12.5" veya sayı. Boş → null. Kural: parseDecimalInput. */
export function parseDecimalText(v: unknown): number | null | 'invalid' {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : 'invalid';
  const s = String(v).replace(/\s/g, '');
  if (!s) return null;
  const neg = s.startsWith('-');
  const normalized = parseDecimalInput(neg ? s.slice(1) : s);
  if (normalized === null) return 'invalid';
  return Number(normalized) * (neg ? -1 : 1);
}

const decimal = (min: number, max: number, scale: number) =>
  z
    .union([z.number(), z.string()])
    .nullish()
    .transform((v, ctx) => {
      if (v === undefined) return undefined;
      const n = parseDecimalText(v);
      if (n === null) return null;
      if (n === 'invalid' || n < min || n > max) {
        ctx.addIssue({ code: 'custom', message: 'errors.invalid_number' });
        return z.NEVER;
      }
      const f = 10 ** scale;
      return Math.round(n * f) / f;
    });

/** Para: 2 ondalık, en fazla 1 milyar. */
export const moneySchema = decimal(0, 1_000_000_000, 2);
/** Miktar: 3 ondalık. */
const quantityValue = (min: number) =>
  z.coerce
    .number('errors.invalid_number')
    .min(min, 'errors.invalid_number')
    .max(1_000_000, 'errors.invalid_number')
    .transform((n) => Math.round(n * 1000) / 1000);
export const positiveQuantitySchema = quantityValue(0).refine((n) => n > 0, 'errors.invalid_number');

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, 'errors.too_long')
    .nullish()
    .transform((v) => (v === undefined ? undefined : v ? v : null));

export const MATERIAL_RECEIPT_NAME_MAX = 30;
export const MATERIAL_WARRANTY_MAX_YEARS = 20;

const materialFields = {
  /** Boş bırakılırsa sunucu MZ-0001 biçiminde verir. */
  code: text(40),
  name: z.string().trim().min(1, 'errors.required').max(200, 'errors.too_long'),
  category: text(80),
  unit: z.enum(STOCK_UNITS, 'errors.invalid_unit'),
  brand: text(80),
  model: text(80),
  barcode: text(60),
  criticalLevel: decimal(0, 1_000_000, 3),
  note: text(1000),
  /** İç bilgi: yalnızca stock.view_cost yazar ve görür. */
  purchasePrice: moneySchema,
  salePrice: moneySchema,
  vatRate: decimal(0, 100, 2),
  currency: z.enum(CURRENCIES),
  /** Muhasebe programındaki ürün kodu (Liftdesk'te "Paraşüt ID"). */
  accountingCode: text(60),
  /** Fiş/makbuz ve dar PDF satırlarında kullanılan kısa ad. */
  receiptName: text(MATERIAL_RECEIPT_NAME_MAX),
  warrantyYears: z.preprocess(
    (v) => (typeof v === 'string' && !v.trim() ? null : v),
    z.coerce
      .number('errors.invalid_number')
      .int('errors.invalid_number')
      .min(0, 'errors.invalid_number')
      .max(MATERIAL_WARRANTY_MAX_YEARS, 'errors.invalid_number')
      .nullish(),
  ),
  /** Satın alma: varsayılan tedarikçi, raf yeri ve en az sipariş miktarı. */
  defaultSupplier: text(120),
  shelfLocation: text(40),
  reorderQuantity: decimal(0, 1_000_000, 3),
  /** "Arıza ve bakım listesinde göster": saha parça seçicide araç stoğundan sonra önce gelir. */
  showInField: z.boolean(),
};

export const createMaterialSchema = z.object({
  ...materialFields,
  unit: materialFields.unit.default('PIECE'),
  currency: materialFields.currency.default('TRY'),
  showInField: materialFields.showInField.default(false),
});
export type CreateMaterialInput = z.input<typeof createMaterialSchema>;

export const updateMaterialSchema = z.object(materialFields).partial().extend({ version: z.number().int() });
export type UpdateMaterialInput = z.input<typeof updateMaterialSchema>;

export const MATERIAL_SORTS = ['name', '-name', 'code', '-code', 'quantity', '-quantity'] as const;
export type MaterialSort = (typeof MATERIAL_SORTS)[number];

export const materialListSchema = z.object({
  q: z.string().trim().max(100).optional(),
  category: z.string().trim().max(80).optional(),
  belowCritical: z.enum(['true']).optional(),
  archived: z.enum(['true', 'false', 'all']).default('false'),
  /** Sıralama: ad (varsayılan), kod, toplam miktar; başta "-" azalan. */
  sort: z.enum(MATERIAL_SORTS).default('name'),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/**
 * Malzeme QR etiketi /stock/m/<kod> adresine gider. Okunan yazıdan malzeme kodunu çıkarır; adres değilse
 * (üretici barkodu ya da elle yazılan kod) yazının kendisi döner. Sunucu kodu büyük-küçük harf gözetmeden, barkodu aynen arar.
 */
export const MATERIAL_QR_PATH = '/stock/m/';
export function materialCodeFromScan(text: string): string {
  const t = text.trim();
  const m = /\/stock\/m\/([^/?#\s]+)/.exec(t);
  return m ? decodeURIComponent(m[1]!) : t;
}

/** Etiket yazdırma: seçilen malzemeler ya da liste süzgeci (en çok 480 etiket = 20 sayfa). */
export const MATERIAL_LABELS_MAX = 480;
export const materialLabelsSchema = z.object({
  ids: z.array(z.uuid()).max(MATERIAL_LABELS_MAX).optional(),
  q: z.string().trim().max(100).optional(),
  category: z.string().trim().max(80).optional(),
});

const depotFields = {
  name: z.string().trim().min(1, 'errors.required').max(120, 'errors.too_long'),
  /** Araç deposunun sorumlu teknisyeni. */
  userId: z.uuid().nullish(),
  plate: text(20),
  note: text(500),
};

export const createDepotSchema = z
  .object({ ...depotFields, type: z.enum(DEPOT_TYPES) })
  .superRefine((d, ctx) => {
    if (d.type === 'VEHICLE' && !d.userId) ctx.addIssue({ code: 'custom', message: 'errors.required', path: ['userId'] });
  });

export const updateDepotSchema = z
  .object({ ...depotFields, isDefault: z.literal(true) })
  .partial()
  .extend({ version: z.number().int() });

/**
 * Araç donanım listesi: araçta bulunması gereken malzemeler ve miktarları. Gönderilen liste tamdır;
 * listede olmayan malzemelerin hedefi kalkar (stok miktarı değişmez).
 */
export const depotTargetsSchema = z.object({
  version: z.number().int(),
  items: z
    .array(z.object({ materialId: z.uuid(), target: positiveQuantitySchema }))
    .max(500, 'errors.too_long')
    .superRefine((items, ctx) => {
      const seen = new Set<string>();
      items.forEach((l, i) => {
        if (seen.has(l.materialId)) ctx.addIssue({ code: 'custom', message: 'errors.duplicate_item', path: [i, 'materialId'] });
        seen.add(l.materialId);
      });
    }),
});

/** Teknisyen: aracındaki eksiklerin tamamlanmasını ister (stok sorumlularına bildirim). */
/** `clientId`: çevrimdışı kuyruk kimliği; aynı kimlikle ikinci istek ofise ikinci bildirim göndermez (ilk yanıt döner). */
export const restockRequestSchema = z.object({ note: text(300), clientId: z.uuid().optional() });

export const depotListSchema = z.object({
  archived: z.enum(['true', 'false', 'all']).default('false'),
  type: z.enum(DEPOT_TYPES).optional(),
});

const movementLine = z.object({ materialId: z.uuid(), quantity: positiveQuantitySchema });
const uniqueLines = <T extends { materialId: string }>(lines: T[], ctx: z.RefinementCtx) => {
  const seen = new Set<string>();
  lines.forEach((l, i) => {
    if (seen.has(l.materialId)) ctx.addIssue({ code: 'custom', message: 'errors.duplicate_item', path: ['lines', i, 'materialId'] });
    seen.add(l.materialId);
  });
};
const lines = <T extends z.ZodType>(line: T) => z.array(line).min(1, 'errors.required').max(200);

/** Ofiste stok hareketi: giriş (alım), çıkış (gerekçeli), transfer. Sayım ve kullanım ayrı yollardan gelir. */
export const createMovementSchema = z
  .discriminatedUnion('type', [
    z.object({
      type: z.literal('IN'),
      targetDepotId: z.uuid(),
      supplier: text(200),
      documentNo: text(60),
      /** Satın alma siparişinin teslim alınması: giriş siparişe bağlanır (kısmi teslim olabilir). */
      purchaseOrderId: z.uuid().nullish(),
      /** Siparişten fazla gelen ya da siparişte olmayan malzeme için açık onay (yoksa sunucu 409 PURCHASE_ORDER_OVER_RECEIPT döner). */
      confirmOverReceipt: z.boolean().optional(),
      reason: z.string().trim().max(300, 'errors.too_long').default(''),
      /**
       * 24.12.2026 denetim (ekran-masaustu-para-08): işaretlenirse girişteki birim alış fiyatı, karttaki dolu fiyatı da
       * günceller. Varsayılan kapalı (eski karar: dolu fiyat değişmez, yalnız boşsa doldurulur). Yalnızca stock.view_cost.
       */
      updatePurchasePrices: z.boolean().default(false),
      /** Birim alış fiyatı (iç bilgi; yalnızca stock.view_cost). */
      lines: lines(movementLine.extend({ unitCost: moneySchema })),
    }),
    z.object({
      type: z.literal('OUT'),
      sourceDepotId: z.uuid(),
      reason: z.string('errors.reason_required').trim().min(3, 'errors.reason_required').max(300, 'errors.too_long'),
      lines: lines(movementLine),
    }),
    z.object({
      type: z.literal('TRANSFER'),
      sourceDepotId: z.uuid(),
      targetDepotId: z.uuid(),
      reason: z.string().trim().max(300, 'errors.too_long').default(''),
      lines: lines(movementLine),
    }),
  ])
  .superRefine((m, ctx) => {
    uniqueLines(m.lines, ctx);
    if (m.type === 'TRANSFER' && m.sourceDepotId === m.targetDepotId)
      ctx.addIssue({ code: 'custom', message: 'errors.same_depot', path: ['targetDepotId'] });
  });
export type CreateMovementInput = z.input<typeof createMovementSchema>;

export const reverseMovementSchema = z.object({ reason: z.string('errors.reason_required').trim().min(3, 'errors.reason_required').max(300, 'errors.too_long') });

/**
 * Satın alma siparişi (19.12.2026, kullanıcı denemesi): tedarikçiye verilen sipariş. Durum hesaplanır:
 * OPEN (hiç gelmedi), PARTIAL (bir kısmı geldi), RECEIVED (hepsi geldi), CLOSED (kapatıldı, bir kısmı geldi),
 * CANCELLED (kapatıldı, hiç gelmedi).
 */
export const PURCHASE_ORDER_STATUSES = ['OPEN', 'PARTIAL', 'RECEIVED', 'CLOSED', 'CANCELLED'] as const;
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];
export const PURCHASE_ORDER_PREFIX = 'SAS';

export const createPurchaseOrderSchema = z
  .object({
    supplier: z.string('errors.required').trim().min(1, 'errors.required').max(200, 'errors.too_long'),
    depotId: z.uuid('errors.required'),
    expectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.invalid_date').nullish(),
    note: z.string().trim().max(500, 'errors.too_long').default(''),
    /** Birim alış fiyatı iç bilgidir; yalnızca stock.view_cost olan gönderebilir (yoksa yok sayılır). */
    lines: lines(movementLine.extend({ unitPrice: moneySchema })),
  })
  .superRefine((m, ctx) => uniqueLines(m.lines, ctx));
export type CreatePurchaseOrderInput = z.input<typeof createPurchaseOrderSchema>;

export const purchaseOrderListSchema = z.object({
  /** open: bekleyen (açık + kısmi), all: tümü */
  view: z.enum(['open', 'all']).default('open'),
  q: z.string().trim().max(100).optional(),
  materialId: z.uuid().optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const closePurchaseOrderSchema = z.object({
  reason: z.string('errors.reason_required').trim().min(3, 'errors.reason_required').max(300, 'errors.too_long'),
});

/** Çözüm ortağı türü (24.12.2026): tedarikçi, taşeron, muayene firması, diğer. */
export const SUPPLIER_KINDS = ['SUPPLIER', 'SUBCONTRACTOR', 'INSPECTION', 'OTHER'] as const;
export type SupplierKind = (typeof SUPPLIER_KINDS)[number];
/** Firmadaki kişinin bölümü. */
export const SUPPLIER_DEPARTMENTS = ['TECHNICAL', 'SALES', 'ACCOUNTING', 'MANAGEMENT', 'OTHER'] as const;
export type SupplierDepartment = (typeof SUPPLIER_DEPARTMENTS)[number];

/** Tedarikçi kartı (20.12.2026). Ad zorunlu; diğerleri isteğe bağlı. Eşleşme anahtarı: supplierNameKey. */
export const supplierNameKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr');
const supplierFields = {
  name: z.string('errors.required').trim().min(1, 'errors.required').max(200, 'errors.too_long'),
  contactName: text(120),
  phone: text(30),
  email: z
    .string()
    .trim()
    .max(200, 'errors.too_long')
    .nullish()
    .transform((v) => (v === undefined ? undefined : v ? v : null))
    .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'errors.invalid_email'),
  taxOffice: text(120),
  taxNumber: text(20),
  address: text(500),
  note: text(1000),
  kind: z.enum(SUPPLIER_KINDS).optional(),
  district: text(80),
  website: text(200),
  /** TR IBAN: boşluksuz, büyük harf (TR + 24 hane). */
  iban: z
    .string()
    .trim()
    .max(40, 'errors.too_long')
    .nullish()
    .transform((v) => (v === undefined ? undefined : v ? v.replace(/\s+/g, '').toUpperCase() : null))
    .refine((v) => !v || /^TR\d{24}$/.test(v), 'errors.invalid_iban'),
};
export const createSupplierSchema = z.object(supplierFields);
export const updateSupplierSchema = z.object(supplierFields).partial().extend({ version: z.number().int() });
export type CreateSupplierInput = z.input<typeof createSupplierSchema>;
const contactFields = {
  name: z.string('errors.required').trim().min(1, 'errors.required').max(120, 'errors.too_long'),
  department: z.enum(SUPPLIER_DEPARTMENTS).default('OTHER'),
  phone: text(30),
  email: supplierFields.email,
};
export const supplierContactSchema = z.object(contactFields);
// Denetim test-15: düzeltmede bölüm varsayılanı ('OTHER') uygulanmaz; gönderilmezse kayıttaki bölüm değişmez.
export const updateSupplierContactSchema = z.object(contactFields).partial().extend({ department: z.enum(SUPPLIER_DEPARTMENTS).optional(), version: z.number().int() });
/** Görevden hızlı ekleme: yalnız ad (kart sonra doldurulur). */
export const quickPartnerSchema = z.object({ name: supplierFields.name });
export const partnerLookupSchema = z.object({ q: z.string().trim().max(100).optional() });

export const supplierListSchema = z.object({
  kind: z.enum(SUPPLIER_KINDS).optional(),
  archived: z.enum(['true', 'false', 'all']).default('false'),
  q: z.string().trim().max(100).optional(),
});

/** Sayım: depodaki sayılan miktarlar. Yalnızca farklar hareket olarak yazılır; listede olmayan malzeme değişmez. */
export const stockCountSchema = z
  .object({
    depotId: z.uuid(),
    reason: z.string().trim().max(300, 'errors.too_long').default(''),
    lines: z.array(z.object({ materialId: z.uuid(), countedQuantity: quantityValue(0) })).min(1, 'errors.required').max(2000),
  })
  .superRefine((m, ctx) => uniqueLines(m.lines, ctx));

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.invalid_date');
export const movementListSchema = z.object({
  depotId: z.uuid().optional(),
  materialId: z.uuid().optional(),
  type: z.enum(STOCK_MOVEMENT_TYPES).optional(),
  /** Türkiye saatine göre gün (dahil). */
  from: isoDate.optional(),
  to: isoDate.optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const partPickerSchema = z.object({
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

/** Bakım/arıza formundaki parça: listeden seçildiyse materialId; elle yazıldıysa yalnızca ad. */
export const fieldPartSchema = z.object({
  materialId: z.uuid().nullish(),
  name: z.string().trim().min(1, 'errors.required').max(200, 'errors.too_long'),
  quantity: z.coerce.number().positive().max(10000).transform((n) => Math.round(n * 1000) / 1000),
  unit: z.enum(STOCK_UNITS).nullish(),
});
export type FieldPart = z.output<typeof fieldPartSchema>;
export const fieldPartsSchema = z.array(fieldPartSchema).max(30).default([]);

export const stockSettingsSchema = z.object({
  /** Açıkken ofisteki çıkış/transfer stoğu eksiye düşürebilir. Saha kullanımı her zaman yazılır. */
  allowNegative: z.boolean().default(false),
});
export type StockSettings = z.output<typeof stockSettingsSchema>;
export const DEFAULT_STOCK_SETTINGS: StockSettings = { allowNegative: false };

/** Excel şablonu başlıkları (sırasıyla). */
export const MATERIAL_IMPORT_COLUMNS = [
  'Kod',
  'Ad',
  'Kategori',
  'Birim',
  'Marka',
  'Barkod',
  'Alış fiyatı',
  'Satış fiyatı',
  'KDV',
  'Kritik seviye',
  'Merkez depo açılış miktarı',
  'Muhasebe kodu',
  'Fiş kısa adı',
  'Garanti (yıl)',
  'Bakım listesinde göster',
  'Varsayılan tedarikçi',
  'Raf yeri',
  'En az sipariş miktarı',
] as const;

/** Excel'deki birim yazımı → birim kodu (sadeleştirilmiş: "takım" → "takim"). */
export const UNIT_ALIASES: Record<string, StockUnit> = {
  adet: 'PIECE',
  ad: 'PIECE',
  piece: 'PIECE',
  pcs: 'PIECE',
  metre: 'METER',
  m: 'METER',
  mt: 'METER',
  meter: 'METER',
  kg: 'KG',
  kilogram: 'KG',
  litre: 'LITER',
  lt: 'LITER',
  l: 'LITER',
  liter: 'LITER',
  takim: 'SET',
  set: 'SET',
  paket: 'PACK',
  pk: 'PACK',
  pack: 'PACK',
};

/**
 * Denetim 24.12.2026 (urun-04): malzeme fiyatlarını topluca güncelleme. Seçilen kartlara ya da bir kategoriye yüzdeyle
 * zam/indirim. `preview: true` yazmaz, yalnız kaç kartın nasıl değişeceğini döner. Alış fiyatı için maliyet izni gerekir.
 */
export const MATERIAL_PRICE_TARGETS = ['SALE', 'PURCHASE', 'BOTH'] as const;
export type MaterialPriceTarget = (typeof MATERIAL_PRICE_TARGETS)[number];
export const materialBulkPriceSchema = z
  .object({
    materialIds: z.array(z.uuid()).max(5000).optional(),
    category: z.string().trim().min(1).max(80).optional(),
    /** Seçim ve kategori yoksa: arşivde olmayan bütün kartlar (açıkça istenmeli). */
    all: z.boolean().default(false),
    target: z.enum(MATERIAL_PRICE_TARGETS),
    /** Yüzde: 10 = %10 zam, -5 = %5 indirim. */
    percent: z.coerce.number().min(-90, 'errors.invalid_number').max(1000, 'errors.invalid_number').refine((v) => v !== 0 && Math.round(v * 100) === v * 100, 'errors.invalid_number'),
    preview: z.boolean().default(false),
  })
  .refine((v) => (v.materialIds?.length ?? 0) > 0 || !!v.category || v.all, { message: 'errors.required', path: ['materialIds'] });
/** Excel ile fiyat güncelleme şablonu başlıkları. */
export const MATERIAL_PRICE_IMPORT_COLUMNS = ['Kod', 'Ad (bilgi)', 'Yeni alış fiyatı', 'Yeni satış fiyatı'] as const;
