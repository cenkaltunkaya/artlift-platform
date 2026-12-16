'use client';
import { Dialog as D } from 'radix-ui';
import { ChevronDown, Lock, LogOut, Menu as MenuIcon, UserRound, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState, type CSSProperties, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { fullName, initials } from '@/lib/format';
import { useCan, useIsCustomer, useMe } from '@/lib/session';
import { LocaleSwitcher } from './locale-switcher';
import { NAV } from './nav';
import { NotificationBell } from './notification-bell';
import { EmptyState } from './ui/misc';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from './ui/menu';

function matches(pathname: string, href: string) {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}

/** Menüde yalnızca en uzun eşleşen bağlantı seçili görünür (/field/faults açıkken /field seçili olmaz). */
function activeHref(pathname: string, hrefs: string[]) {
  return hrefs.filter((h) => matches(pathname, h)).sort((a, b) => b.length - a.length)[0];
}

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const t = useTranslations('nav');
  const me = useMe();
  const can = useCan();
  const isCustomer = useIsCustomer();
  const pathname = usePathname();
  const current = activeHref(pathname, NAV.flatMap((g) => g.items.map((i) => i.href)));
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-16 shrink-0 items-center px-5">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo-white.svg" alt="Artlift" className="h-8 w-auto" />
      </div>
      <nav className="flex-1 overflow-y-auto px-3 py-2" aria-label={t('main')}>
        {NAV.map((g) => {
          const items = g.items.filter((i) => (isCustomer ? i.audience === 'customer' : !i.audience) && (!i.permission || can(i.permission)));
          if (!items.length) return null;
          return (
            <div key={g.key} className="mb-5">
              <p className="px-2.5 pb-1.5 text-[11px] font-semibold tracking-wider text-white/40 uppercase">{t(`group.${g.key}`)}</p>
              <ul className="flex flex-col gap-0.5">
                {items.map((i) => {
                  const active = i.href === current;
                  return (
                    <li key={i.href}>
                      <Link
                        href={i.href}
                        onClick={onNavigate}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          'relative flex h-9 items-center gap-3 rounded-lg px-2.5 text-sm transition-colors',
                          active ? 'bg-brand font-medium text-white shadow-sm shadow-black/20' : 'text-white/65 hover:bg-white/5 hover:text-white',
                        )}
                      >
                                                <i.icon className="size-4.5 shrink-0" aria-hidden />
                        {t(i.key)}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>
      <div className="border-t border-white/10 px-5 py-4">
        <p className="truncate text-sm font-medium text-white/85">{me.tenant.name}</p>
      </div>
    </div>
  );
}

export function PanelShell({ children }: { children: ReactNode }) {
  const t = useTranslations();
  const me = useMe();
  const router = useRouter();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const can = useCan();
  // Menüde yetkisi olmayan bir sayfa adresle açılırsa boş/dönen ekran yerine açık bir uyarı gösterilir.
  // Asıl yetki kontrolü sunucudadır; bu yalnızca görünüm içindir.
  const navItems = NAV.flatMap((g) => g.items);
  const currentItem = navItems.find((i) => i.href === activeHref(pathname, navItems.map((n) => n.href)));
  const blocked = !!currentItem?.permission && !can(currentItem.permission);

  const logout = async () => {
    await post('/auth/logout').catch(() => undefined);
    qc.clear();
    router.replace('/login');
  };

  return (
    <div style={{ '--brand': me.tenant.primaryColor } as CSSProperties} className="min-h-dvh lg:ps-64 print:ps-0">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2">
        {t('common.skipToContent')}
      </a>
      <aside className="fixed inset-y-0 start-0 z-30 hidden w-64 bg-ink lg:block print:hidden">
        <SidebarContent />
      </aside>

      <D.Root open={open} onOpenChange={setOpen}>
        <D.Portal>
          <D.Overlay className="fixed inset-0 z-40 bg-ink/50 lg:hidden" />
          <D.Content className="fixed inset-y-0 start-0 z-50 w-72 max-w-[85vw] bg-ink shadow-xl lg:hidden">
            <D.Title className="sr-only">{t('nav.main')}</D.Title>
            <D.Description className="sr-only">{t('nav.main')}</D.Description>
            <D.Close className="absolute end-3 top-4 rounded-md p-1.5 text-white/70 hover:bg-white/10" aria-label={t('common.close')}>
              <X className="size-5" />
            </D.Close>
            <SidebarContent onNavigate={() => setOpen(false)} />
          </D.Content>
        </D.Portal>
      </D.Root>

      <header className="sticky top-0 z-20 flex h-16 print:hidden items-center gap-2 border-b border-line bg-surface/90 px-3 backdrop-blur sm:px-6">
        <button
          className="inline-flex size-9 items-center justify-center rounded-lg text-ink hover:bg-canvas lg:hidden"
          onClick={() => setOpen(true)}
          aria-label={t('nav.openMenu')}
        >
          <MenuIcon className="size-5" />
        </button>
        <div className="flex-1" />
        <LocaleSwitcher persist />
        <NotificationBell />
        <Menu>
          <MenuTrigger className="ms-1 inline-flex h-10 items-center gap-2 rounded-lg ps-1 pe-2 hover:bg-canvas">
            <span className="flex size-8 items-center justify-center rounded-full bg-brand text-xs font-semibold text-white">{initials(me.user)}</span>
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
            <MenuItem icon={<LogOut />} onSelect={logout} danger>
              {t('auth.logout')}
            </MenuItem>
          </MenuContent>
        </Menu>
      </header>
      <main id="main" className="w-full px-4 py-6 sm:px-6 sm:py-8 lg:px-8 print:p-0">
        {blocked ? (
          <EmptyState
            icon={<Lock />}
            title={t('common.noAccessTitle')}
            description={t('common.noAccessText')}
            action={
              <Link href="/" className="inline-flex h-10 items-center rounded-lg bg-brand px-4 text-sm font-medium text-white hover:bg-brand-strong">
                {t('nav.dashboard')}
              </Link>
            }
          />
        ) : (
          children
        )}
      </main>
    </div>
  );
}
