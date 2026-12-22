'use client';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useEffect, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { useBackNav, usePreviousPage } from '@/lib/back-nav';
import { cn } from '@/lib/cn';

/**
 * Sayfanın üstündeki geri dönüş düğmesi: gerçek bir düğme gibi görünür, dokunması kolaydır.
 * Panelde telefonda bu düğme üst çubuğa taşınır (kaydırınca kaybolmasın); burada yalnız geniş ekranda görünür.
 */
export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  const nav = useBackNav();
  const setBack = nav?.setBack;
  // Yalnız düz metin etiketler üst çubuğa taşınır (her çizimde değişen JSX döngü yaratmasın).
  const label = typeof children === 'string' ? children : null;
  const lifted = !!setBack && label !== null;
  useEffect(() => {
    if (!setBack || label === null) return;
    setBack({ href, label });
    return () => setBack(null);
  }, [setBack, href, label]);
  return (
    <Link
      href={href}
      className={cn(
        'group mb-4 inline-flex h-9 items-center gap-2 rounded-lg border border-line bg-surface ps-2 pe-3.5 text-sm font-medium text-ink shadow-xs transition-colors hover:border-brand/40 hover:text-brand-strong',
        lifted && 'max-lg:hidden',
      )}
    >
      <span className="flex size-6 items-center justify-center rounded-md bg-canvas text-muted transition-colors group-hover:bg-brand-soft group-hover:text-brand">
        <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
      </span>
      {children}
    </Link>
  );
}

/**
 * Menü dışından açılan sayfalar (avatardan Profilim) için "‹ Geri": uygulamada gelinen sayfaya döner (adresteki süzgeçler
 * dahil); sayfa doğrudan açıldıysa `fallback`e. Telefonda üst çubukta durur (Cenk 22.12.2026).
 */
export function BackToPrevious({ fallback, label }: { fallback: string; label: string }) {
  const previous = usePreviousPage();
  const here = usePathname();
  const href = previous && previous.split('?')[0] !== here && !previous.startsWith('/login') ? previous : fallback;
  return <BackLink href={href}>{label}</BackLink>;
}
