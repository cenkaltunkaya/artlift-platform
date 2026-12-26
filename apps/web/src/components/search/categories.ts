import { searchKey } from '@artlift/shared';

/** Genel aramada tür adıyla daraltılabilen kategoriler ("arıza çınar" → yalnız arızalarda "çınar"). Kelimeler `search.words.*`. */
export const CATEGORY_KEYS = [
  'customers', 'buildings', 'elevators', 'faults', 'maintenance', 'quotes', 'contracts', 'workOrders', 'inspections', 'appointments', 'partRequests',
  'tasks', 'calls', 'conversations', 'announcements', 'contacts', 'portalUsers', 'partners', 'purchaseOrders', 'materials', 'depots', 'assets',
  'staff', 'leaves', 'advances', 'expenses', 'payments', 'cheques', 'documents',
] as const;
export type CategoryKey = (typeof CATEGORY_KEYS)[number];

/**
 * Yazının başında ya da sonunda bir tür adı varsa ayırır: { key: 'faults', rest: 'çınar' }. En uzun ad kazanır
 * ("iş emri" ile "emri"). Tür adı yoksa null.
 */
export function splitCategory(text: string, words: Partial<Record<CategoryKey, string>>): { key: CategoryKey; rest: string } | null {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  const keys = tokens.map((x) => searchKey(x));
  let best: { key: CategoryKey; rest: string; size: number } | null = null;
  for (const key of CATEGORY_KEYS) {
    for (const phrase of (words[key] ?? '').split(',')) {
      const p = searchKey(phrase).split(' ').filter(Boolean);
      if (!p.length || p.length > keys.length || (best && p.length <= best.size)) continue;
      if (p.every((w, i) => keys[i] === w)) best = { key, rest: tokens.slice(p.length).join(' '), size: p.length };
      else if (p.every((w, i) => keys[keys.length - p.length + i] === w)) best = { key, rest: tokens.slice(0, -p.length).join(' '), size: p.length };
    }
  }
  return best && { key: best.key, rest: best.rest };
}

/** Sonuç grubunu yazıya yakınlığına göre puanlar; en yakın eşleşmenin kategorisi üstte durur. */
export function hitScore(query: string, title: string, meta = ''): number {
  const q = searchKey(query);
  if (!q) return 0;
  const t = searchKey(title);
  if (t === q) return 5;
  if (/\d/.test(q) && searchKey(meta).split(/[\s·]+/).includes(q)) return 5;
  if (t.startsWith(q)) return 4;
  if (t.includes(` ${q}`)) return 3;
  if (t.includes(q)) return 2;
  const words = q.split(' ');
  return words.length > 1 && words.every((w) => t.includes(w)) ? 2 : 0;
}
