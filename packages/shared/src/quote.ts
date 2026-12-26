import { z } from 'zod';
import { FX_ZERO, fx, fxAdd, fxAllocate, fxCmp, fxDiv, fxIsZero, fxMin, fxMul, fxPercent, fxRound, fxSub, fxText, fractionDigits, type Fixed } from './decimal.js';
import { STOCK_UNITS } from './stock.js';
import { addDays, isCalendarDate } from './workhours.js';
import { optionalPhoneSchema } from './registry.js';

/**
 * Teklif motoru ve sözleşmeler (Aşama 7). Kararlar: docs/01-gereksinimler.md "Aşama 7 kararları",
 * mimari §6 "Aşama 7'de eklenenler". Tutarlar metin ("1250.50") olarak taşınır; hesap kayan noktasız.
 */
export const QUOTE_TYPES = ['MAINTENANCE', 'REVISION', 'REPAIR', 'INSTALLATION', 'PARTS'] as const;
export type QuoteType = (typeof QUOTE_TYPES)[number];

export const QUOTE_STATUSES = ['DRAFT', 'SENT', 'APPROVED', 'REJECTED', 'EXPIRED', 'CONVERTED', 'CANCELLED', 'SUPERSEDED'] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

export const DISCOUNT_TYPES = ['PERCENT', 'AMOUNT'] as const;
export type DiscountType = (typeof DISCOUNT_TYPES)[number];

/** KDV tevkifatı: onda kaç (0 = yok, 2 = 2/10 ...). */
export const WITHHOLDING_TENTHS = [0, 2, 5, 7, 9] as const;
export type WithholdingTenths = (typeof WITHHOLDING_TENTHS)[number];

export const DECISION_SOURCES = ['PORTAL', 'OFFICE'] as const;
export const DECISION_CHANNELS = ['PHONE', 'WRITTEN', 'EMAIL', 'IN_PERSON'] as const;
export type DecisionChannel = (typeof DECISION_CHANNELS)[number];
/** Ek istekler 1: ofisin müşteri adına kararında onay verenin sıfatı. Çeviri: quotes.decisionByRole.* */
export const DECISION_BY_ROLES = ['BUILDING_MANAGER', 'CARETAKER', 'CUSTOMER_CONTACT', 'OTHER'] as const;
export type DecisionByRole = (typeof DECISION_BY_ROLES)[number];

export const CONTRACT_STATUSES = ['DRAFT', 'ACTIVE', 'EXPIRED', 'TERMINATED'] as const;
export type ContractStatus = (typeof CONTRACT_STATUSES)[number];
export const CONTRACT_SOURCES = ['QUOTE', 'LIFTDESK', 'MANUAL'] as const;
export type ContractSource = (typeof CONTRACT_SOURCES)[number];

/** Teklif kalemi birimleri: stok birimleri + ay (bakım), saat (işçilik), götürü (hizmet). Çeviri: stock.unit.* ve quotes.unit.* */
export const QUOTE_UNITS = [...STOCK_UNITS, 'MONTH', 'HOUR', 'LUMP'] as const;
export type QuoteUnit = (typeof QUOTE_UNITS)[number];

/** Aşama 8: EN 81-20 madde rengi — mavi hafif kusur, sarı kusurlu, kırmızı güvensiz. */
export const EN81_COLORS = ['BLUE', 'YELLOW', 'RED'] as const;
export type En81Color = (typeof EN81_COLORS)[number];

/** Tekrarlanan "Rev." gösterimi: TKL-2026-0012 / Rev.1 */
export const quoteDisplayNumber = (number: string, revision: number) => (revision > 0 ? `${number} / Rev.${revision}` : number);

// ---------------------------------------------------------------- Toplamlar

export interface QuoteLineCalcInput {
  quantity: string | number;
  unitPrice: string | number;
  discountType?: DiscountType | null;
  discountValue?: string | number | null;
  vatRate: string | number;
  /**
   * İç maliyet, ikisi de **birim başına**: birim maliyet (malzemede alış fiyatı) ve birim işçilik maliyeti
   * (ör. saatlik işçilik maliyeti). Kalem maliyeti = miktar × (birim maliyet + birim işçilik maliyeti).
   * Kullanıcı denemesi (yetkili-derya F2): işçilik maliyeti eskiden kalem toplamı sayılıyordu; 24 saat × 900 ₺
   * satışta 450 ₺ saatlik maliyet 450 ₺ toplam sayılıp kâr şişiyordu.
   */
  unitCost?: string | number | null;
  laborCost?: string | number | null;
}

export interface QuoteCalcInput {
  lines: QuoteLineCalcInput[];
  discountType?: DiscountType | null;
  discountValue?: string | number | null;
  withholdingTenths: number;
  /** Carinin "KDV ekle" ayarı kapalıysa KDV hesaplanmaz. */
  addVat: boolean;
}

