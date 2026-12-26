'use client';
import { Briefcase, Building2, ChevronRight, House, Package, Settings, Users, Wallet, Wrench, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { usePathname } from 'next/navigation';
import { Dialog as D } from 'radix-ui';
import { useLayoutEffect, useRef, useState, type Ref } from 'react';
import { cn } from '@/lib/cn';
import { useIsCustomer } from '@/lib/session';
import { useVisibleArea } from '@/lib/viewport';
import { keepOpenOnToast } from '@/lib/toast-touch';
import { FavoritePicker, MenuFavorites, useMenuFavorites } from './menu-favorites';
import { MenuTile } from './menu-tile';
import type { ResolvedItem } from './nav';
import { BottomSearchBar, SearchResults, useSearchBox } from './search/search-box';
import { activeHref, CountBadge, useSideNav } from './side-nav';

/** menu: olağan; edit: Sık kullandıklarım düzenleniyor; pick: eklenecek sayfa seçiliyor. */
type MenuView = 'menu' | 'edit' | 'pick';

/** Alt sekme çubuğunun yüksekliği (panel-shell --tabbar-h ile aynı); menü bu çizgide biter. */
const TAB_BOTTOM = 'bottom-[calc(4rem+var(--tabbar-safe))]';

/**
 * Telefonun tam ekran menüsü (Cenk 26.12.2026): üst çubuk ile alt sekme çubuğu arasını kenardan kenara doldurur; ikisi de
 * görünür kalır, alttaki "Menü" düğmesi kapatır. Üstte kişinin kendi seçtiği "Sık kullandıklarım" simgeleri, altında yalnız
 * adı yazan bölümler vardır; bölüme dokununca sayfaları simge olarak açılır. Profil ve Çıkış üst çubuktaki kişi menüsündedir.
 * En altta, parmağın altında genel arama: dokununca ekran karartılır, sonuçlar üstte kategorilere ayrılır. Aynı kutu
 * yerinde kalır (iPhone'da klavye kapanıp açılmaz); pencere klavyenin üstündeki görünür alana oturur.
 */
export function PhoneMenu({ ref, tabBar, onNavigate }: { /** Radix kapanış animasyonunu bu düğümden izler. */ ref?: Ref<HTMLDivElement>; tabBar: boolean; onNavigate: () => void }) {
  const t = useTranslations('nav');
  const tc = useTranslations('common');
  const isCustomer = useIsCustomer();
  const box = useSearchBox(onNavigate);
  const [searching, setSearching] = useState(false);
  const [view, setView] = useState<MenuView>('menu');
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
        if (!searching && view === 'menu') return;
        e.preventDefault();
        if (searching) stop();
        else setView(view === 'pick' ? 'edit' : 'menu');
      }}
      // Alt çubuktaki düğmeler kendi işini yapar (Menü kapatır, sekme gider); burada ayrıca kapatılmaz.
      onInteractOutside={keepOpenOnToast}
      onPointerDownOutside={(e) => {
        if ((e.target as Element | null)?.closest?.('[data-tabbar]')) e.preventDefault();
      }}
      style={searching && area ? { top: area.top, height: area.height, bottom: 'auto' } : undefined}
      className={cn(
        'fixed inset-x-0 flex flex-col bg-surface text-ink outline-none dark:bg-night',
        searching ? cn('top-0 bottom-0 z-[70] pt-[env(safe-area-inset-top)]', !area?.keyboard && 'pb-[env(safe-area-inset-bottom)]') : cn('quick-sheet top-[calc(4rem+env(safe-area-inset-top))] z-50', tabBar ? TAB_BOTTOM : 'bottom-0 pb-[env(safe-area-inset-bottom)]'),
      )}
    >
      <D.Title className="sr-only">{t('main')}</D.Title>
      <D.Close className="sr-only">{tc('close')}</D.Close>
      {searching ? <SearchResults box={box} phone /> : <MenuBody onNavigate={onNavigate} view={view} setView={setView} />}
      {!isCustomer && view === 'menu' && <BottomSearchBar box={box} on={searching} onStart={() => setSearching(true)} onCancel={stop} />}
    </D.Content>
  );
}

/** Bölüm simgeleri (yalnız telefonda; bilgisayardaki yan menüde bölüm başlığı yazıdır). */
const GROUP_ICON: Record<string, LucideIcon> = { general: House, admin: Briefcase, field: Wrench, customers: Building2, finance: Wallet, stock: Package, staff: Users, settings: Settings };

/** Bölüm satırı en az 40, en çok 52 px; 44'ün altına düşecekse önce simgeler küçülür. */
const ROW = { min: 40, tight: 44, max: 52 };

/**
 * Bölümler kapalıyken menü kaydırmadan tek ekrana sığar, Ayarlar yarım kalmaz (Cenk 26.12.2026): satır yüksekliği
 * simgelerden kalan yere bölünür. Düzenlerken ölçü değişmez (satırlar zıplamasın).
 */
