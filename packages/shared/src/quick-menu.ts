import { z } from 'zod';
import { QUOTE_TYPES } from './quote.js';

/**
 * Hızlı oluştur menüsünü kişiye göre düzenleme (Cenk 23.12): maddeler açılıp kapanır, kişi kendi başlıklarını ekler,
 * maddeleri ve başlıkları sıralar. Ayar kullanıcıya bağlı saklanır (app_user.quick_menu); boşsa varsayılan düzen.
 * Yetki kuralı değişmez: kişinin izni olmayan madde ayarda da menüde de görünmez (asıl kontrol açılan sayfanın ucunda).
 */

/** Sistem başlıkları (çeviri: quickCreate.section*). */
export const QUICK_BUILTIN_SECTIONS = ['main', 'quotes', 'personal'] as const;
export type QuickBuiltinSection = (typeof QUICK_BUILTIN_SECTIONS)[number];

/** Bilinen tüm maddeler ve varsayılan başlıkları (sıra = varsayılan sıra). */
export const QUICK_ITEMS: { key: string; section: QuickBuiltinSection }[] = [
  { key: 'maintenance', section: 'main' },
  { key: 'fault', section: 'main' },
  { key: 'customer', section: 'main' },
  { key: 'contact', section: 'main' },
  { key: 'call', section: 'main' },
  { key: 'payment', section: 'main' },
  { key: 'stock', section: 'main' },
  ...QUOTE_TYPES.map((t) => ({ key: `quote-${t}`, section: 'quotes' as const })),
  { key: 'leave', section: 'personal' },
  { key: 'expense', section: 'personal' },
];
export const QUICK_ITEM_KEYS = QUICK_ITEMS.map((i) => i.key);

/**
 * Hızlı menüye eklenebilen sayfalar (Cenk 23.12, "programın tamamından menü ekleyeyim"): web menüsündeki (nav.ts)
 * şirket tarafı sayfa anahtarları ve o sayfaların "yeni kayıt" eylemleri. Kayıtta madde anahtarı `p:<anahtar>` olur.
 * Adres saklanmaz; web anahtardan bilinen adresi bulur (rastgele adres/yönlendirme yok). Liste nav.ts ile testte
 * karşılaştırılır (quick-menu.test.ts); menüye yeni sayfa eklenince buraya da eklenir.
 */
export const QUICK_PAGE_KEYS = [
  // Genel (24.12.2026: Aktif şantiyeler = workOrders)
  'dashboard', 'workOrders', 'me', 'tasks', 'partners', 'pendingOps', 'notifications', 'profile', 'notificationPrefs',
  // İdari işler (24.12.2026: Onaylar, Satış ve Raporlar buraya taşındı)
  'staffApprovals', 'fieldUnprocessed', 'accountDeletionRequests', 'quotes', 'contracts', 'uncoveredElevators', 'reports', 'reportsDashboard', 'myExports', 'onCall', 'partRequests',
  // Saha işleri
  'fieldScan', 'fieldFaults', 'field', 'fieldWorkOrders', 'fieldInspections', 'faults', 'dispatch', 'maintenance', 'calendar', 'inspections',
  // Müşteriler
  'customers', 'contacts', 'calls', 'customerMessages', 'elevators', 'portalUsers', 'announcements', 'labelPrint',
  // Finans
  'fieldPayments', 'accountBalances', 'payments', 'cashAccounts', 'cheques', 'monthEnd', 'pendingCharges', 'invoicing',
  // Stok
  'myStock', 'materials', 'purchaseOrders', 'depots', 'movements', 'stockCount',
  // Personel
  'users', 'staffCards', 'leaveList', 'timesheets', 'advancesExpenses', 'advances', 'expenses', 'assets', 'performance',
  // Ayarlar
  'settings', 'roles', 'import', 'opening', 'backups', 'dataCleanup', 'diagnostics', 'messages', 'quickMenu', 'messageTemplates', 'audit', 'deleted',
  // "Yeni kayıt" eylemleri (sabit oluştur maddelerinde olmayanlar)
  'newUser', 'newElevator', 'newContract', 'newInspection', 'newMaterial', 'newPurchaseOrder', 'newAnnouncement',
] as const;
export type QuickPageKey = (typeof QUICK_PAGE_KEYS)[number];
export const QUICK_PAGE_PREFIX = 'p:';
/** Kişinin ekleyebileceği en çok sayfa maddesi. */
export const QUICK_MAX_PAGES = 40;
const PAGE_KEY_SET = new Set<string>(QUICK_PAGE_KEYS);
/** `p:cheques` gibi sayfa maddesi mi (yalnız bilinen anahtar). */
export const isQuickPageItem = (key: string) => key.startsWith(QUICK_PAGE_PREFIX) && PAGE_KEY_SET.has(key.slice(QUICK_PAGE_PREFIX.length));
/** 26.12.2026 Cenk: Teklifler ile Teklif takip tek sayfa oldu; hesaplarda kayıtlı eski anahtar yeni sayfayı açar. */
const RENAMED_PAGES: Record<string, QuickPageKey> = { quoteTracking: 'quotes' };
const currentPage = (key: string) => RENAMED_PAGES[key] ?? key;
const currentItem = (key: string) => (key.startsWith(QUICK_PAGE_PREFIX) ? QUICK_PAGE_PREFIX + currentPage(key.slice(QUICK_PAGE_PREFIX.length)) : key);
export const quickPageItemKey = (page: QuickPageKey) => `${QUICK_PAGE_PREFIX}${page}`;
const isKnownItem = (key: string) => QUICK_ITEM_KEYS.includes(key) || isQuickPageItem(key);

