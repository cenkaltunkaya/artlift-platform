'use client';
import { Bell, ChevronDown, LogOut, UserRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Dialog as D } from 'radix-ui';
import { useState, type ReactNode, type Ref } from 'react';
import { cn } from '@/lib/cn';
import { useIsCustomer } from '@/lib/session';
import { useVisibleArea } from '@/lib/viewport';
import type { ResolvedItem } from './nav';
import { BottomSearchBar, SearchResults, useSearchBox } from './search/search-box';
import { MenuProto } from "./menu-proto";
import { CountBadge, useSideNav } from './side-nav';

/** Alt sekme çubuğunun yüksekliği (panel-shell --tabbar-h ile aynı); menü bu çizgide biter. */
const TAB_BOTTOM = 'bottom-[calc(4rem+env(safe-area-inset-bottom))]';

/**
 * Telefonun tam ekran menüsü (Cenk 26.12.2026): üst çubuk ile alt sekme çubuğu arasını kenardan kenara doldurur; ikisi de
 * görünür kalır, alttaki "Menü" düğmesi kapatır. Maddeler iki sütunda durduğu için menünün tamamı kaydırmadan görünür.
 * En altta, parmağın altında genel arama: dokununca ekran karartılır, sonuçlar üstte kategorilere ayrılır. Aynı kutu
 * yerinde kalır (iPhone'da klavye kapanıp açılmaz); pencere klavyenin üstündeki görünür alana oturur.
 */
export function PhoneMenu({ ref, tabBar, onNavigate, onLogout }: { /** Radix kapanış animasyonunu bu düğümden izler. */ ref?: Ref<HTMLDivElement>; tabBar: boolean; onNavigate: () => void; onLogout: () => void }) {
  const t = useTranslations('nav');
  const tc = useTranslations('common');
  const isCustomer = useIsCustomer();
  const box = useSearchBox(onNavigate);
  const [searching, setSearching] = useState(false);
  const area = useVisibleArea(searching);
  const stop = () => {
    setSearching(false);
    box.setText('');
    (document.activeElement as HTMLElement | null)?.blur();
  };
  return (
    <D.Content
      ref={ref}
      data-testid="phone-menu"
      data-searching={searching || undefined}
      aria-describedby={undefined}
      // Menü açılınca klavye çıkmasın: odak kutuya değil pencerenin kendisine gelir.
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        (e.currentTarget as HTMLElement | null)?.focus();
      }}
      onEscapeKeyDown={(e) => {
        if (!searching) return;
        e.preventDefault();
        stop();
      }}
      // Alt çubuktaki düğmeler kendi işini yapar (Menü kapatır, sekme gider); burada ayrıca kapatılmaz.
      onPointerDownOutside={(e) => {
        if ((e.target as Element | null)?.closest?.('[data-tabbar]')) e.preventDefault();
      }}
      style={searching && area ? { top: area.top, height: area.height, bottom: 'auto' } : undefined}
      className={cn(
        'fixed inset-x-0 flex flex-col bg-surface text-ink outline-none dark:bg-night',
        searching ? cn('top-0 bottom-0 z-[70] pt-[env(safe-area-inset-top)]', !area?.keyboard && 'pb-[env(safe-area-inset-bottom)]') : cn('quick-sheet top-16 z-50', tabBar ? TAB_BOTTOM : 'bottom-0 pb-[env(safe-area-inset-bottom)]'),
      )}
    >
      <D.Title className="sr-only">{t('main')}</D.Title>
      <D.Close className="sr-only">{tc('close')}</D.Close>
      {searching ? <SearchResults box={box} phone /> : (localStorage.getItem('proto') === 'O' ? <MenuBody onNavigate={onNavigate} onLogout={onLogout} /> : <MenuProto onNavigate={onNavigate} />)}
      {!isCustomer && <BottomSearchBar box={box} on={searching} onStart={() => setSearching(true)} onCancel={stop} />}
    </D.Content>
  );
}