export interface QuoteLineTotals {
  /** miktar × birim fiyat */
  gross: string;
  lineDiscount: string;
  /**
   * Kalem tutarı: miktar × birim fiyat − kalem indirimi (genel indirimden önce).
   * Müşteriye gösterilen satır tutarı budur; satırların toplamı "Ara toplam"a eşittir, genel indirim ayrıca düşülür.
   */
  amount: string;
  /** Genel indirimden bu kaleme düşen pay */
  generalDiscount: string;
  /** KDV matrahı (genel indirim payı düşülmüş) */
  net: string;
  vatRate: string;
  vat: string;
  total: string;
  /** İç bilgi */
  cost: string | null;
  profit: string | null;
}

export interface QuoteTotals {
  gross: string;
  lineDiscount: string;
  /** Kalem indirimlerinden sonra, genel indirimden önce */
  subtotal: string;
  generalDiscount: string;
  /** KDV matrahı toplamı */
  net: string;
  vatBreakdown: { rate: string; base: string; vat: string }[];
  vat: string;
  totalWithVat: string;
  withholdingTenths: number;
  withholding: string;
  /** Ödenecek tutar = matrah + KDV − tevkifat */
  grandTotal: string;
  /** İç bilgi */
  cost: string | null;
  profit: string | null;
  profitRate: string | null;
  lines: QuoteLineTotals[];
}

const HUNDRED = fx(100);
const opt = (v: string | number | null | undefined) => (v === null || v === undefined || v === '' ? null : fx(v));

function discountOf(base: Fixed, type: DiscountType | null | undefined, value: string | number | null | undefined): Fixed {
  const v = opt(value);
  if (!type || !v || fxIsZero(v)) return { v: 0n, s: 2 };
  if (type === 'PERCENT') return fxPercent(base, fxMin(v, HUNDRED));
  return fxRound(fxMin(v, base));
}

/** Oran gösterimi: "20", "1", "8.5". */
const rateText = (r: Fixed) => fxText(r, 2).replace(/\.?0+$/, '');

/**
 * Teklif toplamları. Kalem tutarları 2 haneye yuvarlanır; genel indirim kalemlere oranla
 * paylaştırılır (toplamı birebir tutar), KDV kalem bazında hesaplanıp toplanır.
 */
export function calculateQuoteTotals(input: QuoteCalcInput): QuoteTotals {
  const rows = input.lines.map((l) => {
    const gross = fxRound(fxMul(fx(l.quantity), fx(l.unitPrice)));
    const lineDiscount = discountOf(gross, l.discountType, l.discountValue);
    return { l, gross, lineDiscount, subtotal: fxSub(gross, lineDiscount) };
  });
  const sum = (xs: Fixed[]) => xs.reduce(fxAdd, FX_ZERO);
  const subtotal = sum(rows.map((r) => r.subtotal));
  const generalDiscount = discountOf(subtotal, input.discountType, input.discountValue);
  const shares = fxAllocate(generalDiscount, rows.map((r) => r.subtotal));

  const breakdown = new Map<string, { rate: Fixed; base: Fixed; vat: Fixed }>();
  let anyCost = false;
  const lines = rows.map((r, i) => {
    const net = fxSub(r.subtotal, shares[i]!);
    const rate = input.addVat ? fx(r.l.vatRate) : FX_ZERO;
    const vat = fxPercent(net, rate);
    const key = rateText(rate);
    const b = breakdown.get(key) ?? { rate, base: FX_ZERO, vat: FX_ZERO };
    breakdown.set(key, { rate, base: fxAdd(b.base, net), vat: fxAdd(b.vat, vat) });
    const unitCost = opt(r.l.unitCost);
    const labor = opt(r.l.laborCost);
    let cost: Fixed | null = null;
    if (unitCost || labor) {
      anyCost = true;
      const qty = fx(r.l.quantity);
      cost = fxAdd(unitCost ? fxRound(fxMul(qty, unitCost)) : FX_ZERO, labor ? fxRound(fxMul(qty, labor)) : FX_ZERO);
    }
    return { gross: r.gross, lineDiscount: r.lineDiscount, amount: r.subtotal, generalDiscount: shares[i]!, net, rate, vat, cost };
  });

  const net = sum(lines.map((l) => l.net));
  const vat = sum(lines.map((l) => l.vat));
  const tenths = input.withholdingTenths;
  const withholding = fxRound(fxDiv(fxMul(vat, fx(tenths)), fx(10), 4));
  const cost = anyCost ? sum(lines.map((l) => l.cost ?? FX_ZERO)) : null;
  const profit = cost ? fxSub(net, cost) : null;
  const t = (x: Fixed) => fxText(x);
  return {
    gross: t(sum(rows.map((r) => r.gross))),
    lineDiscount: t(sum(rows.map((r) => r.lineDiscount))),
    subtotal: t(subtotal),
    generalDiscount: t(generalDiscount),
    net: t(net),
    vatBreakdown: [...breakdown.values()]
      .sort((a, b) => fxCmp(b.rate, a.rate))
      .map((b) => ({ rate: rateText(b.rate), base: t(b.base), vat: t(b.vat) })),
    vat: t(vat),
    totalWithVat: t(fxAdd(net, vat)),
    withholdingTenths: tenths,
    withholding: t(withholding),
    grandTotal: t(fxSub(fxAdd(net, vat), withholding)),
    cost: cost ? t(cost) : null,
    profit: profit ? t(profit) : null,
    profitRate: profit && fxCmp(net, FX_ZERO) > 0 ? fxText(fxDiv(fxMul(profit, HUNDRED), net, 2)) : null,
    lines: lines.map((l) => ({
      gross: t(l.gross),
      lineDiscount: t(l.lineDiscount),
      amount: t(l.amount),
      generalDiscount: t(l.generalDiscount),
      net: t(l.net),
      vatRate: rateText(l.rate),
      vat: t(l.vat),
      total: t(fxAdd(l.net, l.vat)),
      cost: l.cost ? t(l.cost) : null,
      profit: l.cost ? t(fxSub(l.net, l.cost)) : null,
    })),
  };
}

