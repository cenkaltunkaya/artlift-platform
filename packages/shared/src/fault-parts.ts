import { z } from 'zod';
import { STOCK_UNITS } from './stock.js';
import { FAULT_CAUSES } from './fault.js';
import { quoteLineSchema } from './quote.js';

/**
 * Ek istekler 1 (17.12.2026): sahadan acil parça talebi ve en çok arıza yapan asansörler.
 * Kararlar: docs/01-gereksinimler.md "Ek istekler 1 kararları"; mimari: docs/02-mimari.md "Ek istekler 1".
 */

// ---------------------------------------------------------------- B.1 Acil parça talebi

/**
 * Talep durumu. Fiyat bekliyor → (ofis teklifi gönderir) Müşteri onayı bekliyor → Onaylandı / Reddedildi →
 * (arıza kapanınca) Takıldı. Yan çıkışlar: Geri çekildi (teknisyen, fiyatlanmadan), İptal (ofis, gerekçeli).
 */
export const PART_REQUEST_STATUSES = [
  'AWAITING_PRICE',
  'QUOTED',
  'APPROVED',
  'REJECTED',
  'WITHDRAWN',
  'CANCELLED',
  'INSTALLED',
] as const;
export type PartRequestStatus = (typeof PART_REQUEST_STATUSES)[number];
/** Arızada "Parça onayı bekliyor" rozeti bu durumlardan biri varken görünür. */
export const PENDING_PART_REQUEST_STATUSES = [
  'AWAITING_PRICE',
  'QUOTED',
] as const satisfies readonly PartRequestStatus[];
/** Açık talepler (ofis listesinin varsayılanı). */
export const OPEN_PART_REQUEST_STATUSES = [
  'AWAITING_PRICE',
  'QUOTED',
  'APPROVED',
] as const satisfies readonly PartRequestStatus[];

export const PART_REQUEST_PHOTO_MAX = 3;
export const PART_REQUEST_LINE_MAX = 20;

/** Talep satırı: listeden seçildiyse materialId; elle yazıldıysa ("kayıtsız parça") yalnızca ad. Fiyat alanı yoktur. */
export const partRequestLineSchema = z.object({
  materialId: z.uuid().nullish(),
  name: z.string().trim().min(1, 'errors.required').max(200, 'errors.too_long'),
  quantity: z.coerce
    .number('errors.invalid_number')
    .positive('errors.invalid_number')
    .max(10000, 'errors.invalid_number')
    .transform((n) => Math.round(n * 1000) / 1000),
  unit: z.enum(STOCK_UNITS).nullish(),
});
export type PartRequestLineInput = z.output<typeof partRequestLineSchema>;

/**
 * Teknisyenin "Onaya gönder"i (çok parçalı: "data" JSON + en fazla 3 "photos"). Zorunlu olan yalnızca en az bir parça.
 * `clientId` telefonun ürettiği kimliktir: çekimsizken bekleyen talep tekrar gönderilirse ikinci talep oluşmaz.
 * `requestedAt`: telefondaki "Onaya gönder" anı (çevrimdışı beklediyse gerçek an; sunucu geleceği kırpar).
 */
export const createPartRequestSchema = z.object({
  clientId: z.uuid(),
  requestedAt: z.iso.datetime({ offset: true }).optional(),
  note: z.string().trim().max(500, 'errors.too_long').default(''),
  lines: z
    .array(partRequestLineSchema)
    .min(1, 'errors.parts_required')
    .max(PART_REQUEST_LINE_MAX, 'errors.too_many_parts'),
});
export type CreatePartRequestInput = z.input<typeof createPartRequestSchema>;

export const withdrawPartRequestSchema = z.object({
  reason: z.string().trim().max(300, 'errors.too_long').default(''),
  /** Çevrimdışı kuyruk kimliği (isteğe bağlı). Kendi geri çektiği talebi yeniden geri çeken aynı yanıtı alır. */
  clientId: z.uuid().optional(),
});
export const cancelPartRequestSchema = z.object({
  reason: z
    .string('errors.reason_required')
    .trim()
    .min(3, 'errors.reason_required')
    .max(300, 'errors.too_long'),
});

/** "Ben bakıyorum": başkası bakıyorsa `force` ile devralınır. */
export const claimPartRequestSchema = z.object({ force: z.boolean().default(false) });

/**
 * Ofisin tek düğmesi "Teklifi gönder": teklif yoksa talepten açılır; `lines` verilirse taslağın kalemleri bununla
 * değiştirilir (satış fiyatı/KDV boşsa malzeme kartından); sonra gönderilir. Kayıtsız parça fiyatlanmadan gönderilemez.
 */
