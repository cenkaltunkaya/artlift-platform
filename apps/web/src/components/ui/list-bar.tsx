'use client';
import { createContext, useContext, useEffect, useRef, type HTMLAttributes } from 'react';
import { holdBand } from '@/lib/pin-band';

const PHONE = '(max-width: 767.98px)';
/** Başka bir sabit alanın içindeki `FilterBar` kendi başına yapışmaz. */
const Inside = createContext(false);

/**
 * Listenin arama ve süzgeç alanı (Cenk 27.12.2026): telefonda üst çubuğun hemen altında sabit kalır, yalnız kayıtlar
 * altından kayar. Üst bant inince onun altına geçer (`--band-h`, lib/pin-band.ts). Listeyle AYNI kutunun içinde, listeden
 * önce durmalı; o kutunun bir üst öğesinde `overflow-hidden` olursa yapışmaz. Tablet ve bilgisayarda sıradan bir kutudur.
 */
export function ListBar({ children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  const nested = useContext(Inside);
  const ref = useRef<HTMLDivElement>(null);
  /** Liste kutusunun son ölçülen yeri: sayfadaki yeri (`top`) değişirse üstünde bir satır belirmiş ya da kaybolmuştur. */
  const at = useRef({ y: 0, top: 0 });
  const measure = () => ({ y: window.scrollY, top: (ref.current?.parentElement?.getBoundingClientRect().top ?? 0) + window.scrollY });

  /** Listenin sabit alanın altında kalan (kaydırılmış) kısmı, px. */
  const hidden = () => {
    const el = ref.current;
    // Bilgisayar tablosu telefonda gizli durur; görünen ilk kardeş ölçülür.
    let next = el?.nextElementSibling;
    while (next && !next.getClientRects().length) next = next.nextElementSibling;
    return el && next ? el.getBoundingClientRect().bottom - next.getBoundingClientRect().top : 0;
  };

  useEffect(() => {
    const el = ref.current;
    if (nested || !el) return;
    const mq = window.matchMedia(PHONE);
    const box = el.parentElement;
    // Arama yazılınca listenin üstünde satır belirebilir ("Bu görünümü kaydet"): liste o kadar kaydırılır, yerinden oynamaz.
    // Tarayıcının kendi yaptığı düzeltme (y farkı) düşülür.
    const settle = () => {
      const now = measure();
      const moved = now.top - at.current.top;
      const shift = moved - (now.y - at.current.y);
      if (!el.hasAttribute('data-stuck') || Math.abs(moved) < 1 || Math.abs(shift) < 1) return;
      holdBand();
      window.scrollBy(0, shift);
    };
    const update = () => {
      // Önce yer düzeltilir: iPhone'da kaydırma olayı, yeni satırın ölçümünden önce gelebiliyor ve alanı "yapışık değil"
      // sanıp liste kutusunu küçültüyordu (sayfa başa zıplıyordu).
      settle();
      const banner = document.querySelector('[data-testid="view-as-banner"]');
      if (banner) el.style.setProperty('--bar-top', `${banner.getBoundingClientRect().bottom}px`);
      else el.style.removeProperty('--bar-top');
      const stuck = mq.matches && hidden() > 0.5;
      el.toggleAttribute('data-stuck', stuck);
      // Arama sonucu kısalınca sayfa küçülüp arama kutusu parmağın altından kaymasın: liste kutusu ekran boyunda tutulur.
      if (box) box.style.minHeight = stuck ? 'calc(100dvh - 4rem - env(safe-area-inset-top))' : '';
      at.current = measure();
    };
    const grown = new ResizeObserver(update);
    if (box?.parentElement) grown.observe(box.parentElement);
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      grown.disconnect();
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [nested]);

  if (nested) return <div {...rest}>{children}</div>;

  /** Arama ya da süzgeç değişince yeni liste baştan görünsün (listenin ortasında kalınmasın). */
  const toListStart = () => {
    // 1 px altta bırakılır: alan "yapışık" kalır, liste kutusu ekran boyunda tutulmaya devam eder.
    const px = ref.current?.hasAttribute('data-stuck') ? hidden() - 1 : 0;
    if (px <= 0) return;
    holdBand();
    window.scrollBy(0, -px);
    at.current = measure();
  };
  return (
    <Inside.Provider value>
      <div
        ref={ref}
        data-list-bar
        {...rest}
        onChange={toListStart}
        // Süzgeç düğmeleri, açık süzgeç etiketleri ve alttan açılan seçim listesi (React olayı pencereden de buraya gelir).
        onClick={(e) => (e.target as Element).closest('button[aria-pressed], [role="tab"], li button') && toListStart()}
      >
        {children}
      </div>
    </Inside.Provider>
  );
}