/** Fiyata yüzde artış (yenileme teklifi): 2 haneye yuvarlanır. */
export const increaseByPercent = (price: string, percent: string | number) => fxText(fxAdd(fx(price), fxPercent(fx(price), fx(percent))));

/** Bakım teklifinde asansörün aylık ücreti: kalem matrahı ÷ miktar (ay). */
export const monthlyPriceOf = (lineNet: string, quantity: string | number) => fxText(fxDiv(fx(lineNet), fx(quantity), 2));

// ---------------------------------------------------------------- Tarih yardımcıları

/** ISO gün + n yıl (29 Şubat → 1 Mart). */
export function addYears(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y + n, m - 1, d)).toISOString().slice(0, 10);
}

/** Varsayılan sözleşme bitişi: başlangıçtan 1 yıl sonranın bir gün öncesi (01.01 → 31.12, bitiş günü dahil). */
export const defaultContractEnd = (start: string) => addDays(addYears(start, 1), -1);

/** Türkiye saatine göre gün ("2026-12-30"). */
let dayFormat: Intl.DateTimeFormat | undefined;
export function istanbulDate(d: Date = new Date()): string {
  // Biçimleyici bir kez kurulur: her çağrıda yeniden kurmak raporlarda on binlerce kayıtta saniyeler tutuyordu (mimari-09).
  dayFormat ??= new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' });
  return dayFormat.format(d);
}

/** İki ISO gün arasındaki gün farkı (b − a). */
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

// ---------------------------------------------------------------- Şemalar

/**
 * Ondalık metin alanı: sayı veya "1.234,50" / "1234.50" kabul edilir, "1234.50" biçiminde metne çevrilir.
 * Kayan nokta kullanılmaz; fazla hane `scale`'e yuvarlanır.
 */
/**
 * Sayı metni şeması. Varsayılan: `scale`'den fazla hane yarım yukarı yuvarlanır (miktar, oran).
 * `strict`: fazla hane yuvarlanmaz, "errors.money_scale" ile reddedilir (para; sondaki sıfırlar sayılmaz: "10.500" geçerli).
 * Sayı (number) girişte kayan nokta gürültüsü en fazla 10 haneye çevrilerek ayıklanır (0.1 + 0.2 → "0.3").
 */
export const decimalText = (scale: number, min: number, max: number, opts: { strict?: boolean } = {}) =>
  z.union([z.number(), z.string()]).transform((v, ctx) => {
    let s = typeof v === 'number' ? (Number.isFinite(v) ? String(v) : 'x') : v.replace(/\s/g, '').replace(/₺|TL$/i, '');
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    if (/e/i.test(s) && typeof v === 'number') s = v.toFixed(scale + 2);
    if (!/^-?\d+(\.\d+)?$/.test(s)) {
      ctx.addIssue({ code: 'custom', message: 'errors.invalid_number' });
      return z.NEVER;
    }
    if (opts.strict) {
      const exact = typeof v === 'number' ? fxText(fx(v), 10) : s;
      if (fractionDigits(exact.replace(/^-/, '')) > scale) {
        ctx.addIssue({ code: 'custom', message: 'errors.money_scale' });
        return z.NEVER;
      }
    }
    const f = fxRound(fx(s), scale);
    if (fxCmp(f, fx(min)) < 0 || fxCmp(f, fx(max)) > 0) {
      ctx.addIssue({ code: 'custom', message: 'errors.invalid_number' });
      return z.NEVER;
    }
    return fxText(f, scale);
  });

/** Para: en fazla 2 kuruş hanesi; fazlası yuvarlanmaz, reddedilir. */
export const moneyText = decimalText(2, 0, 1_000_000_000, { strict: true });
const quantityText = decimalText(3, 0, 1_000_000).refine((v) => fxCmp(fx(v), FX_ZERO) > 0, 'errors.invalid_number');
const rateField = decimalText(2, 0, 100);
/** Takvimde var olan gün ("30 Şubat" reddedilir; denetim 24.12.2026, backend-para-12). */
export const calendarDateText = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.invalid_date').refine(isCalendarDate, 'errors.invalid_date');
/** Para hareketi tarihi en çok bu kadar gün ileri olabilir (yanlış yıl yazımı: 2062, 2027 yerine 2026…). */
export const MONEY_DATE_MAX_FUTURE_DAYS = 31;
/** Para hareketi tarihi en çok bu kadar yıl geriye gidebilir. */
export const MONEY_DATE_MAX_PAST_YEARS = 5;
/**
 * Borç, tahsilat, virman, harcama, avans gibi para hareketlerinin tarihi: takvimde olan gün ve akla yatkın aralıkta
 * (bugünden en çok 31 gün ileri, en çok 5 yıl geri). Çek vadesi, sözleşme tarihi gibi alanlar bu sınıra girmez.
 */
