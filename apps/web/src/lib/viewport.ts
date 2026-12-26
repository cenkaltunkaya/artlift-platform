'use client';
import { useEffect, useState, useSyncExternalStore } from 'react';

const PHONE = '(max-width: 767.98px)';
const subscribePhone = (cb: () => void) => {
  const m = window.matchMedia(PHONE);
  m.addEventListener('change', cb);
  return () => m.removeEventListener('change', cb);
};
/** Telefon genişliği (alt sekme çubuğunun göründüğü yerleşim, Tailwind `md` altı). */
export const useIsPhone = () => useSyncExternalStore(subscribePhone, () => window.matchMedia(PHONE).matches, () => false);

export type VisibleArea = { top: number; height: number; /** Ekran klavyesi açık (alt güvenli boşluk gerekmez). */ keyboard: boolean };

/**
 * Klavye açıkken ekranda gerçekten görünen alan. iPhone'da klavye sayfayı küçültmez, üstüne biner; alta sabitlenen kutu
 * klavyenin arkasında kalmasın diye pencere bu ölçüye oturtulur.
 */
export function useVisibleArea(on: boolean): VisibleArea | null {
  const [area, setArea] = useState<VisibleArea | null>(null);
  useEffect(() => {
    const v = window.visualViewport;
    if (!on || !v) return setArea(null);
    const read = () => setArea({ top: Math.max(0, v.offsetTop), height: v.height, keyboard: document.documentElement.clientHeight - v.height > 120 });
    read();
    v.addEventListener('resize', read);
    v.addEventListener('scroll', read);
    return () => {
      v.removeEventListener('resize', read);
      v.removeEventListener('scroll', read);
    };
  }, [on]);
  return area;
}
