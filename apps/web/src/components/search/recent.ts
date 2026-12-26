import type { Hit } from './use-search';

/** Son açılan kayıtlar (bu tarayıcıda, kişiye göre). İkon türden çözülür; yalnız adres ve metin saklanır. */
const RECENT_MAX = 8;
export type Recent = { id: string; href: string; kind: string; title: string; meta?: string };
const recentKey = (userId: string) => `artlift.search.recent.${userId}`;

export function readRecent(userId: string): Recent[] {
  try {
    const v = JSON.parse(localStorage.getItem(recentKey(userId)) ?? '[]') as unknown;
    return Array.isArray(v) ? (v as Recent[]).filter((r) => r && typeof r.href === 'string' && r.href.startsWith('/') && !r.href.startsWith('//')).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

export function pushRecent(userId: string, kind: string, h: Hit) {
  try {
    const r: Recent = { id: h.id, href: h.href, kind, title: h.title, meta: h.meta };
    localStorage.setItem(recentKey(userId), JSON.stringify([r, ...readRecent(userId).filter((x) => x.href !== r.href)].slice(0, RECENT_MAX)));
  } catch {
    /* gizli sekme / dolu depo: hatırlanmaz */
  }
}