export const moneyDateText = calendarDateText.superRefine((v, ctx) => {
  const today = istanbulDate();
  if (v > addDays(today, MONEY_DATE_MAX_FUTURE_DAYS)) ctx.addIssue({ code: 'custom', message: 'errors.date_too_future' });
  else if (v < addYears(today, -MONEY_DATE_MAX_PAST_YEARS)) ctx.addIssue({ code: 'custom', message: 'errors.date_too_old' });
});
const isoDate = calendarDateText;

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, 'errors.too_long')
    .nullish()
    .transform((v) => (v === undefined ? undefined : v ? v : null));

/**
 * Teklif kalemi. Malzeme seçildiyse ad, birim, satış fiyatı ve KDV karttan gelir (gönderilen değer önceliklidir).
 * Birim fiyat boşsa 0 (taslakta sonra girilir); KDV boşsa firma ayarındaki varsayılan oran.
 */
export const quoteLineSchema = z
  .object({
    /** Var olan kalem (düzenleme); maliyet yetkisi olmayan kullanıcıda kayıtlı maliyet korunur. */
    id: z.uuid().optional(),
    materialId: z.uuid().nullish(),
    /** Bakım teklifinde kalem bir asansörün aylık ücretidir. */
    elevatorId: z.uuid().nullish(),
    name: z.string().trim().max(200, 'errors.too_long').optional(),
    description: text(1000),
    quantity: quantityText.default('1.000'),
    unit: z.enum(QUOTE_UNITS, 'errors.invalid_unit').optional(),
    unitPrice: moneyText.optional(),
    discountType: z.enum(DISCOUNT_TYPES).nullish(),
    discountValue: moneyText.nullish(),
    vatRate: rateField.optional(),
    /** İç bilgi (quote.view_cost) */
    unitCost: moneyText.nullish(),
    laborCost: moneyText.nullish(),
  })
  .superRefine((l, ctx) => {
    if (!l.materialId && !l.elevatorId && !l.name) ctx.addIssue({ code: 'custom', message: 'errors.required', path: ['name'] });
    if (l.discountType === 'PERCENT' && l.discountValue && fxCmp(fx(l.discountValue), HUNDRED) > 0)
      ctx.addIssue({ code: 'custom', message: 'errors.invalid_number', path: ['discountValue'] });
  });
export type QuoteLineInput = z.input<typeof quoteLineSchema>;

/**
 * Revizyon/montaj teklifinde EN 81-20 maddesi. `itemId` firma listesindeki madde (grup/başlık/açıklama/varsayılan
 * renk oradan gelir); serbest madde için başlık yazılır. Renk teklifte değiştirilebilir; `linePosition` maddeye
 * bağlanan fiyat kaleminin sırası (1'den başlar), `lineId` aynı bağlantının kalem kimliğiyle verilişi.
 */
export const quoteEn81ItemSchema = z
  .object({
    itemId: z.string().trim().max(40).nullish(),
    elevatorId: z.uuid().nullish(),
    group: z.string().trim().max(80, 'errors.too_long').optional(),
    title: z.string().trim().max(200, 'errors.too_long').optional(),
    description: z.string().trim().max(1000, 'errors.too_long').optional(),
    color: z.enum(EN81_COLORS).optional(),
    note: z.string().trim().max(500, 'errors.too_long').default(''),
    linePosition: z.coerce.number().int().min(1).max(200).nullish(),
    /**
     * Bağlı kalemin kimliği (var olan kalem). Verilirse `linePosition`'dan önceliklidir ve kalemin yeni sırasına
     * çevrilir. Aynı istekte silinen kaleme bağlı madde teklif kapsamından düşer (iş emrine adım olarak geçmez).
     */
    lineId: z.uuid().nullish(),
  })
  .superRefine((i, ctx) => {
    if (!i.itemId && !i.title) ctx.addIssue({ code: 'custom', message: 'errors.required', path: ['title'] });
  });
/** Müşteriye ait iş (firma listesinden `templateId` veya serbest başlık). */
export const quoteCustomerTaskSchema = z
  .object({ templateId: z.string().trim().max(40).nullish(), title: z.string().trim().max(200, 'errors.too_long').optional() })
  .superRefine((i, ctx) => {
    if (!i.templateId && !i.title) ctx.addIssue({ code: 'custom', message: 'errors.required', path: ['title'] });
  });

