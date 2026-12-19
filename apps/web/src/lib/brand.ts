'use client';
import { onBrandColor } from '@artlift/shared';
import { useEffect } from 'react';

/**
 * Firma marka rengini tüm sayfaya uygular. Renk belirteçleri (`--color-brand` ve türevleri) html'de
 * çözüldüğü için `--brand` alt bir öğeye yazılırsa etkisiz kalır; bu yüzden html'e yazılır.
 * Açık renklerde düğme yazısı koyu olur (`--on-brand`). Sayfa kapanınca varsayılana döner.
 */
export function useBrandColor(color: string | null | undefined) {
  useEffect(() => {
    if (!color) return;
    const root = document.documentElement.style;
    root.setProperty('--brand', color);
    root.setProperty('--on-brand', onBrandColor(color));
    return () => {
      root.removeProperty('--brand');
      root.removeProperty('--on-brand');
    };
  }, [color]);
}
