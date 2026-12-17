'use client';
import { useEffect, useState } from 'react';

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

/** Görünüm tercihi: Açık / Koyu / Otomatik (cihaza uyar). Tarayıcıda saklanır. */
export function useTheme() {
  const [pref, setPref] = useState<ThemePref>('system');
  useEffect(() => {
    setPref(readPref());
    const m = media();
    const onChange = () => readPref() === 'system' && apply('system');
    m.addEventListener('change', onChange);
    return () => m.removeEventListener('change', onChange);
  }, []);
  const set = (p: ThemePref) => {
    try {
      if (p === 'system') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, p);
    } catch {
      /* gizli sekme: yalnız bu oturum */
    }
    setPref(p);
    apply(p);
  };
  return { pref, set };
}
