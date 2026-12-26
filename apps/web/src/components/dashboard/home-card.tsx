'use client';
import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Card } from '@/components/ui/misc';
import { cn } from '@/lib/cn';

/** Bölüm rengi (26.12.2026 Cenk): renk yalnız başlıkta ve ikon kutusunda; içerik sade kalır. */
export type HomeTone = 'fault' | 'maintenance' | 'quote' | 'label' | 'neutral';
const tile: Record<HomeTone, string> = {
  fault: 'bg-home-fault text-white',
  maintenance: 'bg-home-maintenance text-white',
  quote: 'bg-brand text-on-brand',
  label: 'bg-home-label text-white',
  neutral: 'bg-canvas text-muted',
};
const band: Record<HomeTone, string> = {
  fault: 'bg-home-fault/8 dark:bg-home-fault/30',
  maintenance: 'bg-home-maintenance/8 dark:bg-home-maintenance/25',
  quote: 'bg-brand/8 dark:bg-brand/20',
  label: 'bg-home-label/10 dark:bg-home-label/25',
  neutral: '',
};

/** Ana sayfa bölümü: renkli ince başlık (ikon, ad, "Tümü") + içerik. */
export function HomeCard({ tone, icon, title, note, href, linkLabel, children, testId }: { tone: HomeTone; icon: ReactNode; title: string; note?: ReactNode; href?: string; linkLabel?: string; children: ReactNode; testId: string }) {
  return (
    <Card className="min-w-0 overflow-hidden" data-testid={testId}>
      <div className={cn('flex min-h-13 items-center gap-2.5 border-b border-line px-3.5 py-2', band[tone])}>
        <span aria-hidden className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg [&>svg]:size-4.5', tile[tone])}>
          {icon}
        </span>
        <h2 className="min-w-0 flex-1 truncate text-base font-semibold">{title}</h2>
        {note && <span className="shrink-0 text-sm text-muted">{note}</span>}
        {href && (
          <Link href={href} className="inline-flex shrink-0 items-center gap-0.5 tap-44 text-sm font-medium text-brand hover:underline">
            {linkLabel}
            <ChevronRight className="size-4" aria-hidden />
          </Link>
        )}
      </div>
      {children}
    </Card>
  );
}

export type HomeCell = { key: string; value: ReactNode; label: string; href?: string; onClick?: () => void; pressed?: boolean; hot?: boolean };

/** Başlığın altındaki yan yana düğmeler (sayı + ad); kaydırılmaz. `href` listeyi açar, `onClick` kartın içinde süzer. */
export function HomeCells({ cells, label }: { cells: HomeCell[]; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex gap-1.5 p-2.5">
      {cells.map((c) => {
        const cls = cn(
          'flex h-10 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg border px-1 text-sm whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
          // Sayfaya götüren düğme gri dolgulu, kart içinde süzen çerçevelidir.
          c.pressed ? 'border-brand bg-brand text-on-brand' : c.href ? 'border-transparent bg-canvas hover:bg-line/60' : 'border-line bg-surface hover:bg-canvas',
        );
        const body = (
          <>
            <span className={cn('font-semibold tabular-nums', !c.pressed && c.hot && 'text-danger')}>{c.value}</span>
            <span className={cn('truncate', !c.pressed && 'text-muted')}>{c.label}</span>
          </>
        );
        return c.href ? (
          <Link key={c.key} href={c.href} className={cls}>
            {body}
          </Link>
        ) : (
          <button key={c.key} type="button" aria-pressed={!!c.pressed} onClick={c.onClick} className={cls}>
            {body}
          </button>
        );
      })}
    </div>
  );
}

/** Bölüm satırı: başlık, altında kısa bilgi, sağda durum. */
export function HomeRow({ href, title, sub, end, icon }: { href: string; title: ReactNode; sub: ReactNode; end?: ReactNode; icon?: ReactNode }) {
  return (
    <Link href={href} className="flex min-w-0 flex-1 items-center gap-3 px-3.5 py-2.5 hover:bg-canvas">
      {icon && (
        <span aria-hidden className="flex size-5 shrink-0 items-center justify-center text-muted [&>svg]:size-4.5">
          {icon}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{title}</span>
        <span className="block truncate text-xs text-muted">{sub}</span>
      </span>
      {end}
    </Link>
  );
}

export const HomeEmpty = ({ children }: { children: ReactNode }) => <p className="px-3.5 py-4 text-sm text-muted">{children}</p>;
