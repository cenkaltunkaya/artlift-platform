'use client';
import { Dialog as D } from 'radix-ui';
import { Bell, MessagesSquare, ChevronDown, Eye, ChevronLeft, FileText, HandCoins, UserCheck, Wallet, LayoutDashboard, Lock, LogOut, Menu as MenuIcon, MonitorSmartphone, Moon, Sun, Truck, UserRound, Wrench, X } from 'lucide-react';
import { FaultIcon, MaintenanceIcon, MyWorkIcon } from '@/components/icons';
import type { Permission } from '@artlift/shared';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Fragment, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { useBrandColor } from '@/lib/brand';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, post } from '@/lib/api';
import { unprocessedCountKey, type UnprocessedPage } from '@/lib/field-unprocessed';
import { useApprovalInbox } from '@/lib/approval-inbox';
import { useConversationSummary } from '@/lib/conversations';
import { usePortalInboxCount } from '@/lib/portal-inbox';
import { cn } from '@/lib/cn';
import { fullName } from '@/lib/format';
import { Avatar } from './ui/avatar';
import { useCan, useIsCustomer, useMe } from '@/lib/session';
import { RecordSplit, useRecordSplit } from './record-split';
import { SavedViewScope } from './saved-views';
import { BrandLogo } from './ui/brand-logo';
import { GlobalSearch } from './global-search';
import { useLocaleSync } from './locale-switcher';
import { ALL_PAGES, APPROVAL_PERMS, buildMenu, FLAT_HIDDEN, type NavItem, type ResolvedItem } from './nav';
import { NotificationBell } from './notification-bell';
import { PartRequestAlert } from './part-requests/office';
import { OfflineWarm } from './offline-boot';
import { PendingNotice, PendingSync } from './pending-ops';
import { clearOfflineData } from '@/lib/offline';
import { flushAllPending, pendingOps, usePendingOps } from '@/lib/pending-ops';
import { claimDevice } from '@/lib/device-user';
import { useBranding } from '@/components/auth-shell';
import { removePushOnLogout, syncPushOnOpen } from '@/lib/push';
import { QuickCreateButton, QuickCreateTab, useQuickCreate } from './quick-create';
import { EmptyState } from './ui/misc';
import { stopViewAs, ViewAsBanner, ViewAsDialog } from './view-as';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuTrigger } from './ui/menu';
import { useTheme, type ThemePref } from '@/lib/theme';
import { BackNavProvider, useBackClose, useBackNav, useBackTarget, type BackTarget } from '@/lib/back-nav';
import { useEdgeSwipeBack } from '@/lib/no-swipe-nav';
import { useScrollRestore } from '@/lib/scroll-restore';
import { useTabBarHidden } from '@/lib/immersive';

function matches(pathname: string, href: string) {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}

/** Menüde yalnızca en uzun eşleşen bağlantı seçili görünür (/field/faults açıkken /field seçili olmaz). */
function activeHref(pathname: string, hrefs: string[]) {
  return hrefs.filter((h) => matches(pathname, h)).sort((a, b) => b.length - a.length)[0];
}

/**
 * Alt çubukta/kenar şeridinde seçili sekme. "Bakımlar" (/field) yalnız bakım ekranlarında yanar: tahsilat, iş emri,
 * denetim ve arıza ekranları da /field altında ama ayrı bölümlerdir (denetim 24.12.2026, ekran-telefon-08).
 */
const FIELD_OTHER = ['/field/payments', '/field/work-orders', '/field/inspections', '/field/faults'];
function tabHref(pathname: string, hrefs: string[]) {
  const href = activeHref(pathname, hrefs);
  return href === '/field' && FIELD_OTHER.some((p) => matches(pathname, p)) ? undefined : href;
}

/**
 * Seçili sekme. Ana sekme alt adresleri de kapsıyorsa (portal: /portal) yalnız kendi sayfasında ve `also` sayfalarında
 * yanar: Belgelerim, Karne, Aylık özet gibi alt çubukta olmayan sayfalarda hiçbir sekme işaretlenmez (ekran-portal-17).
 */
function currentTab(pathname: string, tabs: { href: string; also?: string[] }[], direct: string | undefined, home: string | undefined) {
  if (direct && direct !== home) return direct;
  const also = tabs.find((x) => x.also?.some((a) => matches(pathname, a)))?.href;
  return also ?? (direct === home && pathname !== home ? undefined : direct);
}

const NAV_OPEN_KEY = 'artlift.nav.open';

const SUBPAGE_PERMISSIONS: Record<string, Permission> = {
  '/faults/new': 'fault.open',
  // Kullanıcı denemesi: yetkisi olmayan form doldurduktan sonra değil, açarken "yetkiniz yok" görsün.
  '/stock/materials/new': 'stock.manage',
  '/stock/materials/import': 'stock.manage',
  '/stock/materials/prices': 'stock.manage',
  '/stock/movements/new': 'stock.move',
  '/stock/purchase-orders/new': 'stock.manage',
  '/stock/materials/labels': 'stock.manage',
};

/** Menüdeki sayı rozetleri (yalnız ilgili izni olana sorulur; sunucu ayrıca denetler). */
function useNavCounts(): Record<NonNullable<NavItem['count']>, number> {
  // İşlenemeyen saha kaydı sayısı Onaylar kutusunun sorgusundan gelir (tek istek; hata avı H10).
  const inbox = useApprovalInbox({ defer: true });
  const portalMessages = usePortalInboxCount();
  const conversations = useConversationSummary();
  // Bekleyen işlemler: sunucudan değil, bu telefondaki kuyruklardan sayılır.
  const pendingOps = usePendingOps().length;
  return { fieldUnprocessed: inbox.counts.unprocessed, approvals: inbox.total, portalMessages, customerMessages: conversations.data?.unread ?? 0, pendingOps };
}

