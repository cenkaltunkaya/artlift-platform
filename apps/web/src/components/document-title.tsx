'use client';
import { useEffect } from 'react';

const BRAND = 'Artlift';

/** Sayfa başlığından sekme adı: "Arızalar · Artlift". Başlık yoksa yalnız "Artlift". */
export function tabTitle(heading: string | null | undefined): string {
  const text = (heading ?? '').replace(/\s+/g, ' ').trim();
  if (!text || text === BRAND) return BRAND;
  return `${text.length > 80 ? `${text.slice(0, 79)}…` : text} · ${BRAND}`;
}

/**
 * Tarayıcı sekmesinin adı sayfaya göre değişir (hiz-erisilebilirlik-11): sayfaların hepsi istemcide çizildiğinden
 * ad, ekrandaki ana başlıktan (h1) alınır; başlık değiştikçe (kayıt yüklenince, sayfa değişince) güncellenir.
 * Müşteriye açık belge sayfası (/belge) adını kendisi yazar; ona dokunulmaz.
 */
export function DocumentTitle() {
  useEffect(() => {
    let frame = 0;
    const apply = () => {
      frame = 0;
      if (location.pathname.startsWith('/belge/')) return;
      const next = tabTitle(document.querySelector('main h1, h1')?.textContent);
      if (document.title !== next) document.title = next;
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(apply);
    };
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    schedule();
    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  return null;
}
