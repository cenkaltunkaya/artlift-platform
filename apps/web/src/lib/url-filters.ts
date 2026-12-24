'use client';
import { useEffect, useRef, useState } from 'react';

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

/**
 * Ekranda kalan listelerin arama kutusu (23.12.2026): değer adresteki `?q=` ile başlar, yazıldıkça adres geçmiş
 * kaydı eklenmeden güncellenir; kayda girip geri dönünce arama kutusu dolu ve liste süzülü açılır. Adresteki diğer
 * parametrelere (sekme, süzgeç) dokunmaz; açılışta adresi değiştirmez. `param` null ise düz durum gibi çalışır
 * (aynı sayfada ikinci, arama kutusu gösterilmeyen liste için).
 * Panel sayfaları oturum gelmeden sunucuda çizilmediği için ilk değer doğrudan adresten okunur.
 */
export function useSearchInUrl(param: string | null = 'q'): [string, (v: string) => void] {
  const [value, setValue] = useState(() => (param && typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get(param) ?? '' : ''));
  const trimmed = value.trim();
  const written = useRef(trimmed);
  useEffect(() => {
    if (!param || written.current === trimmed) return;
    written.current = trimmed;
    const cur = new URLSearchParams(window.location.search);
    if ((cur.get(param) ?? '') === trimmed) return;
    if (trimmed) cur.set(param, trimmed);
    else cur.delete(param);
    const s = cur.toString();
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${s ? `?${s}` : ''}${window.location.hash}`);
  }, [param, trimmed]);
  return [value, setValue];
}

/**
 * Tek bir seçimi (ör. sekme) adrese yazar (24.12.2026 denetim, ekran-telefon-03): kayda girip geri dönünce aynı sekme
 * açılır. Adresteki diğer parametrelere dokunmaz, geçmiş kaydı eklemez; varsayılan değer adrese yazılmaz.
 */
export function useParamInUrl(param: string, value: string, fallback: string) {
  useEffect(() => {
    const cur = new URLSearchParams(window.location.search);
    const want = value === fallback ? '' : value;
    if ((cur.get(param) ?? '') === want) return;
    if (want) cur.set(param, want);
    else cur.delete(param);
    const s = cur.toString();
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${s ? `?${s}` : ''}${window.location.hash}`);
  }, [param, value, fallback]);
}