/** En çok başlık sayısı (3 sistem + 9 kişisel). */
export const QUICK_MAX_SECTIONS = 12;
export const QUICK_TITLE_MAX = 40;

const itemSchema = z.object({
  /** Sabit oluştur maddesi ('fault', 'quote-REPAIR'...) ya da eklenen sayfa ('p:cheques'). */
  key: z.string().max(40).refine(isKnownItem, 'errors.quick_menu_unknown_item'),
  /** true: kişi bu maddeyi kapattı. */
  off: z.boolean().optional(),
});

const sectionSchema = z
  .object({
    /** Sistem başlığında 'main' | 'quotes' | 'personal'; kişisel başlıkta 'c-' ile başlayan kısa kimlik. */
    id: z.string().regex(/^(main|quotes|personal|c-[a-z0-9]{1,16})$/, 'errors.invalid'),
    /** Kişisel başlıkta zorunlu; sistem başlığında boşsa varsayılan ad. */
    title: z.string().trim().max(QUICK_TITLE_MAX, 'errors.too_long').nullish(),
    items: z.array(itemSchema).max(QUICK_ITEM_KEYS.length + QUICK_MAX_PAGES),
  })
  .refine((s) => !s.id.startsWith('c-') || !!s.title, { message: 'errors.required', path: ['title'] });

export const quickMenuSchema = z
  .object({ sections: z.array(sectionSchema).min(1).max(QUICK_MAX_SECTIONS, 'errors.quick_menu_too_many') })
  .superRefine((v, ctx) => {
    const ids = new Set<string>();
    const keys = new Set<string>();
    if (v.sections.flatMap((s) => s.items).filter((i) => isQuickPageItem(i.key)).length > QUICK_MAX_PAGES)
      ctx.addIssue({ code: 'custom', message: 'errors.quick_menu_too_many_pages', path: ['sections'] });
    for (const s of v.sections) {
      if (ids.has(s.id)) ctx.addIssue({ code: 'custom', message: 'errors.quick_menu_duplicate', path: ['sections'] });
      ids.add(s.id);
      for (const i of s.items) {
        if (keys.has(i.key)) ctx.addIssue({ code: 'custom', message: 'errors.quick_menu_duplicate', path: ['sections'] });
        keys.add(i.key);
      }
    }
  });
export type QuickMenuConfig = z.output<typeof quickMenuSchema>;
/** Hesapta kayıtlı düzeni okur: adı değişen sayfanın eski anahtarı yenisine çevrilir (ikisi de varsa ilki kalır). */
export function readQuickMenu(v: unknown): QuickMenuConfig | null {
  const r = looseSchema.safeParse(v);
  if (!r.success) return null;
  const seen = new Set<string>();
  const sections = r.data.sections.map((s) => ({ ...s, items: s.items.filter((i) => isKnownItem(i.key) && !seen.has(i.key) && !!seen.add(i.key)) }));
  return quickMenuSchema.safeParse({ sections }).data ?? null;
}
/** PUT /me/quick-menu: null = varsayılana dön. */
export const quickMenuUpdateSchema = z.object({ menu: quickMenuSchema.nullable() });

/**
 * Telefon menüsündeki "Sık kullandıklarım" (Cenk 26.12.2026): kişi hangi sayfaların hangi sırayla duracağını kendi
 * belirler. Hesaba kaydedilir (app_user.menu_favorites); null = role göre başlangıç listesi, [] = hepsini sildi.
 * Hızlı menüdeki gibi yalnız bilinen sayfa anahtarı saklanır, adres saklanmaz; eklemek yetki vermez.
 */
export const MENU_FAVORITES_MAX = 12;
export const menuFavoritesSchema = z
  .array(z.enum(QUICK_PAGE_KEYS))
  .max(MENU_FAVORITES_MAX, 'errors.menu_favorites_too_many')
  .refine((a) => new Set(a).size === a.length, 'errors.quick_menu_duplicate');
/** PUT /me/menu-favorites: null = başlangıç listesine dön. */
export const menuFavoritesUpdateSchema = z.object({ favorites: menuFavoritesSchema.nullable() });
/** Okurken hoşgörülü: artık olmayan sayfa anahtarı yalnız kendisi düşer. */
export const readMenuFavorites = (v: unknown): QuickPageKey[] | null =>
  Array.isArray(v) ? [...new Set(v.map((k) => (typeof k === 'string' ? currentPage(k) : k)).filter((k): k is QuickPageKey => typeof k === 'string' && PAGE_KEY_SET.has(k)))].slice(0, MENU_FAVORITES_MAX) : null;