function CountBadge({ n, label }: { n: number; label: string }) {
  if (!n) return null;
  return (
    <span className="ms-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-danger px-1.5 text-xs font-semibold text-white tabular-nums">
      <span aria-hidden>{n > 99 ? '99+' : n}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

function SidebarContent({ onNavigate, onLogout }: { onNavigate?: () => void; onLogout?: () => void }) {
  const t = useTranslations('nav');
  const tAuth = useTranslations('auth');
  const me = useMe();
  const can = useCan();
  const isCustomer = useIsCustomer();
  const pathname = usePathname();
  const menu = buildMenu(can, isCustomer);
  // Seçili madde: adresi (ya da birleşen sayfalarından biri) en uzun eşleşen madde (/field/faults açıkken /field seçili olmaz).
  const current = activeHref(pathname, menu.groups.flatMap((g) => g.items.flatMap((i) => i.hrefs)));
  const isActive = (i: ResolvedItem) => !!current && i.hrefs.includes(current);
  const activeGroup = menu.flat ? undefined : menu.groups.find((g) => g.items.some(isActive))?.key;
  const groupKeys = menu.groups.map((g) => g.key).join(',');
  // Gruplar açılıp kapanır; seçim tarayıcıda hatırlanır. Bulunulan sayfanın grubu her zaman açık gelir.
  const [open, setOpen] = useState<Record<string, boolean>>({});
  useEffect(() => {
    let saved: Record<string, boolean> = {};
    try {
      saved = JSON.parse(localStorage.getItem(NAV_OPEN_KEY) ?? '{}') as Record<string, boolean>;
    } catch {
      /* bozuk kayıt: varsayılana dön */
    }
    // 18.12 Cenk: bir grup açılınca diğerleri kapanır (akordeon). Aynı anda en çok bir grup açık kalır:
    // bulunulan sayfanın grubu, yoksa hatırlanan açık grup.
    const keys = groupKeys.split(',');
    const keep = activeGroup ?? keys.find((k) => saved[k]);
    setOpen(Object.fromEntries(keys.map((k) => [k, k === keep])));
  }, [activeGroup, groupKeys]);
  const toggle = (key: string) =>
    setOpen((o) => {
      const next = isOpen(o, key) ? { ...o, [key]: false } : Object.fromEntries(menu.groups.map((g) => [g.key, g.key === key]));
      try {
        localStorage.setItem(NAV_OPEN_KEY, JSON.stringify(next));
      } catch {
        /* gizli sekme vb.: yalnızca bu oturumda hatırlanır */
      }
      return next;
    });
  const isOpen = (o: Record<string, boolean>, key: string) => o[key] ?? key === activeGroup;
  const counts = useNavCounts();
  const countOf = (i: ResolvedItem) => (i.item.count ? counts[i.item.count] : 0);
  const rowClass = (active: boolean) =>
    cn(
      'relative flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-sm transition-colors',
      // Telefon çekmecesinde dokunma alanı büyük (tek elle kullanım).
      onNavigate && 'h-11',
      active ? 'bg-brand font-medium text-on-brand shadow-sm shadow-black/20' : 'text-white/65 hover:bg-white/5 hover:text-white',
    );
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-16 shrink-0 items-center px-5">
        {/* Firmanın yüklediği logo; yoksa hazır logo (marka-03). */}
        <BrandLogo logoUrl={me.tenant.logoUrl} name={me.tenant.name} surface="dark" size="md" />
      </div>
      <nav className="sidebar-scroll flex-1 overflow-y-auto px-3 py-2" aria-label={t('main')}>
        {menu.groups.map((g) => {
          const items = g.items;
          // Genel grup (Ana sayfa, Onaylar, Benim işlerim), müşteri menüsü ve teknisyenin düz listesi katlanmaz.
          const collapsible = items.length > 1 && g.key !== 'portal' && g.key !== 'general' && g.key !== 'flat';
          const expanded = !collapsible || isOpen(open, g.key);
          const listId = `nav-group-${g.key}`;
          const list = (
            <ul className="flex flex-col gap-0.5 pb-3">
              {items.map((i) => {
                const active = isActive(i);
                return (
                  <li key={i.item.href}>
                    {/* Ön yükleme kapalı (hiz-erisilebilirlik-06): sayfalar dinamik olduğundan kazandırmıyor, her açılışta menü
                        bağlantısı başına bir istek daha gidiyordu (ofiste 30-50 istek). */}
                    <Link href={i.href} prefetch={false} onClick={onNavigate} aria-current={active ? 'page' : undefined} className={rowClass(active)}>
                      <i.item.icon className="size-5 shrink-0" aria-hidden />
                      {t(i.key)}
                      <CountBadge n={countOf(i)} label={i.item.href === '/portal/messages' ? t('unreadCount', { count: countOf(i) }) : t('openCount', { count: countOf(i) })} />
                    </Link>
                  </li>
                );
              })}
            </ul>
          );
          if (g.key === 'flat') return <div key={g.key}>{list}</div>;
          if (!collapsible)
            return (
              <div key={g.key} className="mb-2">
                <p className="px-2.5 pt-1 pb-1.5 text-xs font-semibold tracking-wider text-white/60 uppercase">{t(`group.${g.key}`)}</p>
                {list}
              </div>
            );
          return (
            <div key={g.key} className="mb-1">
              <button
                type="button"
                onClick={() => toggle(g.key)}
                aria-expanded={expanded}
                aria-controls={listId}
                className={cn(
                  'flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-xs font-semibold tracking-wider uppercase transition-colors hover:text-white/85',
                  onNavigate && 'h-10',
                  g.key === activeGroup ? 'text-white/80' : 'text-white/50',
                )}
              >
                <span className="flex-1 text-start">{t(`group.${g.key}`)}</span>
                {!expanded && <CountBadge n={items.reduce((n, i) => n + countOf(i), 0)} label={t('openCount', { count: items.reduce((n, i) => n + countOf(i), 0) })} />}
                {!expanded && g.key === activeGroup && <span aria-hidden className="size-1.5 rounded-full bg-brand" />}
                <ChevronDown aria-hidden className={cn('size-3.5 transition-transform duration-200', !expanded && '-rotate-90')} />
              </button>
              <div
                id={listId}
                inert={!expanded}
                className={cn('grid transition-[grid-template-rows,visibility] duration-200 ease-out motion-reduce:transition-none', expanded ? 'visible grid-rows-[1fr]' : 'invisible grid-rows-[0fr]')}
              >
                <div className="min-h-0 overflow-hidden">{list}</div>
              </div>
            </div>
          );
        })}
        {/* Telefon çekmecesi: Profilim, Bildirim tercihlerim ve Çıkış (masaüstünde sağ üstteki kişi menüsünde). */}
        {onNavigate && onLogout && (
          <ul className="mt-1 flex flex-col gap-0.5 border-t border-white/10 pt-3 pb-3">
            <li>
              <Link href="/profile" onClick={onNavigate} aria-current={pathname === '/profile' ? 'page' : undefined} className={rowClass(pathname === '/profile')}>
                <UserRound className="size-5 shrink-0" aria-hidden />
                {t('profile')}
              </Link>
            </li>
            <li>
              <Link href="/profile/notifications" onClick={onNavigate} aria-current={pathname === '/profile/notifications' ? 'page' : undefined} className={rowClass(pathname === '/profile/notifications')}>
                <Bell className="size-5 shrink-0" aria-hidden />
                {t('notificationPrefs')}
              </Link>
            </li>
            <li>
              <button type="button" onClick={onLogout} className={rowClass(false)}>
                <LogOut className="size-5 shrink-0" aria-hidden />
                {tAuth('logout')}
              </button>
            </li>
          </ul>
        )}
      </nav>
      <div className="border-t border-white/10 px-5 py-4">
        <p className="truncate text-sm font-medium text-white/85">{me.tenant.name}</p>
      </div>
    </div>
  );
}

/** short: dar telefonda (390 px altı) görünen kısa ad; tam ad (label) yine erişilebilir addır. */
type Tab = { href: string; label: string; short?: string; icon: typeof Wrench; also?: string[]; badge?: number; badgeLabel?: string };

// Ar-Ge tur 8 (22.12): "Benim işlerim" 390 px'ten dar ekranda sekmeye sığmaz; orada kısa ad ("İşlerim") gösterilir.
const ROOMY_TABS = '(min-width: 390px)';
const subscribeRoomy = (cb: () => void) => {
  const m = window.matchMedia(ROOMY_TABS);
  m.addEventListener('change', cb);
  return () => m.removeEventListener('change', cb);
};

/**
 * Telefonda alt sekme çubuğu, giren kişinin işine göre değişir (Cenk 17.12):
 * - yetkili/ofis: idari işler (arızalar, teklifler, onaylar),
 * - teknisyen: sahadaki işleri (arızalarım, bakımlarım, stok, ben),
 * - bina yöneticisi / sakin: binaları, teklifleri, onayları, hesabı.
 * Son sekme her zaman Menü'dür; geri kalan her şey oradadır.
 */
export function useMobileTabs(): Tab[] | null {
  const t = useTranslations('nav');
  const can = useCan();
  const isCustomer = useIsCustomer();
  const portalUnread = usePortalInboxCount();
  if (isCustomer) {
    const tabs: (Tab | false)[] = [
      { href: '/portal', label: t('tab.home'), icon: LayoutDashboard, also: ['/portal/elevators'] },
      // 22.12.2026: Mesajlar (duyurular + konuşmalar), okunmamış sayısıyla.
      { href: '/portal/messages', label: t('portalMessages'), icon: MessagesSquare, badge: portalUnread, badgeLabel: t('badgeUnread') },
      can('portal.quote') && { href: '/portal/quotes', label: t('portalQuotes'), icon: FileText },
      can('portal.approve') && { href: '/portal/approvals', label: t('tab.approvals'), icon: UserCheck },
      can('portal.account') && { href: '/portal/account', label: t('portalAccount'), icon: Wallet },
      { href: '/profile', label: t('tab.profile'), icon: UserRound },
    ];
    return tabs.filter((x): x is Tab => !!x).slice(0, 4);
  }
  const office = can('fault.read') || can('quote.read');
  if (office) {
    // Cenk 19.12: Ana sayfa · İşlerim · (+) · Teklifler · Menü. Arızalar ve Onaylar alt çubuktan kalktı (menüde duruyor).
    const tabs: (Tab | false)[] = [
      { href: '/', label: t('tab.home'), icon: LayoutDashboard },
      (can('attendance.record') || can('expense.submit') || can('leave.request')) && { href: '/me', label: t('tab.myWork'), short: t('tab.myWorkShort'), icon: MyWorkIcon },
      can('quote.read') && { href: '/quotes', label: t('quotes'), icon: FileText, also: ['/contracts'] },
    ];
    return tabs.filter((x): x is Tab => !!x);
  }
  if (!(can('fault.claim') || can('maintenance.perform'))) return null;
  const tabs: (Tab | false)[] = [
    { href: '/', label: t('tab.home'), icon: LayoutDashboard },
    can('fault.claim') && { href: '/field/faults', label: t('tab.faults'), icon: FaultIcon },
    can('maintenance.perform') && { href: '/field', label: t('tab.maintenance'), icon: MaintenanceIcon },
    can('stock.read_own') && { href: '/stock/my', label: t('tab.stock'), icon: Truck },
    can('payment.collect') && !can('payment.read') && { href: '/field/payments', label: t('tab.payments'), icon: HandCoins },
    // Aşama 12: "Ben" (günü başlat/bitir, izin, harcama, zimmet...)
    (can('attendance.record') || can('expense.submit')) && { href: '/me', label: t('tab.me'), icon: MyWorkIcon },
  ];
  return tabs.filter((x): x is Tab => !!x).slice(0, 5);
}

/** Portal üst şeridinde firma logosu (yoksa firma adı); ana sayfaya götürür. Geniş ekranda yan menüde zaten var. */
function PortalBrand({ name }: { name: string }) {
  const { data: brand } = useBranding();
  return (
    <Link href="/portal" data-testid="portal-brand" aria-label={name} className="flex h-11 min-w-0 items-center rounded-lg px-1 xl:hidden">
      {brand?.logoUrl ? (
        <BrandLogo logoUrl={brand.logoUrl} name={name} surface="light" size="sm" />
      ) : (
        <span className="truncate text-base font-semibold text-ink">{name}</span>
      )}
    </Link>
  );
}

function MobileTabBar({ tabs, onMenu, onCreate, createOpen = false, menuBadge = 0, menuPending = 0 }: { tabs: Tab[]; onMenu: () => void; onCreate?: () => void; createOpen?: boolean; menuBadge?: number; menuPending?: number }) {
  const t = useTranslations('nav.tab');
  const pathname = usePathname();
  const direct = tabHref(pathname, tabs.map((x) => x.href));
  const home = tabs[0]?.href;
  const current = currentTab(pathname, tabs, direct, home);
  const roomy = useSyncExternalStore(subscribeRoomy, () => window.matchMedia(ROOMY_TABS).matches, () => true);
  return (
    <nav
      aria-label={t('label')}
      // Hızlı oluştur açıkken çubuk sayfanın ve karartmanın üstünde kalır; sayfa "+" düğmesinin arkasından çıkar.
      className={cn('fixed inset-x-0 bottom-0 grid auto-cols-fr grid-flow-col border-t border-white/10 bg-night ps-[max(0.5rem,env(safe-area-inset-left))] pe-[max(0.5rem,env(safe-area-inset-right))] pb-[env(safe-area-inset-bottom)] text-white md:hidden print:hidden', createOpen ? 'pointer-events-auto z-[60]' : 'z-30')}
    >
      {tabs.map((x, i) => {
        const active = x.href === current;
        const short = !roomy && x.short;
        return (
          <Fragment key={x.href}>
          {/* Hızlı oluştur ortada (Cenk 18.12): sekmelerin yarısından sonra. */}
          {onCreate && i === Math.ceil(tabs.length / 2) && <QuickCreateTab open={createOpen} onToggle={onCreate} />}
          <Link
            href={x.href}
            prefetch={false}
            aria-current={active ? 'page' : undefined}
            aria-label={short ? x.label : undefined}
            className={cn(
              'group relative flex h-16 min-w-0 flex-col items-center justify-center gap-1 px-0.5 text-xs leading-tight transition-colors active:bg-white/5',
              active ? 'font-semibold text-white' : 'font-medium text-white/60',
            )}
          >
            {active && !createOpen && <span aria-hidden className="absolute inset-x-3 top-0 h-0.5 rounded-b-full bg-brand" />}
            <span
              className={cn(
                'flex h-8 w-14 items-center justify-center rounded-full transition-[background-color,transform] duration-150 group-active:scale-90',
                active ? 'bg-brand shadow-sm shadow-brand/40' : 'group-active:bg-white/10',
              )}
            >
              <x.icon className="size-6" strokeWidth={active ? 2.25 : 1.75} aria-hidden />
              {!!x.badge && (
                <span className="absolute top-1.5 start-[calc(50%+4px)] min-w-[18px] rounded-full bg-danger px-1 text-center text-xs leading-[18px] font-semibold text-white tabular-nums ring-2 ring-night">
                  {x.badge > 99 ? '99+' : x.badge}
                  <span className="sr-only"> {x.badgeLabel ?? t('badge')}</span>
                </span>
              )}
            </span>
            <span className="max-w-full truncate">{short || x.label}</span>
          </Link>
          </Fragment>
        );
      })}
      {/* Onaylar alt çubuktan kalkınca bekleyen onay sayısı telefonda görünmez olmuştu (Ar-Ge 19.12.2026): Menü'nün rozeti. */}
      <button type="button" onClick={onMenu} className="group relative flex h-16 flex-col items-center justify-center gap-1 text-xs font-medium text-white/60 transition-colors active:bg-white/5">
        <span className="flex h-8 w-14 items-center justify-center rounded-full transition-[background-color,transform] duration-150 group-active:scale-90 group-active:bg-white/10">
          <MenuIcon className="size-6" strokeWidth={1.75} aria-hidden />
          {menuBadge + menuPending > 0 && (
            <span aria-hidden data-testid="menu-badge" className="absolute top-1.5 start-[calc(50%+4px)] min-w-[18px] rounded-full bg-danger px-1 text-center text-xs leading-[18px] font-semibold text-white tabular-nums ring-2 ring-night">
              {menuBadge + menuPending > 99 ? '99+' : menuBadge + menuPending}
            </span>
          )}
        </span>
        {t('menu')}
        {menuBadge > 0 && <span className="sr-only">, {t('menuBadge', { count: menuBadge })}</span>}
        {/* 24.12.2026: telefonda kalan (gönderilmeyi bekleyen) işlemler de Menü rozetinde sayılır. */}
        {menuPending > 0 && <span className="sr-only">, {t('menuPending', { count: menuPending })}</span>}
      </button>
    </nav>
  );
}

/**
 * Tablet (768-1279 px) dar kenar şeridi (denetim 24.12.2026, ekran-tablet-01/02/13): telefondaki alt sekme çubuğunun
 * dikey hali. En üstte "Menü" (tam menüyü çekmece olarak açar), altında kişinin kısa yolları. Dokunma alanları 56 px.
 * Telefonda alt çubuk, 1280 px ve üstünde tam yan menü kullanılır.
 */
function TabletRail({ tabs, onMenu, menuBadge = 0, menuPending = 0, logoUrl, name }: { tabs: Tab[]; onMenu: () => void; menuBadge?: number; menuPending?: number; logoUrl?: string | null; name?: string }) {
  const t = useTranslations('nav.tab');
  const tNav = useTranslations('nav');
  const pathname = usePathname();
  const direct = tabHref(pathname, tabs.map((x) => x.href));
  const home = tabs[0]?.href;
  const current = currentTab(pathname, tabs, direct, home);
  const cell = 'group relative flex min-h-14 w-full flex-col items-center justify-center gap-1 rounded-xl py-1.5 text-center text-xs leading-tight transition-colors';
  const badge = menuBadge + menuPending;
  return (
    <aside data-testid="tablet-rail" data-no-edge-swipe className="fixed inset-y-0 start-0 z-30 hidden w-18 flex-col items-stretch bg-night ps-[env(safe-area-inset-left)] text-white md:flex xl:hidden print:hidden">
      <div className="flex h-16 shrink-0 items-center justify-center">
        {/* Dar şeritte logo küçük ama tam (marka-02): "LI" simgesi yerine firmanın logosu. */}
        <BrandLogo logoUrl={logoUrl} name={name} surface="dark" size="rail" />
      </div>
      <nav aria-label={t('label')} className="sidebar-scroll flex flex-1 flex-col gap-1 overflow-y-auto px-1 py-2">
        <button type="button" onClick={onMenu} aria-label={tNav('openMenu')} className={cn(cell, 'font-medium text-white/70 hover:bg-white/5 hover:text-white active:bg-white/10')}>
          <span className="relative flex h-8 w-12 items-center justify-center">
            <MenuIcon className="size-6" strokeWidth={1.75} aria-hidden />
            {badge > 0 && (
              <span aria-hidden data-testid="rail-menu-badge" className="absolute -top-0.5 start-[calc(50%+4px)] min-w-[18px] rounded-full bg-danger px-1 text-center text-xs leading-[18px] font-semibold text-white tabular-nums ring-2 ring-night">
                {badge > 99 ? '99+' : badge}
              </span>
            )}
          </span>
          <span aria-hidden>{t('menu')}</span>
          {menuBadge > 0 && <span className="sr-only">, {t('menuBadge', { count: menuBadge })}</span>}
          {menuPending > 0 && <span className="sr-only">, {t('menuPending', { count: menuPending })}</span>}
        </button>
        <span aria-hidden className="mx-3 my-1 h-px shrink-0 bg-white/10" />
        {tabs.map((x) => {
          const active = x.href === current;
          return (
            <Link key={x.href} href={x.href} aria-current={active ? 'page' : undefined} aria-label={x.label} className={cn(cell, active ? 'font-semibold text-white' : 'font-medium text-white/60 hover:bg-white/5 hover:text-white active:bg-white/10')}>
              <span className={cn('relative flex h-8 w-12 items-center justify-center rounded-full transition-colors', active && 'bg-brand text-on-brand shadow-sm shadow-brand/40')}>
                <x.icon className="size-6" strokeWidth={active ? 2.25 : 1.75} aria-hidden />
                {!!x.badge && (
                  <span className="absolute -top-0.5 start-[calc(50%+4px)] min-w-[18px] rounded-full bg-danger px-1 text-center text-xs leading-[18px] font-semibold text-white tabular-nums ring-2 ring-night">
                    {x.badge > 99 ? '99+' : x.badge}
                    <span className="sr-only"> {x.badgeLabel ?? t('badge')}</span>
                  </span>
                )}
              </span>
              <span aria-hidden className="line-clamp-2 max-w-full">{x.short ?? x.label}</span>
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}

/**
 * Sayfa içeriğinin en geniş hali. Geniş ekranda içerik ortalanır, kenarlara yayılmaz:
 * saha ekranları telefon düzeninde dar, formlar orta, listeler geniş kalır.
 */
const WIDE_PAGES = new Set(['/faults', '/maintenance', '/elevators', '/customers', '/buildings', '/dispatch', '/calendar', '/account', '/staff', '/staff/performance', '/inspections']);
function pageWidth(pathname: string) {
  // Saha arıza/bakım ayrıntısı tablet ve bilgisayarda iki sütundur (ekran-tablet-10).
  if (/^\/field\/(faults\/)?[0-9a-f-]{36}$/.test(pathname)) return '64rem';
  if (
    pathname === '/field' ||
    pathname.startsWith('/field/') ||
    pathname === '/profile' ||
    pathname === '/settings/quick-menu' ||
    pathname === '/pending' ||
    pathname === '/me' ||
    pathname.startsWith('/me/')
  )
    return '48rem';
  // Teklif formunda toplamlar sağda sabit durur; geniş alan gerekir.
  if (pathname === '/quotes/new') return '80rem';
  if (/\/(new|edit)$/.test(pathname) || pathname.startsWith('/roles/'))
    return '60rem';
  // 24.12.2026 denetim (ekran-masaustu-saha-02): liste ve pano sayfaları geniş ekranın tamamını kullanır (1920'de iki
  // yanda boş bant kalmasın); ayrıntı sayfaları ve formlar okunur genişlikte kalır.
  if (WIDE_PAGES.has(pathname)) return '120rem';
  return '80rem';
}

/**
 * Müşteri tarafı kişinin (yönetici, görevli, sakin) açabileceği sayfalar: portal ve kendi profili. Diğer her adres
 * (personel sayfası /me, saha, izin, ofis ekranları) müşteriye kapalıdır; yeni personel sayfası varsayılan olarak kapalı
 * kalır (gizlilik turu, 19.12.2026). Ana sayfa (/) müşteriyi portala yönlendirir. Sunucu bu uçları zaten reddeder.
 */
// Ar-Ge tur 7: Tüm bildirimler sayfası müşteri tarafına da açık (kendi bildirimleri).
const CUSTOMER_PREFIXES = ['/portal', '/profile', '/notifications'];
function isStaffOnlyPath(pathname: string) {
  if (pathname === '/') return false;
  return !CUSTOMER_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** Telefonda üst çubuktaki "‹ Cariler": gelinen sayfaya döner (yoksa sayfanın sabit üst sayfasına). */
function HeaderBack({ back }: { back: BackTarget }) {
  const target = useBackTarget(back);
  return (
    <Link
      href={target.href}
      onClick={target.onClick}
      data-testid="header-back"
      data-back-link=""
      className="-ms-1 inline-flex h-10 max-w-[45vw] min-w-0 items-center gap-1 rounded-lg ps-1 pe-2.5 text-base font-semibold text-brand active:bg-brand-soft lg:hidden"
    >
      <ChevronLeft className="size-6 shrink-0" aria-hidden />
      <span className="truncate">{target.label}</span>
    </Link>
  );
}

export function PanelShell({ children }: { children: ReactNode }) {
  return (
    <BackNavProvider>
      <Shell>{children}</Shell>
    </BackNavProvider>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const t = useTranslations();
  const back = useBackNav()?.back;
  useScrollRestore();
  const me = useMe();
  const router = useRouter();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  // Telefonun geri tuşu açık menüyü kapatır, sayfadan çıkarmaz (ekran-telefon-02).
  const dismissMenu = useBackClose(open, () => setOpen(false), { clean: true });
  const pathname = usePathname();
  const can = useCan();
  // Sayfa değişince klavye/ekran okuyucu odağı yeni sayfanın başına gelir (hiz-erisilebilirlik-16); yoksa odak
  // tıklanan menü bağlantısında kalır ve yeni sayfa baştan okunmaz. Sayfa odağı kendi alanına aldıysa dokunulmaz.
  const firstPath = useRef(true);
  useEffect(() => {
    if (firstPath.current) {
      firstPath.current = false;
      return;
    }
    const main = document.getElementById('main');
    const active = document.activeElement;
    if (!main || (active && (main.contains(active) || active.closest('[role=dialog]')))) return;
    main.tabIndex = -1;
    main.focus({ preventScroll: true });
  }, [pathname]);
  // Menüde yetkisi olmayan bir sayfa adresle açılırsa boş/dönen ekran yerine açık bir uyarı gösterilir.
  // Asıl yetki kontrolü sunucudadır; bu yalnızca görünüm içindir.
  // Menüden kalkan sayfalar da (Ayarlar içindekiler, saha kopyaları) bu listede durur; izinleri aynen denetlenir.
  const currentHref = activeHref(pathname, ALL_PAGES.map((n) => n.href));
  const currentItem = ALL_PAGES.find((i) => i.href === currentHref);
  // Bazı alt sayfaların izni listeninkinden farklıdır (teknisyen arıza listesini görmez ama arıza açabilir).
  const pagePermission = SUBPAGE_PERMISSIONS[pathname] ?? currentItem?.permission;
  const isCustomerUser = useIsCustomer();
  // Yatay tablet ve bilgisayar: listeden açılan kaydın solunda dar liste durur (ekran-tablet-09).
  const split = useRecordSplit();
  // Müşteri tarafı kişi (yönetici, görevli, sakin) personelin kişisel/saha sayfalarını adresle de açamaz (kullanıcı
  // denemesi: kapıcı /me'de "izin, avans, zimmet" görüyordu). Sunucu bu uçları zaten reddeder.
  // Onaylar sayfası menüdeki kuralla açılır: onay kaynağı izinlerinden biri yoksa (ör. teknisyen) yetki uyarısı (hata avı H9).
  const approvalsBlocked = matches(pathname, '/staff/approvals') && !APPROVAL_PERMS.some((p) => can(p));
  // Ar-Ge tur 8 (22.12): teknisyen (ASSIGNED) cari/asansör listesini açamaz; ayrıntı sayfası (QR) ve arama açık.
  const scopedListBlocked = me.dataScope === 'ASSIGNED' && FLAT_HIDDEN.includes(pathname);
  // ekran-portal-14: müşteri portalında büyük yazı ölçeği (globals.css html[data-portal]).
  useEffect(() => {
    if (!isCustomerUser) return;
    document.documentElement.dataset.portal = '';
    return () => {
      delete document.documentElement.dataset.portal;
    };
  }, [isCustomerUser]);
  const blocked = (!!pagePermission && !can(pagePermission)) || approvalsBlocked || scopedListBlocked || (isCustomerUser && isStaffOnlyPath(pathname));
  const inbox = useApprovalInbox({ defer: true });
  const pendingCount = usePendingOps().length;
  const quick = useQuickCreate();
  const [quickSheet, setQuickSheet] = useState(false);
  // Kapanırken sayfa çubuğun arkasına insin diye çubuk kapanış animasyonu bitene kadar üstte kalır.
  const [quickRaised, setQuickRaised] = useState(false);
  useEffect(() => {
    if (quickSheet) return setQuickRaised(true);
    const id = setTimeout(() => setQuickRaised(false), 220);
    return () => clearTimeout(id);
  }, [quickSheet]);
  // "+" ortaya girince çubuk en çok 6 yuva olsun: 4 sekme + Oluştur + Menü.
  const allTabs = useMobileTabs();
  const mobileTabs = allTabs?.slice(0, quick ? 4 : 5) ?? null;
  useEdgeSwipeBack();
  const hasTabs = !!mobileTabs && mobileTabs.length >= 2;
  // Form doldurulurken (alta sabit Kaydet/Tamamla çubuğu olan sayfa) telefonun alt menü çubuğu çizilmez.
  const tabBarHidden = useTabBarHidden();
  const showTabs = hasTabs && !tabBarHidden;

  const theme = useTheme();
  useLocaleSync();
  const [viewAsOpen, setViewAsOpen] = useState(false);
  useBrandColor(me.tenant.primaryColor);
  const realUserId = me.viewAs?.realUser.id ?? me.user.id;
  // Ortak cihaz: başka biri girdiyse öncekinin kişisel izleri silinir; bildirim kaydı sessizce eşitlenir (web-kod-17/19).
  useEffect(() => {
    claimDevice(realUserId);
    void syncPushOnOpen(realUserId);
  }, [realUserId]);
  const logout = async () => {
    // Bekleyen kayıt varsa önce gönderilmeye çalışılır; gönderilemeyen kalırsa kullanıcıya sorulur (web-kod-17).
    if (pendingOps().length) {
      if (navigator.onLine !== false) await flushAllPending().catch(() => undefined);
      const left = pendingOps().length;
      if (left && !window.confirm(t('pendingOps.logoutPending', { count: left }))) return;
    }
    // Oturum kapanmadan önce: bu cihaza bildirim gelmesin (web-kod-18).
    await removePushOnLogout(realUserId);
    await post('/auth/logout').catch(() => undefined);
    // Ortak telefon: kişiye bağlı çevrimdışı veri önbelleği çıkışta silinir (bekleyen kayıtlar sahibinin adına durur).
    await clearOfflineData();
    qc.clear();
    router.replace('/login');
  };

  return (
    <div className={cn('min-h-dvh md:ps-18 md:[--side-w:4.5rem] xl:ps-64 xl:[--side-w:16rem] print:ps-0', showTabs && 'max-md:[--tabbar-h:calc(4rem+env(safe-area-inset-bottom))]')}>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2">
        {t('common.skipToContent')}
      </a>
      <aside className="fixed inset-y-0 start-0 z-30 hidden w-64 bg-night xl:block print:hidden">
        <SidebarContent />
      </aside>
      <TabletRail tabs={mobileTabs ?? []} onMenu={() => setOpen(true)} menuBadge={inbox.total} menuPending={isCustomerUser ? 0 : pendingCount} logoUrl={me.tenant.logoUrl} name={me.tenant.name} />

      <D.Root open={open} onOpenChange={(o) => (o ? setOpen(true) : dismissMenu())}>
        <D.Portal>
          <D.Overlay className="fixed inset-0 z-40 bg-night/60 xl:hidden" />
          <D.Content className="fixed inset-y-0 start-0 z-50 w-72 max-w-[85vw] bg-night shadow-lg xl:hidden">
            <D.Title className="sr-only">{t('nav.main')}</D.Title>
            <D.Description className="sr-only">{t('nav.main')}</D.Description>
            <D.Close className="absolute end-3 top-4 rounded-md p-1.5 text-white/70 hover:bg-white/10" aria-label={t('common.close')}>
              <X className="size-5" />
            </D.Close>
            <SidebarContent
              onNavigate={() => setOpen(false)}
              onLogout={() => {
                setOpen(false);
                void logout();
              }}
            />
          </D.Content>
        </D.Portal>
      </D.Root>

      <header data-shell-header className="sticky top-0 z-20 flex h-16 print:hidden items-center gap-2 border-b border-line bg-surface/90 px-3 backdrop-blur sm:px-6">
        {back && <HeaderBack back={back} />}
        {/* Telefonda menüyü alt çubuktaki "Menü" açar (Cenk 26.12.2026: sol üstteki üç çizgi aynı işi yapıyordu, parmak da yetişmiyordu).
            Alt çubuğun çizilmediği yerde (sekmesi olmayan kişi, alta sabit Kaydet çubuklu geri düğmesiz sayfa) burada kalır. */}
        {!showTabs && !(back && hasTabs) && (
          <button
            className="inline-flex size-11 items-center justify-center rounded-lg text-ink hover:bg-canvas md:hidden"
            onClick={() => setOpen(true)}
            aria-label={t('nav.openMenu')}
          >
            <MenuIcon className="size-5" />
          </button>
        )}
        {/* ekran-portal-10: müşteri telefonda/tablette hangi firmanın sayfasında olduğunu üst şeritte görür. */}
        {isCustomerUser && <PortalBrand name={me.tenant.name} />}
        {/* Telefonda üst çubukta firma logosu (marka-02): personel hangi firmanın sayfasında olduğunu görür. Geri düğmesi varken yer açmak için gizlenir; tablette logo sol şeritte, bilgisayarda yan menüdedir. */}
        {!back && !isCustomerUser && (
          <Link href="/" aria-label={me.tenant.name} data-testid="topbar-logo" className="flex h-11 min-w-11 shrink-0 items-center px-1 md:hidden">
            <BrandLogo logoUrl={me.tenant.logoUrl} name={me.tenant.name} surface="light" size="sm" />
          </Link>
        )}
        {/* Telefonda büyüteç sağda, bildirimin hemen solunda (Cenk 25.12.2026: ortada boşta duruyordu); tablet ve bilgisayarda arama kutusu solda kalır. */}
        <div className="flex-1 md:hidden" />
        {!isCustomerUser && <GlobalSearch />}
        {quick && <QuickCreateButton data={quick} sheetOpen={quickSheet} setSheetOpen={setQuickSheet} compact={hasTabs} />}
        <div className="hidden flex-1 md:block" />
        <NotificationBell />
        <Menu>
          <MenuTrigger data-testid="user-menu" aria-label={t('nav.userMenu', { name: fullName(me.user) })} className="ms-1 inline-flex h-11 items-center gap-2 rounded-lg ps-1 pe-2 hover:bg-canvas lg:h-10">
            <Avatar user={me.user} tone="brand" />
            <span className="hidden max-w-40 truncate text-sm font-medium sm:block">{fullName(me.user)}</span>
            <ChevronDown className="hidden size-4 text-muted sm:block" aria-hidden />
          </MenuTrigger>
          <MenuContent>
            <MenuLabel>
              <span className="block text-sm font-medium text-ink">{fullName(me.user)}</span>
              <span className="block">{me.roles.map((r) => r.name).join(', ')}</span>
            </MenuLabel>
            <MenuSeparator />
            <MenuItem icon={<UserRound />} onSelect={() => router.push('/profile')}>
              {t('nav.profile')}
            </MenuItem>
            <MenuItem icon={<Bell />} onSelect={() => router.push('/profile/notifications')}>
              {t('nav.notificationPrefs')}
            </MenuItem>
            {me.canViewAs && (
              <MenuItem icon={<Eye />} onSelect={() => setViewAsOpen(true)}>
                {t('viewAs.menu')}
              </MenuItem>
            )}
            {me.viewAs && (
              <MenuItem icon={<Eye />} onSelect={() => void stopViewAs()}>
                {t('viewAs.stop')}
              </MenuItem>
            )}
            <MenuSeparator />
            <MenuLabel>{t('theme.label')}</MenuLabel>
            <MenuRadioGroup value={theme.pref} onValueChange={(v) => theme.set(v as ThemePref)}>
              <MenuRadioItem value="system" icon={<MonitorSmartphone />}>
                {t('theme.system')}
              </MenuRadioItem>
              <MenuRadioItem value="dark" icon={<Moon />}>
                {t('theme.dark')}
              </MenuRadioItem>
              <MenuRadioItem value="light" icon={<Sun />}>
                {t('theme.light')}
              </MenuRadioItem>
            </MenuRadioGroup>
            {/* Cenk 22.12.2026: dil seçimi menüden de kalktı; Ayarlar > Dil ve Profilim > Dil'de (bir kere ayarlanır). */}
            <MenuSeparator />
            <MenuItem icon={<LogOut />} onSelect={logout} danger>
              {t('auth.logout')}
            </MenuItem>
          </MenuContent>
        </Menu>
      </header>
      <ViewAsBanner me={me} />
      {me.canViewAs && <ViewAsDialog open={viewAsOpen} onOpenChange={setViewAsOpen} />}
      <main id="main" tabIndex={-1} style={{ ['--page-w' as string]: split ? '100rem' : pageWidth(pathname) }} className="w-full px-4 pt-6 outline-none pb-[calc(1.5rem+var(--tabbar-h,0px))] sm:px-6 sm:pt-6 sm:pb-[calc(2rem+var(--tabbar-h,0px))] lg:px-8 print:p-0">
        <div className="mx-auto w-full max-w-(--page-w)">
        {/* 24.12.2026: çekim yokken telefonda kalan kayıtlar tek yerden gönderilir; bekleyen varken her sayfada ince uyarı. */}
        {!isCustomerUser && <OfflineWarm />}
        {!isCustomerUser && <PendingSync />}
        {!isCustomerUser && <PendingNotice />}
        {!isCustomerUser && <PartRequestAlert />}
        {blocked ? (
          <EmptyState
            icon={<Lock />}
            // ekran-portal-17: müşteriye "rol / yetki" denmez; kimin görebildiği söylenir.
            title={isCustomerUser ? t('common.noAccessCustomerTitle') : t('common.noAccessTitle')}
            description={isCustomerUser ? t(isStaffOnlyPath(pathname) ? 'common.noAccessCustomerStaffText' : 'common.noAccessCustomerText') : t('common.noAccessText')}
            action={
              <Link href={isCustomerUser ? '/portal' : '/'} className="inline-flex h-11 items-center rounded-lg bg-brand px-4 text-sm font-medium text-on-brand hover:bg-brand-strong">
                {isCustomerUser ? t('nav.tab.home') : t('nav.dashboard')}
              </Link>
            }
          />
        ) : (
          <RecordSplit split={split}>
            <SavedViewScope>{children}</SavedViewScope>
          </RecordSplit>
        )}
        </div>
      </main>
      {showTabs && <MobileTabBar tabs={mobileTabs!} onMenu={() => setOpen(true)} onCreate={quick ? () => setQuickSheet((o) => !o) : undefined} createOpen={quickRaised} menuBadge={inbox.total} menuPending={isCustomerUser ? 0 : pendingCount} />}
    </div>
  );
}
