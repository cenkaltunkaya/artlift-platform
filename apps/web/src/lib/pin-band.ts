import { useEffect, type RefObject } from 'react';

/** Telefon: bu genişliğin üstünde bant hep kendi yerinde kalır. */
const PHONE = '(max-width: 767.98px)';
/** Bandı geri getiren / gizleyen en az kaydırma (px): parmak titremesi bandı oynatmasın. */
const SHOW_AFTER = 24;
const HIDE_AFTER = 8;
const SLIDE_MS = 200;
/** Üst çubukla bant arasındaki boşluk (globals.css `[data-pin]`). */
const GAP = 8;

/** Sıradaki kaydırma kullanıcının değil programındır (ör. süzgeç değişince listenin başına dönmek): bandı indirmez. */
let held = false;
export const holdBand = () => {
  held = true;
};

/**
 * Üst bant telefonda listeyle birlikte yukarı kayar; kullanıcı listeyi geri çekmeye başlayınca nerede olursa olsun üst
 * çubuğun altına iner, yeniden yukarı kaydırınca gizlenir (Cenk 26.12.2026). Bant yalnız kendi yeri ekrandan çıkmışken
 * yapışır; yerine dönünce sıradan hâline geçer, bu yüzden sayfa hiç zıplamaz. Kaydırma sırasında React çizimi yapılmaz.
 */
export function usePinBand(ref: RefObject<HTMLElement | null>, enabled: boolean) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const mq = window.matchMedia(PHONE);
    const doc = document.documentElement;
    let state: 'off' | 'shown' | 'hiding' = 'off';
    let timer: ReturnType<typeof setTimeout> | undefined;
    let top = 0; // sayfadaki kendi yeri
    let height = 0;
    let bar = 0; // yapışınca üst kenarı
    let page = doc.scrollHeight;
    let last = window.scrollY;
    let turn = last; // yönün son değiştiği yer
    let up = false;

    const off = () => {
      clearTimeout(timer);
      state = 'off';
      delete el.dataset.pin;
      doc.style.removeProperty('--band-h');
    };
    const show = () => {
      clearTimeout(timer);
      if (state === 'off') {
        el.style.setProperty('--pin-top', `${bar}px`);
        el.dataset.pin = 'away';
        void el.offsetHeight; // önce ekranın üstünde yer alsın, sonra insin
      }
      state = 'shown';
      el.dataset.pin = 'shown';
      // Listenin sabit arama alanı bandın altına geçer (components/ui/list-bar.tsx).
      doc.style.setProperty('--band-h', `${height + 2 * GAP}px`);
    };
    const hide = () => {
      state = 'hiding';
      doc.style.removeProperty('--band-h');
      el.dataset.pin = 'away';
      timer = setTimeout(off, SLIDE_MS + 40);
    };
    const typing = () => !!document.activeElement?.matches('input, textarea, select, [contenteditable]');

    const onScroll = () => {
      // iPhone'da sayfanın başında ve sonunda lastik gibi esneme yön sayılmaz.
      const y = Math.min(Math.max(0, window.scrollY), Math.max(0, doc.scrollHeight - window.innerHeight));
      if (!mq.matches) return state === 'off' ? undefined : off();
      if (state === 'off') {
        const box = el.getBoundingClientRect();
        top = box.top + window.scrollY;
        height = box.height;
        const above = document.querySelector('[data-testid="view-as-banner"]') ?? document.querySelector('[data-shell-header]');
        bar = Math.max(0, above?.getBoundingClientRect().bottom ?? 0) + GAP;
      }
      // Liste kısalınca/uzayınca tarayıcının yaptığı kayma kullanıcının hareketi değildir.
      if (doc.scrollHeight !== page) {
        page = doc.scrollHeight;
        last = turn = y;
      }
      if (held) {
        held = false;
        last = turn = y;
      }
      if (y !== last) {
        if (y < last !== up) {
          up = y < last;
          turn = last;
        }
        last = y;
      }
      if (state !== 'off' && y <= top - bar) return off();
      const gone = y > top + height - bar + GAP;
      // Sticky, bandın içinde durduğu kutuyla sınırlıdır: form ve rapor gibi başlığı ayrı kutuda olan alt sayfalarda bant inmez.
      const room = () => (el.parentElement?.getBoundingClientRect().bottom ?? 0) > bar + height;
      if (up && state !== 'shown' && gone && turn - y > SHOW_AFTER && !typing() && room()) show();
      else if (!up && state === 'shown' && gone && y - turn > HIDE_AFTER) hide();
    };
    // İnen banttan süzgeç seçilince yeni liste baştan görünsün.
    const onClick = (e: MouseEvent) => {
      if (state === 'off' || !(e.target as Element).closest('[data-band-filters] button')) return;
      off();
      window.scrollTo(0, 0);
      last = turn = 0;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('scroll', onScroll);
      el.removeEventListener('click', onClick);
      off();
    };
  }, [ref, enabled]);
}
