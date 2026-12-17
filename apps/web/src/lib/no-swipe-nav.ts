'use client';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { useBackNav } from './back-nav';

/**
 * Telefonda kenardan yana çekme (Cenk 17.12):
 * - Soldan çekince iPhone uygulamalarındaki gibi sayfa parmakla birlikte sağa kayar; yeterince çekilince bir önceki
 *   sayfaya, kalınan yere döner (tarayıcı geçmişi; geçmiş yoksa sayfanın "‹ Geri" hedefine ya da ana sayfaya).
 * - Sağdan çekince hiçbir şey olmaz (tarayıcının "ileri" hareketi kapalı).
 * Tarayıcının kendi kenar hareketi kapatılır ki iki geri dönüş üst üste binmesin. Dokunma ve dikey kaydırma etkilenmez.
 */
const EDGE = 28;
const DEPTH_KEY = 'artlift.navDepth';

export function useEdgeSwipeBack(targetSelector = '#main') {
  const router = useRouter();
  const pathname = usePathname();
  const back = useBackNav()?.back;
  const backRef = useRef(back);
  backRef.current = back;

  // Uygulama içinde kaç sayfa ilerlendiğini sayar: geçmiş yoksa (bağlantıdan açıldıysa) geri yerine üst sayfaya gidilir.
  useEffect(() => {
    const n = Number(sessionStorage.getItem(DEPTH_KEY) ?? '0');
    sessionStorage.setItem(DEPTH_KEY, String(n + 1));
  }, [pathname]);

  useEffect(() => {
    let start: { x: number; y: number; t: number } | null = null;
    let mode: 'undecided' | 'back' | 'block' | null = null;
    let el: HTMLElement | null = null;
    const width = () => window.innerWidth;

    const reset = (animate: boolean) => {
      if (!el) return;
      const node = el;
      node.style.transition = animate ? 'transform 180ms ease-out' : '';
      node.style.transform = '';
      window.setTimeout(() => {
        node.style.transition = '';
        node.style.boxShadow = '';
      }, 200);
    };

    const onStart = (e: TouchEvent) => {
      const t = e.touches[0];
      mode = null;
      start = null;
      if (!t || e.touches.length > 1) return;
      if (t.clientX < EDGE) mode = 'undecided';
      else if (t.clientX > width() - EDGE) mode = 'block';
      else return;
      start = { x: t.clientX, y: t.clientY, t: Date.now() };
      el = document.querySelector<HTMLElement>(targetSelector);
    };

    const onMove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!start || !t || !mode) return;
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      if (mode === 'undecided') {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        if (Math.abs(dy) > Math.abs(dx) || dx < 0) {
          mode = null; // dikey kaydırma: dokunma
          return;
        }
        mode = 'back';
      }
      if (Math.abs(dx) > Math.abs(dy) && e.cancelable) e.preventDefault();
      if (mode === 'back' && el) {
        el.style.transition = '';
        el.style.transform = `translateX(${Math.max(0, dx)}px)`;
        el.style.boxShadow = '-12px 0 24px rgba(0,0,0,0.12)';
      }
    };

    const onEnd = (e: TouchEvent) => {
      if (mode === 'back' && start && el) {
        const x = e.changedTouches[0]?.clientX ?? start.x;
        const dx = x - start.x;
        const fast = dx > 40 && Date.now() - start.t < 250;
        if (dx > width() * 0.33 || fast) {
          const node = el;
          node.style.transition = 'transform 160ms ease-out';
          node.style.transform = `translateX(${width()}px)`;
          const depth = Number(sessionStorage.getItem(DEPTH_KEY) ?? '0');
          window.setTimeout(() => {
            if (depth > 1 && window.history.length > 1) {
              sessionStorage.setItem(DEPTH_KEY, String(Math.max(0, depth - 2)));
              router.back();
            } else router.push(backRef.current?.href ?? '/');
            window.setTimeout(() => {
              node.style.transition = '';
              node.style.transform = '';
              node.style.boxShadow = '';
            }, 60);
          }, 150);
        } else reset(true);
      }
      start = null;
      mode = null;
    };

    document.addEventListener('touchstart', onStart, { passive: true });
    document.addEventListener('touchmove', onMove, { passive: false });
    document.addEventListener('touchend', onEnd, { passive: true });
    document.addEventListener('touchcancel', () => reset(true), { passive: true });
    return () => {
      document.removeEventListener('touchstart', onStart);
      document.removeEventListener('touchmove', onMove);
      document.removeEventListener('touchend', onEnd);
    };
  }, [router, targetSelector]);
}
