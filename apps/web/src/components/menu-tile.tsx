import type { LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { cn } from '@/lib/cn';
import { CountBadge } from './side-nav';

/** Telefon menüsünün simge kutusu (iPhone ana ekranı gibi): kutuda simge, köşede sayı. */
export function MenuIconBox({ icon: Icon, active = false, count = 0, countLabel = '' }: { icon: LucideIcon; active?: boolean; count?: number; countLabel?: string }) {
  return (
    <span className={cn('relative flex size-13 items-center [[data-compact]_&]:size-11 justify-center rounded-2xl', active ? 'bg-brand text-on-brand' : 'bg-brand-soft text-brand')}>
      <Icon className="size-6" aria-hidden />
      {count > 0 && (
        <span className="absolute -end-2.5 -top-1.5 rounded-full ring-2 ring-surface dark:ring-night">
          <CountBadge n={count} label={countLabel} />
        </span>
      )}
    </span>
  );
}

/** Menüdeki sayfa: simge kutusu ve altında adı. */
export function MenuTile({ href, icon, label, active, count, countLabel, onClick }: { href: string; icon: LucideIcon; label: string; active: boolean; count?: number; countLabel?: string; onClick: () => void }) {
  return (
    <Link href={href} prefetch={false} draggable={false} onClick={onClick} aria-current={active ? 'page' : undefined} className="flex flex-col items-center gap-1.5 text-center active:opacity-60">
      <MenuIconBox icon={icon} active={active} count={count} countLabel={countLabel} />
      <span className={cn('w-full text-xs leading-tight text-balance', active && 'font-semibold')}>{label}</span>
    </Link>
  );
}