const quoteFields = {
  type: z.enum(QUOTE_TYPES),
  customerId: z.uuid(),
  buildingId: z.uuid().nullish(),
  /** Teklifin ilgili olduğu asansörler (bakım teklifinde kalemlerden de gelir). */
  elevatorIds: z.array(z.uuid()).max(200),
  title: z.string().trim().max(200, 'errors.too_long'),
  /** Müşterinin göreceği not */
  note: z.string().trim().max(2000, 'errors.too_long'),
  /** Şartlar metni (boşsa firma ayarındaki tipe göre şablon) */
  terms: z.string().trim().max(5000, 'errors.too_long'),
  validityDays: z.coerce.number().int().min(1).max(365),
  withholdingTenths: z.coerce.number().int().refine((n) => (WITHHOLDING_TENTHS as readonly number[]).includes(n), 'errors.invalid_number'),
  discountType: z.enum(DISCOUNT_TYPES).nullable(),
  discountValue: moneyText.nullable(),
  lines: z.array(quoteLineSchema).max(200),
  /** Yalnızca revizyon/montaj teklifinde (Aşama 8) */
  en81Items: z.array(quoteEn81ItemSchema).max(300),
  customerTasks: z.array(quoteCustomerTaskSchema).max(60),
};

const generalDiscountCheck = (q: { discountType?: DiscountType | null; discountValue?: string | null }, ctx: z.RefinementCtx) => {
  if (q.discountType === 'PERCENT' && q.discountValue && fxCmp(fx(q.discountValue), HUNDRED) > 0)
    ctx.addIssue({ code: 'custom', message: 'errors.invalid_number', path: ['discountValue'] });
};

export const createQuoteSchema = z
  .object({
    ...quoteFields,
    buildingId: quoteFields.buildingId.optional(),
    elevatorIds: quoteFields.elevatorIds.default([]),
    title: quoteFields.title.default(''),
    note: quoteFields.note.default(''),
    terms: quoteFields.terms.optional(),
    validityDays: quoteFields.validityDays.optional(),
    /** Verilmezse carinin varsayılan tevkifatı (cari kartı) uygulanır. */
    withholdingTenths: quoteFields.withholdingTenths.optional(),
    discountType: quoteFields.discountType.optional(),
    discountValue: quoteFields.discountValue.optional(),
    lines: quoteFields.lines.default([]),
    en81Items: quoteFields.en81Items.default([]),
    customerTasks: quoteFields.customerTasks.default([]),
  })
  .superRefine(generalDiscountCheck);
export type CreateQuoteInput = z.input<typeof createQuoteSchema>;

/** Yalnızca taslak düzenlenir. `lines` gönderilirse kalemlerin tamamı bu liste olur. */
export const updateQuoteSchema = z
  .object(quoteFields)
  .partial()
  .extend({ version: z.number().int() })
  .superRefine(generalDiscountCheck);
export type UpdateQuoteInput = z.input<typeof updateQuoteSchema>;

export const fromFaultQuoteSchema = z.object({ type: z.enum(['PARTS', 'REPAIR']).default('PARTS') });

export const sendQuoteSchema = z.object({ validityDays: z.coerce.number().int().min(1).max(365).optional() });
/** version isteğe bağlı: gönderilirse ekrandaki sürümle kayıt tutmuyorsa 409 (başka biri teklifi değiştirmiş). */
export const extendQuoteSchema = z.object({ validityDays: z.coerce.number().int().min(1).max(365), version: z.number().int().optional() });

/**
 * Ofisin müşteri adına kararı. Ek istekler 1: telefonla veya yüz yüze alınan kararda onay verenin adı ve sıfatı
 * zorunludur (itirazda kanıt); aranan numara isteğe bağlı. Kaydeden kişi ve zaman sunucuda yazılır.
 */
export const quoteDecisionSchema = z
  .object({
    decision: z.enum(['APPROVED', 'REJECTED']),
    channel: z.enum(DECISION_CHANNELS),
    note: z.string().trim().max(1000, 'errors.too_long').default(''),
    byName: z.string().trim().max(120, 'errors.too_long').default(''),
    byRole: z.enum(DECISION_BY_ROLES).nullish(),
    phone: optionalPhoneSchema,
  })
  .superRefine((v, ctx) => {
    if (v.channel !== 'PHONE' && v.channel !== 'IN_PERSON') return;
    if (v.byName.length < 2) ctx.addIssue({ code: 'custom', path: ['byName'], message: 'errors.decision_by_name_required' });
    if (!v.byRole) ctx.addIssue({ code: 'custom', path: ['byRole'], message: 'errors.decision_by_role_required' });
  });
export const portalQuoteRejectSchema = z.object({ reason: z.string().trim().max(1000, 'errors.too_long').default('') });
export const cancelQuoteSchema = z.object({ reason: z.string('errors.reason_required').trim().min(3, 'errors.reason_required').max(300, 'errors.too_long') });
/**
 * Bakım teklifinden sözleşme: başlangıç (varsayılan bugün). Ar-Ge 19.12.2026: aday müşteriye asansör kaydı olmadan
 * gönderilen teklifte kalemler serbest yazılır; dönüştürürken bu kalemler sonradan açılan asansör kayıtlarıyla
 * eşleştirilir (lineElevators). Asansörlü kalemin eşleşmesi değiştirilemez.
 */
export const convertQuoteSchema = z.object({
  startDate: isoDate.optional(),
  lineElevators: z
    .array(z.object({ lineId: z.uuid(), elevatorId: z.uuid() }))
    .max(200)
    .default([]),
});

