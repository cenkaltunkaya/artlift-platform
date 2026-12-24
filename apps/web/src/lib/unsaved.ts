'use client';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { WRITE_EVENT } from './api';
import { onGuard } from './nav-stack';

/**
 * Kaydedilmemiş değişiklik uyarısı (denetim 24.12.2026, web-kod-07): form değişmişken menüden/bağlantıdan başka sayfaya
 * geçilirse ya da sekme kapatılır/yenilenirse "çıkılsın mı?" diye sorulur. Kaydet sonrası koddan yapılan yönlendirme
 * (router.push) sorulmaz. Tarayıcının kendi geri tuşu engellenemez (Next.js izin vermez); uzun formlarda taslak saklanır.
 */
const dirtyForms = new Set<symbol>();
let leaveText = '';
let installed = false;

function install() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('beforeunload', (e) => {
    if (!dirtyForms.size) return;
    e.preventDefault();
    // Eski tarayıcılar için (metni tarayıcı kendi yazar).
    e.returnValue = '';
  });
  // Yakalama aşamasında, Next.js bağlantıyı işlemeden önce.
  window.addEventListener(
    'click',
    (e) => {
      if (!dirtyForms.size || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
      // "‹ Geri" adımlı formda sayfadan çıkarmaz, bir önceki adıma döner (yazılanlar durur): sorulmaz.
      if (a.hasAttribute('data-back-link') && onGuard()) return;
      let url: URL;
      try {
        url = new URL(a.href, window.location.href);
      } catch {
        return;
      }
      // Aynı sayfa içi (sekme, süzgeç, çapa) ve tel:/mailto: gibi bağlantılar sayfadan çıkarmaz.
      if (!/^https?:$/.test(url.protocol) || (url.origin === window.location.origin && url.pathname === window.location.pathname)) return;
      if (window.confirm(leaveText)) {
        dirtyForms.clear();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    },
    true,
  );
}

/** Ekranda kaydedilmemiş (yazılmakta olan) bir form var mı? */
export const hasUnsaved = () => dirtyForms.size > 0;

/** Kayıt bitti (ya da telefonda sıraya alındı): az sonraki yönlendirme sorulmadan yapılır. */
export function allowLeave() {
  dirtyForms.clear();
}

/** Form değişmişse (dirty) sayfadan çıkışta uyarır. */
export function useUnsavedGuard(dirty: boolean) {
  const t = useTranslations('common');
  const id = useRef<symbol>(null);
  id.current ??= Symbol('form');
  const text = t('unsavedLeave');
  useEffect(() => {
    if (!dirty) return;
    const key = id.current!;
    install();
    leaveText = text;
    dirtyForms.add(key);
    // Kayıt sunucuya gittiyse (form sayfada kalsa da) uyarı susar; kullanıcı yeniden yazmaya başlayınca geri gelir.
    const saved = () => dirtyForms.delete(key);
    const typed = (e: Event) => {
      if (e.isTrusted) dirtyForms.add(key);
    };
    window.addEventListener(WRITE_EVENT, saved);
    window.addEventListener('input', typed, true);
    return () => {
      window.removeEventListener(WRITE_EVENT, saved);
      window.removeEventListener('input', typed, true);
      dirtyForms.delete(key);
    };
  }, [dirty, text]);
}