export const sendPartRequestSchema = z.object({
  lines: z.array(quoteLineSchema).min(1, 'errors.parts_required').max(100).optional(),
  validityDays: z.coerce.number().int().min(1).max(365).optional(),
});

export const PART_REQUEST_VIEWS = ['open', 'awaiting_price', 'all'] as const;
export const partRequestListSchema = z.object({
  /** open: fiyat bekleyen + müşteri bekleyen + onaylanan; awaiting_price: yalnız fiyat bekleyen (şerit); all: hepsi */
  view: z.enum(PART_REQUEST_VIEWS).default('open'),
  status: z.enum(PART_REQUEST_STATUSES).optional(),
  faultId: z.uuid().optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

// ---------------------------------------------------------------- B.2 En çok arıza yapan asansörler

/** Dönem: 1 ay / 3 ay (varsayılan) / 12 ay / bu yıl / tarih aralığı (Türkiye günü, iki uç dahil). */
export const FAULT_STATS_PERIODS = ['1m', '3m', '12m', 'ytd', 'custom'] as const;
export type FaultStatsPeriod = (typeof FAULT_STATS_PERIODS)[number];
export const FAULT_STATS_SORTS = [
  'total',
  'trapped',
  'ordinary',
  'extraordinary',
  'userError',
  'open',
  'lastFaultAt',
  'name',
  'building',
  'customer',
  'region',
] as const;
export const FAULT_STATS_GROUPS = ['elevator', 'building'] as const;

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.invalid_date')
  .refine((v) => !Number.isNaN(Date.parse(v)), 'errors.invalid_date');
const flag = z
  .enum(['true', 'false'])
  .optional()
  .transform((v) => v === 'true');

const periodFields = {
  period: z.enum(FAULT_STATS_PERIODS).default('3m'),
  from: isoDate.optional(),
  to: isoDate.optional(),
};
const periodRefine = (v: { period: FaultStatsPeriod; from?: string; to?: string }, ctx: z.RefinementCtx) => {
  if (v.period !== 'custom') return;
  if (!v.from) ctx.addIssue({ code: 'custom', path: ['from'], message: 'errors.required' });
  if (!v.to) ctx.addIssue({ code: 'custom', path: ['to'], message: 'errors.required' });
  if (v.from && v.to && v.from > v.to)
    ctx.addIssue({ code: 'custom', path: ['to'], message: 'errors.date_range' });
};

/** Ana sayfa kartı: ilk 5 (dönem seçilebilir). */
export const faultTopSchema = z.object(periodFields).superRefine(periodRefine);

/** "Tümünü göster" sayfası: süzgeçler, sıralama, binaya göre toplama ve sayfalama. */
export const faultStatsSchema = z
  .object({
    ...periodFields,
    region: z.string().trim().max(80).optional(),
    customerId: z.uuid().optional(),
    buildingId: z.uuid().optional(),
    /** Asansörün bakım teknisyeni */
    technicianId: z.uuid().optional(),
    trappedOnly: flag,
    includeArchived: flag,
    hideZero: flag,
    groupBy: z.enum(FAULT_STATS_GROUPS).default('elevator'),
    sort: z.enum(FAULT_STATS_SORTS).default('total'),
    dir: z.enum(['asc', 'desc']).optional(),
    offset: z.coerce.number().int().min(0).max(100_000).default(0),
    limit: z.coerce.number().int().min(1).max(500).default(100),
  })
  .superRefine(periodRefine);

/** Sayıma giren sebepler: kullanıcı hatası toplama girmez (ayrı sütun); sebebi henüz belli olmayan açık arıza girer. */
export const COUNTED_FAULT_CAUSES = FAULT_CAUSES.filter((c) => c !== 'USER_ERROR');

/** ISO gün + n ay (ay sonu kırpılır: 31.03 − 1 ay → 28/29.02). */
export function addMonths(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = total - ny * 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${String(ny).padStart(4, '0')}-${String(nm + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/**
 * Dönemin Türkiye günü olarak başı ve sonu (ikisi de dahil). "Son 3 ay": bugünden 3 ay önceki günün ertesi → bugün
 * (ör. 17.12 için 18.09–17.12). "Bu yıl": 1 Ocak → bugün.
 */
export function faultStatsRange(
  period: FaultStatsPeriod,
  today: string,
  from?: string,
  to?: string,
): { from: string; to: string } {
  const plusOne = (iso: string) =>
    new Date(Date.parse(`${iso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  switch (period) {
    case '1m':
      return { from: plusOne(addMonths(today, -1)), to: today };
    case '3m':
      return { from: plusOne(addMonths(today, -3)), to: today };
    case '12m':
      return { from: plusOne(addMonths(today, -12)), to: today };
    case 'ytd':
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
    case 'custom':
      return { from: from ?? today, to: to ?? today };
  }
}
