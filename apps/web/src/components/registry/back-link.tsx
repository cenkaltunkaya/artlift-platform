'use client';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, type ReactNode } from 'react';
import { useBackNav, useBackTarget } from '@/lib/back-nav';
import { cn } from '@/lib/cn';

/**
 * Sayfanın üstündeki geri dönüş düğmesi: gerçek bir düğme gibi görünür, dokunması kolaydır.
 * Panelde telefonda bu düğme üst çubuğa taşınır (kaydırınca kaybolmasın); burada yalnız geniş ekranda görünür.
 * `href` sayfanın sabit üst sayfasıdır; uygulama içinde başka bir sayfadan gelindiyse düğme oraya döner
 * (lib/nav-stack.ts, Cenk 22.12).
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
  const fallback = useMemo(() => ({ href, label: label ?? '' }), [href, label]);
  const target = useBackTarget(fallback);
  return (
    <Link
      href={target.href}
      onClick={target.onClick}
      data-back-link=""
      data-testid="back-link"
      className={cn(
        'group mb-4 inline-flex h-9 items-center gap-2 rounded-lg border border-line bg-surface ps-2 pe-3.5 text-sm font-medium text-ink shadow-xs transition-colors hover:border-brand/40 hover:text-brand-strong',
        lifted && 'max-lg:hidden',
      )}
    >
      <span className="flex size-6 items-center justify-center rounded-md bg-canvas text-muted transition-colors group-hover:bg-brand-soft group-hover:text-brand">
        <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
      </span>
      {target.delta ? target.label : children}
    </Link>
  );
}
