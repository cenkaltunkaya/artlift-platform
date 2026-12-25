'use client';
import { useSyncExternalStore } from 'react';

export type ThemePref = 'light' | 'dark' | 'system';
const KEY = 'artlift.theme';
const media = () => window.matchMedia('(prefers-color-scheme: dark)');

/** Sayfa boyanmadan önce <head>'de çalışır: tercih (yoksa cihaz ayarı) → html[data-theme]. */
export const THEME_SCRIPT = `(function(){try{var p=localStorage.getItem('${KEY}')||'system';var d=p==='dark'||(p==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.dataset.theme=d?'dark':'light'}catch(e){}})()`;

function readPref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

function apply(pref: ThemePref) {
  const dark = pref === 'dark' || (pref === 'system' && media().matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

// Kişi menüsü, Ayarlar ve Profilim aynı tercihi gösterir; biri değişince hepsi değişir.
const listeners = new Set<() => void>();
/** Gizli sekmede kayıt yapılamazsa tercih yalnız bu oturumda geçerli olur. */
let session: ThemePref | null = null;
const getPref = () => session ?? readPref();

function subscribe(cb: () => void) {
  const m = media();
  const onDevice = () => getPref() === 'system' && apply('system');
  listeners.add(cb);
  m.addEventListener('change', onDevice);
  return () => {
    listeners.delete(cb);
    m.removeEventListener('change', onDevice);
  };
}

function setPref(p: ThemePref) {
  try {
    if (p === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, p);
    session = null;
  } catch {
    session = p;
  }
  apply(p);
  listeners.forEach((l) => l());
}

/** Karanlık mod tercihi: Otomatik (cihaza uyar) / Açık / Kapalı. Tarayıcıda saklanır. */
export function useTheme() {
  const pref = useSyncExternalStore<ThemePref>(subscribe, getPref, () => 'system');
  return { pref, set: setPref };
}
