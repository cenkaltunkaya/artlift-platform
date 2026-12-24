import { z } from 'zod';
import { fieldLocationSchema } from './location.js';
import { DRIVE_TYPES, type DriveType } from './registry.js';
import { fieldPartSchema } from './stock.js';
import { decimalText, EN81_COLORS } from './quote.js';
import { fx, fxCmp, FX_ZERO } from './decimal.js';

/**
 * Revizyon ve montaj iş emirleri (Aşama 8). Kararlar: docs/01-gereksinimler.md "Aşama 8 kararları",
 * mimari §6 "Aşama 8'de eklenenler".
 */
export const WORK_ORDER_TYPES = ['REVISION', 'INSTALLATION'] as const;
export type WorkOrderType = (typeof WORK_ORDER_TYPES)[number];

export const WORK_ORDER_STATUSES = ['TO_PLAN', 'PLANNED', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED', 'DELIVERED', 'CANCELLED'] as const;
export type WorkOrderStatus = (typeof WORK_ORDER_STATUSES)[number];
/** Açık (bitmemiş) durumlar: liste ve "planlanan bitiş geçti" denetimi. */
export const OPEN_WORK_ORDER_STATUSES = ['TO_PLAN', 'PLANNED', 'IN_PROGRESS', 'ON_HOLD'] as const;

/**
 * Aktif şantiye önceliği (24.12.2026, Cenk): Acil (kırmızı) / Önemli (turuncu) / Normal (varsayılan). Yalnız sıralama
 * ve rozet; bildirim kurallarını değiştirmez. Sıra bu dizidekiyle aynıdır (veritabanı enum sırası).
 */
export const WORK_ORDER_PRIORITIES = ['URGENT', 'IMPORTANT', 'NORMAL'] as const;
export type WorkOrderPriority = (typeof WORK_ORDER_PRIORITIES)[number];

/** "Bitişi yaklaşanlar": planlanan bitişine bu kadar günden az kalan (ve geçmiş) açık işler. */
export const WORK_ORDER_ENDING_DAYS = 10;
/** Aktif şantiyeler ekranının bölümleri (liste süzgeci `section`). */
export const WORK_ORDER_SECTIONS = ['ending', 'started', 'to_plan', 'upcoming'] as const;
export type WorkOrderSection = (typeof WORK_ORDER_SECTIONS)[number];

/** Beklemede sebebi: müşteri bekleniyor / malzeme bekleniyor / diğer. */
export const HOLD_REASONS = ['CUSTOMER', 'MATERIAL', 'OTHER'] as const;
export type HoldReason = (typeof HOLD_REASONS)[number];

export const STEP_STATUSES = ['TODO', 'DONE', 'NOT_NEEDED'] as const;
export type StepStatus = (typeof STEP_STATUSES)[number];
/** Adımın kaynağı: firma şablonu, teklifte işaretlenen EN 81-20 maddesi, sonradan eklenen. */
export const STEP_SOURCES = ['TEMPLATE', 'EN81', 'EXTRA'] as const;

export const CUSTOMER_TASK_STATUSES = ['PENDING', 'DONE'] as const;
export type CustomerTaskStatus = (typeof CUSTOMER_TASK_STATUSES)[number];

/** Son muayene maddesi sonucu: uygun / uygun değil / yok. */
export const INSPECTION_RESULTS = ['OK', 'NOT_OK', 'NA'] as const;
export type InspectionResult = (typeof INSPECTION_RESULTS)[number];
/** Onaylanmış kuruluş muayenesi sonucu: verilen etiket rengi. */
export const NOTIFIED_BODY_RESULTS = ['GREEN', 'BLUE', 'YELLOW', 'RED'] as const;

/** İş emri kayıtları (saha ve ofis): varış, not, ek iş, adım, malzeme, düzeltme (teslimden sonra yalnızca bu). */
export const WORK_ORDER_ENTRY_KINDS = ['ARRIVAL', 'NOTE', 'EXTRA_WORK', 'STEP', 'USAGE', 'DISPATCH', 'RETURN', 'CUSTOMER_TASK', 'INSPECTION', 'ADDENDUM'] as const;
export type WorkOrderEntryKind = (typeof WORK_ORDER_ENTRY_KINDS)[number];

export const WORK_ORDER_PREFIX: Record<WorkOrderType, string> = { REVISION: 'RVZ', INSTALLATION: 'MNT' };
/** Ayrı belge sıraları (document_sequence.doc_type). */
export const WORK_ORDER_SEQUENCE: Record<WorkOrderType, string> = { REVISION: 'WORK_ORDER_REVISION', INSTALLATION: 'WORK_ORDER_INSTALLATION' };

export const STEP_PHOTO_MAX = 5;

// ---------------------------------------------------------------- Ayarlar (şablonlar)

const id = z.string().trim().min(1).max(40);
const title = z.string().trim().min(1, 'errors.required').max(200, 'errors.too_long');
const uniqueIds = <T extends { id: string }>(items: T[], ctx: z.RefinementCtx, path: (string | number)[] = []) => {
  const seen = new Set<string>();
  items.forEach((it, i) => {
    if (seen.has(it.id)) ctx.addIssue({ code: 'custom', message: 'errors.duplicate_item', path: [...path, i, 'id'] });
    seen.add(it.id);
  });
};

export const stepTemplateSchema = z.object({ id, title, required: z.boolean().default(true) });
export type StepTemplate = z.output<typeof stepTemplateSchema>;
const stepList = z.array(stepTemplateSchema).max(60).superRefine((l, ctx) => uniqueIds(l, ctx));

export const en81ItemSchema = z.object({
  id,
  /** Grup adı (ör. "Kuyu dibi"); firmanın kendi ifadesi */
  group: z.string().trim().min(1, 'errors.required').max(80, 'errors.too_long'),
  title,
  description: z.string().trim().max(1000, 'errors.too_long').default(''),
  color: z.enum(EN81_COLORS),
});
export type En81Item = z.output<typeof en81ItemSchema>;

export const customerTaskTemplateSchema = z.object({ id, title });

/** Son muayene maddesi; ölçüm gereken maddede birim (ör. "MΩ", "mm") yazılır, değer alanı açılır. */
export const inspectionItemSchema = z.object({ id, title, unit: z.string().trim().max(20, 'errors.too_long').nullish().transform((v) => v || null) });
export type InspectionItem = z.output<typeof inspectionItemSchema>;
const inspectionList = z.array(inspectionItemSchema).max(80);

const t = (prefix: string, titles: string[], required = true): StepTemplate[] => titles.map((x, i) => ({ id: `${prefix}-${i + 1}`, title: x, required }));

/** Revizyon adım şablonu (başlangıç; firma ayarından düzenlenir). */
export const DEFAULT_REVISION_STEPS: StepTemplate[] = [
  ...t('rvz', [
    'Keşif notları ve teklif kapsamı ekiple gözden geçirildi',
    'Asansör kullanıma kapatıldı, uyarı levhaları asıldı',
    'Enerji kesildi ve kilitlendi (etiketleme yapıldı)',
    'Sökülecek parçalar söküldü, hurda ayrıldı',
    'Yeni parçalar monte edildi',
    'Elektrik bağlantıları ve kumanda tesisatı yenilendi',
    'Kabin, kat kapıları ve kapı kilitleri ayarlandı',
    'Güvenlik donanımları (paraşüt fren, regülatör, tamponlar) denendi',
    'Seyir, seviyeleme ve kapı testleri yapıldı',
  ]),
  { id: 'rvz-10', title: 'Kuyu, makine dairesi ve kabin temizliği yapıldı', required: false },
  { id: 'rvz-11', title: 'Müşteriye kullanım bilgisi verildi, asansör hizmete açıldı', required: true },
];

/** Montaj adım şablonu. */
export const DEFAULT_INSTALLATION_STEPS: StepTemplate[] = [
  ...t('mnt', [
    'Kuyu ölçüleri ve inşaat hazırlığı kontrol edildi',
    'Malzeme sahaya teslim alındı, eksikler not edildi',
    'İskele / çalışma platformu kuruldu',
    'Ray konsolları ve raylar monte edildi, şakül ayarı yapıldı',
    'Makine / hidrolik ünite yerleştirildi',
    'Karşı ağırlık veya piston montajı yapıldı',
    'Kabin şasesi ve kabin monte edildi',
    'Halatlar / hidrolik hortumlar bağlandı',
    'Kat kapıları ve kabin kapısı monte edildi',
    'Kumanda panosu ve kuyu tesisatı çekildi',
    'İlk çalıştırma ve ayarlar yapıldı',
    'Son muayene formu dolduruldu',
  ]),
  { id: 'mnt-13', title: 'Onaylanmış kuruluş muayenesi yapıldı', required: false },
  { id: 'mnt-14', title: 'Saha temizliği yapıldı, müşteriye kullanım bilgisi verildi', required: true },
];

/** EN 81-20 / EN 81-80 başlıklarından firmanın kendi ifadesiyle hazırlanmış başlangıç listesi (yasal metnin kopyası değildir). */
export const DEFAULT_EN81_ITEMS: En81Item[] = (
  [
    ['Kuyu', [
      ['Kuyu aydınlatması yetersiz veya kumandası kabin üstünden/kuyu dibinden yapılamıyor', 'YELLOW'],
      ['Kuyu duvarlarında açıklık veya delik var; kuyu kapalı değil', 'RED'],
      ['Kuyuda asansöre ait olmayan tesisat (su, doğalgaz, elektrik) geçiyor', 'YELLOW'],
      ['Kabin üstünde yeterli kaçış boşluğu yok', 'RED'],
      ['Karşı ağırlık yolunda ayırıcı perde/koruma yok', 'YELLOW'],
    ]],
    ['Kuyu dibi', [
      ['Kuyu dibinde su veya nem var, yalıtım yetersiz', 'YELLOW'],
      ['Kuyu dibine güvenli iniş için merdiven yok', 'BLUE'],
      ['Kuyu dibi durdurma (stop) anahtarı yok veya erişilemez yerde', 'RED'],
      ['Kuyu dibinde kabin altı sığınma boşluğu yetersiz', 'RED'],
    ]],
    ['Makine dairesi ve tahrik', [
      ['Makine dairesine erişim güvensiz, kapısı kilitlenmiyor', 'YELLOW'],
      ['Makine dairesi havalandırması/aydınlatması yetersiz', 'BLUE'],
      ['Dönen parçalarda (kasnak, volan) koruyucu kapak yok', 'YELLOW'],
      ['Fren tertibatı aşınmış veya elle açma imkânı yok', 'RED'],
      ['Tahrik kasnağı kanalları aşınmış', 'YELLOW'],
      ['Hidrolik ünitede yağ kaçağı var, boru kopma valfi yok', 'RED'],
    ]],
    ['Kabin', [
      ['Kabin içinde kapasite ve kişi sayısı etiketi yok', 'BLUE'],
      ['Kabin aydınlatması yetersiz, acil aydınlatma çalışmıyor', 'YELLOW'],
      ['Kabin eşiği ile kat arasında seviye farkı fazla', 'YELLOW'],
      ['Kabin altında eşik koruma sacı (etek) yok veya kısa', 'YELLOW'],
    ]],
    ['Kabin üstü', [
      ['Kabin üstünde korkuluk yok veya yetersiz', 'RED'],
      ['Kabin üstü revizyon kumandası ve durdurma anahtarı eksik', 'RED'],
      ['Kabin üstünde priz ve aydınlatma yok', 'BLUE'],
    ]],
    ['Kat kapıları', [
      ['Kat kapısı kilidi kapı kapanmadan hareket izni veriyor', 'RED'],
      ['Kat kapısı acil açma anahtarı yok veya çalışmıyor', 'YELLOW'],
      ['Kat kapısı panellerinde boşluklar fazla, yangın dayanımı belgesi yok', 'YELLOW'],
      ['Yarım otomatik/eski tip kat kapıları değiştirilmeli', 'YELLOW'],
    ]],
    ['Kabin kapısı', [
      ['Kabin kapısı yok (kapısız kabin)', 'RED'],
      ['Kabin kapısı kontağı devre dışı veya köprülenmiş', 'RED'],
      ['Kapı kapanırken engel algılama (fotosel/ışık perdesi) yok', 'YELLOW'],
    ]],
    ['Güvenlik donanımları', [
      ['Paraşüt fren tertibatı çalışmıyor veya denenemiyor', 'RED'],
      ['Hız regülatörü mühürsüz, ayar belgesi yok', 'YELLOW'],
      ['Regülatör halatı aşınmış veya gergi ağırlığı kontağı yok', 'YELLOW'],
      ['Kuyu dibi tamponları eksik, hasarlı veya uygun tipte değil', 'RED'],
      ['Kabin yukarı yönde aşırı hız koruması yok', 'YELLOW'],
      ['Kontrolsüz kabin hareketine karşı koruma yok', 'YELLOW'],
    ]],
    ['Elektrik ve kumanda', [
      ['Ana şalter kilitlenemiyor, kaçak akım koruması yok', 'RED'],
      ['Topraklama ölçümü yapılmamış veya uygun değil', 'RED'],
      ['Kumanda panosu eski, açık uçlu bağlantılar var', 'YELLOW'],
      ['Faz sırası ve faz kesilme koruması yok', 'YELLOW'],
    ]],
    ['Acil durum ve iletişim', [
      ['Kabinde alarm butonu veya iki yönlü iletişim (diafon) yok', 'RED'],
      ['Elektrik kesintisinde kabini kata getiren kurtarma sistemi yok', 'YELLOW'],
      ['Kurtarma talimatı makine dairesinde asılı değil', 'BLUE'],
    ]],
    ['Erişilebilirlik', [
      ['Kabinde kat bilgisi için sesli anons yok', 'BLUE'],
      ['Buton yükseklikleri ve kabartma yazı uygun değil', 'BLUE'],
      ['Kabinde tutamak (küpeşte) yok', 'BLUE'],
    ]],
  ] as const
).flatMap(([group, items], gi) => items.map(([title, color], i) => ({ id: `en81-${gi + 1}-${i + 1}`, group, title, description: '', color })));

/** Müşteriye ait işler (teklifte seçilir; iş emrinde "Yapıldı / Bekleniyor"). */
export const DEFAULT_CUSTOMER_TASKS = [
  'Asansör için ayrı enerji hattı ve sigorta panosu çekilmesi',
  'Kuyu dibi su yalıtımı yapılması',
  'Kuyu aydınlatması için elektrik hattı çekilmesi',
  'Makine dairesi havalandırması ve aydınlatması',
  'Makine dairesi kapısına kilit takılması',
  'Kuyu ve kat kapısı boşluklarındaki inşaat ve kırım işleri',
  'Kat kapısı çevresinin sıva, boya ve mermer işleri',
  'Telefon/internet hattının (acil iletişim için) çekilmesi',
].map((title, i) => ({ id: `mt-${i + 1}`, title }));

const insp = (prefix: string, rows: [string, string?][]): InspectionItem[] => rows.map(([title, unit], i) => ({ id: `${prefix}-${i + 1}`, title, unit: unit ?? null }));

/** Son muayene formu: ortak maddeler + tahrik tipine özel maddeler. */
export const DEFAULT_INSPECTION_TEMPLATES: { common: InspectionItem[] } & Record<DriveType, InspectionItem[]> = {
  common: insp('ins-c', [
    ['Kuyu ölçüleri ve boşluklar projeye uygun'],
    ['Raylar şakülünde, ray ekleri ve konsollar sağlam'],
    ['Kat kapısı kilitleri ve kontakları çalışıyor'],
    ['Kabin kapısı kontağı ve engel algılama çalışıyor'],
    ['Paraşüt fren ve hız regülatörü denemesi yapıldı'],
    ['Tamponlar monte edildi ve uygun'],
    ['Alarm butonu ve iki yönlü iletişim çalışıyor'],
    ['Acil aydınlatma çalışıyor'],
    ['Topraklama sürekliliği ölçüldü', 'Ω'],
    ['İzolasyon direnci ölçüldü', 'MΩ'],
    ['Kat seviyeleme farkı ölçüldü', 'mm'],
    ['Kabin içi ve kat etiketleri, kullanım talimatı asıldı'],
  ]),
  HYDRAULIC: insp('ins-h', [
    ['Hidrolik ünite yağ seviyesi ve kaçak kontrolü'],
    ['Boru kopma (patlama) valfi denendi'],
    ['Piston bağlantıları ve sabitlemesi sağlam'],
    ['El pompası ile acil indirme denendi'],
    ['Çalışma basıncı ölçüldü', 'bar'],
    ['Yukarı yön sınır kesici çalışıyor'],
  ]),
  TRACTION_MR: insp('ins-mr', [
    ['Makine dairesi kapısı kilitli, havalandırma ve aydınlatma uygun'],
    ['Motor freni ve elle açma tertibatı denendi'],
    ['Tahrik kasnağı ve halat kanalları uygun'],
    ['Halat gerginlikleri eşitlendi'],
    ['Dönen parçalarda koruyucu kapaklar takılı'],
    ['Kurtarma talimatı makine dairesine asıldı'],
  ]),
  TRACTION_MRL: insp('ins-mrl', [
    ['Makine şasesi ve bağlantıları sağlam'],
    ['Mekanik fren ve uzaktan fren açma denendi'],
    ['Acil kurtarma panosu çalışıyor, kabin katta ışığı yanıyor'],
    ['Kuyu içinde bakım platformu / sınırlayıcılar çalışıyor'],
    ['Halat gerginlikleri eşitlendi'],
  ]),
};

const inspectionTemplates = z.object({
  common: inspectionList,
  HYDRAULIC: inspectionList,
  TRACTION_MR: inspectionList,
  TRACTION_MRL: inspectionList,
});

export const workOrderSettingsSchema = z
  .object({
    stepTemplates: z.object({ REVISION: stepList, INSTALLATION: stepList }).default({ REVISION: DEFAULT_REVISION_STEPS, INSTALLATION: DEFAULT_INSTALLATION_STEPS }),
    en81Items: z.array(en81ItemSchema).max(300).default(DEFAULT_EN81_ITEMS),
    customerTaskTemplates: z.array(customerTaskTemplateSchema).max(60).default(DEFAULT_CUSTOMER_TASKS),
    inspectionTemplates: inspectionTemplates.default(DEFAULT_INSPECTION_TEMPLATES),
    /** Teslimden itibaren garanti süresi (ay) */
    warrantyMonths: z.coerce.number().int().min(0).max(120).default(24),
  })
  .superRefine((s, ctx) => {
    uniqueIds(s.en81Items, ctx, ['en81Items']);
    uniqueIds(s.customerTaskTemplates, ctx, ['customerTaskTemplates']);
    const all = [...s.inspectionTemplates.common, ...s.inspectionTemplates.HYDRAULIC, ...s.inspectionTemplates.TRACTION_MR, ...s.inspectionTemplates.TRACTION_MRL];
    const seen = new Set<string>();
    for (const it of all) {
      if (seen.has(it.id)) ctx.addIssue({ code: 'custom', message: 'errors.duplicate_item', path: ['inspectionTemplates'] });
      seen.add(it.id);
    }
  });
export type WorkOrderSettings = z.output<typeof workOrderSettingsSchema>;
export const DEFAULT_WORK_ORDER_SETTINGS: WorkOrderSettings = workOrderSettingsSchema.parse({});

/** Bir tahrik tipinin son muayene maddeleri: ortak + tipe özel (bölümüyle). */
export function inspectionItemsFor(templates: WorkOrderSettings['inspectionTemplates'], driveType: DriveType) {
  return [...templates.common.map((i) => ({ ...i, section: 'common' as const })), ...templates[driveType].map((i) => ({ ...i, section: driveType }))];
}

// ---------------------------------------------------------------- Şemalar

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.invalid_date').refine((v) => !Number.isNaN(Date.parse(v)), 'errors.invalid_date');
const reason = z.string('errors.reason_required').trim().min(3, 'errors.reason_required').max(500, 'errors.too_long');
/** Aşama 14: konum nesnesi `capturedAt` ve `source` (LIVE/PREVIOUS) alanlarıyla genişledi (bkz. location.ts). */
const coordinate = fieldLocationSchema;
/** Saha kaydının istemcide üretilen tekil kimliği: çekimsizken bekleyen kayıt tekrar gönderilirse ikinci kez yazılmaz. */
const clientId = z.uuid();
const occurredAt = z.iso.datetime({ offset: true }).optional();

/** Montajda yeni asansörün kaba bilgileri (sonra asansör kartından tamamlanır). */
const installationElevator = {
  elevatorName: z.string().trim().min(1).max(200, 'errors.too_long').optional(),
  driveType: z.enum(DRIVE_TYPES).nullish(),
};

/** Onaylı revizyon/montaj teklifinden iş emri. Teklifte bina yoksa montajda bina seçilir. */
export const createFromQuoteSchema = z.object({
  buildingId: z.uuid().optional(),
  ...installationElevator,
});

/** Teklifsiz iş emri (workorder.manage + gerekçe; ör. garanti kapsamı). */
export const createWorkOrderSchema = z
  .object({
    type: z.enum(WORK_ORDER_TYPES),
    customerId: z.uuid(),
    buildingId: z.uuid(),
    /** Revizyonda asansörler (en az bir); montajda boş bırakılırsa yeni asansör açılır. */
    elevatorIds: z.array(z.uuid()).max(50).default([]),
    title: z.string().trim().max(200, 'errors.too_long').default(''),
    reason,
    ...installationElevator,
  })
  .superRefine((w, ctx) => {
    if (w.type === 'REVISION' && !w.elevatorIds.length) ctx.addIssue({ code: 'custom', message: 'errors.required', path: ['elevatorIds'] });
  });

export const planWorkOrderSchema = z
  .object({
    responsibleId: z.uuid(),
    helperIds: z.array(z.uuid()).max(20).default([]),
    plannedStart: isoDate,
    plannedEnd: isoDate.nullish(),
    /** Boş bırakılırsa mevcut öncelik korunur (eski istemciler). */
    priority: z.enum(WORK_ORDER_PRIORITIES).optional(),
    version: z.number().int(),
  })
  .superRefine((p, ctx) => {
    if (p.plannedEnd && p.plannedEnd < p.plannedStart) ctx.addIssue({ code: 'custom', message: 'errors.end_before_start', path: ['plannedEnd'] });
  });

export const workOrderListSchema = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(WORK_ORDER_STATUSES).optional(),
  /** open: bitmemiş işler (varsayılan liste; tamamlanıp teslim bekleyenler dahil); active: açık durumlar; done: tamamlanan + teslim edilen */
  view: z.enum(['open', 'all', 'active', 'done']).default('open'),
  /**
   * Aktif şantiyeler bölümleri (24.12.2026): ending = bitişine 10 günden az kalan/geçmiş açık işler (bitişe göre);
   * started = başlangıcı gelmiş işler; to_plan = planlanacaklar; upcoming = başlangıcı ileride olanlar. Bölüm verilince
   * sıralama önce önceliğe göredir (ending hariç).
   */
  section: z.enum(WORK_ORDER_SECTIONS).optional(),
  priority: z.enum(WORK_ORDER_PRIORITIES).optional(),
  type: z.enum(WORK_ORDER_TYPES).optional(),
  responsibleId: z.uuid().optional(),
  holdReason: z.enum(HOLD_REASONS).optional(),
  /** Planlanan bitişi geçenler */
  overdue: z.enum(['true']).optional(),
  customerId: z.uuid().optional(),
  buildingId: z.uuid().optional(),
  elevatorId: z.uuid().optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/** Adım işaretleme (çok parçalı: "data" JSON + en fazla 5 "photos"). Gerek yok için kısa gerekçe. */
export const markStepSchema = z
  .object({
    clientId,
    status: z.enum(STEP_STATUSES),
    reason: z.string().trim().max(300, 'errors.too_long').default(''),
    note: z.string().trim().max(1000, 'errors.too_long').default(''),
    occurredAt,
  })
  .superRefine((s, ctx) => {
    if (s.status === 'NOT_NEEDED' && s.reason.length < 3) ctx.addIssue({ code: 'custom', message: 'errors.reason_required', path: ['reason'] });
  });

/** Ofisin sonradan adım eklemesi (teslimden önce). */
export const addStepSchema = z.object({ title, required: z.boolean().default(true), clientId: clientId.optional() });

/**
 * Sahaya varış: QR (veya kodla, bakım ayarlarındaki kurallarla) + konum. Montajda QR etiketi henüz
 * takılmadıysa LOCATION ile yalnızca konum yeterlidir.
 */
export const arrivalSchema = z.object({
  clientId,
  method: z.enum(['QR', 'MANUAL', 'LOCATION']),
  code: z.string().trim().max(40).default(''),
  qrSkipReason: z.string().trim().max(300, 'errors.too_long').default(''),
  location: coordinate.nullable(),
  occurredAt,
});

export const noteSchema = z.object({ clientId: clientId.optional(), text: z.string().trim().min(1, 'errors.required').max(2000, 'errors.too_long') });
/** Teslimden sonra düzeltme yalnızca gerekçeli ek kayıtla. */
export const addendumSchema = z.object({ text: reason });
/** "Ek iş gerekiyor" (çok parçalı: "data" + en fazla 5 "photos"). */
export const extraWorkSchema = z.object({ clientId, text: z.string().trim().min(3, 'errors.reason_required').max(2000, 'errors.too_long'), occurredAt });

export const holdSchema = z
  .object({ reason: z.enum(HOLD_REASONS), note: z.string().trim().max(500, 'errors.too_long').default('') })
  .superRefine((h, ctx) => {
    if (h.reason === 'OTHER' && h.note.length < 3) ctx.addIssue({ code: 'custom', message: 'errors.reason_required', path: ['note'] });
  });
export const cancelWorkOrderSchema = z.object({ reason });

/** En çok kaç gün ileri ertelenir (arıza ertelemesiyle aynı). */
export const WORK_ORDER_POSTPONE_MAX_DAYS = 90;
/**
 * Şantiyeyi ertele (24.12.2026): seçilen gün yeni başlangıç olur, bitiş aynı gün sayısı kadar kayar. Yalnız planlanmış ve
 * başlamamış iş; gün yarından itibaren en çok 90 gün (sunucu denetler).
 */
export const postponeWorkOrderSchema = z.object({
  start: isoDate,
  reason: z.string().trim().max(500, 'errors.too_long').default(''),
  version: z.number().int(),
});

/**
 * 19.12.2026: ofisten kapatma. `markRemainingDone`: kalan (TODO) zorunlu adımlar kapatanın adıyla "yapıldı" sayılır
 * (yalnız workorder.manage). Boş gövde eski davranıştır.
 */
export const completeWorkOrderSchema = z.object({ markRemainingDone: z.boolean().optional() }).default({});

export const customerTaskMarkSchema = z.object({ clientId: clientId.optional(), status: z.enum(CUSTOMER_TASK_STATUSES) });
export const addCustomerTaskSchema = z.object({ title, clientId: clientId.optional() });

/** Sahada araçtan sarf malzeme kullanımı (stok yüzünden asla reddedilmez). */
export const workOrderUsageSchema = z.object({ clientId, parts: z.array(fieldPartSchema).min(1, 'errors.required').max(30), occurredAt });

const qty = decimalText(3, 0, 1_000_000).refine((v) => fxCmp(fx(v), FX_ZERO) > 0, 'errors.invalid_number');
const materialLines = z
  .array(z.object({ materialId: z.uuid(), quantity: qty }))
  .min(1, 'errors.required')
  .max(200)
  .superRefine((lines, ctx) => {
    const seen = new Set<string>();
    lines.forEach((l, i) => {
      if (seen.has(l.materialId)) ctx.addIssue({ code: 'custom', message: 'errors.duplicate_item', path: [i, 'materialId'] });
      seen.add(l.materialId);
    });
  });
/** Merkez depodan iş emrine sevk / iş emrinden merkez depoya iade (kısmi olabilir). Depo boşsa varsayılan merkez depo. */
export const dispatchSchema = z.object({ clientId: clientId.optional(), depotId: z.uuid().optional(), lines: materialLines, note: z.string().trim().max(300, 'errors.too_long').default('') });

/** `clientId` isteğe bağlı: form zaten açıksa aynı iş emri döner (doğal olarak tekrar güvenli). */
export const startInspectionSchema = z.object({ elevatorId: z.uuid().optional(), driveType: z.enum(DRIVE_TYPES).optional(), clientId: clientId.optional() });
export const inspectionAnswersSchema = z.object({
  clientId: clientId.optional(),
  answers: z.record(z.string().max(40), z.object({ result: z.enum(INSPECTION_RESULTS), value: z.string().trim().max(40, 'errors.too_long').default('') })),
});
export const inspectionOverrideSchema = z.object({ reason });
/** Onaylanmış kuruluş muayenesi (çok parçalı: "data" + isteğe bağlı "document" fotoğrafı). */
export const notifiedBodySchema = z.object({
  date: isoDate,
  bodyName: z.string().trim().min(2, 'errors.required').max(200, 'errors.too_long'),
  result: z.enum(NOTIFIED_BODY_RESULTS),
  note: z.string().trim().max(1000, 'errors.too_long').default(''),
});

/** Teslim (çok parçalı: "data" + isteğe bağlı "signature"). İmza zorunlu değil; yoksa gerekçe. Yönetici bilgilendirildi zorunlu. */
export const deliverSchema = z
  .object({
    receiverName: z.string().trim().min(2, 'errors.required').max(120, 'errors.too_long'),
    signatureMissingReason: z.string().trim().max(300, 'errors.too_long').default(''),
    managerInformed: z.boolean().default(false),
    warrantyMonths: z.coerce.number().int().min(0).max(120).optional(),
    note: z.string().trim().max(2000, 'errors.too_long').default(''),
    deliveredAt: occurredAt,
    /** Çevrimdışı kuyruk kimliği: aynı kimlikle ikinci teslim isteği 409 yerine teslim edilmiş iş emrini döner (SMS/borç tekrarlanmaz). */
    clientId: clientId.optional(),
  });

export const extraQuoteSchema = z.object({ entryId: z.uuid().optional(), title: z.string().trim().max(200, 'errors.too_long').optional() });
