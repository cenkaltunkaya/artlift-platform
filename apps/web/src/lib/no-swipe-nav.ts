'use client';
import { useEffect, useRef } from 'react';
import { useBackNav, useBackTarget } from './back-nav';
import { popsSoFar } from './nav-stack';

/**
 * Telefonda kenardan yana çekme (Cenk 17.12, 19.12, 22.12):
 * - Soldan çekince iPhone uygulamalarındaki gibi sayfa parmakla birlikte sağa kayar; yeterince çekilince "‹ Geri"
 *   düğmesiyle AYNI yere gider: bu sayfaya nereden gelindiyse oraya, kalınan yere (lib/nav-stack.ts); uygulama içi
 *   geçmiş yoksa sayfanın sabit üst sayfasına. Menü sayfalarında (alt menü sekmeleri ve sol menüdeki sayfalar:
 *   "‹ Geri"si olmayanlar) çekmek hiçbir şey yapmaz; menüler arasında geçilmez (Cenk 19.12, Garanti videosu).
 * - Sağdan çekince hiçbir şey olmaz (tarayıcının "ileri" hareketi kapalı).
 * - Çift geri dönüş olmaz (Cenk 22.12 videosu: cariden çekince önce Cariler, hemen ardından Teklifler açılıyordu):
 *   iPhone'un ana ekran uygulamasında telefonun kendi kenar hareketi de bir geri adımı atabiliyor. Hareket sırasında
 *   geçmişte zaten bir adım atıldıysa (popstate) biz ikinci kez gitmeyiz.
 * Dokunma ve dikey kaydırma etkilenmez.
 */
const EDGE = 28;

export function useEdgeSwipeBack(targetSelector = '#main') {
  const back = useBackNav()?.back ?? null;
  const backRef = useRef(back);
  backRef.current = back;
  const { go } = useBackTarget(back);
  const goRef = useRef(go);
  goRef.current = go;

  useEffect(() => {
    let start: { x: number; y: number; t: number; pops: number; url: string } | null = null;
    let busyUntil = 0;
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
      // Fotoğraf ya da PDF görüntüleyici açıkken çekme hareketi görüntüleyicinindir (kapatır / sonraki görsel), sayfadan çıkılmaz.
      if (document.querySelector('[data-media-viewer], [data-pdf-viewer]')) return;
      // Tablette kenar şeridine (menü) dokunmak sayfayı geri çekmez.
      if ((e.target as Element | null)?.closest?.('[data-no-edge-swipe]')) return;
      // Menü sayfasında üst sayfa yok: soldan çekme yalnız tarayıcı hareketini engeller.
      if (t.clientX < EDGE) mode = backRef.current ? 'undecided' : 'block';
      else if (t.clientX > width() - EDGE) mode = 'block';
      else return;
      start = { x: t.clientX, y: t.clientY, t: Date.now(), pops: popsSoFar(), url: location.href };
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
          if (!backRef.current || Date.now() < busyUntil) {
            reset(true);
            start = null;
            mode = null;
            return;
          }
          busyUntil = Date.now() + 800;
          const node = el;
          const from = start;
          node.style.transition = 'transform 160ms ease-out';
          node.style.transform = `translateX(${width()}px)`;
          window.setTimeout(() => {
            // Telefonun kendi geri hareketi bu arada sayfayı zaten değiştirdiyse ikinci kez geri gidilmez.
            if (popsSoFar() === from.pops && location.href === from.url) goRef.current();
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
    const onCancel = () => reset(true);
    document.addEventListener('touchcancel', onCancel, { passive: true });
    return () => {
      document.removeEventListener('gesturestart', noPinch);
      document.removeEventListener('touchstart', onStart);
      document.removeEventListener('touchmove', onMove);
      document.removeEventListener('touchend', onEnd);
      document.removeEventListener('touchcancel', onCancel);
    };
  }, [targetSelector]);
}
