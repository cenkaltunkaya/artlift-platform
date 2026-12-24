'use client';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Button } from './button';

/**
 * Arama/süzgeç sonuç vermeyince boş kutunun altındaki düğme (denetim 24.12.2026, gorsel-12): tek dokunuşla aramayı ve
 * açık süzgeçleri temizler. `children`: yanına konacak "Yeni cari / Yeni asansör" gibi ilk adım düğmesi.
 */
export function ClearSearch({ onClear, children }: { onClear: () => void; children?: ReactNode }) {
  const t = useTranslations('common');
  return (
    <div className="flex flex-wrap items-center justify-center gap-2">
      <Button variant="secondary" onClick={onClear} data-testid="clear-search">
        <X className="size-4" aria-hidden />
        {t('clearSearch')}
      </Button>
      {children}
    </div>
  );
}
