import { z } from 'zod';
import { FX_ZERO, fx, fxAdd, fxCmp, fxDiv, fxIsZero, fxMul, fxNeg, fxPercent, fxRound, fxSub, fxText, parseDecimalInput, type Fixed } from './decimal.js';
import { calendarDateText, decimalText, moneyDateText, moneyText, vatFromGross, WITHHOLDING_TENTHS } from './quote.js';
import { addDays, weekdayOf, type WorkHours } from './workhours.js';

/**
 * Cari, tahsilat, kasa/banka, online ödeme ve BAYT aktarımı (Aşama 10).
 * Kararlar: docs/01-gereksinimler.md "Aşama 10 kararları"; mimari "Aşama 10'da eklenenler".
 * Tutarlar metin ("1250.50") olarak taşınır; hesap kayan noktasız (decimal.ts).
 */

export const ACCOUNT_ENTRY_KINDS = [
  'OPENING',
  'MAINTENANCE',
  'REPAIR',
  'WORK_ORDER',
  'WORK_ORDER_PARTIAL',
  'MANUAL_DEBIT',
  'MANUAL_CREDIT',
  'PAYMENT',
  'REVERSAL',
] as const;
export type AccountEntryKind = (typeof ACCOUNT_ENTRY_KINDS)[number];

export const ENTRY_DIRECTIONS = ['DEBIT', 'CREDIT'] as const;
export type EntryDirection = (typeof ENTRY_DIRECTIONS)[number];

