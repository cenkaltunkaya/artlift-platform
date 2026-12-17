'use client';
import { useEffect } from 'react';

const KEY = 'artlift.scroll';
const here = () => location.pathname + location.search;

function readMap(): Record<string, number> {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Record<string, number>;
  } catch {
    return {};
  }
}

/**
 * Geri dönünce (tarayıcı geri, soldan çekme) sayfanın kaldığı yere kaydırır.
 * Soldan çekmeyle yapılan geri dönüşte tarayıcı kendi kaydırma konumunu geri
 * yüklemiyordu (canlıda en üste düşüyordu). Her sayfanın konumunu saklayıp
 * geri dönünce sayfa yeterince uzayana kadar (en çok 4 sn) bekleyip konumu
 * biz veriyoruz. Kullanıcı bu arada dokunur ya da kaydırırsa vazgeçeriz.
 */
export function useScrollRestore() {
  useEffect(() => {
    let paused = false;
    let saveTimer: number | undefined;
    let poll: number | undefined;

    const onScroll = () => {
      if (paused) return;
      window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => {
        const m = readMap();
        m[here()] = Math.round(window.scrollY);
        try {
          sessionStorage.setItem(KEY, JSON.stringify(m));
        } catch {
          /* depolama kapalı: geri yükleme olmadan devam */
        }
      }, 120);
    };

    const stop = () => {
      window.clearInterval(poll);
      poll = undefined;
      paused = false;
    };

    const onPop = () => {
      stop();
      window.clearTimeout(saveTimer);
      const y = readMap()[here()];
      if (!y) return;
      paused = true;
      const started = Date.now();
      poll = window.setInterval(() => {
        const max = document.documentElement.scrollHeight - window.innerHeight;
        if (max >= y) {
          window.scrollTo(0, y);
          stop();
        } else if (Date.now() - started > 4000) {
          window.scrollTo(0, max);
          stop();
        }
      }, 50);
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('popstate', onPop);
    window.addEventListener('touchstart', stop, { passive: true });
    window.addEventListener('wheel', stop, { passive: true });
    return () => {
      stop();
      window.clearTimeout(saveTimer);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('touchstart', stop);
      window.removeEventListener('wheel', stop);
    };
  }, []);
}
