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

/** En çok başlık sayısı (3 sistem + 9 kişisel). */
export const QUICK_MAX_SECTIONS = 12;
export const QUICK_TITLE_MAX = 40;

const itemSchema = z.object({
  key: z.string().refine((k) => QUICK_ITEM_KEYS.includes(k), 'errors.quick_menu_unknown_item'),
  /** true: kişi bu maddeyi kapattı. */
  off: z.boolean().optional(),
});

const sectionSchema = z
  .object({
    /** Sistem başlığında 'main' | 'quotes' | 'personal'; kişisel başlıkta 'c-' ile başlayan kısa kimlik. */
    id: z.string().regex(/^(main|quotes|personal|c-[a-z0-9]{1,16})$/, 'errors.invalid'),
    /** Kişisel başlıkta zorunlu; sistem başlığında boşsa varsayılan ad. */
    title: z.string().trim().max(QUICK_TITLE_MAX, 'errors.too_long').nullish(),
    items: z.array(itemSchema).max(QUICK_ITEM_KEYS.length),
  })
  .refine((s) => !s.id.startsWith('c-') || !!s.title, { message: 'errors.required', path: ['title'] });

export const quickMenuSchema = z
  .object({ sections: z.array(sectionSchema).min(1).max(QUICK_MAX_SECTIONS, 'errors.quick_menu_too_many') })
  .superRefine((v, ctx) => {
    const ids = new Set<string>();
    const keys = new Set<string>();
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
/** PUT /me/quick-menu: null = varsayılana dön. */
export const quickMenuUpdateSchema = z.object({ menu: quickMenuSchema.nullable() });

export type ResolvedQuickSection = { id: string; builtin: boolean; title: string | null; items: { key: string; off: boolean }[] };

/**
 * Kayıtlı ayarı kişinin göreceği düzene çevirir. `allowed`: kişinin izinli maddeleri (varsayılan sırada).
 * - İzinsiz ya da artık olmayan madde düşer.
 * - Ayarda olmayan (sonradan eklenen) madde varsayılan başlığının sonunda açık görünür.
 * - Sistem başlığı ayardan çıkmışsa varsayılan yerinde (sona) yeniden eklenir.
 */
export function resolveQuickMenu(config: QuickMenuConfig | null | undefined, allowed: string[]): ResolvedQuickSection[] {
  const ok = new Set(allowed);
  const parsed = config ? quickMenuSchema.safeParse(config) : null;
  const sections: ResolvedQuickSection[] = (parsed?.success ? parsed.data.sections : []).map((s) => ({
    id: s.id,
    builtin: !s.id.startsWith('c-'),
    title: s.title?.trim() || null,
    items: s.items.filter((i) => ok.has(i.key)).map((i) => ({ key: i.key, off: !!i.off })),
  }));
  for (const b of QUICK_BUILTIN_SECTIONS) if (!sections.some((s) => s.id === b)) sections.push({ id: b, builtin: true, title: null, items: [] });
  const placed = new Set(sections.flatMap((s) => s.items.map((i) => i.key)));
  for (const item of QUICK_ITEMS) {
    if (!ok.has(item.key) || placed.has(item.key)) continue;
    sections.find((s) => s.id === item.section)!.items.push({ key: item.key, off: false });
  }
  return sections;
}