function useFitRows(groups: number, favorites: number, editing: boolean) {
  const nav = useRef<HTMLElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ row: 48, compact: false });
  useLayoutEffect(() => {
    if (editing || !nav.current || !top.current) return;
    const measure = () => {
      const free = nav.current!.clientHeight;
      const lines = Math.max(1, Math.ceil(favorites / 4));
      // Simgelerin olağan boydaki yeri: başlık 48, satır 73, satır arası 16 px.
      const compact = (free - (48 + lines * 73 + (lines - 1) * 16)) / groups < ROW.tight + 2;
      const row = Math.min(ROW.max, Math.max(ROW.min, Math.floor((free - top.current!.offsetHeight) / groups) - 1));
      setFit((f) => (f.row === row && f.compact === compact ? f : { row, compact }));
    };
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(nav.current);
    seen.observe(top.current);
    return () => seen.disconnect();
  }, [groups, favorites, editing]);
  return { nav, top, ...fit };
}

function MenuBody({ onNavigate, view, setView }: { onNavigate: () => void; view: MenuView; setView: (v: MenuView) => void }) {
  const t = useTranslations('nav');
  const pathname = usePathname();
  const { menu, isActive, activeGroup, countOf } = useSideNav();
  const fav = useMenuFavorites();
  const [open, setOpen] = useState<string | null>(null);
  const items = menu.groups.flatMap((g) => g.items);
  const fit = useFitRows(menu.groups.length, fav.items.length, view !== 'menu');
  const currentHref = activeHref(pathname, [...items.flatMap((i) => i.hrefs), ...fav.items.map((p) => p.href)]);

  const grid = (list: ResolvedItem[], cols: string) => (
    <ul className={cn('grid gap-x-2', cols)}>
      {list.map((i) => {
        const n = countOf(i);
        return (
          <li key={i.item.href} className="min-w-0">
            <MenuTile href={i.href} icon={i.item.icon} label={t(i.key)} active={isActive(i)} count={n} countLabel={i.item.href === '/portal/messages' ? t('unreadCount', { count: n }) : t('openCount', { count: n })} onClick={onNavigate} />
          </li>
        );
      })}
    </ul>
  );
  // Teknisyenin düz listesi ve müşteri menüsü bölümsüzdür: bütün sayfalar tek simge ekranında durur.
  if (menu.flat || menu.groups.length === 1)
    return (
      <nav className="sidebar-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5" aria-label={t('main')}>
        {grid(menu.groups.flatMap((g) => g.items), 'grid-cols-3 gap-y-5')}
      </nav>
    );
  if (view === 'pick') return <FavoritePicker fav={fav} onClose={() => setView('edit')} />;
  const editing = view === 'edit';
  return (
    <nav ref={fit.nav} data-compact={fit.compact || undefined} style={{ ['--menu-row' as string]: `${fit.row}px` }} className="sidebar-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-4" aria-label={t('main')}>
      <div ref={fit.top} className="pb-3">
        <MenuFavorites
          fav={fav}
          editing={editing}
          onEdit={(on) => setView(on ? 'edit' : 'menu')}
          onAdd={() => setView('pick')}
          currentHref={currentHref}
          countOf={(href) => items.filter((i) => i.href === href).reduce((n, i) => n + countOf(i), 0)}
          onNavigate={onNavigate}
        />
      </div>
      {/* Düzenlerken alttaki bölümler solar: yanlışlıkla sayfa açılmasın. */}
      <ul inert={editing} className={cn('border-t border-line transition-opacity', editing && 'opacity-40')}>
        {menu.groups.map((g) => {
          const Icon = GROUP_ICON[g.key] ?? House;
          const expanded = open === g.key;
          const listId = `phone-nav-${g.key}`;
          const waiting = g.items.reduce((n, i) => n + countOf(i), 0);
          return (
            <li key={g.key} className="border-b border-line last:border-b-0">
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={listId}
                onClick={(e) => {
                  setOpen(expanded ? null : g.key);
                  // Alttaki bölüm açılınca içindekiler ekranın dışında kalmasın.
                  const row = e.currentTarget.parentElement;
                  if (!expanded) setTimeout(() => row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 220);
                }}
                className="flex h-(--menu-row) w-full items-center gap-3 text-start active:bg-canvas"
              >
                <Icon className="size-5 shrink-0 text-brand" aria-hidden />
                <span className={cn('flex-1 text-base', g.key === activeGroup && 'font-semibold')}>{t(`group.${g.key}`)}</span>
                {!expanded && waiting > 0 && (
                  <span className="flex shrink-0">
                    <CountBadge n={waiting} label={t('openCount', { count: waiting })} />
                  </span>
                )}
                <ChevronRight aria-hidden className={cn('size-4 shrink-0 text-muted transition-transform duration-200', expanded && 'rotate-90')} />
              </button>
              <div id={listId} inert={!expanded} className={cn('grid transition-[grid-template-rows,visibility] duration-200 ease-out', expanded ? 'visible grid-rows-[1fr]' : 'invisible grid-rows-[0fr]')}>
                <div className="min-h-0 overflow-hidden">
                  <div className="pt-2 pb-4">{grid(g.items, 'grid-cols-4 gap-y-4')}</div>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
