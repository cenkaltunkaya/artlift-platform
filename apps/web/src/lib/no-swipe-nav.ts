'use client';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { useBackNav } from './back-nav';

/**
 * Telefonda kenardan yana çekme (Cenk 17.12):
 * - Soldan çekince iPhone uygulamalarındaki gibi sayfa parmakla birlikte sağa kayar; yeterince çekilince BİR ÜST
 *   sayfaya gider. Üst sayfa yalnız sayfanın "‹ Geri" hedefidir. Menü sayfalarında (alt menü sekmeleri ve sol
 *   menüdeki sayfalar: "‹ Geri"si olmayanlar) çekmek hiçbir şey yapmaz; bankacılık uygulamalarındaki gibi
 *   menüler arasında geçilmez (Cenk 19.12, Garanti videosu). Bir önceki sayfa zaten üst sayfaysa geçmişte
 *   geri gidilir ki kalınan yere (kaydırma konumu) dönülsün; değilse üst sayfa geçmişte bu sayfanın yerine açılır.
 * - Sağdan çekince hiçbir şey olmaz (tarayıcının "ileri" hareketi kapalı).
 * Tarayıcının kendi kenar hareketi kapatılır ki iki geri dönüş üst üste binmesin. Dokunma ve dikey kaydırma etkilenmez.
 */
const EDGE = 28;
const PREV_KEY = 'artlift.prevPath';
const CUR_KEY = 'artlift.curPath';
const pathOf = (href: string) => href.split(/[?#]/)[0] || '/';

export function useEdgeSwipeBack(targetSelector = '#main') {
  const router = useRouter();
  const pathname = usePathname();
  const back = useBackNav()?.back;
  const backRef = useRef(back);
  backRef.current = back;

  // Bir önceki sayfayı hatırlar: üst sayfa oysa geçmişte geri gidilir (kaydırma konumu korunur).
  useEffect(() => {
    const cur = sessionStorage.getItem(CUR_KEY);
    if (cur !== pathname) {
      if (cur) sessionStorage.setItem(PREV_KEY, cur);
      sessionStorage.setItem(CUR_KEY, pathname);
    }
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
      // Menü sayfasında üst sayfa yok: soldan çekme yalnız tarayıcı hareketini engeller.
      if (t.clientX < EDGE) mode = backRef.current ? 'undecided' : 'block';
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
          const target = backRef.current?.href;
          if (!target) {
            reset(true);
            start = null;
            mode = null;
            return;
          }
          const node = el;
          node.style.transition = 'transform 160ms ease-out';
          node.style.transform = `translateX(${width()}px)`;
          const prev = sessionStorage.getItem(PREV_KEY);
          window.setTimeout(() => {
            if (prev && prev === pathOf(target) && window.history.length > 1) router.back();
            else router.replace(target);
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

    // iPhone viewport ayarına rağmen iki parmakla büyütmeye izin verir; uygulama gibi dursun diye engellenir.
    const noPinch = (e: Event) => e.preventDefault();
    document.addEventListener('gesturestart', noPinch);
    document.addEventListener('touchstart', onStart, { passive: true });
    document.addEventListener('touchmove', onMove, { passive: false });
    document.addEventListener('touchend', onEnd, { passive: true });
    document.addEventListener('touchcancel', () => reset(true), { passive: true });
    return () => {
      document.removeEventListener('gesturestart', noPinch);
      document.removeEventListener('touchstart', onStart);
      document.removeEventListener('touchmove', onMove);
      document.removeEventListener('touchend', onEnd);
    };
  }, [router, targetSelector]);
}
