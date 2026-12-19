'use client';
import { useEffect } from 'react';

/** Sıra farkı önemsiz karşılaştırma için anahtar. */
const key = (x: URLSearchParams) => [...x.entries()].map(([k, v]) => `${k}=${v}`).sort().join('&');

/**
 * Kalıcı süzgeç (arıza, bakım ve diğer listelerdeki kalıp): ekrandaki süzgeçler adrese yazılır (geçmiş kaydı
 * eklenmeden), kayda girip geri dönünce ve bağlantı paylaşılınca aynı süzgeç açılır. Varsayılan değerler adrese
 * yazılmaz; aynı süzgeçse adres olduğu gibi kalır.
 */
export function useFiltersInUrl(p: URLSearchParams) {
  const next = key(p);
  useEffect(() => {
    const cur = new URLSearchParams(window.location.search);
    if (next !== key(cur)) window.history.replaceState(window.history.state, '', next ? `?${new URLSearchParams(next)}` : window.location.pathname);
  }, [next]);
}

/** Adresteki değer izinli listedeyse onu, değilse boş döner. */
export const pickParam = <T extends string>(params: URLSearchParams | { get(k: string): string | null }, k: string, allowed: readonly T[]): T | '' => {
  const v = params.get(k) ?? '';
  return (allowed as readonly string[]).includes(v) ? (v as T) : '';
};
