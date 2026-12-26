'use client';
import { Briefcase, Building2, ChevronLeft, ChevronRight, House, Package, Settings, Users, Wallet, Wrench, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { cn } from '@/lib/cn';
import type { ResolvedItem } from './nav';
import { CountBadge, useSideNav } from './side-nav';

const ICON: Record<string, LucideIcon> = { general: House, admin: Briefcase, field: Wrench, customers: Building2, finance: Wallet, stock: Package, staff: Users, settings: Settings };
const FAV = ['/', '/faults', '/maintenance', '/staff/approvals', '/customers', '/quotes', '/elevators', '/me'];
const scroller = 'sidebar-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain';

export function MenuProto({ onNavigate }: { onNavigate: () => void }) {
  const v = typeof localStorage === 'undefined' ? 'B' : (localStorage.getItem('proto') ?? 'B');
  const t = useTranslations('nav');
  const nav = useSideNav();
  const { menu, isActive, activeGroup, countOf } = nav;
  const [sel, setSel] = useState<string | null>(v === 'B' ? (activeGroup ?? menu.groups[0]!.key) : null);
  const waiting = (items: ResolvedItem[]) => items.reduce((n, i) => n + countOf(i), 0);
  const badge = (n: number, small = false) => n > 0 && <span className={cn(small ? 'absolute start-4 -top-2.5' : 'absolute -end-2.5 -top-1.5', 'ring-2 ring-surface rounded-full dark:ring-night')}><CountBadge n={n} label={t('openCount', { count: n })} /></span>;

  // Simge karosu: üstte simge, altta ad
  const icons = (items: ResolvedItem[], cols: string, box = 'size-13') => (
    <ul className={cn('grid gap-x-2 gap-y-4', cols)}>
      {items.map((i) => {
        const on = isActive(i);
        return (
          <li key={i.item.href} className="min-w-0">
            <Link href={i.href} prefetch={false} onClick={onNavigate} aria-current={on ? 'page' : undefined} className="flex flex-col items-center gap-1.5 text-center active:opacity-60">
              <span className={cn('relative flex items-center justify-center rounded-2xl', box, on ? 'bg-brand text-on-brand' : 'bg-brand-soft text-brand')}>
                <i.item.icon className="size-6" aria-hidden />
                {badge(countOf(i))}
              </span>
              <span className={cn('w-full text-xs leading-tight text-balance', on && 'font-semibold')}>{t(i.key)}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
  if (menu.groups.length === 1 || menu.flat) return <nav className={cn(scroller, 'px-4 py-6')} aria-label={t('main')}>{icons(menu.groups[0]!.items, 'grid-cols-3 gap-y-6', 'size-15')}</nav>;
  const cur = menu.groups.find((g) => g.key === sel);

  if (v === 'A') {
    if (!cur)
      return (
        <nav className={cn(scroller, 'p-4')} aria-label={t('main')}>
          <ul className="grid h-full auto-rows-fr grid-cols-2 gap-3">
            {menu.groups.map((g) => {
              const I = ICON[g.key]!;
              return (
                <li key={g.key}>
                  <button type="button" onClick={() => setSel(g.key)} className={cn('flex h-full min-h-22 w-full flex-col items-start justify-between rounded-2xl p-4 text-start', g.key === activeGroup ? 'bg-brand text-on-brand' : 'bg-canvas active:bg-line dark:bg-surface')}>
                    <span className="relative"><I className={cn('size-7', g.key !== activeGroup && 'text-brand')} aria-hidden />{badge(waiting(g.items), true)}</span>
                    <span className="text-base font-semibold">{t(`group.${g.key}`)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
      );
    return (
      <nav className={cn(scroller, 'px-4 pb-4')} aria-label={t('main')}>
        <button type="button" onClick={() => setSel(null)} className="mb-3 flex h-14 items-center gap-1 text-lg font-semibold"><ChevronLeft className="-ms-1.5 size-6 text-brand" aria-hidden />{t(`group.${cur.key}`)}</button>
        {icons(cur.items, 'grid-cols-3 gap-y-6', 'size-16')}
      </nav>
    );
  }

  if (v === 'B')
    return (
      <nav className="flex min-h-0 flex-1" aria-label={t('main')}>
        <ul className="sidebar-scroll flex w-24 shrink-0 flex-col overflow-y-auto overscroll-contain border-e border-line bg-canvas dark:bg-night">
          {menu.groups.map((g) => {
            const I = ICON[g.key]!;
            const on = g.key === sel;
            return (
              <li key={g.key} className="min-h-14 flex-1">
                <button type="button" onClick={() => setSel(g.key)} aria-pressed={on} className={cn('relative flex h-full w-full flex-col items-center justify-center gap-1 text-xs', on ? 'bg-surface font-semibold text-brand' : 'text-muted')}>
                  {on && <span className="absolute inset-y-2 start-0 w-1 rounded-e-full bg-brand" />}
                  <span className="relative"><I className="size-5.5" aria-hidden />{badge(waiting(g.items), true)}</span>
                  {t(`group.${g.key}`)}
                </button>
              </li>
            );
          })}
        </ul>
        <div className={cn(scroller, 'px-3 pt-5 pb-3 dark:bg-surface')}>{cur && icons(cur.items, 'grid-cols-2 gap-y-5', 'size-15')}</div>
      </nav>
    );

  // C: sık kullanılanlar + yalın bölüm listesi
  const all = menu.groups.flatMap((g) => g.items);
  const fav = FAV.map((h) => all.find((i) => i.href === h)).filter((x): x is ResolvedItem => !!x);
  return (
    <nav className={cn(scroller, 'px-4 pt-4 pb-2')} aria-label={t('main')}>
      {icons(fav, 'grid-cols-4')}
      <ul className="mt-4 border-t border-line">
        {menu.groups.map((g) => {
          const I = ICON[g.key]!;
          const on = g.key === sel;
          return (
            <li key={g.key} className="border-b border-line last:border-0">
              <button type="button" aria-expanded={on} onClick={() => setSel(on ? null : g.key)} className="flex h-12 w-full items-center gap-3 text-start text-base">
                <I className="size-5 text-brand" aria-hidden />
                <span className="flex-1">{t(`group.${g.key}`)}</span>
                <CountBadge n={waiting(g.items)} label="" />
                <ChevronRight className={cn('size-4 text-muted transition-transform', on && 'rotate-90')} aria-hidden />
              </button>
              {on && <div className="pt-1 pb-4">{icons(g.items, 'grid-cols-4')}</div>}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
