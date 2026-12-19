'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/cn';

export type PageTab = { href: string; label: string; show?: boolean };

/**
 * Birleşen menü maddelerinin sayfa sekmeleri (ör. Ay sonu: Borç yazılacaklar · Faturalanacaklar). Her sekme ayrı bir
 * adrestir; eski adresler aynen açılır ve doğru sekme seçili görünür. Yetkisi olmayan sekme gösterilmez; tek sekme
 * kalırsa çubuk hiç çıkmaz.
 */
export function PageTabs({ tabs, label }: { tabs: PageTab[]; label: string }) {
  const pathname = usePathname();
  const shown = tabs.filter((x) => x.show !== false);
  if (shown.length < 2) return null;
  // En uzun eşleşen sekme seçilir (/contracts/uncovered açıkken /contracts seçili olmaz).
  const current = shown
    .filter((x) => pathname === x.href || pathname.startsWith(`${x.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
  return (
    <nav aria-label={label} className="-mx-1 mb-4 overflow-x-auto px-1 [scrollbar-width:none] [.gap-4>&]:mb-0 [.gap-6>&]:mb-0 print:hidden">
      <ul className="flex min-w-max gap-1 border-b border-line">
        {shown.map((x) => {
          const active = x.href === current;
          return (
            <li key={x.href}>
              <Link
                href={x.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  '-mb-px flex h-11 items-center border-b-2 px-3 text-sm font-medium whitespace-nowrap transition-colors',
                  active ? 'border-brand text-ink' : 'border-transparent text-muted hover:border-line hover:text-ink',
                )}
              >
                {x.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