/** Okurken hoşgörülü şekil: kayıtta tek bozuk madde tüm düzeni sıfırlamasın. */
const looseItem = z.object({ key: z.string().transform(currentItem), off: z.boolean().optional() });
const looseSection = z.object({
  id: z.string().regex(/^(main|quotes|personal|c-[a-z0-9]{1,16})$/),
  title: z.string().nullish(),
  items: z.array(z.unknown()).transform((a) => a.flatMap((x) => { const r = looseItem.safeParse(x); return r.success ? [r.data] : []; })),
});
const looseSchema = z.object({
  sections: z.array(z.unknown()).transform((a) => a.flatMap((x) => { const r = looseSection.safeParse(x); return r.success ? [r.data] : []; })),
});

export type ResolvedQuickSection = { id: string; builtin: boolean; title: string | null; items: { key: string; off: boolean }[] };

/**
 * Kayıtlı ayarı kişinin göreceği düzene çevirir. `allowed`: kişinin izinli maddeleri (varsayılan sırada; izinli sayfa
 * maddeleri `p:...` de bu listede olmalı).
 * - İzinsiz ya da artık olmayan madde düşer (sayfa maddesi yalnız ayarda varsa görünür; izni geri gelirse yine görünür).
 * - Tek bir madde bozuk/bilinmiyorsa (ör. menüden kalkan sayfa) yalnız o madde düşer, düzenin geri kalanı korunur.
 * - Ayarda olmayan (sonradan eklenen) madde varsayılan başlığının sonunda açık görünür.
 * - Sistem başlığı ayardan çıkmışsa varsayılan yerinde (sona) yeniden eklenir.
 */
export function resolveQuickMenu(config: QuickMenuConfig | null | undefined, allowed: string[]): ResolvedQuickSection[] {
  const ok = new Set(allowed);
  const parsed = config ? looseSchema.safeParse(config) : null;
  const seenIds = new Set<string>();
  const seenKeys = new Set<string>();
  const sections: ResolvedQuickSection[] = [];
  for (const s of parsed?.success ? parsed.data.sections : []) {
    if (seenIds.has(s.id) || sections.length >= QUICK_MAX_SECTIONS) continue;
    seenIds.add(s.id);
    const custom = s.id.startsWith('c-');
    const title = s.title?.trim().slice(0, QUICK_TITLE_MAX) || null;
    if (custom && !title) continue;
    const items: ResolvedQuickSection['items'] = [];
    for (const i of s.items) {
      if (!isKnownItem(i.key) || !ok.has(i.key) || seenKeys.has(i.key)) continue;
      seenKeys.add(i.key);
      items.push({ key: i.key, off: !!i.off });
    }
    sections.push({ id: s.id, builtin: !custom, title, items });
  }
  for (const b of QUICK_BUILTIN_SECTIONS) if (!sections.some((s) => s.id === b)) sections.push({ id: b, builtin: true, title: null, items: [] });
  const placed = new Set(sections.flatMap((s) => s.items.map((i) => i.key)));
  for (const item of QUICK_ITEMS) {
    if (!ok.has(item.key) || placed.has(item.key)) continue;
    sections.find((s) => s.id === item.section)!.items.push({ key: item.key, off: false });
  }
  return sections;
}

/**
 * Denetim 24.12.2026 (urun-33): kayıtlı görünüm — bir liste sayfasının süzgeçli hali adıyla kaydedilir, tek dokunuşla açılır.
 * Kişiye özeldir. Adres serbest saklanmaz: sayfa yalnız aşağıdaki liste sayfalarından biri olabilir, süzgeç yalnız sorgu
 * metnidir (rastgele adres/yönlendirme yok). Görünüm yetki vermez; açılan sayfa kendi iznini denetler.
 */
export const SAVED_VIEW_PATHS = ['/faults', '/maintenance', '/elevators', '/customers', '/quotes', '/contracts', '/work-orders', '/inspections', '/stock/materials', '/account/balances', '/tasks'] as const;
export type SavedViewPath = (typeof SAVED_VIEW_PATHS)[number];
export const SAVED_VIEW_MAX_PER_PATH = 12;
export const SAVED_VIEW_NAME_MAX = 40;
export const savedViewSchema = z.object({
  name: z.string().trim().min(1, 'errors.required').max(SAVED_VIEW_NAME_MAX, 'errors.too_long'),
  path: z.enum(SAVED_VIEW_PATHS),
  /** "tab=open&region=Nil%C3%BCfer" (baştaki ? olmadan); boş olamaz, denetim karakteri ve yeni adres başlatan işaret içeremez. */
  query: z
    .string()
    .min(1, 'errors.required')
    .max(1000, 'errors.too_long')
    // eslint-disable-next-line no-control-regex
    .refine((v) => !/[\u0000-\u001f\u007f\\#?/]/.test(v.replace(/%2F/gi, '')), 'errors.invalid'),
});
export const savedViewListSchema = z.object({ path: z.enum(SAVED_VIEW_PATHS) });