function MenuBody({ onNavigate, onLogout }: { onNavigate: () => void; onLogout: () => void }) {
  const t = useTranslations('nav');
  const tAuth = useTranslations('auth');
  const pathname = usePathname();
  const { menu, isActive, open, toggle, isOpen, countOf } = useSideNav();

  const grid = (items: ResolvedItem[]) => (
    <ul className="grid grid-cols-2 gap-1.5">
      {items.map((i) => {
        const active = isActive(i);
        const n = countOf(i);
        return (
          <li key={i.item.href} className="min-w-0">
            <Link
              href={i.href}
              prefetch={false}
              onClick={onNavigate}
              aria-current={active ? 'page' : undefined}
              className={cn('flex h-full min-h-12 items-center gap-2.5 rounded-xl px-3 py-1.5 text-sm leading-tight', active ? 'bg-brand font-medium text-on-brand' : 'bg-canvas text-ink active:bg-line dark:bg-surface')}
            >
              <i.item.icon className="size-5 shrink-0" aria-hidden />
              <span className="min-w-0">{t(i.key)}</span>
              <CountBadge n={n} label={i.item.href === '/portal/messages' ? t('unreadCount', { count: n }) : t('openCount', { count: n })} />
            </Link>
          </li>
        );
      })}
    </ul>
  );

  return (
    <nav className="sidebar-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pt-3 pb-3" aria-label={t('main')}>
      {menu.groups.map((g) => {
        // Yan menüyle aynı kural: Genel, müşteri menüsü ve teknisyenin düz listesi katlanmaz.
        const collapsible = g.items.length > 1 && !['portal', 'general', 'flat'].includes(g.key);
        if (g.key === 'flat') return <div key={g.key}>{grid(g.items)}</div>;
        if (!collapsible)
          return (
            <div key={g.key} className="mb-2">
              <p className={g.key === 'general' || g.key === 'portal' ? 'sr-only' : 'px-1 pt-2 pb-1.5 text-note text-muted'}>{t(`group.${g.key}`)}</p>
              {grid(g.items)}
            </div>
          );
        const expanded = isOpen(open, g.key);
        const listId = `phone-nav-${g.key}`;
        const waiting = g.items.reduce((n, i) => n + countOf(i), 0);
        return (
          <div key={g.key} className="border-t border-line">
            <button type="button" onClick={() => toggle(g.key)} aria-expanded={expanded} aria-controls={listId} className="flex h-12 w-full items-center gap-3 px-1 text-start active:bg-canvas">
              <span className="shrink-0 text-base font-medium">{t(`group.${g.key}`)}</span>
              {/* Kapalı grubun içinde ne olduğu açmadan görünür. */}
              <span aria-hidden className="min-w-0 flex-1 truncate text-end text-note text-muted">
                {!expanded && g.items.map((i) => t(i.key)).join(', ')}
              </span>
              {!expanded && waiting > 0 && (
                <span className="flex shrink-0">
                  <CountBadge n={waiting} label={t('openCount', { count: waiting })} />
                </span>
              )}
              <ChevronDown aria-hidden className={cn('size-4 shrink-0 text-muted transition-transform duration-200', expanded && 'rotate-180')} />
            </button>
            <div id={listId} inert={!expanded} className={cn('grid transition-[grid-template-rows,visibility] duration-200 ease-out', expanded ? 'visible grid-rows-[1fr]' : 'invisible grid-rows-[0fr]')}>
              <div className="min-h-0 overflow-hidden">
                <div className="pb-3">{grid(g.items)}</div>
              </div>
            </div>
          </div>
        );
      })}
      <ul className="mt-1 grid grid-cols-3 gap-1.5 border-t border-line pt-3">
        <Personal href="/profile" current={pathname === '/profile'} onClick={onNavigate} icon={<UserRound />} label={t('profile')} />
        <Personal href="/profile/notifications" current={pathname === '/profile/notifications'} onClick={onNavigate} icon={<Bell />} label={t('notificationPrefs')} />
        <Personal onClick={onLogout} icon={<LogOut />} label={tAuth('logout')} />
      </ul>
    </nav>
  );
}

function Personal({ href, current = false, onClick, icon, label }: { href?: string; current?: boolean; onClick: () => void; icon: ReactNode; label: string }) {
  const cls = cn('flex h-full min-h-14 w-full flex-col items-center justify-center gap-1 rounded-xl px-1.5 py-2 text-center text-xs leading-tight [&>svg]:size-5', current ? 'bg-brand font-medium text-on-brand' : 'text-muted active:bg-canvas');
  return (
    <li className="min-w-0">
      {href ? (
        <Link href={href} prefetch={false} onClick={onClick} aria-current={current ? 'page' : undefined} className={cls}>
          {icon}
          {label}
        </Link>
      ) : (
        <button type="button" onClick={onClick} className={cls}>
          {icon}
          {label}
        </button>
      )}
    </li>
  );
}
