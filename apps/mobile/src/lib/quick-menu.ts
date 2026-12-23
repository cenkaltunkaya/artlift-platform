import { QUICK_ITEM_KEYS, QUICK_MAX_SECTIONS, QUICK_TITLE_MAX, QUOTE_TYPES, resolveQuickMenu, type QuickMenuConfig } from '@artlift/shared';

/**
 * Uygulamadaki "+" Hızlı oluştur menüsü (23.12.2026): web'de Ayarlar > Hızlı menü ile hesaba kaydedilen düzen
 * (`GET /me` → `user.quickMenu`) aynen kullanılır: aynı başlıklar, aynı sıra, kapatılan maddeler gizli. Düzeni çözen kural
 * ortak pakettedir (`resolveQuickMenu`); burada yalnız her maddenin uygulamada nereye açılacağı var.
 * - Uygulamada ekranı olan madde (saha tarafında arıza aç, tahsilat, bakım başlat) uygulama içinde açılır; diğerleri web'de.
 * - Ayardaki bilinmeyen madde (sonradan eklenen bir madde türü, ör. "sayfa") güvenle atlanır; düzenin geri kalanı bozulmaz.
 * Yetki: menüde görünmesi yalnız kolaylıktır; açılan ekranın ucu sunucuda ayrıca denetlenir.
 */

export type QuickTarget = { kind: 'app'; path: string } | { kind: 'web'; path: string };
export type MobileQuickItem = { key: string; target: QuickTarget; tone?: 'danger' };
export type MobileQuickSection = { id: string; builtin: boolean; title: string | null; items: MobileQuickItem[] };
export type QuickSide = 'field' | 'office';

const SECTION_ID = /^(main|quotes|personal|c-[a-z0-9]{1,16})$/;
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

/**
 * Sunucudan gelen ayarı bu sürümün bildiği biçime indirger: bilinmeyen madde (bilinmeyen anahtar ya da `type` alanı
 * "item" olmayan madde), bozuk başlık ve tekrarlar düşer. Hiç geçerli başlık kalmazsa null (varsayılan düzen).
 */
export function sanitizeQuickMenu(raw: unknown): QuickMenuConfig | null {
  if (!isObj(raw) || !Array.isArray(raw.sections)) return null;
  const ids = new Set<string>();
  const keys = new Set<string>();
  const sections: QuickMenuConfig['sections'] = [];
  for (const s of raw.sections) {
    if (!isObj(s) || typeof s.id !== 'string' || !SECTION_ID.test(s.id) || ids.has(s.id)) continue;
    const title = typeof s.title === 'string' ? s.title.trim().slice(0, QUICK_TITLE_MAX) : null;
    // Adı olmayan kişisel başlık geçersizdir; maddeleri varsayılan başlıklarına döner.
    if (s.id.startsWith('c-') && !title) continue;
    const items: { key: string; off?: boolean }[] = [];
    for (const i of Array.isArray(s.items) ? s.items : []) {
      if (!isObj(i) || typeof i.key !== 'string') continue;
      if (i.type !== undefined && i.type !== 'item') continue;
      if (!QUICK_ITEM_KEYS.includes(i.key) || keys.has(i.key)) continue;
      keys.add(i.key);
      items.push(i.off === true ? { key: i.key, off: true } : { key: i.key });
    }
    ids.add(s.id);
    sections.push({ id: s.id, title: title || null, items });
    if (sections.length >= QUICK_MAX_SECTIONS) break;
  }
  return sections.length ? { sections } : null;
}

/** Web'deki `isFieldPerson` ile aynı: ofis yetkisi olmayan, arıza alan ya da bakım yapan kişi. */
export function isFieldPerson(perms: Set<string>) {
  const office = perms.has('fault.read') || perms.has('quote.read');
  return !office && (perms.has('fault.claim') || perms.has('maintenance.perform'));
}

/** Kişinin izinli maddeleri (web `useQuickCreate` ile aynı izinler ve varsayılan sıra) ve uygulamadaki hedefleri. */
export function quickTargets(permissions: string[], side: QuickSide): Map<string, Omit<MobileQuickItem, 'key'>> {
  const p = new Set(permissions);
  const field = side === 'field';
  const out = new Map<string, Omit<MobileQuickItem, 'key'>>();
  const web = (path: string): QuickTarget => ({ kind: 'web', path });
  const app = (path: string): QuickTarget => ({ kind: 'app', path });
  if (isFieldPerson(p) && p.has('maintenance.perform')) out.set('maintenance', { target: field ? app('/field/scan') : web('/field/scan') });
  if (p.has('fault.open')) out.set('fault', { target: field ? app('/field/new-fault') : web('/faults/new'), tone: 'danger' });
  if (p.has('customer.create')) out.set('customer', { target: web('/customers/new') });
  if (p.has('contact.manage')) out.set('contact', { target: web('/contacts?new=1') });
  if (p.has('call.manage')) out.set('call', { target: web('/calls?new=1') });
  if (p.has('payment.collect'))
    out.set('payment', { target: field ? app('/field/payments/new') : web(p.has('payment.read') ? '/account/payments/new' : '/field/payments/new') });
  if (p.has('stock.move')) out.set('stock', { target: web('/stock/movements/new') });
  if (p.has('quote.create')) for (const t of QUOTE_TYPES) out.set(`quote-${t}`, { target: web(`/quotes/new?type=${t}`) });
  if (p.has('leave.request')) out.set('leave', { target: web('/me/leave/new') });
  if (p.has('expense.submit')) out.set('expense', { target: web('/me/expenses/new') });
  return out;
}

/** Kişinin göreceği menü: kayıtlı düzen + izinler; kapalı madde ve boş başlık yok. */
export function mobileQuickMenu(raw: unknown, permissions: string[], side: QuickSide): MobileQuickSection[] {
  const targets = quickTargets(permissions, side);
  if (!targets.size) return [];
  return resolveQuickMenu(sanitizeQuickMenu(raw), [...targets.keys()])
    .map((s) => ({
      id: s.id,
      builtin: s.builtin,
      title: s.title,
      items: s.items.filter((i) => !i.off && targets.has(i.key)).map((i) => ({ key: i.key, ...targets.get(i.key)! })),
    }))
    .filter((s) => s.items.length > 0);
}

/** Başlığın görünen adının çeviri anahtarı (kişinin verdiği ad yoksa); web `quickSectionTitle` ile aynı. */
export const quickSectionKey = (id: string) => (id === 'quotes' ? 'sectionQuote' : id === 'personal' ? 'sectionPersonal' : 'sectionMain') as 'sectionMain' | 'sectionQuote' | 'sectionPersonal';
