'use client';
import { useEffect, useSyncExternalStore } from 'react';

/**
 * Form doldururken telefonun alt menü çubuğu gizlenir (denetim 24.12.2026, ekran-telefon-05): küçük telefonda üst çubuk
 * + "Tamamla/Kaydet" çubuğu + alt menü ekranın üçte birini tutuyordu. Alta sabit kaydet çubuğu olan form bileşenleri
 * `useHideTabBar()` çağırır; panel çerçevesi `useTabBarHidden()` ile çubuğu çizmez ve yerini forma bırakır.
 * Çıkış her zaman üst çubuktaki "‹ Geri" (ve geri tuşu) iledir. Tablet ve bilgisayarda alt çubuk zaten yoktur.
 */
let count = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useHideTabBar(active = true) {
  useEffect(() => {
    if (!active) return;
    count++;
    emit();
    return () => {
      count--;
      emit();
    };
  }, [active]);
}

export const useTabBarHidden = () => useSyncExternalStore(subscribe, () => count > 0, () => false);