/**
 * Onaylı tamirat/yedek parça teklifinin işi (Ar-Ge 19.12.2026): mevcut arıza akışıyla yapılır. Teklife bağlı arıza
 * kaydı açılır ve teknisyene verilir (boşsa havuza düşer); arıza kapanınca teklif "iş yapıldı" olur ve borç yazılır.
 */
export const quoteScheduleFaultSchema = z.object({
  /** Teklifte tek asansör varsa boş bırakılabilir; birden fazla veya hiç yoksa seçilir (carinin asansörü). */
  elevatorId: z.uuid().nullish(),
  assigneeId: z.uuid().nullish(),
  note: z.string().trim().max(500, 'errors.too_long').default(''),
});

/**
 * 19.12.2026 Cenk kararı: depodan müşteriye parça satışı yedek parça teklifiyle yapılır. Onaylı PARTS teklifi
 * "Teslim edildi" denince malzemeli kalemler seçilen depodan tek çıkış hareketiyle düşer ve teklif toplamı cariye
 * borç yazılır (vergiler teklifteki oranlarla; tevkifat teklif hazırlanırken cariden gelir).
 */
export const PART_SOURCES = ['DEPOT', 'SUPPLIER'] as const;
export const quoteDeliverSchema = z
  .object({
    /** Parça nereden geldi: depodan (stoktan düşer) ya da doğrudan tedarikçiden (stoğa dokunulmaz). */
    source: z.enum(PART_SOURCES).default('DEPOT'),
    depotId: z.uuid('errors.required').nullish(),
    entryDate: moneyDateText.optional(),
    version: z.number().int().positive(),
  })
  .superRefine((v, ctx) => {
    if (v.source === 'DEPOT' && !v.depotId) ctx.addIssue({ code: 'custom', path: ['depotId'], message: 'errors.required' });
  });
/** Onaylı yedek parça teklifi: "Sipariş verildi" işareti (geri alınabilir). */
export const quoteOrderedSchema = z.object({ ordered: z.boolean(), version: z.number().int().positive() });


export const QUOTE_VIEWS = ['awaiting', 'approved', 'open', 'expiring', 'work_order_pending', 'approved_work', 'not_started', 'archive', 'unplanned_work'] as const;
/** 19.12.2026 Cenk: süresi dolan teklif bu kadar gün sonra kendiliğinden arşive düşer (durumu değişmez, onay hâlâ işlenebilir). */
export const QUOTE_ARCHIVE_EXPIRED_DAYS = 30;
export const quoteListSchema = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(QUOTE_STATUSES).optional(),
  type: z.enum(QUOTE_TYPES).optional(),
  customerId: z.uuid().optional(),
  buildingId: z.uuid().optional(),
  elevatorId: z.uuid().optional(),
  /**
   * awaiting: cevap bekleyen; approved: onaylanan (işe dönüşenler dahil; `/quotes/stats` approved sayısıyla aynı); open: hazırlanan, gönderilen ve yeni dolan (ana sayfa "Teklif takip"; bitişi en yakın üstte); expiring: süresi yaklaşan; work_order_pending: iş emri bekleyen (revizyon/montaj); approved_work: onaylı tamirat/parça;
   * not_started: onaylandı ama işe dönüşmedi (sözleşme/iş emri açılmamış, tamirat/parçada arıza kaydı açılmamış);
   * unplanned_work: arızaya bağlı olmayan, işe dönüşmemiş onaylı tamirat/parça (Aktif şantiyeler "Tamirat / Parça" sekmesi, 24.12.2026);
   * archive: iptal ve reddedilenler + geçerliliği 30 günden uzun süre önce dolmuş teklifler (19.12.2026 Cenk)
   */
  view: z.enum(QUOTE_VIEWS).optional(),
  /** expiring görünümünde kaç gün içinde */
  days: z.coerce.number().int().min(0).max(365).default(7),
  /** Eski revizyonlar da listelensin */
  superseded: z.enum(['true']).optional(),
  /** 19.12.2026 Cenk: durum verilmemişse arşivdekiler (iptal, red, 30 günü geçmiş süresi dolmuş) gizlenir (liste ekranı ve Excel'i) */
  hideArchived: z.enum(['true']).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/**
 * Teklif takip (24.12.2026 Cenk; docs/01 "Teklif takip"): bütün türler tek tabloda, durum sekmeleriyle.
 * pending = taslak (hazırlandı, gönderilmedi); sent = gönderildi + süresi doldu (karar bekliyor); rejected / cancelled = arşiv.
 * Onaylananların sekmesi yoktur; arama yazılınca sekme yok sayılır, eski revizyonlar dışındaki bütün durumlarda aranır.
 */