/** Faturalanacak / BAYT'a aktarıldı / Faturalandı (BAYT fatura no yazıldı) / Fatura kesilmeyecek */
export const INVOICE_STATUSES = ['TO_INVOICE', 'EXPORTED', 'INVOICED', 'NOT_INVOICED'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const PAYMENT_METHODS = ['CASH', 'TRANSFER', 'CARD', 'CHEQUE', 'ONLINE'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
/** Sahada yalnızca nakit ve çek alınır (havale sahada alınmaz; kart için ödeme bağlantısı). */
export const FIELD_PAYMENT_METHODS = ['CASH', 'CHEQUE'] as const;
export const PAYMENT_SOURCES = ['OFFICE', 'FIELD', 'PORTAL'] as const;

export const CASH_ACCOUNT_TYPES = ['CASH', 'BANK', 'STAFF', 'ONLINE'] as const;
export type CashAccountType = (typeof CASH_ACCOUNT_TYPES)[number];
export const CASH_MOVEMENT_KINDS = ['PAYMENT', 'TRANSFER_OUT', 'TRANSFER_IN', 'HANDOVER_OUT', 'HANDOVER_IN', 'REVERSAL'] as const;

/**
 * Ödeme türüne göre tahsilatın girebileceği hesap türleri (para doğru hesaba girsin):
 * nakit → kasa veya kişinin kendi personel kasası; havale/EFT ve kart (POS) → yalnız banka;
 * çek → kasa/personel kasası (portföyde bekler) veya banka (doğrudan bankaya verildiyse); online → online ödeme hesabı.
 */
export const PAYMENT_ACCOUNT_TYPES: Record<PaymentMethod, readonly CashAccountType[]> = {
  CASH: ['CASH', 'STAFF'],
  TRANSFER: ['BANK'],
  CARD: ['BANK'],
  CHEQUE: ['CASH', 'STAFF', 'BANK'],
  ONLINE: ['ONLINE'],
};
export const accountFitsMethod = (method: PaymentMethod, type: CashAccountType) => PAYMENT_ACCOUNT_TYPES[method].includes(type);

export const CHEQUE_STATUSES = ['IN_PORTFOLIO', 'DEPOSITED', 'COLLECTED', 'BOUNCED'] as const;
export type ChequeStatus = (typeof CHEQUE_STATUSES)[number];
/** İzin verilen çek durum geçişleri. Karşılıksız çekte tahsilat ters kaydedilir. */
export const CHEQUE_TRANSITIONS: Record<ChequeStatus, ChequeStatus[]> = {
  IN_PORTFOLIO: ['DEPOSITED', 'COLLECTED', 'BOUNCED'],
  DEPOSITED: ['COLLECTED', 'BOUNCED', 'IN_PORTFOLIO'],
  COLLECTED: [],
  BOUNCED: [],
};

export const ONLINE_PAYMENT_STATUSES = ['PENDING', 'SUCCEEDED', 'FAILED', 'EXPIRED'] as const;
export const ONLINE_PAYMENT_MODES = ['SANDBOX', 'LIVE'] as const;
export type OnlinePaymentMode = (typeof ONLINE_PAYMENT_MODES)[number];

/** İş emri borç durumu: yok / kısmi borç yazıldı / borç yazılacak (teslim edildi) / tamamı borç yazıldı. */
export const WORK_ORDER_BILLING_STATUSES = ['NONE', 'PARTIAL', 'PENDING', 'DONE'] as const;

/** Muhasebe hizmet kodları (BAYT aktarımında satırın hizmet kodu). */
export const SERVICE_CODE_KEYS = ['maintenance', 'repair', 'revision', 'installation', 'other'] as const;

/** BAYT aktarım dosyası biçim sürümü (BAYT dokümanı gelince değişir). */
export const ACCOUNTING_FORMAT_VERSION = 'artlift-xlsx-0';

/** Yaşlandırma dilimleri (gün): 0–30 / 31–60 / 61–90 / 90+ */
export const AGING_BUCKETS = ['d0_30', 'd31_60', 'd61_90', 'd90_plus'] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];
export function agingBucket(days: number): AgingBucket {
  if (days <= 30) return 'd0_30';
  if (days <= 60) return 'd31_60';
  if (days <= 90) return 'd61_90';
  return 'd90_plus';
}

// ---------------------------------------------------------------- Hesap

export interface ChargeInput {
  /** Fiyat: carinin "KDV ekle" ayarı açıksa KDV hariç, kapalıysa KDV dahil sayılır. */
  amount: string | number;
  vatRate: string | number;
  addVat: boolean;
  withholdingTenths: number;
}
export interface ChargeTotals {
  net: string;
  vat: string;
  withholding: string;
  /** Ödenecek = matrah + KDV − tevkifat */
  total: string;
  vatRate: string;
  withholdingTenths: number;
}

/**
 * Borç satırının tutarları (teklif hesabıyla aynı kurallar): KDV ekle açıksa KDV fiyatın üstüne eklenir,
 * kapalıysa fiyat KDV dahil sayılır ve KDV içinden ayrılır (Soru 7, öneri A). Tevkifat KDV üzerinden.
 * 1200 TL, KDV ekle kapalı, %20, 7/10 → matrah 1000, KDV 200, tevkifat 140, ödenecek 1060.
 */
export function calculateCharge(input: ChargeInput): ChargeTotals {
  const rate = fx(input.vatRate);
  let net: Fixed;
  let vat: Fixed;
  if (input.addVat) {
    net = fxRound(fx(input.amount));
    vat = fxPercent(net, rate);
  } else {
    const r = vatFromGross(input.amount, input.vatRate);
    net = fx(r.net);
    vat = fx(r.vat);
  }
  const withholding = fxRound(fxDiv(fxMul(vat, fx(input.withholdingTenths)), fx(10), 4));
  return {
    net: fxText(net),
    vat: fxText(vat),
    withholding: fxText(withholding),
    total: fxText(fxSub(fxAdd(net, vat), withholding)),
    vatRate: fxText(rate).replace(/\.?0+$/, '') || '0',
    withholdingTenths: input.withholdingTenths,
  };
}

/**
 * Kısmi tutarın vergileri, ana toplamla oranlı: KDV = kısmi matrah × toplam KDV / toplam matrah (2 hane).
 * Son parça (kalan) için `remainder` ile çağrılır: toplam − önceki parçalar (toplamlar birebir tutar).
 */
export function proportionalTaxes(partNet: string, base: { net: string; vat: string; withholding: string }) {
  const n = fx(partNet);
  const bn = fx(base.net);
  if (fxIsZero(bn)) return { net: fxText(n), vat: '0.00', withholding: '0.00', total: fxText(n) };
  const vat = fxDiv(fxMul(n, fx(base.vat)), bn, 2);
  const wh = fxDiv(fxMul(n, fx(base.withholding)), bn, 2);
  return { net: fxText(n), vat: fxText(vat), withholding: fxText(wh), total: fxText(fxSub(fxAdd(n, vat), wh)) };
}

/**
 * Excel hücresindeki bakiye: "1.234,56" / "1234.56" / "-1.234,56" / "(1.234,56)" (eksi) / "1.234,56 B" (borçlu) /
 * "1.234,56 A" (alacaklı) / "-" (sıfır) / sayı. İşaretli metin döner ("-1234.56"); boş → null; okunamazsa 'invalid'.
 * Kayan nokta kullanılmaz (sayı hücresi en fazla 10 haneyle metne çevrilip yuvarlanır).
 */
export function parseAmountCell(cell: unknown): string | null | 'invalid' {
  if (cell === null || cell === undefined) return null;
  if (typeof cell === 'number') {
    if (!Number.isFinite(cell)) return 'invalid';
    return fxText(fxRound(fx(cell)));
  }
  if (typeof cell !== 'string') return 'invalid';
  let s = cell.replace(/[\s ]/g, '').replace(/₺/g, '').replace(/(TL|TRY)/gi, '');
  if (!s) return null;
  if (/^[-–—]+$/.test(s)) return '0.00';
  let neg = false;
  const side = /\(?([BA])\)?$/i.exec(s);
  if (side) {
    s = s.slice(0, side.index);
    if (side[1]!.toUpperCase() === 'A') neg = true;
  }
  if (/^\(.*\)$/.test(s)) {
    neg = !neg;
    s = s.slice(1, -1);
  }
  if (s.startsWith('-')) {
    neg = !neg;
    s = s.slice(1);
  } else if (s.endsWith('-')) {
    neg = !neg;
    s = s.slice(0, -1);
  }
  const n = parseDecimalInput(s);
  if (n === null) return 'invalid';
  const v = fxRound(fx(n));
  return fxText(neg ? fxNeg(v) : v);
}

/** Ayın ilk iş günü (firma mesai günleri ve tatilleri; sabit resmi tatil 1 Ocak dahil). period: "2027-01" */
export function firstWorkdayOfMonth(period: string, cfg: Pick<WorkHours, 'days' | 'holidays'>): string {
  let d = `${period}-01`;
  for (let i = 0; i < 31; i++) {
    const open = cfg.days[weekdayOf(d)]?.open ?? false;
    const holiday = cfg.holidays.some((h) => h.date === d) || d.slice(5) === '01-01';
    if (open && !holiday) return d;
    d = addDays(d, 1);
  }
  return `${period}-01`;
}

/** Bir ayın ilk ve son günü (period "2027-01"). */
export function monthRange(period: string): { from: string; to: string } {
  const [y, m] = period.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${period}-01`, to: `${period}-${String(last).padStart(2, '0')}` };
}

/** Önceki ay ("2027-02" → "2027-01"). */
export function previousPeriod(period: string): string {
  const [y, m] = period.split('-').map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

export const moneyGtZero = moneyText.refine((v) => fxCmp(fx(v), FX_ZERO) > 0, 'errors.amount_positive');

// ---------------------------------------------------------------- Şemalar

const isoDate = calendarDateText;
/** Para hareketi tarihi: takvimde olan gün + akla yatkın aralık (backend-para-12). */
const moneyDate = moneyDateText;
const reason = z.string('errors.reason_required').trim().min(3, 'errors.reason_required').max(500, 'errors.too_long');
const withholding = z.coerce.number().int().refine((n) => (WITHHOLDING_TENTHS as readonly number[]).includes(n), 'errors.invalid_number');
const list = {
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
};

/** Elle borç/alacak (denetim ücreti, nakliye, iskonto, iade). Tutar KDV hariç; carinin KDV ayarı uygulanmaz, oran girilir. */
export const manualEntrySchema = z.object({
  customerId: z.uuid(),
  buildingId: z.uuid().nullish(),
  elevatorId: z.uuid().nullish(),
  direction: z.enum(ENTRY_DIRECTIONS),
  entryDate: moneyDate.optional(),
  dueDate: isoDate.optional(),
  /** KDV hariç tutar */
  amount: moneyGtZero,
  vatRate: decimalText(2, 0, 100).default('20.00'),
  /** Verilmezse carinin varsayılan tevkifatı uygulanır. */
  withholdingTenths: withholding.optional(),
  description: z.string().trim().min(2, 'errors.required').max(300, 'errors.too_long'),
  reason,
  /** BAYT'ta faturalanacak mı (iade/iskonto için düzeltme faturası); varsayılan evet. */
  invoice: z.boolean().default(true),
  /**
   * Tekrar gönderim anahtarı (çift tıklama, yanıtı kaybolan istek): aynı anahtarla ikinci satır yazılmaz, ilk satır döner.
   * Veritabanında kaynak kayıt başına tek etkin satır kuralıyla (account_entry_ref_active) korunur.
   */
  clientId: z.uuid().optional(),
  /**
   * Elle yazılan borç bir dönemin bakım ücretiyse dönem ("2026-12"). Bu cari (asansör verildiyse o asansör) için o dönemin
   * bakım borcu zaten yazılmışsa 409 MAINTENANCE_ALREADY_CHARGED döner; aynı dönem için ikinci elle bakım borcu
   * veritabanında da yazılamaz. Açıklamada "bakım" geçen elle borç da (dönem verilmediyse işlem ayı) aynı uyarıyı verir.
   */
  maintenancePeriod: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'errors.invalid_date')
    .optional(),
  /** Uyarı görüldü, yine de yazılsın (mükerrer bakım borcu uyarısını geçer; aynı dönemin ikinci elle bakım borcunu geçmez). */
  confirmDuplicate: z.boolean().default(false),
});
export type ManualEntryInput = z.input<typeof manualEntrySchema>;

export const reverseSchema = z.object({ reason });

/** Tek cariye Açılış Fişi (cari kartından): bakiye işaretli (+ borçlu, − alacaklı). */
export const singleOpeningSchema = z.object({
  date: isoDate,
  balance: decimalText(2, -1_000_000_000, 1_000_000_000, { strict: true }).refine((v) => !fxIsZero(fx(v)), 'errors.amount_zero'),
  note: z.string().trim().max(300, 'errors.too_long').default(''),
});

export const entryListSchema = z.object({
  customerId: z.uuid().optional(),
  kind: z.enum(ACCOUNT_ENTRY_KINDS).optional(),
  invoiceStatus: z.enum(INVOICE_STATUSES).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  ...list,
});

export const statementQuerySchema = z.object({ from: isoDate.optional(), to: isoDate.optional() });

export const BALANCE_SORTS = ['name', '-name', 'balance', '-balance', 'd0_30', '-d0_30', 'd31_60', '-d31_60', 'd61_90', '-d61_90', 'd90_plus', '-d90_plus', 'oldest'] as const;
export const balanceListSchema = z.object({
  q: z.string().trim().max(100).optional(),
  /** all: tüm cariler; debt: borçlu; credit: alacaklı; nonzero: bakiyesi olan */
  filter: z.enum(['all', 'debt', 'credit', 'nonzero']).default('nonzero'),
  /**
   * 24.12.2026 denetim (ekran-masaustu-para-07): sütuna göre sıralama. Verilmezse ada göre (eski davranış).
   * "-" azalan. `oldest`: vadesi en eski açık borç en üstte.
   */
  sort: z.enum(BALANCE_SORTS).optional(),
  ...list,
});

export const maintenancePriceSchema = z.object({ price: moneyGtZero });

/**
 * Kırmızı etiketli asansörün bakım borcu (19.12.2026, hata 6): ofis "yine de yaz" (CHARGE) veya "yazma" (WAIVE) seçer.
 * Karar bir kez verilir ve işlem geçmişine yazılır.
 */
export const RED_LABEL_DECISIONS = ['CHARGE', 'WAIVE'] as const;
export type RedLabelDecision = (typeof RED_LABEL_DECISIONS)[number];
export const redLabelDecisionSchema = z.object({
  decision: z.enum(RED_LABEL_DECISIONS),
  note: z.string().trim().max(500, 'errors.too_long').default(''),
});

export const workOrderPartialSchema = z.object({
  /** KDV hariç tutar */
  netAmount: moneyGtZero,
  description: z.string().trim().min(2, 'errors.required').max(300, 'errors.too_long'),
  entryDate: moneyDate.optional(),
});

/** Teslim edilmiş iş emrinin kalan tutarını elle borç yaz (borç ters kaydedildikten sonra; backend-para-09). */
export const workOrderChargeRemainingSchema = z.object({ entryDate: moneyDate.optional() });

/** Tamirat/parça teklifinin işi yapıldı: teklif toplamı borç; kısmen yapılan işte matrah düşürülebilir (gerekçeli). */
export const quoteWorkDoneSchema = z
  .object({
    netAmount: moneyGtZero.optional(),
    reason: z.string().trim().max(500, 'errors.too_long').default(''),
    entryDate: moneyDate.optional(),
  });

const cheque = z.object({
  bank: z.string().trim().max(80, 'errors.too_long').default(''),
  chequeNo: z.string('errors.required').trim().min(1, 'errors.required').max(40, 'errors.too_long'),
  dueOn: isoDate,
  drawer: z.string().trim().max(120, 'errors.too_long').default(''),
});

/**
 * Tahsilat. Ofis (payment.manage) tüm türleri ve hesabı seçer; sahada (yalnızca payment.collect) tür nakit/çek,
 * hesap teknisyenin personel kasasıdır. `clientId` çevrimdışı kuyruktan tekrar gönderimde ikinci kaydı önler.
 */
export const paymentCreateSchema = z
  .object({
    clientId: z.uuid().optional(),
    customerId: z.uuid(),
    amount: moneyGtZero,
    method: z.enum(PAYMENT_METHODS),
    paidOn: moneyDate.optional(),
    cashAccountId: z.uuid().optional(),
    /** Nakit ve çekte zorunlu (en az 2 harf); havale ve kartta boş bırakılabilir (24.12.2026 denetim, ekran-masaustu-para-03). */
    payerName: z.string('errors.required').trim().max(120, 'errors.too_long').default(''),
    note: z.string().trim().max(500, 'errors.too_long').default(''),
    cheque: cheque.optional(),
    /** Elle eşleştirme; boşsa en eski açık borçtan başlar. */
    allocations: z.array(z.object({ entryId: z.uuid(), amount: moneyGtZero })).max(200).default([]),
    maintenanceId: z.uuid().optional(),
    faultId: z.uuid().optional(),
    /**
     * Müşteriye makbuz SMS'i/e-postası gitsin mi (24.12.2026 denetim, ekran-masaustu-para-01). Verilmezse eskisi gibi
     * gider; ofis formundaki kutucuk kapatılırsa bu tahsilat için gönderilmez.
     */
    sendReceipt: z.boolean().default(true),
  })
  .superRefine((p, ctx) => {
    if (p.method === 'CHEQUE' && !p.cheque) ctx.addIssue({ code: 'custom', message: 'errors.required', path: ['cheque', 'chequeNo'] });
    if (p.method === 'ONLINE') ctx.addIssue({ code: 'custom', message: 'errors.invalid', path: ['method'] });
    if (p.method !== 'TRANSFER' && p.method !== 'CARD' && p.payerName.length < 2) ctx.addIssue({ code: 'custom', message: 'errors.required', path: ['payerName'] });
  });
export type PaymentCreateInput = z.input<typeof paymentCreateSchema>;

export const paymentListSchema = z.object({
  customerId: z.uuid().optional(),
  method: z.enum(PAYMENT_METHODS).optional(),
  cashAccountId: z.uuid().optional(),
  collectedById: z.uuid().optional(),
  source: z.enum(PAYMENT_SOURCES).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  /** Personel kasasında teslim edilmemiş */
  undelivered: z.enum(['true']).optional(),
  ...list,
});

export const cashAccountCreateSchema = z.object({
  type: z.enum(['CASH', 'BANK']),
  name: z.string().trim().min(2, 'errors.required').max(120, 'errors.too_long'),
  iban: z
    .string()
    .trim()
    .transform((v) => v.replace(/\s/g, '').toUpperCase())
    .refine((v) => v === '' || /^TR\d{24}$/.test(v), 'errors.invalid_iban')
    .default(''),
  accountingCode: z.string().trim().max(40, 'errors.too_long').default(''),
});
export const cashAccountUpdateSchema = z.object({
  name: z.string().trim().min(2, 'errors.required').max(120, 'errors.too_long').optional(),
  // Denetim test-15: varsayılan ('') düzeltmede uygulanmaz; IBAN gönderilmezse kayıttaki IBAN silinmez.
  iban: cashAccountCreateSchema.shape.iban.unwrap().optional(),
  accountingCode: z.string().trim().max(40, 'errors.too_long').optional(),
  archived: z.boolean().optional(),
  version: z.number().int(),
});
export const cashTransferSchema = z
  .object({
    fromAccountId: z.uuid(),
    toAccountId: z.uuid(),
    amount: moneyGtZero,
    date: moneyDate.optional(),
    description: z.string().trim().max(300, 'errors.too_long').default(''),
  })
  .refine((v) => v.fromAccountId !== v.toAccountId, { message: 'errors.same_account', path: ['toAccountId'] });
export const handoverSchema = z.object({
  paymentIds: z.array(z.uuid()).min(1, 'errors.required').max(500),
  /** Boşsa merkez kasa */
  targetAccountId: z.uuid().optional(),
});
export const chequeStatusSchema = z.object({
  status: z.enum(CHEQUE_STATUSES),
  note: z.string().trim().max(300, 'errors.too_long').default(''),
});
export const chequeListSchema = z.object({
  status: z.enum(CHEQUE_STATUSES).optional(),
  dueWithin: z.coerce.number().int().min(0).max(365).optional(),
  ...list,
});

// ---------- Açılış Fişi (BAYT bakiye Excel'i)

/** Sütun eşlemesi: dosyadaki başlık adları (sadeleştirilmiş). Bakiye tek sütun veya ayrı borç/alacak sütunları. */
export const openingMappingSchema = z
  .object({
    code: z.string().trim().max(120).nullish(),
    name: z.string().trim().max(120).nullish(),
    taxNumber: z.string().trim().max(120).nullish(),
    balance: z.string().trim().max(120).nullish(),
    debit: z.string().trim().max(120).nullish(),
    credit: z.string().trim().max(120).nullish(),
  })
  .superRefine((m, ctx) => {
    if (!m.code && !m.name && !m.taxNumber) ctx.addIssue({ code: 'custom', message: 'errors.opening_mapping_key', path: ['code'] });
    if (!m.balance && !m.debit && !m.credit) ctx.addIssue({ code: 'custom', message: 'errors.opening_mapping_amount', path: ['balance'] });
  });
export type OpeningMapping = z.output<typeof openingMappingSchema>;
export const openingPreviewSchema = z.object({ mapping: openingMappingSchema, openingDate: isoDate });
export const openingRowSchema = z
  .object({ customerId: z.uuid().optional(), skip: z.boolean().optional() })
  .refine((v) => Boolean(v.customerId) !== Boolean(v.skip), { message: 'errors.required', path: ['customerId'] });

/** Satır durumu: kodla / vergi noyla / unvanla / elle eşleşti; eşleşmedi; atlandı; zaten açılışı var; tutar sıfır; okunamadı; fiş yazıldı. */
export const OPENING_ROW_STATUSES = ['MATCHED_CODE', 'MATCHED_TAX', 'MATCHED_NAME', 'MANUAL', 'UNMATCHED', 'SKIPPED', 'ALREADY', 'ZERO', 'INVALID', 'WRITTEN'] as const;
export type OpeningRowStatus = (typeof OPENING_ROW_STATUSES)[number];

// ---------- BAYT aktarımı

export const toInvoiceQuerySchema = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  customerIds: z
    .union([z.array(z.uuid()), z.string()])
    .optional()
    .transform((v) => (v === undefined ? undefined : Array.isArray(v) ? v : v.split(',').filter(Boolean)))
    .pipe(z.array(z.uuid()).max(500).optional()),
});
export const exportCreateSchema = z.object({
  from: isoDate,
  to: isoDate,
  customerIds: z.array(z.uuid()).max(500).optional(),
});
export const invoiceNoSchema = z.object({ invoiceNo: z.string().trim().min(1, 'errors.required').max(40, 'errors.too_long') });
export const invoiceListSchema = z.object({
  rows: z.array(z.object({ ref: z.string().trim().min(1).max(40), invoiceNo: z.string().trim().min(1).max(40) })).min(1, 'errors.required').max(5000),
});

// ---------- Hatırlatma ve ayarlar

export const paymentReminderSchema = z.object({
  customerIds: z.array(z.uuid()).min(1, 'errors.required').max(500),
  /** 7 gün içinde hatırlatma gönderilmiş carilere yine de gönder (uyarı onaylandı). */
  confirm: z.boolean().default(false),
  /**
   * Aşama 11: ofis gönderirken kanalı seçer (SMS ve/veya e-posta). 22.12.2026: APP — carinin ödeme yapan portal
   * kullanıcılarından uygulamaya giriş yapmış olanlara uygulama bildirimi (zil + telefon bildirimi).
   */
  channels: z.array(z.enum(['SMS', 'EMAIL', 'APP'])).min(1, 'errors.required').max(3).default(['SMS']),
});
/** Hatırlatma penceresi açılınca: seçili carilerde uygulama bildirimi alabilecek kişi sayısı. */
export const paymentReminderPreviewSchema = z.object({ customerIds: z.array(z.uuid()).min(1, 'errors.required').max(500) });

const serviceCodes = z.object(Object.fromEntries(SERVICE_CODE_KEYS.map((k) => [k, z.string().trim().max(40, 'errors.too_long').default('')])) as Record<(typeof SERVICE_CODE_KEYS)[number], z.ZodDefault<z.ZodString>>);

/** Firma cari ayarları (`tenant.settings.account`). Online ödeme anahtarları burada TUTULMAZ (ortam değişkeni). */
export const accountSettingsSchema = z.object({
  serviceCodes: serviceCodes.default({ maintenance: '', repair: '', revision: '', installation: '', other: '' }),
  /** Personel kasasındaki tahsilatın teslim süresi (gün) */
  handoverDays: z.coerce.number().int().min(1).max(60).default(3),
  /** Çek vadesine kaç gün kala hatırlatma */
  chequeReminderDays: z.coerce.number().int().min(0).max(60).default(3),
  /** Aynı cariye ikinci hatırlatma SMS'i için uyarı aralığı (gün) */
  reminderIntervalDays: z.coerce.number().int().min(1).max(90).default(7),
  /**
   * Cari başlangıç tarihi: bu tarihten önce tamamlanan işler kendiliğinden borç yazılmaz (geçmiş borçlar BAYT
   * Açılış Fişiyle gelir). Açılış Fişi olan caride carinin açılış tarihi geçerlidir. Boşsa sınır yok.
   */
  startDate: isoDate.nullable().default(null),
  /**
   * Denetim 24.12.2026 (urun-05): vadesi geçen borca kendiliğinden hatırlatma. VARSAYILAN KAPALI (her SMS ücretli;
   * açmak firma kararıdır). Açıkken günde bir kez, vadesi `overdueDays` günden fazla geçmiş açık borcu olan carilere
   * elle hatırlatmayla aynı mesaj gider; cari başına takvim ayında en çok `maxPerMonth` kez ve
   * `reminderIntervalDays` aralığından sık olmamak üzere.
   */
  autoReminder: z.preprocess(
    // Eski biçim (backend-para-22'den önceki `autoReminder: true/false`, kayıtlı ayarda ya da eski istemcide) nesne
    // değildir: yok sayılır ve KAPALI varsayılana döner. Eski "true" hiçbir zaman müşteriye kendiliğinden mesaj açmaz;
    // kayıtlı ayarların tamamı da bu yüzden geçersiz sayılmaz.
    (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : undefined),
    z
      .object({
        enabled: z.boolean().default(false),
        overdueDays: z.coerce.number().int().min(1).max(180).default(7),
        maxPerMonth: z.coerce.number().int().min(1).max(4).default(1),
      })
      .default({ enabled: false, overdueDays: 7, maxPerMonth: 1 }),
  ),
  /** Online ödeme kapalıyken portalda gösterilen banka bilgisi */
  bankName: z.string().trim().max(120, 'errors.too_long').default(''),
  accountHolder: z.string().trim().max(160, 'errors.too_long').default(''),
  iban: cashAccountCreateSchema.shape.iban,
});
export type AccountSettings = z.output<typeof accountSettingsSchema>;
export const DEFAULT_ACCOUNT_SETTINGS: AccountSettings = accountSettingsSchema.parse({});

export const onlinePaymentSettingsSchema = z.object({
  enabled: z.boolean(),
  mode: z.enum(ONLINE_PAYMENT_MODES),
});
export type OnlinePaymentSettings = z.output<typeof onlinePaymentSettingsSchema>;
export const DEFAULT_ONLINE_PAYMENT_SETTINGS: OnlinePaymentSettings = { enabled: false, mode: 'SANDBOX' };

export const portalPaySchema = z.object({
  customerId: z.uuid(),
  /** Boşsa bakiyenin tamamı */
  amount: moneyGtZero.optional(),
});

/**
 * Denetim 24.12.2026 (urun-01): sahada teklifsiz kullanılan parça / sözleşme dışı arıza servisi. Ofis her kalemin birim
 * fiyatını (KDV hariç) girip borç yazar ya da gerekçeyle ücretsiz der. Kendiliğinden borç yazılmaz.
 */
export const FIELD_CHARGE_STATUSES = ['PENDING', 'CHARGED', 'WAIVED'] as const;
export type FieldChargeStatus = (typeof FIELD_CHARGE_STATUSES)[number];
export const fieldChargeListSchema = z.object({ status: z.enum(FIELD_CHARGE_STATUSES).default('PENDING') });
export const fieldChargeChargeSchema = z.object({
  /** Kalem sırasıyla birim fiyat (KDV hariç). 0 = bu kalem ücretsiz. */
  prices: z.array(moneyText).min(1, 'errors.required').max(40),
  vatRate: decimalText(2, 0, 100).default('20.00'),
  note: z.string().trim().max(500, 'errors.too_long').default(''),
});
export const fieldChargeWaiveSchema = z.object({ note: z.string().trim().min(3, 'errors.required').max(500, 'errors.too_long') });

/**
 * Denetim 24.12.2026 (backend-para-20): sayfalanmayan listelerin satır sınırı. Dönen satır sayısı sınıra ulaştıysa ekran
 * "devamı olabilir" notunu gösterir (kayıt sessizce kesilmesin). Uç ve ekran aynı değeri kullanır.
 */
export const LIST_CAP = { missingPrice: 1000, redLabelHolds: 1000, repairQuotes: 500, workOrderBilling: 500, portalQuotes: 200, portalPayments: 200, advances: 200, myAdvances: 50, myExpenses: 100 };
