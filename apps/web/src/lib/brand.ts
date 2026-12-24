'use client';
import { brandTextColor, onBrandColor } from '@artlift/shared';
import { useEffect } from 'react';

/**
 * Firma marka rengini tüm sayfaya uygular. Renk belirteçleri (`--color-brand` ve türevleri) html'de
 * çözüldüğü için `--brand` alt bir öğeye yazılırsa etkisiz kalır; bu yüzden html'e yazılır.
 * Açık renklerde düğme yazısı koyu olur (`--on-brand`); bağlantı ve renkli yazılar için okunaklı ton ayrıca
 * yazılır (`--brand-ink` açık tema, `--brand-ink-dark` koyu tema; marka-13/14). Sayfa kapanınca varsayılana döner.
 */
export function useBrandColor(color: string | null | undefined) {
  useEffect(() => {
    if (!color) return;
    const root = document.documentElement.style;
    root.setProperty('--brand', color);
    root.setProperty('--on-brand', onBrandColor(color));
    root.setProperty('--brand-ink', brandTextColor(color, 'light'));
    root.setProperty('--brand-ink-dark', brandTextColor(color, 'dark'));
    return () => {
      root.removeProperty('--brand');
      root.removeProperty('--on-brand');
      root.removeProperty('--brand-ink');
      root.removeProperty('--brand-ink-dark');
    };
  }, [color]);
}