export const QUOTE_TRACKING_TABS = ['pending', 'sent', 'rejected', 'cancelled'] as const;
export type QuoteTrackingTab = (typeof QUOTE_TRACKING_TABS)[number];
export const QUOTE_TRACKING_TAB_STATUSES: Record<QuoteTrackingTab, QuoteStatus[]> = {
  pending: ['DRAFT'],
  sent: ['SENT', 'EXPIRED'],
  rejected: ['REJECTED'],
  cancelled: ['CANCELLED'],
};
export const QUOTE_TRACKING_SORTS = ['date_desc', 'date_asc', 'total_desc', 'total_asc'] as const;
export type QuoteTrackingSort = (typeof QUOTE_TRACKING_SORTS)[number];
export const quoteTrackingSchema = z.object({
  tab: z.enum(QUOTE_TRACKING_TABS).default('pending'),
  type: z.enum(QUOTE_TYPES).optional(),
  q: z.string().trim().max(100).optional(),
  sort: z.enum(QUOTE_TRACKING_SORTS).default('date_desc'),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
/**
 * Kırmızı etiket takibi (26.12.2026, docs/01 "Kırmızı etiket 60 gün takibi"): asansörün revizyon teklifi ve iş emrinden
 * işin aşaması. İş emri varsa teklif durumunun önüne geçer.
 */
export const RED_LABEL_STAGES = ['NO_QUOTE', 'QUOTE_DRAFT', 'QUOTE_SENT', 'QUOTE_REJECTED', 'QUOTE_CANCELLED', 'QUOTE_APPROVED', 'WORK_TO_PLAN', 'WORK_PLANNED', 'WORK_IN_PROGRESS', 'WORK_ON_HOLD', 'WORK_DONE'] as const;
export type RedLabelStage = (typeof RED_LABEL_STAGES)[number];
export function redLabelStage(quoteStatus: string | null, workOrderStatus: string | null): RedLabelStage {
  switch (workOrderStatus) {
    case 'TO_PLAN':
      return 'WORK_TO_PLAN';
    case 'PLANNED':
      return 'WORK_PLANNED';
    case 'IN_PROGRESS':
      return 'WORK_IN_PROGRESS';
    case 'ON_HOLD':
      return 'WORK_ON_HOLD';
    case 'COMPLETED':
    case 'DELIVERED':
      return 'WORK_DONE';
  }
  switch (quoteStatus) {
    case 'DRAFT':
      return 'QUOTE_DRAFT';
    case 'SENT':
    case 'EXPIRED':
      return 'QUOTE_SENT';
    case 'REJECTED':
      return 'QUOTE_REJECTED';
    case 'CANCELLED':
      return 'QUOTE_CANCELLED';
    case 'APPROVED':
    case 'CONVERTED':
      return 'QUOTE_APPROVED';
  }
  return 'NO_QUOTE';
}

/** "Elle gönderildi olarak işaretle": müşteriye SMS / e-posta / portal bildirimi gitmez; geçerlilik bugünden başlar. */
export const markQuoteSentSchema = z.object({ validityDays: z.coerce.number().int().min(1).max(365).optional() });

/**
 * Teklif takip satırındaki asansör özeti: "2 asansör · 8/10 durak · 630/1000 kg". Veri yoksa null (ekranda "—").
 * stops / capacities tekil ve küçükten büyüğe (sunucu sıralar).
 */
export function elevatorSummaryParts(e: { count: number; stops: number[]; capacities: number[] }) {
  return {
    count: e.count > 0 ? e.count : null,
    stops: e.stops.length ? e.stops.join('/') : null,
    capacity: e.capacities.length ? e.capacities.join('/') : null,
  };
}

// ---------------------------------------------------------------- Sözleşme şemaları

const contractElevator = z.object({ elevatorId: z.uuid(), monthlyPrice: moneyText });

const contractFields = {
  customerId: z.uuid(),
  startDate: isoDate,
  endDate: isoDate,
  autoRenew: z.boolean(),
  paymentNote: z.string().trim().max(500, 'errors.too_long'),
  terms: z.string().trim().max(5000, 'errors.too_long'),
};
const datesCheck = (c: { startDate?: string; endDate?: string }, ctx: z.RefinementCtx) => {
  if (c.startDate && c.endDate && c.endDate < c.startDate) ctx.addIssue({ code: 'custom', message: 'errors.end_before_start', path: ['endDate'] });
};

export const createContractSchema = z
  .object({
    ...contractFields,
    /** Boşsa başlangıç + 1 yıl − 1 gün */
    endDate: contractFields.endDate.optional(),
    autoRenew: contractFields.autoRenew.default(true),
    paymentNote: contractFields.paymentNote.default(''),
    terms: contractFields.terms.default(''),
    elevators: z.array(contractElevator).max(500).default([]),
  })
  .superRefine((c, ctx) => {
    datesCheck(c, ctx);
    const seen = new Set<string>();
    c.elevators.forEach((e, i) => {
      if (seen.has(e.elevatorId)) ctx.addIssue({ code: 'custom', message: 'errors.duplicate_item', path: ['elevators', i, 'elevatorId'] });
      seen.add(e.elevatorId);
    });
  });
export type CreateContractInput = z.input<typeof createContractSchema>;

export const updateContractSchema = z.object(contractFields).omit({ customerId: true }).partial().extend({ version: z.number().int() }).superRefine(datesCheck);
export const addContractElevatorSchema = z.object({ elevatorId: z.uuid(), monthlyPrice: moneyText, validFrom: isoDate.optional() });
export const removeContractElevatorSchema = z.object({ date: isoDate.optional() });
/** Fiyat değişikliği: seçilen asansörlere aynı tarihten geçerli yeni aylık ücret (eski fiyat korunur). */
export const contractPriceChangeSchema = z.object({
  validFrom: isoDate,
  prices: z.array(z.object({ contractElevatorId: z.uuid(), monthlyPrice: moneyText })).min(1, 'errors.required').max(500),
});
export const terminateContractSchema = z.object({
  date: isoDate,
  reason: z.string('errors.reason_required').trim().min(3, 'errors.reason_required').max(500, 'errors.too_long'),
});
/** Liftdesk'ten sözleşme üretimi: ön izlemede dönen plan imzası ile onay (Hata avı H3, 19.12.2026). */
export const liftdeskGenerateSchema = z.object({ token: z.string().regex(/^[a-f0-9]{32}$/, 'errors.invalid') });

export const renewalQuoteSchema = z.object({
  contractIds: z.array(z.uuid()).min(1, 'errors.required').max(200),
  increasePercent: decimalText(2, 0, 1000),
});
/** Toplu ücret güncelle (denetim 24.12.2026, backend-para-04): seçilen sözleşmelere yüzde + geçerlilik tarihi. */
export const contractBulkPriceSchema = z.object({
  contractIds: z.array(z.uuid()).min(1, 'errors.required').max(200),
  increasePercent: decimalText(2, 0, 1000).refine((v) => fxCmp(fx(v), FX_ZERO) > 0, 'errors.invalid_number'),
  validFrom: isoDate,
});
export const contractListSchema = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(CONTRACT_STATUSES).optional(),
  customerId: z.uuid().optional(),
  elevatorId: z.uuid().optional(),
  source: z.enum(CONTRACT_SOURCES).optional(),
  /** Bitişi N gün içinde olan aktif sözleşmeler */
  expiringWithin: z.coerce.number().int().min(0).max(366).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
/** Denetim 24.12.2026 (urun-02): "bu dönem zam yok" kararı. */
export const priceReviewDismissSchema = z.object({ note: z.string().trim().max(300, 'errors.too_long').default('') });
export const uncoveredElevatorsSchema = z.object({
  q: z.string().trim().max(100).optional(),
  customerId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

// ---------------------------------------------------------------- Ayarlar

const termsByType = z.object(Object.fromEntries(QUOTE_TYPES.map((t) => [t, z.string().max(5000, 'errors.too_long').default('')])) as Record<QuoteType, z.ZodDefault<z.ZodString>>);

export const quoteSettingsSchema = z.object({
  /** Geçerlilik (gün) */
  validityDays: z.coerce.number().int().min(1).max(365).default(30),
  /** Cevapsız teklif hatırlatması: gönderimden kaç gün sonra */
  reminderDays: z.coerce.number().int().min(1).max(90).default(7),
  defaultVatRate: z.coerce.number().min(0).max(100).default(20),
  /** Tipe göre şartlar metni şablonu */
  terms: termsByType.default({ MAINTENANCE: '', REVISION: '', REPAIR: '', INSTALLATION: '', PARTS: '' }),
});
export type QuoteSettings = z.output<typeof quoteSettingsSchema>;
export const DEFAULT_QUOTE_SETTINGS: QuoteSettings = quoteSettingsSchema.parse({});

export const contractSettingsSchema = z.object({
  /** Bitişe kaç gün kala ofise uyarı */
  renewalWarningDays: z.coerce.number().int().min(1).max(180).default(30),
  defaultTerms: z.string().max(5000, 'errors.too_long').default(''),
  /**
   * Denetim 24.12.2026 (urun-02): eski ücretle kendiliğinden uzayan sözleşme için bu artışla (%) yenileme teklifi TASLAĞI
   * açılır. Boş = kapalı (ofis oranı "Yenile"de kendisi girer). Taslak müşteriye gitmez; ofis inceleyip gönderir.
   */
  autoRenewalPercent: decimalText(2, 0, 1000)
    .refine((v) => fxCmp(fx(v), FX_ZERO) > 0, 'errors.invalid_number')
    .nullable()
    .default(null),
});
export type ContractSettings = z.output<typeof contractSettingsSchema>;
export const DEFAULT_CONTRACT_SETTINGS: ContractSettings = contractSettingsSchema.parse({});

// ---------------------------------------------------------------- KDV dahil fiyattan ayırma (Aşama 10)

/**
 * KDV dahil tutardan matrah ve KDV'yi ayırır: matrah = tutar × 100 / (100 + oran), 2 haneye yuvarlanır;
 * KDV = tutar − matrah (toplam birebir tutar). 1200 TL, %20 → matrah 1000.00, KDV 200.00.
 */
export function vatFromGross(gross: string | number, vatRate: string | number): { net: string; vat: string } {
  const g = fxRound(fx(gross));
  const rate = fx(vatRate);
  const net = fxDiv(fxMul(g, HUNDRED), fxAdd(HUNDRED, rate), 2);
  return { net: fxText(net), vat: fxText(fxSub(g, net)) };
}
