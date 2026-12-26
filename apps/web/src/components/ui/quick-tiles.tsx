import Link from 'next/link';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export type QuickTile = { key: string; label: string; icon: ReactNode; href: string; primary?: boolean };

/**
 * Kayıt sayfasının üstünde en çok yapılan işler (telefon ve tablet): eşit genişlikte, büyük dokunma alanlı kutular.
 * Cenk 26.12.2026: cari sayfası "şak şak" kullanılsın. En çok dört kutu; `false` olanlar (yetki yok) atlanır.
 */
export function QuickTiles({ label, items, className }: { label: string; items: (QuickTile | false | null | undefined)[]; className?: string }) {
  const shown = items.filter((x): x is QuickTile => !!x);
  if (!shown.length) return null;
  return (
    <nav aria-label={label} data-testid="quick-tiles" className={cn('grid auto-cols-fr grid-flow-col gap-2', className)}>
      {shown.map((x) => (
        <Link
          key={x.key}
          href={x.href}
          className={cn(
            'flex min-h-18 min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl border px-1 py-2 text-center text-xs leading-tight font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand [&>svg]:size-5.5',
            x.primary ? 'border-brand bg-brand text-on-brand active:bg-brand/90' : 'border-line bg-surface text-ink active:bg-canvas [&>svg]:text-brand',
          )}
        >
          {x.icon}
          {x.label}
        </Link>
      ))}
    </nav>
  );
}
