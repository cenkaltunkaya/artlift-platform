'use client';
import { useEffect } from 'react';

/**
 * Telefonda ekranın kenarından yana çekince tarayıcı önceki/sonraki sayfaya kayıyordu (Cenk 17.12 videosu):
 * program gibi değil, web sitesi gibi duruyordu. Kenardan başlayan yatay sürüklemeyi durdururuz; dokunma ve
 * dikey kaydırma etkilenmez. Geri dönmek için üst çubuktaki "‹ Geri" düğmesi kullanılır.
 */
export function useNoSwipeNavigation() {
  useEffect(() => {
    const EDGE = 32;
    let start: { x: number; y: number } | null = null;
    const onStart = (e: TouchEvent) => {
      const t = e.touches[0];
      start = t && (t.clientX < EDGE || t.clientX > window.innerWidth - EDGE) ? { x: t.clientX, y: t.clientY } : null;
    };
    const onMove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!start || !t || !e.cancelable) return;
      if (Math.abs(t.clientX - start.x) > Math.abs(t.clientY - start.y)) e.preventDefault();
    };
    const onEnd = () => {
      start = null;
    };
    document.addEventListener('touchstart', onStart, { passive: true });
    document.addEventListener('touchmove', onMove, { passive: false });
    document.addEventListener('touchend', onEnd, { passive: true });
    return () => {
      document.removeEventListener('touchstart', onStart);
      document.removeEventListener('touchmove', onMove);
      document.removeEventListener('touchend', onEnd);
    };
  }, []);
}
